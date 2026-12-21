const test = require('node:test');
const assert = require('node:assert');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');

// Starts the real Center and sends names to the routes that put them into a
// shell command. Reading the source is not enough: a check that was called
// but not imported passed the text tests and broke every container button.
// No SSH is involved: a bad name is refused first, and a good one ends at
// "Server not found", because the server id does not exist.

const ROOT = path.join(__dirname, '..');
const NO_SERVER = '/api/servers/no-such-server';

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

async function startCenter(t) {
  const port = await freePort();
  const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port) } });
  t.after(() => child.kill());
  await new Promise((resolve, reject) => {
    child.stdout.on('data', (d) => String(d).includes('NovusGate Center:') && resolve());
    child.on('exit', (code) => reject(new Error(`the Center stopped with code ${code}`)));
  });
  // A handler that throws leaves the request open: the timeout reports it.
  return async (method, route, body) => {
    const res = await fetch(`http://127.0.0.1:${port}${route}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(3000),
    });
    return res.status;
  };
}

const enc = encodeURIComponent;
const BAD = 'x; touch /tmp/pwned';

test('names are checked before they reach a shell', { skip: hasDependencies() ? false : 'run npm install first' }, async (t) => {
  const send = await startCenter(t);
  for (const [label, method, route, body, want] of [
    ['bad container', 'POST', '/docker/stop', { container: BAD }, 400],
    ['good container', 'POST', '/docker/stop', { container: 'novusgate-web' }, 404],
    ['bad log container', 'GET', `/docker/logs/stream?container=${enc(BAD)}`, undefined, 400],
    ['bad image', 'DELETE', `/images/${enc(BAD)}`, undefined, 400],
    ['encoded twice', 'DELETE', `/images/${enc(enc(BAD))}`, undefined, 400],
    ['option as image', 'DELETE', '/images/--help', undefined, 400],
    ['good image', 'DELETE', `/images/${enc('ghcr.io/org/app:v1')}`, undefined, 404],
    ['bad volume', 'DELETE', `/volumes/${enc(BAD)}`, undefined, 400],
    ['good volume', 'DELETE', '/volumes/docker_pgdata', undefined, 404],
    ['bad jail', 'POST', '/fail2ban/unban', { jail: BAD, ip: '192.0.2.1' }, 400],
    ['bad address', 'POST', '/fail2ban/unban', { jail: 'sshd', ip: '192.0.2.1; id' }, 400],
    ['good unban', 'POST', '/fail2ban/unban', { jail: 'sshd', ip: '192.0.2.1' }, 404],
  ]) {
    await t.test(label, async () => {
      assert.strictEqual(await send(method, NO_SERVER + route, body), want);
    });
  }
});
