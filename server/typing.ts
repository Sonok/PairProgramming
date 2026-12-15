// Types into whatever app is in front, as if from your keyboard. This is how
// typing mode writes for you while you talk. macOS only.
//
// Keys go through a small native helper (native/keys.swift) that stays running, so a
// burst of words costs a millisecond or two. Without the helper built, each action
// runs a new osascript process instead, which works but takes about a fifth of a second.
import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

type Action = { op: 'type'; text: string } | { op: 'backspace'; count: number } | { op: 'return' };

const BLOCKED =
  'macOS blocked the typing. In System Settings, open Privacy & Security, then Accessibility, and switch on the app this server runs in (your terminal or editor). Then try again.';
const HELPER = path.join(import.meta.dirname, '..', 'native', 'keys');

let queue: Promise<unknown> = Promise.resolve(); // one action at a time, in order
let waiting: { text: string; done: Promise<string> } | undefined; // typing that has not started yet

// The running helper, and the reply the current action is waiting for.
let helper: ChildProcessWithoutNullStreams | undefined;
let answer: { resolve(app: string): void; reject(err: Error): void } | undefined;
let helperFailed = !existsSync(HELPER); // from then on, osascript is used

function startHelper() {
  const child = spawn(HELPER);
  const stopped = (why: string) => {
    if (helper !== child) return;
    helper = undefined;
    helperFailed = true;
    answer?.reject(new Error(`The typing helper stopped (${why}). Say it again.`));
    answer = undefined;
  };
  child.on('error', (err) => stopped(err.message));
  child.on('exit', (code) => stopped(`code ${code}`));
  child.stdin.on('error', () => {}); // a write to a helper that just died; 'exit' reports it
  createInterface({ input: child.stdout }).on('line', (line) => {
    const reply = JSON.parse(line) as { app?: string; text?: string; error?: string; hold?: boolean; bar?: boolean };
    if (typeof reply.hold === 'boolean') return holdListeners.forEach((listener) => listener(reply.hold!));
    if (typeof reply.bar === 'boolean') return; // you hid the bar; the right Option key still works
    if (reply.error) answer?.reject(new Error(reply.error === 'not allowed' ? BLOCKED : reply.error));
    else answer?.resolve(reply.text ?? reply.app ?? ''); // the highlighted text, for a selection request
    answer = undefined;
  });
  return child;
}

// Push-to-talk: calls `listener` when you start being heard (true) and when you stop
// (false). You are heard while the button on the helper's bar is switched on, or while
// the right Option key is held, in any app. Returns a function that stops the calls, or
// undefined when the helper is not available, in which case there is no push-to-talk.
const holdListeners = new Set<(held: boolean) => void>();
export function onHold(listener: (held: boolean) => void): (() => void) | undefined {
  if (helperFailed || process.platform !== 'darwin') return undefined;
  helper ??= startHelper();
  holdListeners.add(listener);
  return () => holdListeners.delete(listener);
}

// Shows or hides the push-to-talk bar at the bottom of the screen.
export function showBar(show: boolean) {
  if (helperFailed || process.platform !== 'darwin') return;
  helper ??= startHelper();
  helper.stdin.write(`${JSON.stringify({ op: 'bar', show })}\n`);
}

// Shows a few words at the bottom of the screen for a moment, over whatever app is in front.
export function flash(text: string) {
  if (helperFailed || process.platform !== 'darwin') return;
  helper ??= startHelper();
  helper.stdin.write(`${JSON.stringify({ op: 'flash', text })}\n`);
}

function viaHelper(action: Action | { op: 'selection'; copy: boolean }): Promise<string> {
  return new Promise((resolve, reject) => {
    helper ??= startHelper();
    answer = { resolve, reject };
    helper.stdin.write(`${JSON.stringify(action)}\n`);
  });
}

// The slower way: each script does one thing in the frontmost app and returns that app's name.
const script = (action: string) => [
  '-e', 'on run argv',
  '-e', 'tell application "System Events"',
  '-e', 'set frontApp to name of first application process whose frontmost is true',
  '-e', action,
  '-e', 'end tell',
  '-e', 'return frontApp',
  '-e', 'end run',
];
const SCRIPTS = {
  type: script('keystroke (item 1 of argv)'),
  backspace: script('repeat (item 1 of argv) as integer times\nkey code 51\nend repeat'),
  return: script('key code 36'),
};

function viaScript(action: Action): Promise<string> {
  return new Promise((resolve, reject) => {
    const arg = action.op === 'type' ? action.text : action.op === 'backspace' ? String(action.count) : undefined;
    execFile('osascript', arg === undefined ? SCRIPTS[action.op] : [...SCRIPTS[action.op], '--', arg], (err, stdout, stderr) => {
      if (!err) return resolve(stdout.trim());
      const reason = stderr || err.message;
      reject(new Error(/not allowed|1002|-1743|-25211/.test(reason) ? BLOCKED : reason));
    });
  });
}

// The text highlighted in the app in front, or '' if there is none or it cannot be had.
// Apps are asked directly; with `copy`, one that does not answer is sent Command-C and
// the clipboard is put back afterwards.
export function selection(copy: boolean): Promise<string> {
  if (process.platform !== 'darwin') return Promise.resolve('');
  const result = queue.then(() => (helperFailed ? '' : viaHelper({ op: 'selection', copy })));
  queue = result.catch(() => {});
  return result.catch(() => '');
}

// Runs one action after the ones before it. `action` is worked out only when its turn
// comes, so typing that piled up in the meantime goes out together.
function send(action: () => Action): Promise<string> {
  const result = queue.then(() => {
    if (process.platform !== 'darwin') throw new Error('Typing for you only works on macOS.');
    return helperFailed ? viaScript(action()) : viaHelper(action());
  });
  queue = result.catch(() => {});
  return result;
}

// Types the text at the cursor. Line breaks are dropped, so nothing gets submitted by accident.
// Speech arrives in small pieces faster than they can be typed one by one, so pieces
// that pile up while an earlier one is being typed go out together.
export function typeText(text: string): Promise<string> {
  const clean = text.replace(/\s*[\r\n]+\s*/g, ' ');
  if (waiting) {
    waiting.text += clean;
    return waiting.done;
  }
  const batch = (waiting = { text: clean, done: Promise.resolve('') });
  batch.done = send(() => {
    if (waiting === batch) waiting = undefined;
    return { op: 'type', text: batch.text };
  });
  return batch.done;
}

// Deletes the last `count` characters before the cursor.
export function backspace(count: number): Promise<string> {
  waiting = undefined; // later typing must come after this
  return count > 0 ? send(() => ({ op: 'backspace', count })) : Promise.resolve('');
}

// Presses Return, which sends whatever is on the prompt line.
export function pressReturn(): Promise<string> {
  waiting = undefined;
  return send(() => ({ op: 'return' }));
}
