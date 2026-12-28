import { BaseEdge, EdgeToolbar, getBezierPath, Position, type EdgeProps } from '@xyflow/react';
import { Unlink } from 'lucide-react';
import { useBoardActions } from './board-context';

/** Which way the arrow points when it enters each side. */
const TURN: Record<Position, number> = { [Position.Left]: 0, [Position.Top]: 90, [Position.Right]: 180, [Position.Bottom]: 270 };

/** Shows where a live step gets its text. */
export function InputEdge({ id, target, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, selected, data, interactionWidth }: EdgeProps) {
  const actions = useBoardActions();
  const [path, labelX, labelY] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  return (
    <>
      <BaseEdge id={id} path={path} interactionWidth={interactionWidth ?? 18} />
      <path className="input-arrow" d="M-10 -5 L0 0 L-10 5 Z" transform={`translate(${targetX} ${targetY}) rotate(${TURN[targetPosition]})`} />
      <EdgeToolbar className="nodrag nopan edge-tools" edgeId={id} x={labelX} y={labelY + 8} alignY="top" isVisible={Boolean(selected && data?.solo)}>
        <button type="button" className="icon-button" aria-label="Disconnect input" title="Disconnect input" onClick={() => actions.disconnectStep(target)}>
          <Unlink size={15} strokeWidth={1.75} />
        </button>
      </EdgeToolbar>
    </>
  );
}
