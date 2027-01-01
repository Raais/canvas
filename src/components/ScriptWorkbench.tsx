import { Code2, Copy, Play, Square, X } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { ENGINE_LABEL } from '../script-runtime/engine-label';
import { COMPILER_TARGET, COMPILER_VERSION, LIMITS } from '../script-runtime/limits';
import { formatConsoleCopy, formatResultCopy } from '../script-runtime/copy';
import type { PlaygroundTab } from '../script-runtime/draft';
import { parseInputText, type CompileDiagnostic, type EncodedValue, type RunResult } from '../script-runtime/protocol';
import { ResultTree } from './ResultTree';
import { ScriptEditor, type ScriptEditorHandle } from './ScriptEditor';

export function focusableElements(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(
    'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"]), .cm-content',
  )].filter((element) => element.tabIndex !== -1 && !element.hasAttribute('disabled'));
}

export async function copyScriptText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function ScriptWorkbench({
  label,
  heading,
  titleField,
  language,
  source,
  inputText,
  tab,
  readOnly,
  running,
  runDisabled,
  status,
  generation,
  result,
  diagnostics,
  emitted,
  notice,
  extraNotice,
  toolbar,
  closeLabel,
  onLanguage,
  onSource,
  onInput,
  onTab,
  onRun,
  onStop,
  onClose,
  onNotice,
}: {
  label: string;
  heading: string;
  titleField?: ReactNode;
  language: 'javascript' | 'typescript';
  source: string;
  inputText: string;
  tab: PlaygroundTab;
  readOnly: boolean;
  running: boolean;
  runDisabled?: boolean;
  status: string;
  generation: number;
  result: RunResult | null;
  diagnostics: CompileDiagnostic[];
  emitted: string | null;
  notice: string | null;
  extraNotice?: ReactNode;
  toolbar?: ReactNode;
  closeLabel: string;
  onLanguage: (language: 'javascript' | 'typescript') => void;
  onSource: (source: string) => void;
  onInput: (inputText: string) => void;
  onTab: (tab: PlaygroundTab) => void;
  onRun: () => void;
  onStop: () => void;
  onClose: () => void;
  onNotice: (notice: string | null) => void;
}) {
  const editorRef = useRef<ScriptEditorHandle | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const inputProblem = parseInputText(inputText);
  const successValue = result?.kind === 'success' ? result.value : null;
  const copyLabel = successValue && formatResultCopy(successValue).mode === 'preview' ? 'Copy preview' : 'Copy result';

  const copyResult = async () => {
    if (!result || result.kind !== 'success') return;
    const formatted = formatResultCopy(result.value);
    const ok = await copyScriptText(formatted.text);
    onNotice(ok ? (formatted.mode === 'preview' ? 'Copied preview.' : 'Result copied.') : 'The browser could not copy that.');
  };

  return (
    <div className="script-layer" onPointerDown={(event) => event.stopPropagation()}>
      <div
        ref={dialogRef}
        className="script-playground"
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Tab' && dialogRef.current) {
            const items = focusableElements(dialogRef.current);
            if (items.length > 0) {
              const first = items[0]!;
              const last = items[items.length - 1]!;
              const active = document.activeElement;
              if (event.shiftKey && (active === first || !dialogRef.current.contains(active))) {
                event.preventDefault();
                last.focus();
              } else if (!event.shiftKey && (active === last || !dialogRef.current.contains(active))) {
                event.preventDefault();
                first.focus();
              }
            }
          }
          if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
          event.preventDefault();
          onClose();
        }}
      >
        <header className="script-head">
          <div className="script-title">
            <Code2 size={16} strokeWidth={1.75} />
            <h2>{heading}</h2>
          </div>
          {titleField}
          <div className="script-lang" role="group" aria-label="Language">
            <button type="button" aria-pressed={language === 'javascript'} disabled={readOnly} onClick={() => onLanguage('javascript')}>JavaScript</button>
            <button type="button" aria-pressed={language === 'typescript'} disabled={readOnly} onClick={() => onLanguage('typescript')}>TypeScript</button>
          </div>
          <button type="button" className="script-run" onClick={onRun} disabled={readOnly || running || runDisabled}>
            <Play size={14} strokeWidth={1.75} />
            Run
          </button>
          <button type="button" onClick={onStop} disabled={!running}>
            <Square size={14} strokeWidth={1.75} />
            Stop
          </button>
          <p className="script-status" role="status" data-generation={generation}>{status}</p>
          <button ref={closeRef} type="button" className="icon-button" aria-label={closeLabel} title="Close" onClick={onClose}>
            <X size={15} strokeWidth={1.75} />
          </button>
        </header>
        <p className="script-privacy">Runs locally in an isolated WASM runtime. No browser, file, or network access. Only the input below is supplied. Source and input are saved with the board or Playground draft; do not paste secrets.</p>
        {notice ? <p className="script-notice" role="status">{notice}</p> : null}
        {extraNotice}
        <div className="script-toolbar">
          {toolbar}
          <button type="button" onClick={() => void copyScriptText(source).then((ok) => onNotice(ok ? 'Source copied.' : 'The browser could not copy that.'))}><Copy size={13} /> Copy source</button>
          <button type="button" onClick={() => void copyScriptText(inputText).then((ok) => onNotice(ok ? 'Input copied.' : 'The browser could not copy that.'))}>Copy input</button>
          <button type="button" onClick={() => void copyResult()} disabled={!successValue}>{copyLabel}</button>
          <button type="button" onClick={() => void copyScriptText(formatConsoleCopy(result?.console ?? [], result?.consoleTruncated ?? false)).then((ok) => onNotice(ok ? 'Console copied.' : 'The browser could not copy that.'))} disabled={!result}>Copy console</button>
          {language === 'typescript' ? (
            <button type="button" onClick={() => emitted && void copyScriptText(emitted).then((ok) => onNotice(ok ? 'Emitted JS copied.' : 'The browser could not copy that.'))} disabled={!emitted}>Copy emitted JS</button>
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
              onRun={onRun}
              onChange={(value) => {
                if (readOnly) return;
                onSource(value);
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
              onChange={(event) => onInput(event.target.value)}
            />
            <p className="script-help">Blank input is null. The parsed value is available as the global input. {inputProblem.ok ? '' : inputProblem.message}</p>
            <div className="script-tabs" role="tablist" aria-label="Script output">
              {(['result', 'console', 'problems', ...(language === 'typescript' ? ['emitted'] : [])] as PlaygroundTab[]).map((item) => (
                <button key={item} type="button" role="tab" aria-selected={tab === item} onClick={() => onTab(item)}>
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
              {tab === 'emitted' && language === 'typescript' ? (
                emitted ? <pre className="script-emitted">{emitted}</pre> : <p className="script-empty">Emitted JavaScript appears after a successful TypeScript compile.</p>
              ) : null}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
