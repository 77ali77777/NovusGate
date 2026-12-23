const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { newHostKey, startSshd } = require('./sshd');

// Real SSH connections: ssh2's client against ssh2's server. The unit tests
// in hostkey.test.js check the rule; these check that ssh2 really calls it
// before it sends the password, and that the Center keeps the key in
// servers.json and offers the way out.

const ROOT = path.join(__dirname, '..');

function hasDependencies() {
  try {
    require.resolve('express');
    require.resolve('socket.io');
    require.resolve('ssh2');
    return true;
  } catch {
    return false;
  }
}
const skip = hasDependencies() ? false : 'run npm install first';

const passwordsSeen = (sshd) => sshd.seen.logins.filter((l) => l.password === 'secret-password').length;

// listen starts a test SSH server that is closed when the test ends, also
// when it fails (an open server would keep the test run from ending).
async function listen(t, hostKey, port) {
  const sshd = await startSshd(hostKey, port);
  t.after(() => sshd.close());
  return sshd;
}

test('ssh2 refuses a changed host key before the password is sent', { skip }, async (t) => {
  const { connect, setHostKeyStore } = require('../lib/ssh');
  const keyA = newHostKey();
  const keyB = newHostKey();
  const server = { id: 's1', host: '127.0.0.1', username: 'root', password: 'secret-password' };
  setHostKeyStore((id, fp) => {
    assert.strictEqual(id, 's1');
    server.hostKey = fp;
  });
  t.after(() => setHostKeyStore(() => {}));

  // First connection: the key is remembered.
  let sshd = await listen(t, keyA);
  server.port = sshd.port;
  (await connect(server)).end();
  assert.strictEqual(server.hostKey, keyA.fingerprint);
  assert.strictEqual(passwordsSeen(sshd), 1);

  // The same key again: accepted.
  (await connect(server)).end();
  assert.strictEqual(passwordsSeen(sshd), 2);
  await sshd.close();

  // Another machine answers at the address: refused, and it learns nothing.
  sshd = await listen(t, keyB);
  server.port = sshd.port;
  await assert.rejects(connect(server), (err) => {
    assert.strictEqual(err.code, 'host_key_changed');
    assert.strictEqual(err.remembered, keyA.fingerprint);
    assert.strictEqual(err.presented, keyB.fingerprint);
    return true;
  });
  assert.deepStrictEqual(sshd.seen.logins, []);
  assert.strictEqual(server.hostKey, keyA.fingerprint);

  // The user forgot the old key (the server was reinstalled): accepted.
  delete server.hostKey;
  (await connect(server)).end();
  assert.strictEqual(server.hostKey, keyB.fingerprint);
  await sshd.close();
});

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

// startCenterCopy runs the Center from a copy in a temp folder, so the test
// has its own servers.json and never touches the real one. The packages come
// from the real folder's node_modules.
async function startCenterCopy(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ng-center-'));
  for (const name of ['server.js', 'package.json', 'lib', 'modules', 'scripts', 'public']) {
    fs.cpSync(path.join(ROOT, name), path.join(dir, name), { recursive: true });
  }
  const port = await freePort();
  const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', NODE_PATH: path.join(ROOT, 'node_modules') };
  const child = spawn(process.execPath, ['server.js'], { cwd: dir, env });
  t.after(async () => {
    child.kill();
    await new Promise((done) => child.once('exit', done));
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  let err = '';
  child.stderr.on('data', (d) => {
    err += String(d);
  });
  await new Promise((resolve, reject) => {
    child.stdout.on('data', (d) => String(d).includes('NovusGate Center:') && resolve());
    child.on('exit', (code) => reject(new Error(`the Center stopped with code ${code}: ${err}`)));
  });
  const call = async (method, route, body) => {
    const res = await fetch(`http://127.0.0.1:${port}${route}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    return { status: res.status, body: await res.json() };
  };
  const saved = () => JSON.parse(fs.readFileSync(path.join(dir, 'data', 'servers.json'), 'utf8')).servers;
  return { call, saved };
}

test('the Center remembers a host key, refuses another one and can forget it', { skip }, async (t) => {
  const center = await startCenterCopy(t);
  const keyA = newHostKey();
  const keyB = newHostKey();

  let sshd = await listen(t, keyA);
  const sshPort = sshd.port;
  const added = await center.call('POST', '/api/servers', {
    name: 'test',
    host: '127.0.0.1',
    port: sshPort,
    username: 'root',
    password: 'secret-password',
  });
  assert.strictEqual(added.status, 200);
  const route = `/api/servers/${added.body.id}`;
  assert.strictEqual((await center.call('GET', '/api/servers')).body[0].hostKey, null);

  // First status check: connected, key remembered and shown.
  let status = await center.call('GET', `${route}/status`);
  assert.strictEqual(status.status, 200);
  assert.strictEqual(status.body.hostKey, keyA.fingerprint);
  assert.strictEqual(center.saved()[0].hostKey, keyA.fingerprint);
  assert.strictEqual((await center.call('GET', '/api/servers')).body[0].hostKey, keyA.fingerprint);
  assert.ok(sshd.seen.commands.length > 0);
  await sshd.close();

  // Another machine at the same address and port.
  sshd = await listen(t, keyB, sshPort);
  status = await center.call('GET', `${route}/status`);
  assert.strictEqual(status.status, 409);
  assert.strictEqual(status.body.code, 'host_key_changed');
  assert.strictEqual(status.body.remembered, keyA.fingerprint);
  assert.strictEqual(status.body.presented, keyB.fingerprint);
  assert.match(status.body.error, /Forget host key/);
  assert.deepStrictEqual(sshd.seen.logins, [], 'the password was sent to the unknown machine');
  assert.deepStrictEqual(sshd.seen.commands, []);
  assert.strictEqual(center.saved()[0].hostKey, keyA.fingerprint);

  // The other routes refuse it too, with the same explanation.
  const docker = await center.call('GET', `${route}/docker`);
  assert.notStrictEqual(docker.status, 200);
  assert.match(JSON.stringify(docker.body), /host key/i);
  assert.deepStrictEqual(sshd.seen.logins, []);

  // Forget, then the new key is remembered at the next connection.
  const forgot = await center.call('DELETE', `${route}/hostkey`);
  assert.strictEqual(forgot.status, 200);
  assert.strictEqual(center.saved()[0].hostKey, undefined);
  status = await center.call('GET', `${route}/status`);
  assert.strictEqual(status.status, 200);
  assert.strictEqual(status.body.hostKey, keyB.fingerprint);
  assert.strictEqual(center.saved()[0].hostKey, keyB.fingerprint);
  await sshd.close();

  assert.strictEqual((await center.call('DELETE', '/api/servers/no-such-server/hostkey')).status, 404);
});
