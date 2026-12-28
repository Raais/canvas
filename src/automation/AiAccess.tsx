import { useEffect, useRef, useState } from 'react';
import { mayReconnectQuietly, openBridge, readAccess, writeAccess, type BridgeState } from './bridge';
import type { CanvasApi } from './canvas-api';

const STATUS: Record<BridgeState, string> = {
  off: 'Off. Nothing outside this page can edit the board.',
  waiting: 'Waiting for the canvas MCP server. Start your AI app. If Chrome asks, allow access to apps on this device.',
  connected: 'Connected. AI edits appear here and can be undone.',
  'wrong-key': 'The MCP server has a different key. Copy the key again and update its CANVAS_KEY.',
  taken: 'Another canvas tab is already connected.',
};

export function useAiAccess(getApi: () => CanvasApi | null, storage: Storage | null, readOnly: boolean) {
  const [access] = useState(() => readAccess(storage));
  const [enabled, setEnabled] = useState(false);
  const [state, setState] = useState<BridgeState>('off');
  const apiRef = useRef(getApi);
  apiRef.current = getApi;

  useEffect(() => {
    if (!access.enabled) return;
    let live = true;
    void mayReconnectQuietly().then((quiet) => {
      if (live && quiet) setEnabled(true);
    });
    return () => {
      live = false;
    };
  }, [access]);

  useEffect(() => {
    if (!enabled || readOnly) {
      setState('off');
      return;
    }
    const bridge = openBridge({ key: access.key, api: () => apiRef.current(), onState: setState });
    return () => bridge.close();
  }, [access, enabled, readOnly]);

  return {
    key: access.key,
    enabled,
    state,
    setEnabled(next: boolean) {
      writeAccess(storage, next);
      setEnabled(next);
    },
  };
}

export function AiAccessSection({ access, readOnly }: { access: ReturnType<typeof useAiAccess>; readOnly: boolean }) {
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);
  return (
    <section className="pattern-section">
      <p className="menu-label">AI access</p>
      <button
        type="button"
        role="switch"
        className="storage-toggle"
        aria-checked={access.enabled}
        disabled={readOnly}
        onClick={() => access.setEnabled(!access.enabled)}
      >
        <span>Let a local AI app edit this board</span>
        <span className={access.enabled ? 'switch is-on' : 'switch'} aria-hidden="true" />
      </button>
      <p className="project-note" role="status">{STATUS[access.state]}</p>
      <button
        type="button"
        className="storage-toggle"
        onClick={() => {
          void navigator.clipboard.writeText(access.key).then(() => setCopied('yes'), () => setCopied('failed'));
        }}
      >
        {copied === 'yes' ? 'Key copied' : copied === 'failed' ? 'Could not copy the key' : 'Copy key for the MCP server'}
      </button>
      <p className="project-note">The connected app can read notes and view images, and may send them to its AI provider. It cannot read password-protected notes.</p>
    </section>
  );
}
