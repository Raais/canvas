import { Code2, Copy, Play, Square, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { COMPILER_TARGET, COMPILER_VERSION, ENGINE_LABEL, LIMITS } from '../script-runtime/limits';
import { formatConsoleCopy, formatResultCopy } from '../script-runtime/copy';
import {
  DEFAULT_INPUT,
  DEFAULT_JS_SOURCE,
  DEFAULT_TS_SOURCE,
  defaultDraft,
  readDraft,
  writeDraft,
  type PlaygroundDraft,
  type PlaygroundTab,
} from '../script-runtime/draft';
import { parseInputText, type CompileDiagnostic, type EncodedValue, type RunResult } from '../script-runtime/protocol';
import { createScriptRunner, type ScriptRunner } from '../script-runtime/runner';
import { ResultTree } from './ResultTree';
import { ScriptEditor, type ScriptEditorHandle } from './ScriptEditor';

type PlaygroundStorage = Pick<Storage, 'getItem' | 'setItem'>;

function browserStorage(): PlaygroundStorage | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function ScriptPlayground({
  readOnly,
  onClose,
  onRunningChange,
  registerFlush,
}: {
  readOnly: boolean;
  onClose: () => void;
  onRunningChange?: (running: boolean) => void;
  registerFlush?: (flush: (() => void) | null) => void;
}) {
  const storage = useMemo(() => browserStorage(), []);
  const initial = useMemo(() => readDraft(storage), [storage]);
  const [language, setLanguage] = useState(initial.language);
  const [source, setSource] = useState(initial.source);
  const [inputText, setInputText] = useState(initial.inputText);
  const [tab, setTab] = useState<PlaygroundTab>(initial.tab);
  const [status, setStatus] = useState('Idle');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<RunResult | null>(null);
  const [diagnostics, setDiagnostics] = useState<CompileDiagnostic[]>([]);
  const [emitted, setEmitted] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(readOnly ? 'This tab is read-only. You can inspect the draft, but not run or save it.' : null);
  const runnerRef = useRef<ScriptRunner | null>(null);
  const editorRef = useRef<ScriptEditorHandle | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const draftRef = useRef<PlaygroundDraft>(initial);
  const persistTimer = useRef<number | null>(null);
  const snapshotRef = useRef({ language, source, inputText });

  draftRef.current = { version: 1, language, source, inputText, tab };

  const persist = useCallback(() => {
    if (readOnly) return;
    writeDraft(storage, draftRef.current);
  }, [readOnly, storage]);

  useEffect(() => {
    const runner = createScriptRunner();
    runnerRef.current = runner;
    const unsubscribe = runner.subscribe((state) => {
      const busy = state.status === 'compiling' || state.status === 'running';
      setRunning(busy);
      onRunningChange?.(busy);
      if (state.status === 'compiling') setStatus('Compiling…');
      else if (state.status === 'running') setStatus('Running…');
      else if (state.status === 'cancelled') setStatus('Stopped');
      if (state.diagnostics) {
        setDiagnostics(state.diagnostics.diagnostics);
        if (state.diagnostics.ok) setEmitted(state.diagnostics.js);
      }
      if (state.result) {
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
    });
    closeRef.current?.focus();
    return () => {
      unsubscribe();
      runner.dispose();
      runnerRef.current = null;
      onRunningChange?.(false);
    };
  }, [onRunningChange]);

  useEffect(() => {
    registerFlush?.(persist);
    return () => registerFlush?.(null);
  }, [persist, registerFlush]);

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
    if (!runner || language !== 'typescript') return;
    const timer = window.setTimeout(() => runner.diagnose(source, language), 400);
    return () => window.clearTimeout(timer);
  }, [language, source]);

  const markEdited = () => {
    const runner = runnerRef.current;
    if (runner && (runner.state.status === 'compiling' || runner.state.status === 'running')) runner.stop();
    setResult(null);
    setEmitted(null);
    setStatus('Idle');
  };

  const run = () => {
    if (readOnly) {
      setNotice('This tab is read-only and cannot run scripts.');
      return;
    }
    const parsed = parseInputText(inputText);
    if (!parsed.ok) {
      setNotice(parsed.message);
      setTab('problems');
      return;
    }
    setNotice(null);
    snapshotRef.current = { language, source, inputText };
    runnerRef.current?.run({ language, source, inputText });
  };

  const stop = () => runnerRef.current?.stop();

  const close = () => {
    runnerRef.current?.stop();
    persist();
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

  const copyResult = async () => {
    if (!result || result.kind !== 'success') return;
    const formatted = formatResultCopy(result.value);
    const ok = await copyText(formatted.text);
    setNotice(ok ? (formatted.mode === 'preview' ? 'Copied preview.' : 'Result copied.') : 'The browser could not copy that.');
  };

  const inputProblem = parseInputText(inputText);
  const successValue = result?.kind === 'success' ? result.value : null;
  const copyLabel = successValue && formatResultCopy(successValue).mode === 'preview' ? 'Copy preview' : 'Copy result';

  return (
    <div className="script-layer" onPointerDown={(event) => event.stopPropagation()}>
      <div
        className="script-playground"
        role="dialog"
        aria-modal="true"
        aria-label="Script Playground"
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
          event.preventDefault();
          close();
        }}
      >
        <header className="script-head">
          <div className="script-title">
            <Code2 size={16} strokeWidth={1.75} />
            <h2>Script Playground</h2>
          </div>
          <div className="script-lang" role="group" aria-label="Language">
            <button type="button" aria-pressed={language === 'javascript'} onClick={() => { if (language !== 'javascript') { markEdited(); setLanguage('javascript'); setDiagnostics([]); } }}>JavaScript</button>
            <button type="button" aria-pressed={language === 'typescript'} onClick={() => { if (language !== 'typescript') { markEdited(); setLanguage('typescript'); setDiagnostics([]); } }}>TypeScript</button>
          </div>
          <button type="button" className="script-run" onClick={run} disabled={readOnly || running}>
            <Play size={14} strokeWidth={1.75} />
            Run
          </button>
          <button type="button" onClick={stop} disabled={!running}>
            <Square size={14} strokeWidth={1.75} />
            Stop
          </button>
          <p className="script-status" role="status">{status}</p>
          <button ref={closeRef} type="button" className="icon-button" aria-label="Close Script Playground" title="Close" onClick={close}>
            <X size={15} strokeWidth={1.75} />
          </button>
        </header>
        <p className="script-privacy">Runs locally in an isolated WASM runtime. No browser, file, or network access. Only the input below is supplied.</p>
        {notice ? <p className="script-notice" role="status">{notice}</p> : null}
        <div className="script-toolbar">
          <button type="button" onClick={resetExample} disabled={readOnly}>Reset example</button>
          <button type="button" onClick={() => void copyText(source).then((ok) => setNotice(ok ? 'Source copied.' : 'The browser could not copy that.'))}><Copy size={13} /> Copy source</button>
          <button type="button" onClick={() => void copyResult()} disabled={!successValue}>{copyLabel}</button>
          <button type="button" onClick={() => void copyText(formatConsoleCopy(result?.console ?? [], result?.consoleTruncated ?? false)).then((ok) => setNotice(ok ? 'Console copied.' : 'The browser could not copy that.'))} disabled={!result}>Copy console</button>
          {language === 'typescript' ? (
            <button type="button" onClick={() => emitted && void copyText(emitted).then((ok) => setNotice(ok ? 'Emitted JS copied.' : 'The browser could not copy that.'))} disabled={!emitted}>Copy emitted JS</button>
          ) : null}
        </div>
        <div className="script-body">
          <section className="script-pane">
            <p className="menu-label">{language === 'typescript' ? 'script.ts' : 'script.js'}</p>
            <ScriptEditor
              value={source}
              language={language}
              diagnostics={diagnostics}
              readOnly={readOnly}
              editorRef={editorRef}
              onRun={run}
              onChange={(value) => {
                if (readOnly) return;
                markEdited();
                setSource(value);
                setDiagnostics([]);
              }}
            />
            <p className="script-help">The last expression is the result. Top-level return, import, and export are not available. {ENGINE_LABEL}. TypeScript {COMPILER_VERSION} / {COMPILER_TARGET}.</p>
          </section>
          <section className="script-pane">
            <label className="menu-label" htmlFor="script-input">Input — JSON</label>
            <textarea
              id="script-input"
              className="script-input"
              spellCheck={false}
              value={inputText}
              readOnly={readOnly}
              aria-label="JSON input"
              onChange={(event) => {
                markEdited();
                setInputText(event.target.value);
              }}
            />
            <p className="script-help">Blank input is null. The parsed value is available as the global input. {inputProblem.ok ? '' : inputProblem.message}</p>
            <div className="script-tabs" role="tablist" aria-label="Playground output">
              {(['result', 'console', 'problems', ...(language === 'typescript' ? ['emitted'] : [])] as PlaygroundTab[]).map((item) => (
                <button key={item} type="button" role="tab" aria-selected={tab === item} onClick={() => setTab(item)}>
                  {item === 'emitted' ? 'Emitted JS' : item[0]!.toUpperCase() + item.slice(1)}
                </button>
              ))}
            </div>
            <div className="script-output" role="tabpanel">
              {tab === 'result' ? (
                successValue ? <ResultTree value={successValue as EncodedValue} /> : <p className="script-empty">{result && result.kind !== 'success' ? result.message : 'Run the script to see a result.'}</p>
              ) : null}
              {tab === 'console' ? (
                result?.console.length ? (
                  <ol className="script-console">
                    {result.console.map((entry, index) => (
                      <li key={`${entry.level}-${index}`}><span>{entry.level}</span> {entry.text}</li>
                    ))}
                    {result.consoleTruncated ? <li>Console truncated at {LIMITS.consoleEntries} entries or {LIMITS.consoleBytes} bytes.</li> : null}
                  </ol>
                ) : <p className="script-empty">No console output.</p>
              ) : null}
              {tab === 'problems' ? (
                diagnostics.length ? (
                  <ul className="script-problems">
                    {diagnostics.map((item, index) => (
                      <li key={`${item.code}-${index}`}>
                        <button
                          type="button"
                          onClick={() => {
                            if (item.line) editorRef.current?.goto(item.line, item.column ?? 1);
                          }}
                        >
                          {item.severity} {item.line ? `line ${item.line}:${item.column ?? 1}` : ''} {item.message}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : <p className="script-empty">{result && result.kind !== 'success' ? `${result.message}${result.line ? ` (line ${result.line}:${result.column ?? 1})` : ''}` : 'No problems.'}</p>
              ) : null}
              {tab === 'emitted' ? (
                emitted ? <pre className="script-emitted">{emitted}</pre> : <p className="script-empty">Emitted JavaScript appears after a successful TypeScript compile.</p>
              ) : null}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

export function playgroundIsDefault(draft: PlaygroundDraft): boolean {
  const starter = defaultDraft(draft.language);
  return draft.source === starter.source && draft.inputText === starter.inputText;
}
