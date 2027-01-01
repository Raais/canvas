import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  ReactFlow,
  ReactFlowProvider,
  ViewportPortal,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeChange,
  type NodeChange,
  type Viewport,
} from '@xyflow/react';
import { Eye, EyeOff } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  addDrawing,
  addNodes,
  eraseDrawings,
  commitInteraction,
  createEmptyBoard,
  createEmbeddedImageNode,
  createFileNode,
  createExternalImageNode,
  createTextNode,
  createSuitcaseNode,
  createVoiceNode,
  createWebsiteNode,
  renameVoice,
  updateWebsite,
  noteImageIntrinsic,
  collapsedSize,
  placeNode,
  referencedAssetIds,
  renameBoard,
  setImageMode,
  setAppearance,
  applyPhysicsPreference,
  physicsIsEnabled,
  setBackgroundPattern,
  setGroupBackgroundTone,
  setCodeLanguage,
  setCornerStyle,
  setNoteTone,
  setPresentation,
  setViewport,
  upgradeAtlasRenderer,
  setImageRotation,
  toggleImageFlip,
  staggeredPositions,
  updateText,
  protectTextNode,
  replaceProtectedPayload,
  unprotectTextNode,
} from '../domain/board';
import { facingHandles, isContentNode, normalizeRect, worldTopLeft, worldBounds } from '../domain/geometry';
import { toggleTaskAt } from '../domain/markdown';
import { gesturePhase, sameSelection } from '../editor/interaction';
import { dragBodyUpdates, FLOW_MULTI_SELECTION_KEYS, FLOW_SELECTION_KEY, nextShiftHeld, relaxDrag, shouldRelaxDrag, syncDragLedger } from '../editor/pulling';
import { alchemyKey, collapseSelectionKey, copyContentsKey, eraserToolKey, penToolKey, plainShortcutBlocked, searchShortcut, zoomOutKey, zoomStepKey, zoomSelectionKey } from '../editor/shortcuts';
import { decideEscape } from '../editor/xray-escape';
import { createZoomStyle } from '../editor/zoom-style';
import { addResultNote, dressNote, findIngredient, placeBeside, replaceNoteText, type Ingredient } from '../alchemy/note';
import { createStepRunner, NO_RESULTS, shownResult, type StepResults, type StepRunner } from '../alchemy/run-steps';
import { addStep, connectStep, disconnectStep, freezeStep, inputLines, inputProblem, setStepFunction, stepOfLine, stepReader, takesInput, toggleStep } from '../alchemy/steps';
import { findFunction } from '../alchemy/functions';
import { resultLook } from '../alchemy/look';
import { planCopy, writeImage } from '../editor/copy-contents';
import { connectNodes, deleteEdges, hasUndirectedLink } from '../domain/graph';
import { cameraDuration, createZoomSteps, farthestZoom, frameViewport, noteJumpZoom, revealChange } from '../domain/camera';
import { setEdgeLabel, setEdgeStyle } from '../domain/relationships';
import { editSavedView, recallViewport } from '../domain/saved-views';
import { centerOf, contentSignature, resultBounds, viewResultId, type SearchOutcome } from '../domain/search';
import { classifyXray, clearedXrayLens, xrayLensActive } from '../domain/xray';
import {
  applyContentDeletion,
  contentRemovalIds,
  createMirror,
  detachMirror,
  expandDeletedMirrors,
  keepLinkedMirrors,
  MIRROR_LIMIT_MESSAGE,
  MIRROR_PROTECT_MESSAGE,
  mirrorDeletePlan,
  textEditTarget,
  resolveMirrorSource,
  selectionRemovalIds,
} from '../domain/mirrors';
import { decodeGraphClipboard, encodeGraphClipboard, GRAPH_CLIPBOARD_LIMIT, GRAPH_MIME, looksLikeGraphClipboard, pasteGraph, selectionClosure } from '../domain/graph-clipboard';
import {
  createTextInside,
  deleteGroupContents,
  deleteSelection,
  detachNodes,
  duplicateSelection,
  expandGroup,
  groupFrame,
  groupSelection,
  moveTargets,
  moveToGroup,
  renameGroup,
  restoreGroupLabels,
  ungroup,
} from '../domain/groups';
import { createHistory, pushHistory, redoHistory, retainedAssetIds, undoHistory, type History } from '../domain/history';
import { forgetRemovedSessions, isProtectedTextNode, passwordIsUsable } from '../domain/text-protection';
import {
  type AssetRecord,
  type Board,
  type BoardNode,
  type DrawingColor,
  type DrawingNode as DrawingBoardNode,
  type HandleSide,
  type Point,
  type Rect,
} from '../domain/types';
import { partitionIncoming } from '../ingest/admission';
import { ingestClipboard, ingestFileList, type IngestBundle, type PreparedItem } from '../ingest/browser';
import { createImageOptimizer, type ImageOptimizer } from '../ingest/image-optimizer';
import { createBatchGuard, mayPlaceImages, mayReplaceBoard, readOptimizeImages, writeOptimizeImages } from '../ingest/image-optimizer-config';
import { captureClipboardData } from '../ingest/clipboard';
import { resolveLinkDrop, websiteEditsAllowed } from '../domain/websites';
import { createSuitcaseClient } from '../archive/suitcase-client';
import type { ZipListing } from '../archive/zip-directory';
import { audioFilename, voiceSaveProblem } from '../domain/voice';
import { commitUnpacked, materializeUnpacked } from '../ingest/unpack-board';
import { archiveFilename } from '../archive/format';
import { buildArchive, readArchive } from '../archive/zip';
import { downloadBytes } from '../project/download';
import { boardSnapshotKey, exportedBoardIsCurrent, logicalUsage, snapshotAssets, type LogicalUsage } from '../project/storage';
import { releaseWriteLock, retainWriteLock } from '../project/ownership';
import { openBoardChannel, type BoardChannel } from '../project/tabs';
import { createAssetRecord, replaceStoredBoard, RevisionConflictError, type CanvasDatabase } from '../persistence/db';
import { createAudioUrlKeeper, createObjectUrlRegistry, type ObjectUrlRegistry } from '../persistence/object-urls';
import { errorMessage, SaveQueue, type SaveStatus } from '../persistence/save-queue';
import { canonicalViewportUpdate } from '../project/viewport-write';
import { BoardActionsProvider, type BoardActions } from './board-context';
import { ExperimentProvider, type ExperimentState } from './experiments';
import { groupSummary, linkCounts } from '../domain/note-facts';
import { experimentAttributes, readExperiments, writeExperiments, type Experiment, type Experiments } from '../project/experimental';
import { edgeTypes } from './RelationshipEdge';
import { SavedViewsPanel } from './SavedViewsPanel';
import { AlchemyPanel, type AlchemyAction, type AlchemyResult } from './AlchemyPanel';
import { SearchPalette, XrayStatusChip } from './SearchPalette';
import { createXrayPresentation } from './xray-presentation';
import { NodeClockProvider, useMinuteClock } from './node-clock';
import { Coordinates, type CoordinatesHandle } from './Coordinates';
import { GroupNode } from './GroupNode';
import { ImageNoteNode } from './ImageNoteNode';
import { SelectionBar } from './SelectionBar';
import { TextNoteNode } from './TextNoteNode';
import { AtlasBoundary } from '../backgrounds/AtlasBoundary';
import { AtlasTuningPanel } from '../backgrounds/AtlasTuningPanel';
import { ContoursTuningPanel } from '../backgrounds/ContoursTuningPanel';
import { ATLAS_LAB_ENABLED, clampAtlasTuning, defaultsForAtlasVersion, effectiveAtlasTuning, storedAtlasVersion, type AtlasPreview, type AtlasTuning } from '../backgrounds/atlas-tuning';
import { CONTOURS_V1_DEFAULTS, clampContoursTuning, effectiveContoursTuning, type ContoursPreview, type ContoursTuning } from '../backgrounds/contours-tuning';
import { PwaUpdateNotice } from './PwaUpdateNotice';
import { backupReminder, readBackupRecord, recordExport, snoozeBackupReminder } from '../project/backup-reminder';
import { decidePwaUpdate, shouldActivateWorker } from '../project/pwa-update';
import { nextOwnedSession, textCleanupAction, type OwnedSession } from '../editor/cull-edit';
import { pendingRotationBlocksReplacement } from '../domain/image-rotation';
import { PasswordDialog } from './PasswordDialog';
import { ProjectMenu } from './ProjectMenu';
import { ShortcutsOverlay } from './ShortcutsOverlay';

const PdfViewer = lazy(() => import('./PdfViewer').then((module) => ({ default: module.PdfViewer })));
const ScriptPlayground = lazy(() => import('./ScriptPlayground').then((module) => ({ default: module.ScriptPlayground })));
const ScriptNodeEditor = lazy(() => import('./ScriptNodeEditor').then((module) => ({ default: module.ScriptNodeEditor })));
const DitherAtlasLayer = lazy(() => import('../backgrounds/DitherAtlasLayer'));
const TopographicContoursLayer = lazy(() => import('../backgrounds/TopographicContoursLayer'));
import { Toolbar, type CanvasTool } from './Toolbar';
import { DrawingNode } from './DrawingNode';
import { DrawingOverlay } from './DrawingOverlay';
import { countDrawings, excessDrawings, penScreenPx, selectedDrawingCount } from '../domain/drawing';
import type { OrganicBrush } from '../domain/organic-ink';
import { FileNode } from './FileNode';
import { StepNode } from './StepNode';
import { ScriptNode } from './ScriptNode';
import { createScriptNode, createScriptFromCodeNote, sameExecutable, scriptRunProblem, updateScript } from '../domain/script';
import { materializeResult } from '../domain/script-result';
import type { ScriptExecutionManager } from '../script-runtime/execution';
import { SuitcaseNode } from './SuitcaseNode';
import { isPdfAttachment, PDF_MISSING_MESSAGE } from '../domain/pdf-preview';
import { SuitcaseExplorer } from './SuitcaseExplorer';
import { VoiceNoteNode } from './VoiceNoteNode';
import { VoiceRecorderDialog, type SavedVoice } from './VoiceRecorderDialog';
import { playVoice as startVoicePlayback, stopVoice } from './voice-playback';
import { WebsiteDialog } from './WebsiteDialog';
import { WebsiteNode } from './WebsiteNode';
import { createEdgeProjection, createInputProjection, createNodeProjection, type CanvasFlowNode } from './flow-projection';
import { downloadBlob } from '../project/download';
import { AiAccessSection, useAiAccess } from '../automation/AiAccess';
import { createCanvasApi, type CanvasApi, type CanvasHost } from '../automation/canvas-api';
import { measureNoteHeight } from '../automation/measure';
import { renderPicture } from '../automation/picture';

declare global {
  interface Window {
    /** Console and automation access to the open board. Start with `canvas.help()`. */
    canvas?: CanvasApi;
  }
}

type Tool = CanvasTool;

/** Steps wait for a pause in typing. */
const STEP_TYPING_DELAY = 180;
const ZOOM_STEP_TIME = 150;

const nodeTypes = {
  step: StepNode,
  script: ScriptNode,
  text: TextNoteNode,
  image: ImageNoteNode,
  file: FileNode,
  voice: VoiceNoteNode,
  suitcase: SuitcaseNode,
  website: WebsiteNode,
  drawing: DrawingNode,
  group: GroupNode,
};

const DEFAULT_EDGE_OPTIONS = { interactionWidth: 18 };

type SessionProps = {
  database: CanvasDatabase;
  board: Board;
  assets: AssetRecord[];
};

export function BoardView({ session }: { session: SessionProps }) {
  return (
    <ReactFlowProvider>
      <BoardSurface session={session} />
    </ReactFlowProvider>
  );
}

