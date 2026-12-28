import { describe, expect, test } from 'bun:test';
import { findFunction, runFunction } from '../alchemy/functions';
import { createStepRunner, runSteps, STEP_TEXT_LIMIT, type StepResults } from '../alchemy/run-steps';
import { applyCommands } from '../automation/commands';
import { describeNode } from '../automation/describe';
import { findOnBoard } from '../automation/find';
import { createInputProjection, createNodeProjection } from '../components/flow-projection';
import { addStep, connectStep, disconnectStep, freezeStep, inputLines, inputProblem, setStepFunction, stepReader, toggleStep } from '../alchemy/steps';
import { addNodes, createEmptyBoard, createTextNode, deleteNodes, parseBoard, updateText } from '../domain/board';
import { findNode, worldBounds } from '../domain/geometry';
import { duplicateSelection } from '../domain/groups';
import { createMirror } from '../domain/mirrors';
import { contentSignature } from '../domain/search';
import { STEP_MIN_HEIGHT, type Board, type StepNode } from '../domain/types';
import { planCopy } from '../editor/copy-contents';
import { buildContentIndex, queryBoard } from '../search/query';

const measure = () => 40;

function step(id: string, functionId: string, inputId?: string, option?: string): StepNode {
  return { id, kind: 'step', x: 0, y: 0, width: 240, height: 160, functionId, ...(inputId ? { inputId } : {}), ...(option ? { option } : {}) };
}

function boardWith(text: string, ...steps: StepNode[]): Board {
  return addNodes(createEmptyBoard(), [{ ...createTextNode({ x: 0, y: 0 }, text), id: 'note' }, ...steps]);
}

async function resultsOf(board: Board) {
  const { results } = await runSteps(board.nodes);
  return Object.fromEntries([...results].map(([id, result]) => [id, result.ok ? result.text : `! ${result.error}`]));
}

describe('extract field', () => {
  const field = async (json: string, path: string) => {
    const outcome = await runFunction(findFunction('json-field')!, json, path);
    return outcome.ok ? outcome.text : `! ${outcome.error}`;
  };
  const json = '{"user":{"items":[{"email":"a\\nb"},{"id":12345678901234567890}],"odd key":true},"twice":1,"twice":2}';

  test('follows simple paths', async () => {
    expect(await field(json, 'user.items[0].email')).toBe('a\nb');
    expect(await field(json, '$.user["odd key"]')).toBe('true');
    expect(await field(json, "user['odd key']")).toBe('true');
    expect(await field('[[1,2],[3]]', '[0][1]')).toBe('2');
    expect(await field('{"$ref":"x"}', '$ref')).toBe('x');
  });

  test('keeps numbers exact and takes the last repeated key', async () => {
    expect(await field(json, 'user.items[1].id')).toBe('12345678901234567890');
    expect(await field(json, 'twice')).toBe('2');
  });

  test('says what is wrong', async () => {
    expect(await field(json, '')).toContain('Type which field');
    expect(await field(json, 'user.name')).toBe('! There is no "name" in user.');
    expect(await field(json, 'a[')).toContain('not valid');
    expect(await field('{"a":1}', 'constructor')).toContain('There is no');
  });
});

