const { shellQuote } = require('./scripts');
const { createHostKeyCheck } = require('./hostkey');

// rememberHostKey stores the fingerprint a server showed at the first
// connection (server.js sets it to write servers.json).
let rememberHostKey = () => {};
function setHostKeyStore(remember) {
  rememberHostKey = remember;
}

// sshConfig is the ssh2 connect config for a saved server; installs, status
// checks, the log stream and the terminal all use it, so they authenticate
// the same way and all check the server's host key (lib/hostkey.js).
function sshConfig(server) {
  const config = {
    host: server.host,
    port: server.port || 22,
    username: server.username,
    readyTimeout: 30000,
  };
  if (server.privateKey) {
    config.privateKey = server.privateKey;
    if (server.passphrase) config.passphrase = server.passphrase;
  } else if (server.password) {
    config.password = server.password;
  }
  const check = createHostKeyCheck(server, (fp) => rememberHostKey(server.id, fp));
  config.hostVerifier = (key) => check.verify(key);
  // Not part of ssh2's config: sshError reads it to explain a refused key.
  Object.defineProperty(config, 'hostKeyCheck', { value: check, enumerable: false });
  return config;
}

// sshError is the error to show for a failed connection: a refused host key
// with its explanation, not ssh2's "Handshake failed".
function sshError(config, err) {
  return (config.hostKeyCheck && config.hostKeyCheck.error()) || err;
}

// asRoot runs a command as root: unchanged for root, otherwise through
// passwordless sudo (-n fails at once instead of waiting for a password).
function asRoot(server, command) {
  if (server.username === 'root') return command;
  return `sudo -n bash -c ${shellQuote(command)}`;
}

// ptyWindow validates a terminal size from the browser; null when unusable.
function ptyWindow(size) {
  if (!size) return null;
  const rows = Number(size.rows);
  const cols = Number(size.cols);
  const ok = (n) => Number.isInteger(n) && n > 0 && n <= 1000;
  if (!ok(rows) || !ok(cols)) return null;
  return { rows, cols, height: 0, width: 0 };
}

// connect opens an SSH connection whose exec runs every command as root
// (asRoot), so routes, modules and scripts need no sudo handling of their own.
function connect(server, ClientClass = require('ssh2').Client) {
  return new Promise((resolve, reject) => {
    const conn = new ClientClass();
    conn.on('ready', () => {
      const exec = conn.exec.bind(conn);
      conn.exec = (command, ...rest) => exec(asRoot(server, command), ...rest);
      resolve(conn);
    });
    const config = sshConfig(server);
    conn.on('error', (err) => reject(sshError(config, err)));
    conn.connect(config);
  });
}

// uploadText writes text to a remote file with the given mode over SFTP.
function uploadText(conn, remotePath, text, mode) {
  return new Promise((resolve, reject) => {
    conn.sftp((err, sftp) => {
      if (err) return reject(err);
      sftp.writeFile(remotePath, text, { mode }, (writeErr) => {
        sftp.end();
        if (writeErr) reject(writeErr);
        else resolve();
      });
    });
  });
}

module.exports = { sshConfig, sshError, setHostKeyStore, asRoot, ptyWindow, connect, uploadText };
