// Puts text where your cursor is, in whatever app is in front, by pasting it, and
// can press Return. This is how terminal mode types prompts for you. macOS only.
import { execFile } from 'node:child_process';

const PASTE = `tell application "System Events"
  set frontApp to name of first application process whose frontmost is true
  keystroke "v" using command down
end tell
return frontApp`;

const RETURN_KEY = `tell application "System Events"
  set frontApp to name of first application process whose frontmost is true
  key code 36
end tell
return frontApp`;

function run(command: string, args: string[], input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(command, args, (err, stdout, stderr) => (err ? reject(new Error(stderr || err.message)) : resolve(stdout)));
    if (input !== undefined) child.stdin?.end(input);
  });
}

// Sends keys to the frontmost app and resolves with that app's name.
async function sendKeys(script: string): Promise<string> {
  if (process.platform !== 'darwin') throw new Error('Typing for you only works on macOS.');
  try {
    return (await run('osascript', ['-e', script])).trim();
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    if (/not allowed|1002|-1743|-25211/.test(reason)) {
      throw new Error(
        'macOS blocked the typing. In System Settings, open Privacy & Security, then Accessibility, and switch on the terminal app this server runs in. Then try again.',
      );
    }
    throw err;
  }
}

// Pastes the text at the cursor. It is not submitted: nothing presses Return here.
export async function typeAtCursor(text: string): Promise<string> {
  const before = await run('pbpaste', []); // put your clipboard back afterwards
  await run('pbcopy', [], text);
  try {
    return await sendKeys(PASTE);
  } finally {
    setTimeout(() => void run('pbcopy', [], before).catch(() => {}), 500); // after the paste has landed
  }
}

// Presses Return, which sends whatever is on the prompt line.
export const pressReturn = () => sendKeys(RETURN_KEY);
