/**
 * receiptCapture.js — open the device camera, compress, preview, upload.
 *
 * Lifecycle events emitted via `onProgress` so the UI can render a preview
 * tile the moment the file is picked, then update its overlay as the work
 * proceeds:
 *
 *   { stage: 'picked',     file }                          ← raw file in hand
 *   { stage: 'compressed', localId, dataBase64, size }     ← preview ready
 *   { stage: 'uploading',  localId, dataBase64 }           ← network in flight
 *   (resolution comes from the returned promise)
 *
 * Compression: scales the longest edge to 1600px, JPEG q=0.82, target <500KB
 * so OCR is fast and we don't blow Drive quotas.
 */

import { call } from '../api.js';
import { stashReceipt, deleteReceipt } from '../db.js';

// Apps Script Web App POST body limit is ~50MB; we cap base64-encoded payload
// at 8MB so the JSON envelope + actor + headers stay comfortably under any
// gateway buffer and the round-trip stays snappy. Compression below should
// almost always come in well under this.
const MAX_BASE64_BYTES = 8 * 1024 * 1024;

export async function captureAndUpload({ onProgress } = {}) {
  const file = await pickPhoto();
  if (!file) return null;
  if (onProgress) onProgress({ stage: 'picked', file });

  const blob = await compress(file, 1600, 0.82);
  const dataBase64 = await blobToBase64(blob);

  if (dataBase64.length > MAX_BASE64_BYTES) {
    throw new Error('Receipt is too large after compression (' +
      Math.round(dataBase64.length / 1024 / 1024) + 'MB). Try a smaller / clearer photo.');
  }

  const localId = await stashReceipt({
    dataBase64, mime: blob.type, fileName: file.name || 'receipt.jpg', uploaded: false
  });

  // Caller now has enough to render a preview tile.
  if (onProgress) onProgress({ stage: 'compressed', localId, dataBase64, size: blob.size });

  if (!navigator.onLine) {
    return { localId, dataBase64, queued: true };
  }

  if (onProgress) onProgress({ stage: 'uploading', localId, dataBase64 });

  try {
    const resp = await call('uploadReceipt', {
      fileName: file.name || 'receipt.jpg',
      mimeType: blob.type,
      dataBase64
    });
    // Successful upload — drop the local base64 stash so IndexedDB doesn't
    // keep growing across many submissions on the same device.
    try { await deleteReceipt(localId); } catch (e) { /* non-fatal */ }
    return { localId, dataBase64, ...resp, queued: false };
  } catch (e) {
    // Keep the local stash so the outbox replay can retry once we're online.
    return { localId, dataBase64, queued: true, error: e.message };
  }
}

function pickPhoto() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.capture = 'environment';
    input.onchange = () => resolve(input.files && input.files[0]);
    input.click();
  });
}

async function compress(file, maxEdge, quality) {
  const img = await fileToImage(file);
  const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * scale);
  const h = Math.round(img.naturalHeight * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);
  return new Promise((resolve) => {
    canvas.toBlob((b) => resolve(b || file), 'image/jpeg', quality);
  });
}

function fileToImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
    img.src = url;
  });
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
    fr.onerror = reject;
    fr.readAsDataURL(blob);
  });
}
