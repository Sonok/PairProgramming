// Runs writing tasks in Claude Code, inside one workspace folder.
// Uses your existing Claude Code login; no API key involved.
import path from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';

export type ClaudeEventKind = 'start' | 'step' | 'done' | 'error';

const VOICE_RULES = `This task was spoken aloud by the developer and passed to you by a voice assistant. Nobody is at the keyboard.
- Do not ask questions. Make sensible choices and carry the task out.
- You can read and edit files in the working folder. You cannot run commands.
- Finish with one or two plain sentences saying what you did. They will be read aloud, so no markdown, code, or lists.`;

export class ClaudeWorker {
  private sessionId?: string; // kept so follow-ups like "make it shorter" have context
  private abort?: AbortController;

  constructor(
    private cwd: string,
    private onEvent: (kind: ClaudeEventKind, text: string) => void,
  ) {}

  get busy() {
    return !!this.abort;
  }

  // Stops the running task, if any. Returns whether there was one.
  cancel() {
    if (!this.abort) return false;
    this.abort.abort();
    return true;
  }

  // Runs one task and returns Claude's spoken summary. Throws if it fails or is stopped.
  async run(task: string): Promise<string> {
    if (this.abort) throw new Error('Claude is still working on the previous task.');
    const abort = (this.abort = new AbortController());
    this.onEvent('start', task);
    try {
      const run = query({
        prompt: task,
        options: {
          cwd: this.cwd,
          resume: this.sessionId,
          abortController: abort,
          systemPrompt: { type: 'preset', preset: 'claude_code', append: VOICE_RULES },
          settingSources: ['project'],
          // Edits inside the workspace are accepted without asking. Anything that
          // would need a person's approval is refused, since nobody can click.
          permissionMode: 'acceptEdits',
          disallowedTools: ['Bash'],
          canUseTool: async (tool) => ({
            behavior: 'deny',
            message: `${tool} is not available in voice mode. Only reading and editing files in the working folder is allowed.`,
          }),
        },
      });

      for await (const msg of run) {
        if ('session_id' in msg && msg.session_id) this.sessionId = msg.session_id;
        if (msg.type === 'assistant') {
          for (const block of msg.message.content) {
            if (block.type === 'tool_use') this.onEvent('step', this.describe(block.name, block.input));
          }
        } else if (msg.type === 'result') {
          if (msg.subtype !== 'success' || msg.is_error) {
            throw new Error(msg.subtype === 'success' ? msg.result : `Claude stopped early (${msg.subtype}).`);
          }
          this.onEvent('done', msg.result);
          return msg.result;
        }
      }
      throw new Error('Claude ended without a result.');
    } catch (err) {
      const reason = abort.signal.aborted ? 'Stopped.' : err instanceof Error ? err.message : String(err);
      this.onEvent('error', reason);
      throw new Error(reason);
    } finally {
      this.abort = undefined;
    }
  }

  // "Edit src/app.ts", "Read README.md", ...
  private describe(tool: string, input: unknown) {
    const args = (input ?? {}) as Record<string, unknown>;
    const target = args.file_path ?? args.path ?? args.pattern;
    if (typeof target !== 'string') return tool;
    return `${tool} ${path.isAbsolute(target) ? path.relative(this.cwd, target) || '.' : target}`;
  }
}
