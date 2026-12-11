// What the voice agent remembers about you between sessions: one Markdown file,
// memory.md, kept out of git. Edit it by hand any time. It is read each time a
// session connects, and the agent adds to it when you tell it to remember something.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const FILE = path.resolve(process.env.MEMORY_FILE || path.join(import.meta.dirname, '..', 'memory.md'));
const MAX_CHARS = 20_000; // more than this is not sent to the model

export const memoryFile = () => FILE;

export function readMemory(): string {
  if (!existsSync(FILE)) return '';
  return readFileSync(FILE, 'utf8').trim().slice(0, MAX_CHARS);
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

// Adds a note under a "## Topic" heading, creating the heading if it is new.
export function remember(topic: string, note: string): string {
  topic = oneLine(topic).replace(/^#+\s*/, '') || 'Other';
  note = oneLine(note).replace(/^[-*]\s*/, '');
  if (!note) throw new Error('There was nothing to remember.');
  const lines = existsSync(FILE) ? readFileSync(FILE, 'utf8').trimEnd().split('\n') : ['# About me', ''];
  const heading = lines.findIndex((line) => /^##\s/.test(line) && line.replace(/^##\s*/, '').trim().toLowerCase() === topic.toLowerCase());
  if (heading < 0) {
    lines.push('', `## ${topic}`, '', `- ${note}`);
  } else {
    // Put it after the last line of that section.
    let end = lines.findIndex((line, i) => i > heading && /^#{1,2}\s/.test(line));
    if (end < 0) end = lines.length;
    while (end > heading + 1 && !lines[end - 1].trim()) end--;
    lines.splice(end, 0, `- ${note}`);
  }
  writeFileSync(FILE, `${lines.join('\n')}\n`);
  return `${topic}: ${note}`;
}

// Removes every remembered note that mentions the text. Returns the notes removed.
export function forget(text: string): string[] {
  const wanted = oneLine(text).toLowerCase();
  if (!wanted || !existsSync(FILE)) return [];
  const removed: string[] = [];
  const kept = readFileSync(FILE, 'utf8').split('\n').filter((line) => {
    const isNote = /^\s*[-*]\s/.test(line) && line.toLowerCase().includes(wanted);
    if (isNote) removed.push(line.replace(/^\s*[-*]\s*/, ''));
    return !isNote;
  });
  if (removed.length) writeFileSync(FILE, kept.join('\n'));
  return removed;
}
