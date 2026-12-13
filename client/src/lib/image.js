/** Client-side image helpers: validate, decode, crop and encode before upload. */

const MIME = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

/** Formats the API accepts (`photoSchema.content_type`). */
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/** Extensions we accept in the file picker. */
export const IMAGE_EXT = '.jpg,.jpeg,.png,.webp';

/** Largest original file we will accept, before downscaling. */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/**
 * Reject an unsuitable file with a message a non-technical user can act on.
 * @throws {Error}
 */
export function validateImageFile(file) {
  if (!file) throw new Error('No file selected.');
  const looksLikeImage = String(file.type || '').startsWith('image/');
  const ext = String(file.name || '').toLowerCase().split('.').pop();
  const extOk = ['jpg', 'jpeg', 'png', 'webp'].includes(ext);
  if (!IMAGE_TYPES.includes(file.type) && !(looksLikeImage && extOk)) {
    throw new Error(`“${file.name || 'that file'}” is not a JPG, PNG or WEBP image.`);
  }
  if (!IMAGE_TYPES.includes(file.type)) {
    throw new Error(`“${file.name}” is ${file.type || 'an unknown type'}. Use JPG, JPEG, PNG or WEBP.`);
  }
  if (file.size > MAX_IMAGE_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    throw new Error(`That image is ${mb} MB. The limit is ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`);
  }
  return true;
}

/** Decode a File into an HTMLImageElement plus a downscaled working data URL. */
export function readImageFile(file, maxEdge = 1024) {
  return new Promise((resolve, reject) => {
    try {
      validateImageFile(file);
    } catch (err) {
      reject(err);
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
      const working = new Image();
      working.onload = () =>
        resolve({ img: working, dataUrl, width: working.naturalWidth, height: working.naturalHeight });
      working.onerror = () => reject(new Error('That image could not be read.'));
      working.src = dataUrl;
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('That image could not be read.'));
    };
    img.src = url;
  });
}

/**
 * Lay the image out inside a square viewport: `zoom` (>= 1) scales it from the
 * "cover" fit and `offsetX/offsetY` reposition the top-left inside the box.
 * Returns the clamped offset plus the drawn size so the UI can mirror it.
 */
export function layoutCrop(img, { boxSize, zoom = 1, offsetX = 0, offsetY = 0 }) {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const fit = boxSize / Math.min(w, h);
  const scale = fit * Math.max(1, zoom);
  const drawnW = w * scale;
  const drawnH = h * scale;
  const minX = boxSize - drawnW;
  const minY = boxSize - drawnH;
  const x = Math.min(0, Math.max(minX, offsetX));
  const y = Math.min(0, Math.max(minY, offsetY));
  return { x, y, drawnW, drawnH, scale };
}

/**
 * Render the framed region to an encoded data URL.
 * @returns {{ dataUrl: string, content_type: string, file_name: string }}
 */
export function renderCrop(img, { boxSize, zoom, offsetX, offsetY, outSize = 640, quality = 0.88 }) {
  const { x, y, drawnW, drawnH } = layoutCrop(img, { boxSize, zoom, offsetX, offsetY });
  const k = outSize / boxSize;
  const canvas = document.createElement('canvas');
  canvas.width = outSize;
  canvas.height = outSize;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, outSize, outSize);
  ctx.drawImage(img, x * k, y * k, drawnW * k, drawnH * k);
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  return {
    dataUrl,
    content_type: 'image/jpeg',
    file_name: `photo-${Date.now()}.jpg`,
    data_base64: dataUrl.split(',')[1],
  };
}

/**
 * Read a File, downscale it and return { file_name, content_type, data_base64 }.
 * Longest edge is capped at `maxEdge` so a 12 MP phone photo does not get
 * pushed through the API.
 */
export function readAndResize(file, maxEdge = 640) {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('Please choose an image file.'));
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      reject(new Error(`Image must be smaller than ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`));
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxEdge / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      const type = MIME[file.type.replace('image/', '')] ?? 'image/jpeg';
      const dataUrl = canvas.toDataURL(type, 0.88);
      resolve({
        file_name: file.name || `photo.${type.split('/')[1]}`,
        content_type: type,
        data_base64: dataUrl.split(',')[1],
        preview: dataUrl,
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('That image could not be read.'));
    };
    img.src = url;
  });
}
