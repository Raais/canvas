import { memo, useEffect, useRef, useState, type PointerEvent } from 'react';
import { NodeResizer, type Node, type NodeProps } from '@xyflow/react';
import { ChevronDown, ChevronUp, Settings2, Snowflake } from 'lucide-react';
import type { NoteFunction } from '../alchemy/functions';
import { isPending, shownResult, type StepResult } from '../alchemy/run-steps';
import { STEP_MIN_HEIGHT, STEP_MIN_WIDTH, STEP_OPTION_LIMIT } from '../domain/types';
import { useBoardActions } from './board-context';
import { MarkdownView } from './MarkdownView';
import { PortHandles } from './PortHandles';
import { CodeView } from './TextNoteNode';
import { useOverflow } from './use-overflow';
import { useExperiments } from './experiments';

/** Drawing more than this slows the board down. The result itself is always complete. */
const SHOWN_CHARACTERS = 20_000;

export type StepNodeData = {
  name: string;
  setting?: NoteFunction['option'];
  option: string;
  result: StepResult | undefined;
  shrunk: boolean;
  readOnly: boolean;
};

export type StepFlowNode = Node<StepNodeData, 'step'>;

const keepFocus = (event: PointerEvent) => event.stopPropagation();

function ignoreTask() {}

function OptionField({ id, value, setting, readOnly }: { id: string; value: string; setting: NonNullable<NoteFunction['option']>; readOnly: boolean }) {
  const actions = useBoardActions();
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <input
      className="step-option nodrag nopan"
      aria-label={setting.label}
      placeholder={setting.placeholder}
      maxLength={STEP_OPTION_LIMIT}
      spellCheck={false}
      readOnly={readOnly}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => actions.setStepOption(id, draft)}
      onPointerDown={keepFocus}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Enter') actions.setStepOption(id, draft);
        else if (event.key === 'Escape') {
          setDraft(value);
          // Blurring now would still save the old draft, so the field keeps its focus.
        } else return;
        event.preventDefault();
        event.stopPropagation();
      }}
    />
  );
}

function Problem({ result }: { result: StepResult | undefined }) {
  return result && !result.ok ? <p className={result.waiting ? 'step-message' : 'step-message is-error'}>{result.error}</p> : null;
}

function ResultView({ result }: { result: StepResult | undefined }) {
  const shown = shownResult(result);
  if (!shown && (!result || isPending(result))) return <p className="step-message">Working…</p>;
  if (!shown) return <Problem result={result} />;
  if (!shown.text) return <p className="step-message">The result is empty.</p>;
  const { look } = shown;
  const text = shown.text.slice(0, SHOWN_CHARACTERS);
  if (look.presentation === 'markdown') return <MarkdownView text={text} onToggle={ignoreTask} />;
  if (look.presentation === 'code') return <CodeView text={text} language={look.language} codeLanguage={look.codeLanguage} />;
  return <p className="text-body">{text}</p>;
}

function StepNodeComponent({ id, data, selected }: NodeProps<StepFlowNode>) {
  const actions = useBoardActions();
  const contentRef = useRef<HTMLDivElement>(null);
  const { name, setting, result, shrunk, readOnly } = data;
  const overflows = useOverflow(contentRef, [result, shrunk]);
  const length = shownResult(result)?.text.length ?? 0;
  const cut = length > SHOWN_CHARACTERS ? length : 0;
  const experiments = useExperiments();
  const links = experiments.links.get(id) ?? 0;
  const updating = isPending(result);
  const failed = result && !result.ok && !result.waiting;

  return (
    <article
      className={`text-note step-note${selected ? ' is-selected' : ''}${failed ? ' has-failed' : ''}${updating ? ' is-updating' : ''}${overflows ? ' has-overflow' : ''}${selected && overflows ? ' nowheel' : ''}`}
      aria-label={`Live step: ${name}`}
      aria-busy={updating}
      onDoubleClick={() => actions.changeStep(id)}
    >
      <NodeResizer isVisible={selected} minWidth={STEP_MIN_WIDTH} minHeight={STEP_MIN_HEIGHT} />
      <PortHandles />
      <header className="step-head">
        <strong title={failed ? result.error : name}>{name}</strong>
        <span className="step-tools nodrag nopan" onPointerDown={keepFocus} onDoubleClick={(event) => event.stopPropagation()}>
          <button type="button" className="icon-button" aria-label="Change function" title="Change function" disabled={readOnly} onClick={() => actions.changeStep(id)}>
            <Settings2 size={14} strokeWidth={1.75} />
          </button>
          <button type="button" className="icon-button" aria-label="Freeze into a note" title="Freeze: turn this result into a normal note" disabled={readOnly || !shownResult(result)} onClick={() => actions.freezeStep(id)}>
            <Snowflake size={14} strokeWidth={1.75} />
          </button>
          <button type="button" className="icon-button" aria-label={shrunk ? 'Show result' : 'Hide result'} title={shrunk ? 'Show result' : 'Hide result'} aria-expanded={!shrunk} disabled={readOnly} onClick={() => actions.toggleStep(id)}>
            {shrunk ? <ChevronDown size={14} strokeWidth={1.75} /> : <ChevronUp size={14} strokeWidth={1.75} />}
          </button>
        </span>
      </header>
      {!shrunk && setting ? <OptionField id={id} value={data.option} setting={setting} readOnly={readOnly} /> : null}
      <div className="text-note-content" ref={contentRef} hidden={shrunk}>
        {shrunk ? null : <ResultView result={result} />}
      </div>
      {experiments.flags.facts && !shrunk ? <p className="note-facts"><span>{length.toLocaleString('en')} characters</span>{links > 0 ? <span>{links} {links === 1 ? 'link' : 'links'}</span> : null}</p> : null}
      {cut && !shrunk ? <p className="step-cut">Showing the first {SHOWN_CHARACTERS.toLocaleString()} of {cut.toLocaleString()} characters</p> : null}
    </article>
  );
}

export const StepNode = memo(StepNodeComponent);
