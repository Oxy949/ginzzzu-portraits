import { MODULE_ID, DOCK_ID, FLAG_PORTRAIT_SHOWN, FLAG_FAVORITE, FLAG_DISPLAY_NAME, FLAG_CUSTOM_EMOTIONS, FLAG_PORTRAIT_EMOTION, FLAG_EMOTION_HEIGHT_MULTIPLIER } from "../core/constants.js";
import { isActorInIgnoredNPCFolder } from "../settings.js";
import { createVirtualDockGrid } from "../core/virtualDockGrid.js";
import { setDockThumbnail } from "../core/dockThumbnails.js";
import { attachDockWheelScrolling } from "../core/dockWheel.js";
import {
  PORTRAIT_KEYBINDINGS,
  isPortraitControlKeyActive
} from "../keybindings.js";
import { addNpcDockOptions, filterNpcs, getFilterCriteria } from "./systems/index.js";
import {
  actorUpdateTouchesPortraitBaseImage,
  getActorPortraitDisplayName,
  getActorPortraitImage
} from "../core/portraitPresentation.js";
import {
  createFoundryActorDirectoryComparator,
  FOUNDRY_FOLDER_SORT_MODE
} from "../core/foundryFolderSort.js";

(()=>{
  const isGmClient = () => !!game.user?.isGM;

  // ── Actor type utilities (configurable) ─────────────────────────────────────
  function parseCSVTypes(v) {
    return new Set(String(v ?? "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean));
  }
  const DOCK_REBUILD_MODULE_FLAGS = new Set(["favorite", "pcFavorite"]);
  const DOCK_SYNCED_PREVIEW_MODULE_FLAGS = new Set([
    "portraitEmotion",
    "customEmotions",
    "portraitCustomImage"
  ]);
  const DOCK_FALLBACK_IMAGE = "icons/svg/mystery-man.svg";
  let cachedNPCTypes = null;
  let cachedPCTypes = null;
  let updateDockPreviewsEnabledCache = null;
  const dockPreviewCache = new Map();
  const pendingDockEmotionChanges = new Set();
  const dockEmotionFeedbackTimers = new WeakMap();
  const npcGrids = new WeakMap();
  let textCollator = null;
  let collatorLanguage = null;
  let folderPathCache = new WeakMap();

  function compareDockText(a, b) {
    const language = game.i18n.lang || undefined;
    if (!textCollator || language !== collatorLanguage) {
      textCollator = new Intl.Collator(language, { sensitivity: "base" });
      collatorLanguage = language;
    }
    return textCollator.compare(a || "", b || "");
  }

  function invalidateActorTypeCaches() {
    cachedNPCTypes = null;
    cachedPCTypes = null;
  }

  function getNPCTypes() {
    if (cachedNPCTypes) return cachedNPCTypes;
    try {
      cachedNPCTypes = parseCSVTypes(game.settings.get(MODULE_ID, "npcActorTypes"));
    } catch {
      cachedNPCTypes = parseCSVTypes("npc, adversary, creature, monster, minion");
    }
    return cachedNPCTypes;
  }
  function getPCTypes() {
    if (cachedPCTypes) return cachedPCTypes;
    try {
      cachedPCTypes = parseCSVTypes(game.settings.get(MODULE_ID, "pcActorTypes"));
    } catch {
      cachedPCTypes = parseCSVTypes("character, pc, hero, player");
    }
    return cachedPCTypes;
  }
  function hasChangedPath(diff, path) {
    if (!diff || typeof diff !== "object") return false;
    if (Object.prototype.hasOwnProperty.call(diff, path)) return true;
    return foundry.utils.hasProperty(diff, path);
  }

  function getChangedModuleFlagKeys(diff) {
    const keys = new Set();
    const nested = diff?.flags?.[MODULE_ID];
    if (nested && typeof nested === "object") {
      for (const key of Object.keys(nested)) keys.add(key.replace(/^-=/, ""));
    }

    const flattenedContainer = diff?.[`flags.${MODULE_ID}`];
    if (flattenedContainer && typeof flattenedContainer === "object") {
      for (const key of Object.keys(flattenedContainer)) keys.add(key.replace(/^-=/, ""));
    }

    const prefix = `flags.${MODULE_ID}.`;
    for (const key of Object.keys(diff || {})) {
      if (key.startsWith(prefix)) keys.add(key.slice(prefix.length).replace(/^-=/, ""));
    }
    return keys;
  }

  function hasChangedModuleFlag(keys, flag) {
    for (const key of keys) {
      if (key === flag || key.startsWith(`${flag}.`)) return true;
    }
    return false;
  }

  function hasAnyChangedModuleFlag(keys, flags) {
    for (const flag of flags) {
      if (hasChangedModuleFlag(keys, flag)) return true;
    }
    return false;
  }
  function isNPC(a) {
    const t = String(a?.type ?? "").toLowerCase();
    const types = getNPCTypes();
    return types.size ? types.has(t) : true; // empty means 'any'
  }
  function isPC(a) {
    const t = String(a?.type ?? "").toLowerCase();
    const types = getPCTypes();
    return types.size ? types.has(t) : true;
  }


  // ── SETTINGS (client) ────────────────────────────────────────────────────────
  Hooks.once("init", () => {
    game.settings.register(MODULE_ID, "npcDockSort",    { scope: "client", config: false, type: String, default: "name-asc" });
    game.settings.register(MODULE_ID, "npcDockFolder",  { scope: "client", config: false, type: String, default: "all" });
    game.settings.register(MODULE_ID, "npcDockSearch",  { scope: "client", config: false, type: String, default: "" });
    game.settings.register(MODULE_ID, "npcDockCollapsed", { scope: "client", config: false, type: Boolean, default: false });
  });

  const getSortMode   = () => { try { return game.settings.get(MODULE_ID, "npcDockSort")   || "name-asc"; } catch { return "name-asc"; } };
  const setSortMode   = (v) => { try { game.settings.set(MODULE_ID, "npcDockSort",   v); } catch {} };
  const getFolderSel  = () => { try { return game.settings.get(MODULE_ID, "npcDockFolder") || "all"; } catch { return "all"; } };
  const setFolderSel  = (v) => { try { game.settings.set(MODULE_ID, "npcDockFolder", v); } catch {} };
  const getSearchText = () => { try { return game.settings.get(MODULE_ID, "npcDockSearch") || ""; } catch { return ""; } };
  const setSearchText = (v) => { try { game.settings.set(MODULE_ID, "npcDockSearch", v); } catch {} };
  const getIsCollapsed = () => { try { return game.settings.get(MODULE_ID, "npcDockCollapsed"); } catch { return false; } };
  const setIsCollapsed = (v) => { try { game.settings.set(MODULE_ID, "npcDockCollapsed", v); } catch {} };
  const getShowActivePortraits = () => { try { return !!game.settings.get(MODULE_ID, "showActivePortraits"); } catch { return true; } };
  const setShowActivePortraits = (v) => { try { game.settings.set(MODULE_ID, "showActivePortraits", !!v); } catch {} };
  const getUpdateDockPreviews = () => {
    if (updateDockPreviewsEnabledCache !== null) return updateDockPreviewsEnabledCache;
    try {
      updateDockPreviewsEnabledCache = game.settings.get(MODULE_ID, "updateDockPreviews") !== false;
    } catch {
      updateDockPreviewsEnabledCache = true;
    }
    return updateDockPreviewsEnabledCache;
  };
  const getPCFolderSel  = () => { try { return game.settings.get(MODULE_ID, "pcDockFolder") || "all"; } catch { return "all"; } };
  const setPCFolderSel  = (v) => { try { game.settings.set(MODULE_ID, "pcDockFolder", v); } catch {} };
  const getNpcDockWidth = () => { try { return game.settings.get(MODULE_ID, "npcDockWidth") || 40; } catch { return 40; } };
  const getNpcDockRows = () => {
    try {
      const value = Number(game.settings.get(MODULE_ID, "npcDockRows")) || 1;
      return Math.max(1, Math.min(5, Math.trunc(value)));
    } catch {
      return 1;
    }
  };

  const NPC_DOCK_CARD_SIZE = 100;
  const NPC_DOCK_GAP = 8;
  const PLAYER_DOCK_CARD_SIZE = 50;
  const PLAYER_DOCK_GAP = 6;

  // Helper to apply NPC dock layout settings
  function applyNpcDockLayout() {
    if (!isGmClient()) return;
    const root = document.getElementById(DOCK_ID);
    if (root) {
      const width = getNpcDockWidth();
      const rows = getNpcDockRows();
      const height = rows * NPC_DOCK_CARD_SIZE + Math.max(0, rows - 1) * NPC_DOCK_GAP;
      const playerVisibleRows = rows * 2;
      const playerHeight = playerVisibleRows * PLAYER_DOCK_CARD_SIZE + Math.max(0, playerVisibleRows - 1) * PLAYER_DOCK_GAP;
      root.style.width = `${width}vw`;
      root.style.setProperty("--ginzzzu-npc-dock-rows", String(rows));
      root.style.setProperty("--ginzzzu-npc-dock-height", `${height}px`);
      root.style.setProperty("--ginzzzu-npc-dock-grid-rows", `repeat(${rows}, ${NPC_DOCK_CARD_SIZE}px)`);
      root.style.setProperty("--ginzzzu-player-panel-height", `${playerHeight}px`);
      root.classList.toggle("npc-rows-1", rows === 1);
      root.classList.toggle("npc-rows-2", rows === 2);
      root.classList.toggle("npc-rows-3plus", rows >= 3);
    }
  }

  // Контролы
    let searchEl;
    let sortEl;
    let folderEl;
    let clearBtn;

  // ── COLORS (folder-based) ────────────────────────────────────────────────────
  function hexToRgb(hex) {
    if (!hex) return null;
    const m = String(hex).trim().replace("#", "");
    const v = m.length === 3 ? m.split("").map(x=>x+x).join("") : m;
    const int = parseInt(v, 16);
    if (Number.isNaN(int)) return null;
    return { r: (int>>16)&255, g: (int>>8)&255, b: int&255 };
  }
  function rgbaStr(rgb, a=0.35) { if (!rgb) return ""; return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${a})`; }
  function getActorFolderColor(actor) {
    let f = actor?.folder ?? null;
    while (f) { if (f.color) return f.color; f = f.folder ?? null; }
    return null;
  }

  // ── FOLDERS / TOOLTIP / PATH ────────────────────────────────────────────────
  function getFolderPath(actor) {
    const folder = actor?.folder;
    if (!folder) return "";
    if (folderPathCache.has(folder)) return folderPathCache.get(folder);
    const names = [];
    let f = folder;
    while (f) { names.unshift(f.name || ""); f = f.folder ?? null; }
    const path = names.join(" / ");
    folderPathCache.set(folder, path);
    return path;
  }

  function makeTooltip(actor, previewName = actor?.name || "") {
    const name = previewName || "";

    // Если имени нет вообще — не показываем подсказку
    if (!name) return "";

    const folderPath = getFolderPath(actor);
    const activeEmotion = getActiveDockEmotionLabel(actor);
    return [
      name,
      folderPath,
      activeEmotion
        ? `${game.i18n.localize("GINZZZUPORTRAITS.PortraitConfig.activeEmotion")}: ${activeEmotion}`
        : ""
    ].filter(Boolean).join("\n");
  }

  function getActiveDockEmotionLabel(actor) {
    if (!actor) return "";
    const key = String(foundry.utils.getProperty(actor, FLAG_PORTRAIT_EMOTION) ?? "");
    const match = /^custom_(\d+)$/.exec(key);
    if (!match) return "";
    const emotion = getDockCustomEmotions(actor)[Number(match[1])];
    if (!emotion) return "";
    return String(emotion.name || emotion.displayName
      || game.i18n.localize("GINZZZUPORTRAITS.PortraitConfig.unnamedEmotion"));
  }

  function getLegacyDockDisplayName(actor) {
    const rawDisplayName = foundry.utils.getProperty(actor, FLAG_DISPLAY_NAME) ?? "";
    const customName = typeof rawDisplayName === "string" ? rawDisplayName.trim() : "";
    return customName || actor?.name || "";
  }

  function resolveDockPreview(actor) {
    const legacyName = getLegacyDockDisplayName(actor);
    if (!getUpdateDockPreviews()) {
      return {
        image: actor?.img || actor?.prototypeToken?.texture?.src || DOCK_FALLBACK_IMAGE,
        displayName: legacyName,
        accessibleName: actor?.name || legacyName,
        tooltipName: actor?.name || legacyName
      };
    }

    const displayName = getActorPortraitDisplayName(actor, legacyName || "Portrait");
    return {
      image: getActorPortraitImage(actor) || DOCK_FALLBACK_IMAGE,
      displayName,
      accessibleName: displayName,
      tooltipName: displayName
    };
  }

  function getDockPreview(actor) {
    const actorId = actor?.id;
    if (!actorId) return resolveDockPreview(actor);
    if (!dockPreviewCache.has(actorId)) {
      dockPreviewCache.set(actorId, resolveDockPreview(actor));
    }
    return dockPreviewCache.get(actorId);
  }

  function createDockImage(preview) {
    const img = document.createElement("img");
    img.loading = "lazy";
    img.decoding = "async";
    img.alt = preview.accessibleName || "";
    img.draggable = false;
    img.dataset.dockSource = preview.image;
    setDockThumbnail(img, preview.image);
    return img;
  }

  function applyDockPreviewToElement(element, actor) {
    if (!element || !actor) return;
    const preview = getDockPreview(actor);
    const image = element.querySelector("img");
    if (image) {
      if (image.dataset.dockSource !== preview.image) {
        image.dataset.dockSource = preview.image;
        const transitionId = String((Number(element.dataset.dockTransitionId) || 0) + 1);
        element.dataset.dockTransitionId = transitionId;
        element.classList.add("dock-emotion-transition");
        const finish = () => {
          if (element.dataset.dockTransitionId === transitionId)
            element.classList.remove("dock-emotion-transition");
        };
        image.addEventListener("load", finish, { once: true });
        setTimeout(finish, 1000);
      }
      setDockThumbnail(image, preview.image);
      if (image.alt !== preview.accessibleName) image.alt = preview.accessibleName;
    }

    const label = element.querySelector(".npc-label");
    if (label && label.textContent !== preview.displayName) {
      label.textContent = preview.displayName;
    }

    const tooltip = makeTooltip(actor, preview.tooltipName);
    if (element.title !== tooltip) element.title = tooltip;
  }

  function refreshActorDockPreview(actor) {
    if (!isGmClient() || !actor?.id) return;
    dockPreviewCache.delete(actor.id);

    const root = document.getElementById(DOCK_ID);
    if (!root) return;
    const actorId = String(actor.id);
    const escapedActorId = globalThis.CSS?.escape
      ? globalThis.CSS.escape(actorId)
      : actorId.replace(/["\\]/g, "\\$&");
    for (const element of root.querySelectorAll(`[data-actor-id="${escapedActorId}"]`)) {
      applyDockPreviewToElement(element, actor);
    }
  }

  function refreshAllDockPreviews() {
    updateDockPreviewsEnabledCache = null;
    dockPreviewCache.clear();
    if (!isGmClient()) return;

    const root = document.getElementById(DOCK_ID);
    if (!root) return;
    for (const element of root.querySelectorAll("[data-actor-id]")) {
      const actor = game.actors?.get(element.dataset.actorId);
      if (actor) applyDockPreviewToElement(element, actor);
    }
  }

  function getDockCustomEmotions(actor) {
    if (!actor) return [];
    const emotions = foundry.utils.getProperty(actor, FLAG_CUSTOM_EMOTIONS);
    return Array.isArray(emotions) ? emotions : [];
  }

  function canCycleDockEmotion(actorId) {
    const actor = game.actors?.get(actorId);
    return !!actor && getDockCustomEmotions(actor).length > 0;
  }

  function showDockEmotionFeedback(actorId, label) {
    const root = document.getElementById(DOCK_ID);
    if (!root) return;
    const escapedActorId = globalThis.CSS?.escape
      ? globalThis.CSS.escape(String(actorId))
      : String(actorId).replace(/["\\]/g, "\\$&");
    for (const card of root.querySelectorAll(`.item[data-actor-id="${escapedActorId}"]`)) {
      let badge = card.querySelector(".dock-emotion-feedback");
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "dock-emotion-feedback";
        card.appendChild(badge);
      }
      badge.textContent = label;
      card.classList.add("show-emotion-feedback");
      clearTimeout(dockEmotionFeedbackTimers.get(card));
      dockEmotionFeedbackTimers.set(card, setTimeout(() => {
        card.classList.remove("show-emotion-feedback");
      }, 1100));
    }
  }

  async function cycleDockEmotion(actorId, direction) {
    if (pendingDockEmotionChanges.has(actorId)) return;
    const actor = game.actors?.get(actorId);
    if (!actor) return;
    const customs = getDockCustomEmotions(actor);
    if (!customs.length) return;

    const currentKey = String(foundry.utils.getProperty(actor, FLAG_PORTRAIT_EMOTION) ?? "none");
    const match = /^custom_(\d+)$/.exec(currentKey);
    const selectedCustomIndex = match ? Number(match[1]) : -1;
    const currentIndex = selectedCustomIndex >= 0 && selectedCustomIndex < customs.length
      ? selectedCustomIndex + 1
      : 0;
    const nextIndex = (currentIndex + (direction > 0 ? 1 : -1) + customs.length + 1) % (customs.length + 1);
    const nextEmotion = nextIndex === 0 ? null : customs[nextIndex - 1];
    const rawHeight = Number(nextEmotion?.heightMultiplier);
    const heightMultiplier = nextEmotion
      ? (Number.isFinite(rawHeight) && rawHeight >= 0 ? rawHeight : 1)
      : null;

    pendingDockEmotionChanges.add(actorId);
    try {
      await actor.update({
        [FLAG_PORTRAIT_EMOTION]: nextEmotion ? `custom_${nextIndex - 1}` : null,
        [FLAG_EMOTION_HEIGHT_MULTIPLIER]: heightMultiplier
      });
      const label = nextEmotion
        ? String(nextEmotion.name || nextEmotion.displayName || game.i18n.localize("GINZZZUPORTRAITS.PortraitConfig.unnamedEmotion"))
        : game.i18n.localize("GINZZZUPORTRAITS.PortraitConfig.basePortrait");
      showDockEmotionFeedback(actorId, label);
    } catch (error) {
      console.error("[ginzzzu-portraits] Failed to cycle dock emotion", actorId, error);
    } finally {
      pendingDockEmotionChanges.delete(actorId);
    }
  }

  function collectActorFoldersWithPC() {
    const actors = (game.actors?.contents ?? []).filter(a => isPC(a));
    const usedFolderIds = new Set();
    for (const a of actors) {
      let f = a.folder ?? null;
      while (f) { usedFolderIds.add(f.id); f = f.folder ?? null; }
    }
    const folders = (game.folders?.filter(f => f.type === "Actor") ?? [])
      .filter(f => usedFolderIds.has(f.id))
      .map(f => ({ id: f.id, name: f.name, path: getFolderPath({ folder: f }) || f.name }));
    folders.sort((x,y) => (x.path||"").localeCompare(y.path||"", game.i18n.lang || undefined, { sensitivity:"base" }));
    return folders;
  }

  function collectActorFoldersWithNPC() {
    const actors = (game.actors?.contents ?? []).filter(a => isNPC(a) && !isActorInIgnoredNPCFolder(a));
    const usedFolderIds = new Set();
    for (const a of actors) {
      let f = a.folder ?? null;
      while (f) { usedFolderIds.add(f.id); f = f.folder ?? null; }
    }
    const folders = (game.folders?.filter(f => f.type === "Actor") ?? [])
      .filter(f => usedFolderIds.has(f.id))
      .map(f => ({ id: f.id, name: f.name, path: getFolderPath({ folder: f }) || f.name }));
    folders.sort((x,y) => (x.path||"").localeCompare(y.path||"", game.i18n.lang || undefined, { sensitivity:"base" }));
    return folders;
  }

  // ── DOM ─────────────────────────────────────────────────────────────────────
  function ensureDock() {
    if (!isGmClient()) return null;
    let root = document.getElementById(DOCK_ID);
    if (root) return root;

    // Корень
    root = document.createElement("div");
    root.id = DOCK_ID;
    root.style.display = "none";
    document.body.appendChild(root);

    // Apply NPC dock layout settings
    applyNpcDockLayout();

    // Mini dock container (CSS handles layout) — shows currently active portraits as circles
    const mini = document.createElement("div");
    mini.className = "active-portraits";
    // visibility controlled by user setting
    mini.style.display = getShowActivePortraits() ? "" : "none";
    root.appendChild(mini);

    // Toolbar
    const toolbar = document.createElement("div");
    toolbar.className = "toolbar";
    const isCollapsed = getIsCollapsed();
    toolbar.innerHTML = `
      <div class="left">
        <input id="ginzzzu-npc-search" type="text" placeholder="${game.i18n.localize("GINZZZUPORTRAITS.searchNPC")}">
      </div>
      <div class="right">
        <label>${game.i18n.localize("GINZZZUPORTRAITS.sorting")}</label>
        <select id="ginzzzu-npc-sort">
          <option value="name-asc">${game.i18n.localize("GINZZZUPORTRAITS.sortByName")}</option>
          <option value="folder-asc">${game.i18n.localize("GINZZZUPORTRAITS.sortByFolder")}</option>
          <option value="${FOUNDRY_FOLDER_SORT_MODE}">${game.i18n.localize("GINZZZUPORTRAITS.sortByFoundry")}</option>
        </select>

        <label>${game.i18n.localize("GINZZZUPORTRAITS.displaySrc")}</label>
        <select id="ginzzzu-npc-folder">
          <option value="from-scene">${game.i18n.localize("GINZZZUPORTRAITS.fromScene")}</option>
          <option value="all">${game.i18n.localize("GINZZZUPORTRAITS.allFolders")}</option>
        </select>
        <button class="clear-all" id="ginzzzu-npc-clear" title="${game.i18n.localize("GINZZZUPORTRAITS.hideAllPortraits")}">🧹</button>
        <button class="collapse-btn" id="ginzzzu-npc-collapse" title="${isCollapsed ? game.i18n.localize("GINZZZUPORTRAITS.showPanelUI") : game.i18n.localize("GINZZZUPORTRAITS.hidePanelUI")}">
          <i class="fas ${isCollapsed ? 'fa-expand' : 'fa-compress'}"></i>
        </button>
      </div>
    `;
    root.appendChild(toolbar);

    // Контент: players + NPC (избранные отдельной колонкой)
    const content = document.createElement("div");
    content.className = "content";

    if (game.settings.get(MODULE_ID, "playerCharactersPanelEnabled")) {
      content.innerHTML = `
        <div class="players"></div>
        <div class="npc-favs" style="display:none"></div>
        <div class="npcs"><div class="rail"></div></div>
      `;
    } else {
      content.innerHTML = `
        <div class="players" style="display:none; visibility:hidden;"></div>
        <div class="npc-favs" style="display:none"></div>
        <div class="npcs"><div class="rail"></div></div>
      `;
    }
    root.appendChild(content);



    attachDockWheelScrolling(root, {
      canCycleEmotion: canCycleDockEmotion,
      cycleEmotion: cycleDockEmotion
    });



    // Контекстное меню карточек отключаем (ПКМ — открыть лист)
    root.addEventListener("contextmenu", (ev) => {
      if ((ev.target instanceof HTMLElement) && ev.target.closest(`#${DOCK_ID} .item`)) {
        ev.preventDefault();
      }
    });
    
    searchEl = toolbar.querySelector("#ginzzzu-npc-search");
    sortEl   = toolbar.querySelector("#ginzzzu-npc-sort");
    folderEl = toolbar.querySelector("#ginzzzu-npc-folder");
    clearBtn = toolbar.querySelector("#ginzzzu-npc-clear");

    searchEl.value = getSearchText();
    sortEl.value   = getSortMode();
    folderEl.value = getFolderSel();

    searchEl.addEventListener("input", (e) => { setSearchText(e.target.value || ""); scheduleRebuild(80); });
    sortEl.addEventListener("change", (e) => { setSortMode(e.target.value); scheduleRebuild(0); });
    folderEl.addEventListener("change", (e) => { setFolderSel(e.target.value || "all"); scheduleRebuild(0); });

    clearBtn.addEventListener("click", async (e) => { e.preventDefault(); await hideAllPortraitsAllActors(); });

    // Collapse button functionality
    const collapseBtn = toolbar.querySelector("#ginzzzu-npc-collapse");
    collapseBtn.addEventListener("click", (e) => {
      e.preventDefault();
      const isCollapsed = !getIsCollapsed();
      setIsCollapsed(isCollapsed);
      root.classList.toggle("collapsed", isCollapsed);
      collapseBtn.title = isCollapsed ? game.i18n.localize("GINZZZUPORTRAITS.showPanelUI") : game.i18n.localize("GINZZZUPORTRAITS.hidePanelUI");
      collapseBtn.querySelector("i").className = `fas ${isCollapsed ? 'fa-expand' : 'fa-compress'}`;
    });

    // Apply initial collapsed state
    root.classList.toggle("collapsed", getIsCollapsed());

    return root;
  }

  // Обновить список опций папок
  function refreshFolderSelectOptions() {
    const root = ensureDock();
    const sel = root.querySelector("#ginzzzu-npc-folder");
    if (!sel) return;
    const current = getFolderSel();

    // Базовые источники
    sel.innerHTML = `
      <option value="from-scene">${game.i18n.localize("GINZZZUPORTRAITS.fromScene")}</option>
      <option value="all">${game.i18n.localize("GINZZZUPORTRAITS.allFolders")}</option>
    `;

    // Далее — папки с NPC
    const list = collectActorFoldersWithNPC();
    for (const f of list) {
      const opt = document.createElement("option");
      opt.value = f.id;
      opt.textContent = f.path || f.name || "(без имени)";
      sel.appendChild(opt);
    }
    
    addNpcDockOptions(sel);    

    sel.value = current;
    if (sel.value !== current) { sel.value = "all"; setFolderSel("all"); }
  }

  // Клик по карточке: toggle флага (общая для NPC/PLAYER)
  async function onCardClickToggle(ev) {
    ev.preventDefault();
    const btn = ev.currentTarget;
    // Если карточка в процессе перетаскивания — игнорируем клик
    if (btn?.dataset?.dragging) return;
    const actor = game.actors.get(btn.dataset.actorId);
    if (!actor) return;

    if (isPortraitControlKeyActive(PORTRAIT_KEYBINDINGS.PANEL_OPEN_SHEET_MODIFIER, ev)) {
      ev.stopPropagation();
      actor.sheet?.render(true);
      return;
    }

    const isShown = !!foundry.utils.getProperty(actor, FLAG_PORTRAIT_SHOWN);
    try { await actor.update({ [FLAG_PORTRAIT_SHOWN]: !isShown }); }
    catch (e) { console.error("[threeO-dock] toggle error:", e); }
  }
  // ПКМ по карточке: открыть лист
  function onCardRightMouse(ev) {
    if (ev.button !== 2) return;
    ev.preventDefault();
    const btn = ev.currentTarget;
    const actor = game.actors.get(btn.dataset.actorId);
    if (actor) setTimeout(() => actor.sheet?.render(true), 100);
  }

  // СКМ (колёсико) по карточке NPC — пометить/снять избранное
  async function onCardMiddleFav(ev) {
    if (ev.button !== 1) return;
    ev.preventDefault();
    ev.stopPropagation();
    const btn = ev.currentTarget;
    const actor = game.actors.get(btn.dataset.actorId);
    if (!actor) return;
    const isFav = !!foundry.utils.getProperty(actor, FLAG_FAVORITE);
    try {
      const animationClass = isFav ? 'removing-from-favorites' : 'adding-to-favorites';
      // Добавляем соответствующий класс анимации
      btn.classList.add(animationClass);
      // Ждем окончания анимации перед обновлением
      await new Promise(resolve => setTimeout(resolve, 100));
      await actor.update({ [FLAG_FAVORITE]: !isFav });
      scheduleRebuild(0);
      // Удаляем класс анимации
      btn.classList.remove(animationClass);
    } catch (e) {
      console.error("[threeO-dock] fav toggle error:", e);
      btn.classList.remove('adding-to-favorites');
      btn.classList.remove('removing-from-favorites');
    }
  }

  // Drag-and-drop: allow dragging an actor card onto the canvas to spawn a token
  function onCardDragStart(ev) {
    const btn = ev.currentTarget;
    const actor = game.actors.get(btn.dataset.actorId);
    if (!actor) return;
    // mark as dragging so click handlers can ignore the click
    try { btn.dataset.dragging = "1"; } catch(e) {}
    try {
      const data = { type: "Actor", id: actor.id, uuid: actor.uuid };
      ev.dataTransfer.setData("text/plain", JSON.stringify(data));
      ev.dataTransfer.effectAllowed = "copy";
      const img = btn.querySelector("img");
      if (img?.naturalWidth) {
        // Use the portrait as the drag image if available
        try { ev.dataTransfer.setDragImage(img, (img.width||32)/2, (img.height||32)/2); } catch(e) {}
      }
    } catch (e) {
      console.warn("[threeO-dock] dragstart error:", e);
    }
  }

  function onCardDragEnd(ev) {
    const btn = ev.currentTarget;
    try { delete btn.dataset.dragging; } catch(e) { btn.removeAttribute && btn.removeAttribute('data-dragging'); }
  }

  // Построить карточки players (type "player") с учетом фильтра по папке
  function buildPlayers(container) {
    let pcs = (game.actors?.contents ?? []).filter(a => isPC(a));

    // Фильтр по выбранной папке игроков
    const pcFolderSel = getPCFolderSel();
    if (pcFolderSel === "no-folder") {
      // только игроки без папки
      pcs = pcs.filter(a => !a.folder);
    } else if (pcFolderSel !== "all") {
      // только игроки из выбранной папки (учитывая вложенность)
      pcs = pcs.filter(a => {
        let f = a.folder ?? null;
        while (f) {
          if (f.id === pcFolderSel) return true;
          f = f.folder ?? null;
        }
        return false;
      });
    }
    // порядок: сначала избранное, потом по имени
    pcs.sort((a, b) => {
      // сначала по избранному
      const aFav = !!foundry.utils.getProperty(a, `flags.${MODULE_ID}.pcFavorite`);
      const bFav = !!foundry.utils.getProperty(b, `flags.${MODULE_ID}.pcFavorite`);
      if (aFav !== bFav) return bFav ? 1 : -1;
      // затем по имени
      return compareDockText(a.name, b.name);
    });
    let grid = npcGrids.get(container);
    if (!grid) {
      grid = createVirtualDockGrid(container, {
        createCard: createPlayerCard, getRows: count => {
          const rows = getNpcDockRows();
          if (rows >= 3) return 1;
          if (rows === 2) return count < 2 ? 1 : 2;
          return count < 3 ? 1 : count < 5 ? 2 : 3;
        },
        vertical: true, size: PLAYER_DOCK_CARD_SIZE, gap: PLAYER_DOCK_GAP
      });
      npcGrids.set(container, grid);
    }
    grid.setItems(pcs);
  }

  function createPlayerCard(a) {
      const preview = getDockPreview(a);
      const btn = document.createElement("div");
      btn.className = "item";
      btn.dataset.actorId = a.id;
      btn.title = makeTooltip(a, preview.tooltipName);
      // PC favorite flag (middle click)
      const FLAG_FAV_PC = `flags.${MODULE_ID}.pcFavorite`;

      btn.appendChild(createDockImage(preview));

      // Make card draggable to allow dropping an Actor onto the canvas
      btn.draggable = true;
      btn.addEventListener("dragstart", onCardDragStart);
      btn.addEventListener("dragend", onCardDragEnd);

      const shown = !!foundry.utils.getProperty(a, FLAG_PORTRAIT_SHOWN);
      if (shown) btn.classList.add("is-on");

      // PC favorite visual
      if (foundry.utils.getProperty(a, FLAG_FAV_PC)) {
        btn.classList.add("is-fav");
        const star = document.createElement("div");
        star.className = "fav-star";
        star.textContent = "★";
        btn.appendChild(star);
      }

      const folderHex = getActorFolderColor(a);
      if (folderHex) {
        const rgb = hexToRgb(folderHex);
        btn.style.setProperty("--folder-bg",     rgbaStr(rgb, 0.35));
        btn.style.setProperty("--folder-color",  rgbaStr(rgb, 0.8));
      }

      btn.addEventListener("click", onCardClickToggle);
      btn.addEventListener("mousedown", onCardRightMouse);
      // middle-click to toggle pc favorite
      btn.addEventListener("mousedown", async (ev) => {
        if (ev.button !== 1) return;
        ev.preventDefault();
        ev.stopPropagation();
        const isFav = !!foundry.utils.getProperty(a, `flags.${MODULE_ID}.pcFavorite`);
        try {
          const animationClass = isFav ? 'removing-from-favorites' : 'adding-to-favorites';
          ev.currentTarget.classList.add(animationClass);
          await new Promise(resolve => setTimeout(resolve, 100));
          await a.update({ [`flags.${MODULE_ID}.pcFavorite`]: !isFav });
           scheduleRebuild(0); 
          } catch (e) {
             console.error(e);
          }
      });

      return btn;
  }

    // Построить карточки NPC (с учётом фильтров, БЕЗ избранных — они в отдельной колонке)
  function buildNPCs(containerRail) {
    if (!containerRail) return;
    containerRail.classList.remove("is-empty");
    let grid = npcGrids.get(containerRail);
    if (!grid) {
      grid = createVirtualDockGrid(containerRail, {
        createCard: createNPCCard, getRows: getNpcDockRows,
        size: NPC_DOCK_CARD_SIZE, gap: NPC_DOCK_GAP
      });
      npcGrids.set(containerRail, grid);
    }

    let npcs = (game.actors?.contents ?? []).filter(a => isNPC(a) && !isActorInIgnoredNPCFolder(a));

    // фильтр по источнику (папка / со сцены / все)
    const folderSel = getFolderSel();
    if (folderSel === "from-scene") {
      const tokens = canvas?.tokens?.placeables ?? [];
      const actorIdsOnScene = new Set(
        tokens.map(t => t?.actor?.id || t?.document?.actorId || t?.actorId).filter(Boolean)
      );
      npcs = npcs.filter(a => actorIdsOnScene.has(a.id));
    } else if (folderSel !== "all") {
      const filterCriteria = getFilterCriteria(folderSel);
      if (filterCriteria) {
        npcs = filterNpcs(filterCriteria, npcs);
      } else {
        npcs = npcs.filter(a => {
          let f = a.folder ?? null;
          while (f) { if (f.id === folderSel) return true; f = f.folder ?? null; }
          return false;
        });
      }
    }

    // поиск
    const q = (getSearchText() || "").trim().toLowerCase();
    if (q) {
      npcs = npcs.filter(a => {
        const name = (a.name || "").toLowerCase();
        const path = (getFolderPath(a) || "").toLowerCase();
        return name.includes(q) || path.includes(q);
      });
    }

    if (!npcs.length) {
      grid.setItems([]);
      containerRail.classList.add("is-empty");
      containerRail.innerHTML = `<div class="empty">${game.i18n.localize("GINZZZUPORTRAITS.noNPCFound")}</div>`;
      return;
    }

    // разделяем на избранных и остальных
    const rest = [];
    for (const a of npcs) {
      if (!foundry.utils.getProperty(a, FLAG_FAVORITE)) rest.push(a);
    }

    // если все совпадающие оказались избранными — основная лента пустая
    if (!rest.length) {
      grid.setItems([]);
      containerRail.classList.add("is-empty");
      containerRail.innerHTML = `<div class="empty">${game.i18n.localize("GINZZZUPORTRAITS.allInFavorites") || "Все подходящие NPC отмечены ★ и показаны в колонке избранных"}</div>`;
      return;
    }

    // сортировка остальных
    const mode = getSortMode();
    if (mode === "folder-asc") {
      rest.sort((a, b) => {
        const pa = getFolderPath(a), pb = getFolderPath(b);
        const byFolder = compareDockText(pa, pb);
        if (byFolder !== 0) return byFolder;
        return compareDockText(a.name, b.name);
      });
    } else if (mode === FOUNDRY_FOLDER_SORT_MODE) {
      const actorFolders = game.folders?.filter?.(folder => folder?.type === "Actor") ?? [];
      rest.sort(createFoundryActorDirectoryComparator(actorFolders, {
        locale: game.i18n.lang || undefined
      }));
    } else {
      rest.sort((a, b) => compareDockText(a.name, b.name));
    }

    grid.setItems(rest);
  }

  function createNPCCard(a) {
      const preview = getDockPreview(a);
      const btn = document.createElement("div");
      btn.className = "item";
      btn.dataset.actorId = a.id;
      btn.title = makeTooltip(a, preview.tooltipName);

      btn.appendChild(createDockImage(preview));

      const label = document.createElement("div");
      label.className = "npc-label";
      label.textContent = preview.displayName || "";
      btn.appendChild(label);

      const shown = !!foundry.utils.getProperty(a, FLAG_PORTRAIT_SHOWN);
      if (shown) btn.classList.add("is-on");

      const folderHex = getActorFolderColor(a);
      if (folderHex) {
        const rgb = hexToRgb(folderHex);
        btn.style.setProperty("--folder-bg",     rgbaStr(rgb, 0.35));
        btn.style.setProperty("--folder-color",  rgbaStr(rgb, 0.8));
      }

      // draggable
      btn.draggable = true;
      btn.addEventListener("dragstart", onCardDragStart);
      btn.addEventListener("dragend", onCardDragEnd);

      btn.addEventListener("click", onCardClickToggle);
      btn.addEventListener("mousedown", onCardRightMouse);
      btn.addEventListener("mousedown", onCardMiddleFav);  // СКМ — пометить избранным

      return btn;
  }


    // Отдельная колонка избранных NPC — маленькие портреты, вертикальный скролл
  function buildNPCFavs(containerFavs) {
    if (!containerFavs) return;
    let grid = npcGrids.get(containerFavs);
    if (!grid) {
      grid = createVirtualDockGrid(containerFavs, {
        createCard: createNPCFavoriteCard, getRows: count => count < 3 ? 1 : count < 5 ? 2 : 3,
        vertical: true, size: PLAYER_DOCK_CARD_SIZE, gap: PLAYER_DOCK_GAP
      });
      npcGrids.set(containerFavs, grid);
    }

    // собираем ТОЛЬКО избранных NPC (независимо от фильтров)
    let favs = (game.actors?.contents ?? [])
      .filter(a => isNPC(a) && !isActorInIgnoredNPCFolder(a) && !!foundry.utils.getProperty(a, FLAG_FAVORITE));

    if (!favs.length) {
      grid.setItems([]);
      return;
    }

    // сортируем по имени
    favs.sort((a, b) => compareDockText(a.name, b.name));
    grid.setItems(favs);
  }

  function createNPCFavoriteCard(a) {
      const preview = getDockPreview(a);
      const btn = document.createElement("div");
      btn.className = "item";
      btn.dataset.actorId = a.id;
      btn.title = makeTooltip(a, preview.tooltipName);

      btn.appendChild(createDockImage(preview));

      // включён ли портрет
      if (foundry.utils.getProperty(a, FLAG_PORTRAIT_SHOWN)) {
        btn.classList.add("is-on");
      }

      // звездочка для наглядности
      const star = document.createElement("div");
      star.className = "fav-star";
      star.textContent = "★";
      btn.appendChild(star);

      const folderHex = getActorFolderColor(a);
      if (folderHex) {
        const rgb = hexToRgb(folderHex);
        btn.style.setProperty("--folder-bg",    rgbaStr(rgb, 0.35));
        btn.style.setProperty("--folder-color", rgbaStr(rgb, 0.8));
      }

      // draggable
      btn.draggable = true;
      btn.addEventListener("dragstart", onCardDragStart);
      btn.addEventListener("dragend", onCardDragEnd);

      btn.addEventListener("click", onCardClickToggle);
      btn.addEventListener("mousedown", onCardRightMouse);
      btn.addEventListener("mousedown", onCardMiddleFav); // СКМ — снять/поставить ★

      return btn;
  }


    // Мини-док: кружочки текущих активных портретов (и NPC, и PC)
    let miniDockTimer = null;
    function scheduleMiniDockRebuild(delay = 30) {
      clearTimeout(miniDockTimer);
      miniDockTimer = setTimeout(() => {
        miniDockTimer = null;
        buildMiniDock();
      }, delay);
    }

    function buildMiniDock() {
      const root = ensureDock();
      const mini = root.querySelector('.active-portraits');
      if (!mini) return;
      mini.innerHTML = "";

      // собираем актёров с поднятым флагом портрета
      let active = (game.actors?.contents ?? []).filter(a => {
        if (!foundry.utils.getProperty(a, FLAG_PORTRAIT_SHOWN)) return false;
        if (isPC(a)) return true;
        return isNPC(a) && !isActorInIgnoredNPCFolder(a);
      });
      if (!active.length) {
        mini.style.display = 'none';
        return;
      }
      active.sort((a,b) => (a.name||"").localeCompare(b.name||"", game.i18n.lang || undefined, { sensitivity: 'base' }));
      mini.style.display = '';

      const fragment = document.createDocumentFragment();
      for (const a of active) {
        const preview = getDockPreview(a);
        const btn = document.createElement('div');
        btn.className = 'dock-icon';
        btn.dataset.actorId = a.id;
        btn.title = makeTooltip(a, preview.tooltipName) || preview.accessibleName;

        btn.appendChild(createDockImage(preview));

        // favorite badge (if set)
        if (foundry.utils.getProperty(a, FLAG_FAVORITE)) {
          const f = document.createElement('div');
          f.className = 'fav';
          f.textContent = '★';
          btn.appendChild(f);
        }

        // Left click: toggle portrait (hide)
        btn.addEventListener('click', async (ev) => {
          ev.preventDefault();
          const actor = game.actors.get(btn.dataset.actorId);
          if (!actor) return;

          if (isPortraitControlKeyActive(PORTRAIT_KEYBINDINGS.PANEL_OPEN_SHEET_MODIFIER, ev)) {
            ev.stopPropagation();
            actor.sheet?.render(true);
            return;
          }

          const shown = !!foundry.utils.getProperty(actor, FLAG_PORTRAIT_SHOWN);
          try { await actor.update({ [FLAG_PORTRAIT_SHOWN]: !shown }); } catch(e) { console.error('[threeO-dock] mini toggle error', e); }
        });

        // Right click: open actor sheet (like main panel)
        btn.addEventListener('contextmenu', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const actor = game.actors.get(btn.dataset.actorId);
          if (actor) setTimeout(() => actor.sheet?.render(true), 50);
        });

        fragment.appendChild(btn);
      }
      mini.appendChild(fragment);
    }


  // Построение всего дока
  function buildDock() {
    if (!isGmClient()) return;
    const root = ensureDock();
    applyNpcDockLayout();
    // rebuild mini-dock first so it's visible above the toolbar (only if enabled)
    try { if (getShowActivePortraits()) scheduleMiniDockRebuild(0); } catch(e) { /* ignore */ }
    refreshFolderSelectOptions();

    const playersBox = root.querySelector(".players");
    const npcFavsBox = root.querySelector(".npc-favs");
    const npcRail    = root.querySelector(".npcs .rail");

    if (playersBox && game.settings.get(MODULE_ID, "playerCharactersPanelEnabled")) {
      buildPlayers(playersBox);
    } else if (playersBox) {
      npcGrids.get(playersBox)?.setItems([]);
      playersBox.innerHTML = "";
    }

    if (npcFavsBox) buildNPCFavs(npcFavsBox);
    buildNPCs(npcRail);

    root.style.display = "";
  }



  // Подсветка карточки по изменению флага (и для NPC, и для PLAYER)
  function reflectActorFlag(actor) {
    if (!isGmClient() || !actor) return;
    const shown = !!foundry.utils.getProperty(actor, FLAG_PORTRAIT_SHOWN);
    const tooltip = makeTooltip(actor, getDockPreview(actor).tooltipName);
    for (const el of document.querySelectorAll(`#${DOCK_ID} .item[data-actor-id="${actor.id}"]`)) {
      if (el.classList.contains("is-on") !== shown)
        el.classList.toggle("is-on", shown);
      if (el.title !== tooltip)
        el.title = tooltip;
    }
    // keep mini-dock in sync (only when enabled)
    try { if (getShowActivePortraits()) scheduleMiniDockRebuild(); } catch(e) { /* ignore */ }
  }

  // The token HUD and actor sheets can show actors outside the dock filters.
  async function hideAllPortraitsAllActors() {
    const shown = (game.actors?.contents ?? []).filter(actor =>
      foundry.utils.getProperty(actor, FLAG_PORTRAIT_SHOWN)
    );
    for (const actor of shown) {
      try { await actor.update({ [FLAG_PORTRAIT_SHOWN]: false }); }
      catch (error) { console.error("[ginzzzu-portraits] Failed to hide portrait", actor.id, error); }
    }
  }

  // дебаунс перестроения
  let rebuildTimer = null;
  function scheduleRebuild(delay = 60) {
    if (!isGmClient()) return;
    clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(buildDock, delay);
  }

  function handleActorDockUpdate(actor, diff) {
    if (!isGmClient()) return;
    const portraitShownChanged = foundry.utils.hasProperty(diff, FLAG_PORTRAIT_SHOWN);
    if (portraitShownChanged)
      reflectActorFlag(actor);

    const moduleFlagKeys = getChangedModuleFlagKeys(diff);
    const nameChanged = hasChangedPath(diff, "name");
    const baseImageChanged = actorUpdateTouchesPortraitBaseImage(diff);
    const displayNameChanged = hasChangedModuleFlag(moduleFlagKeys, "displayName");
    const syncedPreviewChanged =
      (getUpdateDockPreviews() && hasAnyChangedModuleFlag(moduleFlagKeys, DOCK_SYNCED_PREVIEW_MODULE_FLAGS))
      || hasChangedModuleFlag(moduleFlagKeys, "portraitEmotion");

    if (nameChanged || baseImageChanged || displayNameChanged || syncedPreviewChanged) {
      refreshActorDockPreview(actor);
    }

    // Name affects sorting/search; type and folder affect dock membership.
    // Image/emotion changes are handled above without rebuilding the dock.
    const structuralPaths = ["name", "type", "folder"];
    if (structuralPaths.some(path => hasChangedPath(diff, path)))
      scheduleRebuild();

    if (getSortMode() === FOUNDRY_FOLDER_SORT_MODE && hasChangedPath(diff, "sort"))
      scheduleRebuild();

    if (hasAnyChangedModuleFlag(moduleFlagKeys, DOCK_REBUILD_MODULE_FLAGS))
      scheduleRebuild();
  }

  // ── Hooks ────────────────────────────────────────────────────────────────────
  Hooks.once("ready", () => {
    if (!isGmClient())
      return;

    ensureDock();
    buildDock();

    // Listen for NPC dock layout setting changes
    Hooks.on("preUpdateSetting", (setting, data) => {
      if (setting.key === `${MODULE_ID}.npcDockWidth` || setting.key === `${MODULE_ID}.npcDockRows`) {
        setTimeout(() => {
          applyNpcDockLayout();
          scheduleRebuild(0);
        }, 50);
      }
    });

    Hooks.on("updateSetting", (setting) => {
      if (setting?.key === `${MODULE_ID}.npcActorTypes` || setting?.key === `${MODULE_ID}.pcActorTypes`) {
        invalidateActorTypeCaches();
        scheduleRebuild(0);
      }
    });

    // актёры
    Hooks.on("createActor", () => { scheduleRebuild(); });
    Hooks.on("deleteActor", (actor) => {
      if (actor?.id) dockPreviewCache.delete(actor.id);
      scheduleRebuild();
    });
    Hooks.on("updateActor", handleActorDockUpdate);


    // папки
    const handleFolderChange = folder => {
      if (folder?.type !== "Actor") return;
      folderPathCache = new WeakMap();
      scheduleRebuild();
    };
    Hooks.on("createFolder", handleFolderChange);
    Hooks.on("updateFolder", handleFolderChange);
    Hooks.on("deleteFolder", handleFolderChange);

    // сцена
    Hooks.on("canvasReady", () => scheduleRebuild());

    // токены
    Hooks.on("createToken",  () => scheduleRebuild());
    // Hooks.on("updateToken",  () => scheduleRebuild());
    Hooks.on("deleteToken",  () => scheduleRebuild());
  });

   function selectMatching(sel, textToMtach) {
    const arr = Array.from(sel.options);
    const match = arr.findIndex(opt => opt.text === textToMtach);
    if (match > -1) {
      for (let idx = 0; idx < arr.length; idx++) {
        sel.options[idx].selected = (idx === match);
      }
      sel.dispatchEvent(new Event('change'), { bubbles: true});
    }
  }
  
  function setDashboard(options) {
    if (!isGmClient()) return;
    if (options) {
      if (options.folder) {
        selectMatching(folderEl, options.folder);
      }
      if (options.sort) {
        selectMatching(sortEl, options.sort);
      }
      if (options.search) {
        searchEl.value = options.search;
        searchEl.dispatchEvent(new Event('input'), { bubbles: true});
      }
    }
  }

  // Экспорт
  globalThis.GinzzzuNPCDock = {
    setDashboard,
    rebuild: buildDock,
    refreshDisplayNames: () => buildDock(),
    refreshPreviews: refreshAllDockPreviews,
    show: () => { const root = ensureDock(); if (root) root.style.display = ""; },
    hide: () => { const root = ensureDock(); if (root) root.style.display = "none"; }
  };
})();
