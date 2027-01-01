import { useEffect, useMemo, useRef, useState } from 'react';
import { SCRIPT_TITLE_LIMIT, type ScriptNode } from '../domain/types';
import { materializeProblem } from '../domain/script-result';
import { sameExecutable, scriptDisplayTitle, scriptRunProblem } from '../domain/script';
import type { PlaygroundTab } from '../script-runtime/draft';
import type { CompileDiagnostic, RunResult } from '../script-runtime/protocol';
import type { ScriptRunner } from '../script-runtime/runner';
import { copyScriptText, ScriptWorkbench } from './ScriptWorkbench';

export type ScriptEditorDraft = {
  title: string;
  language: ScriptNode['language'];
  source: string;
  inputText: string;
};

export function ScriptNodeEditor({
  node,
  readOnly,
  runner,
  result,
  onApply,
  onRun,
  onStop,
  onMaterialize,
  onClose,
  onDirtyChange,
  onRunningChange,
  registerFlush,
}: {
  node: ScriptNode;
  readOnly: boolean;
  runner: ScriptRunner;
  result: RunResult | null;
  onApply: (draft: ScriptEditorDraft) => { ok: true } | { ok: false; message: string };
  onRun: (draft: ScriptEditorDraft) => Promise<RunResult | { error: string }>;
  onStop: () => void;
  onMaterialize: () => void;
  onClose: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  onRunningChange?: (running: boolean) => void;
  registerFlush?: (flush: (() => boolean) | null) => void;
}) {
  const opened = useRef(node);
  const [title, setTitle] = useState(node.title);
  const [language, setLanguage] = useState(node.language);
  const [source, setSource] = useState(node.source);
  const [inputText, setInputText] = useState(node.inputText);
  const [tab, setTab] = useState<PlaygroundTab>('result');
  const [status, setStatus] = useState('Idle');
  const [generation, setGeneration] = useState(0);
  const [running, setRunning] = useState(false);
  const [diagnostics, setDiagnostics] = useState<CompileDiagnostic[]>([]);
  const [emitted, setEmitted] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(readOnly ? 'This tab is read-only. You can inspect and copy this script, but not apply, run, or save it.' : null);
  const [conflict, setConflict] = useState<string | null>(null);
  const [askClose, setAskClose] = useState(false);
  const liveNode = useRef(node);
  liveNode.current = node;

  const draft = useMemo(() => ({ title, language, source, inputText }), [title, language, source, inputText]);
  const dirty = title !== node.title || language !== node.language || source !== node.source || inputText !== node.inputText;
  const executableDirty = !sameExecutable(draft, node);
  const visibleResult = executableDirty ? null : result;
  const runProblem = scriptRunProblem({ source, inputText });

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    const current = liveNode.current;
    if (current.id !== opened.current.id) {
      setConflict('This script was replaced. Copy the draft or reload the saved script.');
      return;
    }
    if (current.title !== opened.current.title || !sameExecutable(current, opened.current)) {
      if (dirty) setConflict('This script changed on the board. Copy the draft or reload the saved script.');
      else {
        opened.current = current;
        setTitle(current.title);
        setLanguage(current.language);
        setSource(current.source);
        setInputText(current.inputText);
      }
    }
  }, [dirty, node]);

  useEffect(() => {
    const unsubscribe = runner.subscribe((state) => {
      const busy = state.status === 'compiling' || state.status === 'running';
      setRunning(busy);
      setGeneration(state.generation);
      onRunningChange?.(busy);
      if (state.status === 'compiling') setStatus('Compiling…');
      else if (state.status === 'running') setStatus('Running…');
      else if (state.status === 'cancelled') setStatus('Stopped');
      if (state.diagnostics) {
        setDiagnostics(state.diagnostics.diagnostics);
        if (state.diagnostics.ok) setEmitted(state.diagnostics.js);
      }
      if (state.result && !executableDirty && (state.jobId === null || running || state.status === 'succeeded' || state.status === 'failed' || state.status === 'cancelled')) {
        if (state.result.kind === 'success') setStatus(`Completed in ${Math.round(state.result.durationMs)} ms`);
        else if (state.result.kind === 'cancelled') setStatus('Stopped');
        else setStatus(state.result.message);
      }
    });
    return () => {
      unsubscribe();
      onRunningChange?.(false);
    };
  }, [executableDirty, onRunningChange, runner]);

  useEffect(() => {
    if (language !== 'typescript' || running || readOnly) return;
    const timer = window.setTimeout(() => runner.diagnose(source, language), 400);
    return () => window.clearTimeout(timer);
  }, [language, readOnly, runner, running, source]);

  useEffect(() => {
    registerFlush?.(() => !dirty);
    return () => registerFlush?.(null);
  }, [dirty, registerFlush]);

  const apply = () => {
    if (readOnly || conflict) return false;
    const saved = onApply(draft);
    if (!saved.ok) {
      setNotice(saved.message);
      return false;
    }
    opened.current = { ...node, ...draft };
    setNotice('Script saved.');
    return true;
  };

  const run = async () => {
    if (readOnly) {
      setNotice('This tab is read-only and cannot run scripts.');
      return;
    }
    if (conflict) {
      setNotice(conflict);
      return;
    }
    if (runProblem) {
      setNotice(runProblem);
      setTab('problems');
      return;
    }
    if (dirty && !apply()) return;
    const outcome = await onRun(draft);
    if ('error' in outcome) {
      setNotice(outcome.error);
      setStatus(outcome.error);
    }
  };

  const close = () => {
    if (running) onStop();
    if (dirty && !readOnly) {
      setAskClose(true);
      return;
    }
    onClose();
  };

  const materializeHint = materializeProblem(visibleResult);

  return (
    <>
      <ScriptWorkbench
        label="Script Node"
        heading={scriptDisplayTitle(title)}
        titleField={(
          <input
            className="script-name"
            aria-label="Script title"
            maxLength={SCRIPT_TITLE_LIMIT}
            value={title}
            readOnly={readOnly}
            placeholder="Script"
            onChange={(event) => setTitle(event.target.value)}
          />
        )}
        language={language}
        source={source}
        inputText={inputText}
        tab={tab}
        readOnly={readOnly || Boolean(conflict)}
        running={running}
        runDisabled={Boolean(runProblem) || Boolean(conflict)}
        status={dirty ? `${status} · Unsaved` : status}
        generation={generation}
        result={visibleResult}
        diagnostics={diagnostics}
        emitted={emitted}
        notice={conflict ?? notice}
        extraNotice={askClose ? (
          <p className="script-notice" role="status">
            This script has unsaved changes.
            <button type="button" onClick={() => { if (apply()) onClose(); }}>Apply</button>
            <button type="button" onClick={onClose}>Discard</button>
            <button type="button" onClick={() => setAskClose(false)}>Cancel</button>
          </p>
        ) : null}
        toolbar={(
          <>
            <button type="button" onClick={() => apply()} disabled={readOnly || !dirty || Boolean(conflict)}>Apply</button>
            <button type="button" onClick={onMaterialize} disabled={readOnly || Boolean(materializeHint)} title={materializeHint ?? 'Create a normal note from this result'}>Create result note</button>
          </>
        )}
        closeLabel="Close script editor"
        onLanguage={(next) => {
          if (language === next) return;
          runner.invalidate();
          setLanguage(next);
          setDiagnostics([]);
          setEmitted(null);
          if (next === 'javascript' && tab === 'emitted') setTab('result');
        }}
        onSource={(value) => {
          runner.invalidate();
          setSource(value);
          setDiagnostics([]);
          setEmitted(null);
        }}
        onInput={(value) => {
          runner.invalidate();
          setInputText(value);
        }}
        onTab={setTab}
        onRun={() => void run()}
        onStop={onStop}
        onClose={close}
        onNotice={setNotice}
      />
      {readOnly || conflict ? (
        <div className="script-recover">
          <button type="button" onClick={() => void copyScriptText(source)}>Copy draft source</button>
          <button type="button" onClick={() => void copyScriptText(inputText)}>Copy draft input</button>
          {conflict ? <button type="button" onClick={() => {
            const current = liveNode.current;
            opened.current = current;
            setTitle(current.title);
            setLanguage(current.language);
            setSource(current.source);
            setInputText(current.inputText);
            setConflict(null);
          }}>Reload saved script</button> : null}
        </div>
      ) : null}
    </>
  );
}
