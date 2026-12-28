import { X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { HOTKEY_GROUPS, isMac, keyLabel } from '../editor/hotkeys';

export function ShortcutsOverlay({ onClose }: { onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const mac = isMac(navigator.platform);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  return (
    <div className="shortcuts-backdrop" onPointerDown={onClose}>
      <div
        className="shortcuts-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }}
      >
        <div className="shortcuts-head">
          <p>Keyboard shortcuts</p>
          <button ref={closeRef} type="button" className="icon-button" aria-label="Close keyboard shortcuts" title="Close" onClick={onClose}>
            <X size={15} strokeWidth={1.75} />
          </button>
        </div>
        <div className="shortcuts-body">
          {HOTKEY_GROUPS.map((group) => (
            <section key={group.title}>
              <p className="menu-label">{group.title}</p>
              <dl>
                {group.items.map((item) => (
                  <div key={item.what}>
                    <dt>
                      {item.keys.map((combo, index) => (
                        <span key={combo.join('+')} className="shortcut-combo">
                          {index > 0 ? <span className="shortcut-or">or</span> : null}
                          {combo.map((key) => <kbd key={key}>{keyLabel(key, mac)}</kbd>)}
                        </span>
                      ))}
                    </dt>
                    <dd>{item.what}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
