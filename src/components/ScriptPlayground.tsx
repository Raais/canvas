import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LIMITS } from '../script-runtime/limits';
import {
  DEFAULT_INPUT,
  DEFAULT_JS_SOURCE,
  DEFAULT_TS_SOURCE,
  defaultDraft,
  draftFitsLimits,
  loadDraft,
  writeDraft,
  type DraftStorage,
  type PlaygroundDraft,
  type PlaygroundTab,
} from '../script-runtime/draft';
import { parseInputText, validatePublicSource, type CompileDiagnostic, type RunResult } from '../script-runtime/protocol';
import { createScriptRunner, type ScriptRunner } from '../script-runtime/runner';
import { utf8Bytes } from '../script-runtime/utf8';
import { ScriptWorkbench } from './ScriptWorkbench';

function browserStorage(): DraftStorage | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

function loadNotice(status: ReturnType<typeof loadDraft>['status'], readOnly: boolean): string | null {
  if (readOnly) return 'This tab is read-only. You can inspect the draft, but not run or save it.';
  if (status === 'unavailable') return 'Browser storage is unavailable. Draft changes will not be saved.';
  if (status === 'corrupt') return 'The stored Playground draft could not be restored.';
  if (status === 'oversized') return 'The stored Playground draft exceeded the size limit and was not restored.';
  return null;
}

