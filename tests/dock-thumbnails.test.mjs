import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { renderDockThumbnail } from "../scripts/core/dockThumbnailRenderer.js";

function install(t, values) {
  for (const [key, value] of Object.entries(values)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => previous ? Object.defineProperty(globalThis, key, previous) : delete globalThis[key]);
  }
}

async function setup(t) {
  const requests = [];
  let idle, worker;
  install(t, {
    document: { baseURI: "https://example.test/foundry/" },
    requestIdleCallback(callback) { idle = callback; },
    Worker: class {
      constructor() { worker = this; }
      postMessage(url) { requests.push(url); }
    },
    FileReader: class {
      readAsDataURL(blob) { this.result = "data:" + blob; this.onload(); }
    }
  });
  const { setDockThumbnail: set } = await import(`../scripts/core/dockThumbnails.js?test=${encodeURIComponent(t.name)}`);
  return {
    set, requests,
    async start() { await tick(); idle(); },
    async complete(data) { worker.onmessage({ data }); await tick(); }
  };
}

test("dock cards share one job and reuse cached previews when IndexedDB is unavailable", async t => {
  const h = await setup(t);
  const first = { isConnected: true }, second = { isConnected: true };
  h.set(first, "actors/hero.webp");
  h.set(second, "/foundry/actors/hero.webp");
  assert.equal(first.src, undefined);
  await h.start();
  assert.deepEqual(h.requests, ["https://example.test/foundry/actors/hero.webp"]);
  await h.complete("hero");
  const third = { isConnected: true };
  h.set(third, "actors/hero.webp");
  assert.deepEqual([first.src, second.src, third.src], Array(3).fill("data:hero"));
  assert.equal(h.requests.length, 1);
});

test("a late thumbnail cannot overwrite an emotion or load cards scrolled away", async t => {
  const h = await setup(t);
  const img = { isConnected: true }, other = { isConnected: true };
  h.set(img, "old.jpg");
  h.set(other, "offscreen.jpg");
  await h.start();
  other.isConnected = false;
  h.set(img, "emotion.jpg");
  await tick();
  assert.equal(h.requests.length, 1);
  await h.complete("old");
  assert.equal(img.src, undefined);
  assert.equal(other.src, undefined);
  assert.deepEqual(h.requests.map(url => new URL(url).pathname), ["/foundry/old.jpg", "/foundry/emotion.jpg"]);
  await h.complete("new");
  assert.equal(img.src, "data:new");
  h.set(img, "old.jpg");
  assert.equal(img.src, "data:old");
});

test("unsupported images fall back to their URL without blocking the next job", async t => {
  const h = await setup(t);
  const remote = { isConnected: true }, local = { isConnected: true };
  h.set(remote, "https://other.test/avatar.jpg");
  h.set(local, "local.webp");
  await h.start();
  await h.complete(null);
  await h.complete("local");
  assert.equal(remote.src, "https://other.test/avatar.jpg");
  assert.equal(local.src, "data:local");
});

test("256px thumbnails crop top center and release full-size bitmaps even on encoding failure", async t => {
  let bitmap, closed = 0, fail = false;
  const draws = [];
  install(t, {
    fetch: async () => ({ ok: true, blob: async () => ({}) }),
    createImageBitmap: async () => bitmap,
    OffscreenCanvas: class {
      constructor(width, height) { assert.deepEqual([width, height], [256, 256]); }
      getContext() { return { drawImage: (_, ...args) => draws.push(args) }; }
      async convertToBlob() { if (fail) throw Error("encoding failed"); return "thumbnail"; }
    }
  });
  bitmap = { width: 3072, height: 4096, close: () => closed++ };
  assert.equal(await renderDockThumbnail("portrait.jpg"), "thumbnail");
  bitmap = { width: 4096, height: 2048, close: () => closed++ };
  fail = true;
  await assert.rejects(renderDockThumbnail("wide.jpg"), /encoding failed/);
  assert.equal(closed, 2);
  assert.deepEqual(draws, [
    [0, 0, 3072, 3072, 0, 0, 256, 256],
    [1024, 0, 2048, 2048, 0, 0, 256, 256]
  ]);
});
