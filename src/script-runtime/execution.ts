import { formatEncodedPreview } from './copy';
import { createScriptRunner, type ScriptJob, type ScriptRunner, type ScriptRunnerOptions, type ScriptRunResult } from './runner';
import type { ControllerState } from './controller';
import { utf8Bytes } from './utf8';

export const SCRIPT_CACHE_ENTRIES = 16;
export const SCRIPT_CACHE_BYTES = 8 * 1024 * 1024;
export const SCRIPT_PREVIEW_CHARS = 240;

export type ScriptOwner = 'playground' | string;

export type ScriptNodeStatus = 'idle' | 'compiling' | 'running' | 'success' | 'failed' | 'stopped' | 'stale';

export type ScriptSnapshot = {
  language: ScriptJob['language'];
  source: string;
  inputText: string;
};

export type ScriptJobIdentity = {
  session: string;
  epoch: number;
  nodeId: string;
  contentRevision: number;
  snapshot: ScriptSnapshot;
  jobId: string;
  generation: number;
};

export type ScriptCacheEntry = {
  identity: Omit<ScriptJobIdentity, 'jobId' | 'generation'>;
  result: ScriptRunResult;
  bytes: number;
  usedAt: number;
};

export type ScriptCardView = {
  status: ScriptNodeStatus;
  preview: string;
  owner: ScriptOwner | null;
  generation: number;
};

export type ScriptLiveNode = {
  id: string;
  language: ScriptSnapshot['language'];
  source: string;
  inputText: string;
};

type ActiveJob = {
  owner: ScriptOwner;
  identity: ScriptJobIdentity | null;
  snapshot: ScriptSnapshot;
};

export type ScriptExecutionManager = {
  runner: ScriptRunner;
  bindBoard: (session: string) => void;
  bumpEpoch: () => void;
  setWriter: (writer: boolean) => void;
  contentRevision: (nodeId: string, snapshot: ScriptSnapshot) => number;
  noteExecutableChange: (nodeId: string, snapshot: ScriptSnapshot) => void;
  forgetNode: (nodeId: string) => void;
  retainNodes: (ids: ReadonlySet<string>) => void;
  runPlayground: (job: ScriptJob) => Promise<ScriptRunResult>;
  runNode: (node: ScriptLiveNode) => Promise<ScriptRunResult | { busy: true; message: string } | { error: string }>;
  stop: (owner?: ScriptOwner) => void;
  invalidateOwner: (owner: ScriptOwner) => void;
  card: (node: ScriptLiveNode) => ScriptCardView;
  currentResult: (node: ScriptLiveNode) => ScriptRunResult | null;
  cacheStats: () => { entries: number; bytes: number };
  busy: () => ScriptOwner | null;
  subscribe: (listener: () => void) => () => void;
  dispose: () => void;
};

function snapshotOf(node: ScriptLiveNode): ScriptSnapshot {
  return { language: node.language, source: node.source, inputText: node.inputText };
}

function sameSnapshot(left: ScriptSnapshot, right: ScriptSnapshot): boolean {
  return left.language === right.language && left.source === right.source && left.inputText === right.inputText;
}

function resultBytes(result: ScriptRunResult): number {
  try {
    return utf8Bytes(JSON.stringify(result));
  } catch {
    return SCRIPT_CACHE_BYTES;
  }
}

function previewOf(result: ScriptRunResult): string {
  if (result.kind === 'success' && result.value) {
    const text = formatEncodedPreview(result.value);
    return text.length > SCRIPT_PREVIEW_CHARS ? `${text.slice(0, SCRIPT_PREVIEW_CHARS - 1)}…` : text;
  }
  const message = result.kind === 'success' ? 'Completed' : result.message || result.kind;
  return message.length > SCRIPT_PREVIEW_CHARS ? `${message.slice(0, SCRIPT_PREVIEW_CHARS - 1)}…` : message;
}

