/**
 * Measures how well a model edits a canvas, with the basic tools and with the full set.
 * Every run gets its own in-memory board, so no open canvas tab is touched.
 *
 *   bun mcp/eval.ts --model <model> [--effort low] [--tools basic|full] [--task flowchart] [--repeat 3]
 *
 * It uses the signed-in Codex account and its quota.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { openBridge } from '../src/automation/bridge';
import { headlessCanvas } from '../src/automation/headless';
import { BRIDGE_ORIGINS, randomToken } from '../src/automation/protocol';
import { TASKS, type Task } from './tasks';

const TIMEOUT_MS = 6 * 60_000;
const { values } = parseArgs({
  options: { model: { type: 'string' }, effort: { type: 'string' }, tools: { type: 'string' }, task: { type: 'string' }, repeat: { type: 'string', default: '1' } },
});
if (!values.model) {
  console.error('Choose a model, for example: bun mcp/eval.ts --model <model>');
  process.exit(1);
}

type Result = { task: string; tools: string; problems: string[]; calls: number; failedCalls: number; tokens: number; seconds: number };

// Bun sends no Origin, and the server only accepts a canvas page.
const NativeWebSocket = globalThis.WebSocket;
globalThis.WebSocket = class extends NativeWebSocket {
  constructor(url: string) {
    super(url, { headers: { Origin: BRIDGE_ORIGINS[0] } } as never);
  }
} as typeof WebSocket;

async function run(task: Task, tools: string): Promise<Result> {
  const { state, api } = headlessCanvas();
  if (task.setup.length > 0) {
    const ready = api.apply(task.setup);
    if (!ready.ok) throw new Error(`${task.name}: ${ready.error}`);
  }
  const start = state.board;
  state.undone = [];
  const key = randomToken();
  const port = 49_000 + Math.floor(Math.random() * 10_000);
  const bridge = openBridge({ key, api: () => api, onState: () => {}, url: `ws://127.0.0.1:${port}` });
  const folder = mkdtempSync(join(tmpdir(), 'canvas-eval-'));
  const settings = {
    'mcp_servers.canvas.command': process.execPath,
    'mcp_servers.canvas.args': [join(import.meta.dir, 'server.ts')],
    'mcp_servers.canvas.env.CANVAS_KEY': key,
    'mcp_servers.canvas.env.CANVAS_PORT': String(port),
    'mcp_servers.canvas.env.CANVAS_TOOLS': tools,
    'mcp_servers.canvas.default_tools_approval_mode': 'approve',
    ...(values.effort ? { model_reasoning_effort: values.effort } : {}),
  };
  const began = Date.now();
  const codex = Bun.spawn([
    'codex', 'exec', '--json', '--ephemeral', '--ignore-user-config', '--skip-git-repo-check', '-s', 'read-only', '-C', folder, '-m', values.model ?? '',
    ...Object.entries(settings).flatMap(([name, value]) => ['-c', `${name}=${JSON.stringify(value)}`]),
    `${task.prompt} Use only the canvas tools.`,
  ], { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
  const timer = setTimeout(() => codex.kill(), TIMEOUT_MS);
  const [output, errors] = await Promise.all([new Response(codex.stdout).text(), new Response(codex.stderr).text()]);
  const code = await codex.exited;
  clearTimeout(timer);
  bridge.close();
  rmSync(folder, { recursive: true, force: true });

  let calls = 0;
  let failedCalls = 0;
  let tokens = 0;
  let failure = '';
  for (const line of output.split('\n')) {
    let event: { type?: string; message?: string; error?: { message?: string }; item?: { type?: string; status?: string }; usage?: { input_tokens?: number; output_tokens?: number } };
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.type === 'item.completed' && event.item?.type === 'mcp_tool_call') {
      calls += 1;
      if (event.item.status === 'failed') failedCalls += 1;
    }
    if (event.type === 'turn.completed') tokens += (event.usage?.input_tokens ?? 0) + (event.usage?.output_tokens ?? 0);
    if (event.type === 'turn.failed' || event.type === 'error') failure = event.error?.message ?? event.message ?? 'Codex failed.';
  }
  // A quota or setup failure says nothing about the tools, so it stops the comparison.
  if (code !== 0 && calls === 0) throw new Error(failure || errors.trim() || `Codex exited with ${code}.`);
  return { task: task.name, tools, problems: task.check(state.board, start), calls, failedCalls, tokens, seconds: Math.round((Date.now() - began) / 1000) };
}

const chosen = TASKS.filter((task) => !values.task || task.name === values.task);
if (chosen.length === 0) {
  console.error(`No such task. Tasks: ${TASKS.map((task) => task.name).join(', ')}`);
  process.exit(1);
}
const results: Result[] = [];
try {
  for (let round = 0; round < Math.max(1, Number(values.repeat) || 1); round += 1) {
    for (const task of chosen) {
      for (const tools of values.tools ? [values.tools] : ['basic', 'full']) {
        const result = await run(task, tools);
        results.push(result);
        console.log(`${result.problems.length === 0 ? 'pass' : 'FAIL'}  ${tools.padEnd(5)}  ${task.name}  ${result.calls} calls, ${result.seconds} s${result.problems.length > 0 ? `\n        ${result.problems.slice(0, 4).join('\n        ')}` : ''}`);
      }
    }
  }
} catch (error) {
  console.error(`Stopped: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
}
if (results.length > 0) {
  console.table(['basic', 'full'].filter((tools) => results.some((result) => result.tools === tools)).map((tools) => {
    const own = results.filter((result) => result.tools === tools);
    const mean = (pick: (result: Result) => number) => Math.round(own.reduce((sum, result) => sum + pick(result), 0) / own.length * 10) / 10;
    return { tools, passed: `${own.filter((result) => result.problems.length === 0).length}/${own.length}`, calls: mean((result) => result.calls), failedCalls: mean((result) => result.failedCalls), tokens: mean((result) => result.tokens), seconds: mean((result) => result.seconds) };
  }));
}
