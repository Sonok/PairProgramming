// The Chrome window that chrome mode drives. Started on first use and kept open
// between tasks, with its own profile folder so logins there are remembered.
import { spawn, type ChildProcess } from 'node:child_process';
import { connect } from 'node:net';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const CLI = path.join(ROOT, 'node_modules', '@playwright', 'mcp', 'cli.js');
const PROFILE = path.join(ROOT, '.browser-profile');

let server: ChildProcess | undefined;
let ready: Promise<string> | undefined;

// Starts the browser control server if needed and resolves with its address.
export function browserUrl(port: number): Promise<string> {
  if (ready && server?.exitCode === null) return ready;
  const child = (server = spawn(
    process.execPath,
    [CLI, '--port', String(port), '--host', '127.0.0.1', '--browser', 'chrome', '--user-data-dir', PROFILE, '--shared-browser-context'],
    { stdio: 'ignore' },
  ));
  ready = new Promise<string>((resolve, reject) => {
    child.once('exit', (code) => reject(new Error(`The browser control server stopped (code ${code}).`)));
    child.once('error', reject);
    const deadline = Date.now() + 15_000;
    const probe = () => {
      const socket = connect(port, '127.0.0.1');
      socket.once('connect', () => {
        socket.destroy();
        resolve(`http://127.0.0.1:${port}/mcp`);
      });
      socket.once('error', () => {
        if (Date.now() > deadline) return reject(new Error('The browser control server did not start.'));
        setTimeout(probe, 200);
      });
    };
    probe();
  });
  return ready;
}

export function stopBrowser() {
  server?.kill();
  server = undefined;
}
