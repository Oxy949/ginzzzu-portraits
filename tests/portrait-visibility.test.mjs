import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFile } from "node:fs/promises";
import { MODULE_ID, FLAG_PORTRAIT_SHOWN } from "../scripts/core/constants.js";
const source = await readFile(new URL("../scripts/features/portraits.js", import.meta.url), "utf8");

const settings = {}, menus = {}, values = {};
let init, onChange;
globalThis.Hooks = {
  once(name, fn) { if (name === "init") init = fn; },
  on() {},
  callAll(name) { if (name === "ginzzzuPortraitVisibilityChanged") onChange?.(); }
};
globalThis.foundry = { applications: {} };
globalThis.FormApplication = class { getData() { return {}; } };
globalThis.game = {
  i18n: { localize: key => key },
  users: [{ id: "gm", isGM: true }, { id: "a", name: "A" }, { id: "b", name: "B", active: false }],
  settings: {
    register(_, key, config) { settings[key] = config; values[key] = config.default; },
    registerMenu(_, key, config) { menus[key] = config; },
    get: (_, key) => values[key],
    set(_, key, value) { values[key] = value; settings[key].onChange?.(value); }
  }
};
const { portraitsHiddenForCurrentUser } = await import("../scripts/settings.js");
init();

test("clear all targets every shown actor regardless of dock filters or actor type", async () => {
  const dock = await readFile(new URL("../scripts/features/npcDock.js", import.meta.url), "utf8");
  const start = dock.indexOf("  async function hideAllPortraitsAllActors()");
  const end = dock.indexOf("\n  }", start) + 4;
  const updates = [];
  const contents = ["npc", "vehicle", "character"].map(type => ({
    type, shown: type !== "character", update: changes => updates.push([type, changes[FLAG_PORTRAIT_SHOWN]])
  }));
  const clear = vm.runInNewContext(dock.slice(start, end) + "; hideAllPortraitsAllActors", {
    game: { actors: { contents } }, FLAG_PORTRAIT_SHOWN,
    foundry: { utils: { getProperty: actor => actor.shown } }
  });
  await clear();
  assert.deepEqual(updates, [["npc", false], ["vehicle", false]]);
});

test("focus follows the scene and ignores missing or hidden actors", () => {
  const start = source.indexOf("  function restoreScenePortraitFocus()");
  const end = source.indexOf("  function setSharedPortraitFocus", start);
  const actors = new Map([["a", { shown: true }], ["b", { shown: false }]]);
  const canvas = {}, focus = [];
  const restore = vm.runInNewContext(source.slice(start, end) + "; restoreScenePortraitFocus", {
    MODULE_ID, FLAG_PORTRAIT_SHOWN, canvas, game: { actors },
    foundry: { utils: { getProperty: actor => actor.shown } },
    setPortraitFocusByActorId: id => focus.push(id)
  });
  for (const id of ["a", undefined, "missing", "b"]) {
    canvas.scene = { getFlag: (_, key) => key === "focusedActorId" ? id : null };
    restore();
  }
  assert.deepEqual(focus, ["a", null, null, null]);
});

test("deleting a world actor closes its portrait and clears its pose", () => {
  const start = source.indexOf('  Hooks.on("deleteActor"');
  const end = source.indexOf("\n  });", start) + 6;
  const closed = [], poses = new Map([["a", {}]]);
  let remove;
  vm.runInNewContext(source.slice(start, end), {
    Hooks: { on: (_, fn) => { remove = fn; } }, activePortraitDrag: null,
    scenePoses: new Map([["scene", poses]]), closeLocalPortrait: id => closed.push(id)
  });
  remove({ id: "a", isToken: true });
  assert.ok(poses.has("a"));
  remove({ id: "a" });
  assert.equal(poses.size, 0);
  assert.deepEqual(closed, ["a"]);
});

test("GM selection includes offline players and preserves client preferences", async () => {
  const menu = menus.hiddenPortraitUsersMenu;
  assert.equal(menu.restricted, true);
  assert.equal(settings.hiddenPortraitUserIds.scope, "world");
  const form = new menu.type();
  assert.deepEqual(form.getData().items.map(item => item.id), ["a", "b"]);
  await form._updateObject(null, { "items.a": true, "items.b": true });
  assert.ok(form.getData().items.every(item => item.checked));
  for (const user of game.users) {
    game.user = user;
    assert.equal(portraitsHiddenForCurrentUser(), !user.isGM);
  }
  await form._updateObject(null, { items: { a: true, b: false } });
  assert.equal(portraitsHiddenForCurrentUser(), false);
  values.hidePortraits = true;
  await form._updateObject(null, {});
  assert.equal(portraitsHiddenForCurrentUser(), true);
  values.hidePortraits = false;
});

test("live changes clear local portraits and restore only currently shown actors", () => {
  game.user = game.users[1];
  game.actors = [{ id: "old", shown: true }, { id: "new", shown: false }];
  const opened = [], pending = new Map(), store = new Map();
  let removed = 0;
  const start = source.indexOf("let portraitsHidden;");
  const end = source.indexOf('Hooks.once("ready"', start);
  onChange = vm.runInNewContext(source.slice(start, end) + "; syncPortraitVisibility", {
    game, portraitsHiddenForCurrentUser, pendingPortraitOpens: pending, domStore: () => store,
    document: { getElementById: () => ({ querySelectorAll: () => [], remove: () => removed++ }) },
    activePortraitDrag: null, restoreScenePortraitFocus() {},
    portraitManualZIndexes: new Map(), portraitLayerOrder: [], stopPortraitBreathing() {},
    registerPortraitAnimationActivityHandlers() {}, _toneApplyToRootVars() {}, setTimeout() {},
    foundry: { utils: { getProperty: actor => actor.shown } }, FLAG_PORTRAIT_SHOWN: "shown",
    _getActorImage() {}, getActorDisplayName() {}, openLocalPortrait: p => opened.push(p.actorId)
  });
  onChange();
  store.set("old", {});
  pending.set("loading", {});
  const select = ids => game.settings.set(null, "hiddenPortraitUserIds", ids);
  select(["b"]);
  select(["a", "b"]);
  assert.equal(removed, 1);
  assert.equal(store.size + pending.size, 0);
  game.actors[0].shown = false;
  game.actors[1].shown = true;
  select([]);
  assert.deepEqual(opened, ["old", "new"]);
});
