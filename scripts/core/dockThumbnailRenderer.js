const SIZE = 256;

// Match the dock's object-fit: cover and object-position: center top.
export async function renderDockThumbnail(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  let blob;
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`Image request failed (${response.status})`);
    blob = await response.blob();
  } finally {
    clearTimeout(timer);
  }

  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = new OffscreenCanvas(SIZE, SIZE);
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    const side = Math.min(bitmap.width, bitmap.height);
    ctx.drawImage(bitmap, (bitmap.width - side) / 2, 0, side, side, 0, 0, SIZE, SIZE);
    return await canvas.convertToBlob({ type: "image/webp", quality: 0.9 });
  } finally {
    bitmap.close();
  }
}

// The same renderer runs on the client during idle time if workers are blocked.
if (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) {
  self.onmessage = async ({ data }) => {
    try { self.postMessage(await renderDockThumbnail(data)); }
    catch { self.postMessage(null); }
  };
}
