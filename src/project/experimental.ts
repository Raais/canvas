/** Display experiments. They change only how the board is drawn, never what is saved in it. */
export const EXPERIMENTS = [
  { id: 'titles', label: 'Readable titles when zoomed out', note: 'Below half size, each note shows its first line in large text.' },
  { id: 'facts', label: 'Note facts', note: 'A quiet header says what a note is, and a footer counts its words, tasks, lines and links.' },
  { id: 'hidden', label: 'Hidden text count', note: 'A note with more text than fits says how many lines are out of view.' },
  { id: 'dates', label: 'Dates always shown', note: 'Every note shows when it was last edited, not only on hover. Recent edits are brighter.' },
  { id: 'groups', label: 'Group summaries', note: 'Each group says how many items it holds and how many links touch them.' },
] as const;

export type Experiment = (typeof EXPERIMENTS)[number]['id'];
export type Experiments = Readonly<Record<Experiment, boolean>>;

export const EXPERIMENTAL_KEY = 'raais-canvas-experimental-v1';

type PreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>;

export const NO_EXPERIMENTS: Experiments = { titles: false, facts: false, hidden: false, dates: false, groups: false };

export function readExperiments(storage: PreferenceStorage | null): Experiments {
  try {
    const stored: unknown = JSON.parse(storage?.getItem(EXPERIMENTAL_KEY) ?? 'null');
    if (!stored || typeof stored !== 'object') return NO_EXPERIMENTS;
    const flags = { ...NO_EXPERIMENTS };
    for (const { id } of EXPERIMENTS) flags[id] = (stored as Record<string, unknown>)[id] === true;
    return flags;
  } catch {
    return NO_EXPERIMENTS;
  }
}

export function writeExperiments(storage: PreferenceStorage | null, experiments: Experiments): void {
  try {
    storage?.setItem(EXPERIMENTAL_KEY, JSON.stringify(experiments));
  } catch {
    // The choice still applies for this visit.
  }
}

/** Attributes for the board element, so the stylesheet can switch each experiment on. */
export function experimentAttributes(experiments: Experiments): Record<string, string> {
  const attributes: Record<string, string> = {};
  for (const { id } of EXPERIMENTS) {
    if (experiments[id]) attributes[`data-x-${id}`] = '';
  }
  return attributes;
}
