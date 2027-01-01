import { useState } from 'react';
import { formatEncodedPreview } from '../script-runtime/copy';
import type { EncodedValue } from '../script-runtime/protocol';

const PAGE = 40;

function Node({ name, value, depth }: { name?: string; value: EncodedValue; depth: number }) {
  const expandable = (value.tag === 'array' || value.tag === 'object') && Array.isArray(value.value) && value.value.length > 0;
  const [open, setOpen] = useState(depth < 1);
  const [shown, setShown] = useState(PAGE);
  const children = expandable
    ? value.tag === 'array'
      ? (value.value as EncodedValue[]).map((item, index) => ({ key: String(index), value: item }))
      : (value.value as Array<[string, EncodedValue]>).map(([key, item]) => ({ key, value: item }))
    : [];

  return (
    <div className="result-node">
      <div className="result-row">
        {expandable ? (
          <button type="button" className="result-toggle" aria-expanded={open} onClick={() => setOpen((current) => !current)}>
            {open ? '▾' : '▸'}
          </button>
        ) : <span className="result-toggle-spacer" />}
        {name !== undefined ? <span className="result-key">{name}</span> : null}
        <span className={`result-tag tag-${value.tag}`}>{formatEncodedPreview(value)}</span>
        {value.truncated ? <span className="result-flag">truncated</span> : null}
      </div>
      {expandable && open ? (
        <div className="result-children">
          {children.slice(0, shown).map((child) => (
            <Node key={child.key} name={child.key} value={child.value} depth={depth + 1} />
          ))}
          {children.length > shown ? (
            <button type="button" className="result-more" onClick={() => setShown((count) => count + PAGE)}>
              Show more ({children.length - shown} remaining)
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function ResultTree({ value }: { value: EncodedValue }) {
  return (
    <div className="result-tree">
      <Node value={value} depth={0} />
    </div>
  );
}
