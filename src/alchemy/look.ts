import { classifyPlainText } from '../domain/code';
import type { CodeLanguage, NotePresentation, TextNode } from '../domain/types';
import type { ResultFormat } from './functions';

/** How a note shows its text. */
export type Look = { presentation: NotePresentation; language?: string; codeLanguage?: CodeLanguage };

export function lookOfNote(note: TextNode): Look {
  return {
    presentation: note.presentation ?? 'text',
    ...(note.language ? { language: note.language } : {}),
    ...(note.codeLanguage ? { codeLanguage: note.codeLanguage } : {}),
  };
}

export function resultLook(original: Look, format: ResultFormat, text: string): Look {
  if (format === 'plain') return { presentation: 'text' };
  if (format === 'json') return { presentation: 'code', language: 'JSON', codeLanguage: 'json' };
  if (format === 'guess') return classifyPlainText(text);
  return original;
}

/** The fields to store on a note. Plain text is the default and is left out. */
export function noteLook(look: Look): Partial<Look> {
  return look.presentation === 'text' ? {} : look;
}
