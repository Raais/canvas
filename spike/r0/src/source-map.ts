interface RawSourceMap {
  mappings: string;
  sources: string[];
}

const VLQ = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function decodeVlq(segment: string, index: { i: number }): number {
  let result = 0;
  let shift = 0;
  while (index.i < segment.length) {
    const digit = VLQ.indexOf(segment[index.i] ?? '');
    index.i += 1;
    if (digit < 0) break;
    result += (digit & 31) << shift;
    if ((digit & 32) === 0) break;
    shift += 5;
  }
  const negate = result & 1;
  result >>= 1;
  return negate ? -result : result;
}

export function mapGeneratedPosition(
  sourceMapText: string | null,
  line: number,
  column: number,
): { line: number; column: number } | null {
  if (!sourceMapText) return null;
  let map: RawSourceMap;
  try {
    map = JSON.parse(sourceMapText) as RawSourceMap;
  } catch {
    return null;
  }
  if (!map.mappings) return null;
  const lines = map.mappings.split(';');
  let sourceLine = 0;
  let sourceColumn = 0;
  const targetLine = Math.max(0, line - 1);
  for (let generatedLine = 0; generatedLine <= targetLine && generatedLine < lines.length; generatedLine += 1) {
    const segments = (lines[generatedLine] ?? '').split(',');
    let generatedColumn = 0;
    let best: { line: number; column: number } | null = null;
    for (const segment of segments) {
      if (!segment) continue;
      const cursor = { i: 0 };
      generatedColumn += decodeVlq(segment, cursor);
      if (cursor.i >= segment.length) continue;
      decodeVlq(segment, cursor);
      sourceLine += decodeVlq(segment, cursor);
      sourceColumn += decodeVlq(segment, cursor);
      if (generatedLine < targetLine || generatedColumn <= column) {
        best = { line: sourceLine + 1, column: sourceColumn + 1 };
      }
    }
    if (generatedLine === targetLine) return best;
  }
  return null;
}
