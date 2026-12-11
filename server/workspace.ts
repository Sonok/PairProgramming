// The folder Claude writes in. It starts at WORKSPACE_DIR (or ./workspace) and can
// be changed by voice to any folder inside your home folder.
import { mkdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const HOME = realpathSync.native(homedir());

let folder = path.resolve(process.env.WORKSPACE_DIR || path.join(import.meta.dirname, '..', 'workspace'));
mkdirSync(folder, { recursive: true });

export const currentFolder = () => folder;

// Switches to a folder named out loud, such as "Desktop", "Documents/notes", or a
// full path, creating it if needed. Throws if it is somewhere Claude shouldn't write.
export function chooseFolder(spoken: string): string {
  let wanted = spoken.trim().replace(/^~(?=$|\/)/, HOME);
  if (!path.isAbsolute(wanted)) wanted = path.join(HOME, wanted);
  wanted = path.resolve(wanted);
  check(wanted);
  mkdirSync(wanted, { recursive: true });
  const real = realpathSync.native(wanted); // follows links, and fixes "desktop" to "Desktop"
  check(real);
  return (folder = real);
}

// Allowed: folders inside home. Not allowed: home itself, hidden folders (.ssh,
// .config, ...) and Library, where an edit could change how your machine behaves.
function check(dir: string) {
  const parts = path.relative(HOME, dir).split(path.sep);
  if (!parts[0] || parts[0] === '..' || path.isAbsolute(parts[0])) {
    throw new Error('Pick a folder inside your home folder, such as Desktop or Documents/notes.');
  }
  if (parts[0] === 'Library' || parts.some((part) => part.startsWith('.'))) {
    throw new Error('Claude is not allowed to write in hidden or system folders.');
  }
}
