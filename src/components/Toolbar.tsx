import { useReactFlow } from '@xyflow/react';
import {
  Bookmark,
  Check,
  Eraser,
  Frame,
  FilePlus2,
  Globe,
  Image as ImageIcon,
  LoaderCircle,
  Mic,
  Moon,
  MousePointer2,
  Pencil,
  Redo2,
  Save,
  StickyNote,
  Code2,
  Sun,
  TriangleAlert,
  Undo2,
  Ungroup,
  ZoomIn,
  ZoomOut,
  Group,
  Scan,
  Search,
  type LucideIcon,
} from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { cameraDuration } from '../domain/camera';
import { DRAWING_COLORS } from '../domain/drawing';
import { DRAWING_BRUSHES, type OrganicBrush } from '../domain/organic-ink';
import type { DrawingColor } from '../domain/types';
import type { Appearance } from '../persistence/db';
import type { SaveStatus } from '../persistence/save-queue';

export type CanvasTool = 'select' | 'frame' | 'pen' | 'eraser';

const STATUS_LABEL: Record<SaveStatus, string> = {
  saving: 'Saving',
  saved: 'Saved',
  unsaved: 'Unsaved',
  error: 'Save failed',
};

const STATUS_ICON: Record<SaveStatus, LucideIcon> = {
  saving: LoaderCircle,
  saved: Check,
  unsaved: Save,
  error: TriangleAlert,
};

type ToolbarProps = {
  title: string;
  status: SaveStatus;
  tool: CanvasTool;
  penColor: DrawingColor;
  penBrush: OrganicBrush;
  appearance: Appearance;
  canGroup: boolean;
  canUngroup: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onTitle: (title: string) => void;
  onNewNote: () => void;
  onNewScript: () => void;
  onAddImages: (files: FileList) => void;
  onAddFiles: (files: FileList) => void;
  onAddWebsite: () => void;
  onRecordVoice: () => void;
  readOnly?: boolean;
  onViewport: (viewport: { x: number; y: number; zoom: number }) => void;
  onZoom: (direction: 'in' | 'out') => void;
  onTool: (tool: CanvasTool) => void;
  onPenColor: (color: DrawingColor) => void;
  onPenBrush: (brush: OrganicBrush) => void;
  onGroup: () => void;
  onUngroup: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onAppearance: () => void;
  onSearch: () => void;
  onToggleViews: () => void;
  viewsOpen: boolean;
  trailing: ReactNode;
};

