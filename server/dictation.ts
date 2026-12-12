// Typing mode: what you say is typed at the cursor as you say it, in any app. This keeps
// track of what has been typed so it can be cleaned up, cleared, or sent.
import { backspace, pressReturn, typeText } from './typing.ts';

// Spoken commands. When one is heard, its own words are taken back off the line.
const COMMANDS = {
  send: /\s*\b(please\s+)?(send( it| that)?|submit( it| that)?|enter|press enter|hit enter|run it)\W*$/i,
  clear: /\s*\b(scratch that|clear( it| that| the line)?|delete( it| that)|start over)\W*$/i,
  polish: /\s*\b(clean( it| that)? up|polish( it| that)?|fix( it| that)? up|autocomplete|finish( it| that)?)\W*$/i,
  mute: /\s*\bmute( mode)?\W*$/i,
  mode: /\s*\b(talk|agent|chrome|typing|terminal) mode\W*$/i,
};

export class Dictation {
  private line = ''; // what has been typed and not yet sent or cleared
  private app = '';

  // `report` tells the page what is going on: which app is being typed into, and errors.
  constructor(private report: (kind: 'step' | 'error', text: string) => void) {}

  get text() {
    return this.line;
  }

  // Types one piece of speech as it arrives.
  hear(words: string) {
    const piece = words.replace(/\s*[\r\n]+\s*/g, ' ');
    if (!piece) return;
    this.line += piece;
    this.run(typeText(piece));
  }

  // Takes a spoken command's own words back off the line.
  private async unsay(command: keyof typeof COMMANDS) {
    const spoken = this.line.match(COMMANDS[command])?.[0] ?? '';
    this.line = this.line.slice(0, this.line.length - spoken.length);
    await backspace(spoken.length);
  }

  async send() {
    await this.unsay('send');
    const app = await pressReturn();
    this.line = '';
    return app;
  }

  async clear() {
    await this.unsay('clear');
    await backspace(this.line.length);
    this.line = '';
  }

  // Swaps what was dictated for a cleaned-up version.
  async replace(rewrite: (draft: string) => Promise<string>) {
    await this.unsay('polish');
    const draft = this.line;
    if (!draft.trim()) throw new Error('Nothing has been dictated yet.');
    const better = (await rewrite(draft)).replace(/\s*[\r\n]+\s*/g, ' ').trim();
    // Anything said while the rewrite was running stays on the end.
    const since = this.line.slice(draft.length);
    await backspace(this.line.length);
    this.line = better + since;
    await typeText(this.line);
  }

  // Takes a "computer" command back off the line: everything from where it starts. With
  // `leaving`, the line is then forgotten, as when typing mode ends. The line is updated
  // before this returns, so speech that arrives next is tracked correctly.
  take(command: RegExp, leaving = false) {
    const at = this.line.search(command);
    const count = at < 0 ? 0 : this.line.length - at;
    this.line = leaving ? '' : this.line.slice(0, this.line.length - count);
    if (leaving) this.app = '';
    this.run(backspace(count));
  }

  // Called on "mute": removes that word from the line. The line itself is kept for after unmuting.
  async pause() {
    await this.unsay('mute');
  }

  // Called when the mode changes by voice: removes the words "talk mode" and forgets the line.
  async leave() {
    await this.unsay('mode');
    this.line = '';
    this.app = '';
  }

  private run(typing: Promise<string>) {
    typing.then(
      (app) => {
        if (app && app !== this.app) this.report('step', `Typing into ${(this.app = app)}`);
      },
      (err: Error) => this.report('error', err.message),
    );
  }
}
