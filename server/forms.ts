// One tool for the browser worker: choose options in many dropdowns in a single call.
// Application forms are full of custom dropdowns (Greenhouse has thirty on a page), and
// done by hand each one costs Claude a click, some typing, and another click, with the
// whole page read back every time. Here the clicking is a fixed script; Claude only
// supplies which dropdown gets which option.
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { z } from 'zod';

export interface Choice {
  field: string; // the dropdown's name as the page snapshot shows it, or a distinctive part of it
  option: string; // the option's text
  search?: string; // what to type to bring the option up, when not the option's own text
}

// Runs inside the browser control server, with `page` and the choices. Looks through every
// tab and frame, since forms often sit in an iframe. Never throws: each dropdown gets a result.
const SCRIPT = async (page: any, choices: Choice[]) => {
  const frames = page.context().pages().flatMap((tab: any) => tab.frames());
  const exactly = (text: string) => new RegExp(`^\\s*${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i');
  let home: any; // the frame the form is in, once found
  const find = async (name: string) => {
    for (const exact of [true, false]) {
      for (const frame of home ? [home, ...frames] : frames) {
        const box = frame.getByRole('combobox', { name, exact });
        if (await box.count().catch(() => 0)) {
          home = frame;
          return box.first();
        }
      }
    }
  };
  const results: Record<string, unknown>[] = [];
  for (const { field, option, search } of choices) {
    let box: any;
    try {
      box = await find(field);
      if (!box) {
        results.push({ field, result: 'no dropdown with this name' });
        continue;
      }
      if (await box.evaluate((el: Element) => el.tagName === 'SELECT')) {
        await box.selectOption({ label: option }, { timeout: 3000 });
        results.push({ field, result: 'ok' });
        continue;
      }
      await box.click({ timeout: 3000 });
      const typed = await box.evaluate((el: HTMLInputElement) => el.tagName === 'INPUT' && !el.readOnly);
      if (typed) await box.fill(search ?? option, { timeout: 3000 });
      const options = home.getByRole('option');
      const wanted = options.filter({ hasText: exactly(option) }).first();
      const found = await wanted.waitFor({ timeout: 2500 }).then(() => true, () => false);
      if (!found) {
        // Show what the dropdown does offer, so the next call can name a real option.
        // What the typed text brought up is the useful list (a school list has thousands);
        // only if that is empty, the dropdown's own first options.
        const listed = async () => (await options.allTextContents()).map((text: string) => text.trim()).filter((text: string) => !/^no (options|results)/i.test(text));
        let offered = await listed();
        if (!offered.length && typed) {
          await box.fill('');
          await options.first().waitFor({ timeout: 1500 }).catch(() => {});
          offered = await listed();
        }
        offered = offered.slice(0, 25);
        if (typed) await box.fill('').catch(() => {});
        await box.press('Escape').catch(() => {});
        results.push({ field, result: 'no such option', options: offered });
        continue;
      }
      await wanted.click({ timeout: 3000 });
      results.push({ field, result: 'ok' });
    } catch (err) {
      await box?.press('Escape').catch(() => {});
      results.push({ field, result: `failed: ${String(err instanceof Error ? err.message : err).split('\n')[0].slice(0, 160)}` });
    }
  }
  return results;
};

// Chooses the options through the browser control server at `url` and returns its report.
// The choices travel as data inside a fixed script, so nothing in them can run as code.
export async function chooseOptions(url: string, choices: Choice[]): Promise<string> {
  const client = new Client({ name: 'voice-pair-programmer-forms', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url)));
  try {
    const reply = await client.callTool({
      name: 'browser_run_code_unsafe',
      // __name is a helper the TypeScript loader leaves in the function's text.
      arguments: { code: `async (page) => { const __name = (fn) => fn; return (${SCRIPT.toString()})(page, ${JSON.stringify(choices)}); }` },
    });
    const text = (reply.content as { type: string; text?: string }[]).map((part) => part.text ?? '').join('\n');
    // The reply may go on to describe the whole page; only the per-dropdown results matter.
    const start = text.indexOf('[');
    const end = text.lastIndexOf('}]');
    return start >= 0 && end > start ? text.slice(start, end + 2) : text.slice(0, 2000);
  } finally {
    await client.close().catch(() => {});
  }
}

export function formTools(mcpUrl: () => Promise<string>) {
  return createSdkMcpServer({
    name: 'forms',
    version: '1.0.0',
    tools: [
      tool(
        'choose_options',
        'Choose options in many dropdowns (comboboxes) on the open page in one call. Much faster than clicking each one. Returns one result per dropdown; "no such option" comes with the options the dropdown does offer, so you can call again with a real one.',
        {
          choices: z
            .array(
              z.object({
                field: z.string().describe("The dropdown's name exactly as the page snapshot shows it, or a distinctive part of a long name."),
                option: z.string().describe('The exact text of the option to choose.'),
                search: z.string().optional().describe("Text to type to bring the option up, when it is not the option's own text, such as a school's short name."),
              }),
            )
            .describe('Every dropdown to set, in page order.'),
        },
        async ({ choices }) => ({ content: [{ type: 'text', text: await chooseOptions(await mcpUrl(), choices) }] }),
      ),
    ],
  });
}
