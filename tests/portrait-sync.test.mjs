import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { decodePortraitPose, encodePortraitPose, portraitSlots, validPortraitPose } from "../scripts/core/portraitSync.js";

const source = await readFile(new URL("../scripts/features/portraits.js", import.meta.url), "utf8");
function section(start, end) {
  const first = source.indexOf(start), last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first);
  return source.slice(first, last);
}
const gm = { width: 1920, height: 1080 };
const player = { width: 1280, height: 800 };

function slots(viewport, sidebar, height, bottom = true) {
  return portraitSlots({
    viewport, bottom, widths: [300, 240, 300], gap: -12, centerX: 0, centerY: 0,
    heights: [height, height, height], multipliers: [1, 1, 1],
    offsets: { left: 0, railWidth: viewport.width, leftPadding: 8, rightPadding: sidebar + 8, top: 0, bottom: 40 }
  });
}

test("attached portraits use local anchors, detached portraits keep their screen position and height", () => {
  const origin = slots(gm, 360, 960)[1];
  assert.equal(origin.x, 780);
  assert.equal(slots(gm, 0, 960)[1].x, 960);
  assert.equal(slots(player, 0, 360)[1].x, 640);
  assert.equal(slots(player, 0, 360, false)[1].y, 380);
  const original = { x: 340, y: -160, tilt: -30, scale: 1.73, fit: 1 };
  let pose = encodePortraitPose(original, gm, origin);
  for (let i = 0; i < 50; i++) {
    const view = i % 2 ? player : { width: 3440, height: 1440 };
    const slot = slots(view, i * 5, 360)[1];
    const transform = decodePortraitPose(pose, view, slot);
    assert.ok(Math.abs((slot.x + transform.x) / view.width - (origin.x + original.x) / gm.width) < 1e-10);
    assert.ok(Math.abs((slot.y + transform.y) / view.height - (origin.y + original.y) / gm.height) < 1e-10);
    assert.ok(Math.abs(slot.height * transform.fit - origin.height) < 1e-10);
    pose = encodePortraitPose(transform, view, slot);
  }
  assert.deepEqual(decodePortraitPose(pose, gm, origin), original);
  assert.equal(decodePortraitPose({ ...pose, y: Infinity }, player, origin), null);
  assert.equal(decodePortraitPose({ ...pose, scale: -1 }, player, origin), null);
});

test("a late join accepts only shared poses from the active GM on this scene", () => {
  const poses = new Map(), layouts = [];
  let enabled = true;
  const context = {
    canvas: { scene: { id: "scene" } },
    game: { user: { id: "p" }, users: { activeGM: { id: "gm" } }, actors: new Map([["a", {}]]) },
    validPortraitPose, isPortraitDragSyncEnabled: () => enabled,
    portraitManualTransforms: poses, portraitLayerOrder: [], relayoutDomHud: () => layouts.push(true)
  };
  const receive = vm.runInNewContext(section("function normalizePortraitSequence(", "function getSharedPortraitSequence(")
    + section("  function receivePortraitPoses(", "  function scheduleNamePositionsUpdate(")
    + "; receivePortraitPoses", context);
  const pose = { x: 0.14, y: -0.07, tilt: 12, scale: 1.55, height: 0.8 };
  const packet = { type: "portraitPoses", sceneId: "scene", userId: "gm", recipient: "p",
    poses: [["a", pose], ["deleted", pose]], layers: ["deleted", "a", "a"] };
  for (const mismatch of [{ sceneId: "other" }, { recipient: "other" }, { userId: "other" },
    { poses: [] }, { poses: undefined }]) receive({ ...packet, ...mismatch });
  enabled = false;
  receive(packet);
  assert.equal(layouts.length, 0);
  enabled = true;
  receive(packet);
  assert.deepEqual([...poses], [["a", pose]]);
  assert.deepEqual([...context.portraitLayerOrder], ["a"]);
  receive({ ...packet, poses: [] });
  assert.equal(poses.size, 0);
});

test("the GM never sends viewport or sidebar metrics, and disabled sync sends no poses", () => {
  let enabled = true;
  const messages = [];
  const send = vm.runInNewContext(section("  function sendPortraitPoses(", "  function syncPortraitScene(")
    + "; sendPortraitPoses", {
    isLayoutGM: () => true, isPortraitDragSyncEnabled: () => enabled, MODULE_ID: "test",
    game: { user: { id: "gm" }, socket: { emit: (_, message) => messages.push(message) } },
    canvas: { scene: { id: "scene" } }, portraitManualTransforms: new Map(), portraitLayerOrder: ["a"]
  });
  send("p");
  enabled = false;
  send("p");
  assert.equal(messages.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(messages[0])), {
    type: "portraitPoses", userId: "gm", sceneId: "scene", recipient: "p", poses: []
  });
});

test("switching sync keeps private positions separate from shared positions across scenes", () => {
  let shared = false;
  const context = {
    canvas: { scene: { id: "scene" } }, scenePoses: new Map(), portraitManualTransforms: new Map(),
    portraitSceneId: null, activePortraitDrag: null, pendingSharedPortraitSequence: null,
    remotePortraitDrags: new Map(), pendingRemoteSwapDrags: new Map(), isLayoutGM: () => true,
    isPortraitDragSyncEnabled: () => shared, sendPortraitPoses() {}
  };
  const sync = vm.runInNewContext(section("  function syncPortraitScene(", "  function receivePortraitPoses(")
    + "; syncPortraitScene", context);
  sync();
  context.portraitManualTransforms.set("a", "private");
  shared = true;
  sync();
  assert.equal(context.portraitManualTransforms.size, 0);
  context.portraitManualTransforms.set("a", "shared");
  context.canvas.scene.id = "other";
  sync();
  assert.equal(context.portraitManualTransforms.size, 0);
  context.canvas.scene.id = "scene";
  sync();
  assert.equal(context.portraitManualTransforms.get("a"), "shared");
  shared = false;
  sync();
  assert.equal(context.portraitManualTransforms.get("a"), "private");
});

