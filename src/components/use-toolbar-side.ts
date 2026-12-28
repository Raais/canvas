import { Position, useStore } from '@xyflow/react';

const TOP_CHROME = 56;

/**
 * Puts a node's toolbar below it when there is no room above. The node re-renders only when the side
 * changes, not on every pan and zoom step.
 */
export function useToolbarSide(id: string, shown: boolean): Position {
  return useStore((state) => {
    if (!shown) return Position.Top;
    const top = state.nodeLookup.get(id)?.internals.positionAbsolute.y ?? 0;
    return top * state.transform[2] + state.transform[1] < TOP_CHROME ? Position.Bottom : Position.Top;
  });
}
