// "Fill out this application": builds the task the browser worker gets for a job
// application. Your details come from applicant.md and the agent's notes, both kept
// out of git. The only file it may attach is the resume you chose for this application,
// which can be anywhere in your Downloads, Desktop, or Documents. The form is never submitted.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readMemory } from './memory.ts';

const ROOT = path.join(import.meta.dirname, '..');
const FILE = path.resolve(process.env.APPLICANT_FILE || path.join(ROOT, 'applicant.md'));
// The browser control server runs in this folder, so it can reach no other files on this machine.
export const UPLOADS = path.join(ROOT, 'uploads');

export const applicantFile = () => FILE;

// Where resumes are looked for: uploads/ and the folders people keep documents in.
const HOME = os.homedir();
const PLACES = [UPLOADS, ...['Downloads', 'Desktop', 'Documents'].map((name) => path.join(HOME, name))];

interface Found {
  file: string; // full path
  changed: number; // when it was last modified
}

const RESUME_MAX_BYTES = 5_000_000; // anything larger is a book or a scan, not a resume

// Every PDF and Word file of resume size in those folders, a few levels deep, newest first.
function documents(): Found[] {
  const found: Found[] = [];
  const walk = (folder: string, depth: number) => {
    let entries;
    try {
      entries = readdirSync(folder, { withFileTypes: true });
    } catch {
      return; // missing, or macOS has not allowed access to it
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        if (depth < 4) walk(file, depth + 1);
      } else if (/\.(pdf|docx?)$/i.test(entry.name)) {
        try {
          const info = statSync(file);
          if (info.size <= RESUME_MAX_BYTES) found.push({ file, changed: info.mtimeMs });
        } catch {}
      }
    }
  };
  for (const place of PLACES) walk(place, 0);
  return found.sort((a, b) => b.changed - a.changed);
}

const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '');
const FILLER = ['the', 'one', 'version', 'resume', 'my', 'pdf', 'docx', 'doc', 'file', 'called', 'named', 'its', 'it', 'in', 'for', 'from', 'download', 'downloads', 'desktop', 'documents', 'folder', 'underscore', 'dot'];

// Finds the resume the developer named out loud. Speech gets names slightly wrong
// ("Sonakshi ... Akuna QSD" for Sonok_Mahapatra_Resume_AkunaQSD.pdf), so files are ranked
// by how much of what was said appears in their name. Returns the file when one clearly
// wins, or the closest few to ask about.
export function findResume(said: string): { file?: string; closest: string[] } {
  const typed = said.replace(/^~(?=\/)/, HOME);
  if (path.isAbsolute(typed) && existsSync(typed) && statSync(typed).isFile()) return { file: typed, closest: [] };
  const all = documents();
  const words = said.toLowerCase().replace(/\.(pdf|docx?)\b/g, ' ').split(/[^a-z0-9]+/).filter((word) => word.length > 1 && !FILLER.includes(word));
  const ranked = all
    .map((doc) => {
      const name = squash(path.basename(doc.file));
      return { doc, name, score: words.reduce((sum, word) => sum + (name.includes(word) ? word.length : 0), 0) };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || b.doc.changed - a.doc.changed);
  if (!ranked.length) return { closest: recentResumes(all) };
  const top = ranked.filter((entry) => entry.score === ranked[0].score);
  // "The Optiver one" means the Optiver resume, not some other file about Optiver.
  const named = top.filter((entry) => entry.name.includes('resume'));
  const best = named.length ? named : top;
  // Copies of one file, "Resume.pdf" and "Resume (1).pdf", count as the same: the newest is used.
  const same = (name: string) => name.replace(/\d+(?=(pdf|docx?)$)/, '');
  if (best.every((entry) => same(entry.name) === same(best[0].name))) return { file: best[0].doc.file, closest: [] };
  return { closest: unique(best.map((entry) => entry.doc.file)) };
}

const unique = (files: string[]) => [...new Set(files.map((file) => path.basename(file)))].slice(0, 6);

// The latest files with "resume" or "CV" in the name, to offer when nothing was named.
const recentResumes = (all: Found[]) => unique(all.filter((doc) => /resume|(^|[^a-z])cv([^a-z]|$)/i.test(path.basename(doc.file))).map((doc) => doc.file));

export const resumeSuggestions = () => recentResumes(documents());

// Puts the chosen resume in uploads/, the one folder the browser can attach from, and
// returns its name there. The browser still cannot reach the rest of the machine.
export function useResume(file: string): string {
  const name = path.basename(file);
  const copy = path.join(UPLOADS, name);
  if (path.resolve(file) !== copy) {
    mkdirSync(UPLOADS, { recursive: true });
    copyFileSync(file, copy);
  }
  return name;
}

// site: a web address to open first; without one, the form is whatever is already open.
// extra: anything the developer said about this application in particular.
// resume: the file in uploads/ the developer chose to attach; without one, nothing is attached.
export function applicationTask(site?: string, extra?: string, resume?: string): string {
  const details = existsSync(FILE) ? readFileSync(FILE, 'utf8').trim() : '';
  const notes = readMemory();
  if (!details && !notes) throw new Error(`There are no applicant details yet. Fill in ${FILE} first.`);
  return `Fill out a job application for the user.

Where: ${
    site
      ? `open ${site}.`
      : 'the application is already open in the browser window. List the tabs and use the one showing a job application; if none does, stop and say so.'
  }
${extra ? `The user also said: ${extra}\n` : ''}
How:
- Read the whole form first, then fill in every field you can from the details below. Go through every page or step of the form, using Next or Continue, up to the final review.
- Work fast, in as few steps as you can: one look at the page, one browser_fill_form call for all the text fields and checkboxes, one choose_options call for all the dropdowns, then one more of each for anything that did not take. The reply to each action already shows the page, so do not take extra snapshots or screenshots.
- NEVER press the final Submit, Apply, or Send button. The user reviews the form and submits it themselves.
- Use only facts from the details below. Do not invent anything: no dates, addresses, numbers, or answers.
- Work authorization, sponsorship, salary, start date, and the voluntary questions (gender, race, veteran, disability): answer only if the details give the answer. Otherwise leave them untouched.
- For open questions such as "Why do you want to work here?" write two to four honest sentences from the user's real experience and what the page says about the job.
- For dropdowns and choices, pick the option that matches the details most closely. If nothing matches, leave it.
- ${resume ? `Resume: the user chose ${path.join(UPLOADS, resume)}. Attach exactly that file where the form asks for a resume or CV. Attach no other file anywhere, and do not use a form's "autofill from resume" option.` : `Do NOT attach or upload any file, the resume included. Leave every upload field empty, and do not use a form's "autofill from resume" option. The user attaches the resume themselves.`}
- If the page wants an account or a login, stop and say so. Never type a password.
- When you are done, start your reply with "The application is filled in." Then say how much you filled in and name every field you left empty, so the user knows what to finish by hand. Say ${resume ? `that the resume ${resume} is attached, or that it could not be attached` : 'that the resume is not attached'}, and remind them that nothing has been submitted. Keep it to a few plain spoken sentences: no markdown, no lists.

<applicant_details>
${details}
</applicant_details>

<other_notes_about_the_user>
${notes}
</other_notes_about_the_user>`;
}
