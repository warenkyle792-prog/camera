/** Client-side image helpers: resize + encode before uploading to the API. */

const MIME = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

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
    if (file.size > 8 * 1024 * 1024) {
      reject(new Error('Image must be smaller than 8 MB.'));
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
