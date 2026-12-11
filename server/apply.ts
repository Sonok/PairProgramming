// "Fill out this application": builds the task the browser worker gets for a job
// application. Your details come from applicant.md and the agent's notes, both kept
// out of git. Only files in uploads/ can be attached. The form is never submitted.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { readMemory } from './memory.ts';

const ROOT = path.join(import.meta.dirname, '..');
const FILE = path.resolve(process.env.APPLICANT_FILE || path.join(ROOT, 'applicant.md'));
// The browser control server runs in this folder and can attach files from nowhere else.
export const UPLOADS = path.join(ROOT, 'uploads');

export const applicantFile = () => FILE;

const uploads = () => (existsSync(UPLOADS) ? readdirSync(UPLOADS).filter((name) => !name.startsWith('.')) : []);

// site: a web address to open first; without one, the form is whatever is already open.
// extra: anything the developer said about this application in particular.
export function applicationTask(site?: string, extra?: string): string {
  const details = existsSync(FILE) ? readFileSync(FILE, 'utf8').trim() : '';
  const notes = readMemory();
  if (!details && !notes) throw new Error(`There are no applicant details yet. Fill in ${FILE} first.`);
  const files = uploads();
  return `Fill out a job application for the user.

Where: ${
    site
      ? `open ${site}.`
      : 'the application is already open in the browser window. List the tabs and use the one showing a job application; if none does, stop and say so.'
  }
${extra ? `The user also said: ${extra}\n` : ''}
How:
- Read the whole form first, then fill in every field you can from the details below. Go through every page or step of the form, using Next or Continue, up to the final review.
- NEVER press the final Submit, Apply, or Send button. The user reviews the form and submits it themselves.
- Use only facts from the details below. Do not invent anything: no dates, addresses, numbers, or answers.
- Work authorization, sponsorship, salary, start date, and the voluntary questions (gender, race, veteran, disability): answer only if the details give the answer. Otherwise leave them untouched.
- For open questions such as "Why do you want to work here?" write two to four honest sentences from the user's real experience and what the page says about the job.
- For dropdowns and choices, pick the option that matches the details most closely. If nothing matches, leave it.
- ${files.length ? `Files you can attach, by exact path: ${files.map((name) => path.join(UPLOADS, name)).join(', ')}. Attach the resume where the form asks for one.` : 'There is no resume file to attach; leave upload fields empty.'}
- If the page wants an account or a login, stop and say so. Never type a password.
- Finish by saying how much you filled in and naming every field you left empty, so the user knows what to finish by hand. Remind them it has not been submitted.

<applicant_details>
${details}
</applicant_details>

<other_notes_about_the_user>
${notes}
</other_notes_about_the_user>`;
}
