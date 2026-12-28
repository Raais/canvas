import type { CanvasApi } from '../src/automation/canvas-api';
import { warningsFor } from '../src/automation/checks';
import { nodeTitle } from '../src/automation/describe';
import { estimateNoteHeight } from '../src/automation/headless';
import { childrenOf, findNode, worldBounds } from '../src/domain/geometry';
import type { Board, BoardNode, Rect } from '../src/domain/types';

export type Task = {
  name: string;
  prompt: string;
  setup: Record<string, unknown>[];
  /** Returns what is wrong. An empty list means the task is done. */
  check(board: Board, start: Board): string[];
  /** A known good answer. The tests use it to prove the check can be met. */
  solve(api: CanvasApi, board: Board): Promise<unknown>;
};

const note = (ref: string, text: string, x: number, y: number, more: Record<string, unknown> = {}) => ({ command: 'create_note', ref, text, x, y, ...more });
const link = (from: string, to: string) => ({ command: 'link', from, to });

function named(board: Board, title: string): BoardNode | undefined {
  return board.nodes.find((node) => nodeTitle(board, node).trim().toLowerCase() === title.toLowerCase());
}

function idOf(board: Board, title: string): string {
  return named(board, title)?.id ?? `missing ${title}`;
}

function rectOf(board: Board, title: string): Rect {
  const node = named(board, title);
  return node ? worldBounds(board.nodes, node) : { x: Number.NaN, y: Number.NaN, width: 0, height: 0 };
}

function linked(board: Board, a: string, b: string): boolean {
  const ends = [idOf(board, a), idOf(board, b)];
  return board.edges.some((edge) => ends.includes(edge.sourceId) && ends.includes(edge.targetId));
}

function expectAll(checks: [boolean, string][]): string[] {
  return checks.filter(([passed]) => !passed).map(([, message]) => message);
}

/** Every layout problem on the board, whoever caused it. */
function untidy(board: Board): string[] {
  return warningsFor({ nodes: [], edges: [] }, board, estimateNoteHeight);
}

function untouched(board: Board, start: Board, except: string[]): [boolean, string] {
  const skip = new Set(except.map((title) => idOf(start, title)));
  const same = start.nodes.every((node) => skip.has(node.id) || JSON.stringify(findNode(board, node.id)) === JSON.stringify(node));
  return [same, 'Something else on the board changed.'];
}

const TOPICS = ['Hiring', 'Office move', 'Website', 'Newsletter', 'Pricing', 'Support hours', 'Travel', 'Security', 'Training', 'Suppliers'];
const FILLER = Array.from({ length: 40 }, (_, index) =>
  note(`f${index}`, `${TOPICS[index % 10]} ${Math.floor(index / 10) + 1}\nNotes for this topic, kept for later.`, (index % 8) * 300, 1200 + Math.floor(index / 8) * 200));

