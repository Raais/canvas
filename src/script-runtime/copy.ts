import { LIMITS } from './limits';
import type { ConsoleEntry, EncodedValue } from './protocol';
import { clipToLimits } from './utf8';

export function resultIsCompleteJson(value: EncodedValue): boolean {
  if (value.truncated) return false;
  switch (value.tag) {
    case 'null':
    case 'boolean':
    case 'string':
      return true;
    case 'number':
      return value.text === undefined;
    case 'array':
      return Array.isArray(value.value) && value.value.every((item) => resultIsCompleteJson(item as EncodedValue));
    case 'object':
      return Array.isArray(value.value) && value.value.every((entry) => Array.isArray(entry) && resultIsCompleteJson(entry[1] as EncodedValue));
    default:
      return false;
  }
}

function toJson(value: EncodedValue): unknown {
  switch (value.tag) {
    case 'null':
      return null;
    case 'boolean':
    case 'string':
      return value.value;
    case 'number':
      return value.value;
    case 'array':
      return (value.value as EncodedValue[]).map(toJson);
    case 'object':
      return Object.fromEntries((value.value as Array<[string, EncodedValue]>).map(([key, item]) => [key, toJson(item)]));
    default:
      return undefined;
  }
}

export function formatResultCopy(value: EncodedValue): { text: string; mode: 'json' | 'string' | 'preview' } {
  if (value.tag === 'string' && typeof value.value === 'string' && value.truncated !== true) {
    return { text: value.value, mode: 'string' };
  }
  if (resultIsCompleteJson(value)) {
    return { text: JSON.stringify(toJson(value), null, 2), mode: 'json' };
  }
  return { text: JSON.stringify(value, null, 2), mode: 'preview' };
}

export function formatConsoleCopy(entries: ConsoleEntry[], truncated: boolean): string {
  const lines = entries.map((entry) => `${entry.level}: ${entry.text}`);
  if (truncated) lines.push('[console truncated]');
  return lines.join('\n');
}

export function formatEncodedPreview(value: EncodedValue): string {
  switch (value.tag) {
    case 'undefined':
      return 'undefined';
    case 'null':
      return 'null';
    case 'boolean':
      return value.value ? 'true' : 'false';
    case 'number':
      return value.text ?? String(value.value);
    case 'string': {
      const text = typeof value.value === 'string' ? value.value : '';
      if (text.length > LIMITS.inspectStringChars) {
        return `${JSON.stringify(clipToLimits(text, LIMITS.inspectStringChars, LIMITS.inspectStringChars * 3))}…`;
      }
      return JSON.stringify(text);
    }
    case 'bigint':
      return `${value.text}n`;
    case 'cycle':
      return '[cycle]';
    case 'accessor':
      return '[accessor]';
    case 'truncated':
      return `[truncated: ${value.text ?? 'preview'}]`;
    case 'unsupported':
      return `[unsupported: ${value.text ?? 'value'}]`;
    case 'array':
      return `Array(${Array.isArray(value.value) ? value.value.length : 0})${value.truncated ? ' truncated' : ''}`;
    case 'object':
      return `Object(${Array.isArray(value.value) ? value.value.length : 0})${value.truncated ? ' truncated' : ''}`;
    default:
      return value.tag;
  }
}