export function Toolbar({
  title,
  status,
  tool,
  penColor,
  penBrush,
  appearance,
  canGroup,
  canUngroup,
  canUndo,
  canRedo,
  onTitle,
  onNewNote,
  onNewScript,
  onAddImages,
  onAddFiles,
  onAddWebsite,
  onRecordVoice,
  readOnly = false,
  onViewport,
  onZoom,
  onTool,
  onPenColor,
  onPenBrush,
  onGroup,
  onUngroup,
  onUndo,
  onRedo,
  onAppearance,
  onSearch,
  onToggleViews,
  viewsOpen,
  trailing,
}: ToolbarProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const attachmentRef = useRef<HTMLInputElement>(null);
  const { fitView, getViewport } = useReactFlow();
  const StatusIcon = STATUS_ICON[status];

  function settle(action: () => Promise<boolean>) {
    void action().then(() => onViewport(getViewport()));
  }

  return (
    <>
      <div className="chrome chrome-title">
        <div className="toolbar-group">
          <p className="mark"><a href="https://github.com/Raais/canvas" target="_blank" rel="noopener noreferrer">canvas</a></p>
          <input
            className="title-input"
            aria-label="Board title"
            value={title}
            placeholder="Untitled board"
            onChange={(event) => onTitle(event.target.value)}
          />
        </div>
      </div>
      <div className="chrome chrome-create">
        <div className="toolbar-group">
          <button type="button" className="icon-button" aria-label="Search" title="Search" onClick={onSearch}>
            <Search size={17} strokeWidth={1.75} />
          </button>
          <button type="button" className="icon-button" aria-pressed={tool === 'select'} aria-label="Select" title="Select" onClick={() => onTool('select')}>
            <MousePointer2 size={17} strokeWidth={1.75} />
          </button>
          {tool === 'pen' ? null : (
            <>
              <button type="button" className="icon-button" aria-label="New note" title="New note" onClick={onNewNote}>
                <StickyNote size={17} strokeWidth={1.75} />
              </button>
              <button type="button" className="icon-button" aria-label="New script" title="New script" disabled={readOnly} onClick={onNewScript}>
                <Code2 size={17} strokeWidth={1.75} />
              </button>
              <button type="button" className="icon-button" aria-label="Add image" title="Add image" onClick={() => fileRef.current?.click()}>
                <ImageIcon size={17} strokeWidth={1.75} />
              </button>
              <input
                ref={fileRef}
                className="file-input"
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                multiple
                onChange={(event) => {
                  const files = event.target.files;
                  if (files && files.length > 0) onAddImages(files);
                  event.target.value = '';
                }}
              />
              <button type="button" className="icon-button" aria-label="Add file" title="Add file" disabled={readOnly} onClick={() => attachmentRef.current?.click()}>
                <FilePlus2 size={17} strokeWidth={1.75} />
              </button>
              <input
                ref={attachmentRef}
                className="file-input"
                type="file"
                multiple
                onChange={(event) => {
                  const files = event.target.files;
                  if (files && files.length > 0) onAddFiles(files);
                  event.target.value = '';
                }}
              />
              <button type="button" className="icon-button" aria-label="Add website" title="Add website" disabled={readOnly} onClick={onAddWebsite}>
                <Globe size={17} strokeWidth={1.75} />
              </button>
              <button type="button" className="icon-button" aria-pressed={tool === 'frame'} aria-label="Frame" title="Frame" onClick={() => onTool(tool === 'frame' ? 'select' : 'frame')}>
                <Frame size={17} strokeWidth={1.75} />
              </button>
            </>
          )}
          <button type="button" className="icon-button" aria-pressed={tool === 'pen'} aria-label="Pen" title="Pen" disabled={readOnly} onClick={() => onTool('pen')}>
            <Pencil size={17} strokeWidth={1.75} />
          </button>
          <button type="button" className="icon-button" aria-pressed={tool === 'eraser'} aria-label="Eraser" title="Eraser" disabled={readOnly} onClick={() => onTool('eraser')}>
            <Eraser size={17} strokeWidth={1.75} />
          </button>
          {tool === 'pen' ? null : (
            <button type="button" className="icon-button" aria-label="Record voice note" title="Record voice note" disabled={readOnly} onClick={onRecordVoice}>
              <Mic size={17} strokeWidth={1.75} />
            </button>
          )}
          {tool === 'pen' ? (
            <div className="pen-palette" role="group" aria-label="Pen settings">
              {DRAWING_COLORS.map((entry) => (
                <button
                  key={entry}
                  type="button"
                  className={`pen-swatch stroke-${entry}`}
                  aria-pressed={penColor === entry}
                  aria-label={entry === 'ink' ? 'Ink' : entry[0]?.toUpperCase() + entry.slice(1)}
                  title={entry === 'ink' ? 'Ink' : entry[0]?.toUpperCase() + entry.slice(1)}
                  onClick={() => onPenColor(entry)}
                />
              ))}
              {DRAWING_BRUSHES.map((entry) => (
                <button key={entry.id} type="button" className="pen-brush" aria-pressed={penBrush === entry.id} aria-label={entry.label} title={entry.label} onClick={() => onPenBrush(entry.id)}>
                  {entry.short}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>
      <div className="chrome chrome-status">
        <div className="toolbar-group">
          <span className={`status is-${status}`} role="status" aria-live="polite" title={STATUS_LABEL[status]}>
            <StatusIcon size={17} strokeWidth={1.75} aria-hidden="true" />
            <span className={status === 'error' ? undefined : 'sr-only'}>{STATUS_LABEL[status]}</span>
          </span>
          <button
            type="button"
            className="icon-button"
            aria-label={appearance === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={appearance === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            onClick={onAppearance}
          >
            {appearance === 'dark' ? <Sun size={17} strokeWidth={1.75} /> : <Moon size={17} strokeWidth={1.75} />}
          </button>
          {trailing}
        </div>
      </div>
      <div className="rail rail-left">
        <div className="toolbar-group rail-group">
          <button type="button" className="icon-button" aria-label="Zoom in" title="Zoom in" onClick={() => onZoom('in')}>
            <ZoomIn size={17} strokeWidth={1.75} />
          </button>
          <button type="button" className="icon-button" aria-label="Zoom out" title="Zoom out" onClick={() => onZoom('out')}>
            <ZoomOut size={17} strokeWidth={1.75} />
          </button>
          <button type="button" className="icon-button" aria-label="Fit" title="Fit" onClick={() => settle(() => fitView({ padding: 0.2, duration: cameraDuration(150) }))}>
            <Scan size={17} strokeWidth={1.75} />
          </button>
          <button type="button" className="icon-button" aria-pressed={viewsOpen} aria-label="Saved views" title="Saved views" onClick={onToggleViews}>
            <Bookmark size={17} strokeWidth={1.75} />
          </button>
        </div>
      </div>
      <div className="rail rail-right">
        <div className="toolbar-group rail-group">
          <button type="button" className="icon-button" aria-label="Group selection" title="Group" onClick={onGroup} disabled={!canGroup}>
            <Group size={17} strokeWidth={1.75} />
          </button>
          <button type="button" className="icon-button" aria-label="Ungroup" title="Ungroup" onClick={onUngroup} disabled={!canUngroup}>
            <Ungroup size={17} strokeWidth={1.75} />
          </button>
          <button type="button" className="icon-button" aria-label="Undo" title="Undo" onClick={onUndo} disabled={!canUndo}>
            <Undo2 size={17} strokeWidth={1.75} />
          </button>
          <button type="button" className="icon-button" aria-label="Redo" title="Redo" onClick={onRedo} disabled={!canRedo}>
            <Redo2 size={17} strokeWidth={1.75} />
          </button>
        </div>
      </div>
    </>
  );
}
