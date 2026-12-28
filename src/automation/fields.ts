/** One definition of each input drives its validation, the written guide and the MCP schema. */

type FieldBase = { about: string; optional?: true };
export type Field = FieldBase &
  (
    | { type: 'string'; options?: readonly string[]; max?: number }
    | { type: 'number'; min?: number; max?: number }
    | { type: 'boolean' }
    | { type: 'id' }
    | { type: 'ids' }
    | { type: 'ref' }
    | { type: 'numbers'; max: number }
  );

export type Fields = Record<string, Field>;

type ValueOf<F> = F extends { type: 'string'; options: readonly (infer O)[] }
  ? O
  : F extends { type: 'number' }
    ? number
    : F extends { type: 'boolean' }
      ? boolean
      : F extends { type: 'ids' }
        ? string[]
        : F extends { type: 'numbers' }
          ? number[]
          : string;

export type Args<S extends Fields> = {
  [K in keyof S as S[K] extends { optional: true } ? never : K]: ValueOf<S[K]>;
} & {
  [K in keyof S as S[K] extends { optional: true } ? K : never]?: ValueOf<S[K]>;
};

export type Failure = { error: string };

const MAX_COORDINATE = 1_000_000;

export const MAX_TEXT = 100_000;
export const BACKGROUND_TONES = ['default', 'slate', 'sage', 'sand', 'rose'] as const;
export const TEXT_TONES = ['default', 'muted', 'blue', 'sage', 'warm'] as const;
export const PRESENTATIONS = ['text', 'markdown', 'code'] as const;
export const CODE_LANGUAGES = ['auto', 'javascript', 'typescript', 'python', 'json', 'html', 'css', 'shell', 'plain'] as const;
export const EDGE_STYLES = ['solid', 'dashed', 'red-string'] as const;

export function readFields<const S extends Fields>(fields: S, input: unknown, options: { refs?: ReadonlyMap<string, string>; ignore?: string } = {}): { values: Args<S> } | Failure {
  if (!isRecord(input)) return { error: 'must be an object with named fields.' };
  for (const key of Object.keys(input)) {
    if (key !== options.ignore && !Object.hasOwn(fields, key)) {
      return { error: `unknown field "${key}". Known fields: ${Object.keys(fields).join(', ')}.` };
    }
  }
  const real = (id: string) => options.refs?.get(id) ?? id;
  const values: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(fields)) {
    const value = input[key];
    if (value === undefined || value === null) {
      if (!field.optional) return { error: `"${key}" is required.` };
      continue;
    }
    const problem = fieldProblem(field, value);
    if (problem) return { error: `"${key}" ${problem}.` };
    if (field.type === 'id') values[key] = real(value as string);
    else if (field.type === 'ids') values[key] = [...new Set((value as string[]).map(real))];
    else values[key] = value;
  }
  return { values: values as Args<S> };
}

export function describeFields(fields: Fields): string[] {
  return Object.entries(fields).map(([key, field]) => `  ${key}${field.optional ? '?' : ''} (${fieldKind(field)}): ${field.about}`);
}

export function fieldsSchema(fields: Fields): { type: 'object'; properties: Record<string, unknown>; required: string[]; additionalProperties: false } {
  return {
    type: 'object',
    properties: Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, { ...fieldSchema(field), description: field.about }])),
    required: Object.entries(fields).filter(([, field]) => !field.optional).map(([key]) => key),
    additionalProperties: false,
  };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fieldSchema(field: Field): Record<string, unknown> {
  switch (field.type) {
    case 'number':
      return { type: 'number', ...(field.min === undefined ? {} : { minimum: field.min }), ...(field.max === undefined ? {} : { maximum: field.max }) };
    case 'boolean':
      return { type: 'boolean' };
    case 'ids':
      return { type: 'array', items: { type: 'string' } };
    case 'numbers':
      return { type: 'array', items: { type: 'number' } };
    case 'string':
      return { type: 'string', ...(field.options ? { enum: field.options } : {}) };
    default:
      return { type: 'string' };
  }
}

function fieldKind(field: Field): string {
  if (field.type === 'string') return field.options ? field.options.join(' | ') : 'text';
  if (field.type === 'ids') return 'list of ids';
  if (field.type === 'numbers') return 'list of numbers';
  if (field.type === 'ref') return 'name';
  return field.type;
}

function fieldProblem(field: Field, value: unknown): string | null {
  switch (field.type) {
    case 'number':
      if (!isCoordinate(value)) return 'must be a finite number of reasonable size';
      if (field.min !== undefined && value < field.min) return `must be at least ${field.min}`;
      if (field.max !== undefined && value > field.max) return `must be at most ${field.max}`;
      return null;
    case 'boolean':
      return typeof value === 'boolean' ? null : 'must be true or false';
    case 'ids':
      return Array.isArray(value) && value.length > 0 && value.every((id) => typeof id === 'string' && id.length > 0) ? null : 'must be a list of ids';
    case 'numbers':
      if (!Array.isArray(value) || !value.every(isCoordinate)) return 'must be a list of numbers';
      return value.length > field.max ? `can hold at most ${field.max} numbers` : null;
    case 'string':
      if (typeof value !== 'string') return 'must be text';
      if (field.options && !field.options.includes(value)) return `must be one of: ${field.options.join(', ')}`;
      return field.max !== undefined && value.length > field.max ? `must be at most ${field.max} characters` : null;
    default:
      return typeof value === 'string' && value.length > 0 && value.length <= 200 ? null : 'must be a non-empty id';
  }
}

function isCoordinate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE;
}