export function createScriptExecutionManager(options: ScriptRunnerOptions = {}): ScriptExecutionManager {
  const runner = createScriptRunner(options);
  let session = '';
  let epoch = 0;
  let writer = true;
  let active: ActiveJob | null = null;
  const revisions = new Map<string, { revision: number; snapshot: ScriptSnapshot }>();
  const cache = new Map<string, ScriptCacheEntry>();
  const stale = new Set<string>();
  const listeners = new Set<() => void>();
  let used = 0;

  const notify = () => {
    for (const listener of listeners) listener();
  };

  const cacheBytes = () => {
    let bytes = 0;
    for (const entry of cache.values()) bytes += entry.bytes;
    return bytes;
  };

  const evict = () => {
    while (cache.size > SCRIPT_CACHE_ENTRIES || cacheBytes() > SCRIPT_CACHE_BYTES) {
      let oldestId: string | null = null;
      let oldestAt = Infinity;
      for (const [id, entry] of cache) {
        if (entry.usedAt < oldestAt) {
          oldestAt = entry.usedAt;
          oldestId = id;
        }
      }
      if (!oldestId) break;
      cache.delete(oldestId);
      stale.add(oldestId);
    }
  };

  const drop = (nodeId: string) => {
    cache.delete(nodeId);
    stale.delete(nodeId);
  };

  runner.subscribe((state: ControllerState) => {
    if (!active) {
      notify();
      return;
    }
    if (state.status === 'compiling' || state.status === 'running') {
      notify();
      return;
    }
    notify();
  });

  const revisionFor = (nodeId: string, snapshot: ScriptSnapshot) => {
    const current = revisions.get(nodeId);
    if (!current) {
      revisions.set(nodeId, { revision: 1, snapshot });
      return 1;
    }
    if (!sameSnapshot(current.snapshot, snapshot)) {
      current.revision += 1;
      current.snapshot = snapshot;
      drop(nodeId);
      stale.add(nodeId);
    }
    return current.revision;
  };

  return {
    runner,
    bindBoard(next) {
      if (session === next) return;
      runner.stop();
      runner.invalidate();
      session = next;
      epoch += 1;
      active = null;
      revisions.clear();
      cache.clear();
      stale.clear();
      notify();
    },
    bumpEpoch() {
      runner.stop();
      runner.invalidate();
      epoch += 1;
      active = null;
      cache.clear();
      stale.clear();
      notify();
    },
    setWriter(next) {
      if (writer === next) return;
      writer = next;
      if (!writer) {
        runner.stop();
        runner.invalidate();
        active = null;
      }
      notify();
    },
    contentRevision(nodeId, snapshot) {
      return revisionFor(nodeId, snapshot);
    },
    noteExecutableChange(nodeId, snapshot) {
      const current = revisions.get(nodeId);
      if (current && sameSnapshot(current.snapshot, snapshot)) return;
      revisionFor(nodeId, snapshot);
      if (active?.owner === nodeId) {
        runner.stop();
        runner.invalidate();
        active = null;
      }
      notify();
    },
    forgetNode(nodeId) {
      revisions.delete(nodeId);
      drop(nodeId);
      if (active?.owner === nodeId) {
        runner.stop();
        active = null;
      }
      notify();
    },
    retainNodes(ids) {
      for (const id of [...revisions.keys()]) {
        if (!ids.has(id)) {
          revisions.delete(id);
          drop(id);
          if (active?.owner === id) {
            runner.stop();
            active = null;
          }
        }
      }
    },
    async runPlayground(job) {
      if (active) {
        return {
          type: 'result',
          jobId: 'invalid',
          generation: 0,
          kind: 'invalid-request',
          engineLabel: '',
          message: active.owner === 'playground' ? 'The Playground is already running.' : 'Another script is running. Stop it first.',
          line: null,
          column: null,
          locationKind: 'unavailable',
          console: [],
          consoleTruncated: false,
          durationMs: 0,
        };
      }
      if (!writer) {
        return {
          type: 'result',
          jobId: 'invalid',
          generation: 0,
          kind: 'invalid-request',
          engineLabel: '',
          message: 'This tab is read-only and cannot run scripts.',
          line: null,
          column: null,
          locationKind: 'unavailable',
          console: [],
          consoleTruncated: false,
          durationMs: 0,
        };
      }
      active = { owner: 'playground', identity: null, snapshot: job };
      notify();
      try {
        return await runner.run(job);
      } finally {
        if (active?.owner === 'playground') active = null;
        notify();
      }
    },
    async runNode(node) {
      if (!writer) return { error: 'This tab is read-only and cannot run scripts.' };
      if (active) {
        return { busy: true, message: active.owner === node.id ? 'This script is already running.' : 'Another script is running. Stop it first.' };
      }
      const snapshot = snapshotOf(node);
      const contentRevision = revisionFor(node.id, snapshot);
      const identityBase = { session, epoch, nodeId: node.id, contentRevision, snapshot };
      active = { owner: node.id, identity: { ...identityBase, jobId: '', generation: 0 }, snapshot };
      drop(node.id);
      notify();
      const startedEpoch = epoch;
      const startedSession = session;
      try {
        const result = await runner.run(snapshot);
        const live = revisions.get(node.id);
        const current = live && live.revision === contentRevision && sameSnapshot(live.snapshot, snapshot);
        if (!writer || startedEpoch !== epoch || startedSession !== session || !current) {
          if (result.kind === 'cancelled') return result;
          return {
            type: 'result',
            jobId: result.jobId,
            generation: result.generation,
            kind: 'cancelled',
            engineLabel: result.engineLabel,
            message: 'The script changed before the result could be shown.',
            line: null,
            column: null,
            locationKind: 'unavailable',
            console: [],
            consoleTruncated: false,
            durationMs: result.durationMs,
          };
        }
        if (result.kind !== 'cancelled') {
          used += 1;
          cache.set(node.id, {
            identity: identityBase,
            result,
            bytes: resultBytes(result),
            usedAt: used,
          });
          stale.delete(node.id);
          evict();
        }
        return result;
      } finally {
        if (active?.owner === node.id) active = null;
        notify();
      }
    },
    stop(owner) {
      if (owner && active && active.owner !== owner) return;
      runner.stop();
      notify();
    },
    invalidateOwner(owner) {
      if (active?.owner === owner) {
        runner.stop();
        runner.invalidate();
        active = null;
      } else if (owner === 'playground') {
        runner.invalidate();
      }
      notify();
    },
    card(node) {
      const snapshot = snapshotOf(node);
      revisionFor(node.id, snapshot);
      if (active?.owner === node.id) {
        const status = runner.state.status === 'running' ? 'running' : 'compiling';
        return { status, preview: status === 'running' ? 'Running…' : 'Compiling…', owner: node.id, generation: runner.state.generation };
      }
      const cached = cache.get(node.id);
      if (cached && cached.identity.epoch === epoch && cached.identity.session === session && sameSnapshot(cached.identity.snapshot, snapshot)) {
        used += 1;
        cached.usedAt = used;
        const status = cached.result.kind === 'success' ? 'success' : cached.result.kind === 'cancelled' ? 'stopped' : 'failed';
        return { status, preview: previewOf(cached.result), owner: active?.owner ?? null, generation: cached.result.generation };
      }
      if (stale.has(node.id)) return { status: 'stale', preview: 'Run again', owner: active?.owner ?? null, generation: 0 };
      return { status: 'idle', preview: '', owner: active?.owner ?? null, generation: 0 };
    },
    currentResult(node) {
      const snapshot = snapshotOf(node);
      const cached = cache.get(node.id);
      if (!cached || cached.identity.epoch !== epoch || cached.identity.session !== session) return null;
      if (!sameSnapshot(cached.identity.snapshot, snapshot)) return null;
      used += 1;
      cached.usedAt = used;
      return cached.result;
    },
    cacheStats() {
      return { entries: cache.size, bytes: cacheBytes() };
    },
    busy() {
      return active?.owner ?? null;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose() {
      runner.dispose();
      listeners.clear();
      cache.clear();
      revisions.clear();
      active = null;
    },
  };
}
