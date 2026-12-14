/**
 * Photo helpers: thumbnail generation for the list view (spec §3:
 * "original photo (thumbnail for list view)"). Pure canvas work, no network.
 */

export const THUMB_MAX_SIZE = 256;

/**
 * Create a thumbnail Blob from an image file/blob.
 * Returns null when the image cannot be decoded.
 */
export async function makeThumbnail(source: Blob, maxSize = THUMB_MAX_SIZE): Promise<Blob | null> {
  const url = URL.createObjectURL(source);
  try {
    const img = await loadImage(url);
    const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.8);
    });
    return blob;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image decode failed'));
    img.src = url;
  });
}