test("late images keep their place in the GM's stack regardless of decode order", () => {
  const wrappers = [], pending = new Map([["b", true]]);
  const apply = vm.runInNewContext(section("function normalizePortraitSequence(", "function getSharedPortraitSequence(")
    + section("  function applyPortraitLayerOrder(", "  function removePortraitLayer(")
    + "; applyPortraitLayerOrder", {
    getDomHud: () => ({}), getPortraitLayerWrappers: () => wrappers, pendingPortraitOpens: pending,
    portraitLayerOrder: ["b", "a"], portraitManualZIndexes: new Map()
  });
  for (const actorId of ["a", "b"]) {
    pending.delete(actorId);
    wrappers.push({ dataset: { actorId }, style: {}, classList: { contains: () => false } });
    apply();
  }
  assert.deepEqual(wrappers.map(w => w.style.zIndex), ["2", "1"]);
});

test("rapid wheel and pointer input share a trailing packet and release cancels pending movement", () => {
  let now = 0;
  const messages = [], timers = new Set(), state = { x: 0 };
  const emit = vm.runInNewContext(section("  function emitPortraitDragPreview(", "  function getRemotePortraitDragKey(")
    + "; emitPortraitDragPreview", {
    MODULE_ID: "test", activePortraitDrag: state, performance: { now: () => now },
    game: { socket: { emit: (_, message) => messages.push(message) } },
    getPortraitDragPayload: (s, phase) => [phase, s.x], isPortraitDragSyncEnabled: () => true,
    setTimeout(fn) { timers.add(fn); return fn; }, clearTimeout: fn => timers.delete(fn)
  });
  emit(state, "move");
  for (let i = 1; i <= 30; i++) {
    state.x = now = i;
    emit(state, "move");
  }
  assert.equal(timers.size, 1);
  now = 34;
  for (const fn of timers) { timers.delete(fn); fn(); }
  state.x = 40;
  emit(state, "move");
  emit(state, "end", { force: true });
  assert.equal(timers.size, 0);
  assert.deepEqual(messages, [["move", 0], ["move", 30], ["end", 40]]);
});

test("disabled sync blocks previews, final poses and resets in both directions", () => {
  const messages = [];
  const context = {
    MODULE_ID: "test", game: { user: { id: "player" }, socket: { emit: (_, message) => messages.push(message) } },
    isPortraitDragSyncEnabled: () => false, clearTimeout() {}, remotePortraitDrags: new Map(),
    getPortraitDragActor: () => ({}), canUserReorderPortrait: () => true
  };
  const { emit, receive } = vm.runInNewContext(section("  function emitPortraitDragPreview(", "  function getWrapperByActorId(")
    + section("  function applyRemotePortraitDragPreview(", "  function renderRemotePortraitPose(")
    + "; ({ emit: emitPortraitDragPreview, receive: applyRemotePortraitDragPreview })", context);
  for (const [phase, flags] of [["move", {}], ["end", { kept: true }], ["end", { reset: true }]]) {
    assert.equal(emit({ lastSentAt: 1 }, phase, { force: true, ...flags }), false);
    receive({ phase, ...flags, userId: "gm", actorId: "a" });
  }
  assert.equal(messages.length, 0);
  assert.equal(context.remotePortraitDrags.size, 0);
});

test("remote motion skips missed frames and never overwrites a released portrait", () => {
  let now = 0;
  const frames = new Set(), draws = [];
  const state = { key: "a", wrapper: { isConnected: true }, manualTransform: { x: 10, y: 0, tilt: 0, scale: 1 } };
  const drags = new Map([[state.key, state]]);
  const render = vm.runInNewContext(section("  function renderRemotePortraitPose(", "  function findPortraitDragTarget(")
    + "; renderRemotePortraitPose", {
    remotePortraitDrags: drags, performance: { now: () => now },
    requestAnimationFrame(fn) { frames.add(fn); return fn; }, cancelAnimationFrame: fn => frames.delete(fn),
    writePortraitDragVisual: (_, x, y, lift, tilt, scale) => draws.push([x, y, tilt, scale])
  });
  function tick(time) {
    now = time;
    for (const fn of [...frames]) { frames.delete(fn); fn(); }
  }
  const move = x => render(state, { x, y: -x, tilt: x, scale: 1 + x / 100 }, true);
  move(10);
  assert.deepEqual(draws.at(-1), [0, -10, 10, 1.1]);
  now = 34;
  move(30);
  tick(51);
  assert.deepEqual(draws.at(-1).slice(0, 3), [10, -20, 20]);
  assert.ok(Math.abs(draws.at(-1)[3] - 1.2) < 1e-10);
  tick(240);
  assert.deepEqual(draws.at(-1), [20, -30, 30, 1.3]);
  move(40);
  now = 274;
  move(50);
  now = 308;
  move(60);
  assert.deepEqual(draws.at(-1), [50, -60, 60, 1.6]);
  assert.equal(frames.size, 0);
  now = 342;
  move(70);
  drags.clear();
  tick(400);
  assert.deepEqual(draws.at(-1), [50, -60, 60, 1.6]);
});
