// "Fill out this application": builds the task the browser worker gets for a job
// application. Your details come from applicant.md and the agent's notes, both kept
// out of git. No file is attached: the resume is left for you. The form is never submitted.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { readMemory } from './memory.ts';

const ROOT = path.join(import.meta.dirname, '..');
const FILE = path.resolve(process.env.APPLICANT_FILE || path.join(ROOT, 'applicant.md'));
// The browser control server runs in this folder, so it can reach no other files on this machine.
export const UPLOADS = path.join(ROOT, 'uploads');

export const applicantFile = () => FILE;

// site: a web address to open first; without one, the form is whatever is already open.
// extra: anything the developer said about this application in particular.
export function applicationTask(site?: string, extra?: string): string {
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
- Do NOT attach or upload any file, the resume included. Leave every upload field empty, and do not use a form's "autofill from resume" option. The user attaches the resume themselves.
- If the page wants an account or a login, stop and say so. Never type a password.
- When you are done, start your reply with "The application is filled in." Then say how much you filled in and name every field you left empty, so the user knows what to finish by hand. Remind them that the resume is not attached and that nothing has been submitted. Keep it to a few plain spoken sentences: no markdown, no lists.

<applicant_details>
${details}
</applicant_details>

<other_notes_about_the_user>
${notes}
</other_notes_about_the_user>`;
}