describe('running steps', () => {
  test('passes each result to the next step', async () => {
    const board = boardWith('eyJhIjoxfQ==', step('b', 'json-format', 'a'), step('a', 'base64-decode', 'note'));
    expect(await resultsOf(board)).toEqual({ a: '{"a":1}', b: '{\n  "a": 1\n}' });
  });

  test('a failed step stops only the steps after it', async () => {
    const results = await resultsOf(boardWith('hi', step('bad', 'json-format', 'note'), step('after', 'upper', 'bad'), step('other', 'upper', 'note')));
    expect(results.bad).toContain('!');
    expect(results.after).toBe('! Waiting for the step before this one.');
    expect(results.other).toBe('HI');
  });

  test('survives loops, missing inputs, unknown functions and protected notes', async () => {
    const board = boardWith('hi', step('x', 'upper', 'y'), step('y', 'upper', 'x'), step('alone', 'upper'), step('gone', 'upper', 'nothing'), step('new', 'from-the-future', 'note'));
    const results = await resultsOf(board);
    expect(results.x).toContain('its own result');
    expect(results.alone).toContain('Not connected');
    expect(results.gone).toContain('Not connected');
    expect(results.new).toContain('cannot run');
    const secret = { ...board, nodes: board.nodes.map((node) => (node.id === 'note' ? { ...node, protection: {} as never } : node)) } as Board;
    expect((await resultsOf(addNodes(secret, [step('s', 'upper', 'note')]))).s).toContain('protected');
  });

  test('reads a mirror through its original and refuses very long text', async () => {
    const made = createMirror(boardWith('hi'), 'note');
    if ('error' in made) throw new Error(made.error);
    const { board, id } = made;
    expect((await resultsOf(addNodes(board, [step('s', 'upper', id)]))).s).toBe('HI');
    expect((await resultsOf(boardWith('a'.repeat(STEP_TEXT_LIMIT + 1), step('s', 'upper', 'note')))).s).toContain('too long');
  });

  test('the runner ignores moves and reports only real changes', async () => {
    const seen: StepResults[] = [];
    const runner = createStepRunner((results) => seen.push(results));
    const settle = () => new Promise((resolve) => setTimeout(resolve, 15));
    const board = boardWith('hi', step('s', 'upper', 'note'), step('t', 'trim', 'note'));
    runner.update(board.nodes);
    await settle();
    runner.update(board.nodes.map((node) => ({ ...node, x: node.x + 10 })));
    await settle();
    expect(seen).toHaveLength(1);
    runner.update(updateText(board, 'note', 'hi ').nodes);
    await settle();
    expect(seen).toHaveLength(2);
    expect(seen[1]!.get('s')).toEqual({ ok: true, text: 'HI ', look: { presentation: 'text' } });
    runner.update(boardWith('hi').nodes);
    await settle();
    expect(seen.at(-1)!.size).toBe(0);
    runner.stop();
  });
});

describe('steps on the board', () => {
  test('are saved without results and stay readable', () => {
    const board = boardWith('hi', step('s', 'json-field', 'note', 'a.b'), step('odd', 'from-the-future', 'missing'));
    expect(parseBoard(JSON.parse(JSON.stringify(board)))).toEqual(board);
    expect(parseBoard({ ...JSON.parse(JSON.stringify(board)), schemaVersion: 18 })).toBeNull();
  });

  test('keep their place when an input goes away', () => {
    const board = deleteNodes(boardWith('hi', step('s', 'upper', 'note')), ['note']).board;
    expect(parseBoard(JSON.parse(JSON.stringify(board)))).toEqual(board);
    expect(inputLines(board.nodes)).toEqual([]);
  });

  test('connect without loops and disconnect', () => {
    let board = boardWith('hi', step('a', 'upper', 'note'), step('b', 'upper', 'a'));
    expect(inputProblem(board, 'a', 'b')).toContain('own result');
    expect(inputProblem(board, 'a', 'a')).toContain('own result');
    expect(connectStep(board, 'a', 'b')).toBe(board);
    board = connectStep(board, 'b', 'note');
    expect(inputLines(board.nodes).map(({ sourceId }) => sourceId)).toEqual(['note', 'note']);
    board = disconnectStep(board, 'b');
    expect((findNode(board, 'b') as StepNode).inputId).toBe(undefined);
    expect(board.edges).toHaveLength(0);
  });

  test('are added beside their input, change function, shrink and open', () => {
    const added = addStep(boardWith('hi'), 'note', findFunction('json-field')!, 'a', null, measure);
    const made = findNode(added.board, added.id) as StepNode;
    expect(made.x).toBeGreaterThan(0);
    expect(made.option).toBe('a');
    const changed = setStepFunction(added.board, added.id, 'upper', '');
    expect((findNode(changed, added.id) as StepNode).option).toBe(undefined);
    const small = toggleStep(changed, added.id, null, false, measure);
    expect(findNode(small, added.id)!.height).toBe(STEP_MIN_HEIGHT);
    expect(findNode(toggleStep(small, added.id, null, false, measure), added.id)!.height).toBeGreaterThan(STEP_MIN_HEIGHT);
  });

  test('freezing keeps the id, so later steps keep working', async () => {
    const board = boardWith('{"a":1}', step('s', 'json-format', 'note'), step('t', 'upper', 's'));
    const { results } = await runSteps(board.nodes);
    const frozen = freezeStep(board, 's', results.get('s'));
    const note = findNode(frozen, 's')!;
    expect(note.kind === 'text' && note.codeLanguage).toBe('json');
    expect((await resultsOf(updateText(frozen, 'note', 'changed'))).t).toBe('{\n  "A": 1\n}');
    expect(parseBoard(JSON.parse(JSON.stringify(frozen)))).toEqual(frozen);
    expect(freezeStep(board, 's', undefined)).toBe(board);
  });
});

