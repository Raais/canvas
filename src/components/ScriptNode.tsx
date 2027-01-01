import { memo, type PointerEvent } from 'react';
import { NodeResizer, type Node, type NodeProps } from '@xyflow/react';
import { Pencil, Play, Square } from 'lucide-react';
import { SCRIPT_MIN_HEIGHT, SCRIPT_MIN_WIDTH } from '../domain/types';
import { scriptDisplayTitle, scriptLanguageLabel, sourcePreview } from '../domain/script';
import type { ScriptCardView } from '../script-runtime/execution';
import { useBoardActions } from './board-context';
import { NodeDateLabel } from './NodeDateLabel';
import { PortHandles } from './PortHandles';

export type ScriptNodeData = {
  title: string;
  language: 'javascript' | 'typescript';
  source: string;
  backgroundTone?: string;
  textTone?: string;
  lastEditedAt: string;
  readOnly: boolean;
  view: ScriptCardView;
};

export type ScriptFlowNode = Node<ScriptNodeData, 'script'>;

const keepFocus = (event: PointerEvent) => event.stopPropagation();

function ScriptNodeComponent({ id, data, selected }: NodeProps<ScriptFlowNode>) {
  const actions = useBoardActions();
  const title = scriptDisplayTitle(data.title);
  const running = data.view.status === 'compiling' || data.view.status === 'running';
  const preview = data.view.preview;
  return (
    <article
      className={`text-note script-note${selected ? ' is-selected' : ''}${data.view.status === 'failed' ? ' has-failed' : ''}${running ? ' is-updating' : ''}`}
      aria-label={`Script: ${title}`}
      aria-busy={running}
      data-tone={data.backgroundTone}
      onDoubleClick={() => actions.openScript(id)}
    >
      <NodeResizer isVisible={selected} minWidth={SCRIPT_MIN_WIDTH} minHeight={SCRIPT_MIN_HEIGHT} />
      <PortHandles />
      <header className="script-card-head">
        <strong title={title}>{title}</strong>
        <span className="script-badge">{scriptLanguageLabel(data.language)}</span>
        <span className="script-card-tools nodrag nopan" onPointerDown={keepFocus} onDoubleClick={(event) => event.stopPropagation()}>
          <button type="button" className="icon-button" aria-label="Edit script" title="Edit script" onClick={() => actions.openScript(id)}>
            <Pencil size={14} strokeWidth={1.75} />
          </button>
          {running ? (
            <button type="button" className="icon-button" aria-label="Stop script" title="Stop script" disabled={data.readOnly} onClick={() => actions.stopScript(id)}>
              <Square size={14} strokeWidth={1.75} />
            </button>
          ) : (
            <button type="button" className="icon-button" aria-label="Run script" title="Run script" disabled={data.readOnly} onClick={() => actions.runScript(id)}>
              <Play size={14} strokeWidth={1.75} />
            </button>
          )}
        </span>
      </header>
      <pre className="script-card-source">{sourcePreview(data.source)}</pre>
      <p className="script-card-status" role="status">
        {data.view.status === 'idle' ? 'Idle' : data.view.status === 'stale' ? 'Run again' : data.view.status}
        {preview ? ` · ${preview}` : ''}
      </p>
      <NodeDateLabel iso={data.lastEditedAt} />
    </article>
  );
}

export const ScriptNode = memo(ScriptNodeComponent);
