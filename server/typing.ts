// Puts text where your cursor is, in whatever app is in front, by pasting it.
// Pasting (not simulated keystrokes) keeps editors from re-indenting or
// auto-closing brackets as the text goes in. macOS only.
import { execFile } from 'node:child_process';

const PASTE = `tell application "System Events"
  set frontApp to name of first application process whose frontmost is true
  keystroke "v" using command down
end tell
return frontApp`;

function run(command: string, args: string[], input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(command, args, (err, stdout, stderr) => (err ? reject(new Error(stderr || err.message)) : resolve(stdout)));
    if (input !== undefined) child.stdin?.end(input);
  });
}

// Pastes the text at the cursor and resolves with the name of the app it went into.
export async function typeAtCursor(text: string): Promise<string> {
  if (process.platform !== 'darwin') throw new Error('Typing at the cursor only works on macOS.');
  const before = await run('pbpaste', []); // put your clipboard back afterwards
  await run('pbcopy', [], text);
  try {
    return (await run('osascript', ['-e', PASTE])).trim();
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    if (/not allowed|1002|-1743|-25211/.test(reason)) {
      throw new Error(
        'macOS blocked the typing. In System Settings, open Privacy & Security, then Accessibility, and switch on the terminal app this server runs in. Then try again.',
      );
    }
    throw err;
  } finally {
    setTimeout(() => void run('pbcopy', [], before).catch(() => {}), 500); // after the paste has landed
  }
}
