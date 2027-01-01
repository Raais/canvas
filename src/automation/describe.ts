import { NO_RESULTS, type StepResults } from '../alchemy/run-steps';
import { stepTitle } from '../alchemy/steps';
import { findNode, isContentNode, worldBounds } from '../domain/geometry';
import { noteTitle } from '../domain/search';
import { scriptDisplayTitle } from '../domain/script';
import type { Board, BoardEdge, BoardNode } from '../domain/types';

export const DEFAULT_TEXT_LIMIT = 2000;

export type NodeDescription = Record<string, unknown> & { id: string; kind: BoardNode['kind'] };

export function describeNode(board: Board, node: BoardNode, textLimit: number, results: StepResults = NO_RESULTS, detail = false): NodeDescription {
  const base = {
    id: node.id,
    kind: node.kind,
    ...worldBounds(board.nodes, node),
    ...(isContentNode(node) && node.parentId ? { group: node.parentId } : {}),
  };
  switch (node.kind) {
    case 'text':
      // Neither the text nor the encrypted payload leaves the page, even while the note is unlocked.
      if (node.protection) return { ...base, locked: true };
      return {
        ...base,
        text: node.text.slice(0, textLimit),
        ...(node.text.length > textLimit ? { textLength: node.text.length } : {}),
        presentation: node.presentation ?? 'text',
        ...(node.codeLanguage ? { codeLanguage: node.codeLanguage } : {}),
        ...(node.backgroundTone ? { background: node.backgroundTone } : {}),
        ...(node.textTone ? { textTone: node.textTone } : {}),
      };
    case 'mirror':
      return { ...base, mirrorOf: node.sourceId };
    case 'step': {
      const result = results.get(node.id);
      return {
        ...base,
        function: node.functionId,
        input: node.inputId ?? null,
        ...(node.option ? { option: node.option } : {}),
        ...(result?.ok ? { result: result.text.slice(0, textLimit), ...(result.text.length > textLimit ? { resultLength: result.text.length } : {}) } : {}),
        ...(result && !result.ok ? (result.pending ? { pending: true } : { problem: result.error }) : {}),
      };
    }
    case 'group':
      return { ...base, label: node.label, ...(node.backgroundTone ? { background: node.backgroundTone } : {}) };
    case 'website':
      return { ...base, url: node.url, title: node.title };
    case 'image':
      return { ...base, mode: node.mode, rotation: node.rotation ?? 0, ...(node.flipX ? { flipX: true } : {}), ...(node.flipY ? { flipY: true } : {}), ...(node.source.type === 'external' ? { url: node.source.url } : {}) };
    case 'file':
    case 'suitcase':
      return { ...base, filename: node.filename };
    case 'voice':
      return { ...base, title: node.title, durationMs: node.durationMs };
    case 'drawing':
      return { ...base, color: node.color, brush: node.brush };
    case 'script': {
      const source = node.source.slice(0, textLimit);
      return {
        ...base,
        title: scriptDisplayTitle(node.title),
        language: node.language,
        source,
        ...(node.source.length > textLimit ? { sourceLength: node.source.length } : {}),
        inputLength: node.inputText.length,
        ...(detail ? { inputText: node.inputText.slice(0, textLimit), ...(node.inputText.length > textLimit ? { inputTruncated: true } : {}) } : {}),
        ...(node.backgroundTone ? { background: node.backgroundTone } : {}),
        ...(node.textTone ? { textTone: node.textTone } : {}),
      };
    }
  }
}

export function describeLink(edge: BoardEdge): Record<string, unknown> & { id: string } {
  return {
    id: edge.id,
    from: edge.sourceId,
    to: edge.targetId,
    fromSide: edge.sourceHandle,
    toSide: edge.targetHandle,
    style: edge.style ?? 'solid',
    ...(edge.label ? { label: edge.label } : {}),
  };
}

/** A short name for lists and warnings. */
export function nodeTitle(board: Board, node: BoardNode): string {
  switch (node.kind) {
    case 'text':
      return node.protection ? 'Locked note' : noteTitle(node.text);
    case 'mirror': {
      const source = findNode(board, node.sourceId);
      return source ? nodeTitle(board, source) : 'Mirror';
    }
    case 'step':
      return stepTitle(node);
    case 'group':
      return node.label.trim() || 'Untitled group';
    case 'file':
    case 'suitcase':
      return node.filename;
    case 'website':
    case 'voice':
      return node.title;
    case 'image':
      return 'Image';
    case 'drawing':
      return 'Drawing';
    case 'script':
      return scriptDisplayTitle(node.title);
  }
}
