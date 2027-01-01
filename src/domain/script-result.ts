import { TEXT_IMPORT_LIMIT } from './files';
import { formatResultCopy, resultIsCompleteJson } from '../script-runtime/copy';
import type { EncodedValue, RunResult } from '../script-runtime/protocol';
import { utf8Bytes } from '../script-runtime/utf8';

export type MaterializedResult = {
  text: string;
  presentation: 'text' | 'code';
  codeLanguage?: 'json';
  language?: string;
};

export function materializeProblem(result: RunResult | null): string | null {
  if (!result) return 'Run the script before creating a result note.';
  if (result.kind !== 'success') return 'Only a successful complete result can become a note.';
  if (!canMaterialize(result.value)) return 'This result cannot become a note because it is incomplete or unsupported.';
  const formatted = formatMaterialized(result.value);
  if (formatted.text.length > 2_000_000 || utf8Bytes(formatted.text) > TEXT_IMPORT_LIMIT) {
    return 'This result is larger than a text note can store.';
  }
  return null;
}

export function materializeResult(result: RunResult | null): MaterializedResult | { error: string } {
  const problem = materializeProblem(result);
  if (problem || !result || result.kind !== 'success') return { error: problem ?? 'Only a successful complete result can become a note.' };
  return formatMaterialized(result.value);
}

function canMaterialize(value: EncodedValue): boolean {
  if (value.truncated) return false;
  if (value.tag === 'string') return typeof value.value === 'string';
  return resultIsCompleteJson(value);
}

function formatMaterialized(value: EncodedValue): MaterializedResult {
  if (value.tag === 'string' && typeof value.value === 'string') {
    return { text: value.value, presentation: 'text' };
  }
  const formatted = formatResultCopy(value);
  return { text: formatted.text, presentation: 'code', codeLanguage: 'json', language: 'JSON' };
}
