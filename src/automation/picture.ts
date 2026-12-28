import type { ImageNode } from '../domain/types';

/** `data` is base64. `width` and `height` describe the copy, not the original. */
export type Picture = { mimeType: string; data: string; width: number; height: number };

/** The size of a rotated image's frame, scaled down so its longer side fits `limit`. It is never enlarged. */
export function pictureSize(width: number, height: number, degrees: number, limit: number): { width: number; height: number; scale: number } {
  const radians = (degrees * Math.PI) / 180;
  const cosine = Math.abs(Math.cos(radians));
  const sine = Math.abs(Math.sin(radians));
  const across = width * cosine + height * sine;
  const down = width * sine + height * cosine;
  const scale = Math.min(1, limit / Math.max(across, down));
  return { width: Math.max(1, Math.round(across * scale)), height: Math.max(1, Math.round(down * scale)), scale };
}

/** Makes a small JPEG that is turned and flipped as on the board. Animated images give their first frame. */
export async function renderPicture(blob: Blob, node: ImageNode, limit: number, backdrop: string): Promise<Picture> {
  const bitmap = await createImageBitmap(blob);
  try {
    const degrees = node.rotation ?? 0;
    const size = pictureSize(bitmap.width, bitmap.height, degrees, limit);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No drawing context.');
    // JPEG has no transparency, so see-through images are shown on the board's own color.
    context.fillStyle = backdrop;
    context.fillRect(0, 0, size.width, size.height);
    context.imageSmoothingQuality = 'high';
    context.translate(size.width / 2, size.height / 2);
    context.rotate((degrees * Math.PI) / 180);
    context.scale((node.flipX ? -1 : 1) * size.scale, (node.flipY ? -1 : 1) * size.scale);
    context.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
    const [head = '', data = ''] = canvas.toDataURL('image/jpeg', 0.85).split(',');
    if (!head.startsWith('data:image/jpeg') || !data) throw new Error('The copy could not be encoded.');
    return { mimeType: 'image/jpeg', data, width: size.width, height: size.height };
  } finally {
    bitmap.close();
  }
}
