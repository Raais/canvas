/** Count UTF-8 bytes, treating isolated surrogate halves as U+FFFD (3 bytes). */
export function utf8Bytes(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

export function clipToLimits(text: string, maxChars: number, maxBytes: number): string {
  if (text.length <= maxChars && utf8Bytes(text) <= maxBytes) return text;
  const ellipsis = '…';
  const ellipsisChars = ellipsis.length;
  const ellipsisBytes = utf8Bytes(ellipsis);
  const useEllipsis = maxChars >= ellipsisChars && maxBytes >= ellipsisBytes;
  const charBudget = useEllipsis ? maxChars - ellipsisChars : Math.max(0, maxChars);
  const byteBudget = useEllipsis ? maxBytes - ellipsisBytes : Math.max(0, maxBytes);
  let cut = 0;
  let bytes = 0;
  while (cut < text.length && cut < charBudget) {
    const code = text.charCodeAt(cut);
    let width = 1;
    let size = 3;
    if (code < 0x80) size = 1;
    else if (code < 0x800) size = 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(cut + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        width = 2;
        size = 4;
      }
    }
    if (cut + width > charBudget || bytes + size > byteBudget) break;
    bytes += size;
    cut += width;
  }
  return useEllipsis ? `${text.slice(0, cut)}${ellipsis}` : text.slice(0, cut);
}
