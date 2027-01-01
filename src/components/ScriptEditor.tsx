import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { javascript } from '@codemirror/lang-javascript';
import { bracketMatching, indentOnInput, syntaxHighlighting, defaultHighlightStyle } from '@codemirror/language';
import { linter, lintGutter, type Diagnostic as CmDiagnostic } from '@codemirror/lint';
import { EditorState, type Extension } from '@codemirror/state';
import { EditorView, highlightActiveLine, keymap, lineNumbers } from '@codemirror/view';
import { useEffect, useRef } from 'react';
import type { CompileDiagnostic } from '../script-runtime/protocol';

export type ScriptEditorHandle = {
  focus(): void;
  goto(line: number, column: number): void;
};

function toCmDiagnostics(view: EditorView, diagnostics: CompileDiagnostic[]): CmDiagnostic[] {
  const doc = view.state.doc;
  return diagnostics.flatMap((item) => {
    if (item.line === null) return [];
    const line = doc.line(Math.min(item.line, doc.lines));
    const from = Math.min(line.to, line.from + Math.max(0, (item.column ?? 1) - 1));
    return [{
      from,
      to: Math.min(line.to, from + 1),
      severity: item.severity,
      message: item.code ? `TS${item.code}: ${item.message}` : item.message,
    }];
  });
}

export function ScriptEditor({
  value,
  language,
  diagnostics,
  readOnly,
  onChange,
  onRun,
  editorRef,
}: {
  value: string;
  language: 'javascript' | 'typescript';
  diagnostics: CompileDiagnostic[];
  readOnly: boolean;
  onChange: (value: string) => void;
  onRun: () => void;
  editorRef: { current: ScriptEditorHandle | null };
}) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onRunRef = useRef(onRun);
  const diagnosticsRef = useRef(diagnostics);
  onChangeRef.current = onChange;
  onRunRef.current = onRun;
  diagnosticsRef.current = diagnostics;

  useEffect(() => {
    if (!host.current) return;
    const extensions: Extension[] = [
      lineNumbers(),
      highlightActiveLine(),
      history(),
      bracketMatching(),
      indentOnInput(),
      syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
      javascript({ typescript: language === 'typescript' }),
      lintGutter(),
      linter((view) => toCmDiagnostics(view, diagnosticsRef.current)),
      keymap.of([
        {
          key: 'Mod-Enter',
          run: () => {
            onRunRef.current();
            return true;
          },
        },
        indentWithTab,
        ...defaultKeymap,
        ...historyKeymap,
      ]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) onChangeRef.current(update.state.doc.toString());
      }),
      EditorView.editable.of(!readOnly),
      EditorState.readOnly.of(readOnly),
      EditorView.theme({
        '&': { height: '100%', fontSize: '13px', backgroundColor: 'transparent' },
        '.cm-scroller': { fontFamily: '"Geist Mono", ui-monospace, SFMono-Regular, Menlo, monospace', lineHeight: '1.5' },
        '.cm-content': { caretColor: 'var(--text)' },
        '.cm-gutters': { backgroundColor: 'transparent', color: 'var(--muted)', border: '0' },
        '&.cm-focused': { outline: 'none' },
      }),
    ];
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({ doc: value, extensions }),
    });
    viewRef.current = view;
    editorRef.current = {
      focus: () => view.focus(),
      goto: (line, column) => {
        const target = view.state.doc.line(Math.min(Math.max(line, 1), view.state.doc.lines));
        const pos = Math.min(target.to, target.from + Math.max(0, column - 1));
        view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
        view.focus();
      },
    };
    return () => {
      editorRef.current = null;
      view.destroy();
      viewRef.current = null;
    };
    // Recreate when language or readOnly changes so the JS/TS parser and editability stay in sync.
    // Value updates are applied in the following effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language, readOnly]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({ changes: { from: 0, to: current.length, insert: value } });
    }
  }, [value]);

  useEffect(() => {
    viewRef.current?.dispatch({});
  }, [diagnostics]);

  return <div ref={host} className="script-editor" aria-label={language === 'typescript' ? 'TypeScript source' : 'JavaScript source'} />;
}
