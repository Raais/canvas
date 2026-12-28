import { useEffect, useRef, useState } from 'react';
import { findFunctions, runFunction, type NoteFunction, type Outcome } from '../alchemy/functions';
import type { Ingredient } from '../alchemy/note';

const PREVIEW_CHARACTERS = 2000;

/** `input` is the text the result was made from, so an outdated result is never written. */
export type AlchemyResult = { fn: NoteFunction; input: string; text: string };
export type AlchemyAction = 'new' | 'replace' | 'copy';

type Shown = { fn: NoteFunction; input: string; outcome: Outcome };

function scopeOf({ isProtected, isMirror, mirrors }: Ingredient): string | null {
  if (isProtected) return 'This note is protected. A new note would store the result without encryption, so you can only replace or copy.';
  const copies = mirrors === 1 ? '1 mirror' : `${mirrors} mirrors`;
  if (isMirror) return mirrors === 1 ? 'Replace changes the original and this mirror.' : `Replace changes the original and all ${copies}.`;
  return mirrors > 0 ? `Replace also changes ${copies} of this note.` : null;
}

export function AlchemyPanel({ source, onUse, onClose, link, onLink }: {
  source: Ingredient;
  onUse: (action: AlchemyAction, result: AlchemyResult) => void;
  onClose: () => void;
  link: boolean;
  onLink: (link: boolean) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [shown, setShown] = useState<Shown | null>(null);
  const functions = findFunctions(query);
  const fn = functions[Math.min(active, functions.length - 1)];
  const { text } = source;
  const current = shown && shown.fn === fn && shown.input === text ? shown.outcome : null;
  const scope = scopeOf(source);

  useEffect(() => {
    if (!fn) return;
    let wanted = true;
    void runFunction(fn, text).then((outcome) => {
      if (wanted) setShown({ fn, input: text, outcome });
    });
    return () => {
      wanted = false;
    };
  }, [fn, text]);

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [fn]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) onClose();
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [onClose]);

  function use(action: AlchemyAction) {
    if (!fn || !current?.ok || (action === 'new' && source.isProtected)) return;
    onUse(action, { fn, input: text, text: current.text });
  }

  return (
    <div
      ref={rootRef}
      className="search-palette alchemy nodrag nopan"
      role="dialog"
      aria-label="Change note text"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <input
        className="search-input"
        role="combobox"
        aria-label="Find a function"
        aria-expanded="true"
        aria-controls="alchemy-functions"
        aria-activedescendant={fn ? `alchemy-${fn.id}` : undefined}
        placeholder="Find a function, such as base64 or sort"
        value={query}
        autoFocus
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setActive(Math.min(active + 1, functions.length - 1));
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActive(Math.max(active - 1, 0));
          } else if (event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) use(event.shiftKey ? 'replace' : 'new');
          }
        }}
      />
      <div ref={listRef} id="alchemy-functions" className="alchemy-functions" role="listbox" aria-label="Functions">
        {functions.length === 0 ? <p className="search-empty">No matches.</p> : null}
        {functions.map((entry, index) => (
          <div key={entry.id} role="presentation">
            {!query.trim() && functions[index - 1]?.group !== entry.group ? <p className="search-section" role="presentation">{entry.group}</p> : null}
            <button
              type="button"
              role="option"
              id={`alchemy-${entry.id}`}
              tabIndex={-1}
              aria-selected={entry === fn}
              className={entry === fn ? 'search-result is-active' : 'search-result'}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => setActive(index)}
            >
              <strong>{entry.name}</strong>
              <small>{entry.about}</small>
            </button>
          </div>
        ))}
      </div>
      {fn ? (
        <div className="alchemy-result">
          {current && !current.ok ? <p className="alchemy-error" role="alert">{current.error}</p> : null}
          {current?.ok ? <pre className="alchemy-preview" aria-label="Preview" tabIndex={0}>{current.text.slice(0, PREVIEW_CHARACTERS) || 'The result is empty.'}</pre> : null}
          {current?.ok && current.text.length > PREVIEW_CHARACTERS ? <p>Preview of the first {PREVIEW_CHARACTERS.toLocaleString()} of {current.text.length.toLocaleString()} characters.</p> : null}
          {current?.ok && current.text === text ? <p>This leaves the text as it is.</p> : null}
          {scope ? <p>{scope}</p> : null}
          <div className="alchemy-actions">
            <button type="button" disabled={!current?.ok || source.isProtected} onClick={() => use('new')}>New note <kbd>Enter</kbd></button>
            <button type="button" disabled={!current?.ok} onClick={() => use('replace')}>Replace <kbd>Shift Enter</kbd></button>
            <button type="button" disabled={!current?.ok} onClick={() => use('copy')}>Copy</button>
            {source.isProtected ? null : (
              <label>
                <input type="checkbox" checked={link} onChange={(event) => onLink(event.target.checked)} />
                Link new note
              </label>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
