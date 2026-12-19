import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { decodePortraitPose, encodePortraitPose, projectPortraitOffsets, validPortraitViewport } from "../scripts/core/portraitSync.js";

const source = await readFile(new URL("../scripts/features/portraits.js", import.meta.url), "utf8");
function section(start, end) {
  const first = source.indexOf(start), last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first);
  return source.slice(first, last);
}
const gm = { width: 1920, height: 1080, sidebarWidth: 360, dpr: 1.25, portraitHeight: 0.9 };
const player = { width: 1280, height: 800 };

test("manual positions keep their relative coordinates through repeated resize and drag cycles", () => {
  const original = { x: 340, y: -160, tilt: -30, scale: 1.73 };
  let pose = encodePortraitPose(original, gm);
  for (let i = 0; i < 50; i++) {
    const view = i % 2 ? player : { width: 3440, height: 1440 };
    const transform = decodePortraitPose(pose, view);
    assert.ok(Math.abs(transform.x / view.width - original.x / gm.width) < 1e-10);
    assert.ok(Math.abs(transform.y / view.height - original.y / gm.height) < 1e-10);
    pose = encodePortraitPose(transform, view);
  }
  assert.deepEqual(decodePortraitPose(pose, gm), original);
  assert.equal(decodePortraitPose({ ...pose, y: Infinity }, player), null);
  assert.equal(decodePortraitPose({ ...pose, scale: -1 }, player), null);
});

test("the sidebar, rail and floor use the GM's layout even on a different aspect ratio", () => {
  const offsets = { left: -96, railWidth: 2016, leftPadding: 12, rightPadding: 372, top: -54, bottom: 108 };
  const projected = projectPortraitOffsets(offsets, player.width / gm.width, player.height / gm.height);
  assert.deepEqual(projected, { left: -64, railWidth: 1344, leftPadding: 8, rightPadding: 248, top: -40, bottom: 80 });
});

test("a late join accepts only the active GM's layout for this scene and viewport updates preserve poses", () => {
  const poses = new Map(), layouts = [];
  const context = {
    canvas: { scene: { id: "scene" } },
    game: { user: { id: "p" }, users: { activeGM: { id: "gm" } }, actors: new Map([["a", {}]]) },
    validPortraitViewport, decodePortraitPose, localViewport: () => player,
    portraitManualTransforms: poses, gmPortraitViewport: null, portraitLayerOrder: [], relayoutDomHud: () => layouts.push(true)
  };
  const receive = vm.runInNewContext(section("function normalizePortraitSequence(", "function getSharedPortraitSequence(")
    + section("  function receivePortraitLayout(", "  function scheduleNamePositionsUpdate(")
    + "; receivePortraitLayout", context);
  const pose = { x: 0.14, y: -0.07, tilt: 12, scale: 1.55 };
  const packet = { type: "portraitLayout", sceneId: "scene", userId: "gm", recipient: "p",
    viewport: gm, poses: [["a", pose], ["deleted", pose]], layers: ["deleted", "a", "a"] };
  for (const mismatch of [{ sceneId: "other" }, { recipient: "other" }, { userId: "other" },
    { viewport: { ...gm, height: 0 } }]) receive({ ...packet, ...mismatch });
  assert.equal(layouts.length, 0);
  receive(packet);
  receive({ ...packet, poses: undefined, layers: undefined, viewport: { ...gm, width: 1600 } });
  assert.deepEqual([...poses], [["a", pose]]);
  assert.deepEqual([...context.portraitLayerOrder], ["a"]);
  receive({ ...packet, poses: [] });
  assert.equal(poses.size, 0);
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
  emit(state, "start", { force: true });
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
  assert.deepEqual(messages, [["start", 0], ["move", 30], ["end", 40]]);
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