export const TASKS: Task[] = [
  {
    name: 'flowchart',
    prompt: 'On the canvas, make a flowchart with these five notes: "Order placed", "Payment check", "Packed", "Shipped", "Cancelled". Order placed leads to Payment check. Payment check leads to Packed and to Cancelled. Packed leads to Shipped. Use exactly those texts. Nothing may overlap.',
    setup: [],
    check: (board) => expectAll([
      [board.nodes.length === 5, 'There should be exactly five notes.'],
      [board.edges.length === 4, 'There should be exactly four links.'],
      [linked(board, 'Order placed', 'Payment check'), 'Order placed is not linked to Payment check.'],
      [linked(board, 'Payment check', 'Packed'), 'Payment check is not linked to Packed.'],
      [linked(board, 'Payment check', 'Cancelled'), 'Payment check is not linked to Cancelled.'],
      [linked(board, 'Packed', 'Shipped'), 'Packed is not linked to Shipped.'],
    ]).concat(untidy(board)),
    solve: (api) => api.createDiagram({
      notes: [{ ref: 'a', text: 'Order placed' }, { ref: 'b', text: 'Payment check' }, { ref: 'c', text: 'Packed' }, { ref: 'd', text: 'Shipped' }, { ref: 'e', text: 'Cancelled' }],
      links: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'b', to: 'e' }, { from: 'c', to: 'd' }],
    }),
  },
  {
    name: 'find-and-edit',
    prompt: 'One note on the canvas mentions the refund window. Change it from 14 days to 30 days. Keep the rest of its text, and change nothing else.',
    setup: [...FILLER, note('target', 'Customer policy\nThe refund window is 14 days.\nExchanges are always free.', 900, 2400)],
    check: (board, start) => expectAll([
      [board.nodes.some((node) => node.kind === 'text' && node.text === 'Customer policy\nThe refund window is 30 days.\nExchanges are always free.'), 'The note does not have the expected text.'],
      untouched(board, start, ['Customer policy']),
    ]),
    async solve(api) {
      const found = api.find({ text: 'refund window' });
      const [hit] = found.nodes as { id: string }[];
      return api.apply([{ command: 'edit_note', id: hit?.id, text: 'Customer policy\nThe refund window is 30 days.\nExchanges are always free.' }]);
    },
  },
  {
    name: 'color-connected',
    prompt: 'Give the sage background to the note "Billing" and to every note linked to it, directly or through other notes. Change no other notes.',
    setup: [
      ...FILLER.slice(0, 12),
      note('b', 'Billing', 0, 0), note('i', 'Invoices', 400, 0), note('t', 'Tax rules', 800, 0), note('r', 'Reminders', 400, 300), note('l', 'Late fees', 800, 300),
      note('o', 'Billing office address', 1300, 0), note('p', 'Paint colors', 1300, 300),
      link('b', 'i'), link('i', 't'), link('r', 'b'), link('l', 'r'), link('o', 'p'),
    ],
    check(board, start) {
      const wanted = ['Billing', 'Invoices', 'Tax rules', 'Reminders', 'Late fees'];
      return expectAll([
        ...wanted.map((title): [boolean, string] => {
          const node = named(board, title);
          return [node?.kind === 'text' && node.backgroundTone === 'sage', `${title} is not sage.`];
        }),
        untouched(board, start, wanted),
      ]);
    },
    async solve(api, board) {
      const found = api.find({ connectedTo: [idOf(board, 'Billing')] });
      return api.apply((found.nodes as { id: string }[]).map(({ id }) => ({ command: 'edit_note', id, background: 'sage' })));
    },
  },
  {
    name: 'place-below',
    prompt: 'Move the note "Risks" so it sits directly below the note "Goals", close to it but not overlapping. Do not move anything else.',
    setup: [note('g', 'Goals', 500, 100, { height: 260 }), note('r', 'Risks', -900, 700), note('o', 'Owners', 900, 100)],
    check(board, start) {
      const goals = rectOf(board, 'Goals');
      const risks = rectOf(board, 'Risks');
      const space = risks.y - (goals.y + goals.height);
      return expectAll([
        [space >= 0 && space <= 150, 'Risks is not just below Goals.'],
        [Math.abs(risks.x + risks.width / 2 - goals.x - goals.width / 2) <= 60, 'Risks is not lined up with Goals.'],
        untouched(board, start, ['Risks']),
      ]);
    },
    solve: (api, board) => api.arrange({ layout: 'beside', ids: [idOf(board, 'Risks')], of: idOf(board, 'Goals'), side: 'below' }),
  },
  {
    name: 'tidy-tree',
    prompt: 'The notes linked to "CEO" are a mess. Lay them out as a tidy top-down tree with "CEO" at the top and every note below the one it reports to. Nothing may overlap. Keep all links and texts.',
    setup: [
      note('ceo', 'CEO', 0, 0), note('cto', 'CTO', 60, 40), note('cfo', 'CFO', 120, 20), note('coo', 'COO', -80, -60),
      note('web', 'Web team', 30, 90), note('app', 'App team', 200, 60), note('pay', 'Payroll', 90, 120), note('ops', 'Warehouse', -40, 30),
      link('ceo', 'cto'), link('ceo', 'cfo'), link('coo', 'ceo'), link('cto', 'web'), link('cto', 'app'), link('cfo', 'pay'), link('ops', 'coo'),
    ],
    check(board, start) {
      const below = (parent: string, child: string): [boolean, string] => {
        const top = rectOf(board, parent);
        return [rectOf(board, child).y >= top.y + top.height, `${child} is not below ${parent}.`];
      };
      return expectAll([
        [board.nodes.length === start.nodes.length && board.edges.length === start.edges.length, 'Notes or links were added or removed.'],
        below('CEO', 'CTO'), below('CEO', 'CFO'), below('CEO', 'COO'), below('CTO', 'Web team'), below('CTO', 'App team'), below('CFO', 'Payroll'), below('COO', 'Warehouse'),
      ]).concat(untidy(board));
    },
    solve: (api, board) => api.arrange({ layout: 'tree', root: idOf(board, 'CEO') }),
  },
  {
    name: 'group',
    prompt: 'Put the three notes about the API into one group named "API". The group name must be visible, not covered by a note.',
    setup: [note('a', 'API limits', 0, 0), note('b', 'API keys', 300, 0), note('c', 'API errors', 600, 0), note('d', 'Lunch menu', 300, 400)],
    check(board) {
      const group = board.nodes.find((node) => node.kind === 'group');
      const inside = group ? childrenOf(board.nodes, group.id).map((node) => nodeTitle(board, node)).sort() : [];
      return expectAll([
        [group?.kind === 'group' && group.label === 'API', 'There is no group named API.'],
        [inside.join() === 'API errors,API keys,API limits', 'The group does not hold exactly the three API notes.'],
      ]).concat(untidy(board));
    },
    solve: async (api, board) => api.apply([{ command: 'group', label: 'API', ids: ['API limits', 'API keys', 'API errors'].map((title) => idOf(board, title)) }]),
  },
  {
    name: 'row',
    prompt: 'Line up the notes "Monday", "Tuesday", "Wednesday" and "Thursday" in one row, in that order from left to right, with their top edges level and no overlap.',
    setup: [note('w', 'Wednesday', 0, 0), note('m', 'Monday', 500, 330, { width: 320 }), note('t', 'Thursday', 90, 60), note('u', 'Tuesday', -300, 210)],
    check(board) {
      const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday'].map((day) => rectOf(board, day));
      return expectAll([
        [days.every((day) => Math.abs(day.y - (days[0]?.y ?? 0)) <= 1), 'The top edges are not level.'],
        [days.every((day, index) => index === 0 || day.x > (days[index - 1]?.x ?? 0)), 'The days are not in order.'],
      ]).concat(untidy(board));
    },
    solve: (api, board) => api.arrange({ layout: 'row', ids: ['Monday', 'Tuesday', 'Wednesday', 'Thursday'].map((day) => idOf(board, day)) }),
  },
  {
    name: 'extend',
    prompt: 'Add two new notes, "Ads" and "Events", and link each of them to the existing note "Marketing". Do not move or change anything that is already there, and do not cover it.',
    setup: [note('m', 'Marketing', 0, 0), note('s', 'Sales', 300, 0), note('p', 'Product', 0, 200), note('f', 'Finance', 300, 200), link('m', 's')],
    check: (board, start) => expectAll([
      [board.nodes.length === 6, 'There should be exactly two new notes.'],
      [linked(board, 'Marketing', 'Ads'), 'Ads is not linked to Marketing.'],
      [linked(board, 'Marketing', 'Events'), 'Events is not linked to Marketing.'],
      untouched(board, start, []),
    ]).concat(untidy(board)),
    solve: (api, board) => api.createDiagram({
      notes: [{ ref: 'a', text: 'Ads' }, { ref: 'e', text: 'Events' }],
      links: [{ from: idOf(board, 'Marketing'), to: 'a' }, { from: idOf(board, 'Marketing'), to: 'e' }],
    }),
  },
  {
    name: 'show-all-text',
    prompt: 'The text of the note "Release checklist" is cut off. Resize that note so all of its text shows, without making it more than about twice as large as it needs to be. Do not change its text or cover other notes.',
    setup: [
      note('r', `Release checklist\n${Array.from({ length: 14 }, (_, index) => `${index + 1}. Check step number ${index + 1} before the release`).join('\n')}`, 0, 0),
      note('n', 'Release notes', 900, 0),
    ],
    check(board, start) {
      const node = named(board, 'Release checklist');
      const old = named(start, 'Release checklist');
      const needed = node?.kind === 'text' ? estimateNoteHeight({ text: node.text, presentation: 'text' }, node.width) : 0;
      return expectAll([
        [node?.kind === 'text' && old?.kind === 'text' && node.text === old.text, 'The text changed.'],
        [(node?.height ?? 0) <= needed * 2.2, 'The note is far larger than its text.'],
        untouched(board, start, ['Release checklist']),
      ]).concat(untidy(board));
    },
    solve: async (api, board) => api.apply([{ command: 'resize', id: idOf(board, 'Release checklist'), width: 400, height: 360 }]),
  },
  {
    name: 'delete-connected',
    prompt: 'Delete the note "Old plan" and every note linked to it, directly or through other notes. Keep everything else.',
    setup: [
      ...FILLER.slice(0, 10),
      note('o', 'Old plan', 0, 0), note('a', 'Budget draft', 300, 0), note('b', 'Venue ideas', 600, 0), note('c', 'Guest list', 900, 0), note('n', 'New plan', 0, 400), note('v', 'Venue booking', 300, 400),
      link('o', 'a'), link('a', 'b'), link('c', 'b'), link('n', 'v'),
    ],
    check(board, start) {
      const gone = ['Old plan', 'Budget draft', 'Venue ideas', 'Guest list'];
      return expectAll([
        ...gone.map((title): [boolean, string] => [!named(board, title), `${title} is still there.`]),
        untouched(board, start, gone),
        [board.edges.length === 1, 'The link between New plan and Venue booking should be the only one left.'],
      ]);
    },
    async solve(api, board) {
      const found = api.find({ connectedTo: [idOf(board, 'Old plan')] });
      return api.apply([{ command: 'delete', ids: (found.nodes as { id: string }[]).map(({ id }) => id) }]);
    },
  },
];