export function ScriptPlayground({
  readOnly,
  onClose,
  onRunningChange,
  registerFlush,
  runner: sharedRunner,
  runJob,
}: {
  readOnly: boolean;
  onClose: () => void;
  onRunningChange?: (running: boolean) => void;
  registerFlush?: (flush: (() => boolean) | null) => void;
  runner?: ScriptRunner;
  runJob?: (job: { language: 'javascript' | 'typescript'; source: string; inputText: string }) => Promise<RunResult>;
}) {
  const storage = useMemo(() => browserStorage(), []);
  const loaded = useMemo(() => loadDraft(storage), [storage]);
  const initial = loaded.draft;
  const [language, setLanguage] = useState(initial.language);
  const [source, setSource] = useState(initial.source);
  const [inputText, setInputText] = useState(initial.inputText);
  const [tab, setTab] = useState<PlaygroundTab>(initial.tab === 'emitted' && initial.language !== 'typescript' ? 'result' : initial.tab);
  const [status, setStatus] = useState('Idle');
  const [generation, setGeneration] = useState(0);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<RunResult | null>(null);
  const [diagnostics, setDiagnostics] = useState<CompileDiagnostic[]>([]);
  const [emitted, setEmitted] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(loadNotice(loaded.status, readOnly));
  const runnerRef = useRef<ScriptRunner | null>(null);
  const draftRef = useRef<PlaygroundDraft>(initial);
  const persistTimer = useRef<number | null>(null);
  const snapshotRef = useRef({ language, source, inputText });
  const liveRef = useRef({ language, source, inputText });
  const onRunningChangeRef = useRef(onRunningChange);
  const registerFlushRef = useRef(registerFlush);
  const readOnlyRef = useRef(readOnly);
  const skipPersistRef = useRef(loaded.status === 'corrupt' || loaded.status === 'oversized');
  const dirtyRef = useRef(false);
  const startedRef = useRef(false);
  const ownsRunner = !sharedRunner;

  onRunningChangeRef.current = onRunningChange;
  registerFlushRef.current = registerFlush;
  readOnlyRef.current = readOnly;
  draftRef.current = { version: 1, language, source, inputText, tab };
  liveRef.current = { language, source, inputText };

  const persist = useCallback(() => {
    if (readOnlyRef.current) return true;
    if (skipPersistRef.current && !dirtyRef.current) return true;
    const draft = draftRef.current;
    if (!draftFitsLimits(draft)) {
      setNotice('The draft exceeds the source or input size limit and was not saved.');
      return false;
    }
    const saved = writeDraft(storage, draft);
    if (!saved) {
      setNotice(storage ? 'The Playground draft could not be saved.' : 'Browser storage is unavailable. Draft changes will not be saved.');
      return false;
    }
    skipPersistRef.current = false;
    return true;
  }, [storage]);

  useEffect(() => {
    const runner = sharedRunner ?? createScriptRunner();
    runnerRef.current = runner;
    const unsubscribe = runner.subscribe((state) => {
      const busy = state.status === 'compiling' || state.status === 'running';
      setRunning(busy);
      setGeneration(state.generation);
      onRunningChangeRef.current?.(busy);
      if (state.status === 'compiling') setStatus('Compiling…');
      else if (state.status === 'running') setStatus('Running…');
      else if (state.status === 'cancelled') setStatus('Stopped');
      if (state.diagnostics) {
        setDiagnostics(state.diagnostics.diagnostics);
        if (state.diagnostics.ok) setEmitted(state.diagnostics.js);
      }
      if (state.result && startedRef.current) {
        const snapshot = snapshotRef.current;
        const live = liveRef.current;
        const stale = snapshot.language !== live.language || snapshot.source !== live.source || snapshot.inputText !== live.inputText;
        if (stale) {
          setResult(null);
        } else {
          setResult(state.result);
          if (state.result.kind === 'success') setStatus(`Completed in ${Math.round(state.result.durationMs)} ms`);
          else if (state.result.kind === 'cancelled') setStatus('Stopped');
          else setStatus(state.result.message);
          if (state.result.kind !== 'success' && (state.result.kind === 'compile-error' || state.result.kind === 'syntax-error')) {
            setTab('problems');
          } else if (state.result.kind === 'success') {
            setTab((current) => (current === 'problems' || current === 'emitted' ? 'result' : current));
          }
        }
      } else if (state.status === 'idle') {
        setResult(null);
      }
    });
    return () => {
      unsubscribe();
      if (ownsRunner) runner.dispose();
      runnerRef.current = null;
      onRunningChangeRef.current?.(false);
    };
  }, [ownsRunner, sharedRunner]);

  useEffect(() => {
    registerFlushRef.current?.(persist);
    return () => registerFlushRef.current?.(null);
  }, [persist]);

  useEffect(() => {
    if (!readOnly) return;
    runnerRef.current?.stop();
    setNotice('This tab is read-only. You can inspect the draft, but not run or save it.');
  }, [readOnly]);

  useEffect(() => {
    if (readOnly) return;
    if (persistTimer.current !== null) window.clearTimeout(persistTimer.current);
    persistTimer.current = window.setTimeout(() => persist(), 250);
    return () => {
      if (persistTimer.current !== null) window.clearTimeout(persistTimer.current);
    };
  }, [language, source, inputText, tab, persist, readOnly]);

  useEffect(() => {
    const runner = runnerRef.current;
    if (!runner || language !== 'typescript' || running) return;
    const timer = window.setTimeout(() => runner.diagnose(source, language), 400);
    return () => window.clearTimeout(timer);
  }, [language, source, running]);

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (readOnlyRef.current) return;
      if (!persist()) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [persist]);

  const markEdited = () => {
    dirtyRef.current = true;
    runnerRef.current?.invalidate();
    setResult(null);
    setEmitted(null);
    setStatus('Idle');
  };

  const run = () => {
    if (readOnly) {
      setNotice('This tab is read-only and cannot run scripts.');
      return;
    }
    const sourceCheck = validatePublicSource(source);
    if (!sourceCheck.ok) {
      setNotice(sourceCheck.message);
      setStatus(sourceCheck.message);
      setTab('problems');
      return;
    }
    if (inputText.length > LIMITS.inputChars || utf8Bytes(inputText) > LIMITS.inputBytes) {
      setNotice('input exceeds limit');
      setStatus('input exceeds limit');
      return;
    }
    const parsed = parseInputText(inputText);
    if (!parsed.ok) {
      setNotice(parsed.message);
      setTab('problems');
      return;
    }
    setNotice(null);
    startedRef.current = true;
    snapshotRef.current = { language, source, inputText };
    const pending = runJob
      ? runJob({ language, source, inputText })
      : runnerRef.current?.run({ language, source, inputText });
    void pending?.then((runResult) => {
      if (runResult.jobId !== 'invalid' || runResult.kind === 'success') return;
      setNotice(runResult.message);
      setStatus(runResult.message);
      setTab('problems');
    });
  };

  const stop = () => runnerRef.current?.stop();

  const close = () => {
    runnerRef.current?.stop();
    if (!persist() && !window.confirm('The Playground draft could not be saved. Close anyway?')) return;
    onClose();
  };

  const resetExample = () => {
    const starter = language === 'typescript' ? DEFAULT_TS_SOURCE : DEFAULT_JS_SOURCE;
    const modified = source !== starter || inputText !== DEFAULT_INPUT;
    if (modified && !window.confirm('Reset the example? This replaces the current source and input.')) return;
    markEdited();
    setSource(starter);
    setInputText(DEFAULT_INPUT);
  };

  const switchLanguage = (next: 'javascript' | 'typescript') => {
    if (language === next) return;
    markEdited();
    setLanguage(next);
    setDiagnostics([]);
    if (next === 'javascript' && tab === 'emitted') setTab('result');
  };

  const sizeProblem = !draftFitsLimits({ source, inputText });

  return (
    <ScriptWorkbench
      label="Script Playground"
      heading="Script Playground"
      language={language}
      source={source}
      inputText={inputText}
      tab={tab}
      readOnly={readOnly}
      running={running}
      status={status}
      generation={generation}
      result={result}
      diagnostics={diagnostics}
      emitted={emitted}
      notice={notice}
      extraNotice={sizeProblem ? <p className="script-notice" role="status">Source or input exceeds the Playground size limit.</p> : null}
      toolbar={<button type="button" onClick={resetExample} disabled={readOnly}>Reset example</button>}
      closeLabel="Close Script Playground"
      onLanguage={switchLanguage}
      onSource={(value) => {
        markEdited();
        setSource(value);
        setDiagnostics([]);
      }}
      onInput={(value) => {
        markEdited();
        setInputText(value);
      }}
      onTab={setTab}
      onRun={run}
      onStop={stop}
      onClose={close}
      onNotice={setNotice}
    />
  );
}

export function playgroundIsDefault(draft: PlaygroundDraft): boolean {
  const starter = defaultDraft(draft.language);
  return draft.source === starter.source && draft.inputText === starter.inputText;
}
