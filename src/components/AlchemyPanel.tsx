import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { findFunctions, runFunction, type NoteFunction, type Outcome } from '../alchemy/functions';
import type { Ingredient } from '../alchemy/note';
import { isMac } from '../editor/hotkeys';
import { STEP_OPTION_LIMIT } from '../domain/types';

const PREVIEW_CHARACTERS = 2000;

/** `input` is the text the result was made from, so an outdated result is never written. */
export type AlchemyResult = { fn: NoteFunction; option: string; input: string; outcome: Outcome };
export type AlchemyAction = 'new' | 'replace' | 'copy' | 'live' | 'change';

type Shown = AlchemyResult;

function functionsFor(query: string, live: boolean): NoteFunction[] {
  return findFunctions(query).filter((fn) => !live || fn.live !== false);
}

function scopeOf({ note, isProtected, isMirror, mirrors }: Ingredient): string | null {
  if (!note) return null;
  if (isProtected) return 'This note is protected. A new note would store the result without encryption, so you can only replace or copy. It cannot be used in a live step.';
  const copies = mirrors === 1 ? '1 mirror' : `${mirrors} mirrors`;
  if (isMirror) return mirrors === 1 ? 'Replace changes the original and this mirror.' : `Replace changes the original and all ${copies}.`;
  return mirrors > 0 ? `Replace also changes ${copies} of this note.` : null;
}

export function AlchemyPanel({ source, step, onUse, onClose, link, onLink }: {
  source: Ingredient;
  /** Set when an existing step is being changed. `source` is then what it reads. */
  step?: { functionId: string; option: string; connected: boolean };
  onUse: (action: AlchemyAction, result: AlchemyResult) => void;
  onClose: () => void;
  link: boolean;
  onLink: (link: boolean) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(() => (step ? Math.max(0, functionsFor('', true).findIndex((fn) => fn.id === step.functionId)) : 0));
  const [option, setOption] = useState(step?.option ?? '');
  const [shown, setShown] = useState<Shown | null>(null);
  const functions = functionsFor(query, step !== undefined);
  const fn = functions[Math.min(active, functions.length - 1)];
  const { text } = source;
  const current = shown && shown.fn === fn && shown.input === text && shown.option === option ? shown.outcome : null;
  const scope = step ? null : scopeOf(source);
  const canStep = fn?.live !== false && !source.isProtected;

  useEffect(() => {
    // A step without an input has nothing to preview.
    if (!fn || step?.connected === false) return;
    let wanted = true;
    void runFunction(fn, text, option).then((outcome) => {
      if (wanted) setShown({ fn, option, input: text, outcome });
    });
    return () => {
      wanted = false;
    };
  }, [fn, text, option, step?.connected]);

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
    if (!fn) return;
    // A step may start with an error, such as a field that still has to be filled in.
    const outcome = current ?? { ok: false as const, error: '' };
    if (action === 'live' ? !canStep : action !== 'change' && !outcome.ok) return;
    if ((action === 'new' && source.isProtected) || (action === 'replace' && !source.note)) return;
    onUse(action, { fn, option, input: text, outcome });
  }

  function onEnter(event: KeyboardEvent) {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (step) use('change');
    else use(event.metaKey || event.ctrlKey ? 'live' : event.shiftKey ? 'replace' : 'new');
  }

  return (
    <div
      ref={rootRef}
      className="search-palette alchemy nodrag nopan"
      role="dialog"
      aria-label={step ? 'Change step' : 'Change note text'}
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
          } else onEnter(event);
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
          {fn.option ? (
            <label className="alchemy-option">
              {fn.option.label}
              <input value={option} placeholder={fn.option.placeholder} maxLength={STEP_OPTION_LIMIT} spellCheck={false} onChange={(event) => setOption(event.target.value)} onKeyDown={onEnter} />
            </label>
          ) : null}
          {current && !current.ok ? <p className="alchemy-error" role="alert">{current.error}</p> : null}
          {current?.ok ? <pre className="alchemy-preview" aria-label="Preview" tabIndex={0}>{current.text.slice(0, PREVIEW_CHARACTERS) || 'The result is empty.'}</pre> : null}
          {current?.ok && current.text.length > PREVIEW_CHARACTERS ? <p>Preview of the first {PREVIEW_CHARACTERS.toLocaleString()} of {current.text.length.toLocaleString()} characters.</p> : null}
          {current?.ok && current.text === text ? <p>This leaves the text as it is.</p> : null}
          {scope ? <p>{scope}</p> : null}
          <div className="alchemy-actions">
            {step ? <button type="button" onClick={() => use('change')}>Use this function <kbd>Enter</kbd></button> : (
              <>
                <button type="button" disabled={!current?.ok || source.isProtected} onClick={() => use('new')}>New note <kbd>Enter</kbd></button>
                <button type="button" disabled={!current?.ok || !source.note} onClick={() => use('replace')}>Replace <kbd>Shift Enter</kbd></button>
                <button type="button" disabled={!canStep} title="Adds a step that updates whenever the text changes" onClick={() => use('live')}>Live step <kbd>{isMac(navigator.platform) ? '⌘' : 'Ctrl'} Enter</kbd></button>
                <button type="button" disabled={!current?.ok} onClick={() => use('copy')}>Copy</button>
                {source.isProtected ? null : (
                  <label>
                    <input type="checkbox" checked={link} onChange={(event) => onLink(event.target.checked)} />
                    Link new note
                  </label>
                )}
              </>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
