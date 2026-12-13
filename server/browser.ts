// The Chrome window that chrome mode drives. Started on first use and kept open
// between tasks, with its own profile folder so logins there are remembered.
import { spawn, type ChildProcess } from 'node:child_process';
import { connect } from 'node:net';
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { UPLOADS } from './apply.ts';

const ROOT = path.join(import.meta.dirname, '..');
const CLI = path.join(ROOT, 'node_modules', '@playwright', 'mcp', 'cli.js');
const PROFILE = path.join(ROOT, '.browser-profile');

// What Chrome saves only to load pages faster next time. It grows to hundreds of megabytes
// and nothing is lost without it, so it is cleared each time the window is started.
// Logins live elsewhere in the profile (cookies and site storage) and are kept.
const CACHES = ['Cache', 'Code Cache', 'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'Service Worker/CacheStorage', 'Service Worker/ScriptCache'];
function clearCaches() {
  for (const name of CACHES) rmSync(path.join(PROFILE, 'Default', name), { recursive: true, force: true });
  rmSync(path.join(PROFILE, 'GraphiteDawnCache'), { recursive: true, force: true });
}

let server: ChildProcess | undefined;
let ready: Promise<string> | undefined;

// The control server closes Chrome when its last client leaves, and every task is its
// own client. This one connects first and stays, so the window and its tabs (the page
// you opened, a half-filled form) are still there for the next task.
async function holdOpen(url: string) {
  const keeper = new Client({ name: 'voice-pair-programmer', version: '1.0.0' });
  await keeper.connect(new StreamableHTTPClientTransport(new URL(url)));
  await keeper.callTool({ name: 'browser_tabs', arguments: { action: 'list' } }); // opens the window
}

// Starts the browser control server if needed and resolves with its address.
export function browserUrl(port: number): Promise<string> {
  if (ready && server?.exitCode === null) return ready;
  // It can only reach files in its own folder, so it runs in uploads/: a web page
  // cannot talk it into uploading anything else from this machine.
  mkdirSync(UPLOADS, { recursive: true });
  clearCaches();
  const child = (server = spawn(
    process.execPath,
    [
      CLI, '--port', String(port), '--host', '127.0.0.1', '--browser', 'chrome', '--user-data-dir', PROFILE, '--shared-browser-context',
      '--ignore-roots', '--output-dir', path.join(ROOT, '.playwright-mcp'),
      '--codegen', 'none', // shorter replies to every action: Claude reads them all
    ],
    { stdio: 'ignore', cwd: UPLOADS },
  ));
  const listening = new Promise<string>((resolve, reject) => {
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
  ready = listening.then(async (url) => {
    await holdOpen(url);
    return url;
  });
  return ready;
}

export function stopBrowser() {
  server?.kill();
  server = undefined;
}
