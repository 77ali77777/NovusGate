const crypto = require('node:crypto');

// A small SSH server for tests (ssh2's own Server): it shows the host key it
// is given, lets in whoever sends a password (or only the password given)
// and answers every command with exit code 0.
// seen lists what a client sent after the key exchange, so a test can tell
// whether a password ever left the Center.

function newHostKey() {
  const { utils } = require('ssh2');
  const pair = utils.generateKeyPairSync('ed25519');
  // The fingerprint as OpenSSH counts it: SHA-256 of the public key blob.
  const blob = utils.parseKey(pair.public).getPublicSSH();
  const digest = crypto.createHash('sha256').update(blob).digest('base64').replace(/=+$/, '');
  return { private: pair.private, public: pair.public, fingerprint: `SHA256:${digest}` };
}

// startSshd listens on 127.0.0.1 (port 0: any free port) with the host key.
// password: when given, any other password is refused.
function startSshd(hostKey, port = 0, { password } = {}) {
  const { Server } = require('ssh2');
  const seen = { logins: [], commands: [] };
  const clients = new Set();
  let closing = null;
  const sshd = new Server({ hostKeys: [hostKey.private] }, (client) => {
    clients.add(client);
    client.on('close', () => clients.delete(client));
    client.on('error', () => {});
    client.on('authentication', (ctx) => {
      seen.logins.push({ method: ctx.method, password: ctx.password });
      // A client first asks with "none": make it send its password.
      if (ctx.method === 'password' && (password === undefined || ctx.password === password)) ctx.accept();
      else ctx.reject(['password']);
    });
    client.on('ready', () => {
      client.on('session', (acceptSession) => {
        acceptSession().on('exec', (acceptExec, _reject, info) => {
          seen.commands.push(info.command);
          const stream = acceptExec();
          stream.exit(0);
          stream.end();
        });
      });
    });
  });
  return new Promise((resolve, reject) => {
    sshd.on('error', reject);
    sshd.listen(port, '127.0.0.1', () => {
      resolve({
        port: sshd.address().port,
        seen,
        // close ends open connections too; a second call waits for the first.
        close: () => {
          closing ??= new Promise((done) => {
            sshd.close(done);
            for (const client of clients) client.end();
          });
          return closing;
        },
      });
    });
  });
}

module.exports = { newHostKey, startSshd };