describe('steps in the rest of canvas', () => {
  const live = async (board: Board) => (await runSteps(board.nodes)).results;

  test('search finds results without waiting for a note edit', async () => {
    const board = boardWith('aGVsbG8gd29ybGQ=', step('s', 'base64-decode', 'note'));
    const results = await live(board);
    const index = buildContentIndex(board.nodes, stepReader(results));
    const found = queryBoard(board.nodes, index, 'hello world', new Date());
    expect(found.results.map((hit) => [hit.id, hit.kind])).toEqual([['s', 'step']]);
    expect(contentSignature(board.nodes, stepReader(results)) === contentSignature(board.nodes)).toBe(false);
  });

  test('copies keep their chain, or the original input when it was left behind', () => {
    const board = boardWith('hi', step('a', 'upper', 'note'), step('b', 'upper', 'a'));
    const next = duplicateSelection(board, ['a', 'b']);
    const copies = next.nodes.slice(board.nodes.length) as StepNode[];
    expect(copies).toHaveLength(2);
    expect(copies.map((copy) => copy.inputId)).toEqual(['note', copies[0]!.id]);
  });

  test('an unchanged step and its arrow keep their identity', async () => {
    const board = boardWith('hi', step('s', 'upper', 'note'));
    const projection = createNodeProjection();
    const input = { selected: new Set<string>(), editingId: null, readOnly: false, unlocked: new Map(), registry: null, library: new Map(), results: await live(board) };
    const first = projection.project(board.nodes, input);
    expect(projection.project(board.nodes, input)[1]).toBe(first[1]!);
    expect(projection.project(board.nodes, { ...input, results: new Map() })[1] === first[1]).toBe(false);
    const arrows = createInputProjection();
    const drawn = arrows.project(board.nodes, new Set());
    expect(drawn.map(({ source, target }) => [source, target])).toEqual([['note', 's']]);
    expect(arrows.project([...board.nodes], new Set())).toBe(drawn);
  });

  test('Shift+C copies the result', async () => {
    const board = boardWith('hi', step('s', 'upper', 'note'), step('bad', 'json-format', 'note'));
    const results = await live(board);
    expect(planCopy(board, ['s'], () => undefined, results)).toEqual({ kind: 'text', text: 'HI', done: 'Result copied.' });
    expect(planCopy(board, ['bad'], () => undefined, results).kind).toBe('none');
  });

  test('an AI can create, chain, change and read steps', async () => {
    const made = applyCommands(boardWith('{"a":{"b":7}}'), [
      { command: 'create_step', ref: 'one', input: 'note', function: 'json-field', option: 'a' },
      { command: 'create_step', ref: 'two', input: 'one', function: 'json-minify' },
    ]);
    if (!made.ok) throw new Error(made.error);
    const { one = '', two = '' } = made.refs;
    const results = await live(made.board);
    expect(describeNode(made.board, findNode(made.board, two)!, 2000, results)).toEqual({ id: two, kind: 'step', ...worldBounds(made.board.nodes, findNode(made.board, two)!), function: 'json-minify', input: one, result: '{"b":7}' });
    const reached = findOnBoard(made.board, { connectedTo: ['note'], kind: 'step' }, results) as { nodes: { id: string }[] };
    expect(reached.nodes.map(({ id }) => id)).toEqual([one, two]);
    const loop = applyCommands(made.board, [{ command: 'edit_step', id: one, input: two }]);
    expect(!loop.ok && loop.error).toContain('own result');
    const changed = applyCommands(made.board, [{ command: 'edit_step', id: one, option: 'a.b' }, { command: 'edit_step', id: two, disconnect: true }]);
    if (!changed.ok) throw new Error(changed.error);
    expect((await resultsOf(changed.board))[one]).toBe('7');
    expect((await resultsOf(changed.board))[two]).toContain('Not connected');
    expect(applyCommands(made.board, [{ command: 'create_step', input: 'note', function: 'shuffle' }]).ok).toBe(false);
  });
});
