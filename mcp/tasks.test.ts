import { expect, test } from 'bun:test';
import { headlessCanvas } from '../src/automation/headless';
import { TASKS } from './tasks';

for (const task of TASKS) {
  test(`eval task ${task.name} starts unsolved and can be solved`, async () => {
    const { state, api } = headlessCanvas();
    if (task.setup.length > 0) expect(api.apply(task.setup)).toEqual(expect.objectContaining({ ok: true }) as never);
    const start = state.board;
    expect(task.check(start, start).length).toBeGreaterThan(0);
    const reply = (await task.solve(api, start)) as { ok: boolean; error?: string };
    expect(reply.error).toBe(undefined);
    expect(task.check(state.board, start)).toEqual([]);
  });
}