function BoardSurface({ session }: { session: SessionProps }) {
  const flow = useReactFlow();
  const { screenToFlowPosition } = flow;
  const [board, setBoard] = useState(session.board);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [status, setStatus] = useState<SaveStatus>('saved');
  const statusRef = useRef<SaveStatus>('saved');
  statusRef.current = status;
  const [notice, setNotice] = useState<{ text: string; source: 'save' | 'ingest'; ephemeral?: boolean } | null>(null);
  useEffect(() => {
    if (!notice?.ephemeral) return;
    const timer = window.setTimeout(() => {
      setNotice((current) => (current?.ephemeral ? null : current));
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const [fileDrag, setFileDrag] = useState(false);
  const [urlEpoch, setUrlEpoch] = useState(0);
  const [tool, setTool] = useState<Tool>('select');
  const [penColor, setPenColor] = useState<DrawingColor>('ink');
  const [penBrush, setPenBrush] = useState<OrganicBrush>('fountain');
  const inkGestureRef = useRef(false);
  const [draft, setDraft] = useState<Rect | null>(null);
  const [projectOpen, setProjectOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [playgroundOpen, setPlaygroundOpen] = useState(false);
  const playgroundRunningRef = useRef(false);
  const playgroundOpenRef = useRef(false);
  const playgroundFlushRef = useRef<(() => boolean) | null>(null);
  const playgroundReturn = useRef<HTMLElement | null>(null);
  playgroundOpenRef.current = playgroundOpen;
  const [scriptEditorId, setScriptEditorId] = useState<string | null>(null);
  const scriptEditorIdRef = useRef<string | null>(null);
  const scriptEditorDirtyRef = useRef(false);
  const scriptRunningRef = useRef(false);
  const scriptFlushRef = useRef<(() => boolean) | null>(null);
  const scriptManager = useRef<ScriptExecutionManager | null>(null);
  const scriptManagerLoad = useRef<Promise<ScriptExecutionManager> | null>(null);
  const [scriptStamp, setScriptStamp] = useState(0);
  const ensureScriptManager = useCallback(() => {
    if (scriptManager.current) return Promise.resolve(scriptManager.current);
    if (!scriptManagerLoad.current) {
      scriptManagerLoad.current = import('../script-runtime/execution').then(({ createScriptExecutionManager }) => {
        const manager = createScriptExecutionManager();
        scriptManager.current = manager;
        manager.bindBoard(boardRef.current.id);
        manager.setWriter(!blockedRef.current);
        manager.subscribe(() => setScriptStamp((value) => value + 1));
        setScriptStamp((value) => value + 1);
        return manager;
      });
    }
    return scriptManagerLoad.current;
  }, []);
  scriptEditorIdRef.current = scriptEditorId;
  const [usage, setUsage] = useState<LogicalUsage | null>(null);
  const [estimate, setEstimate] = useState<{ usage?: number; quota?: number } | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [reminder, setReminder] = useState(() => backupReminder(session.board, readBackupRecord(browserStorage(), session.board.id), Date.now()));
  const leavingRef = useRef(false);
  const lastZoomStep = useRef(0);
  const [nextZoom] = useState(() => createZoomSteps(ZOOM_STEP_TIME));
  const [readOnly, setReadOnly] = useState(false);
  const [unlockEpoch, setUnlockEpoch] = useState(0);
  const [alchemyId, setAlchemyId] = useState<string | null>(null);
  const [alchemyLink, setAlchemyLink] = useState(false);
  /** The step whose function is being changed. */
  const [changingStep, setChangingStep] = useState<string | null>(null);
  const [stepResults, setStepResults] = useState<StepResults>(NO_RESULTS);
  const stepRunner = useRef<StepRunner | null>(null);
  const [passwordPrompt, setPasswordPrompt] = useState<{ mode: 'protect' | 'unlock'; id: string } | null>(null);
  const [websiteDialog, setWebsiteDialog] = useState<{ mode: 'create' | 'edit'; id: string | null; url: string; title: string } | null>(null);
  const [pdfNodeId, setPdfNodeId] = useState<string | null>(null);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [suitcaseId, setSuitcaseId] = useState<string | null>(null);
  const [suitcaseListing, setSuitcaseListing] = useState<ZipListing | null>(null);
  const [suitcaseError, setSuitcaseError] = useState<string | null>(null);
  const [suitcaseBusy, setSuitcaseBusy] = useState(false);
  const [suitcaseLoading, setSuitcaseLoading] = useState(false);
  const websiteReturn = useRef<HTMLElement | null>(null);
  const [passwordError, setPasswordError] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [xrayEnabled, setXrayEnabled] = useState(false);
  const [xrayConnections, setXrayConnections] = useState(false);
  const [viewsOpen, setViewsOpen] = useState(false);
  const [historyStamp, setHistoryStamp] = useState(0);
  const [chromeHidden, setChromeHidden] = useState(false);
  const [atlasBlocked, setAtlasBlocked] = useState(false);
  const [contoursBlocked, setContoursBlocked] = useState(false);
  const atlasVersion = storedAtlasVersion(board.ditherAtlas?.rendererVersion);
  const [atlasTuning, setAtlasTuning] = useState<AtlasTuning>(() => defaultsForAtlasVersion(storedAtlasVersion(session.board.ditherAtlas?.rendererVersion)));
  const [atlasPreview, setAtlasPreview] = useState<AtlasPreview>('experimental');
  const [atlasLabOpen, setAtlasLabOpen] = useState(false);
  const [contoursTuning, setContoursTuning] = useState<ContoursTuning>(CONTOURS_V1_DEFAULTS);
  const [contoursPreview, setContoursPreview] = useState<ContoursPreview>('experimental');
  const [contoursLabOpen, setContoursLabOpen] = useState(false);
  const blockAtlas = useCallback(() => setAtlasBlocked(true), []);
  const blockContours = useCallback(() => setContoursBlocked(true), []);
  const activeAtlasTuning = effectiveAtlasTuning(atlasPreview, atlasTuning, atlasVersion);
  const activeContoursTuning = effectiveContoursTuning(contoursPreview, contoursTuning);
  const atlasActive = board.backgroundPattern === 'dither-atlas' && Boolean(board.ditherAtlas) && !atlasBlocked;
  const contoursActive = board.backgroundPattern === 'topographic-contours' && Boolean(board.topographicContours) && !contoursBlocked;
  useEffect(() => {
    const version = storedAtlasVersion(board.ditherAtlas?.rendererVersion);
    setAtlasTuning(defaultsForAtlasVersion(version));
    setAtlasPreview('experimental');
    setAtlasLabOpen(false);
    setContoursTuning(CONTOURS_V1_DEFAULTS);
    setContoursPreview('experimental');
    setContoursLabOpen(false);
    const cleared = clearedXrayLens();
    setXrayEnabled(cleared.enabled);
    setXrayConnections(cleared.showConnections);
    setSearchQuery(cleared.query);
    setSearchOpen(false);
    setVoiceOpen(false);
    setSuitcaseId(null);
    suitcaseClient.current.cancel();
    stopVoice();
    scriptManager.current?.bindBoard(board.id);
    setScriptEditorId(null);
  }, [board.id]);

  useEffect(() => {
    scriptManager.current?.setWriter(!readOnly);
  }, [readOnly]);

  useEffect(() => {
    const ids = new Set(board.nodes.filter((node) => node.kind === 'script').map((node) => node.id));
    if (ids.size === 0 && !scriptManager.current) return;
    void ensureScriptManager().then((manager) => {
      manager.retainNodes(ids);
      for (const node of board.nodes) {
        if (node.kind === 'script') manager.noteExecutableChange(node.id, { language: node.language, source: node.source, inputText: node.inputText });
      }
    });
  }, [board.nodes, ensureScriptManager]);

  useEffect(() => () => {
    scriptManager.current?.dispose();
    scriptManager.current = null;
    scriptManagerLoad.current = null;
  }, []);
  const [confirming, setConfirming] = useState<
    | null
    | { kind: 'blank' | 'clear' | 'exported-clear' }
    | { kind: 'export'; thenClear: boolean; summary: string; unsaved: boolean }
    | { kind: 'import'; summary: string; board: Board; assets: AssetRecord[] }
    | { kind: 'delete-contents'; groupId: string; label: string; count: number }
    | { kind: 'mirrors'; scope: 'selection' | 'contents'; ids: string[]; outside: number; title: string }
    | { kind: 'reload' }
  >(null);

  const boardRef = useRef(session.board);
  const selectedRef = useRef<string[]>([]);
  const selectedEdgeRef = useRef<string[]>([]);
  const editingRef = useRef<string | null>(null);
  const pointerRef = useRef<Point | null>(null);
  const dragDepth = useRef(0);
  const initialViewport = useRef(session.board.viewport);
  const toWorldRef = useRef(screenToFlowPosition);
  const flowRef = useRef(flow);
  const gestureRef = useRef<Board | null>(null);
  const dragLedger = useRef(new Set<string>());
  const shiftRef = useRef(false);
  const rebalanceRef = useRef<() => void>(() => {});
  const textBefore = useRef<Board | null>(null);
  const textSerial = useRef(0);
  const textSession = useRef<OwnedSession | null>(null);
  const edgeSerial = useRef(0);
  const edgeSession = useRef<OwnedSession | null>(null);
  const renameBefore = useRef<Board | null>(null);
  const historyRef = useRef<History>(createHistory());
  const libraryRef = useRef(new Map<string, AssetRecord>());
  const toolRef = useRef<Tool>('select');
  const frameRef = useRef<Point | null>(null);
  const coordinatesRef = useRef<CoordinatesHandle>(null);
  const channelRef = useRef<BoardChannel | null>(null);
  const blockedRef = useRef(true);
  const searchOpenRef = useRef(false);
  const viewsOpenRef = useRef(false);
  const edgeEditorRef = useRef(false);
  const ingestRef = useRef(0);
  const rotationAdjustRef = useRef(false);
  const ingestGuard = useRef(createBatchGuard());
  const optimizerRef = useRef<ImageOptimizer | null>(null);
  const mountedRef = useRef(true);
  const [optimizeImages, setOptimizeImages] = useState(() => readOptimizeImages(browserStorage()));
  const optimizeRef = useRef(optimizeImages);
  optimizeRef.current = optimizeImages;
  const [experiments, setExperiments] = useState(() => readExperiments(browserStorage()));
  const confirmingRef = useRef(false);
  searchOpenRef.current = searchOpen;
  viewsOpenRef.current = viewsOpen;
  confirmingRef.current = confirming !== null;
  const writerRef = useRef(false);
  const overlayRef = useRef(false);
  overlayRef.current = projectOpen || shortcutsOpen || playgroundOpen || scriptEditorId !== null || confirming !== null || searchOpen || viewsOpen || passwordPrompt !== null || voiceOpen || suitcaseId !== null || pdfNodeId !== null || alchemyId !== null;
  const foreignRef = useRef(false);
  const exportHold = useRef<{ board: Board; assets: AssetRecord[]; unsaved: boolean; key: string } | null>(null);
  const pasteRepeat = useRef({ key: '', count: 0 });
  const boardEl = useRef<HTMLDivElement>(null);
  const [zoomStyle] = useState(() => createZoomStyle(() => boardEl.current));
  const nodeProjection = useRef(createNodeProjection());
  const edgeProjection = useRef(createEdgeProjection());
  const inputProjection = useRef(createInputProjection());
  const xrayPresentation = useRef(createXrayPresentation<CanvasFlowNode, Edge>());
  const xrayLensRef = useRef(false);
  const websiteDialogRef = useRef(false);
  const voiceDialogRef = useRef(false);
  const suitcaseDialogRef = useRef(false);
  const pdfOpenRef = useRef(false);
  const pdfReturnFocus = useRef<HTMLElement | null>(null);
  const suitcaseClient = useRef(createSuitcaseClient());
  const suitcaseToken = useRef(0);
  const unpackToken = useRef(0);
  const audioUrls = useRef(createAudioUrlKeeper());
  const voiceUrlByNode = useRef(new Map<string, { assetId: string; url: string }>());
  const draftRef = useRef(false);
  websiteDialogRef.current = websiteDialog !== null;
  voiceDialogRef.current = voiceOpen;
  suitcaseDialogRef.current = suitcaseId !== null;
  pdfOpenRef.current = pdfNodeId !== null;
  draftRef.current = draft !== null;
  toWorldRef.current = screenToFlowPosition;
  flowRef.current = flow;
  toolRef.current = tool;

  const libraryReady = useRef(false);
  if (!libraryReady.current) {
    for (const asset of session.assets) libraryRef.current.set(asset.id, asset);
    libraryReady.current = true;
  }

  const registryRef = useRef<ObjectUrlRegistry | null>(null);
  if (!registryRef.current) {
    const registry = createObjectUrlRegistry();
    for (const asset of session.assets) registry.remember(asset);
    registryRef.current = registry;
  }

  const queueRef = useRef<SaveQueue | null>(null);
  if (!queueRef.current) {
    queueRef.current = new SaveQueue(
      session.database,
      () => boardRef.current,
      (next, message) => {
        statusRef.current = next;
        setStatus((current) => (current === next ? current : next));
        if (next === 'error' && message) setNotice({ text: message, source: 'save' });
        if (next === 'saved') setNotice((current) => (current?.source === 'save' ? null : current));
      },
      (saved) => channelRef.current?.announce(saved.id, saved.revision),
    );
    queueRef.current.adopt(session.board);
  }
  const queue = queueRef.current;
  const unlockedRef = useRef(new Map<string, { text: string; key: Uint8Array }>());
  const cryptoApi = useRef<typeof import('../domain/text-crypto') | null>(null);
  const cryptoLoading = useRef<Promise<typeof import('../domain/text-crypto')> | null>(null);
  const passwordPromptRef = useRef(passwordPrompt);
  passwordPromptRef.current = passwordPrompt;

  function forgetUnlocked(ids?: readonly string[]) {
    if (!ids) unlockedRef.current.clear();
    else for (const id of ids) unlockedRef.current.delete(id);
    setUnlockEpoch((value) => value + 1);
  }

  function loadTextCrypto() {
    cryptoLoading.current ??= import('../domain/text-crypto');
    return cryptoLoading.current.then((api) => {
      cryptoApi.current = api;
      return api;
    });
  }

  async function commitSensitive(next: Board, previous: Board, failure: string): Promise<boolean> {
    const previousHistory = historyRef.current;
    replaceBoard(next);
    historyRef.current = createHistory();
    setHistoryStamp((value) => value + 1);
    queue.saveNow();
    await queue.idle();
    if (statusRef.current !== 'saved') {
      replaceBoard(previous);
      historyRef.current = previousHistory;
      setHistoryStamp((value) => value + 1);
      setPasswordError(failure);
      return false;
    }
    return true;
  }
  useEffect(() => {
    const flush = () => queue.flushPending();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      const unsaved = queue.hasUnsavedEdits();
      flush();
      if (unsaved && !leavingRef.current) event.preventDefault();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [queue]);

  // Without this the browser may clear the board when the disk runs low.
  const hasContent = board.nodes.length > 0;
  useEffect(() => {
    const storage = navigator.storage;
    if (!hasContent || !storage?.persist || !storage.persisted) return;
    void storage.persisted()
      .then((already) => already || storage.persist())
      .then(setPersisted)
      .catch(() => {});
  }, [hasContent]);

  const preparePwaUpdate = useCallback(async () => {
    const current = queueRef.current;
    if (!current) return { ok: false as const, message: 'canvas is still opening.' };
    const input = () => {
      const active = document.activeElement;
      const focusedField = active instanceof HTMLTextAreaElement
        || (active instanceof HTMLInputElement && !['button', 'checkbox', 'file', 'range', 'radio'].includes(active.type));
      let expectationMatches = false;
      try {
        const expected = current.expectation();
        expectationMatches = expected.id === boardRef.current.id && expected.revision === boardRef.current.revision;
      } catch {
        expectationMatches = false;
      }
      return decidePwaUpdate({
        editingNote: editingRef.current !== null,
        editingRelationship: edgeEditorRef.current,
        confirming: confirmingRef.current,
        ingesting: ingestRef.current > 0,
        adjustingRotation: rotationAdjustRef.current,
        drawing: inkGestureRef.current,
        pdfViewing: pdfOpenRef.current,
        playgroundOpen: playgroundOpenRef.current,
        playgroundRunning: playgroundRunningRef.current,
        scriptEditorOpen: scriptEditorIdRef.current !== null,
        scriptEditorDirty: scriptEditorDirtyRef.current,
        scriptRunning: scriptRunningRef.current || scriptManager.current?.busy() != null,
        focusedField,
        readOnly: blockedRef.current,
        saveStatus: statusRef.current,
        hasUnpersisted: current.hasUnpersisted(),
        hasRecovery: current.recovery() !== null,
        expectationMatches,
      });
    };
    if (playgroundOpenRef.current && playgroundFlushRef.current && playgroundFlushRef.current() === false) {
      return { ok: false as const, message: 'The Script Playground draft could not be saved. Copy the source before updating.' };
    }
    if (scriptEditorIdRef.current && scriptEditorDirtyRef.current) {
      return { ok: false as const, message: 'Apply or discard the script edit before updating.' };
    }
    let decision = input();
    if (decision.action === 'flush' && !blockedRef.current) {
      current.saveNow();
      await current.idle();
      decision = input();
    }
    if (!shouldActivateWorker(decision)) {
      return { ok: false as const, message: decision.action === 'block' ? decision.reason : 'The board is still saving. Try the update again in a moment.' };
    }
    return { ok: true as const };
  }, []);

  useEffect(() => {
    const registry = registryRef.current;
    if (!registry) return;
    for (const asset of session.assets) {
      libraryRef.current.set(asset.id, asset);
      registry.remember(asset);
    }
    setUrlEpoch((value) => value + 1);
    return () => {
      registry.revokeAll();
      audioUrls.current.revokeAll();
      stopVoice();
    };
  }, [session.assets]);

  function replaceBoard(next: Board) {
    const liveIds = new Set(next.nodes.map((node) => node.id));
    if (forgetRemovedSessions(unlockedRef.current, liveIds)) setUnlockEpoch((value) => value + 1);
    boardRef.current = next;
    setBoard(next);
  }

  function replaceSelection(ids: string[]) {
    if (sameSelection(ids, selectedRef.current)) return;
    selectedRef.current = ids;
    setSelectedIds(ids);
  }

  function replaceEdgeSelection(ids: string[]) {
    if (sameSelection(ids, selectedEdgeRef.current)) return;
    selectedEdgeRef.current = ids;
    setSelectedEdgeIds(ids);
  }

  function onEdgesChange(changes: EdgeChange[]) {
    if (blockedRef.current) return;
    let selection = selectedEdgeRef.current;
    let changed = false;
    for (const change of changes) {
      if (change.type !== 'select') continue;
      const set = new Set(selection);
      if (change.selected) set.add(change.id);
      else set.delete(change.id);
      selection = [...set];
      changed = true;
    }
    if (changed) replaceEdgeSelection(selection);
  }

  function liveAssetIds(value: Board): Set<string> {
    return referencedAssetIds(value);
  }

  function reconcile(previous: Board, next: Board) {
    const before = liveAssetIds(previous);
    const after = liveAssetIds(next);
    const keep = retainedAssetIds(next, historyRef.current);
    for (const id of before) {
      if (!after.has(id)) queue.removeAssets([id]);
    }
    for (const id of after) {
      if (before.has(id)) continue;
      const asset = libraryRef.current.get(id);
      if (!asset) continue;
      registryRef.current?.remember(asset);
      queue.addAssets([asset]);
    }
    for (const id of [...libraryRef.current.keys()]) {
      if (keep.has(id)) continue;
      libraryRef.current.delete(id);
      registryRef.current?.revoke(id);
      audioUrls.current.forget(id);
      for (const [nodeId, held] of voiceUrlByNode.current) {
        if (held.assetId === id) voiceUrlByNode.current.delete(nodeId);
      }
      queue.removeAssets([id]);
    }
  }

  function publish(next: Board, before: Board | null, mode: 'save' | 'schedule' | 'live') {
    if (blockedRef.current) return;
    if (before) historyRef.current = pushHistory(historyRef.current, before);
    if (before) setHistoryStamp((value) => value + 1);
    const previous = boardRef.current;
    replaceBoard(next);
    reconcile(previous, next);
    if (mode === 'save') queue.saveNow();
    else if (mode === 'schedule') queue.schedule(500);
    else queue.markUnsaved();
  }

  function saveVoice(recording: SavedVoice): string | null {
    if (blockedRef.current) return 'This board is read-only.';
    const existing = [...referencedAssetIds(boardRef.current)].reduce((sum, id) => sum + (libraryRef.current.get(id)?.byteSize ?? 0), 0);
    const problem = voiceSaveProblem(existing, recording.blob.size);
    if (problem) return problem;
    const asset = createAssetRecord(recording.blob, recording.mimeType);
    libraryRef.current.set(asset.id, asset);
    const before = boardRef.current;
    const node = createVoiceNode({
      center: viewportCenter(),
      assetId: asset.id,
      title: recording.title,
      durationMs: recording.durationMs,
    });
    publish(addNodes(before, [node]), before, 'save');
    replaceSelection([node.id]);
    setVoiceOpen(false);
    setUrlEpoch((value) => value + 1);
    return null;
  }

  function closeSuitcase() {
    suitcaseToken.current += 1;
    unpackToken.current += 1;
    suitcaseClient.current.cancel();
    setSuitcaseId(null);
    setSuitcaseListing(null);
    setSuitcaseError(null);
    setSuitcaseBusy(false);
    setSuitcaseLoading(false);
  }

  async function openSuitcase(id: string) {
    const node = boardRef.current.nodes.find((entry) => entry.id === id);
    if (!node || node.kind !== 'suitcase') return;
    const asset = libraryRef.current.get(node.assetId);
    if (!asset) return;
    const token = suitcaseToken.current + 1;
    suitcaseToken.current = token;
    setSuitcaseId(id);
    setSuitcaseListing(null);
    setSuitcaseError(null);
    setSuitcaseLoading(true);
    try {
      const result = await suitcaseClient.current.inspect(await asset.blob.arrayBuffer());
      if (token !== suitcaseToken.current) return;
      if ('error' in result) setSuitcaseError(result.error);
      else setSuitcaseListing(result.listing);
    } catch (error) {
      if (token !== suitcaseToken.current) return;
      setSuitcaseError(error instanceof Error ? error.message : 'The ZIP could not be read.');
    } finally {
      if (token === suitcaseToken.current) setSuitcaseLoading(false);
    }
  }

  async function unpackSuitcase(paths: string[], group: boolean) {
    if (blockedRef.current || suitcaseBusy || !suitcaseId || paths.length === 0) return;
    const before = boardRef.current;
    const node = before.nodes.find((entry) => entry.id === suitcaseId);
    if (!node || node.kind !== 'suitcase') return;
    const asset = libraryRef.current.get(node.assetId);
    if (!asset) return;
    const token = unpackToken.current + 1;
    unpackToken.current = token;
    const boardId = before.id;
    const assetId = node.assetId;
    setSuitcaseBusy(true);
    setSuitcaseError(null);
    try {
      const extracted = await suitcaseClient.current.extract(await asset.blob.arrayBuffer(), paths);
      if (token !== unpackToken.current || boardRef.current.id !== boardId || boardRef.current !== before || blockedRef.current) return;
      const current = boardRef.current.nodes.find((entry) => entry.id === suitcaseId && entry.kind === 'suitcase' && entry.assetId === assetId);
      if (!current) return;
      if ('error' in extracted) {
        setSuitcaseError(extracted.error);
        return;
      }
      const pieces = materializeUnpacked(extracted.entries);
      if ('error' in pieces) {
        setSuitcaseError(pieces.error);
        return;
      }
      const committed = commitUnpacked({
        board: before,
        suitcaseId,
        pieces: pieces.pieces,
        group,
        now: new Date().toISOString(),
        assets: [...libraryRef.current.values()],
      });
      if ('error' in committed) {
        setSuitcaseError(committed.error);
        return;
      }
      if (token !== unpackToken.current || boardRef.current !== before) return;
      const registry = registryRef.current;
      for (const created of committed.assets) {
        libraryRef.current.set(created.id, created);
        registry?.remember(created);
      }
      publish(committed.board, before, 'save');
      replaceSelection(committed.nodeIds);
      setUrlEpoch((value) => value + 1);
    } catch (error) {
      if (token === unpackToken.current) setSuitcaseError(error instanceof Error ? error.message : 'The ZIP could not be unpacked.');
    } finally {
      if (token === unpackToken.current) setSuitcaseBusy(false);
    }
  }

  function viewportCenter(): Point {
    const pane = document.querySelector('.react-flow__pane');
    if (!(pane instanceof HTMLElement)) {
      return toWorldRef.current({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
    }
    const rect = pane.getBoundingClientRect();
    return toWorldRef.current({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  }

  function showWarnings(warnings: string[], ephemeral = false) {
    if (warnings.length === 0) return;
    setNotice({ text: warnings.join(' '), source: 'ingest', ephemeral });
  }

  function ensureOptimizer(): ImageOptimizer {
    optimizerRef.current ??= createImageOptimizer();
    return optimizerRef.current;
  }

  async function runIngest(origin: Point, load: () => Promise<IngestBundle>) {
    const token = ingestGuard.current.capture();
    ingestRef.current += 1;
    try {
      const bundle = await load();
      if (!mountedRef.current || !ingestGuard.current.current(token) || !mayPlaceImages(blockedRef.current)) {
        setNotice((current) => (current?.text === 'Optimizing images…' ? null : current));
        return;
      }
      const lines = [...bundle.warnings];
      if (bundle.summary) lines.push(bundle.summary);
      if (lines.length > 0) showWarningsRef.current(lines, bundle.warnings.length === 0 && bundle.summary !== null);
      else setNotice((current) => (current?.text === 'Optimizing images…' ? null : current));
      placeItemsRef.current(bundle.items, origin);
    } catch (error: unknown) {
      if (mountedRef.current && ingestGuard.current.current(token)) {
        setNotice({ text: errorMessage(error), source: 'ingest' });
      }
    } finally {
      ingestRef.current = Math.max(0, ingestRef.current - 1);
    }
  }

  const runIngestRef = useRef(runIngest);
  runIngestRef.current = runIngest;

  function ingestOptions() {
    const optimize = optimizeRef.current;
    return {
      optimize,
      ...(optimize ? { optimizer: ensureOptimizer() } : {}),
      onOptimizing: () => {
        if (mountedRef.current) setNotice({ text: 'Optimizing images…', source: 'ingest' });
      },
    };
  }

  const ingestOptionsRef = useRef(ingestOptions);
  ingestOptionsRef.current = ingestOptions;

  async function placeItems(items: PreparedItem[], origin: Point) {
    if (!mayPlaceImages(blockedRef.current) || items.length === 0) return;
    const registry = registryRef.current;
    if (!registry) return;
    const referenced = referencedAssetIds(boardRef.current);
    const incoming = items.flatMap((item, index) => {
      if (item.type === 'image') return [{ key: String(index), name: 'image', bytes: item.blob.size }];
      if (item.type === 'file' || item.type === 'suitcase') return [{ key: String(index), name: item.filename, bytes: item.blob.size }];
      if (item.type === 'text') return [{ key: String(index), name: item.sourceFilename ?? 'note', bytes: new TextEncoder().encode(item.text).length }];
      if (item.type === 'website') return [];
      return [];
    });
    const decision = partitionIncoming({
      board: boardRef.current,
      existingBytes: [...referenced].reduce((sum, id) => sum + (libraryRef.current.get(id)?.byteSize ?? 0), 0),
      existingCount: referenced.size,
      incoming,
    });
    if (decision.warnings.length > 0) showWarnings(decision.warnings);
    const allowed = new Set(decision.accepted);
    const acceptedItems = items.filter((item, index) => item.type === 'external-image' || item.type === 'website' || allowed.has(String(index)));
    if (acceptedItems.length === 0) return;
    const positions = staggeredPositions(origin, acceptedItems.length);
    const nodes: BoardNode[] = [];
    acceptedItems.forEach((item, index) => {
      const center = positions[index] ?? origin;
      if (item.type === 'website') {
        nodes.push(createWebsiteNode({ center, url: item.url, title: item.title }));
        return;
      }
      if (item.type === 'text') {
        nodes.push(createTextNode(center, item.text, new Date().toISOString(), {
          ...(item.presentation ? { presentation: item.presentation } : {}),
          ...(item.codeLanguage ? { codeLanguage: item.codeLanguage } : {}),
          ...(item.language ? { language: item.language } : {}),
          ...(item.sourceFilename ? { sourceFilename: item.sourceFilename } : {}),
        }));
        return;
      }
      if (item.type === 'suitcase') {
        const asset = createAssetRecord(item.blob, 'application/zip');
        libraryRef.current.set(asset.id, asset);
        nodes.push(createSuitcaseNode({ center, assetId: asset.id, filename: item.filename, fileCount: item.fileCount }));
        return;
      }
      if (item.type === 'file') {
        const asset = createAssetRecord(item.blob, item.mimeType);
        libraryRef.current.set(asset.id, asset);
        registry.remember(asset);
        nodes.push(createFileNode({ center, assetId: asset.id, filename: item.filename }));
        return;
      }
      if (item.type === 'external-image') {
        nodes.push(
          createExternalImageNode({
            center,
            url: item.url,
            intrinsicWidth: item.intrinsicWidth,
            intrinsicHeight: item.intrinsicHeight,
            sizedFromImage: item.sizedFromImage,
          }),
        );
        return;
      }
      const asset = createAssetRecord(item.blob, item.mimeType);
      libraryRef.current.set(asset.id, asset);
      registry.remember(asset);
      nodes.push(
        createEmbeddedImageNode({
          center,
          assetId: asset.id,
          intrinsicWidth: item.intrinsicWidth,
          intrinsicHeight: item.intrinsicHeight,
        }),
      );
    });
    const before = boardRef.current;
    const only = nodes.length === 1 ? nodes[0] : undefined;
    publish(addNodes(before, nodes), before, 'save');
    replaceSelection(nodes.map((node) => node.id));
    if (only?.kind === 'text') beginTextSession(only.id);
    setUrlEpoch((value) => value + 1);
  }

  const placeItemsRef = useRef(placeItems);
  placeItemsRef.current = placeItems;
  const showWarningsRef = useRef(showWarnings);
  showWarningsRef.current = showWarnings;
  const viewportCenterRef = useRef(viewportCenter);
  viewportCenterRef.current = viewportCenter;

  useEffect(() => {
    // Development mounts twice, so the first cleanup must not leave this false.
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      optimizerRef.current?.dispose();
      optimizerRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = board.appearance;
  }, [board.appearance]);

  useLayoutEffect(() => {
    zoomStyle.settle(boardRef.current.viewport.zoom || 1);
    return () => zoomStyle.dispose();
  }, [zoomStyle]);

  useEffect(() => {
    const onCopy = (event: ClipboardEvent) => {
      if (editingRef.current || blockedRef.current) return;
      const target = event.target;
      if (target instanceof HTMLElement) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable) return;
      }
      const payload = selectionClosure(boardRef.current, selectedRef.current);
      if (!payload) return;
      const encoded = encodeGraphClipboard(payload);
      if (encoded.length > GRAPH_CLIPBOARD_LIMIT) {
        setNotice({ text: 'That selection is too large to copy.', source: 'ingest' });
        return;
      }
      event.clipboardData?.setData('text/plain', encoded);
      event.clipboardData?.setData(GRAPH_MIME, encoded);
      event.preventDefault();
    };
    const onPaste = (event: ClipboardEvent) => {
      if (editingRef.current || blockedRef.current) return;
      const target = event.target;
      if (target instanceof HTMLElement) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable) return;
      }
      const data = event.clipboardData;
      if (!data) return;
      const encoded = data.getData(GRAPH_MIME) || data.getData('text/plain');
      if (looksLikeGraphClipboard(encoded)) {
        const graph = decodeGraphClipboard(encoded);
        if (!graph) {
          event.preventDefault();
          setNotice({ text: 'The copied canvas selection is invalid or too large to paste.', source: 'ingest' });
          return;
        }
        event.preventDefault();
        const repeat = pasteRepeat.current.key === encoded ? pasteRepeat.current.count + 1 : 0;
        pasteRepeat.current = { key: encoded, count: repeat };
        const origin = pointerRef.current ?? viewportCenterRef.current();
        const result = pasteGraph(boardRef.current, graph, origin, new Set(libraryRef.current.keys()), repeat);
        if ('error' in result) {
          setNotice({ text: result.error, source: 'ingest' });
          return;
        }
        const previous = new Set(boardRef.current.nodes.map((node) => node.id));
        publish(result, boardRef.current, 'save');
        replaceSelection(result.nodes.filter((node) => !previous.has(node.id) && (node.kind === 'group' || !node.parentId)).map((node) => node.id));
        return;
      }
      const snapshot = captureClipboardData(data);
      event.preventDefault();
      const origin = pointerRef.current ?? viewportCenterRef.current();
      void runIngestRef.current(origin, () => ingestClipboard(snapshot, 'clipboard', ingestOptionsRef.current()));
    };
    window.addEventListener('copy', onCopy);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('copy', onCopy);
      window.removeEventListener('paste', onPaste);
    };
  }, []);

  function groupSelected() {
    const before = boardRef.current;
    const result = groupSelection(before, selectedRef.current);
    if ('error' in result) {
      setNotice({ text: result.error, source: 'ingest' });
      return;
    }
    publish(result.board, before, 'save');
    const created = result.board.nodes.find((node) => !before.nodes.some((entry) => entry.id === node.id));
    if (created) replaceSelection([created.id]);
  }

  function ungroupSelected() {
    const groups = boardRef.current.nodes.filter((node) => node.kind === 'group' && selectedRef.current.includes(node.id));
    if (groups.length === 0) return;
    const before = boardRef.current;
    const next = ungroup(before, groups.map((node) => node.id));
    publish(next, before, 'save');
    replaceSelection(groups.flatMap((group) => next.nodes.filter((node) => isContentNode(node) && !node.parentId && before.nodes.some((entry) => entry.id === node.id && entry.kind !== 'group' && entry.parentId === group.id)).map((node) => node.id)));
  }

  function duplicateSelected() {
    const before = boardRef.current;
    const limit = excessDrawings(countDrawings(before.nodes), selectedDrawingCount(before.nodes, selectedRef.current));
    if (limit) {
      setNotice({ text: limit, source: 'ingest', ephemeral: true });
      return;
    }
    const next = duplicateSelection(before, selectedRef.current);
    if (next === before) {
      if (before.nodes.some((node) => node.kind === 'mirror' && selectedRef.current.includes(node.id))) {
        setNotice({ text: MIRROR_LIMIT_MESSAGE, source: 'ingest', ephemeral: true });
      }
      return;
    }
    publish(next, before, 'save');
    const previous = new Set(before.nodes.map((node) => node.id));
    replaceSelection(next.nodes.filter((node) => !previous.has(node.id) && (node.kind === 'group' || !node.parentId)).map((node) => node.id));
  }

  function restoreHistory(direction: 'undo' | 'redo', reveal = false) {
    if (blockedRef.current) return;
    const current = boardRef.current;
    const result = direction === 'undo' ? undoHistory(historyRef.current, current) : redoHistory(historyRef.current, current);
    if (!result) return;
    historyRef.current = result.history;
    setHistoryStamp((value) => value + 1);
    forgetUnlocked();
    dropTextSession();
    replaceBoard(result.board);
    reconcile(current, result.board);
    queue.saveNow();
    setUrlEpoch((value) => value + 1);
    if (!reveal) return;
    const { width, height } = paneSize();
    const viewport = revealChange(current, result.board, flowRef.current.getViewport(), width, height);
    if (viewport) void flowRef.current.setViewport(viewport, { duration: cameraDuration(250) });
  }

  function stepZoom(direction: 'in' | 'out') {
    const zoom = nextZoom(direction, flowRef.current.getViewport().zoom, performance.now());
    void flowRef.current.zoomTo(zoom, { duration: cameraDuration(ZOOM_STEP_TIME) }).then(() => {
      const next = canonicalViewportUpdate(blockedRef.current, boardRef.current, flowRef.current.getViewport());
      if (!next) return;
      replaceBoard(next);
      queue.schedule(300);
    });
  }

  function copyContents() {
    const say = (text: string) => setNotice({ text, source: 'ingest', ephemeral: true });
    const plan = planCopy(boardRef.current, selectedRef.current, (id) => unlockedRef.current.get(id)?.text, currentResults());
    if (plan.kind === 'none') {
      say(plan.reason);
      return;
    }
    let written: Promise<void>;
    if (plan.kind === 'text') {
      written = navigator.clipboard.writeText(plan.text);
    } else {
      const asset = plan.node.source.type === 'embedded' ? libraryRef.current.get(plan.node.source.assetId) : undefined;
      if (!asset) {
        say('The file for this image is missing.');
        return;
      }
      written = writeImage(asset.blob);
    }
    written.then(() => say(plan.done), () => say('The browser could not copy that.'));
  }

  function stepDelay() {
    return editingRef.current ? STEP_TYPING_DELAY : 0;
  }

  /** Results for the board as it is now. Outdated ones are already marked, even before React has drawn the change. */
  function currentResults(): StepResults {
    stepRunner.current?.update(boardRef.current.nodes, stepDelay());
    return stepRunner.current?.results() ?? NO_RESULTS;
  }

  /** The same ingredient for drawing. It keeps the last text while a step updates, so an open panel stays open. */
  function shownIngredient(id: string) {
    return findIngredient(boardRef.current, [id], (noteId) => unlockedRef.current.get(noteId)?.text, { get: (stepId) => shownResult(stepResults.get(stepId)) ?? stepResults.get(stepId) });
  }

  function ingredientOf(selected: readonly string[]) {
    return findIngredient(boardRef.current, selected, (id) => unlockedRef.current.get(id)?.text, currentResults());
  }

  function openAlchemy() {
    const [only] = selectedRef.current;
    const found = selectedRef.current.length === 1 && only ? shownIngredient(only) : ingredientOf(selectedRef.current);
    if ('reason' in found) setNotice({ text: found.reason, source: 'ingest', ephemeral: true });
    else setAlchemyId(found.id);
  }

  function changeStep(id: string): boolean {
    if (blockedRef.current || editingRef.current) return false;
    replaceSelection([id]);
    setChangingStep(id);
    return true;
  }

  /** What a step reads. Without a usable input the function can still be chosen, only without a preview. */
  function stepSource(id: string): Ingredient | null {
    const step = boardRef.current.nodes.find((node) => node.id === id);
    if (step?.kind !== 'step') return null;
    const found = shownIngredient(step.inputId ?? '');
    if (!('reason' in found) && !found.isProtected) return found;
    return { id, note: null, text: '', look: { presentation: 'text' }, isProtected: false, isMirror: false, mirrors: 0 };
  }

  function editStep(change: (board: Board) => Board) {
    if (blockedRef.current) return;
    const before = boardRef.current;
    const next = change(before);
    if (next !== before) publish(commitInteraction(next), before, 'save');
  }

  function applyAlchemy(action: AlchemyAction, { fn, option, input, outcome }: AlchemyResult) {
    if (action === 'change') {
      if (changingStep) editStep((board) => setStepFunction(board, changingStep, fn.id, fn.option ? option.trim() : ''));
      setChangingStep(null);
      return;
    }
    if (action === 'live') {
      const from = alchemyId ? shownIngredient(alchemyId) : null;
      setAlchemyId(null);
      if (blockedRef.current || !from || 'reason' in from || inputProblem(boardRef.current, null, from.id)) return;
      const before = boardRef.current;
      const preview = outcome.ok ? { ...outcome, look: resultLook(from.look, fn.format, outcome.text) } : null;
      const added = addStep(before, from.id, fn, option.trim(), preview, measureNoteHeight);
      publish(added.board, before, 'save');
      replaceSelection([added.id]);
      replaceEdgeSelection([]);
      bringIntoView(added.id);
      return;
    }
    if (!outcome.ok) return;
    const { text } = outcome;
    const say = (message: string) => setNotice({ text: message, source: 'ingest', ephemeral: true });
    const from = alchemyId ? ingredientOf([alchemyId]) : null;
    setAlchemyId(null);
    if (action === 'copy') {
      navigator.clipboard.writeText(text).then(() => say('Result copied.'), () => say('The browser could not copy that.'));
      return;
    }
    if (blockedRef.current || !from) return;
    if ('reason' in from || from.text !== input) {
      say('The note changed in the meantime. Nothing was replaced or added.');
      return;
    }
    const before = boardRef.current;
    if (action === 'new') {
      if (from.isProtected) return;
      const added = addResultNote(before, from, text, fn.format, alchemyLink, measureNoteHeight);
      publish(added.board, before, 'save');
      replaceSelection([added.id]);
      replaceEdgeSelection([]);
      bringIntoView(added.id);
      return;
    }
    if (text === input || !from.note) return;
    if (!isProtectedTextNode(from.note)) {
      publish(replaceNoteText(before, from.note.id, text, fn.format), before, 'save');
      return;
    }
    const session = unlockedRef.current.get(from.note.id);
    const api = cryptoApi.current;
    if (!session || !api) return;
    let next = before;
    try {
      next = replaceProtectedPayload(before, from.note.id, api.reseal(from.note.protection, session.key, text));
    } catch {
      // Reported below, together with a result that is too long to protect.
    }
    if (next === before) {
      setNotice({ text: 'The note could not be saved. The previous protected copy is unchanged.', source: 'save' });
      return;
    }
    session.text = text;
    publish(dressNote(next, from.note.id, fn.format, text), before, 'save');
  }

  function connectInput(sourceId: string, stepId: string): boolean {
    const before = boardRef.current;
    const problem = inputProblem(before, stepId, sourceId);
    if (problem) setNotice({ text: problem, source: 'ingest', ephemeral: true });
    else editStep((board) => connectStep(board, stepId, sourceId));
    return !problem;
  }

  function linkSelection(): boolean {
    if (blockedRef.current || editingRef.current) return false;
    const ids = selectedRef.current;
    if (ids.length !== 2) return false;
    const sourceId = ids[0];
    const targetId = ids[1];
    if (!sourceId || !targetId) return false;
    const current = boardRef.current;
    // A note cannot take input, so the order only matters between two steps.
    if (takesInput(current, sourceId, targetId)) return connectInput(sourceId, targetId);
    if (takesInput(current, targetId, sourceId)) return connectInput(targetId, sourceId);
    const handles = facingHandles(current.nodes, sourceId, targetId);
    if (!handles) return false;
    const next = connectNodes(current, sourceId, targetId, handles.source, handles.target);
    if (!next) return false;
    publish(next, current, 'save');
    return true;
  }

  function editSelection(): boolean {
    if (editingRef.current) return false;
    if (selectedRef.current.length !== 1) return false;
    const id = selectedRef.current[0];
    if (!id) return false;
    const node = boardRef.current.nodes.find((entry) => entry.id === id);
    if (node?.kind === 'step') return changeStep(id);
    if (node?.kind === 'script') {
      setScriptEditorId(id);
      return true;
    }
    if (!node || node.kind !== 'text') return false;
    if (isProtectedTextNode(node) && !unlockedRef.current.has(node.id)) {
      setPasswordError('');
      setPasswordPrompt({ mode: 'unlock', id: node.id });
      return true;
    }
    if (blockedRef.current) return false;
    beginTextSession(id);
    return true;
  }

  async function submitPassword(password: string, confirm: string) {
    const prompt = passwordPromptRef.current;
    if (!prompt || passwordBusy) return;
    if (!passwordIsUsable(password)) {
      setPasswordError('Enter a password.');
      return;
    }
    const node = boardRef.current.nodes.find((entry) => entry.id === prompt.id);
    if (!node || node.kind !== 'text') {
      setPasswordPrompt(null);
      return;
    }
    setPasswordBusy(true);
    setPasswordError('');
    try {
      const api = await loadTextCrypto();
      if (prompt.mode === 'protect') {
        if (blockedRef.current) return;
        if (password !== confirm) {
          setPasswordError('Those passwords do not match.');
          return;
        }
        if (node.protection) return;
        const previous = boardRef.current;
        const payload = await api.protectPlaintext(node.text, password);
        if (boardRef.current.revision !== previous.revision) {
          setPasswordError('The note changed. Try again.');
          return;
        }
        const next = protectTextNode(previous, node.id, payload);
        if (next === previous) {
          setPasswordError(MIRROR_PROTECT_MESSAGE);
          return;
        }
        const saved = await commitSensitive(next, previous, 'Unable to protect because saving failed.');
        if (!saved) return;
        unlockedRef.current.delete(node.id);
        setUnlockEpoch((value) => value + 1);
        setPasswordPrompt(null);
        return;
      }
      if (!isProtectedTextNode(node)) return;
      const opened = await api.openProtected(node.protection, password);
      if (!opened) {
        setPasswordError('Incorrect password or unreadable note.');
        return;
      }
      unlockedRef.current.set(node.id, opened);
      setUnlockEpoch((value) => value + 1);
      setPasswordPrompt(null);
    } catch {
      setPasswordError(prompt.mode === 'protect' ? 'Unable to protect because saving failed.' : 'Unable to unlock because note data is damaged.');
    } finally {
      setPasswordBusy(false);
    }
  }

  const commands = useRef({
    undo: () => restoreHistory('undo', true),
    redo: () => restoreHistory('redo', true),
    zoom: stepZoom,
    group: groupSelected,
    ungroup: ungroupSelected,
    duplicate: duplicateSelected,
    link: linkSelection,
    edit: editSelection,
    copyContents,
    alchemy: openAlchemy,
  });
  commands.current = {
    undo: () => restoreHistory('undo', true),
    redo: () => restoreHistory('redo', true),
    zoom: stepZoom,
    group: groupSelected,
    ungroup: ungroupSelected,
    duplicate: duplicateSelected,
    link: linkSelection,
    edit: editSelection,
    copyContents,
    alchemy: openAlchemy,
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      const element = target instanceof HTMLElement ? target : null;
      const editingField = Boolean(element && (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA' || element.isContentEditable));
      if (event.key === 'Escape') {
        const decision = decideEscape({
          passwordPrompt: passwordPromptRef.current !== null,
          searchOpen: searchOpenRef.current,
          viewsOpen: viewsOpenRef.current,
          editingField,
          editing: editingRef.current !== null,
          inDialog: confirmingRef.current || websiteDialogRef.current || voiceDialogRef.current || suitcaseDialogRef.current || edgeEditorRef.current || Boolean(element?.closest('[role="dialog"], [role="alertdialog"], [role="menu"]')),
          inkGesture: inkGestureRef.current,
          framing: frameRef.current !== null || draftRef.current,
          tool: toolRef.current,
          xrayLens: xrayLensRef.current,
        });
        if (decision === 'password') {
          event.preventDefault();
          setPasswordPrompt(null);
          setPasswordError('');
          return;
        }
        if (decision === 'close-search') {
          setSearchOpen(false);
          return;
        }
        if (decision === 'close-views') {
          setViewsOpen(false);
          return;
        }
        if (decision === 'ignore') return;
        frameRef.current = null;
        setDraft(null);
        if (decision === 'exit-xray') {
          setXrayEnabled(false);
          return;
        }
        setTool('select');
        return;
      }
      if (searchShortcut({
        key: event.key,
        meta: event.metaKey,
        ctrl: event.ctrlKey,
        alt: event.altKey,
        shift: event.shiftKey,
        composing: event.isComposing,
        repeat: event.repeat,
        editingField,
        confirming: confirmingRef.current,
        editing: editingRef.current !== null,
      })) {
        event.preventDefault();
        setViewsOpen(false);
        setSearchOpen((open) => !open);
        return;
      }
      if (editingField) return;
      const plainBlocked = plainShortcutBlocked({
        defaultPrevented: event.defaultPrevented,
        composing: event.isComposing,
        repeat: event.repeat,
        meta: event.metaKey,
        ctrl: event.ctrlKey,
        alt: event.altKey,
        shift: event.shiftKey,
        tag: element?.tagName ?? null,
        editable: element?.isContentEditable ?? false,
        inOverlay: overlayRef.current || edgeEditorRef.current || Boolean(element?.closest('[role="dialog"], [role="alertdialog"], [role="menu"]')),
        editing: editingRef.current !== null,
        blocked: blockedRef.current,
      });
      if (!plainBlocked && penToolKey(event.key)) {
        event.preventDefault();
        frameRef.current = null;
        setDraft(null);
        setTool('pen');
        return;
      }
      if (!plainBlocked && eraserToolKey(event.key)) {
        event.preventDefault();
        frameRef.current = null;
        setDraft(null);
        setTool('eraser');
        return;
      }
      if (!plainBlocked && (event.key === 'l' || event.key === 'L')) {
        if (commands.current.link()) event.preventDefault();
        return;
      }
      if (copyContentsKey(event.key, event.shiftKey, selectedRef.current.length) && !plainShortcutBlocked({
        defaultPrevented: event.defaultPrevented,
        composing: event.isComposing,
        repeat: event.repeat,
        meta: event.metaKey,
        ctrl: event.ctrlKey,
        alt: event.altKey,
        shift: false,
        tag: element?.tagName ?? null,
        editable: element?.isContentEditable ?? false,
        inOverlay: overlayRef.current || edgeEditorRef.current || Boolean(element?.closest('[role="dialog"], [role="alertdialog"], [role="menu"]')),
        editing: editingRef.current !== null,
        blocked: false,
      })) {
        event.preventDefault();
        commands.current.copyContents();
        return;
      }
      if (!plainBlocked && alchemyKey(event.key, selectedRef.current.length)) {
        event.preventDefault();
        commands.current.alchemy();
        return;
      }
      if (!plainBlocked && event.key === 'Enter') {
        if (commands.current.edit()) event.preventDefault();
        return;
      }
      if (!plainBlocked && collapseSelectionKey(event.key, selectedRef.current.length)) {
        const id = selectedRef.current[0];
        if (id) {
          event.preventDefault();
          collapseSelected(id);
        }
        return;
      }
      if (zoomSelectionKey(event.key, selectedRef.current.length) && !plainShortcutBlocked({
        defaultPrevented: event.defaultPrevented,
        composing: event.isComposing,
        repeat: event.repeat,
        meta: event.metaKey,
        ctrl: event.ctrlKey,
        alt: event.altKey,
        shift: event.shiftKey,
        tag: element?.tagName ?? null,
        editable: element?.isContentEditable ?? false,
        inOverlay: overlayRef.current || edgeEditorRef.current || Boolean(element?.closest('[role="dialog"], [role="alertdialog"], [role="menu"]')),
        editing: editingRef.current !== null,
        blocked: false,
      })) {
        const id = selectedRef.current[0];
        if (id) {
          event.preventDefault();
          frameNode(id);
        }
        return;
      }
      const zoomStep = zoomStepKey(event.key);
      if (zoomStep && !plainShortcutBlocked({
        defaultPrevented: event.defaultPrevented,
        composing: event.isComposing,
        repeat: false,
        meta: event.metaKey,
        ctrl: event.ctrlKey,
        alt: event.altKey,
        shift: event.shiftKey,
        tag: element?.tagName ?? null,
        editable: element?.isContentEditable ?? false,
        inOverlay: overlayRef.current || edgeEditorRef.current || Boolean(element?.closest('[role="dialog"], [role="alertdialog"], [role="menu"]')),
        editing: editingRef.current !== null,
        blocked: false,
      })) {
        event.preventDefault();
        // A held key repeats faster than is comfortable to zoom, so steps are spaced out.
        if (event.repeat && event.timeStamp - lastZoomStep.current < 110) return;
        lastZoomStep.current = event.timeStamp;
        commands.current.zoom(zoomStep);
        return;
      }
      if (zoomOutKey(event.key, selectedRef.current.length) && !plainShortcutBlocked({
        defaultPrevented: event.defaultPrevented,
        composing: event.isComposing,
        repeat: event.repeat,
        meta: event.metaKey,
        ctrl: event.ctrlKey,
        alt: event.altKey,
        shift: event.shiftKey,
        tag: element?.tagName ?? null,
        editable: element?.isContentEditable ?? false,
        inOverlay: overlayRef.current || edgeEditorRef.current || Boolean(element?.closest('[role="dialog"], [role="alertdialog"], [role="menu"]')),
        editing: editingRef.current !== null,
        blocked: false,
      })) {
        event.preventDefault();
        zoomOutFromHere();
        return;
      }
      if (blockedRef.current) return;
      if (!event.metaKey && !event.ctrlKey) return;
      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        commands.current.undo();
      } else if ((key === 'z' && event.shiftKey) || key === 'y') {
        event.preventDefault();
        commands.current.redo();
      } else if (key === 'g' && event.shiftKey) {
        event.preventDefault();
        commands.current.ungroup();
      } else if (key === 'g') {
        event.preventDefault();
        commands.current.group();
      } else if (key === 'd') {
        event.preventDefault();
        commands.current.duplicate();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const apply = (signal: Parameters<typeof nextShiftHeld>[1]) => {
      const next = nextShiftHeld(shiftRef.current, signal);
      const changed = next !== shiftRef.current;
      shiftRef.current = next;
      if (signal === 'blur' || signal === 'cancel') dragLedger.current.clear();
      if (signal === 'hide' || signal === 'blur' || signal === 'cancel') return;
      if (changed) rebalanceRef.current();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Shift') apply('shift-down');
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Shift') apply('shift-up');
    };
    const onBlur = () => apply('blur');
    const onVisibility = () => {
      if (document.hidden) apply('hide');
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  function beginTextSession(id: string) {
    const opened = nextOwnedSession(textSerial.current, id);
    textSerial.current = opened.token;
    textSession.current = opened.session;
    textBefore.current = structuredClone(boardRef.current);
    editingRef.current = id;
    setEditingId(id);
  }

  function dropTextSession() {
    textSerial.current += 1;
    textSession.current = null;
    textBefore.current = null;
    editingRef.current = null;
    setEditingId(null);
  }

  const actions = useMemo<BoardActions>(
    () => ({
      beginEditing(id) {
        const node = boardRef.current.nodes.find((entry) => entry.id === id);
        if (node?.kind === 'mirror' && !resolveMirrorSource(boardRef.current, id)) return;
        if (node && isProtectedTextNode(node) && !unlockedRef.current.has(id)) {
          setPasswordError('');
          setPasswordPrompt({ mode: 'unlock', id });
          return;
        }
        if (blockedRef.current) return;
        beginTextSession(id);
        selectedRef.current = [id];
        setSelectedIds([id]);
      },
      editingToken(id) {
        const session = textSession.current;
        return session?.id === id ? session.token : null;
      },
      endEditing(token) {
        if (textCleanupAction(textSession.current, token) === 'ignore') return;
        const before = textBefore.current;
        textBefore.current = null;
        textSession.current = null;
        editingRef.current = null;
        setEditingId(null);
        if (before && JSON.stringify(before.nodes) !== JSON.stringify(boardRef.current.nodes)) {
          historyRef.current = pushHistory(historyRef.current, before);
        }
        queue.saveNow();
      },
      updateText(id, text) {
        if (blockedRef.current) return;
        const current = boardRef.current;
        const node = current.nodes.find((entry) => entry.id === id);
        const session = unlockedRef.current.get(id);
        if (node && isProtectedTextNode(node)) {
          const api = cryptoApi.current;
          if (!session || !api) return;
          if (session.text === text) return;
          let protection;
          try {
            protection = api.reseal(node.protection, session.key, text);
          } catch {
            setNotice({ text: 'The note could not be saved. The previous protected copy is unchanged.', source: 'save' });
            return;
          }
          const next = replaceProtectedPayload(current, id, protection);
          if (next === current) return;
          session.text = text;
          boardRef.current = next;
          setBoard(next);
          queue.schedule(500);
          return;
        }
        const next = updateText(current, textEditTarget(current, id)?.id ?? id, text);
        if (next === current) return;
        boardRef.current = next;
        setBoard(next);
        queue.schedule(500);
      },
      setMode(id, mode) {
        if (blockedRef.current) return;
        const before = boardRef.current;
        const next = setImageMode(before, id, mode);
        if (next === before) return;
        publish(next, before, 'save');
      },
      noteIntrinsicSize(id, width, height) {
        if (blockedRef.current) return;
        const next = noteImageIntrinsic(boardRef.current, id, width, height);
        if (next === boardRef.current) return;
        boardRef.current = next;
        setBoard(next);
        queue.saveNow();
      },
      setPresentation(id, presentation) {
        if (blockedRef.current) return;
        const before = boardRef.current;
        const target = textEditTarget(before, id)?.id;
        if (!target) return;
        const next = setPresentation(before, target, presentation);
        if (next === before) return;
        publish(next, before, 'save');
      },
      setNoteTone(id, kind, tone) {
        if (blockedRef.current) return;
        const before = boardRef.current;
        const next = setNoteTone(before, id, kind === 'text' ? 'text' : 'background', tone as 'default');
        if (next === before) return;
        publish(next, before, 'save');
      },
      setCodeLanguage(id, language) {
        if (blockedRef.current) return;
        const before = boardRef.current;
        const target = textEditTarget(before, id)?.id;
        if (!target) return;
        const next = setCodeLanguage(before, target, language as 'auto');
        if (next === before) return;
        publish(next, before, 'save');
      },
      toggleTask(id, index) {
        if (blockedRef.current) return;
        const before = boardRef.current;
        const source = textEditTarget(before, id);
        if (!source) return;
        if (isProtectedTextNode(source)) {
          const session = unlockedRef.current.get(source.id);
          const api = cryptoApi.current;
          if (!session || !api) return;
          const text = toggleTaskAt(session.text, index);
          if (text === session.text) return;
          let protection;
          try {
            protection = api.reseal(source.protection, session.key, text);
          } catch {
            setNotice({ text: 'The note could not be saved. The previous protected copy is unchanged.', source: 'save' });
            return;
          }
          const next = replaceProtectedPayload(before, source.id, protection);
          if (next === before) return;
          session.text = text;
          publish(next, before, 'save');
          return;
        }
        const text = toggleTaskAt(source.text, index);
        if (text === source.text) return;
        publish(updateText(before, source.id, text), before, 'save');
      },
      requestProtect(id) {
        if (blockedRef.current) return;
        const node = boardRef.current.nodes.find((entry) => entry.id === id);
        if (!node || node.kind === 'mirror') {
          if (node?.kind === 'mirror') setNotice({ text: MIRROR_PROTECT_MESSAGE, source: 'ingest' });
          return;
        }
        if (node.kind !== 'text' || node.protection) return;
        if (boardRef.current.nodes.some((entry) => entry.kind === 'mirror' && entry.sourceId === id)) {
          setNotice({ text: MIRROR_PROTECT_MESSAGE, source: 'ingest' });
          return;
        }
        if (editingRef.current === id) dropTextSession();
        setPasswordError('');
        setPasswordPrompt({ mode: 'protect', id });
      },
      requestUnlock(id) {
        const node = boardRef.current.nodes.find((entry) => entry.id === id);
        if (!node || !isProtectedTextNode(node)) return;
        setPasswordError('');
        setPasswordPrompt({ mode: 'unlock', id });
      },
      lockNote(id) {
        const open = textSession.current;
        if (open?.id === id) {
          const before = textBefore.current;
          textBefore.current = null;
          textSession.current = null;
          editingRef.current = null;
          setEditingId(null);
          if (before && JSON.stringify(before.nodes) !== JSON.stringify(boardRef.current.nodes)) {
            historyRef.current = pushHistory(historyRef.current, before);
            setHistoryStamp((value) => value + 1);
          }
          queue.saveNow();
        }
        unlockedRef.current.delete(id);
        setUnlockEpoch((value) => value + 1);
      },
      removeProtection(id) {
        if (blockedRef.current || passwordBusy) return;
        const session = unlockedRef.current.get(id);
        const node = boardRef.current.nodes.find((entry) => entry.id === id);
        if (!session || !node || !isProtectedTextNode(node)) return;
        const previous = boardRef.current;
        const next = unprotectTextNode(previous, id, session.text);
        if (next === previous) return;
        if (editingRef.current === id) dropTextSession();
        setPasswordBusy(true);
        void commitSensitive(next, previous, 'Unable to remove password protection because saving failed.').then((saved) => {
          setPasswordBusy(false);
          if (!saved) return;
          unlockedRef.current.delete(id);
          setUnlockEpoch((value) => value + 1);
        });
      },
      setGroupTone(id, tone) {
        if (blockedRef.current) return;
        const before = boardRef.current;
        const next = setGroupBackgroundTone(before, id, tone as 'default');
        if (next === before) return;
        publish(next, before, 'save');
      },
      setCornerStyle(id, style) {
        if (blockedRef.current) return;
        const before = boardRef.current;
        const next = setCornerStyle(before, id, style);
        if (next === before) return;
        publish(next, before, 'save');
      },
      toggleFlip(id, axis) {
        if (blockedRef.current) return;
        const before = boardRef.current;
        const next = toggleImageFlip(before, id, axis);
        if (next === before) return;
        publish(next, before, 'save');
      },
      setRotation(id, rotation) {
        if (blockedRef.current) return;
        const before = boardRef.current;
        const next = setImageRotation(before, id, rotation);
        if (next === before) return;
        publish(next, before, 'save');
      },
      setRotationAdjusting(active) {
        rotationAdjustRef.current = active;
      },
      renameGroup(id, label) {
        if (blockedRef.current) return;
        if (!renameBefore.current) renameBefore.current = structuredClone(boardRef.current);
        const next = renameGroup(boardRef.current, id, label);
        if (next === boardRef.current) return;
        boardRef.current = next;
        setBoard(next);
        queue.schedule(500);
      },
      endRename() {
        const before = renameBefore.current;
        renameBefore.current = null;
        if (!before) return;
        if (JSON.stringify(before.nodes) !== JSON.stringify(boardRef.current.nodes)) {
          historyRef.current = pushHistory(historyRef.current, before);
        }
        queue.saveNow();
      },
      cancelRename() {
        const before = renameBefore.current;
        renameBefore.current = null;
        if (!before) return;
        const next = restoreGroupLabels(boardRef.current, before);
        if (next === boardRef.current) return;
        boardRef.current = next;
        setBoard(next);
        queue.schedule(300);
      },
      createNoteIn(groupId) {
        if (blockedRef.current) return;
        const before = boardRef.current;
        const note = createTextNode({ x: 0, y: 0 });
        const next = createTextInside(before, groupId, note);
        if (next === before) return;
        publish(next, before, 'save');
        replaceSelection([note.id]);
        beginTextSession(note.id);
      },
      requestDeleteContents(groupId) {
        if (blockedRef.current) return;
        const group = boardRef.current.nodes.find((node) => node.id === groupId && node.kind === 'group');
        if (!group || group.kind !== 'group') return;
        const count = boardRef.current.nodes.filter((node) => node.kind !== 'group' && node.parentId === groupId).length;
        setConfirming({ kind: 'delete-contents', groupId, label: group.label || 'Group', count });
      },
      deleteContents(groupId) {
        if (blockedRef.current) return;
        const before = boardRef.current;
        const next = deleteGroupContents(before, groupId);
        if (next === before) return;
        publish(next, before, 'save');
        replaceSelection([]);
        setUrlEpoch((value) => value + 1);
      },
      commitEdgeLabel(id, label) {
        if (blockedRef.current) return;
        const before = boardRef.current;
        const next = setEdgeLabel(before, id, label);
        if (!next || next === before) return;
        publish(next, before, 'save');
      },
      setRelationshipStyle(id, style) {
        if (blockedRef.current) return;
        const before = boardRef.current;
        const next = setEdgeStyle(before, id, style);
        if (!next || next === before) return;
        publish(next, before, 'save');
      },
      editWebsite(id) {
        if (!websiteEditsAllowed(blockedRef.current)) return;
        const node = boardRef.current.nodes.find((entry) => entry.id === id);
        if (!node || node.kind !== 'website') return;
        const active = document.activeElement;
        websiteReturn.current = active instanceof HTMLElement ? active : null;
        setWebsiteDialog({ mode: 'edit', id, url: node.url, title: node.title });
      },
      renameVoice(id, title) {
        if (blockedRef.current) return;
        const before = boardRef.current;
        const next = renameVoice(before, id, title);
        if (next === before) return;
        publish(next, before, 'schedule');
      },
      downloadVoice(id) {
        const node = boardRef.current.nodes.find((entry) => entry.id === id);
        if (!node || node.kind !== 'voice') return;
        const asset = libraryRef.current.get(node.assetId);
        if (!asset) {
          setNotice({ text: 'That recording is missing from this browser, so it cannot be downloaded.', source: 'ingest' });
          return;
        }
        downloadBlob(asset.blob, audioFilename(node.title, asset.mimeType));
      },
      async playVoice(id) {
        const node = boardRef.current.nodes.find((entry) => entry.id === id);
        if (!node || node.kind !== 'voice') return;
        const asset = libraryRef.current.get(node.assetId);
        if (!asset) return;
        const held = voiceUrlByNode.current.get(id);
        const url = held && held.assetId === asset.id ? held.url : audioUrls.current.acquire(asset);
        if (!held || held.assetId !== asset.id) {
          if (held) audioUrls.current.release(held.assetId);
          voiceUrlByNode.current.set(id, { assetId: asset.id, url });
        }
        await startVoicePlayback(id, url);
      },
      releaseVoice(id) {
        const held = voiceUrlByNode.current.get(id);
        if (!held) return;
        voiceUrlByNode.current.delete(id);
        audioUrls.current.release(held.assetId);
        stopVoice(id);
      },
      browseSuitcase(id) {
        void openSuitcase(id);
      },
      downloadSuitcase(id) {
        const node = boardRef.current.nodes.find((entry) => entry.id === id);
        if (!node || node.kind !== 'suitcase') return;
        const asset = libraryRef.current.get(node.assetId);
        if (!asset) {
          setNotice({ text: 'That ZIP is missing from this browser, so it cannot be downloaded.', source: 'ingest' });
          return;
        }
        downloadBlob(asset.blob, node.filename);
      },
      createMirror(id) {
        if (blockedRef.current) return;
        const before = boardRef.current;
        const created = createMirror(before, id);
        if ('error' in created) {
          setNotice({ text: created.error, source: 'ingest' });
          return;
        }
        publish(created.board, before, 'save');
        replaceSelection([created.id]);
      },
      detachMirror(id) {
        if (blockedRef.current) return;
        const before = boardRef.current;
        const next = detachMirror(before, id);
        if ('error' in next) {
          setNotice({ text: next.error, source: 'ingest' });
          return;
        }
        if (editingRef.current === id) dropTextSession();
        publish(next, before, 'save');
        replaceSelection([id]);
      },
      jumpToSource(id) {
        const source = resolveMirrorSource(boardRef.current, id);
        if (!source) {
          setNotice({ text: 'That mirror no longer has a source note.', source: 'ingest' });
          return;
        }
        const open = textSession.current;
        if (open) {
          const edited = textBefore.current;
          textBefore.current = null;
          textSession.current = null;
          editingRef.current = null;
          setEditingId(null);
          if (edited && JSON.stringify(edited.nodes) !== JSON.stringify(boardRef.current.nodes)) {
            historyRef.current = pushHistory(historyRef.current, edited);
            setHistoryStamp((value) => value + 1);
          }
          queue.saveNow();
        }
        jumpToNode(source.id);
      },
      downloadFile(id) {
        const node = boardRef.current.nodes.find((entry) => entry.id === id);
        if (!node || node.kind !== 'file') return;
        const asset = libraryRef.current.get(node.assetId);
        if (!asset) {
          setNotice({ text: `${node.filename} is missing from this browser, so it cannot be downloaded.`, source: 'ingest' });
          return;
        }
        downloadBlob(asset.blob, node.filename);
      },
      openPdf(id) {
        const node = boardRef.current.nodes.find((entry) => entry.id === id);
        if (!node || node.kind !== 'file') return;
        const asset = libraryRef.current.get(node.assetId);
        if (!asset) {
          setNotice({ text: PDF_MISSING_MESSAGE, source: 'ingest' });
          return;
        }
        if (!isPdfAttachment(node.filename, asset.mimeType) && !isPdfAttachment(node.sourcePath ?? '')) return;
        pdfReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setPdfNodeId(id);
      },
      deleteRelationship(id) {
        if (blockedRef.current) return;
        const before = boardRef.current;
        const next = deleteEdges(before, [id]);
        if (next === before) return;
        publish(next, before, 'save');
        replaceEdgeSelection(selectedEdgeRef.current.filter((edgeId) => edgeId !== id));
      },
      setStepOption(id, option) {
        editStep((board) => {
          const step = board.nodes.find((node) => node.id === id);
          return step?.kind === 'step' ? setStepFunction(board, id, step.functionId, option.trim()) : board;
        });
      },
      changeStep,
      toggleStep(id) {
        editStep((board) => {
          const step = board.nodes.find((node) => node.id === id);
          return step?.kind === 'step' ? toggleStep(board, id, shownResult(currentResults().get(id)), Boolean(findFunction(step.functionId)?.option), measureNoteHeight) : board;
        });
      },
      freezeStep(id) {
        const freeze = () => editStep((board) => freezeStep(board, id, currentResults().get(id)));
        const updating = stepRunner.current?.settle(() => boardRef.current.nodes);
        if (updating) void updating.then(freeze);
        else freeze();
      },
      disconnectStep(id) {
        editStep((board) => disconnectStep(board, id));
      },
      openScript(id) {
        if (playgroundOpenRef.current) {
          setNotice({ text: 'Close Script Playground before opening a script node.', source: 'ingest', ephemeral: true });
          return;
        }
        void ensureScriptManager().then(() => setScriptEditorId(id));
      },
      runScript(id) {
        if (blockedRef.current) {
          setNotice({ text: 'This tab is read-only and cannot run scripts.', source: 'ingest', ephemeral: true });
          return;
        }
        const node = boardRef.current.nodes.find((entry) => entry.id === id);
        if (!node || node.kind !== 'script') return;
        const problem = scriptRunProblem(node);
        if (problem) {
          setNotice({ text: problem, source: 'ingest', ephemeral: true });
          return;
        }
        void ensureScriptManager().then((manager) => manager.runNode(node)).then((outcome) => {
          if ('busy' in outcome || 'error' in outcome) setNotice({ text: 'message' in outcome ? outcome.message : outcome.error, source: 'ingest', ephemeral: true });
        });
      },
      stopScript(id) {
        scriptManager.current?.stop(id);
      },
      createScriptFromNote(id) {
        if (blockedRef.current) return;
        const before = boardRef.current;
        const created = createScriptFromCodeNote(before, id);
        if ('error' in created) {
          setNotice({ text: created.error, source: 'ingest', ephemeral: true });
          return;
        }
        publish(created.board, before, 'save');
        replaceSelection([created.id]);
      },
      claimEdgeEditor(id) {
        const opened = nextOwnedSession(edgeSerial.current, id);
        edgeSerial.current = opened.token;
        edgeSession.current = opened.session;
        edgeEditorRef.current = true;
        return opened.token;
      },
      ownsEdgeEditor(id, token) {
        const session = edgeSession.current;
        return session?.id === id && session.token === token;
      },
      releaseEdgeEditor(id, token) {
        const session = edgeSession.current;
        if (!session || session.id !== id || session.token !== token) return false;
        edgeSession.current = null;
        edgeEditorRef.current = false;
        return true;
      },
    }),
    [queue],
  );

  useEffect(() => {
    const sessions = unlockedRef.current;
    return () => sessions.clear();
  }, []);

  useEffect(() => {
    if (chromeHidden) setViewsOpen(false);
  }, [chromeHidden]);

  useEffect(() => {
    if (readOnly) setVoiceOpen(false);
  }, [readOnly]);

  useEffect(() => {
    if (!pdfNodeId) return;
    const node = board.nodes.find((entry) => entry.id === pdfNodeId);
    if (!node || node.kind !== 'file') {
      setPdfNodeId(null);
      const back = pdfReturnFocus.current;
      pdfReturnFocus.current = null;
      requestAnimationFrame(() => back?.focus());
    }
  }, [board.nodes, pdfNodeId]);

  useEffect(() => {
    if (!websiteDialog) return;
    if (!websiteEditsAllowed(readOnly)) {
      setWebsiteDialog(null);
      return;
    }
    if (websiteDialog.mode === 'create') return;
    const node = board.nodes.find((entry) => entry.id === websiteDialog.id);
    if (!node || node.kind !== 'website') setWebsiteDialog(null);
  }, [board.nodes, websiteDialog, readOnly]);

  const clock = useMinuteClock();
  const [searchModule, setSearchModule] = useState<typeof import('../search/query') | null>(null);
  useEffect(() => {
    if (!searchOpen || searchModule) return;
    let live = true;
    void import('../search/query').then((mod) => {
      if (live) setSearchModule(mod);
    });
    return () => {
      live = false;
    };
  }, [searchOpen, searchModule]);
  const searchKey = useMemo(() => contentSignature(board.nodes, stepReader(stepResults)), [board.nodes, stepResults]);
  const contentIndex = useMemo(
    () => (searchModule ? searchModule.buildContentIndex(board.nodes, stepReader(stepResults)) : null),
    [searchModule, searchKey],
  );
  const searchOutcome = useMemo<SearchOutcome>(() => {
    if (!searchModule || !contentIndex) return { results: [], matchIds: [], notice: searchOpen && searchQuery.trim() ? 'Search is loading.' : null, dateLabel: null };
    return searchModule.queryBoard(board.nodes, contentIndex, searchQuery, clock, board.savedViews);
  }, [searchModule, contentIndex, searchQuery, clock, searchKey, searchOpen, board.savedViews]);
  const searchReady = Boolean(searchModule && contentIndex);
  const xrayLens = xrayLensActive(xrayEnabled, searchQuery, searchOutcome.notice, searchReady);
  xrayLensRef.current = xrayLens;

  function closeSearch() {
    setSearchOpen(false);
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.closest('.search-palette')) active.blur();
  }

  function collapseSelected(id: string) {
    if (blockedRef.current) return;
    const before = boardRef.current;
    const node = before.nodes.find((entry) => entry.id === id);
    if (!node) return;
    const next = placeNode(before, id, collapsedSize(before.nodes, node));
    if (next === before) return;
    publish(commitInteraction(next), before, 'save');
  }

  function zoomOutFromHere() {
    const viewport = flowRef.current.getViewport();
    const { width, height } = paneSize();
    void flowRef.current.setViewport(farthestZoom(viewport, width, height), { duration: cameraDuration(250) });
  }

  function frameNode(id: string) {
    const bounds = resultBounds(boardRef.current.nodes, id);
    const node = boardRef.current.nodes.find((entry) => entry.id === id);
    if (!bounds || !node) return;
    const duration = cameraDuration(250);
    if (node.kind === 'group') {
      const { width, height } = paneSize();
      void flowRef.current.setViewport(frameViewport(bounds, width, height), { duration });
    }
    else {
      const center = centerOf(bounds);
      void flowRef.current.setCenter(center.x, center.y, { zoom: noteJumpZoom(flowRef.current.getViewport().zoom), duration });
    }
  }

  /** Moves the camera only when part of the node is off screen. */
  function bringIntoView(id: string) {
    const node = boardRef.current.nodes.find((entry) => entry.id === id);
    const pane = document.querySelector('.react-flow')?.getBoundingClientRect();
    if (!node || !pane) return;
    const bounds = worldBounds(boardRef.current.nodes, node);
    const start = flowRef.current.flowToScreenPosition({ x: bounds.x, y: bounds.y });
    const end = flowRef.current.flowToScreenPosition({ x: bounds.x + bounds.width, y: bounds.y + bounds.height });
    if (start.x < pane.left || start.y < pane.top || end.x > pane.right || end.y > pane.bottom) frameNode(id);
  }

  function jumpToResult(id: string) {
    const view = boardRef.current.savedViews.find((entry) => viewResultId(entry) === id);
    if (!view) return jumpToNode(id);
    recallSavedView(view);
    closeSearch();
  }

  function jumpToNode(id: string) {
    frameNode(id);
    replaceSelection([id]);
    replaceEdgeSelection([]);
    closeSearch();
  }

  function commitMetadata(next: Board | null) {
    if (!next || next === boardRef.current || blockedRef.current) return;
    replaceBoard(next);
    queue.saveNow();
  }

  function saveCurrentView(name: string) {
    commitMetadata(editSavedView(blockedRef.current, boardRef.current, { type: 'add', name, viewport: flowRef.current.getViewport() }));
  }

  function recallSavedView(view: Board['savedViews'][number]) {
    void flowRef.current.setViewport(recallViewport(view), { duration: cameraDuration(300) });
  }

  function automationBusy(): string | null {
    if (blockedRef.current) return 'This tab cannot edit the board right now. It may be read-only or still opening.';
    if (gestureRef.current || inkGestureRef.current || rotationAdjustRef.current) return 'Someone is moving or drawing on the board. Try again in a moment.';
    if (renameBefore.current) return 'Someone is renaming a group. Try again when they finish.';
    if (passwordBusy || confirmingRef.current || ingestRef.current > 0) return 'canvas is waiting for another action to finish. Try again in a moment.';
    return null;
  }

  function commitAutomation(next: Board, before: Board | null) {
    if (blockedRef.current) return;
    const opened = before ? textBefore.current : null;
    // Typing so far becomes its own undo step, so this edit lands after it in history.
    if (before && opened && JSON.stringify(opened.nodes) !== JSON.stringify(before.nodes)) {
      historyRef.current = pushHistory(historyRef.current, opened);
    }
    publish(next, before, 'save');
    if (opened) textBefore.current = structuredClone(next);
    if (!before) return;
    const liveNodes = new Set(next.nodes.map((node) => node.id));
    const liveEdges = new Set(next.edges.map((edge) => edge.id));
    replaceSelection(selectedRef.current.filter((id) => liveNodes.has(id)));
    replaceEdgeSelection(selectedEdgeRef.current.filter((id) => liveEdges.has(id)));
    setUrlEpoch((value) => value + 1);
  }

  const automationHost: CanvasHost = {
    board: () => boardRef.current,
    selection: () => selectedRef.current,
    editingId: () => editingRef.current,
    viewport: () => flowRef.current.getViewport(),
    pane: paneSize,
    busy: automationBusy,
    commit: commitAutomation,
    moveCamera(viewport) {
      // A hidden tab gets no animation frames, so an animated move would never finish.
      void flowRef.current.setViewport(viewport, { duration: document.hidden ? 0 : cameraDuration(300) });
    },
    select(ids) {
      replaceSelection(ids);
      replaceEdgeSelection([]);
    },
    undo: () => restoreHistory('undo'),
    redo: () => restoreHistory('redo'),
    noteHeight: measureNoteHeight,
    results: currentResults,
    settle: () => stepRunner.current?.settle(() => boardRef.current.nodes) ?? null,
    async picture(node, limit) {
      const asset = node.source.type === 'embedded' ? libraryRef.current.get(node.source.assetId) : undefined;
      if (!asset) return null;
      return renderPicture(asset.blob, node, limit, boardRef.current.appearance === 'light' ? '#f3f0ea' : '#14171b');
    },
  };
  const automationRef = useRef(automationHost);
  automationRef.current = automationHost;
  const automationApi = useRef<CanvasApi | null>(null);
  useEffect(() => {
    const api = createCanvasApi({
      board: () => automationRef.current.board(),
      selection: () => automationRef.current.selection(),
      editingId: () => automationRef.current.editingId(),
      viewport: () => automationRef.current.viewport(),
      pane: () => automationRef.current.pane(),
      busy: () => automationRef.current.busy(),
      commit: (next, before) => automationRef.current.commit(next, before),
      moveCamera: (viewport) => automationRef.current.moveCamera(viewport),
      select: (ids) => automationRef.current.select(ids),
      undo: () => automationRef.current.undo(),
      redo: () => automationRef.current.redo(),
      noteHeight: measureNoteHeight,
      results: () => automationRef.current.results?.() ?? NO_RESULTS,
      settle: () => automationRef.current.settle?.() ?? null,
      picture: (node, limit) => automationRef.current.picture(node, limit),
    });
    automationApi.current = api;
    window.canvas = api;
    return () => {
      automationApi.current = null;
      if (window.canvas === api) delete window.canvas;
    };
  }, []);
  // Before drawing, so the text of a note that was just protected is not shown once more.
  useLayoutEffect(() => {
    const runner = createStepRunner(setStepResults);
    stepRunner.current = runner;
    return () => runner.stop();
  }, []);
  useLayoutEffect(() => {
    stepRunner.current?.update(board.nodes, editingId ? STEP_TYPING_DELAY : 0);
  }, [board.nodes, editingId]);
  const stepBeingChanged = changingStep && !readOnly ? board.nodes.find((node) => node.id === changingStep) : undefined;
  const changingSource = changingStep && stepBeingChanged ? stepSource(changingStep) : null;
  useEffect(() => {
    if (changingStep && !changingSource) setChangingStep(null);
  }, [changingStep, changingSource]);
  const alchemySource = alchemyId ? shownIngredient(alchemyId) : null;
  const ingredient = alchemySource && !('reason' in alchemySource) && !readOnly ? alchemySource : null;
  // The note can be deleted or locked while its panel is open.
  useEffect(() => {
    if (alchemyId && !ingredient) setAlchemyId(null);
  }, [alchemyId, ingredient]);
  const aiAccess = useAiAccess(() => automationApi.current, browserStorage(), readOnly);
  const experimentState = useMemo<ExperimentState>(() => {
    const groups = new Map<string, string>();
    if (experiments.groups) {
      for (const node of board.nodes) {
        if (node.kind === 'group') groups.set(node.id, groupSummary(board.nodes, board.edges, node.id));
      }
    }
    const links = experiments.facts ? linkCounts(board.nodes, board.edges, inputLines(board.nodes)) : new Map<string, number>();
    return { flags: experiments, links, groups };
  }, [experiments, board.nodes, board.edges]);

  const projectedNodes = useMemo(() => {
    return nodeProjection.current.project(board.nodes, {
      selected: new Set(selectedIds),
      editingId,
      readOnly,
      unlocked: unlockedRef.current,
      registry: registryRef.current,
      library: libraryRef.current,
      results: stepResults,
      scripts: {
        get(id) {
          const node = board.nodes.find((entry) => entry.id === id);
          return node?.kind === 'script' ? (scriptManager.current?.card(node) ?? { status: 'idle', preview: '', owner: null, generation: 0 }) : undefined;
        },
      },
    });
  }, [board.nodes, editingId, selectedIds, urlEpoch, unlockEpoch, readOnly, stepResults, scriptStamp]);

  const projectedEdges = useMemo<Edge[]>(() => {
    return edgeProjection.current.project(board.edges, new Set(selectedEdgeIds));
  }, [board.edges, selectedEdgeIds]);
  // Rebuilt while dragging, because the sides follow the nodes. Unchanged lines keep their identity.
  const projectedInputs = inputProjection.current.project(board.nodes, new Set(selectedEdgeIds));
  const projectedLines = useMemo(() => (projectedInputs.length > 0 ? [...projectedEdges, ...projectedInputs] : projectedEdges), [projectedEdges, projectedInputs]);

  const xrayScene = useMemo(
    () => classifyXray({
      nodes: board.nodes,
      edges: [...board.edges, ...inputLines(board.nodes)],
      matchIds: searchOutcome.matchIds,
      enabled: xrayLens,
      showConnections: xrayConnections,
      active: xrayLens,
    }),
    [board.nodes, board.edges, searchOutcome.matchIds, xrayLens, xrayConnections],
  );

  const presented = useMemo(
    () => xrayPresentation.current.present(projectedNodes, projectedLines, xrayScene),
    [projectedNodes, projectedLines, xrayScene],
  );
  const nodes = presented.nodes;
  const edges = presented.edges;

  function commitDrawing(node: DrawingBoardNode) {
    if (blockedRef.current) return;
    const before = boardRef.current;
    const result = addDrawing(before, node);
    if ('error' in result) {
      setNotice({ text: result.error, source: 'ingest', ephemeral: true });
      return;
    }
    publish(result, before, 'save');
    replaceSelection([node.id]);
  }

  function commitErasure(ids: readonly string[]) {
    if (blockedRef.current || ids.length === 0) return;
    const before = boardRef.current;
    const next = eraseDrawings(before, ids);
    if (next === before) return;
    publish(next, before, 'save');
    const live = new Set(next.nodes.map((node) => node.id));
    replaceSelection(selectedRef.current.filter((id) => live.has(id)));
  }

  function onNodesChange(changes: NodeChange<CanvasFlowNode>[]) {
    if (blockedRef.current || toolRef.current === 'pen' || toolRef.current === 'eraser') return;
    const dragUpdates = dragBodyUpdates(changes, boardRef.current.nodes);
    const draggingParents = new Set(
      changes.flatMap((change) =>
        change.type === 'position' && change.dragging && boardRef.current.nodes.some((node) => node.id === change.id && node.kind === 'group')
          ? [change.id]
          : [],
      ),
    );
    let geometry = boardRef.current;
    let sawDrag = false;
    let dragFinished = false;
    let resizeActive = false;
    let resizeFinished = false;
    let barePosition = false;
    const pinned: string[] = [];
    let selection = selectedRef.current;
    let selectionChanged = false;

    for (const change of changes) {
      if (change.type === 'select') {
        const set = new Set(selection);
        if (change.selected) set.add(change.id);
        else set.delete(change.id);
        selection = [...set];
        selectionChanged = true;
        continue;
      }
      if (change.type !== 'position' && change.type !== 'dimensions') continue;
      const current = geometry.nodes.find((node) => node.id === change.id);
      if (!current) continue;
      if (isContentNode(current) && current.parentId && draggingParents.has(current.parentId)) continue;
      if (change.type === 'position' && change.position) {
        const next = placeNode(geometry, change.id, { x: change.position.x, y: change.position.y });
        geometry = isContentNode(current) && current.parentId ? expandGroup(next, current.parentId) : next;
        if (change.dragging === true) {
          sawDrag = true;
          pinned.push(change.id);
        } else if (change.dragging === false) {
          dragFinished = true;
          pinned.push(change.id);
        } else barePosition = true;
      } else if (change.type === 'dimensions' && change.dimensions && change.resizing !== undefined) {
        const next = placeNode(geometry, change.id, {
          width: change.dimensions.width,
          height: change.dimensions.height,
          lockImageSize: true,
        });
        geometry = isContentNode(current) && current.parentId ? expandGroup(next, current.parentId) : next;
        if (change.resizing) resizeActive = true;
        else resizeFinished = true;
      }
      if (geometry !== boardRef.current && !gestureRef.current && (sawDrag || dragFinished || resizeActive || resizeFinished || barePosition)) {
        gestureRef.current = structuredClone(boardRef.current);
      }
    }

    const draggedNodeCount = syncDragLedger(dragLedger.current, dragUpdates);
    if (!document.hidden && shouldRelaxDrag(sawDrag, dragFinished)) {
      geometry = relaxDrag(geometry, pinned, {
        projectEnabled: physicsIsEnabled(geometry),
        shiftHeld: shiftRef.current,
        draggedNodeCount,
        live: sawDrag,
        settle: dragFinished,
      });
    }
    const phase = gesturePhase({
      sawDrag,
      dragFinished,
      resizeActive,
      resizeFinished,
      barePosition,
      changed: geometry !== boardRef.current,
      tracking: gestureRef.current !== null,
    });
    if (phase === 'commit') {
      const before = gestureRef.current;
      gestureRef.current = null;
      if (before) publish(commitInteraction(geometry), before, 'save');
    } else if (phase === 'live') {
      replaceBoard(geometry);
      if (sawDrag || resizeActive) queue.markUnsaved();
    }
    if (selectionChanged) replaceSelection(selection);
  }

  rebalanceRef.current = () => {
    if (document.hidden || blockedRef.current || dragLedger.current.size === 0) return;
    const geometry = relaxDrag(boardRef.current, [...dragLedger.current], {
      projectEnabled: physicsIsEnabled(boardRef.current),
      shiftHeld: shiftRef.current,
      draggedNodeCount: dragLedger.current.size,
      live: true,
      settle: false,
    });
    if (geometry === boardRef.current) return;
    if (!gestureRef.current) gestureRef.current = structuredClone(boardRef.current);
    replaceBoard(geometry);
    queue.markUnsaved();
  };

  function createNote(origin: Point) {
    if (blockedRef.current) return;
    const before = boardRef.current;
    const node = createTextNode(origin);
    publish(addNodes(before, [node]), before, 'save');
    replaceSelection([node.id]);
    beginTextSession(node.id);
  }

  function createScript(origin: Point) {
    if (blockedRef.current) return;
    const before = boardRef.current;
    const node = createScriptNode(origin);
    publish(addNodes(before, [node]), before, 'save');
    replaceSelection([node.id]);
  }

  function finishFrame(point: Point) {
    const start = frameRef.current;
    frameRef.current = null;
    setDraft(null);
    setTool('select');
    if (!start || blockedRef.current) return;
    const rect = normalizeRect(start, point);
    const before = boardRef.current;
    const result = groupFrame(before, rect);
    if ('error' in result) {
      setNotice({ text: result.error, source: 'ingest' });
      return;
    }
    publish(result.board, before, 'save');
    const created = result.board.nodes.find((node) => node.kind === 'group' && !before.nodes.some((entry) => entry.id === node.id));
    if (created) replaceSelection([created.id]);
  }

  useEffect(() => {
    const openedAt = Date.now();
    const tabId = crypto.randomUUID();
    let alive = true;
    const locksAuthoritative = typeof navigator !== 'undefined' && Boolean(navigator.locks);
    const becomeReader = (text: string) => {
      if (playgroundOpenRef.current && playgroundFlushRef.current && playgroundFlushRef.current() === false) {
        text = `${text} The Playground draft could not be saved. Copy the source before reloading.`;
      }
      scriptManager.current?.setWriter(false);
      scriptManager.current?.stop();
      if (scriptEditorIdRef.current) {
        text = `${text} The script draft is still open. Copy the source and input before reloading.`;
      }
      foreignRef.current = true;
      blockedRef.current = true;
      writerRef.current = false;
      queue.pauseForConflict();
      dropTextSession();
      setReadOnly(true);
      setNotice({ text, source: 'save' });
    };
    void retainWriteLock().then((claim) => {
      if (!alive) return;
      if (claim === 'denied') {
        becomeReader('This board is open in another tab. Reload before editing so this tab does not overwrite it.');
        return;
      }
      writerRef.current = true;
      blockedRef.current = false;
      scriptManager.current?.setWriter(true);
      setReadOnly(false);
    });
    const channel = openBoardChannel(
      { tabId, openedAt },
      {
        isWriter: () => writerRef.current,
        locksAuthoritative,
        onYield: () => {
          if (!alive || locksAuthoritative) return;
          becomeReader('This board is open in another tab. Reload before editing so this tab does not overwrite it.');
        },
        onRemoteSave: (message) => {
          const expected = queue.expectation();
          if (message.boardId === expected.id && message.revision === expected.revision) return;
          if (!alive) return;
          becomeReader('Another tab saved this board. Download a recovery ZIP if this tab has edits, then reload.');
        },
      },
    );
    channelRef.current = channel;
    return () => {
      alive = false;
      writerRef.current = false;
      blockedRef.current = true;
      releaseWriteLock();
      channel.close();
    };
  }, [queue]);

  async function refreshStorage() {
    setUsage(logicalUsage(boardRef.current, [...libraryRef.current.values()]));
    const storage = navigator.storage;
    if (!storage?.estimate) {
      setEstimate(null);
      setPersisted(null);
      return;
    }
    const next = await storage.estimate();
    setEstimate({ usage: next.usage, quota: next.quota });
    setPersisted(storage.persisted ? await storage.persisted() : null);
  }

  function captureExport() {
    const board = structuredClone(boardRef.current);
    const snapshot = snapshotAssets(board, libraryRef.current);
    return { board, ...snapshot, unsaved: status !== 'saved' };
  }

  async function stageExport(thenClear: boolean) {
    if (pendingRotationBlocksReplacement(rotationAdjustRef.current)) {
      setNotice({ text: 'Finish the image rotation before exporting.', source: 'ingest' });
      return;
    }
    if (!mayReplaceBoard(ingestRef.current > 0)) {
      setNotice({ text: 'Wait for the image to finish before exporting.', source: 'ingest' });
      return;
    }
    const captured = captureExport();
    if (captured.missing.length > 0) {
      setNotice({ text: missingAssetMessage(captured.board, captured.missing), source: 'ingest' });
      return;
    }
    const summary = logicalUsage(captured.board, captured.assets);
    setConfirming({
      kind: 'export',
      thenClear,
      unsaved: captured.unsaved,
      summary: `${summary.embeddedImages} embedded images, ${summary.fileAttachments} file attachments, ${summary.voiceNotes} voice notes, ${summary.externalImages} external references, about ${summary.totalBytes} bytes.`,
    });
    exportHold.current = { ...captured, key: boardSnapshotKey(captured.board) };
  }

  async function downloadRecovery() {
    const recovered = queue.recovery();
    const board = recovered?.board ?? structuredClone(boardRef.current);
    const library = new Map(libraryRef.current);
    for (const asset of recovered?.assets ?? []) library.set(asset.id, asset);
    const snapshot = snapshotAssets(board, library);
    if (snapshot.missing.length > 0) {
      setNotice({ text: missingAssetMessage(board, snapshot.missing), source: 'save' });
      return;
    }
    try {
      const bytes = await buildArchive(board, snapshot.assets, new Date().toISOString());
      downloadBytes(bytes, archiveFilename(`${board.title} recovery`));
    } catch (error) {
      setNotice({ text: errorMessage(error), source: 'save' });
    }
  }

  async function runExport() {
    const captured = exportHold.current;
    const pending = confirming?.kind === 'export' ? confirming : null;
    if (!captured || !pending) return;
    try {
      const bytes = await buildArchive(captured.board, captured.assets, new Date().toISOString());
      downloadBytes(bytes, archiveFilename(captured.board.title));
      recordExport(browserStorage(), captured.board.id, Date.now());
      setReminder(null);
      setConfirming(pending.thenClear ? { kind: 'exported-clear' } : null);
      setProjectOpen(false);
    } catch (error) {
      setNotice({ text: errorMessage(error), source: 'ingest' });
      setConfirming(null);
    }
  }

  async function replaceActive(nextBoard: Board, assets: AssetRecord[]) {
    if (pendingRotationBlocksReplacement(rotationAdjustRef.current)) {
      setNotice({ text: 'Finish the image rotation before replacing the board.', source: 'ingest' });
      return;
    }
    if (!mayReplaceBoard(ingestRef.current > 0)) {
      setNotice({ text: 'Wait for the image to finish before replacing the board.', source: 'ingest' });
      return;
    }
    if (foreignRef.current || blockedRef.current) {
      setNotice({ text: 'Reload this tab before replacing the board.', source: 'save' });
      return;
    }
    blockedRef.current = true;
    ingestGuard.current.invalidate();
    optimizerRef.current?.cancel();
    queue.holdForReplacement();
    await queue.idle();
    try {
      await replaceStoredBoard(session.database, nextBoard, assets, queue.expectation());
    } catch (error) {
      blockedRef.current = foreignRef.current;
      if (!foreignRef.current) queue.abortReplacement();
      setNotice({ text: error instanceof RevisionConflictError ? error.message : errorMessage(error), source: 'save' });
      return;
    }
    historyRef.current = createHistory();
    forgetUnlocked();
    dropTextSession();
    renameBefore.current = null;
    gestureRef.current = null;
    libraryRef.current = new Map(assets.map((asset) => [asset.id, asset]));
    registryRef.current?.revokeAll();
    audioUrls.current.revokeAll();
    voiceUrlByNode.current.clear();
    stopVoice();
    for (const asset of assets) registryRef.current?.remember(asset);
    queue.adopt(nextBoard);
    blockedRef.current = false;
    replaceBoard(nextBoard);
    replaceSelection([]);
    replaceEdgeSelection([]);
    setUrlEpoch((value) => value + 1);
    setReminder(null);
    setStatus('saved');
    setConfirming(null);
    setProjectOpen(false);
    flowRef.current.setViewport(nextBoard.viewport);
    zoomStyle.settle(nextBoard.viewport.zoom || 1);
  }

  async function stageImport(file: File) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const result = await readArchive(bytes);
      if ('error' in result) {
        setNotice({ text: result.error, source: 'ingest' });
        return;
      }
      setConfirming({
        kind: 'import',
        board: result.board,
        assets: result.assets,
        summary: `${result.summary.embedded} embedded images, ${result.summary.files} file attachments, ${result.summary.voices} voice notes, and ${result.summary.external} external references will replace the current board.`,
      });
    } catch (error) {
      setNotice({ text: errorMessage(error), source: 'ingest' });
    }
  }

  const selectedIdSet = new Set(selectedIds);
  const selectedNodes = board.nodes.filter((node) => selectedIdSet.has(node.id));
  const movement = moveTargets(board, selectedIds);
  const groupTargets = movement.groups;
  const selectionLabel = selectionReadout(board, selectedIds);
  const canGroup = selectedNodes.some((node) => isContentNode(node) && !node.parentId);
  const canUngroup = selectedNodes.some((node) => node.kind === 'group');
  const canDetach = selectedNodes.some((node) => isContentNode(node) && node.parentId);

  function onConnect(connection: Connection) {
    if (blockedRef.current || !connection.source || !connection.target) return;
    const before = boardRef.current;
    if (takesInput(before, connection.source, connection.target)) {
      connectInput(connection.source, connection.target);
      return;
    }
    const next = connectNodes(before, connection.source, connection.target, asHandle(connection.sourceHandle), asHandle(connection.targetHandle));
    if (!next) return;
    publish(next, before, 'save');
  }

  function isValidConnection(connection: Connection | { source: string | null; target: string | null }) {
    if (!connection.source || !connection.target || connection.source === connection.target) return false;
    // An input that cannot be used is explained after the drop.
    if (takesInput(boardRef.current, connection.source, connection.target)) return true;
    return !hasUndirectedLink(boardRef.current, connection.source, connection.target);
  }

  function removeLines(from: Board, ids: string[]): Board {
    return ids.reduce((next, id) => {
      const step = stepOfLine(id);
      return step === null ? next : disconnectStep(next, step);
    }, deleteEdges(from, ids));
  }

  const handlers = useRef({
    onNodesChange,
    onEdgesChange,
    onMoveEnd(viewport: Viewport) {
      if (blockedRef.current) return;
      const next = setViewport(boardRef.current, viewport);
      if (next === boardRef.current) return;
      replaceBoard(next);
      queue.schedule(300);
    },
    onConnect,
    isValidConnection,
    onSelectionChange(nodeIds: string[], edgeIds: string[]) {
      replaceSelection(nodeIds);
      replaceEdgeSelection(edgeIds);
    },
    async onBeforeDelete(doomed: { id: string }[], doomedEdges: { id: string }[]) {
      if (blockedRef.current) return false;
      const before = boardRef.current;
      const withoutEdges = removeLines(before, doomedEdges.map((edge) => edge.id));
      const ids = doomed.map((node) => node.id);
      const plan = mirrorDeletePlan(withoutEdges, selectionRemovalIds(withoutEdges, ids));
      if (plan.kind === 'choose') {
        setConfirming({ kind: 'mirrors', scope: 'selection', ids, outside: plan.outside, title: plan.title });
        return false;
      }
      const result = deleteSelection(withoutEdges, ids);
      if (result.board !== before) {
        publish(result.board, before, 'save');
        const live = new Set(result.board.nodes.map((node) => node.id));
        replaceSelection(selectedRef.current.filter((id) => live.has(id)));
        replaceEdgeSelection(selectedEdgeRef.current.filter((id) => result.board.edges.some((edge) => edge.id === id)));
        setUrlEpoch((value) => value + 1);
      }
      return false;
    },
    onPointerMove(world: Point) {
      pointerRef.current = world;
      coordinatesRef.current?.setCursor(Math.round(world.x), Math.round(world.y));
      if (frameRef.current) setDraft(normalizeRect(frameRef.current, world));
    },
  });
  handlers.current.onNodesChange = onNodesChange;
  handlers.current.onEdgesChange = onEdgesChange;
  handlers.current.onMoveEnd = (viewport) => {
    if (blockedRef.current) return;
    const next = setViewport(boardRef.current, viewport);
    if (next === boardRef.current) return;
    replaceBoard(next);
    queue.schedule(300);
  };
  handlers.current.onConnect = onConnect;
  handlers.current.isValidConnection = isValidConnection;
  handlers.current.onSelectionChange = (nodeIds, edgeIds) => {
    replaceSelection(nodeIds);
    replaceEdgeSelection(edgeIds);
  };
  handlers.current.onBeforeDelete = async (doomed, doomedEdges) => {
    if (blockedRef.current) return false;
    const before = boardRef.current;
    const withoutEdges = removeLines(before, doomedEdges.map((edge) => edge.id));
    const ids = doomed.map((node) => node.id);
    const plan = mirrorDeletePlan(withoutEdges, selectionRemovalIds(withoutEdges, ids));
    if (plan.kind === 'choose') {
      setConfirming({ kind: 'mirrors', scope: 'selection', ids, outside: plan.outside, title: plan.title });
      return false;
    }
    const result = deleteSelection(withoutEdges, ids);
    if (result.board !== before) {
      publish(result.board, before, 'save');
      const live = new Set(result.board.nodes.map((node) => node.id));
      replaceSelection(selectedRef.current.filter((id) => live.has(id)));
      replaceEdgeSelection(selectedEdgeRef.current.filter((id) => result.board.edges.some((edge) => edge.id === id)));
      setUrlEpoch((value) => value + 1);
    }
    return false;
  };
  handlers.current.onPointerMove = (world) => {
    pointerRef.current = world;
    coordinatesRef.current?.setCursor(Math.round(world.x), Math.round(world.y));
    if (frameRef.current) setDraft(normalizeRect(frameRef.current, world));
  };

  const onNodesChangeStable = useCallback((changes: NodeChange<CanvasFlowNode>[]) => {
    handlers.current.onNodesChange(changes);
  }, []);
  const onEdgesChangeStable = useCallback((changes: EdgeChange[]) => {
    handlers.current.onEdgesChange(changes);
  }, []);
  const onMoveEndStable = useCallback((_: unknown, viewport: Viewport) => {
    handlers.current.onMoveEnd(viewport);
  }, []);
  const onConnectStable = useCallback((connection: Connection) => {
    handlers.current.onConnect(connection);
  }, []);
  const isValidConnectionStable = useCallback((connection: Connection | { source: string | null; target: string | null }) => {
    return handlers.current.isValidConnection(connection);
  }, []);
  const onSelectionChangeStable = useCallback((params: { nodes: { id: string }[]; edges: { id: string }[] }) => {
    handlers.current.onSelectionChange(params.nodes.map((node) => node.id), params.edges.map((edge) => edge.id));
  }, []);
  const onBeforeDeleteStable = useCallback((params: { nodes: { id: string }[]; edges: { id: string }[] }) => {
    return handlers.current.onBeforeDelete(params.nodes, params.edges);
  }, []);
  const onMoveStable = useCallback((_: unknown, viewport: Viewport) => {
    zoomStyle.move(viewport.zoom || 1);
  }, [zoomStyle]);
  const onPointerMoveStable = useCallback((event: ReactPointerEvent) => {
    const next = nextShiftHeld(shiftRef.current, { pointer: event.shiftKey });
    const changed = next !== shiftRef.current;
    shiftRef.current = next;
    if (changed) rebalanceRef.current();
    handlers.current.onPointerMove(flowRef.current.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
  }, []);

  const canRetrySave = status === 'error' && notice?.source === 'save' && !queue.pendingSummary().suspended;

  return (
    <NodeClockProvider now={clock}>
    <BoardActionsProvider value={actions}>
    <ExperimentProvider value={experimentState}>
      <div
        ref={boardEl}
        {...experimentAttributes(experiments)}
        className={`${tool === 'frame' ? 'board is-framing' : 'board'}${tool === 'pen' || tool === 'eraser' ? ' is-inking' : ''}${atlasActive ? ' has-dither-atlas' : ''}${contoursActive ? ' has-topographic-contours' : ''}`}
        onDragEnter={(event) => {
          const types = dragTypes(event.dataTransfer);
          if (resolveLinkDrop({ types, uriList: null, plain: null, html: null }).preventDefault) event.preventDefault();
          if (!hasFiles(event.dataTransfer)) return;
          dragDepth.current += 1;
          setFileDrag(true);
        }}
        onDragOver={(event) => {
          const decision = resolveLinkDrop({ types: dragTypes(event.dataTransfer), uriList: null, plain: null, html: null });
          if (!decision.preventDefault) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
        }}
        onDragLeave={() => {
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (dragDepth.current === 0) setFileDrag(false);
        }}
        onDrop={(event) => {
          const types = dragTypes(event.dataTransfer);
          const decision = resolveLinkDrop({
            types,
            uriList: event.dataTransfer.getData('text/uri-list'),
            plain: event.dataTransfer.getData('text/plain'),
            html: event.dataTransfer.getData('text/html'),
          });
          if (!decision.preventDefault) return;
          event.preventDefault();
          dragDepth.current = 0;
          setFileDrag(false);
          if (blockedRef.current) return;
          const origin = screenToFlowPosition({ x: event.clientX, y: event.clientY });
          if (types.includes('Files')) {
            void runIngest(origin, () => ingestFileList(event.dataTransfer.files, ingestOptions()));
            return;
          }
          const link = decision.website;
          if (!link || !websiteEditsAllowed(blockedRef.current)) return;
          const before = boardRef.current;
          const node = createWebsiteNode({ center: origin, url: link.url, title: link.title });
          publish(addNodes(before, [node]), before, 'save');
          replaceSelection([node.id]);
        }}
      >
        {atlasActive && board.ditherAtlas ? (
          <AtlasBoundary onUnavailable={blockAtlas}>
            <Suspense fallback={null}>
              <DitherAtlasLayer seed={board.ditherAtlas.seed} appearance={board.appearance} tuning={activeAtlasTuning} onUnavailable={blockAtlas} />
            </Suspense>
          </AtlasBoundary>
        ) : null}
        {contoursActive && board.topographicContours ? (
          <AtlasBoundary onUnavailable={blockContours}>
            <Suspense fallback={null}>
              <TopographicContoursLayer seed={board.topographicContours.seed} appearance={board.appearance} tuning={activeContoursTuning} onUnavailable={blockContours} />
            </Suspense>
          </AtlasBoundary>
        ) : null}
        {chromeHidden ? null : (
        <Toolbar
          title={board.title}
          status={status}
          tool={tool}
          appearance={board.appearance}
          canUndo={historyStamp >= 0 && historyRef.current.past.length > 0}
          canRedo={historyStamp >= 0 && historyRef.current.future.length > 0}
          canGroup={canGroup}
          canUngroup={canUngroup}
          onTitle={(title) => {
            if (blockedRef.current) return;
            const next = renameBoard(boardRef.current, title);
            if (next === boardRef.current) return;
            replaceBoard(next);
            queue.schedule(500);
          }}
          onNewNote={() => createNote(viewportCenter())}
          onNewScript={() => createScript(viewportCenter())}
          onTool={(next) => {
            frameRef.current = null;
            setDraft(null);
            setTool(next);
          }}
          penColor={penColor}
          penBrush={penBrush}
          onPenColor={setPenColor}
          onPenBrush={setPenBrush}
          onGroup={groupSelected}
          onUngroup={ungroupSelected}
          onZoom={stepZoom}
          onViewport={(viewport) => {
            const next = canonicalViewportUpdate(blockedRef.current, boardRef.current, viewport);
            if (!next) return;
            replaceBoard(next);
            queue.schedule(300);
          }}
          readOnly={readOnly}
          onAddImages={(files) => {
            if (blockedRef.current) return;
            const origin = pointerRef.current ?? viewportCenter();
            void runIngest(origin, () => ingestFileList(files, ingestOptions()));
          }}
          onAddFiles={(files) => {
            if (blockedRef.current) return;
            const origin = pointerRef.current ?? viewportCenter();
            void runIngest(origin, () => ingestFileList(files, ingestOptions()));
          }}
          onRecordVoice={() => {
            if (blockedRef.current || voiceOpen) return;
            setVoiceOpen(true);
          }}
          onAddWebsite={() => {
            if (!websiteEditsAllowed(blockedRef.current)) return;
            const active = document.activeElement;
            websiteReturn.current = active instanceof HTMLElement ? active : null;
            setWebsiteDialog({ mode: 'create', id: null, url: '', title: '' });
          }}
          onUndo={() => commands.current.undo()}
          onRedo={() => commands.current.redo()}
          onSearch={() => {
            setViewsOpen(false);
            setSearchOpen(true);
          }}
          onToggleViews={() => {
            setSearchOpen(false);
            setViewsOpen((open) => !open);
          }}
          viewsOpen={viewsOpen}
          onAppearance={() => {
            if (blockedRef.current) return;
            const next = setAppearance(boardRef.current, boardRef.current.appearance === 'dark' ? 'light' : 'dark');
            if (next === boardRef.current) return;
            replaceBoard(next);
            queue.schedule(300);
          }}
          trailing={
            <ProjectMenu
              open={projectOpen}
              usage={usage}
              estimate={estimate}
              persisted={persisted}
              pattern={board.backgroundPattern}
              atlasBlocked={atlasBlocked}
              contoursBlocked={contoursBlocked}
              rendererVersion={board.ditherAtlas?.rendererVersion ?? null}
              optimizeImages={optimizeImages}
              physicsEnabled={physicsIsEnabled(board)}
              experiments={experiments}
              onExperiment={(id: Experiment, enabled: boolean) => {
                const next: Experiments = { ...experiments, [id]: enabled };
                setExperiments(next);
                writeExperiments(browserStorage(), next);
              }}
              readOnly={readOnly}
              aiAccess={<AiAccessSection access={aiAccess} readOnly={readOnly} />}
              onPhysicsEnabled={(enabled) => {
                const next = applyPhysicsPreference(blockedRef.current, boardRef.current, enabled);
                if (next === boardRef.current) return;
                replaceBoard(next);
                queue.schedule(300);
              }}
              onOptimizeImages={(enabled) => {
                setOptimizeImages(enabled);
                writeOptimizeImages(browserStorage(), enabled);
                if (!enabled) {
                  optimizerRef.current?.dispose();
                  optimizerRef.current = null;
                }
              }}
              onTune={() => { setProjectOpen(false); setContoursLabOpen(false); setAtlasLabOpen(true); }}
              onTuneContours={() => { setProjectOpen(false); setAtlasLabOpen(false); setContoursLabOpen(true); }}
              onUpgrade={() => {
                if (blockedRef.current) return;
                const next = upgradeAtlasRenderer(boardRef.current);
                if (next === boardRef.current) return;
                replaceBoard(next);
                queue.schedule(300);
                setAtlasTuning(defaultsForAtlasVersion(3));
                setAtlasPreview('experimental');
                setProjectOpen(false);
              }}
              onPattern={(pattern) => {
                if (blockedRef.current) return;
                setAtlasBlocked(false);
                setContoursBlocked(false);
                const next = setBackgroundPattern(boardRef.current, pattern);
                if (next === boardRef.current) return;
                replaceBoard(next);
                queue.schedule(300);
              }}
              onPlayground={() => {
                if (scriptEditorIdRef.current) {
                  setNotice({ text: 'Close the script editor before opening Script Playground.', source: 'ingest', ephemeral: true });
                  return;
                }
                const active = document.activeElement;
                playgroundReturn.current = active instanceof HTMLElement ? active : null;
                setProjectOpen(false);
                void ensureScriptManager().then(() => setPlaygroundOpen(true));
              }}
              onShortcuts={() => {
                setProjectOpen(false);
                setShortcutsOpen(true);
              }}
              onToggle={() => {
                setProjectOpen((open) => {
                  const next = !open;
                  if (next) void refreshStorage();
                  return next;
                });
              }}
              onExport={() => void stageExport(false)}
              onExportNew={() => void stageExport(true)}
              onImport={(file) => void stageImport(file)}
              onBlank={() => setConfirming({ kind: 'blank' })}
              onClear={() => setConfirming({ kind: 'clear' })}
              onPersist={() => {
                const storage = navigator.storage;
                if (!storage?.persist) {
                  setPersisted(null);
                  return;
                }
                void storage.persist().then((granted) => setPersisted(granted));
              }}
            />
          }
        />
        )}
        {atlasBlocked && board.backgroundPattern === 'dither-atlas' ? (
          <div className="banner" role="status">
            <p>Dither Atlas unavailable on this device. Showing Dots.</p>
          </div>
        ) : null}
        {contoursBlocked && board.backgroundPattern === 'topographic-contours' ? (
          <div className="banner" role="status">
            <p>Topographic Contours unavailable on this device. Showing Dots.</p>
          </div>
        ) : null}
        {readOnly ? (
          <div className="banner" role="status">
            <p>{notice?.text || 'This board is open in another tab. You can inspect it and download a recovery ZIP. Reload before editing.'}</p>
            <button
              type="button"
              onClick={() => {
                void downloadRecovery();
              }}
            >
              Download recovery ZIP
            </button>
            <button
              type="button"
              onClick={() => {
                if (queue.hasUnpersisted()) setConfirming({ kind: 'reload' });
                else window.location.reload();
              }}
            >
              Reload
            </button>
          </div>
        ) : null}
        {confirming ? (
          <div
            className="banner confirm-banner"
            role="alertdialog"
            aria-label="Confirm project change"
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return;
              event.preventDefault();
              event.stopPropagation();
              setConfirming(null);
            }}
          >
            <p>
              {confirming.kind === 'mirrors'
                ? `This note has ${confirming.outside} live ${confirming.outside === 1 ? 'mirror' : 'mirrors'}. What should happen to them?`
                : confirming.kind === 'delete-contents'
                ? `Delete "${confirming.label}" and its ${confirming.count} notes/images? Connected links will also be removed.`
                : confirming.kind === 'reload'
                  ? 'Reload will discard open edits that are not in the saved board. Download a recovery ZIP first if you need them.'
                  : confirming.kind === 'export'
                ? `${confirming.summary} External image addresses are not downloaded and may change later.${confirming.unsaved ? ' Some edits are not in IndexedDB yet; this archive uses the open board.' : ''}`
                : confirming.kind === 'import'
                  ? confirming.summary
                  : confirming.kind === 'exported-clear'
                    ? 'The download was started. The browser cannot confirm that the file was kept. Clear the current board only if you have the archive.'
                    : confirming.kind === 'clear'
                      ? 'This removes the canvas board and its embedded images from this site. It does not clear other data stored for raais.github.io.'
                      : 'Replace this board with an empty one? Notes, groups, links, and embedded images will be removed.'}
            </p>
            <button
              type="button"
              onClick={() => {
                if (confirming.kind === 'mirrors') {
                  const before = boardRef.current;
                  const result = confirming.scope === 'contents'
                    ? applyContentDeletion(before, confirming.ids[0] ?? '', 'keep')
                    : deleteSelection(keepLinkedMirrors(before, selectionRemovalIds(before, confirming.ids)), confirming.ids);
                  setConfirming(null);
                  if (result.board === before) return;
                  publish(result.board, before, 'save');
                  replaceSelection([]);
                  setUrlEpoch((value) => value + 1);
                } else if (confirming.kind === 'delete-contents') {
                  const before = boardRef.current;
                  const plan = mirrorDeletePlan(before, contentRemovalIds(before, confirming.groupId));
                  if (plan.kind === 'choose') {
                    setConfirming({ kind: 'mirrors', scope: 'contents', ids: [confirming.groupId], outside: plan.outside, title: plan.title });
                    return;
                  }
                  const next = deleteGroupContents(before, confirming.groupId);
                  setConfirming(null);
                  if (next === before) return;
                  publish(next, before, 'save');
                  replaceSelection([]);
                  setUrlEpoch((value) => value + 1);
                } else if (confirming.kind === 'reload') {
                  leavingRef.current = true;
                  window.location.reload();
                }
                else if (confirming.kind === 'export') void runExport();
                else if (confirming.kind === 'import') {
                  const imported = confirming.board;
                  void replaceActive(imported, confirming.assets).then(() => {
                    // The archive it came from is already a backup.
                    if (boardRef.current.id === imported.id) recordExport(browserStorage(), imported.id, Date.now());
                  });
                }
                else if (confirming.kind === 'exported-clear') {
                  const exported = exportHold.current;
                  if (!exported || !exportedBoardIsCurrent(exported.key, boardRef.current)) {
                    setNotice({ text: 'The board changed after that export. Export it again before clearing.', source: 'ingest' });
                    setConfirming(null);
                    return;
                  }
                  void replaceActive(createEmptyBoard(undefined, boardRef.current.appearance), []);
                } else if (confirming.kind === 'blank' || confirming.kind === 'clear') {
                  void replaceActive(createEmptyBoard(undefined, boardRef.current.appearance), []);
                }
              }}
            >
              {confirming.kind === 'mirrors' ? 'Keep linked mirrors' : confirming.kind === 'export' ? 'Download' : confirming.kind === 'delete-contents' ? 'Delete' : confirming.kind === 'reload' ? 'Reload anyway' : 'Continue'}
            </button>
            {confirming.kind === 'mirrors' ? (
              <button
                type="button"
                onClick={() => {
                  const before = boardRef.current;
                  const result = confirming.scope === 'contents'
                    ? applyContentDeletion(before, confirming.ids[0] ?? '', 'everywhere')
                    : deleteSelection(before, [...new Set([...confirming.ids, ...expandDeletedMirrors(before, selectionRemovalIds(before, confirming.ids))])]);
                  setConfirming(null);
                  if (result.board === before) return;
                  publish(result.board, before, 'save');
                  replaceSelection([]);
                  setUrlEpoch((value) => value + 1);
                }}
              >
                Delete everywhere
              </button>
            ) : null}
            <button type="button" onClick={() => setConfirming(null)}>
              Cancel
            </button>
          </div>
        ) : null}
        {chromeHidden ? null : (
        <SelectionBar
          canGroup={canGroup}
          canUngroup={canUngroup}
          canDetach={canDetach}
          groups={groupTargets}
          onGroup={groupSelected}
          onUngroup={ungroupSelected}
          onDetach={() => {
            const before = boardRef.current;
            const next = detachNodes(before, selectedRef.current);
            if (next === before) return;
            publish(next, before, 'save');
          }}
          onAddTo={(groupId) => {
            const before = boardRef.current;
            const result = moveToGroup(before, moveTargets(before, selectedRef.current).ids, groupId);
            if ('error' in result) {
              setNotice({ text: result.error, source: 'ingest' });
              return;
            }
            publish(result.board, before, 'save');
          }}
        />
        )}
        {notice ? (
          <div className={notice.ephemeral ? 'banner is-summary' : 'banner'} role="alert">
            <p>{notice.text}{canRetrySave ? ' Your changes are still open here, and canvas keeps trying to save them.' : ''}</p>
            {canRetrySave ? (
              <button type="button" onClick={() => queue.retryNow()}>
                Try again
              </button>
            ) : null}
            <button type="button" onClick={() => setNotice(null)}>
              Dismiss
            </button>
          </div>
        ) : null}
        {fileDrag ? <div className="drop-overlay" /> : null}
        {tool === 'pen' || tool === 'eraser' ? (
          <DrawingOverlay
            mode={tool}
            color={penColor}
            brush={penBrush}
            screenWidth={penScreenPx(penBrush)}
            appearance={board.appearance}
            sessionId={board.id}
            readOnly={readOnly}
            getViewport={() => flowRef.current.getViewport()}
            screenToFlow={(point) => flowRef.current.screenToFlowPosition(point)}
            setViewport={(viewport) => {
              void flowRef.current.setViewport(viewport);
            }}
            nodes={() => boardRef.current.nodes}
            onActive={(active) => {
              inkGestureRef.current = active;
            }}
            onCommit={commitDrawing}
            onErase={commitErasure}
          />
        ) : null}
        {searchOpen ? (
          <SearchPalette
            query={searchQuery}
            results={searchOutcome.results}
            notice={searchOutcome.notice}
            dateLabel={searchOutcome.dateLabel}
            xray={xrayEnabled}
            showConnections={xrayConnections}
            onQuery={setSearchQuery}
            onXray={setXrayEnabled}
            onShowConnections={setXrayConnections}
            onJump={jumpToResult}
            onClose={closeSearch}
          />
        ) : null}
        {ingredient ? (
          <AlchemyPanel source={ingredient} onUse={applyAlchemy} onClose={() => setAlchemyId(null)} link={alchemyLink} onLink={setAlchemyLink} />
        ) : null}
        {changingSource && stepBeingChanged?.kind === 'step' ? (
          <AlchemyPanel key={stepBeingChanged.id} source={changingSource} step={{ functionId: stepBeingChanged.functionId, option: stepBeingChanged.option ?? '', connected: changingSource.id !== stepBeingChanged.id }} onUse={applyAlchemy} onClose={() => setChangingStep(null)} link={alchemyLink} onLink={setAlchemyLink} />
        ) : null}
        {!searchOpen && xrayLens ? (
          <XrayStatusChip query={searchQuery} count={xrayScene.matchCount} onEdit={() => setSearchOpen(true)} onExit={() => setXrayEnabled(false)} />
        ) : null}
        {shortcutsOpen ? <ShortcutsOverlay onClose={() => setShortcutsOpen(false)} /> : null}
        {playgroundOpen && scriptManager.current ? (
          <Suspense fallback={<div className="script-layer"><div className="script-playground" role="dialog" aria-label="Opening Script Playground"><p className="script-help">Opening Script Playground…</p></div></div>}>
            <ScriptPlayground
              readOnly={readOnly}
              runner={scriptManager.current.runner}
              runJob={(job) => scriptManager.current!.runPlayground(job)}
              registerFlush={(flush) => { playgroundFlushRef.current = flush; }}
              onRunningChange={(running) => { playgroundRunningRef.current = running; }}
              onClose={() => {
                playgroundFlushRef.current?.();
                playgroundRunningRef.current = false;
                setPlaygroundOpen(false);
                playgroundReturn.current?.focus();
                playgroundReturn.current = null;
              }}
            />
          </Suspense>
        ) : playgroundOpen ? (
          <div className="script-layer"><div className="script-playground" role="dialog" aria-label="Opening Script Playground"><p className="script-help">Opening Script Playground…</p></div></div>
        ) : null}
        {scriptEditorId && scriptManager.current ? (
          <Suspense fallback={<div className="script-layer"><div className="script-playground" role="dialog" aria-label="Opening script editor"><p className="script-help">Opening script editor…</p></div></div>}>
            {(() => {
              const node = board.nodes.find((entry) => entry.id === scriptEditorId);
              const manager = scriptManager.current;
              if (!node || node.kind !== 'script' || !manager) return null;
              return (
                <ScriptNodeEditor
                  node={node}
                  readOnly={readOnly}
                  runner={manager.runner}
                  result={manager.currentResult(node)}
                  registerFlush={(flush) => { scriptFlushRef.current = flush; }}
                  onDirtyChange={(dirty) => { scriptEditorDirtyRef.current = dirty; }}
                  onRunningChange={(running) => { scriptRunningRef.current = running; }}
                  onApply={(draft) => {
                    if (blockedRef.current) return { ok: false, message: 'This tab is read-only and cannot save the script.' };
                    const current = boardRef.current.nodes.find((entry) => entry.id === node.id);
                    if (!current || current.kind !== 'script') return { ok: false, message: 'This script is no longer on the board.' };
                    if (current.title !== node.title || !sameExecutable(current, node)) return { ok: false, message: 'This script changed on the board. Reload or copy the draft.' };
                    const before = boardRef.current;
                    const next = updateScript(before, node.id, draft);
                    if ('error' in next) return { ok: false, message: next.error };
                    if (next !== before) publish(next, before, 'save');
                    if (!sameExecutable(current, draft)) manager.noteExecutableChange(node.id, draft);
                    return { ok: true };
                  }}
                  onRun={async (draft) => {
                    const current = boardRef.current.nodes.find((entry) => entry.id === node.id);
                    if (!current || current.kind !== 'script') return { error: 'This script is no longer on the board.' };
                    const outcome = await manager.runNode({ ...current, ...draft });
                    if ('busy' in outcome) return { error: outcome.message };
                    if ('error' in outcome) return outcome;
                    return outcome;
                  }}
                  onStop={() => manager.stop(node.id)}
                  onMaterialize={() => {
                    if (blockedRef.current) return;
                    const current = boardRef.current.nodes.find((entry) => entry.id === node.id);
                    if (!current || current.kind !== 'script') return;
                    const made = materializeResult(manager.currentResult(current));
                    if ('error' in made) {
                      setNotice({ text: made.error, source: 'ingest', ephemeral: true });
                      return;
                    }
                    const before = boardRef.current;
                    const place = placeBeside(before, current.id, { width: 240, height: 140 });
                    const note = createTextNode(place, made.text, undefined, { presentation: made.presentation, codeLanguage: made.codeLanguage, language: made.language });
                    const placed = { ...note, x: Math.round(place.x - 120), y: Math.round(place.y - 70) };
                    publish(addNodes(before, [placed]), before, 'save');
                    replaceSelection([placed.id]);
                  }}
                  onClose={() => {
                    manager.stop(node.id);
                    scriptEditorDirtyRef.current = false;
                    scriptRunningRef.current = false;
                    setScriptEditorId(null);
                  }}
                />
              );
            })()}
          </Suspense>
        ) : scriptEditorId ? (
          <div className="script-layer"><div className="script-playground" role="dialog" aria-label="Opening script editor"><p className="script-help">Opening script editor…</p></div></div>
        ) : null}
        {viewsOpen && !chromeHidden ? (
          <SavedViewsPanel
            views={board.savedViews}
            readOnly={readOnly}
            onClose={() => setViewsOpen(false)}
            onSave={saveCurrentView}
            onRecall={recallSavedView}
            onRename={(id, name) => commitMetadata(editSavedView(blockedRef.current, boardRef.current, { type: 'rename', id, name }))}
            onUpdate={(id) => commitMetadata(editSavedView(blockedRef.current, boardRef.current, { type: 'update', id, viewport: flowRef.current.getViewport() }))}
            onDelete={(id) => commitMetadata(editSavedView(blockedRef.current, boardRef.current, { type: 'delete', id }))}
          />
        ) : null}
        <ReactFlow
          nodes={nodes}
          edges={edges}
          onlyRenderVisibleElements
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          defaultViewport={initialViewport.current}
          onNodesChange={onNodesChangeStable}
          onEdgesChange={onEdgesChangeStable}
          onMove={onMoveStable}
          onMoveEnd={onMoveEndStable}
          onPointerMove={onPointerMoveStable}
          onPointerDown={(event) => {
            shiftRef.current = nextShiftHeld(shiftRef.current, { pointer: event.shiftKey });
            if (toolRef.current !== 'frame') return;
            if (!(event.target instanceof Element) || !event.target.classList.contains('react-flow__pane')) return;
            frameRef.current = screenToFlowPosition({ x: event.clientX, y: event.clientY });
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerUp={(event) => {
            if (!frameRef.current) return;
            finishFrame(screenToFlowPosition({ x: event.clientX, y: event.clientY }));
          }}
          onDoubleClick={(event) => {
            if (toolRef.current !== 'select') return;
            if (!(event.target instanceof Element) || !event.target.classList.contains('react-flow__pane')) return;
            createNote(screenToFlowPosition({ x: event.clientX, y: event.clientY }));
          }}
          onConnect={onConnectStable}
          isValidConnection={isValidConnectionStable}
          onBeforeDelete={onBeforeDeleteStable}
          onSelectionChange={onSelectionChangeStable}
          minZoom={0.1}
          maxZoom={6}
          zoomOnDoubleClick={false}
          zoomOnScroll
          zoomOnPinch
          panOnDrag={tool === 'select'}
          nodesDraggable={tool === 'select'}
          nodesConnectable={tool === 'select'}
          panOnScroll={false}
          selectionOnDrag={false}
          selectionKeyCode={FLOW_SELECTION_KEY}
          multiSelectionKeyCode={[...FLOW_MULTI_SELECTION_KEYS]}
          panActivationKeyCode="Space"
          deleteKeyCode={pdfNodeId ? null : ['Backspace', 'Delete']}
          connectOnClick={false}
          connectionMode={ConnectionMode.Loose}
          elementsSelectable
          elevateNodesOnSelect={false}
          colorMode={board.appearance}
          proOptions={{ hideAttribution: true }}
          fitView={false}
          defaultEdgeOptions={DEFAULT_EDGE_OPTIONS}
        >
          {board.backgroundPattern === 'blank' || atlasActive || contoursActive ? null : (
            <Background variant={board.backgroundPattern === 'grid' ? BackgroundVariant.Lines : board.backgroundPattern === 'cross' ? BackgroundVariant.Cross : BackgroundVariant.Dots} gap={20} size={1.4} color={board.appearance === 'light' ? '#d2c9be' : '#3c4652'} />
          )}
          {draft ? (
            <ViewportPortal>
              <div
                className="frame-draft"
                style={{ left: draft.x, top: draft.y, width: draft.width, height: draft.height }}
              />
            </ViewportPortal>
          ) : null}
        </ReactFlow>
        {chromeHidden || !contoursLabOpen || board.backgroundPattern !== 'topographic-contours' || contoursBlocked ? null : (
          <ContoursTuningPanel
            tuning={contoursTuning}
            preview={contoursPreview}
            seed={board.topographicContours?.seed ?? 0}
            title={board.title}
            zoom={board.viewport.zoom}
            onChange={(next) => setContoursTuning(clampContoursTuning(next))}
            onPreview={setContoursPreview}
            onReset={() => { setContoursTuning(CONTOURS_V1_DEFAULTS); setContoursPreview('experimental'); }}
            onClose={() => setContoursLabOpen(false)}
          />
        )}
        {chromeHidden || !ATLAS_LAB_ENABLED || !atlasLabOpen || board.backgroundPattern !== 'dither-atlas' ? null : (
          <AtlasTuningPanel
            tuning={atlasTuning}
            preview={atlasPreview}
            seed={board.ditherAtlas?.seed ?? 0}
            title={board.title}
            zoom={board.viewport.zoom}
            rendererVersion={atlasVersion}
            onChange={(next) => setAtlasTuning(clampAtlasTuning(next, defaultsForAtlasVersion(atlasVersion)))}
            onPreview={setAtlasPreview}
            onReset={() => { setAtlasTuning(defaultsForAtlasVersion(atlasVersion)); setAtlasPreview('experimental'); }}
            onClose={() => setAtlasLabOpen(false)}
          />
        )}
        {chromeHidden ? null : <Coordinates ref={coordinatesRef} selection={selectionLabel} />}
        <PwaUpdateNotice prepareUpdate={preparePwaUpdate}>
          {reminder && !readOnly ? (
            <aside className="pwa-notice nodrag nopan" role="status" aria-label="Backup reminder">
              <p>
                <strong>Time for a backup</strong>{' '}
                {reminder.days === null
                  ? 'This browser has no record of exporting this board.'
                  : `You last exported this board ${reminder.days} days ago.`}
              </p>
              <small>The board lives only in this browser. An exported ZIP is your spare copy.</small>
              <div>
                <button type="button" onClick={() => void stageExport(false)}>Export</button>
                <button
                  type="button"
                  onClick={() => {
                    snoozeBackupReminder(browserStorage(), boardRef.current.id, Date.now());
                    setReminder(null);
                  }}
                >
                  Later
                </button>
              </div>
            </aside>
          ) : null}
        </PwaUpdateNotice>
        {pdfNodeId ? (
          <Suspense fallback={<div className="pdf-layer"><div className="pdf-viewer" role="dialog" aria-label="Opening PDF"><p className="pdf-note">Opening PDF…</p></div></div>}>
            <PdfViewer
              key={pdfNodeId}
              memoryKey={pdfNodeId}
              filename={(() => {
                const node = board.nodes.find((entry) => entry.id === pdfNodeId);
                return node?.kind === 'file' ? node.filename : 'PDF';
              })()}
              blob={(() => {
                const node = board.nodes.find((entry) => entry.id === pdfNodeId);
                if (!node || node.kind !== 'file') return null;
                return libraryRef.current.get(node.assetId)?.blob ?? null;
              })()}
              onClose={() => {
                setPdfNodeId(null);
                const back = pdfReturnFocus.current;
                pdfReturnFocus.current = null;
                requestAnimationFrame(() => back?.focus());
              }}
              onDownload={() => actions.downloadFile(pdfNodeId)}
            />
          </Suspense>
        ) : null}
        {suitcaseId ? (
          <SuitcaseExplorer
            filename={(() => {
              const node = board.nodes.find((entry) => entry.id === suitcaseId);
              return node?.kind === 'suitcase' ? node.filename : 'ZIP';
            })()}
            byteSize={(() => {
              const node = board.nodes.find((entry) => entry.id === suitcaseId);
              return node?.kind === 'suitcase' ? libraryRef.current.get(node.assetId)?.byteSize : undefined;
            })()}
            listing={suitcaseListing}
            loading={suitcaseLoading}
            readOnly={readOnly}
            busy={suitcaseBusy}
            error={suitcaseError}
            onClose={closeSuitcase}
            onDownload={() => actions.downloadSuitcase(suitcaseId)}
            onUnpack={(paths, group) => { void unpackSuitcase(paths, group); }}
          />
        ) : null}
        {voiceOpen ? (
          <VoiceRecorderDialog
            onCancel={() => setVoiceOpen(false)}
            onSave={(recording) => saveVoice(recording)}
          />
        ) : null}
        {websiteDialog ? (
          <WebsiteDialog
            key={`${websiteDialog.mode}:${websiteDialog.id ?? 'new'}`}
            mode={websiteDialog.mode}
            initialUrl={websiteDialog.url}
            initialTitle={websiteDialog.title}
            readOnly={!websiteEditsAllowed(readOnly)}
            onCancel={() => {
              setWebsiteDialog(null);
              websiteReturn.current?.focus();
            }}
            onSubmit={(url, title) => {
              if (!websiteEditsAllowed(blockedRef.current)) return;
              const before = boardRef.current;
              if (websiteDialog.mode === 'create') {
                const node = createWebsiteNode({ center: viewportCenter(), url, title });
                publish(addNodes(before, [node]), before, 'save');
                replaceSelection([node.id]);
              } else if (websiteDialog.id) {
                const current = before.nodes.find((entry) => entry.id === websiteDialog.id);
                if (!current || current.kind !== 'website') {
                  setWebsiteDialog(null);
                  return;
                }
                const next = updateWebsite(before, websiteDialog.id, { url, title });
                if (next !== before) publish(next, before, 'save');
              }
              setWebsiteDialog(null);
              websiteReturn.current?.focus();
            }}
          />
        ) : null}
        {passwordPrompt ? (
          <PasswordDialog
            mode={passwordPrompt.mode}
            busy={passwordBusy}
            error={passwordError}
            onCancel={() => {
              if (passwordBusy) return;
              setPasswordPrompt(null);
              setPasswordError('');
            }}
            onSubmit={(password, confirm) => {
              void submitPassword(password, confirm);
            }}
          />
        ) : null}
        <button
          type="button"
          className="focus-toggle"
          aria-label={chromeHidden ? 'Show interface' : 'Hide interface'}
          title={chromeHidden ? 'Show interface' : 'Hide interface'}
          onClick={() => {
            setChromeHidden((hidden) => {
              if (!hidden) setProjectOpen(false);
              return !hidden;
            });
          }}
        >
          {chromeHidden ? <Eye size={16} strokeWidth={1.75} /> : <EyeOff size={16} strokeWidth={1.75} />}
        </button>
      </div>
    </ExperimentProvider>
    </BoardActionsProvider>
    </NodeClockProvider>
  );
}

function selectionReadout(board: Board, ids: readonly string[]): string | null {
  if (ids.length !== 1) return null;
  const node = board.nodes.find((entry) => entry.id === ids[0]);
  if (!node) return null;
  const world = worldTopLeft(board.nodes, node);
  return `Selected  X: ${Math.round(world.x)}  Y: ${Math.round(world.y)}`;
}

function paneSize(): { width: number; height: number } {
  const pane = document.querySelector('.react-flow');
  return pane instanceof HTMLElement
    ? { width: pane.clientWidth, height: pane.clientHeight }
    : { width: window.innerWidth, height: window.innerHeight };
}

function asHandle(value: string | null | undefined): HandleSide {
  if (value === 'top' || value === 'right' || value === 'bottom' || value === 'left') return value;
  return 'right';
}

function missingAssetMessage(board: Board, missing: readonly string[]): string {
  if (board.nodes.some((node) => node.kind === 'voice' && missing.includes(node.assetId))) {
    return 'A voice note recording is missing, so the archive was not created.';
  }
  if (board.nodes.some((node) => node.kind === 'suitcase' && missing.includes(node.assetId))) {
    return 'A ZIP suitcase is missing, so the archive was not created.';
  }
  const file = board.nodes.some((node) => node.kind === 'file' && missing.includes(node.assetId));
  return file
    ? 'An attached file is missing, so the archive was not created.'
    : 'An embedded image is missing, so the archive was not created.';
}

function dragTypes(data: DataTransfer | null): string[] {
  return data ? Array.from(data.types) : [];
}

function hasFiles(data: DataTransfer | null): boolean {
  return dragTypes(data).includes('Files');
}

function browserStorage(): Storage | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}
