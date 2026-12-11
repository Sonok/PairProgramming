// Types into whatever app is in front, as if from your keyboard. This is how
// terminal mode writes your prompt while you talk. macOS only.
import { execFile } from 'node:child_process';

// Each script does one thing in the frontmost app and returns that app's name.
const script = (action: string) => [
  '-e', 'on run argv',
  '-e', 'tell application "System Events"',
  '-e', 'set frontApp to name of first application process whose frontmost is true',
  '-e', action,
  '-e', 'end tell',
  '-e', 'return frontApp',
  '-e', 'end run',
];
const TYPE = script('keystroke (item 1 of argv)');
const BACKSPACE = script('repeat (item 1 of argv) as integer times\nkey code 51\nend repeat');
const RETURN_KEY = script('key code 36');

let queue: Promise<unknown> = Promise.resolve(); // one action at a time, in order
let waiting: { text: string; done: Promise<string> } | undefined; // typing that has not started yet

function send(args: string[], value?: string | (() => string)): Promise<string> {
  const result = queue.then(
    () =>
      new Promise<string>((resolve, reject) => {
        if (process.platform !== 'darwin') return reject(new Error('Typing for you only works on macOS.'));
        const arg = typeof value === 'function' ? value() : value;
        execFile('osascript', arg === undefined ? args : [...args, '--', arg], (err, stdout, stderr) => {
          if (!err) return resolve(stdout.trim());
          const reason = stderr || err.message;
          reject(
            new Error(
              /not allowed|1002|-1743|-25211/.test(reason)
                ? 'macOS blocked the typing. In System Settings, open Privacy & Security, then Accessibility, and switch on the app this server runs in (your terminal or editor). Then try again.'
                : reason,
            ),
          );
        });
      }),
  );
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
  batch.done = send(TYPE, () => {
    if (waiting === batch) waiting = undefined;
    return batch.text;
  });
  return batch.done;
}

// Deletes the last `count` characters before the cursor.
export function backspace(count: number): Promise<string> {
  waiting = undefined; // later typing must come after this
  return count > 0 ? send(BACKSPACE, String(count)) : Promise.resolve('');
}

// Presses Return, which sends whatever is on the prompt line.
export function pressReturn(): Promise<string> {
  waiting = undefined;
  return send(RETURN_KEY);
}
