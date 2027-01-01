import { CAPPED_WASM_RAW_BYTES, CAPPED_WASM_SHA256 } from './limits';

export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function assertCappedWasm(bytes: ArrayBuffer): Promise<void> {
  if (bytes.byteLength !== CAPPED_WASM_RAW_BYTES) {
    throw new Error('runtime WASM size does not match the pinned artifact');
  }
  const hash = await sha256Hex(bytes);
  if (hash !== CAPPED_WASM_SHA256) {
    throw new Error('runtime WASM hash does not match the pinned artifact');
  }
}
