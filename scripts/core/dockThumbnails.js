import { renderDockThumbnail } from "./dockThumbnailRenderer.js";

const MEMORY_LIMIT = 128;
const DISK_LIMIT = 1024;
// Changed image paths take effect immediately. Rebuild overwritten files daily.
const MAX_AGE = 24 * 60 * 60 * 1000;
const memory = new Map();
const pending = new Map();
const sources = new WeakMap();
const queue = [];
let database;
let worker;
let running = false;

function openCache() {
  return database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("ginzzzu-portraits-dock", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("thumbnails").createIndex("created", "created");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () => reject();
  }).catch(() => null);
}

async function readCache(url) {
  const db = await openCache();
  if (!db) return;
  return new Promise((resolve, reject) => {
    const request = db.transaction("thumbnails").objectStore("thumbnails").get(url);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject();
  });
}

async function writeCache(url, entry) {
  const db = await openCache();
  if (!db) return;
  const store = db.transaction("thumbnails", "readwrite").objectStore("thumbnails");
  store.put(entry, url);
  const count = store.count();
  count.onsuccess = () => {
    let excess = count.result - DISK_LIMIT;
    if (excess <= 0) return;
    const oldest = store.index("created").openCursor();
    oldest.onsuccess = () => {
      const cursor = oldest.result;
      if (!cursor) return;
      cursor.delete();
      if (--excess > 0) cursor.continue();
    };
  };
}

function render(url) {
  if (worker === undefined) {
    try {
      worker = new Worker(new URL("./dockThumbnailRenderer.js", import.meta.url), { type: "module" });
    } catch { worker = null; }
  }
  if (!worker) return renderDockThumbnail(url);
  return new Promise(resolve => {
    const resetWorker = () => {
      worker.terminate();
      worker = null;
      resolve(renderDockThumbnail(url));
    };
    worker.onmessage = event => resolve(event.data);
    worker.onmessageerror = worker.onerror = resetWorker;
    worker.postMessage(url);
  });
}

// Small data URLs can be shared by all cards without retaining object URLs
// after the virtual grid removes an image or the actor changes emotion.
function asDataURL(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function finish(job, entry) {
  pending.delete(job.url);
  if (entry && job.persistent) {
    memory.set(job.url, entry);
    if (memory.size > MEMORY_LIMIT) memory.delete(memory.keys().next().value);
  }
  for (const img of job.images) {
    if (img.isConnected && sources.get(img) === job.url) {
      img.src = entry?.src ?? job.url;
      if (!entry) sources.delete(img);
    }
  }
}

// One full-size decode at a time. Cached cards bypass the queue entirely.
async function processQueue() {
  if (running) return;
  running = true;
  while (queue.length) {
    const job = queue.shift();
    if (![...job.images].some(img => img.isConnected && sources.get(img) === job.url)) {
      pending.delete(job.url);
      continue;
    }
    let entry;
    try {
      const blob = await render(job.url);
      if (blob) entry = { src: await asDataURL(blob), created: Date.now() };
    } catch { /* Remote hosts may allow display but block canvas access. */ }
    finish(job, entry);
    if (entry && job.persistent) writeCache(job.url, entry).catch(() => {});
  }
  running = false;
}

async function load(job) {
  if (job.persistent) {
    const entry = await readCache(job.url).catch(() => null);
    if (entry && Date.now() - entry.created < MAX_AGE) return finish(job, entry);
  }
  queue.push(job);
  if (!running && queue.length === 1) {
    if (globalThis.requestIdleCallback) requestIdleCallback(processQueue, { timeout: 100 });
    else setTimeout(processQueue, 0);
  }
}

export function setDockThumbnail(img, src) {
  let url;
  try { url = new URL(src, document.baseURI).href; }
  catch {
    sources.delete(img);
    img.src = src;
    return;
  }
  if (sources.get(img) === url) return;
  pending.get(sources.get(img))?.images.delete(img);
  sources.set(img, url);
  const cached = memory.get(url);
  if (cached && Date.now() - cached.created < MAX_AGE) {
    memory.delete(url);
    memory.set(url, cached);
    img.src = cached.src;
    return;
  }
  // Vector icons need no raster decode and some browsers cannot bitmap SVGs.
  if (/\.svg(?:[?#]|$)/i.test(url)) {
    img.src = url;
    return;
  }
  if (pending.has(url)) {
    pending.get(url).images.add(img);
    return;
  }
  const job = { url, images: new Set([img]), persistent: /^https?:/.test(url) };
  pending.set(url, job);
  load(job);
}
