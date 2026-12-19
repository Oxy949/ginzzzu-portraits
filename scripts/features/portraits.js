import { portraitsHiddenForCurrentUser } from "../settings.js";
import { MODULE_ID, FLAG_MODULE, FLAG_PORTRAIT_SHOWN, FLAG_CUSTOM_EMOTIONS, FLAG_DISPLAY_NAME, FLAG_PORTRAIT_EMOTION, FLAG_PORTRAIT_HEIGHT_MULTIPLIER, FLAG_PORTRAIT_VERTICAL_OFFSET_PERCENT, FLAG_EMOTION_HEIGHT_MULTIPLIER, FLAG_PORTRAIT_CUSTOM_IMAGE, FLAG_SHOW_STANDARD_EMOTIONS, FLAG_PORTRAIT_BREATHING_MULTIPLIER, EMOTIONS } from "../core/constants.js";
import { configurePortrait } from "./portrait-config.js";
import { layoutPortraitNames } from "../core/portraitNameLayout.js";
import { getPortraitVerticalOffsetPx, resolvePortraitOffsets } from "../core/portraitOffsets.js";
import { getPortraitHeightMultiplier, resolvePortraitHeights } from "../core/portraitHeights.js";
import { portraitImageChangesRowFit, resolvePortraitAspectRowFit, resolvePortraitRowFit } from "../core/portraitRowFit.js";
import { getPortraitTransformAnchor, getPortraitTransformPivotOffset } from "../core/portraitTransformPivot.js";
import { decodePortraitPose, encodePortraitPose, projectPortraitOffsets, validPortraitViewport } from "../core/portraitSync.js";
import {
  PORTRAIT_KEYBINDINGS,
  isPortraitControlKeyActive
} from "../keybindings.js";
import {
  actorUpdateTouchesPortraitBaseImage,
  getActorPortraitDisplayName,
  getActorPortraitImage
} from "../core/portraitPresentation.js";


var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

(()=>{
  const _getActorImage = getActorPortraitImage;

  // ---- Adaptive tone (по темноте сцены) ----
function _toneClamp01(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0;
}

function _toneSmoothstep(edge0, edge1, value) {
  const t = _toneClamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - (2 * t));
}

function _toneRound(value) {
  return Number(value.toFixed(4));
}

const TONE_NEUTRAL_DARKNESS = 0.1;
const toneStateByRoot = new WeakMap();

function _toneCompute(darkness, strength01) {
  const d = _toneClamp01(darkness);
  const s = _toneClamp01(strength01);

  if (d <= TONE_NEUTRAL_DARKNESS || s <= 0) {
    return {
      brightness: 1,
      contrast: 1,
      saturate: 1,
      hueDeg: 0,
      bluePreHueDeg: 0,
      blueTint: 0,
      bluePostHueDeg: 0,
      skipFilterTransition: true
    };
  }

  const dusk = _toneSmoothstep(0.12, 0.70, d) * s;
  const night = _toneSmoothstep(0.55, 1.00, d) * s;
  const deepNight = _toneSmoothstep(0.78, 1.00, d) * s;

  const brightness = 1 - (0.20 * dusk) - (0.16 * night) - (0.04 * deepNight);
  const contrast = 1 + (0.08 * dusk) - (0.03 * deepNight);
  const saturate = 1 - (0.04 * dusk) - (0.08 * night);
  const hueDeg = (-2 * dusk) - (10 * night);
  const blueTint = (0.03 * dusk) + (0.10 * night) + (0.04 * deepNight);
  const roundedHueDeg = _toneRound(hueDeg);
  const roundedBlueTint = _toneRound(blueTint);
  const hasBlueTint = roundedBlueTint > 0;

  return {
    brightness: _toneRound(brightness),
    contrast: _toneRound(contrast),
    saturate: _toneRound(saturate),
    hueDeg: roundedHueDeg,
    bluePreHueDeg: hasBlueTint ? 180 : 0,
    blueTint: roundedBlueTint,
    bluePostHueDeg: hasBlueTint ? _toneRound(roundedHueDeg - 180) : roundedHueDeg,
    skipFilterTransition: false
  };
}

function _toneGetDarknessLevel() {
  const readNumber = (getter) => {
    try {
      const value = getter();
      const number = Number(value);
      return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : null;
    } catch (e) {
      return null;
    }
  };

  const candidates = [
    () => canvas?.darknessLevel,
    () => canvas?.environment?.darknessLevel,
    () => canvas?.scene?.environment?.darknessLevel,
    () => canvas?.scene?.environment?.darkness,
    () => canvas?.scene?.darkness
  ];

  for (const getter of candidates) {
    const darkness = readNumber(getter);
    if (darkness !== null) return darkness;
  }

  return 0;
}

function _toneApplyToRootVars(root = document.getElementById("ginzzzu-portrait-layer")) {
  if (!root) return;
  const enabled = game.settings.get(MODULE_ID, "portraitToneEnabled");
  const previousState = toneStateByRoot.get(root);

  if (!enabled) {
    if (previousState?.enabled === false) return;
    root.style.removeProperty("--tone-brightness");
    root.style.removeProperty("--tone-contrast");
    root.style.removeProperty("--tone-saturate");
    root.style.removeProperty("--tone-hue");
    root.style.removeProperty("--tone-blue-pre-hue");
    root.style.removeProperty("--tone-blue-tint");
    root.style.removeProperty("--tone-blue-post-hue");
    root.style.removeProperty("--tone-filter-transition");
    delete root.dataset.toneNeutral;
    toneStateByRoot.set(root, { enabled: false, neutral: true, signature: "disabled" });
    return;
  }

  const strength = Math.max(0, Math.min(1, Number(game.settings.get(MODULE_ID, "portraitToneStrength")) || 0));
  const d = _toneGetDarknessLevel();
  const { brightness, contrast, saturate, hueDeg, bluePreHueDeg, blueTint, bluePostHueDeg, skipFilterTransition } = _toneCompute(d, strength);
  const wasNeutral = previousState?.neutral ?? (root.dataset.toneNeutral === "true");
  const isNeutral = skipFilterTransition;
  const skipThisTransition = wasNeutral || isNeutral;
  const filterTransition = skipThisTransition ? "0ms linear" : `${_ANIM.moveMs}ms ${_ANIM.easing}`;
  const signature = [
    brightness,
    contrast,
    saturate,
    hueDeg,
    bluePreHueDeg,
    blueTint,
    bluePostHueDeg,
    filterTransition,
    isNeutral
  ].join("|");

  // PF2e may trigger lightingRefresh repeatedly while a token moves. Avoid
  // invalidating portrait styles when the effective scene tone is unchanged.
  if (previousState?.enabled === true && previousState.signature === signature) return;

  root.style.setProperty("--tone-brightness", String(brightness));
  root.style.setProperty("--tone-contrast",   String(contrast));
  root.style.setProperty("--tone-saturate",   String(saturate));
  root.style.setProperty("--tone-hue",        `${hueDeg}deg`);
  root.style.setProperty("--tone-blue-pre-hue", `${bluePreHueDeg}deg`);
  root.style.setProperty("--tone-blue-tint",  String(blueTint));
  root.style.setProperty("--tone-blue-post-hue", `${bluePostHueDeg}deg`);
  root.style.setProperty("--tone-filter-transition", filterTransition);
  root.dataset.toneNeutral = isNeutral ? "true" : "false";
  toneStateByRoot.set(root, { enabled: true, neutral: isNeutral, signature });
}

let toneRefreshFrame = null;

function _scheduleToneRefresh() {
  const root = document.getElementById("ginzzzu-portrait-layer");
  if (!root?.querySelector(".ginzzzu-portrait-wrapper")) return;
  if (toneRefreshFrame !== null) return;
  toneRefreshFrame = requestAnimationFrame(() => {
    toneRefreshFrame = null;
    _toneApplyToRootVars();
  });
}

  // ---- Геометрия «рамки» портретов и анимации ----
const FRAME = {
  heightVh: 80,     // фикс. высота рамки
  widthVw: 50,      // желаемая ширина рамки
  minWidthPx: 160,
  maxWidthPx: 520,
  targetBand: 0.98, // используем 98% ширины экрана (чтоб максимум места)
  gapBase: 24,

  bottomPx: 4,      // ← отступ от нижней кромки ЭКРАНА (сделай 0–8px)
  sidePadPx: 8      // ← небольшой боковой запас, чтобы точно не «липло» к краю
};


  const ANIM = {
    get fadeMs() {
      return game.settings.get(MODULE_ID, "portraitFadeMs");
    },
    get moveMs() {
      return game.settings.get(MODULE_ID, "portraitMoveMs");
    },
    get easing() {
      return game.settings.get(MODULE_ID, "portraitEasing");
    }
  };

  // Wrap ANIM getters so they respect reduced motion
  const _ANIM = {
    get fadeMs() { return ANIM.fadeMs; },
    get moveMs() { return ANIM.moveMs; },
    get easing()  { return ANIM.easing ?? "ease"; }
  };

  const isGM = () => !!game.user?.isGM;
  let _blurRemovalTimeout = null;

  function isPortraitUiHidden(root = document.getElementById("ginzzzu-portrait-layer")) {
    return !!root?.classList?.contains("ginzzzu-portrait-ui-hidden");
  }

  function clearPortraitBlur(root = document.getElementById("ginzzzu-portrait-layer")) {
    if (!root) return;

    if (_blurRemovalTimeout !== null) {
      clearTimeout(_blurRemovalTimeout);
      _blurRemovalTimeout = null;
    }

    root.classList.remove("ginzzzu-portrait-blur-active", "ginzzzu-portrait-focus-blur-active");
    root.style.removeProperty("--ginzzzu-blur-strength-value");
    root.style.removeProperty("--ginzzzu-blur-speed-value");
  }

  function setPortraitUiHidden(root, hidden) {
    if (!root) return;

    root.classList.toggle("ginzzzu-portrait-ui-hidden", !!hidden);

    if (hidden) {
      root.querySelectorAll("#ginzzzu-portrait-names .ginzzzu-portrait-name.visible").forEach((badge) => {
        badge.classList.remove("visible");
      });
      clearPortraitBlur(root);
      return;
    }

    if (getActivePortraits().length > 0) {
      _applyPortraitFocus();
    }
  }

  // Simple image loader with timeout. Resolves with a decoded off-DOM image.
  function _loadDecodedImageElement(src, timeoutMs = 60000, { useCors = true } = {}) {
    return new Promise((resolve, reject) => {
      if (!src) return reject(new Error("No src"));
      const img = new Image();
      let timer = null;
      let done = false;
      let decoding = false;
      const onDone = (err, value = img) => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        img.onload = img.onerror = null;
        if (err) reject(err); else resolve(value);
      };
      img.onload = () => {
        // Cached images can signal readiness via both complete and load before
        // decode resolves. Share that work instead of decoding twice.
        if (done || decoding) return;
        decoding = true;
        if (typeof img.decode === "function") {
          img.decode().catch(() => {}).then(() => onDone(null, img));
        } else {
          onDone(null, img);
        }
      };
      img.onerror = (e) => onDone(new Error("Image load error"));
      // try set crossOrigin to allow CORS'd images where possible
      if (useCors) { try { img.crossOrigin = "anonymous"; } catch {} }
      try { img.decoding = "async"; } catch {}
      try { img.loading = "eager"; } catch {}
      timer = setTimeout(() => onDone(new Error("Image preload timeout")), timeoutMs);
      img.src = src;
      if (img.complete) {
        Promise.resolve().then(() => {
          if (done) return;
          if (img.naturalWidth || img.naturalHeight) img.onload?.();
          else onDone(new Error("Image load error"));
        });
      }
    });
  }

  function _loadPortraitImageElement(src, timeoutMs = 60000) {
    return _loadDecodedImageElement(src, timeoutMs, { useCors: true })
      .catch(() => _loadDecodedImageElement(src, timeoutMs, { useCors: false }));
  }

  function _preloadImage(src, timeoutMs = 60000) {
    return _loadPortraitImageElement(src, timeoutMs).then(() => src);
  }

  function _copyPortraitImageState(sourceImg, targetImg, nextSrc) {
    targetImg.className = sourceImg.className || "ginzzzu-portrait";
    targetImg.alt = sourceImg.alt || "Portrait";
    targetImg.draggable = false;
    try { targetImg.decoding = "async"; } catch {}
    try { targetImg.style.cssText = sourceImg.style.cssText || ""; } catch {}
    for (const [key, value] of Object.entries(sourceImg.dataset || {})) {
      targetImg.dataset[key] = value;
    }
    targetImg.dataset.src = nextSrc;
  }

  function nextAnimationFrame() {
    return new Promise(resolve => requestAnimationFrame(resolve));
  }

  function runWhenBrowserIdle(callback, timeout = 600) {
    if (typeof globalThis.requestIdleCallback === "function") {
      globalThis.requestIdleCallback(callback, { timeout });
    } else {
      setTimeout(callback, 0);
    }
  }

  function scheduleAfterAnimationSettles(durationMs, callback, settleMs = 180) {
    const delay = Math.max(0, Number(durationMs) || 0) + Math.max(0, Number(settleMs) || 0);
    setTimeout(() => runWhenBrowserIdle(callback), delay);
  }

  const PORTRAIT_BREATHING_ANIMATION_KEY = "__ginzzzuPortraitBreathingAnimation";
  const PORTRAIT_BREATHING_DELAY_SPREAD_MS = 2400;
  let portraitAnimationActivityFrame = null;

  function isTextEntryElement(element) {
    if (!(element instanceof Element)) return false;
    return element.matches(
      "input:not([type='button']):not([type='checkbox']):not([type='radio']):not([type='range']), textarea, [contenteditable]:not([contenteditable='false']), .ProseMirror"
    );
  }

  function syncPortraitAnimationActivity() {
    portraitAnimationActivityFrame = null;
    const suspended = isTextEntryElement(document.activeElement);
    document.body?.classList.toggle("ginzzzu-text-entry-active", suspended);

    const root = document.getElementById("ginzzzu-portrait-layer");
    if (!root) return;

    for (const wrapper of root.querySelectorAll(".ginzzzu-portrait-wrapper")) {
      const animation = wrapper[PORTRAIT_BREATHING_ANIMATION_KEY];
      if (!animation) continue;
      try {
        if (suspended && animation.playState === "running") animation.pause();
        else if (!suspended && animation.playState === "paused") {
          animation.play();
          alignPortraitBreathing(animation, animation.effect.getTiming().duration);
        }
      } catch (e) {}
    }
  }

  function schedulePortraitAnimationActivitySync() {
    if (portraitAnimationActivityFrame !== null) return;
    portraitAnimationActivityFrame = requestAnimationFrame(syncPortraitAnimationActivity);
  }

  function registerPortraitAnimationActivityHandlers() {
    document.addEventListener("focusin", schedulePortraitAnimationActivitySync, { passive: true });
    document.addEventListener("focusout", schedulePortraitAnimationActivitySync, { passive: true });
    syncPortraitAnimationActivity();
  }

  function clampNumber(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.max(min, Math.min(max, number));
  }

  function snapToDevicePixel(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return 0;
    const dpr = clampNumber(globalThis.devicePixelRatio, 0.25, 8, 1);
    return Math.round(number * dpr) / dpr;
  }

  function getPortraitBreathingSettings() {
    const read = (key, fallback) => {
      try {
        return game.settings.get(MODULE_ID, key);
      } catch (e) {
        return fallback;
      }
    };

    const enabled = !!read("portraitBreathingEnabled", true);
    const strength = clampNumber(read("portraitBreathingStrength", 0.5), 0, 1, 0.5);
    return {
      enabled: enabled && strength > 0,
      strength,
      durationMs: clampNumber(read("portraitBreathingDurationMs", 4200), 1800, 9000, 4200),
      delaySpreadMs: PORTRAIT_BREATHING_DELAY_SPREAD_MS
    };
  }

  function getPortraitBreathingMultiplier(actorId) {
    if (!actorId) return 1;
    try {
      const actor = game.actors?.get(actorId);
      const raw = actor ? foundry.utils.getProperty(actor, FLAG_PORTRAIT_BREATHING_MULTIPLIER) : null;
      return clampNumber(raw ?? 1, 0, 3, 1);
    } catch (e) {
      return 1;
    }
  }

  function stopPortraitBreathing(wrapper) {
    const animation = wrapper?.[PORTRAIT_BREATHING_ANIMATION_KEY];
    if (animation) {
      try { animation.cancel(); } catch (e) {}
      delete wrapper[PORTRAIT_BREATHING_ANIMATION_KEY];
    }

    if (!wrapper) return;
    delete wrapper.dataset.breathSignature;
    wrapper.style.removeProperty("translate");
    wrapper.style.removeProperty("scale");
    // Clean up values left by versions that animated the combined transform.
    wrapper.style.removeProperty("--ginzzzu-breathe-y");
    wrapper.style.removeProperty("--ginzzzu-breathe-scale");
  }

  function alignPortraitBreathing(animation, duration) {
    // Foundry already synchronizes its clock. No per-frame network traffic.
    const now = game.time?.serverTime ?? Date.now();
    animation.currentTime = now % duration;
  }

  function applyPortraitBreathingToWrapper(wrapper, settings, total) {
    if (!wrapper) return;
    const speedMultiplier = getPortraitBreathingMultiplier(wrapper.dataset.actorId);
    if (!settings?.enabled || speedMultiplier <= 0) {
      stopPortraitBreathing(wrapper);
      return;
    }

    if (!wrapper.dataset.breathSeed) {
      let hash = 0;
      for (const char of wrapper.dataset.actorId) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
      wrapper.dataset.breathSeed = String((hash >>> 0) / 4294967296);
    }

    const seed = clampNumber(wrapper.dataset.breathSeed, 0, 1, 0);
    const spread = total > 1 ? settings.delaySpreadMs : 0;
    const delayMs = spread > 0 ? -Math.round(seed * spread) : 0;
    const durationMs = Math.max(600, Math.round(settings.durationMs / speedMultiplier));
    const scale = 1 + (settings.strength * 0.036);
    const signature = [
      settings.strength.toFixed(3),
      durationMs,
      Math.round(delayMs),
      speedMultiplier.toFixed(3),
      scale.toFixed(5)
    ].join("|");

    if (wrapper.dataset.breathSignature === signature && wrapper[PORTRAIT_BREATHING_ANIMATION_KEY]) {
      return;
    }

    stopPortraitBreathing(wrapper);
    wrapper.dataset.breathSignature = signature;
    wrapper.style.setProperty("translate", "0 0");
    wrapper.style.setProperty("scale", "1");

    try {
      wrapper[PORTRAIT_BREATHING_ANIMATION_KEY] = wrapper.animate(
        [
          { scale: "1" },
          { scale: scale.toFixed(5) },
          { scale: "1" }
        ],
        {
          duration: durationMs,
          delay: delayMs,
          iterations: Infinity,
          easing: "ease-in-out"
        }
      );
      alignPortraitBreathing(wrapper[PORTRAIT_BREATHING_ANIMATION_KEY], durationMs);
      if (isTextEntryElement(document.activeElement)) {
        wrapper[PORTRAIT_BREATHING_ANIMATION_KEY].pause();
      }
    } catch (e) {
      wrapper.style.removeProperty("translate");
      wrapper.style.removeProperty("scale");
    }
  }

  function applyPortraitBreathing(options = {}) {
    const root = options.root || getDomHud();
    if (!root) return;

    const wrappers = Array.from(root.querySelectorAll(".ginzzzu-portrait-wrapper"));
    const settings = getPortraitBreathingSettings();
    wrappers.forEach(wrapper => {
      applyPortraitBreathingToWrapper(wrapper, settings, wrappers.length);
    });
  }

  // ---- DOM HUD внутри #interface ----
  function getDomHud() {
    // Check if portraits are disabled for this client
    if (portraitsHidden ?? portraitsHiddenForCurrentUser()) {
      return null;
    }

    let root = document.getElementById("ginzzzu-portrait-layer");
    if (root) {
      return root;
    }

    const iface = document.getElementById("interface");
    if (!iface) {
      console.warn("[threeO-portraits] #interface not found; abort DOM HUD");
      return null;
    }

    root = document.createElement("div");
    root.id = "ginzzzu-portrait-layer";
    root.classList.toggle("ginzzzu-portrait-novel-mode", !!game.settings.get(MODULE_ID, "visualNovelMode"));

    const nameMode = game.settings.get(MODULE_ID, "portraitNamesAlwaysVisible") || "hover";

    // Класс для режима "всегда показывать имена"
    if (nameMode === "always") {
      root.classList.add("ginzzzu-show-names-always");
    }

    // слой на весь интерфейс; flex-ряд у низа по центру
    Object.assign(root.style, {
      position: "absolute",
      inset: "0",
      zIndex: "1",
      pointerEvents: "none",
      display: "flex",
      flexDirection: "row",
      alignItems: "flex-end",
      justifyContent: "center",
      overflow: "hidden",
      gap: "24px",
      paddingBottom: `${getLegacyBottomOffsetPx()}px`,
      // paddingLeft/Right будут синхронизироваться ниже с учётом #sidebar
    });

    const rail = document.createElement("div");
    rail.id = "ginzzzu-portrait-rail";
    if (game.settings.get(MODULE_ID, "visualNovelMode")) {
      Object.assign(rail.style, {
        position: "absolute",
        left: "0",
        right: "0",
        top: "0",
        bottom: `${getBottomOffsetPx()}px`,
        display: "flex",
        flexDirection: "row",
        alignItems: "flex-end",
        justifyContent: "center",        // центрируем ряд; отступы делаем через margin
        gap: "inherit",
        pointerEvents: "none",
        overflowX: "visible",             // only the full-screen root clips portraits
        overflowY: "visible",
        WebkitOverflowScrolling: "auto",
        // paddingLeft/Right будут синхронизироваться ниже с учётом #sidebar
      });
    } else {
      Object.assign(rail.style, {
        position: "absolute",
        left: "0",
        right: "0",
        top: "0",
        bottom: `${getBottomOffsetPx()}px`,
        display: "flex",
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",        // центрируем ряд; отступы делаем через margin
        gap: "inherit",
        pointerEvents: "none",
        overflowX: "visible",
        overflowY: "visible",
        WebkitOverflowScrolling: "auto",
        // paddingLeft/Right будут синхронизироваться ниже с учётом #sidebar
      });
    }
    root.appendChild(rail);

    // Names container: badges live here so they can float above portrait wrappers
    let namesContainer = document.getElementById("ginzzzu-portrait-names");
    if (!namesContainer) {
      namesContainer = document.createElement("div");
      namesContainer.id = "ginzzzu-portrait-names";
      Object.assign(namesContainer.style, {
        position: "absolute",
        inset: "0",
        pointerEvents: "none",
        zIndex: "100000"
      });
      root.appendChild(namesContainer);
    }

    // Установить paddingLeft/paddingRight с учётом ширины #sidebar
    syncSidePadding(root, rail);

    // === Toggle button: allow players & GM to hide portrait UI (make semi-transparent + disable clicks) ===
    try {
      // Check visibility setting: all, players, gm, or none
      const visibility = game.settings.get(MODULE_ID, 'portraitUIToggleVisibility') || 'all';
      const isGMUser = !!game.user?.isGM;
      let shouldShow = false;

      if (visibility === 'all') {
        shouldShow = true;
      } else if (visibility === 'players') {
        shouldShow = !isGMUser;
      } else if (visibility === 'gm') {
        shouldShow = isGMUser;
      }
      // 'none' means shouldShow stays false

      // if (!shouldShow) {
      //   return; // Don't create button if user shouldn't see it
      // }

      const toggleId = 'ginzzzuPortraitsUiHidden';
      const btn = document.createElement('button');
      btn.id = 'ginzzzu-portrait-ui-toggle-btn';
      if (!shouldShow) {
        btn.className = 'hidden';
      }
      btn.setAttribute('aria-pressed', 'false');
      const toggleLabel = game.i18n?.localize('GINZZZUPORTRAITS.PortraitUIToggle.togglePortraitUI') || 'Toggle portrait UI';
      btn.title = toggleLabel;
      btn.innerHTML = '<i class="fas fa-eye-slash" aria-hidden="true"></i>';
      // ensure it's clickable even when root has pointer-events none
      btn.style.pointerEvents = 'auto';

      function updateToggleButtonIcon(el, hidden) {
        try {
          el.setAttribute('aria-pressed', hidden ? 'true' : 'false');
          const hideLabel = game.i18n?.localize('GINZZZUPORTRAITS.PortraitUIToggle.hideUI') || 'Hide portrait UI';
          const showLabel = game.i18n?.localize('GINZZZUPORTRAITS.PortraitUIToggle.showUI') || 'Show portrait UI';
          el.title = hidden ? showLabel : hideLabel;
          el.innerHTML = hidden ? '<i class="fas fa-eye" aria-hidden="true"></i>' : '<i class="fas fa-eye-slash" aria-hidden="true"></i>';
        } catch (e) {}
      }

      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        try {
          const isHidden = !isPortraitUiHidden(root);
          setPortraitUiHidden(root, isHidden);
          updateToggleButtonIcon(btn, isHidden);
        } catch (e) { console.error('[ginzzzu-portraits] toggle button error:', e); }
      }, { passive: true });

      try { localStorage.removeItem(toggleId); } catch (e) {}
      setPortraitUiHidden(root, false);
      updateToggleButtonIcon(btn, false);

      // Add button to root so it's positioned relative to portrait layer
      root.appendChild(btn);
    } catch (e) {
      console.warn('[ginzzzu-portraits] failed to create UI toggle button:', e);
    }

    _toneApplyToRootVars(root);
    document.getElementById("interface").appendChild(root);
    Hooks.callAll("ginzzzuPortraitHudCreated", root);
    return root;
  }

    // Position all name badges to match their wrappers; called after layout changes
    function updateNamePositions(options) {
      layoutPortraitNames(getDomHud(), options);
    }

  // Получить ширину правой панели (если есть)
  function getSidebarWidth() {
    if (!game.settings.get(MODULE_ID, "adjustForSidebar"))
      return 0;
    try {
      const sb = document.getElementById("sidebar");
      if (!sb) return 0;
      const r = sb.getBoundingClientRect();
      return Math.max(0, Math.round(r.width || 0));
    } catch (e) { return 0; }
  }

  // Синхронизировать правый отступ root/rail с текущей шириной sideBar
  function syncSidePadding(root, rail, offsets = getPortraitOffsets()) {
    const leftPad = offsets.leftPadding;
    const rightPad = offsets.rightPadding;
    if (root) {
      root.style.paddingLeft = `${leftPad}px`;
      root.style.paddingRight = `${rightPad}px`;
    }
    if (rail) {
      rail.style.paddingLeft = `${leftPad}px`;
      rail.style.paddingRight = `${rightPad}px`;
      // Signed insets allow outward movement; CSS padding cannot be negative.
      rail.style.left = `${offsets.left}px`;
      rail.style.right = "auto";
      rail.style.boxSizing = "border-box";
      rail.style.width = `${offsets.railWidth}px`;
      rail.style.top = `${offsets.top}px`;
      rail.style.bottom = `${offsets.bottom}px`;
    }
  }

  function getLegacyBottomOffsetPx() {
    try {
      let v = Number(game.settings.get(MODULE_ID, "portraitBottomOffset") ?? 0);
      if (!Number.isFinite(v)) v = 0;
      return Math.max(0, v);
    } catch (e) {
      // fallback на значение из FRAME, если что-то пошло не так
      return FRAME.bottomPx ?? 0;
    }
  }

  function getPortraitOffsets(width = window.innerWidth, height = window.innerHeight, sidebarWidth = getSidebarWidth()) {
    const read = key => {
      try { return game.settings.get(MODULE_ID, key); }
      catch (_) { return 0; }
    };
    return resolvePortraitOffsets({
      width,
      height,
      leftPercent: read("portraitLeftOffsetPercent"),
      rightPercent: read("portraitRightOffsetPercent"),
      bottomPercent: read("portraitBottomOffsetPercent"),
      legacyBottomPx: getLegacyBottomOffsetPx(),
      sidebarWidth,
      sidePaddingPx: FRAME.sidePadPx,
      targetBand: FRAME.targetBand
    });
  }

  function getBottomOffsetPx() {
    return getPortraitOffsets().bottom;
  }

  // Кэш DOM-элементов: actorId -> <img>
  function domStore() {
    if (!globalThis.__ginzzzuDomPortraits) globalThis.__ginzzzuDomPortraits = new Map();
    return globalThis.__ginzzzuDomPortraits;
  }

  const PORTRAIT_DRAG = {
    startThresholdPx: 6,
    detachRatio: 0.22,
    minDetachPx: 44,
    maxTiltDeg: 9,
    targetBufferRatio: 0.08,
    defaultMinScale: 0.55,
    defaultMaxScale: 1.85,
    defaultMinTiltDeg: -45,
    defaultMaxTiltDeg: 45,
    wheelScaleSpeed: 0.00075,
    pointerScaleSpeed: 0.004,
    pointerRotateSpeedDeg: 0.18
  };

  let activePortraitDrag = null;
  let pendingSharedPortraitSequence = null;
  let namePositionFrame = null;
  let namePositionsFullUpdateRequested = false;
  let nameFollowUntil = 0;
  let gmPortraitViewport = null;
  let portraitSceneId;
  const remotePortraitDrags = new Map();
  const pendingRemoteSwapDrags = new Map();
  const scenePoses = new Map();
  let portraitManualTransforms = new Map();
  const portraitManualZIndexes = new Map();
  let portraitLayerOrder = [];

  function localViewport() {
    return { width: Math.max(1, window.innerWidth), height: Math.max(1, window.innerHeight) };
  }

  function layoutViewport() {
    return {
      ...localViewport(), dpr: globalThis.devicePixelRatio || 1,
      sidebarWidth: Math.min(window.innerWidth, getSidebarWidth()),
      portraitHeight: game.settings.get(MODULE_ID,
        game.settings.get(MODULE_ID, "gmForcePortraitHeight") ? "gmPortraitHeight" : "portraitHeight")
    };
  }

  function isLayoutGM() {
    return game.user?.isGM && (!game.users?.activeGM || game.users.activeGM.id === game.user.id);
  }

  // Exchange layout metrics on scene/viewport changes only. Pointer packets
  // contain just the dragged actor's pose and never trigger a row layout.
  function sendPortraitLayout({ recipient, snapshot = false } = {}) {
    if (!isLayoutGM() || !game.socket) return;
    game.socket.emit(`module.${MODULE_ID}`, {
      type: "portraitLayout", userId: game.user.id, sceneId: canvas?.scene?.id,
      recipient, viewport: layoutViewport(),
      poses: snapshot ? Array.from(portraitManualTransforms) : undefined,
      layers: snapshot ? portraitLayerOrder.slice() : undefined
    });
  }

  function syncPortraitScene() {
    const sceneId = canvas?.scene?.id;
    if (portraitSceneId !== sceneId || !scenePoses.has(sceneId)) {
      if (activePortraitDrag) finishPortraitDrag(null, { cancelled: true });
      for (const state of remotePortraitDrags.values()) clearPortraitDragVisual(state);
      remotePortraitDrags.clear();
      for (const id of pendingRemoteSwapDrags.keys()) clearPendingRemoteSwapDrag(id);
      pendingSharedPortraitSequence = null;
      portraitSceneId = sceneId;
      portraitManualTransforms = scenePoses.get(sceneId) ?? new Map();
      scenePoses.set(sceneId, portraitManualTransforms);
    }
    gmPortraitViewport = null;
    if (isLayoutGM()) sendPortraitLayout({ snapshot: true });
    else game.socket?.emit?.(`module.${MODULE_ID}`, {
      type: "requestPortraitLayout", userId: game.user.id, sceneId
    });
  }

  function receivePortraitLayout(data) {
    if (data.sceneId !== canvas?.scene?.id || data.userId === game.user.id) return;
    if (data.type === "requestPortraitLayout") {
      if (isLayoutGM() && game.users.get(data.userId)) {
        sendPortraitLayout({ recipient: data.userId, snapshot: true });
      }
      return;
    }
    if (data.recipient && data.recipient !== game.user.id) return;
    if (!data.userId || data.userId !== game.users?.activeGM?.id || !validPortraitViewport(data.viewport)) return;
    gmPortraitViewport = data.viewport;
    if (Array.isArray(data.layers)) {
      portraitLayerOrder = normalizePortraitSequence(data.layers).filter(id => game.actors.get(id));
    }
    if (Array.isArray(data.poses)) {
      const local = localViewport();
      portraitManualTransforms.clear();
      for (const entry of data.poses) {
        if (!Array.isArray(entry)) continue;
        const [id, pose] = entry;
        if (game.actors.get(id) && decodePortraitPose(pose, local)) portraitManualTransforms.set(id, pose);
      }
    }
    relayoutDomHud();
  }

  function scheduleNamePositionsUpdate(movingOnly = false) {
    if (movingOnly !== true) namePositionsFullUpdateRequested = true;
    if (namePositionFrame !== null) return;
    namePositionFrame = requestAnimationFrame(() => {
      namePositionFrame = null;
      const movingOnly = !namePositionsFullUpdateRequested;
      namePositionsFullUpdateRequested = false;
      try { updateNamePositions({ movingOnly }); } catch (e) {}
      const root = getDomHud();
      const now = performance?.now?.() ?? Date.now();
      const followAll = now < nameFollowUntil;
      if (
        followAll ||
        root?.querySelector?.(".ginzzzu-portrait-name-dragging, .ginzzzu-portrait-name-returning")
      ) {
        scheduleNamePositionsUpdate(!followAll);
      }
    });
  }

  function followNamePositionsFor(durationMs = 0) {
    const now = performance?.now?.() ?? Date.now();
    nameFollowUntil = Math.max(nameFollowUntil, now + Math.max(0, Number(durationMs) || 0));
    scheduleNamePositionsUpdate();
  }

  function clampNumber(value, min, max) {
    const number = Number(value);
    if (!Number.isFinite(number)) return min;
    return Math.max(min, Math.min(max, number));
  }

  function getNumericSetting(key, fallback) {
    try {
      const value = Number(game.settings.get(MODULE_ID, key));
      return Number.isFinite(value) ? value : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function normalizeRange(min, max, fallbackMin, fallbackMax, hardMin, hardMax) {
    let normalizedMin = clampNumber(min, hardMin, hardMax);
    let normalizedMax = clampNumber(max, hardMin, hardMax);

    if (!Number.isFinite(normalizedMin)) normalizedMin = fallbackMin;
    if (!Number.isFinite(normalizedMax)) normalizedMax = fallbackMax;
    if (normalizedMin > normalizedMax) [normalizedMin, normalizedMax] = [normalizedMax, normalizedMin];

    return { min: normalizedMin, max: normalizedMax };
  }

  function getPortraitDragScaleRange() {
    return normalizeRange(
      getNumericSetting("portraitDragMinScale", PORTRAIT_DRAG.defaultMinScale),
      getNumericSetting("portraitDragMaxScale", PORTRAIT_DRAG.defaultMaxScale),
      PORTRAIT_DRAG.defaultMinScale,
      PORTRAIT_DRAG.defaultMaxScale,
      0.1,
      4
    );
  }

  function getPortraitDragTiltRange() {
    return normalizeRange(
      getNumericSetting("portraitDragMinTiltDeg", PORTRAIT_DRAG.defaultMinTiltDeg),
      getNumericSetting("portraitDragMaxTiltDeg", PORTRAIT_DRAG.defaultMaxTiltDeg),
      PORTRAIT_DRAG.defaultMinTiltDeg,
      PORTRAIT_DRAG.defaultMaxTiltDeg,
      -180,
      180
    );
  }

  function clampPortraitScale(value) {
    const { min, max } = getPortraitDragScaleRange();
    return clampNumber(value, min, max);
  }

  function clampPortraitTilt(value) {
    const { min, max } = getPortraitDragTiltRange();
    const tilt = Number(value);
    return clampNumber(Number.isFinite(tilt) ? tilt : 0, min, max);
  }

  function getPortraitRail(root = getDomHud()) {
    if (!root) return null;
    return root.querySelector("#ginzzzu-portrait-rail") || root;
  }

  function shouldIgnorePortraitDragTarget(target) {
    if (!target?.closest) return false;
    return !!target.closest(".threeo-emo-toolbar, button, input, select, textarea, a, [data-no-portrait-drag]");
  }

  function updatePortraitReorderCursor(wrapper, actorId = wrapper?.dataset?.actorId) {
    if (!wrapper) return;
    wrapper.classList.toggle("ginzzzu-portrait-reorderable", canUserReorderPortrait(actorId, game.user));
  }

  function getPortraitNameBadge(actorId, root = getDomHud()) {
    if (!actorId || !root) return null;
    const namesContainer = root.querySelector("#ginzzzu-portrait-names");
    return namesContainer?.querySelector?.(`.ginzzzu-portrait-name[data-actor-id="${actorId}"]`) || null;
  }

  function getPortraitDragActor(actorId) {
    if (!actorId) return null;
    try { return game.actors?.get(actorId) || null; } catch (e) { return null; }
  }

  function getUserById(userOrId = game.user) {
    if (!userOrId) return null;
    if (typeof userOrId !== "string") return userOrId;
    try { return game.users?.get(userOrId) || null; } catch (e) { return null; }
  }

  function getPortraitDragAccessMode() {
    try {
      return game.settings.get(MODULE_ID, "portraitDragAccess") || "all";
    } catch (e) {
      return "all";
    }
  }

  function isPortraitDragSyncEnabled() {
    try {
      return game.settings.get(MODULE_ID, "portraitDragAnimate") !== false;
    } catch (e) {
      return true;
    }
  }

  function shouldResetPortraitDragPositionOnRelease() {
    try {
      return game.settings.get(MODULE_ID, "portraitDragResetOnRelease") !== false;
    } catch (e) {
      return true;
    }
  }

  function normalizePortraitManualTransform(transform) {
    const hasTilt = transform && Object.prototype.hasOwnProperty.call(transform, "tilt");
    const hasScale = transform && Object.prototype.hasOwnProperty.call(transform, "scale");
    const x = Number(transform?.x ?? 0);
    const y = Number(transform?.y ?? 0);
    const tilt = Number(transform?.tilt);
    const scale = Number(transform?.scale);
    return {
      x: Number.isFinite(x) ? Math.round(x * 100) / 100 : 0,
      y: Number.isFinite(y) ? Math.round(y * 100) / 100 : 0,
      tilt: hasTilt && Number.isFinite(tilt) ? Math.round(clampPortraitTilt(tilt) * 100) / 100 : 0,
      scale: hasScale && Number.isFinite(scale)
        ? Math.round(clampPortraitScale(scale) * 1e6) / 1e6
        : 1
    };
  }

  function isZeroPortraitManualTransform(transform) {
    const normalized = normalizePortraitManualTransform(transform);
    return normalized.x === 0 && normalized.y === 0 && normalized.tilt === 0 && normalized.scale === 1;
  }

  function getPortraitManualTransform(actorId) {
    return normalizePortraitManualTransform(decodePortraitPose(portraitManualTransforms.get(actorId), localViewport()));
  }

  function getAppliedPortraitManualTransform(wrapper, actorId = wrapper?.dataset?.actorId) {
    const x = Number(wrapper?.dataset?.manualTransformX);
    const y = Number(wrapper?.dataset?.manualTransformY);
    const tilt = Number(wrapper?.dataset?.manualTransformTilt);
    const scale = Number(wrapper?.dataset?.manualTransformScale);
    if (Number.isFinite(x) || Number.isFinite(y) || Number.isFinite(tilt) || Number.isFinite(scale)) {
      return {
        x: Number.isFinite(x) ? x : 0,
        y: Number.isFinite(y) ? y : 0,
        tilt: Number.isFinite(tilt) ? tilt : 0,
        scale: Number.isFinite(scale) ? scale : 1
      };
    }
    return getPortraitManualTransform(actorId);
  }

  function getPortraitLayerZIndex(actorId, fallback = "") {
    const zIndex = portraitManualZIndexes.get(actorId);
    return Number.isFinite(zIndex) ? String(zIndex) : fallback;
  }

  function getPortraitLayerWrappers(root = getDomHud()) {
    if (!root) return [];
    const rail = getPortraitRail(root);
    const scope = rail || root;
    return Array.from(scope.querySelectorAll(".ginzzzu-portrait-wrapper"))
      .filter(wrapper => String(wrapper?.dataset?.actorId || "").trim());
  }

  function applyPortraitLayerOrder({
    root = getDomHud(),
    promoteActorId = null
  } = {}) {
    const wrappers = getPortraitLayerWrappers(root);
    if (!wrappers.length) {
      portraitLayerOrder = [];
      portraitManualZIndexes.clear();
      return null;
    }

    const currentIds = wrappers
      .map(wrapper => String(wrapper.dataset.actorId || "").trim())
      .filter(Boolean);
    const currentSet = new Set(currentIds);

    // A joining client may receive the GM's stack before all images decode.
    portraitLayerOrder = normalizePortraitSequence(portraitLayerOrder)
      .filter(actorId => currentSet.has(actorId) || pendingPortraitOpens.has(actorId));

    for (const actorId of currentIds) {
      if (!portraitLayerOrder.includes(actorId)) portraitLayerOrder.push(actorId);
    }

    const promotedId = String(promoteActorId || "").trim();
    if (promotedId && currentSet.has(promotedId)) {
      portraitLayerOrder = portraitLayerOrder.filter(actorId => actorId !== promotedId);
      portraitLayerOrder.push(promotedId);
    }

    const zByActorId = new Map();
    portraitLayerOrder.forEach((actorId, index) => zByActorId.set(actorId, index + 1));

    for (const actorId of Array.from(portraitManualZIndexes.keys())) {
      if (!currentSet.has(actorId)) portraitManualZIndexes.delete(actorId);
    }

    for (const wrapper of wrappers) {
      const actorId = String(wrapper.dataset.actorId || "").trim();
      if (!actorId) continue;
      const zIndex = zByActorId.get(actorId) || 1;
      portraitManualZIndexes.set(actorId, zIndex);
      wrapper.dataset.baseZ = String(zIndex);
      if (!wrapper.classList.contains("ginzzzu-portrait-focused")) {
        wrapper.style.zIndex = String(zIndex);
      }
    }

    return promotedId ? (zByActorId.get(promotedId) ?? null) : null;
  }

  function removePortraitLayer(actorId) {
    const id = String(actorId || "").trim();
    if (!id) return;
    portraitLayerOrder = portraitLayerOrder.filter(existingId => existingId !== id);
    portraitManualZIndexes.delete(id);
    applyPortraitLayerOrder();
  }

  function setPortraitManualZIndex(actorId, zIndex = null, { root = getDomHud() } = {}) {
    const id = String(actorId || "").trim();
    if (!id) return null;

    const promotedZ = applyPortraitLayerOrder({ root, promoteActorId: id });
    if (Number.isFinite(promotedZ)) return promotedZ;

    const z = Number(zIndex);
    if (Number.isFinite(z)) portraitManualZIndexes.set(id, z);
    return Number.isFinite(z) ? z : null;
  }

  function applyPortraitManualTransform(actorId, transform, {
    root = getDomHud(),
    scheduleNames = true,
    animate = false,
    pose = null
  } = {}) {
    const id = String(actorId || "").trim();
    if (!id) return;

    const viewport = localViewport();
    const normalized = normalizePortraitManualTransform(pose ? decodePortraitPose(pose, viewport) : transform);
    if (isZeroPortraitManualTransform(normalized)) portraitManualTransforms.delete(id);
    else portraitManualTransforms.set(id, pose ?? encodePortraitPose(normalized, viewport));

    const wrapper = getWrapperByActorId(id, root);
    if (!wrapper) return;

    writePortraitManualTransform(wrapper, normalized, animate);
    if (scheduleNames) {
      if (animate) {
        const delay = Math.max(0, Number(_ANIM.moveMs) || 0) + 80;
        followNamePositionsFor(delay);
        setTimeout(() => scheduleNamePositionsUpdate(), delay);
      } else {
        scheduleNamePositionsUpdate();
      }
    }
  }

  function writePortraitManualTransform(wrapper, normalized, animate = false) {
    if (Number(wrapper.dataset.manualTransformX) === normalized.x
        && Number(wrapper.dataset.manualTransformY) === normalized.y
        && Number(wrapper.dataset.manualTransformTilt) === normalized.tilt
        && Number(wrapper.dataset.manualTransformScale) === normalized.scale) return;
    wrapper.dataset.manualTransformX = String(normalized.x);
    wrapper.dataset.manualTransformY = String(normalized.y);
    wrapper.dataset.manualTransformTilt = String(normalized.tilt);
    wrapper.dataset.manualTransformScale = String(normalized.scale);

    if (animate) {
      wrapper.style.transition = `transform ${_ANIM.moveMs}ms ${_ANIM.easing}`;
      void wrapper.offsetWidth;
    }

    if (isZeroPortraitManualTransform(normalized)) {
      wrapper.style.removeProperty("--ginzzzu-manual-x");
      wrapper.style.removeProperty("--ginzzzu-manual-y");
      wrapper.style.removeProperty("--ginzzzu-manual-tilt");
      wrapper.style.removeProperty("--ginzzzu-manual-scale");
    } else {
      wrapper.style.setProperty("--ginzzzu-manual-x", `${normalized.x}px`);
      wrapper.style.setProperty("--ginzzzu-manual-y", `${normalized.y}px`);
      wrapper.style.setProperty("--ginzzzu-manual-tilt", `${normalized.tilt}deg`);
      wrapper.style.setProperty("--ginzzzu-manual-scale", String(normalized.scale));
    }
  }

  function getPortraitDragFinalManualTransform(state) {
    const base = normalizePortraitManualTransform(state?.manualTransform);
    return normalizePortraitManualTransform({
      x: base.x + (Number(state?.lastDx) || 0) + (Number(state?.lastPivotX) || 0),
      y: base.y + (Number(state?.lastDy) || 0) + (Number(state?.lastLift) || 0) + (Number(state?.lastPivotY) || 0),
      tilt: base.tilt + (Number(state?.lastTilt) || 0),
      scale: base.scale * (Number(state?.dragScale) || 1)
    });
  }

  function getPortraitDragFinalScale(state) {
    const base = normalizePortraitManualTransform(state?.manualTransform);
    const { min, max } = getPortraitDragScaleRange();
    return clampNumber(
      base.scale * (Number(state?.dragScale) || 1),
      min,
      max
    );
  }

  function setPortraitDragFinalScale(state, finalScale) {
    if (!state) return;
    const base = normalizePortraitManualTransform(state.manualTransform);
    const nextFinalScale = clampPortraitScale(Number(finalScale));
    state.dragScale = nextFinalScale / Math.max(0.001, base.scale);
  }

  function getPortraitAutoTiltForX(x, width) {
    return clampNumber(
      ((Number(x) || 0) / Math.max(1, Number(width) || 1)) * PORTRAIT_DRAG.maxTiltDeg,
      -PORTRAIT_DRAG.maxTiltDeg,
      PORTRAIT_DRAG.maxTiltDeg
    );
  }

  function getPortraitDragTiltOffset(state) {
    if (Number.isFinite(Number(state?.dragTiltOffset))) return Number(state.dragTiltOffset);

    const base = normalizePortraitManualTransform(state?.manualTransform);
    const width = state?.startRect?.width || 1;
    return clampPortraitTilt(base.tilt) - getPortraitAutoTiltForX(base.x, width);
  }

  function setPortraitDragFinalTilt(state, finalTilt, dx = state?.lastDx || 0) {
    if (!state) return;

    const base = normalizePortraitManualTransform(state.manualTransform);
    const width = state?.startRect?.width || 1;
    const finalX = (Number(base.x) || 0) + (Number(dx) || 0);
    const autoTilt = getPortraitAutoTiltForX(finalX, width);
    state.dragTiltOffset = clampPortraitTilt(finalTilt) - autoTilt;
  }

  function userOwnsPortraitActor(actor, user) {
    if (!actor || !user) return false;
    if (user.id === game.user?.id) return !!actor.isOwner;

    try {
      if (typeof actor.testUserPermission === "function") {
        if (actor.testUserPermission(user, "OWNER")) return true;
        const ownerLevel = globalThis.CONST?.DOCUMENT_OWNERSHIP_LEVELS?.OWNER;
        if (ownerLevel != null && actor.testUserPermission(user, ownerLevel)) return true;
      }
    } catch (e) {}

    const ownership = actor.ownership?.[user.id] ?? actor.data?.permission?.[user.id] ?? actor.permission?.[user.id];
    return Number(ownership) >= 3;
  }

  function canUserReorderPortrait(actorId, userOrId = game.user) {
    const actor = getPortraitDragActor(actorId);
    const user = getUserById(userOrId);
    const mode = getPortraitDragAccessMode();
    if (!actor || !user || mode === "none") return false;
    if (user.isGM) return mode === "all" || mode === "gm";
    if (mode !== "all" && mode !== "players") return false;

    return userOwnsPortraitActor(actor, user);
  }

  function collectPortraitDragSlots(rail, draggedWrapper) {
    if (!rail) return [];

    return Array.from(rail.querySelectorAll(".ginzzzu-portrait-wrapper"))
      .map((wrapper, index) => {
        const rect = wrapper.getBoundingClientRect();
        return {
          wrapper,
          index,
          left: rect.left,
          right: rect.right,
          width: rect.width,
          centerX: rect.left + (rect.width / 2),
          isDragged: wrapper === draggedWrapper
        };
      });
  }

  function setPortraitDragTarget(state, targetWrapper) {
    if (!state) return;
    if (state.targetWrapper === targetWrapper) return;
    state.targetWrapper?.classList?.remove("ginzzzu-portrait-drag-target");
    state.targetWrapper = targetWrapper || null;
    state.targetWrapper?.classList?.add("ginzzzu-portrait-drag-target");
  }

  function setPortraitNameDragVisual(state, dx, dy, lift) {
    const badge = state?.nameBadge || getPortraitNameBadge(state?.actorId, state?.root);
    if (!badge) return;

    state.nameBadge = badge;
    badge.classList.add("ginzzzu-portrait-name-dragging");
    badge.classList.remove("ginzzzu-portrait-name-returning");
    badge.classList.toggle("ginzzzu-portrait-name-remote-dragging", !!state.remote);
    scheduleNamePositionsUpdate(true);
  }

  function clearPortraitNameDragVisual(state, { animateBack = false } = {}) {
    const badge = state?.nameBadge || getPortraitNameBadge(state?.actorId, state?.root);
    if (!badge) return;

    if (animateBack) {
      badge.classList.remove("ginzzzu-portrait-name-dragging");
      badge.classList.remove("ginzzzu-portrait-name-remote-dragging");
      badge.classList.add("ginzzzu-portrait-name-returning");
      followNamePositionsFor(Math.max(0, Number(_ANIM.moveMs) || 0) + 80);
    } else {
      badge.classList.add("ginzzzu-portrait-name-dragging");
    }

    if (!animateBack) {
      requestAnimationFrame(() => {
        if (badge.isConnected) {
          badge.classList.remove("ginzzzu-portrait-name-dragging");
          badge.classList.remove("ginzzzu-portrait-name-remote-dragging");
        }
      });
    } else {
      const delay = Math.max(0, Number(_ANIM.moveMs) || 0) + 80;
      setTimeout(() => {
        if (badge.isConnected) {
          badge.classList.remove("ginzzzu-portrait-name-returning");
        }
      }, delay);
    }
  }

  function applyPortraitDragVisual(state, dx, dy, { targetWrapper = null, detached = false, detachThreshold = null } = {}) {
    if (!state?.wrapper) return;

    const threshold = Math.max(1, detachThreshold ?? state.detachThreshold ?? PORTRAIT_DRAG.minDetachPx);
    const lift = -Math.min(12, 12 * (Math.abs(dx) / threshold));
    const baseTransform = normalizePortraitManualTransform(state.manualTransform);
    const finalX = (Number(baseTransform.x) || 0) + (Number(dx) || 0);
    const targetTilt = clampPortraitTilt(
      getPortraitAutoTiltForX(finalX, state.startRect.width) + getPortraitDragTiltOffset(state)
    );
    const tilt = targetTilt - (Number(baseTransform.tilt) || 0);

    state.lastDx = dx;
    state.lastDy = dy;
    state.lastLift = lift;
    state.lastTilt = tilt;
    state.detached = !!detached;
    state.dragScale = Number.isFinite(Number(state.dragScale)) ? Number(state.dragScale) : 1;
    const pivotOffset = getPortraitTransformPivotOffset(state.transformAnchor, state.dragScale, tilt);
    state.lastPivotX = pivotOffset.x;
    state.lastPivotY = pivotOffset.y;

    writePortraitDragVisual(state, dx + pivotOffset.x, dy + pivotOffset.y, lift, tilt, state.dragScale, detached, targetWrapper);
  }

  function writePortraitDragVisual(state, dx, dy, lift, tilt, scale, detached, targetWrapper) {
    state.wrapper.classList.toggle("ginzzzu-portrait-detached", !!detached);
    setPortraitDragTarget(state, targetWrapper);
    const style = state.wrapper.style;
    style.setProperty("--ginzzzu-drag-x", dx.toFixed(2) + "px");
    style.setProperty("--ginzzzu-drag-y", dy.toFixed(2) + "px");
    style.setProperty("--ginzzzu-drag-lift", lift.toFixed(2) + "px");
    style.setProperty("--ginzzzu-drag-tilt", tilt.toFixed(2) + "deg");
    style.setProperty("--ginzzzu-drag-scale", String(scale));
    setPortraitNameDragVisual(state, dx, dy, lift);
  }

  function getPortraitDragPayload(state, phase, extra = {}) {
    const { manualTransform, ...flags } = extra;
    // Bake the grab pivot, lift and tilt into the pose once on the sender.
    const transform = manualTransform ?? getPortraitDragFinalManualTransform(state);
    return {
      type: "portraitDragPreview", phase, actorId: state.actorId,
      userId: game.user?.id, sceneId: state.sceneId,
      pose: encodePortraitPose(transform, state.viewport),
      detached: !!state.detached, ...flags
    };
  }

  function emitPortraitDragPreview(state, phase, { force = false, ...extra } = {}) {
    if (!state || !game.socket) return false;
    if (force) {
      clearTimeout(state.previewTimer);
      state.previewTimer = null;
    }
    if (!isPortraitDragSyncEnabled() && !(force && state.lastSentAt != null)) return false;
    const now = performance.now();
    const remaining = 1000 / 30 - (now - (state.lastSentAt ?? -Infinity));
    if (!force && phase === "move" && remaining > 0) {
      // Keep the last wheel/pointer change when input stops between packets.
      state.previewTimer ??= setTimeout(() => {
        state.previewTimer = null;
        if (state === activePortraitDrag) emitPortraitDragPreview(state, "move");
      }, Math.ceil(remaining));
      return false;
    }
    clearTimeout(state.previewTimer);
    state.previewTimer = null;
    state.lastSentAt = now;
    try {
      game.socket.emit(`module.${MODULE_ID}`, getPortraitDragPayload(state, phase, extra));
      return true;
    } catch (e) {
      console.error("[ginzzzu-portraits] portrait drag preview emit failed:", e);
      return false;
    }
  }

  function getRemotePortraitDragKey(data) {
    return `${data.sceneId || ""}:${data.userId || ""}:${data.actorId || ""}`;
  }

  function getWrapperByActorId(actorId, root = getDomHud()) {
    if (!actorId || !root) return null;
    try {
      return root.querySelector(`.ginzzzu-portrait-wrapper[data-actor-id="${actorId}"]`);
    } catch (e) {
      return null;
    }
  }

  function beginRemotePortraitDrag(data) {
    const root = getDomHud();
    const rail = getPortraitRail(root);
    const wrapper = getWrapperByActorId(data.actorId, root);
    if (!root || !rail || !wrapper) return null;

    clearPendingRemoteSwapDrag(data.actorId, { animateBack: false });
    setPortraitManualZIndex(data.actorId, null, { root });

    const key = getRemotePortraitDragKey(data);
    const existing = remotePortraitDrags.get(key);
    if (existing) clearPortraitDragVisual(existing, { animateBack: false });

    const state = {
      key, actorId: data.actorId, userId: data.userId, root, rail, wrapper,
      originalTransition: wrapper.style.transition,
      manualTransform: getAppliedPortraitManualTransform(wrapper, data.actorId),
      dragging: true, remote: true
    };

    wrapper.classList.add("ginzzzu-portrait-dragging", "ginzzzu-portrait-remote-dragging");
    setPortraitNameDragVisual(state, 0, 0, 0);
    remotePortraitDrags.set(key, state);
    return state;
  }

  function applyRemotePortraitDragPreview(data) {
    if (!data?.actorId || data.userId === game.user?.id) return;
    if (data.sceneId && data.sceneId !== canvas?.scene?.id) return;
    if (!getPortraitDragActor(data.actorId)) return;
    if (!canUserReorderPortrait(data.actorId, data.userId)) return;

    const key = getRemotePortraitDragKey(data);
    let state = remotePortraitDrags.get(key);
    if (state?.wrapper.isConnected === false) {
      remotePortraitDrags.delete(key);
      state = null;
    }
    if (!isPortraitDragSyncEnabled() && data.phase !== "end") {
      if (state) {
        remotePortraitDrags.delete(key);
        clearPortraitDragVisual(state, { animateBack: false });
      }
      return;
    }

    if (data.phase === "start") {
      beginRemotePortraitDrag(data);
      return;
    }

    const ending = data.phase === "end" || data.phase === "cancel";
    const commit = data.phase === "end" && (data.kept || data.reset);
    const transform = decodePortraitPose(data.pose, localViewport());
    if (!transform && !ending) return;
    if (!state && !ending) state = beginRemotePortraitDrag(data);
    if (!state) {
      // The image may still be decoding or the player's HUD may be hidden.
      if (commit && transform) applyPortraitManualTransform(data.actorId, transform, { pose: data.pose });
      return;
    }

    if (ending) {
      remotePortraitDrags.delete(key);
      if (commit && transform) {
        setPortraitManualZIndex(data.actorId, data.zIndex, { root: state.root });
        commitRemotePortraitDragManualTransform(state, transform, data.pose, data.reset);
        return;
      }
      if (!data.swapped || !transform) {
        clearPortraitDragVisual(state, { animateBack: true });
        return;
      }
    }

    state.previewPose = data.pose;
    state.detached = data.detached;
    renderRemotePortraitPose(state, transform, !ending);
    if (ending) holdRemotePortraitSwapDrag(state);
  }

  function renderRemotePortraitPose(state, transform, smooth = false) {
    const base = state.manualTransform;
    const from = state.displayPose;
    const now = performance.now();
    const gap = now - state.lastPreviewAt;
    state.lastPreviewAt = now;
    const behind = state.motionFrame != null && !state.motionStarted;
    if (state.motionFrame != null) {
      cancelAnimationFrame(state.motionFrame);
      state.motionFrame = null;
    }

    function draw(pose) {
      state.displayPose = pose;
      writePortraitDragVisual(state, pose.x - base.x, pose.y - base.y, 0,
        pose.tilt - base.tilt, pose.scale / base.scale, state.detached, null);
    }

    // A CSS transition may start several frames late on a busy client. Use
    // elapsed time since receipt, skipping stale frames instead of queuing them.
    if (!smooth || !from || gap > 80 || behind) {
      draw(transform);
      return;
    }
    const duration = Math.max(16, Math.min(40, gap));
    state.motionStarted = false;
    function frame() {
      state.motionFrame = null;
      if (remotePortraitDrags.get(state.key) !== state || !state.wrapper.isConnected) return;
      state.motionStarted = true;
      const t = Math.min(1, (performance.now() - now) / duration);
      if (t >= 1) return draw(transform);
      draw({
        x: from.x + (transform.x - from.x) * t,
        y: from.y + (transform.y - from.y) * t,
        tilt: from.tilt + (transform.tilt - from.tilt) * t,
        scale: from.scale + (transform.scale - from.scale) * t
      });
      state.motionFrame = requestAnimationFrame(frame);
    }
    state.motionFrame = requestAnimationFrame(frame);
  }

  function findPortraitDragTarget(state) {
    if (!state?.slots?.length || !state.wrapper) return null;

    const direction = Math.sign(state.lastDx);
    if (!direction) return null;

    const dragCenterX = state.startCenterX + state.lastDx;

    let best = null;
    let bestDistance = Infinity;

    for (const slot of state.slots) {
      if (slot.isDragged) continue;

      const isOnDragSide = direction > 0
        ? slot.centerX > state.startCenterX
        : slot.centerX < state.startCenterX;
      if (!isOnDragSide) continue;

      const buffer = Math.min(slot.width * PORTRAIT_DRAG.targetBufferRatio, 24);
      const overlaps = dragCenterX >= slot.left && dragCenterX <= slot.right;
      const crossed = direction > 0
        ? dragCenterX >= slot.centerX - buffer
        : dragCenterX <= slot.centerX + buffer;
      if (!overlaps && !crossed) continue;

      const distance = Math.abs(dragCenterX - slot.centerX);
      if (distance < bestDistance) {
        best = slot.wrapper;
        bestDistance = distance;
      }
    }

    return best;
  }

  function swapPortraitWrappers(a, b) {
    if (!a || !b || a === b || a.parentNode !== b.parentNode) return false;

    const parent = a.parentNode;
    const aNext = a.nextSibling;
    const bNext = b.nextSibling;

    if (aNext === b) {
      parent.insertBefore(b, a);
    } else if (bNext === a) {
      parent.insertBefore(a, b);
    } else {
      parent.insertBefore(a, bNext);
      parent.insertBefore(b, aNext);
    }

    return true;
  }

  function clearPortraitDragProperties(wrapper, {
    position = true,
    residual = true
  } = {}) {
    if (!wrapper) return;

    if (position) {
      wrapper.style.removeProperty("--ginzzzu-drag-x");
      wrapper.style.removeProperty("--ginzzzu-drag-y");
      wrapper.style.removeProperty("--ginzzzu-drag-lift");
    }

    if (residual) {
      wrapper.style.removeProperty("--ginzzzu-drag-tilt");
      wrapper.style.removeProperty("--ginzzzu-drag-scale");
    }
  }

  function holdRemotePortraitSwapDrag(state) {
    if (!state?.wrapper || !state.actorId) return;

    const actorId = String(state.actorId);
    const previous = pendingRemoteSwapDrags.get(actorId);
    if (previous && previous !== state) clearPendingRemoteSwapDrag(actorId, { animateBack: false });

    setPortraitDragTarget(state, null);
    state.wrapper.classList.remove(
      "ginzzzu-portrait-drag-pending",
      "ginzzzu-portrait-dragging",
      "ginzzzu-portrait-remote-dragging",
      "ginzzzu-portrait-detached"
    );
    const holdMs = Math.max(4000, (Number(_ANIM.moveMs) || 0) + 1200);
    state.pendingSwapTimeout = setTimeout(() => {
      clearPendingRemoteSwapDrag(actorId, { animateBack: false });
    }, holdMs);

    pendingRemoteSwapDrags.set(actorId, state);
    // The network timeout is not an animation. Follow only the dragged badge;
    // tracking the whole row here would force layout every frame for 4 seconds.
    scheduleNamePositionsUpdate(true);
  }

  function clearPendingRemoteSwapDrag(actorId, { animateBack = false } = {}) {
    const id = String(actorId || "");
    const state = pendingRemoteSwapDrags.get(id);
    if (!state) return null;

    pendingRemoteSwapDrags.delete(id);
    if (state.pendingSwapTimeout) {
      clearTimeout(state.pendingSwapTimeout);
      state.pendingSwapTimeout = null;
    }
    clearPortraitDragVisual(state, { animateBack });
    return state;
  }

  function preparePendingRemoteSwapDragsForSequence(wrappers) {
    if (!pendingRemoteSwapDrags.size || !wrappers?.length) return [];

    const actorIds = new Set(
      wrappers
        .map(wrapper => String(wrapper?.dataset?.actorId || ""))
        .filter(Boolean)
    );
    const states = [];

    for (const [actorId, state] of Array.from(pendingRemoteSwapDrags.entries())) {
      if (!actorIds.has(actorId)) continue;

      pendingRemoteSwapDrags.delete(actorId);
      if (state.pendingSwapTimeout) {
        clearTimeout(state.pendingSwapTimeout);
        state.pendingSwapTimeout = null;
      }

      if (state.wrapper) {
        state.wrapper.style.transition = "none";
        void state.wrapper.offsetWidth;
      }
      clearPortraitDragProperties(state.wrapper, { residual: false });
      clearPortraitNameDragVisual(state, { animateBack: false });
      states.push(state);
    }

    return states;
  }

  function settlePendingRemoteSwapDragTransform(state) {
    const wrapper = state?.wrapper;
    if (!wrapper?.isConnected) return;

    const duration = Math.max(0, Number(_ANIM.moveMs) || 0);
    wrapper.style.transition = [
      `--ginzzzu-drag-tilt ${duration}ms ${_ANIM.easing}`,
      `--ginzzzu-drag-scale ${duration}ms ${_ANIM.easing}`
    ].join(", ");
    void wrapper.offsetWidth;
    clearPortraitDragProperties(wrapper, { position: false });
  }

  function finishPendingRemoteSwapDragsAfterSequence(states) {
    if (!states?.length) return;

    const delay = Math.max(0, Number(_ANIM.moveMs) || 0) + 80;
    for (const state of states) {
      settlePendingRemoteSwapDragTransform(state);
    }
    followNamePositionsFor(delay);
    setTimeout(() => {
      for (const state of states) {
        const wrapper = state?.wrapper;
        if (!wrapper?.isConnected) continue;
        wrapper.style.transition = state.originalTransition || `transform ${_ANIM.moveMs}ms ${_ANIM.easing}`;
      }
      scheduleNamePositionsUpdate();
    }, delay);
  }

  function commitRemotePortraitDragManualTransform(state, transform, pose, reset) {
    if (!state?.wrapper) return;

    const wrapper = state.wrapper;
    const duration = reset ? Math.max(0, Number(_ANIM.moveMs) || 0) : 40;
    setPortraitDragTarget(state, null);
    wrapper.classList.remove("ginzzzu-portrait-dragging", "ginzzzu-portrait-remote-dragging", "ginzzzu-portrait-detached");
    wrapper.style.transition = reset ? `transform ${duration}ms ${_ANIM.easing}` : "none";
    applyPortraitManualTransform(state.actorId, transform, { root: state.root, scheduleNames: false, pose });
    clearPortraitDragProperties(wrapper);
    clearPortraitNameDragVisual(state, { animateBack: false });
    followNamePositionsFor(duration + 40);
    setTimeout(() => {
      if (wrapper.isConnected && !wrapper.classList.contains("ginzzzu-portrait-dragging")) {
        wrapper.style.transition = state.originalTransition;
      }
    }, duration + 40);
  }

  function clearPortraitDragVisual(state, { animateBack = false } = {}) {
    if (!state?.wrapper) return;

    const wrapper = state.wrapper;
    const shouldAnimateBack = animateBack;
    setPortraitDragTarget(state, null);
    if (!state.remote) state.root?.classList?.remove("ginzzzu-portrait-drag-active");
    wrapper.classList.remove(
      "ginzzzu-portrait-drag-pending",
      "ginzzzu-portrait-dragging",
      "ginzzzu-portrait-remote-dragging",
      "ginzzzu-portrait-detached"
    );

    if (shouldAnimateBack) {
      wrapper.style.transition = state.originalTransition || `transform ${_ANIM.moveMs}ms ${_ANIM.easing}`;
      void wrapper.offsetWidth;
    } else {
      wrapper.style.transition = "none";
    }

    clearPortraitDragProperties(wrapper);
    clearPortraitNameDragVisual(state, { animateBack: shouldAnimateBack });

    if (!shouldAnimateBack) {
      requestAnimationFrame(() => {
        if (wrapper.isConnected) {
          wrapper.style.transition = state.originalTransition || `transform ${_ANIM.moveMs}ms ${_ANIM.easing}`;
        }
      });
    }

    if (shouldAnimateBack) {
      const delay = Math.max(0, Number(_ANIM.moveMs) || 0) + 80;
      followNamePositionsFor(delay);
      setTimeout(() => scheduleNamePositionsUpdate(), delay);
    } else {
      scheduleNamePositionsUpdate();
    }
  }

  function resetPortraitManualTransform(actorId, {
    root = getDomHud(),
    animate = true
  } = {}) {
    const id = String(actorId || "").trim();
    if (!id || !root || !canUserReorderPortrait(id, game.user)) return false;

    const wrapper = getWrapperByActorId(id, root);
    if (!wrapper || isZeroPortraitManualTransform(getAppliedPortraitManualTransform(wrapper, id))) {
      return false;
    }

    const resetTransform = normalizePortraitManualTransform(null);
    const zIndex = setPortraitManualZIndex(id, null, { root });
    setSyncedPortraitManualTransform(id, resetTransform, {
      applyLocal: true,
      animate,
      zIndex
    });
    return true;
  }

  function finishPortraitDrag(ev, { cancelled = false } = {}) {
    const state = activePortraitDrag;
    if (!state) return;
    if (ev && ev.pointerId != null && ev.pointerId !== state.pointerId) return;

    if (state.inputFrame != null) {
      cancelAnimationFrame(state.inputFrame);
      if (!cancelled) flushPortraitInput(state);
    }
    activePortraitDrag = null;

    window.removeEventListener("pointermove", _onPortraitPointerMove);
    window.removeEventListener("pointerup", _onPortraitPointerUp);
    window.removeEventListener("pointercancel", _onPortraitPointerCancel);
    window.removeEventListener("wheel", _onPortraitWheel);

    try { state.wrapper.releasePointerCapture?.(state.pointerId); } catch (e) {}

    const keepPositionKeyActive = isPortraitControlKeyActive(PORTRAIT_KEYBINDINGS.KEEP_DRAG_POSITION, ev);
    const canSwap = !cancelled && state.dragging && state.detached && state.targetWrapper?.isConnected;
    const shouldSwap = canSwap && !keepPositionKeyActive;
    const resetOnRelease = shouldResetPortraitDragPositionOnRelease();
    const shouldKeepPosition = !cancelled && state.dragging && !shouldSwap && (
      resetOnRelease ? keepPositionKeyActive : !keepPositionKeyActive
    );
    const shouldResetPosition = !cancelled && state.dragging && !shouldSwap && !shouldKeepPosition;
    const finalManualTransform = shouldKeepPosition
      ? getPortraitDragFinalManualTransform(state)
      : (shouldResetPosition ? normalizePortraitManualTransform(null) : null);
    const manualZIndex = (shouldKeepPosition || shouldResetPosition)
      ? setPortraitManualZIndex(state.actorId, null, { root: state.root })
      : null;
    const firstRects = shouldSwap ? collectFirstRects() : null;
    const targetWrapper = state.targetWrapper;

    if (ev && state.dragging) {
      ev.preventDefault?.();
      ev.stopPropagation?.();
    }

    let sentEnd = false;
    if (state.dragging) {
      sentEnd = emitPortraitDragPreview(state, cancelled ? "cancel" : "end", {
        force: true,
        swapped: shouldSwap,
        kept: shouldKeepPosition,
        reset: shouldResetPosition,
        manualTransform: finalManualTransform,
        zIndex: manualZIndex
      });
    }

    if (shouldKeepPosition) {
      applyPortraitManualTransform(state.actorId, finalManualTransform, {
        root: state.root,
        scheduleNames: false
      });
      clearPortraitDragVisual(state, { animateBack: false });
      if (!sentEnd) setSyncedPortraitManualTransform(state.actorId, finalManualTransform, {
        applyLocal: false,
        zIndex: manualZIndex
      });
    } else if (shouldResetPosition) {
      applyPortraitManualTransform(state.actorId, getPortraitDragFinalManualTransform(state), {
        root: state.root,
        scheduleNames: false
      });
      clearPortraitDragVisual(state, { animateBack: false });
      requestAnimationFrame(() => {
        if (sentEnd) {
          applyPortraitManualTransform(state.actorId, finalManualTransform, { animate: true });
          return;
        }
        setSyncedPortraitManualTransform(state.actorId, finalManualTransform, {
          applyLocal: true,
          animate: true,
          zIndex: manualZIndex
        });
      });
    } else {
      clearPortraitDragVisual(state, { animateBack: state.dragging && !shouldSwap });
    }

    if (shouldSwap && swapPortraitWrappers(state.wrapper, targetWrapper)) {
      relayoutDomHud(firstRects);
      setSharedPortraitSequence(getCurrentPortraitSequence(), { movedActorId: state.actorId });
    } else if (pendingSharedPortraitSequence) {
      const sequence = pendingSharedPortraitSequence;
      pendingSharedPortraitSequence = null;
      applySharedPortraitSequence(sequence, { animate: true });
    }
  }

  function beginPortraitDrag(state) {
    if (!state || state.dragging) return;
    state.dragging = true;
    setPortraitManualZIndex(state.actorId, null, { root: state.root });
    state.wrapper.classList.remove("ginzzzu-portrait-drag-pending");
    state.wrapper.classList.add("ginzzzu-portrait-dragging");
    state.wrapper.style.transition = "none";
    setPortraitNameDragVisual(state, 0, 0, 0);
    emitPortraitDragPreview(state, "start", { force: true });
  }

  function updatePortraitDrag(ev, sendPreview = true) {
    const state = activePortraitDrag;
    if (!state || ev.pointerId !== state.pointerId) return;

    const transformKeyActive = isPortraitControlKeyActive(PORTRAIT_KEYBINDINGS.TRANSFORM_DRAG, ev);

    if (state.altTransformDragActive && !transformKeyActive) {
      state.startX = ev.clientX - (Number(state.lastDx) || 0);
      state.startY = ev.clientY - (Number(state.lastDy) || 0);
      state.altTransformDragActive = false;
    }

    let dx = ev.clientX - state.startX;
    let dy = ev.clientY - state.startY;
    const distance = Math.hypot(dx, dy);

    if (!state.dragging && distance < PORTRAIT_DRAG.startThresholdPx) return;
    beginPortraitDrag(state);

    const detachThreshold = Math.max(
      PORTRAIT_DRAG.minDetachPx,
      state.startRect.width * PORTRAIT_DRAG.detachRatio
    );
    state.detachThreshold = detachThreshold;

    if (transformKeyActive) {
      if (!state.altTransformDragActive) {
        const currentDx = Number(state.lastDx);
        const currentDy = Number(state.lastDy);
        state.altTransformDragActive = true;
        state.altStartX = ev.clientX;
        state.altStartY = ev.clientY;
        state.altStartFinalScale = getPortraitDragFinalScale(state);
        state.altStartTiltOffset = getPortraitDragTiltOffset(state);
        state.altBaseDx = Number.isFinite(currentDx) ? currentDx : dx;
        state.altBaseDy = Number.isFinite(currentDy) ? currentDy : dy;
      }

      dx = Number(state.altBaseDx) || 0;
      dy = Number(state.altBaseDy) || 0;

      const scaleFactor = Math.exp((state.altStartY - ev.clientY) * PORTRAIT_DRAG.pointerScaleSpeed);
      setPortraitDragFinalScale(state, state.altStartFinalScale * scaleFactor);

      const baseTransform = normalizePortraitManualTransform(state.manualTransform);
      const finalX = (Number(baseTransform.x) || 0) + dx;
      const autoTilt = getPortraitAutoTiltForX(finalX, state.startRect.width);
      const nextTilt = clampPortraitTilt(
        autoTilt +
        (Number(state.altStartTiltOffset) || 0) +
        ((ev.clientX - state.altStartX) * PORTRAIT_DRAG.pointerRotateSpeedDeg)
      );
      setPortraitDragFinalTilt(state, nextTilt, dx);
    }

    state.lastDx = dx;
    state.lastDy = dy;
    const targetWrapper = !transformKeyActive && Math.abs(dx) >= detachThreshold ? findPortraitDragTarget(state) : null;
    const detached = !transformKeyActive && (Math.abs(dx) >= detachThreshold || !!targetWrapper);

    applyPortraitDragVisual(state, dx, dy, { targetWrapper, detached, detachThreshold });
    if (sendPreview) emitPortraitDragPreview(state, "move");
  }

  function flushPortraitInput(state) {
    if (state !== activePortraitDrag) return;
    state.inputFrame = null;
    if (state.pendingPointer) {
      updatePortraitDrag(state.pendingPointer, !state.wheelDelta);
      state.pendingPointer = null;
    }
    if (state.wheelDelta) {
      updatePortraitDragScale({ deltaY: state.wheelDelta });
      state.wheelDelta = 0;
    }
  }

  function queuePortraitInput(state) {
    state.inputFrame ??= requestAnimationFrame(() => flushPortraitInput(state));
  }

  function _onPortraitPointerMove(ev) {
    const state = activePortraitDrag;
    if (!state || ev.pointerId !== state.pointerId) return;
    ev.preventDefault();
    ev.stopPropagation();
    // Capture the first modifier event as the Alt scaling/rotation anchor.
    if (isPortraitControlKeyActive(PORTRAIT_KEYBINDINGS.TRANSFORM_DRAG, ev) !== !!state.altTransformDragActive) {
      if (state.pendingPointer) updatePortraitDrag(state.pendingPointer);
      state.pendingPointer = null;
      updatePortraitDrag(ev);
      return;
    }
    state.pendingPointer = ev;
    queuePortraitInput(state);
  }

  function _onPortraitPointerUp(ev) {
    finishPortraitDrag(ev);
  }

  function _onPortraitPointerCancel(ev) {
    finishPortraitDrag(ev, { cancelled: true });
  }

  function updatePortraitDragScale(ev) {
    const state = activePortraitDrag;
    if (!state) return;

    beginPortraitDrag(state);
    ev.preventDefault?.();
    ev.stopPropagation?.();

    const currentFinalScale = getPortraitDragFinalScale(state);
    const factor = Math.exp(-(Number(ev.deltaY) || 0) * PORTRAIT_DRAG.wheelScaleSpeed);

    setPortraitDragFinalScale(state, currentFinalScale * factor);
    applyPortraitDragVisual(state, state.lastDx || 0, state.lastDy || 0, {
      targetWrapper: state.targetWrapper,
      detached: !!state.detached,
      detachThreshold: state.detachThreshold
    });
    emitPortraitDragPreview(state, "move");
  }

  function _onPortraitWheel(ev) {
    const state = activePortraitDrag;
    if (!state) return;
    ev.preventDefault();
    ev.stopPropagation();
    state.wheelDelta = (state.wheelDelta || 0) + ev.deltaY;
    queuePortraitInput(state);
  }

  function getPortraitDragTransformAnchor(wrapper, ev, rect) {
    const style = getComputedStyle(wrapper);
    const [originX, originY] = style.transformOrigin.split(" ").map(Number.parseFloat);
    return getPortraitTransformAnchor({
      point: { x: ev.clientX, y: ev.clientY },
      rect,
      width: Number.parseFloat(style.width) || wrapper.offsetWidth,
      height: Number.parseFloat(style.height) || wrapper.offsetHeight,
      origin: { x: originX, y: originY },
      matrix: new DOMMatrixReadOnly(style.transform === "none" ? undefined : style.transform),
      scale: Number.parseFloat(style.scale) || 1
    });
  }

  function _onPortraitPointerDown(ev) {
    if (ev.button !== 0 || isPortraitControlKeyActive(PORTRAIT_KEYBINDINGS.ACTION_MODIFIER, ev)) return;
    if (shouldIgnorePortraitDragTarget(ev.target)) return;

    const wrapper = ev.currentTarget?.closest?.(".ginzzzu-portrait-wrapper");
    if (!wrapper) return;
    const img = wrapper.querySelector("img.ginzzzu-portrait");
    if (!img?.dataset?.actorId) return;
    const actorId = img.dataset.actorId;

    if (!canUserReorderPortrait(actorId, game.user)) return;

    if (activePortraitDrag) {
      finishPortraitDrag(null, { cancelled: true });
    }

    const root = getDomHud();
    const rail = getPortraitRail(root);
    if (!root || !rail) return;

    const startRect = wrapper.getBoundingClientRect();

    activePortraitDrag = {
      actorId, viewport: localViewport(), sceneId: canvas?.scene?.id,
      root,
      rail,
      wrapper,
      pointerId: ev.pointerId,
      startX: ev.clientX,
      startY: ev.clientY,
      lastDx: 0,
      lastDy: 0,
      dragScale: 1,
      startRect,
      transformAnchor: getPortraitDragTransformAnchor(wrapper, ev, startRect),
      startCenterX: startRect.left + (startRect.width / 2),
      detachThreshold: Math.max(
        PORTRAIT_DRAG.minDetachPx,
        startRect.width * PORTRAIT_DRAG.detachRatio
      ),
      slots: collectPortraitDragSlots(rail, wrapper),
      originalTransition: wrapper.style.transition,
      manualTransform: getAppliedPortraitManualTransform(wrapper, actorId),
      dragging: false,
      detached: false,
      targetWrapper: null
    };

    root.classList.add("ginzzzu-portrait-drag-active");
    wrapper.classList.add("ginzzzu-portrait-drag-pending");

    try { wrapper.setPointerCapture?.(ev.pointerId); } catch (e) {}

    window.addEventListener("pointermove", _onPortraitPointerMove, { passive: false });
    window.addEventListener("pointerup", _onPortraitPointerUp, { passive: false });
    window.addEventListener("pointercancel", _onPortraitPointerCancel, { passive: false });
    window.addEventListener("wheel", _onPortraitWheel, { passive: false });
  }

  function _onPortraitDoubleClick(ev) {
    if (ev.type !== "dblclick" || ev.button !== 0) return;
    if (shouldResetPortraitDragPositionOnRelease()) return;
    if (isPortraitControlKeyActive(PORTRAIT_KEYBINDINGS.ACTION_MODIFIER, ev)) return;
    if (shouldIgnorePortraitDragTarget(ev.target)) return;

    const wrapper = ev.currentTarget?.closest?.(".ginzzzu-portrait-wrapper");
    const actorId = String(wrapper?.dataset?.actorId || "").trim();
    if (!wrapper || !actorId) return;

    const root = document.getElementById("ginzzzu-portrait-layer");
    if (!resetPortraitManualTransform(actorId, { root, animate: true })) return;

    ev.preventDefault();
    ev.stopPropagation();
  }

  function insertPortraitWrapperBySharedOrder(rail, wrapper) {
    const actorId = wrapper?.dataset?.actorId;
    const sequence = getSharedPortraitSequence();

    if (!rail || !actorId || !sequence.length || !sequence.includes(actorId)) {
      rail?.appendChild(wrapper);
      return;
    }

    const ownIndex = sequence.indexOf(actorId);
    const existingWrappers = Array.from(rail.querySelectorAll(".ginzzzu-portrait-wrapper"));
    const before = existingWrappers.find(existing => {
      const otherId = existing.dataset.actorId;
      const otherIndex = sequence.indexOf(otherId);
      return otherIndex !== -1 && otherIndex > ownIndex;
    });

    if (before) rail.insertBefore(wrapper, before);
    else rail.appendChild(wrapper);
  }

  function appendPortraitWrapperAsNewest(rail, wrapper) {
    if (!rail || !wrapper) return;
    rail.appendChild(wrapper);
  }

    // --- Фокус портрета (middle-click) ---

  // actorId того, кто сейчас "в фокусе" (или null, если никого)
  let _focusedActorId = null;

  function _getAllWrappers() {
    const root = getDomHud();
    if (!root) return [];
    return Array.from(root.querySelectorAll(".ginzzzu-portrait-wrapper"));
  }

  function _getDisplayName(actorId) {
    return globalThis.GinzzzuPortraits.getActorDisplayName(actorId);
  }

  function refreshPortraitDisplayNames() {
  const nameMode = game.settings.get(MODULE_ID, "portraitNamesAlwaysVisible") || "hover";
  const showNames = nameMode !== "none";

  const root = getDomHud();
  const wrappers = root ? Array.from(root.querySelectorAll(".ginzzzu-portrait-wrapper")) : [];
  const namesContainer = root ? root.querySelector('#ginzzzu-portrait-names') : null;
  const badgesByActorId = new Map(
    namesContainer
      ? Array.from(namesContainer.querySelectorAll('.ginzzzu-portrait-name[data-actor-id]')).map(badge => [badge.dataset.actorId, badge])
      : []
  );
  const alwaysShowNames = !!root?.classList?.contains('ginzzzu-show-names-always');
  for (const wrapper of wrappers) {
    const actorId = wrapper.dataset.actorId || "";
    const displayName = _getDisplayName(actorId);
    const rawName = wrapper.dataset.rawName ?? "";
    const safeName = String(displayName || rawName);

    updatePortraitReorderCursor(wrapper, actorId);
    wrapper.dataset.displayName = safeName;
    let badge = badgesByActorId.get(actorId) || null;

    if (!safeName || !showNames) {
      // Имя пустое или режим "не показывать" — удаляем плашку
      if (badge) {
        badge.remove();
        badge = null;
        badgesByActorId.delete(actorId);
      }
    } else if (safeName && !badge && namesContainer) {
      // Имя появилось и показ разрешён — создаём плашку in names container
      badge = document.createElement("div");
      badge.className = "ginzzzu-portrait-name";
      badge.dataset.actorId = actorId;
      const inner = document.createElement('span');
      inner.className = 'ginzzzu-portrait-name-inner';
      inner.textContent = safeName;
      badge.appendChild(inner);
      namesContainer.appendChild(badge);
      badgesByActorId.set(actorId, badge);

      // attach hover handlers from the wrapper if present
      try {
        const wrapperEl = root.querySelector(`.ginzzzu-portrait-wrapper[data-actor-id="${actorId}"]`);
        if (wrapperEl) {
          wrapperEl.addEventListener('mouseenter', () => badge.classList.add('visible'), { passive: true });
          wrapperEl.addEventListener('mouseleave', () => {
            if (getDomHud()?.classList?.contains('ginzzzu-show-names-always')) return;
            badge.classList.remove('visible');
          }, { passive: true });
        }
      } catch (e) {}
    }

    if (badge) {
      // Update inner text element, create if missing
      let innerEl = badge.querySelector('.ginzzzu-portrait-name-inner');
      if (!innerEl) {
        innerEl = document.createElement('span');
        innerEl.className = 'ginzzzu-portrait-name-inner';
        // clear stray text nodes
        badge.textContent = '';
        badge.appendChild(innerEl);
      }
      innerEl.textContent = safeName;
      badge.classList.toggle('flipped', wrapper.classList.contains("ginzzzu-portrait-flipped"));
      // Ensure visible state for always-show mode
      if (alwaysShowNames) {
        badge.classList.add('visible');
      } else {
        badge.classList.remove('visible');
      }
    }

    // alt тоже освежим
    const img = wrapper.querySelector("img.ginzzzu-portrait");
    if (img) {
      img.dataset.rawName = rawName;
      img.alt = safeName || "Portrait";
    }
  }
}


  function _getFocusShadowParams() {
    // 0..1 – сила подсветки
    let focusS = Number(game.settings.get(MODULE_ID, "portraitFocusHighlightStrength") ?? 0.5);
    let shadowS = Number(game.settings.get(MODULE_ID, "portraitShadowDimStrength") ?? 0.5);
    focusS  = Math.max(0, Math.min(1, focusS));
    shadowS = Math.max(0, Math.min(1, shadowS));

    // Подбираем коэффициенты так, чтобы при s=0.5 примерно попасть
    // в старые значения (brightness 1.12 / 0.7, saturate 1.05 / 0.8)
    const focusBrightness = 1 + 0.24 * focusS;  // 0..+0.24
    const focusSaturate   = 1 + 0.10 * focusS;  // 0..+0.10

    const dimBrightness   = 1 - 0.60 * shadowS; // 1..0.4
    const dimSaturate     = 1 - 0.40 * shadowS; // 1..0.6

    return { focusBrightness, focusSaturate, dimBrightness, dimSaturate };
  }


  function _applyPortraitFocus() {
    const wrappers = _getAllWrappers();
    if (!wrappers.length) return;

    // Берём значения из настроек (0..1)
    const {
      focusBrightness,
      focusSaturate,
      dimBrightness,
      dimSaturate
    } = _getFocusShadowParams();

    const focusPortraitBlurEnabled = game.settings.get(MODULE_ID, "portraitFocusPortraitBlurEnabled");
    const portraitBlurStrength = focusPortraitBlurEnabled 
      ? Math.max(1, Math.min(30, Number(game.settings.get(MODULE_ID, "portraitFocusPortraitBlurStrength")) || 8))
      : 0;

    for (const wrapper of wrappers) {
      const img = wrapper.querySelector("img.ginzzzu-portrait");
      if (!img) continue;

      const actorId = img.dataset.actorId;

      // Сохраняем базовый filter и zIndex (чтобы можно было откатить)
      if (!img.dataset.baseFilter) {
        img.dataset.baseFilter = img.style.filter || "";
      }
      if (!wrapper.dataset.baseZ) {
        wrapper.dataset.baseZ = wrapper.style.zIndex || "";
      }

      if (_focusedActorId && actorId === _focusedActorId) {
        // Активный портрет: выше по z-index и чуть ярче/насыщеннее
        wrapper.classList.add("ginzzzu-portrait-focused");
        wrapper.classList.remove("ginzzzu-portrait-dimmed");
        wrapper.style.zIndex = "9999";

        img.style.filter = `${img.dataset.baseFilter} brightness(${focusBrightness}) saturate(${focusSaturate})`;

      } else if (_focusedActorId) {
        // Остальные — в "тень", но без изменения размера
        wrapper.classList.remove("ginzzzu-portrait-focused");
        wrapper.classList.add("ginzzzu-portrait-dimmed");
        wrapper.style.zIndex = getPortraitLayerZIndex(actorId, wrapper.dataset.baseZ || wrapper.style.zIndex);

        // Build filter string with blur if enabled
        let filterStr = `${img.dataset.baseFilter} brightness(${dimBrightness}) saturate(${dimSaturate})`;
        if (focusPortraitBlurEnabled && portraitBlurStrength > 0) {
          filterStr += ` blur(${portraitBlurStrength}px)`;
        }
        img.style.filter = filterStr;

      } else {
        // Фокуса нет — вернуть всё как было
        wrapper.classList.remove("ginzzzu-portrait-focused", "ginzzzu-portrait-dimmed");

        if (wrapper.dataset.baseZ) {
          wrapper.style.zIndex = getPortraitLayerZIndex(actorId, wrapper.dataset.baseZ);
        }
        if (img.dataset.baseFilter) {
          img.style.filter = img.dataset.baseFilter;
        }
      }
    }

    // === Apply focus blur effect to background ===
    const root = getDomHud();
    if (!root) return;
    if (isPortraitUiHidden(root)) {
      clearPortraitBlur(root);
      return;
    }

    const focusBlurEnabled = game.settings.get(MODULE_ID, "portraitFocusBlurEnabled");
    const blurEnabled = game.settings.get(MODULE_ID, "portraitBlurEnabled");
    
    if (_focusedActorId && focusBlurEnabled) {
      // When focus is active and focus blur is enabled, apply focus blur effect
      const focusBlurStrength = Math.max(1, Math.min(30, Number(game.settings.get(MODULE_ID, "portraitFocusBlurStrength")) || 16));
      
      // Check if base blur is also enabled, if so add both strengths
      if (blurEnabled) {
        const baseBlurStrength = Math.max(1, Math.min(30, Number(game.settings.get(MODULE_ID, "portraitBlurStrength")) || 8));
        const totalBlurStrength = baseBlurStrength + focusBlurStrength;
        root.style.setProperty("--ginzzzu-blur-strength-value", `${totalBlurStrength}px`);
      } else {
        // Base blur disabled, use only focus blur strength
        root.style.setProperty("--ginzzzu-blur-strength-value", `${focusBlurStrength}px`);
      }
      
      root.classList.add("ginzzzu-portrait-blur-active");
      root.classList.add("ginzzzu-portrait-focus-blur-active");
    } else if (!_focusedActorId && blurEnabled) {
      // When focus is removed and base blur is enabled, restore base blur strength
      const baseBlurStrength = Math.max(1, Math.min(30, Number(game.settings.get(MODULE_ID, "portraitBlurStrength")) || 8));
      root.style.setProperty("--ginzzzu-blur-strength-value", `${baseBlurStrength}px`);
      root.classList.add("ginzzzu-portrait-blur-active");
      root.classList.remove("ginzzzu-portrait-focus-blur-active");
    } else {
      // All blur effects disabled or conditions not met
      root.classList.remove("ginzzzu-portrait-blur-active");
      root.classList.remove("ginzzzu-portrait-focus-blur-active");
      root.style.removeProperty("--ginzzzu-blur-strength-value");
      root.style.removeProperty("--ginzzzu-blur-speed-value");
    }
  }

  // --- Флип портрета (горизонтальное отражение) ---

  // Обновляем визуальный флип через класс на wrapper
  function _updateImgTransformForFlip(img) {
    if (!img) return;
    const wrapper = img.closest(".ginzzzu-portrait-wrapper");
    if (!wrapper) return;

    const isFlipped = img.dataset.flipped === "1";

    // Mirror badge text back so it's readable (badges live in names container)
    let badge = null;
    try {
      const root = getDomHud();
      const namesContainer = root ? root.querySelector('#ginzzzu-portrait-names') : null;
      badge = namesContainer ? namesContainer.querySelector(`.ginzzzu-portrait-name[data-actor-id="${img.dataset.actorId}"]`) : null;
    } catch (e) {}

    const wrapperAlreadyFlipped = wrapper.classList.contains("ginzzzu-portrait-flipped") === isFlipped;
    const badgeAlreadyFlipped = !badge || badge.classList.contains("flipped") === isFlipped;
    if (wrapperAlreadyFlipped && badgeAlreadyFlipped) return;

    // навешиваем/снимаем класс, сам transform перенесём в CSS
    if (!wrapperAlreadyFlipped) wrapper.classList.toggle("ginzzzu-portrait-flipped", isFlipped);
    if (badge && !badgeAlreadyFlipped) badge.classList.toggle('flipped', isFlipped);
  }


  // локальное применение флипа по actorId (без записи в сцену)
  function _setLocalFlipByActorId(actorId, isFlipped) {
    if (!actorId) return;
    const map = domStore();
    const img = map.get(actorId);
    if (!img) return;

    const nextValue = isFlipped ? "1" : "0";
    if (img.dataset.flipped !== nextValue) img.dataset.flipped = nextValue;
    _updateImgTransformForFlip(img);
  }

  // общий флип с синхронизацией через флаг сцены
  function setSharedPortraitFlip(actorId, isFlipped) {
    // мгновенный отклик локально
    _setLocalFlipByActorId(actorId, isFlipped);

    const scene = canvas?.scene;
    if (!scene || !game.user?.isGM) return;

    try {
      const flagPath = `flags.${MODULE_ID}.flipped.${actorId}`;
      scene.update({ [flagPath]: !!isFlipped });
    } catch (e) {
      console.error("[threeO-portraits] setSharedPortraitFlip error:", e);
    }
  }

function _onPortraitClick(ev) {
  // Реагируем только на ПКМ
  if (ev.type !== "contextmenu") return;
  if (ev.button !== 2) return;

  ev.preventDefault();
  ev.stopPropagation();

  const wrapper = ev.currentTarget.closest(".ginzzzu-portrait-wrapper");
  if (!wrapper) return;
  const img = wrapper.querySelector("img.ginzzzu-portrait");
  if (!img) return;

  const actorId = img.dataset.actorId;
  if (!actorId) return;

  const actor = game.actors?.get(actorId);
  if (!actor) return;

  // Configured action modifier + RMB opens the actor sheet.
  if (isPortraitControlKeyActive(PORTRAIT_KEYBINDINGS.ACTION_MODIFIER, ev)) {
    try {
      actor.sheet?.render(true);
    } catch (e) {
      console.error("[ginzzzu-portraits] Failed to open actor sheet:", e);
    }
    return;
  }

  const isGMUser = !!game.user?.isGM;
  const isOwner  = !!actor.isOwner;

  // Режим доступа к флипу: "gm" или "owners"
  let flipMode = "gm";
  try {
    flipMode = game.settings.get(MODULE_ID, "portraitFlipAccess") || "gm";
  } catch (e) {
    flipMode = "gm";
  }

  // Проверяем право флипа:
  // - ГМ всегда может
  // - владельцы могут, только если включён режим "owners"
  if (!isGMUser) {
    if (flipMode !== "owners" || !isOwner) {
      return;
    }
  }

  const current = img.dataset.flipped === "1";
  const next = !current;

  // Мгновенный локальный отклик HUD
  _setLocalFlipByActorId(actorId, next);

  // Сохраняем в флаги актёра → обновится у всех
  actor.update({
    flags: {
      [MODULE_ID]: {
        portraitFlipX: next
      }
    }
  }).catch(e => {
    console.error("[ginzzzu-portraits] portrait flip actor.update failed:", e);
  });
}


  function setPortraitFocusByActorId(actorIdOrNull) {
    _focusedActorId = actorIdOrNull || null;
    applyPortraitLayerOrder();
    _applyPortraitFocus();
  }

  function restoreScenePortraitFocus() {
    const id = canvas?.scene?.getFlag?.(MODULE_ID, "focusedActorId");
    const actor = id && game.actors?.get(id);
    setPortraitFocusByActorId(actor && foundry.utils.getProperty(actor, FLAG_PORTRAIT_SHOWN) ? id : null);
  }

  function setSharedPortraitFocus(actorIdOrNull) {
    const scene = canvas?.scene;
    const value = actorIdOrNull || null;

    // мгновенный локальный отклик (чтоб ГМ не ждал round-trip)
    setPortraitFocusByActorId(value);

    // Только ГМ обновляет сцену, остальным достаточно локального обновления
    if (!scene || !game.user?.isGM) return;

    try {
      scene.update({ [`flags.${MODULE_ID}.focusedActorId`]: value });
    } catch (e) {
      console.error("[threeO-portraits] setSharedPortraitFocus error:", e);
    }
  }

  function _onPortraitAuxClick(ev) {
    if (!game.user?.isGM) return; 
    // реагируем только на отпускание средней кнопки (auxclick)
    if (ev.type !== "auxclick") return;

    const button = ev.button;
    if (button !== 1) return;

    ev.preventDefault();
    ev.stopPropagation();

    const wrapper = ev.currentTarget.closest(".ginzzzu-portrait-wrapper");
    if (!wrapper) return;
    const img = wrapper.querySelector("img.ginzzzu-portrait");
    if (!img) return;

    const actorId = img.dataset.actorId;
    if (!actorId) return;

    if (_focusedActorId === actorId) {
      // повторный клик по тому же — снять подсветку
      setSharedPortraitFocus(null);      // см. ниже
    } else {
      setSharedPortraitFocus(actorId);   // см. ниже
    }
  }

  function _onPortraitActionModifierClick(ev) {
    // Configured action modifier + LMB hides the portrait.
    if (ev.type !== "click") return;
    if (ev.button !== 0) return;
    if (!isPortraitControlKeyActive(PORTRAIT_KEYBINDINGS.ACTION_MODIFIER, ev)) return;

    ev.preventDefault();
    ev.stopPropagation();

    const wrapper = ev.currentTarget && ev.currentTarget.closest
      ? ev.currentTarget.closest(".ginzzzu-portrait-wrapper")
      : null;
    if (!wrapper) return;
    const img = wrapper.querySelector("img.ginzzzu-portrait");
    if (!img) return;

    const actorId = img.dataset.actorId;
    if (!actorId) return;

    const actor = game.actors?.get(actorId);
    if (!actor) return;

    // Allow hiding if user is GM or owner of the actor
    const canHide = !!game.user?.isGM || !!actor.isOwner;
    if (!canHide) return;

    try {
      actor.update({ [FLAG_PORTRAIT_SHOWN]: false });
    } catch (e) {
      console.error("[ginzzzu-portraits] modifier-click hide portrait failed:", e);
    }
  }



  // FIRST: текущие позиции всех портретов (для FLIP)
  function getPortraitLayoutImages(rail) {
    // A fading portrait may have two images. It still occupies only one frame.
    return Array.from(rail.querySelectorAll(".ginzzzu-portrait-wrapper"),
      wrapper => wrapper.querySelector("img.ginzzzu-portrait")).filter(Boolean);
  }

  function collectFirstRects() {
    const root = getDomHud();
    if (!root) return new Map();
    const rail = root.querySelector("#ginzzzu-portrait-rail") || root;
    const imgs = getPortraitLayoutImages(rail);
    const m = new Map();
    imgs.forEach(el => m.set(el, el.getBoundingClientRect()));
    return m;
  }

  function applyPortraitVerticalOffset(wrapper, actor, viewportHeight = Math.max(
    document.documentElement.clientHeight || 0, window.innerHeight || 0
  )) {
    wrapper.style.setProperty("--ginzzzu-config-offset-y", `${getPortraitVerticalOffsetPx(actor, viewportHeight)}px`);
  }

  // Применить «жёсткую» геометрию рамки и общий зазор
  function applyGeometry(imgs) {
    const local = localViewport();
    const reference = gmPortraitViewport ?? layoutViewport();
    const { width: vw, height: vh, sidebarWidth, dpr, portraitHeight } = reference;
    const sx = local.width / vw, sy = local.height / vh;
    // вычисляем базовую ширину рамки из процента и ограничений
    const wantWpx = Math.min(FRAME.maxWidthPx, Math.max(FRAME.minWidthPx, Math.floor((FRAME.widthVw / 100) * vw)));
    // учёт левого и правого паддинга (правый включает текущую ширину #sidebar)
    const offsets = getPortraitOffsets(vw, vh, sidebarWidth);
    const bandW = offsets.bandWidth;

    const n = imgs.length || 0;
    let widthPx = wantWpx;
    const rawGap = Number(game.settings.get(MODULE_ID, "portraitSpacingPx"));
    const configuredGap = Math.max(0, Math.min(400, Number.isFinite(rawGap) ? rawGap : FRAME.gapBase));
    let gapPx = configuredGap;

    if (n <= 1) {
      gapPx = 0;
    } else {
      // Попытка вместить ряд, регулируя gap. idealGap может быть отрицательным (перекрытие).
      const idealGap = Math.floor((bandW - n * widthPx) / (n - 1));
      // Максимальное допустимое перекрытие (процент ширины)
      const maxOverlap = Math.max(0, Math.floor(widthPx)); // до 100% ширины
      const minGapAllowed = -maxOverlap;

      if (idealGap >= minGapAllowed) {
        // Keep the configured gap when possible; otherwise compact or overlap.
        gapPx = Math.min(idealGap, configuredGap);
      } else {
        // Даже при максимальном перекрытии не влазит -> уменьшаем widthPx так, чтобы влазило с максимально допустимым перекрытием
        const widthFit = Math.floor((bandW - (n - 1) * minGapAllowed) / n);
        // Не даём width падать ниже минимумов
        widthPx = Math.max(FRAME.minWidthPx, Math.min(wantWpx, widthFit));
        // Пересчитаем ограничения перекрытия для нового width
        const maxOverlap2 = Math.max(0, Math.floor(widthPx * 0.6));
        const minGapAllowed2 = -maxOverlap2;
        const idealGap2 = Math.floor((bandW - n * widthPx) / (n - 1));
        gapPx = Math.max(idealGap2, minGapAllowed2);
      }
    }

    // Применяем стили (CSS gap используем только для положительного spacing, отрицательные — через margin-left)
    const root = getDomHud();
    const rail = root.querySelector("#ginzzzu-portrait-rail") || root;
    // Обновим padding с учётом возможной динамической ширины sidebar (на случай изменения)
    syncSidePadding(root, rail, projectPortraitOffsets(offsets, sx, sy));
    const visualNovelMode = !!game.settings.get(MODULE_ID, "visualNovelMode");
    root.classList.toggle("ginzzzu-portrait-novel-mode", visualNovelMode);
    rail.style.alignItems = visualNovelMode ? "flex-end" : "center";
    const rawCenterX = Number(game.settings.get(MODULE_ID, "portraitStartCenterX"));
    const rawCenterY = Number(game.settings.get(MODULE_ID, "portraitStartCenterY"));
    const centerX = Math.max(0, Math.min(100, Number.isFinite(rawCenterX) ? rawCenterX : 50));
    const centerY = Math.max(0, Math.min(100, Number.isFinite(rawCenterY) ? rawCenterY : 50));
    const centerOffsetX = ((centerX - 50) * local.width) / 100;
    const centerOffsetY = ((centerY - 50) * local.height) / 100;
    rail.style.transform = centerOffsetX || centerOffsetY
      ? `translate(${centerOffsetX}px, ${centerOffsetY}px)`
      : "";

    const heightLayout = resolvePortraitHeights({
      viewportHeight: vh,
      portraitHeight,
      multipliers: imgs.map(image => getPortraitHeightMultiplier(game.actors?.get(image.dataset.actorId))),
      devicePixelRatio: dpr
    });
    const aspectRatios = imgs.map(image => image.naturalHeight > 0 ? image.naturalWidth / image.naturalHeight : 1);
    const aspectAware = !!game.settings.get(MODULE_ID, "portraitRespectAspectRatio");
    const allowOverlap = game.settings.get(MODULE_ID, "portraitAllowOverlap") !== false;
    let fitted = null;
    if (aspectAware) {
      fitted = resolvePortraitAspectRowFit({
        heightsPx: heightLayout.heightsPx,
        aspectRatios,
        availableWidth: bandW,
        gap: configuredGap,
        devicePixelRatio: dpr,
        resizeToFit: !!game.settings.get(MODULE_ID, "resizeToFit"),
        allowOverlap
      });
      gapPx = fitted.gapPx;
    } else {
      fitted = resolvePortraitRowFit({
        enabled: !!game.settings.get(MODULE_ID, "resizeToFit"),
        heightsPx: heightLayout.heightsPx,
        aspectRatios,
        availableWidth: bandW,
        preferredSlotWidth: wantWpx,
        gap: configuredGap,
        devicePixelRatio: dpr
      });
      if (fitted) {
        widthPx = fitted.slotWidthPx;
        gapPx = fitted.gapPx;
      } else if (!allowOverlap) {
        gapPx = Math.max(0, gapPx);
      }
    }
    // Fit once in the GM's coordinate system, then project the result.
    gapPx *= sx;
    const baseHeightPx = heightLayout.baseHeightPx * (fitted?.scale ?? 1) * sy;
    root.style.gap = `${Math.max(0, gapPx)}px`;
    rail.style.gap = `${Math.max(0, gapPx)}px`;


    // Настройки плашки имени
    let nameV = 50;
    try {
      nameV = Number(game.settings.get(MODULE_ID, "portraitNameVertical") ?? 50);
    } catch (e) {
      nameV = 50;
    }
    nameV = Math.max(0, Math.min(100, nameV));

    let nameFontSize = 25;
    try {
      nameFontSize = Number(game.settings.get(MODULE_ID, "portraitNameFontSize") ?? 25);
    } catch (e) {
      nameFontSize = 25;
    }
    if (!Number.isFinite(nameFontSize)) nameFontSize = 25;
    nameFontSize = Math.max(8, Math.min(72, nameFontSize));

    imgs.forEach((el, i) => {
      const wrapper = el.parentElement;
      if (!wrapper) return;
      const actorId = el.dataset.actorId;
      applyPortraitVerticalOffset(wrapper, game.actors?.get(actorId), local.height);
      const pose = portraitManualTransforms.get(actorId);
      if (pose || wrapper.dataset.manualTransformX !== undefined) {
        const transform = normalizePortraitManualTransform(decodePortraitPose(pose, local));
        writePortraitManualTransform(wrapper, transform);
      }
      
      const finalHeightPx = (fitted ?? heightLayout).heightsPx[i] * sy;
      
      // Вычисляем offset для компенсации изменения высоты портрета
      // Базовая и актуальная высоты выровнены по физическим пикселям экрана.
      // Компенсирующий offset: только положительный (если портрет больше — панель сдвигается вниз)
      const heightOffsetPx = snapToDevicePixel(Math.max(0, (finalHeightPx - baseHeightPx) / 2));
      const snappedWidthPx = (aspectAware ? fitted.widthsPx[i] : widthPx) * sx;

      wrapper.style.height    = `${finalHeightPx}px`;
      wrapper.style.maxHeight = `${finalHeightPx}px`;
      wrapper.style.width     = `${snappedWidthPx}px`;
      wrapper.style.maxWidth  = `${snappedWidthPx}px`;
      wrapper.style.flex      = "0 0 auto";
      wrapper.style.marginLeft = (i === 0 || gapPx >= 0) ? "0px" : `${gapPx}px`;

      // Передаём offset в CSS-переменную для компенсации высоты
      wrapper.style.setProperty("--portrait-height-offset-y", `${heightOffsetPx}px`);
      
      // Передаём настройки имени в CSS-переменные
      const nameTop = offsets.top === 0 ? `${nameV}vh`
        : `calc(${nameV}vh ${offsets.top < 0 ? "-" : "+"} ${Math.abs(offsets.top)}px)`;
      wrapper.style.setProperty("--threeo-portrait-name-top", nameTop);
      wrapper.style.setProperty("--threeo-portrait-name-font-size", `${nameFontSize}px`);


      const baseZ = String(i + 1);
      wrapper.dataset.baseZ = baseZ;

      // если портрет сейчас не в фокусе — применяем базовый zIndex;
      // фокусный оставляем выдвинутым вперёд
      const img = wrapper.querySelector("img.ginzzzu-portrait");
      const picActorId = img?.dataset.actorId;
      if (!_focusedActorId || !picActorId || picActorId !== _focusedActorId) {
        wrapper.style.zIndex = getPortraitLayerZIndex(picActorId, baseZ);
      }
    });

    // A resize can happen while the sender holds the pointer still.
    for (const state of remotePortraitDrags.values()) {
      if (!state.wrapper.isConnected || !state.previewPose) continue;
      state.manualTransform = getAppliedPortraitManualTransform(state.wrapper, state.actorId);
      renderRemotePortraitPose(state, decodePortraitPose(state.previewPose, local));
    }
    applyPortraitLayerOrder({ root });

    // после перераскладки обновим "тени"/подсветку (на случай изменения порядка)
    _applyPortraitFocus();
    applyPortraitBreathing({ root });
    // обновим позиции именных плашек
    try { updateNamePositions(); } catch (e) {}
  }


  // FLIP-анимация сдвига через Web Animations API
  function animateFlip(imgs, firstRects, lastRects, { anchorBottom = false } = {}) {
    // Pre-calculate all transforms before starting animations
    const animations = imgs.map(el => {
      const first = firstRects.get(el);
      const last = lastRects.get(el);
      if (!first || !last) return null;

      // Resizing moves the top-left corner even when the character has not
      // moved. Animate its anchor instead, keeping cropped art on the floor
      // in novel mode and centered in the normal portrait layout.
      const dx = (first.left + first.width / 2) - (last.left + last.width / 2);
      const anchorY = anchorBottom ? 1 : 0.5;
      const dy = (first.top + first.height * anchorY) - (last.top + last.height * anchorY);
      // A layout pass must not promote every stationary portrait to a new
      // compositing layer, especially at the end of an emotion transition.
      if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return null;
      
      // Get base transform
      const base = getComputedStyle(el).transform;
      const baseTransform = (base && base !== "none") ? base : "none";
      // If the wrapper (or ancestor) is flipped horizontally (scaleX < 0),
      // the horizontal delta should be inverted so the visual direction
      // of the animation matches the actual layout change.
      let dxAdj = dx;
      try {
        const wrapper = el.closest && el.closest('.ginzzzu-portrait-wrapper');
        if (wrapper) {
          const wcs = getComputedStyle(wrapper).transform;
          if (wcs && wcs !== 'none') {
            const m = wcs.match(/matrix(3d)?\(([^)]+)\)/);
            if (m && m[2]) {
              const parts = m[2].split(',').map(s => parseFloat(s.trim()));
              // For both matrix() and matrix3d(), the first element is scaleX (or contains it)
              const scaleX = Number.isFinite(parts[0]) ? parts[0] : 1;
              if (scaleX < 0) dxAdj = -dxAdj;
            }
          }
        }
      } catch (e) {
        // ignore and use unadjusted dx
      }

      // Prepare transforms
      const fromTransform = baseTransform === "none"
        ? `translate(${dxAdj}px, ${dy}px)`
        : `${baseTransform} translate(${dxAdj}px, ${dy}px)`;
      const toTransform = baseTransform === "none"
        ? "none"
        : baseTransform;

      return { el, fromTransform, toTransform };
    }).filter(Boolean);

    // Start all animations
    const runningAnimations = [];
    animations.forEach(({el, fromTransform, toTransform}) => {
      const animation = el.animate(
        [
          { transform: fromTransform },
          { transform: toTransform }
        ],
        {
          duration: _ANIM.moveMs,
          easing: _ANIM.easing,
          fill: "none",
          composite: "replace"
        }
      );
      runningAnimations.push(animation);
    });

    if (!runningAnimations.length) return;
    scheduleAfterAnimationSettles(_ANIM.moveMs, () => {
      runningAnimations.forEach(animation => {
        try { animation.cancel(); } catch (e) {}
      });
    });
  }

  // Перераскладка ряда с FLIP
  function relayoutDomHud(firstRects /* Map<Element, DOMRect> | undefined */) {
    const root = getDomHud();
    if (!root) return;
    const rail = root.querySelector("#ginzzzu-portrait-rail") || root;

    const imgs = getPortraitLayoutImages(rail);
    const n = imgs.length;
    if (!n) return;

    if (!firstRects) firstRects = collectFirstRects();

    applyGeometry(imgs);

    // 2) снимаем LAST
    const lastRects = new Map();
    imgs.forEach(el => lastRects.set(el, el.getBoundingClientRect()));

    // 3) анимируем сдвиг
    animateFlip(imgs, firstRects, lastRects, {
      anchorBottom: root.classList.contains("ginzzzu-portrait-novel-mode")
    });
  }

  function revealPortraitImage(wrapper, image, visualNovelMode) {
    let started = false;
    const reveal = () => {
      if (started) return;
      started = true;
      image.onload = image.onerror = null;
      requestAnimationFrame(() => {
        // A hide can arrive between mounting the image and this first frame.
        // Never let a queued reveal make a closing portrait visible again.
        if (!image.isConnected || wrapper.dataset.threeoPortraitClosing === "1") return;
        image.style.opacity = "1";
        if (!visualNovelMode) {
          image.style.transform = "none";
          image.dataset.baseTransform = "none";
        }
        _updateImgTransformForFlip(image);
      });
    };
    image.onload = image.onerror = reveal;
    if (image.complete) reveal();
  }

  const pendingPortraitOpens = new Map();

  // Показ одного портрета (создание/обновление DOM + FLIP других)
  async function openLocalPortrait({ actorId, img, name, appendAsNewest = false }) {
    if (!actorId || !img) return;

    const root = getDomHud();
    if (!root) return;
    _toneApplyToRootVars(root);
    const rail = root.querySelector("#ginzzzu-portrait-rail") || root;

    const map = domStore();
    const existing = map.get(actorId);

    const rawName = typeof name === "string" ? name : "";
    const displayName = _getDisplayName(actorId);
    const safeName = String(displayName || rawName);

    // Уже есть с тем же src — ничего не делаем
    if (existing) {
      const wrapper = existing.closest(".ginzzzu-portrait-wrapper");
      if (wrapper && wrapper.dataset.src === img && wrapper.dataset.threeoPortraitClosing !== "1") {
        pendingPortraitOpens.delete(actorId);
        existing.style.opacity = "1";
        existing.style.transform = "translateY(0)";
        if (appendAsNewest) appendPortraitWrapperAsNewest(rail, wrapper);
        setPortraitManualZIndex(actorId, null, { root });
        relayoutDomHud();
        if (appendAsNewest && game.user?.isGM) {
          setSharedPortraitSequence(getCurrentPortraitSequence(), {
            movedActorId: actorId,
            skipPermissionCheck: true
          });
        }
        applyPortraitManualTransform(actorId, getPortraitManualTransform(actorId), { root });
        return;
      }
    }

    const pending = pendingPortraitOpens.get(actorId);
    if (pending?.img === img) {
      pending.appendAsNewest ||= appendAsNewest;
      return;
    }
    const request = { img, appendAsNewest };
    pendingPortraitOpens.set(actorId, request);

    // Preload image before inserting into DOM to avoid flashing broken images
    let finalSrc = img;
    let preparedImage = null;
    try {
      preparedImage = await _loadPortraitImageElement(img);
    } catch (e) {
      if (pendingPortraitOpens.get(actorId) !== request) return;
      console.warn("[threeO-portraits] image preload failed for", img, " — using placeholder");
      finalSrc = "icons/svg/mystery-man.svg";
      // attempt to preload placeholder (best-effort)
      try { preparedImage = await _loadPortraitImageElement(finalSrc); } catch {}
    }

    // A hide or a newer show request may arrive while the image is decoding.
    if (pendingPortraitOpens.get(actorId) !== request) return;
    pendingPortraitOpens.delete(actorId);
    if (!root.isConnected) return;
    appendAsNewest = request.appendAsNewest;

    // Measure the current row only once the image is ready, before changing DOM.
    const firstRects = collectFirstRects();
    const previous = map.get(actorId);
    if (previous) {
      const oldWrapper = previous.closest(".ginzzzu-portrait-wrapper");
      if (oldWrapper) {
        oldWrapper.dataset.threeoPortraitClosing = "1";
        oldWrapper.dataset.threeoEmotionTransitionToken = "replaced";
        stopPortraitBreathing(oldWrapper);
        oldWrapper.remove();
      } else previous.remove();
      root.querySelector(`#ginzzzu-portrait-names .ginzzzu-portrait-name[data-actor-id="${actorId}"]`)?.remove();
      map.delete(actorId);
    }

        const el = preparedImage ?? document.createElement("img");
        el.className = "ginzzzu-portrait";
        el.alt = safeName || "Portrait";
        if (!preparedImage) el.src = finalSrc;
        el.draggable = false;
        el.dataset.actorId = actorId;
        el.dataset.src = img;
        el.dataset.rawName = rawName;

        // Создаем обертку для изображения
        const wrapper = document.createElement("div");
        wrapper.className = "ginzzzu-portrait-wrapper";
        wrapper.dataset.actorId = actorId;
        wrapper.dataset.rawName = rawName;
        wrapper.dataset.displayName = safeName;
        wrapper.dataset.src = img;  // Сохраняем src на wrapper для сравнения

        // позволяем кликать по портрету
        Object.assign(wrapper.style, {
          pointerEvents: "auto",
          transition: `transform ${_ANIM.moveMs}ms ${_ANIM.easing}`
        });
        wrapper.style.setProperty("--ginzzzu-flip-duration", `${Math.max(0, Number(_ANIM.moveMs) || 0)}ms`);
        wrapper.style.setProperty("--ginzzzu-flip-easing", _ANIM.easing || "ease-out");
        updatePortraitReorderCursor(wrapper, actorId);

        const nameMode = game.settings.get(MODULE_ID, "portraitNamesAlwaysVisible") || "hover";

        // Имя — только если оно не пустое и режим не "none"; badges live in names container
        if (safeName && nameMode !== "none") {
          try {
            const root = getDomHud();
            const namesContainer = root ? root.querySelector('#ginzzzu-portrait-names') : null;
            if (namesContainer) {
              const nameBadge = document.createElement("div");
              nameBadge.className = "ginzzzu-portrait-name";
              nameBadge.dataset.actorId = actorId;
              const inner = document.createElement('span');
              inner.className = 'ginzzzu-portrait-name-inner';
              inner.textContent = safeName;
              nameBadge.appendChild(inner);
              namesContainer.appendChild(nameBadge);

              // Hover handlers on wrapper to show/hide badge
              wrapper.addEventListener('mouseenter', () => {
                nameBadge.classList.add('visible');
              }, { passive: true });
              wrapper.addEventListener('mouseleave', () => {
                const rootEl = getDomHud();
                if (rootEl && rootEl.classList.contains('ginzzzu-show-names-always')) return;
                nameBadge.classList.remove('visible');
              }, { passive: true });
            }
          } catch (e) {}
        }

        wrapper.appendChild(el);


    // Базовые стили: рамка фикс. размера; картинка вписывается; плавное появление и «подъём»
    const visualNovelMode = game.settings.get(MODULE_ID, "visualNovelMode");
    if (visualNovelMode) {
      Object.assign(el.style, {
        filter: "drop-shadow(0 12px 30px rgba(0,0,0,0.6)) brightness(var(--tone-brightness,1)) contrast(var(--tone-contrast,1)) saturate(var(--tone-saturate,1)) hue-rotate(var(--tone-blue-pre-hue,0deg)) sepia(var(--tone-blue-tint,0)) hue-rotate(var(--tone-blue-post-hue,0deg))",
        transition: `opacity ${_ANIM.fadeMs}ms ${_ANIM.easing}, transform ${_ANIM.moveMs}ms ${_ANIM.easing}, filter var(--tone-filter-transition, ${_ANIM.moveMs}ms ${_ANIM.easing})`,
        pointerEvents: "none",
        opacity: "0",
        left: "50%",
      });
      el.dataset.baseTransform = el.style.transform || "";
    } else {
      Object.assign(el.style, {
        position: "absolute",
        width: "auto",
        height: "100%",
        objectFit: "contain",
        borderRadius: "10px",
        filter: "drop-shadow(0 12px 30px rgba(0,0,0,0.6)) brightness(var(--tone-brightness,1)) contrast(var(--tone-contrast,1)) saturate(var(--tone-saturate,1)) hue-rotate(var(--tone-blue-pre-hue,0deg)) sepia(var(--tone-blue-tint,0)) hue-rotate(var(--tone-blue-post-hue,0deg))",
        transition: `opacity ${_ANIM.fadeMs}ms ${_ANIM.easing}, transform ${_ANIM.moveMs}ms ${_ANIM.easing}, filter var(--tone-filter-transition, ${_ANIM.moveMs}ms ${_ANIM.easing})`,
        pointerEvents: "none",
        opacity: "0",
        transform: "translate(0,12px)"
      });
    }
    // Сохраняем базовый filter, чтобы при фокусе/дефокусе можно было вернуться
    el.dataset.baseFilter = el.style.filter || "";

    // базовый transform для последующего флипа
    el.dataset.baseTransform = el.style.transform || "";

    // начальное состояние флипа:
    // 1) пробуем взять из флагов актёра (как в системе ThreeO)
    // 2) если нет — читаем старый флаг сцены (для совместимости)
    try {
      let isFlippedInitial = false;

      const actor = game.actors?.get(actorId);
      if (actor && foundry?.utils?.hasProperty?.(actor, `flags.${MODULE_ID}.portraitFlipX`)) {
        const v = foundry.utils.getProperty(actor, `flags.${MODULE_ID}.portraitFlipX`);
        isFlippedInitial = !!v;
      } else {
        const scene = canvas?.scene;
        const flippedFlags = scene?.getFlag?.(MODULE_ID, "flipped") || {};
        isFlippedInitial = !!flippedFlags?.[actorId];
      }

      el.dataset.flipped = isFlippedInitial ? "1" : "0";
    } catch (e) {
      el.dataset.flipped = el.dataset.flipped || "0";
    }

    wrapper.addEventListener("auxclick", _onPortraitAuxClick);
    wrapper.addEventListener("contextmenu", _onPortraitClick);
    wrapper.addEventListener("click", _onPortraitActionModifierClick);
    wrapper.addEventListener("dblclick", _onPortraitDoubleClick);
    wrapper.addEventListener("pointerdown", _onPortraitPointerDown);
    wrapper.addEventListener("dragstart", ev => ev.preventDefault());

    wrapper.appendChild(el);
    if (appendAsNewest) appendPortraitWrapperAsNewest(rail, wrapper);
    else insertPortraitWrapperBySharedOrder(rail, wrapper);
    map.set(actorId, el);
    if (appendAsNewest || !portraitLayerOrder.includes(actorId)) {
      setPortraitManualZIndex(actorId, null, { root });
    }
    // applyGeometry restores any pose received while the image was loading.

    // === Подключение панели эмоций к HUD-портрету ===
    if (globalThis.GinzzzuPortraitEmotions?.attachToolbarToHudWrapper) {
      globalThis.GinzzzuPortraitEmotions.attachToolbarToHudWrapper(wrapper, actorId);
    }
    
    // Перераскладка с учётом нового (FLIP для остальных)
    relayoutDomHud(firstRects);
    if (appendAsNewest && game.user?.isGM) {
      setSharedPortraitSequence(getCurrentPortraitSequence(), {
        movedActorId: actorId,
        skipPermissionCheck: true
      });
    }
    // Ensure badges are positioned after layout
    requestAnimationFrame(() => updateNamePositions());

    // Apply blur effect if enabled
    applyBlur();

    revealPortraitImage(wrapper, el, visualNovelMode);
  }

  // Скрытие одного портрета и отключение эмоций (удаление DOM + FLIP остальных)
  function closeLocalPortrait(actorId) {
    pendingPortraitOpens.delete(actorId);
    if (_focusedActorId === actorId) setSharedPortraitFocus(null);
    const map = domStore();
    const el = map.get(actorId);
    if (!el) return;

    // Keep a stable reference to the wrapper. An emotion image transition may
    // replace `el` before the hide timeout fires, leaving the replacement in
    // the DOM if we try to find the wrapper through the old image later.
    const wrapper = el.closest(".ginzzzu-portrait-wrapper");
    if (wrapper?.dataset.threeoPortraitClosing === "1") return;
    if (wrapper) {
      wrapper.dataset.threeoPortraitClosing = "1";
      // Invalidate a transition which may already be waiting on image decode.
      wrapper.dataset.threeoEmotionTransitionToken = `closing:${Date.now()}:${Math.random()}`;
    }

    const firstRects = collectFirstRects();

    const closingBadge = getDomHud()?.querySelector(
      `#ginzzzu-portrait-names .ginzzzu-portrait-name[data-actor-id="${actorId}"]`
    );

    // --- Optionally reset emotion when hiding portrait (guarded by setting) ---
    try {
      // Only perform the reset if the world setting enabled it
      if (game.settings.get(MODULE_ID, "resetEmotionOnHide")) {
        const actor = game.actors?.get(actorId);
        if (actor) {
          const canEdit =
            (game.user?.isGM) ||
            !!actor.isOwner;

          if (canEdit) {
            actor.update({
              [FLAG_PORTRAIT_EMOTION]: null,
              [FLAG_EMOTION_HEIGHT_MULTIPLIER]: null
            }).catch(e => console.error("[ginzzzu-portraits] failed to reset emotion:", e));
          }
        }
      }
    } catch (e) {
      console.error("[ginzzzu-portraits] error clearing emotion flag:", e);
    }

    // Анимация удаляемого
    const closingImages = wrapper
      ? Array.from(wrapper.querySelectorAll("img.ginzzzu-portrait"))
      : [el];
    for (const image of closingImages) {
      image.style.transform = "translateY(12px)";
      image.style.opacity = "0";
    }

    const timeout = Math.max(_ANIM.fadeMs, _ANIM.moveMs) + 80;
    setTimeout(() => {
      try {
        if (wrapper && wrapper.classList.contains("ginzzzu-portrait-wrapper")) {
          stopPortraitBreathing(wrapper);
          wrapper.remove();
        } else {
          el.remove();
        }
      } catch {}
      // A reopened portrait may already have a new badge; remove only this one.
      closingBadge?.remove();
      const currentEl = map.get(actorId);
      const removedCurrentPortrait = !currentEl || currentEl === el || !!wrapper?.contains(currentEl);
      if (removedCurrentPortrait) {
        map.delete(actorId);
        removePortraitLayer(actorId);
      }
      relayoutDomHud(firstRects);
      // Remove blur effect if no more portraits are active
      removeBlur();
    }, timeout);
  }

  async function _applyEmotionImageWithTransition(wrapper, imgEl, newSrc) {
      if (!wrapper || !imgEl || !newSrc || wrapper.dataset.threeoPortraitClosing === "1") return;

      // Restore the original image synchronously so a new fade never inherits
      // an interrupted pose or a half-transparent starting image.
      wrapper.cancelEmotionFade?.();
      const duration = Number(game.settings.get(MODULE_ID, "emotionImageTransitionMs")) || 0;
      const lockKey = "threeoEmotionTransitionToken";
      const token = String(Date.now()) + ":" + Math.random();
      wrapper.dataset[lockKey] = token;
      const loadTimeoutMs = Math.max(8000, Math.min(20000, duration + 8000));

      let preparedImg = null;
      try {
        preparedImg = await _loadDecodedImageElement(newSrc, loadTimeoutMs);
      } catch (e) {
        console.warn("[threeO-portraits] preload failed for emotion image", newSrc, e);
        if (wrapper.dataset[lockKey] === token) delete wrapper.dataset[lockKey];
        return;
      }

      if (wrapper.dataset[lockKey] !== token || !imgEl.isConnected) return;

      // Height changes already update the row in the Actor hook. Swapping art
      // needs another layout when sizing or aspect-aware spacing depends on its ratio.
      const needsRowFit = (!!game.settings.get(MODULE_ID, "resizeToFit")
        || !!game.settings.get(MODULE_ID, "portraitRespectAspectRatio"))
        && portraitImageChangesRowFit(imgEl, preparedImg);

      // If no transition requested, replace only after the new decoded element is ready.
      if (!duration) {
        _copyPortraitImageState(imgEl, preparedImg, newSrc);
        await nextAnimationFrame();
        if (wrapper.dataset[lockKey] !== token || !imgEl.isConnected) return;
        let activeImg = preparedImg;
        try {
          imgEl.replaceWith(preparedImg);
        } catch {
          imgEl.src = newSrc;
          imgEl.dataset.src = newSrc;
          activeImg = imgEl;
        }
        const actorIdForMap = preparedImg.dataset.actorId || imgEl.dataset.actorId;
        if (actorIdForMap) domStore().set(actorIdForMap, activeImg);
        wrapper.dataset.src = newSrc;
        if (wrapper.dataset[lockKey] === token) delete wrapper.dataset[lockKey];
        if (needsRowFit) relayoutDomHud();
        return;
      }

      const half = Math.max(1, Math.floor(duration / 2));

      // Preserve inline transition & transform so we can restore them later
      const prevTransition = imgEl.style.transition || "";
      const prevTransform = imgEl.style.transform || "";
      const prevOpacity = imgEl.style.opacity || "";
      // Ensure we add opacity + transform transitions without removing other transitions
      const opacityTransition = `opacity ${half}ms ${_ANIM.easing}`;
      const transformTransition = `transform ${half}ms ${_ANIM.easing}`;
      imgEl.style.transition = prevTransition ? `${prevTransition}, ${opacityTransition}, ${transformTransition}` : `${opacityTransition}, ${transformTransition}`;

      // Ensure will-change set for smoother animation (minimal touch)
      const prevWillChange = imgEl.style.willChange || "";
      try { imgEl.style.willChange = prevWillChange ? `${prevWillChange}, opacity, transform` : "opacity, transform"; } catch (e) {}

      const cancelFade = () => {
        if (wrapper.cancelEmotionFade !== cancelFade) return;
        delete wrapper.cancelEmotionFade;
        if (preparedImg.isConnected) preparedImg.remove();
        if (wrapper.dataset.threeoPortraitClosing === "1") return;
        imgEl.style.transition = prevTransition;
        imgEl.style.transform = prevTransform;
        imgEl.style.opacity = prevOpacity;
        imgEl.style.willChange = prevWillChange;
      };
      wrapper.cancelEmotionFade = cancelFade;
      const interrupted = () => {
        if (wrapper.dataset[lockKey] === token && imgEl.isConnected) return false;
        cancelFade();
        return true;
      };

      // Helper: wait for opacity transition or timeout
      const awaitOpacity = (timeoutMs) => new Promise((resolve) => {
        let done = false;
        const onEnd = (ev) => {
          if (ev && ev.propertyName && ev.propertyName !== "opacity") return;
          if (done) return;
          done = true;
          clearTimeout(timer);
          imgEl.removeEventListener("transitionend", onEnd);
          resolve();
        };
        imgEl.addEventListener("transitionend", onEnd);
        const timer = setTimeout(() => {
          if (done) return;
          done = true;
          imgEl.removeEventListener("transitionend", onEnd);
          resolve();
        }, timeoutMs + 50);
      });

      // Start fade-out
      // If opacity is not explicitly set, compute current computed value then set it inline to ensure transition works
      try {
        const comp = window.getComputedStyle(imgEl).opacity;
        imgEl.style.opacity = comp ?? "1";
      } catch (e) {}

      // Compose a subtle "pose" transform for fade-out so the character appears to shift/pose
      let baseTransform = imgEl.dataset.baseTransform || getComputedStyle(imgEl).transform || "none";
      const extraOut = "translate3d(0,-6px,0) scale(1.03)";
      const composedOut = baseTransform && baseTransform !== "none" ? `${baseTransform} ${extraOut}` : extraOut;

      // Trigger paint then change opacity + transform to start fade-out pose
      await new Promise((r) => requestAnimationFrame(r));
      if (interrupted()) return;
      imgEl.style.transform = composedOut;
      imgEl.style.opacity = "0";

      // Wait for fade-out to complete
      await awaitOpacity(half + 20);

      if (interrupted()) return;

      // Instead of swapping src on the same <img> (which on some clients briefly shows
      // the new image before the fade-out completes), create an overlay image and
      // cross-fade it in. This keeps the old image visible during out-animation.
      const actorIdForMap = imgEl.dataset.actorId;
      const map = domStore();

      // Use the already decoded off-DOM image as the overlay, avoiding a second src load.
      const newImgEl = preparedImg;
      _copyPortraitImageState(imgEl, newImgEl, newSrc);
      // start hidden
      newImgEl.style.opacity = "0";
      newImgEl.style.pointerEvents = "none";
      newImgEl.style.willChange = "transform, opacity";

      // Insert overlay right after the current image so positioning/stacking stays consistent
      try {
        imgEl.parentElement.insertBefore(newImgEl, imgEl.nextSibling);
      } catch (e) {
        imgEl.parentElement.appendChild(newImgEl);
      }

      // Ensure the new element uses the same transition settings we just prepared
      newImgEl.style.transition = imgEl.style.transition || prevTransition;

      // Helper to await opacity transition on arbitrary element
      const awaitOpacityOn = (el, timeoutMs) => new Promise((resolve) => {
        let done = false;
        const onEnd = (ev) => {
          if (ev && ev.propertyName && ev.propertyName !== "opacity") return;
          if (done) return;
          done = true;
          clearTimeout(timer);
          el.removeEventListener("transitionend", onEnd);
          resolve();
        };
        el.addEventListener("transitionend", onEnd);
        const timer = setTimeout(() => {
          if (done) return;
          done = true;
          el.removeEventListener("transitionend", onEnd);
          resolve();
        }, timeoutMs + 50);
      });

      // Let the browser commit the hidden overlay before starting its transition.
      await nextAnimationFrame();
      await nextAnimationFrame();

      if (interrupted()) return;

      // For fade-in, use a slightly different 'settle' pose so it looks like a changed stance
      const extraIn = "translate3d(0,6px,0) scale(0.985)";
      const composedIn = baseTransform && baseTransform !== "none" ? `${baseTransform} ${extraIn}` : extraIn;

      // Fade in overlay while keeping the old image faded-out.
      newImgEl.style.transform = composedIn;
      newImgEl.style.opacity = "1";

      // Wait for fade-in to complete on the overlay
      await awaitOpacityOn(newImgEl, half + 20);

      if (interrupted()) return;
      delete wrapper.cancelEmotionFade;

      // Replace map entry and remove old element
      try {
        imgEl.remove();
      } catch (e) {}
      if (actorIdForMap) map.set(actorIdForMap, newImgEl);
      wrapper.dataset.src = newSrc;

      // Restore transition/will-change on the new element
      newImgEl.style.transition = prevTransition;
      try { newImgEl.style.willChange = prevWillChange; } catch (e) {}

      // Restore prior transform after a tiny delay to avoid abruptly snapping
      setTimeout(() => {
        try { newImgEl.style.transform = prevTransform; } catch (e) {}
      }, 20);

      // Clear lock token
      if (wrapper.dataset[lockKey] === token) delete wrapper.dataset[lockKey];
      if (needsRowFit) relayoutDomHud();
    }

  // ---- Реакция всех клиентов на смену флага актёра ----
  Hooks.on("updateActor", (actor, changes) => {
    // Проверяем только если FLAG_PORTRAIT_SHOWN РЕАЛЬНО изменился
    const hasFlagChange = foundry.utils.hasProperty(changes, FLAG_PORTRAIT_SHOWN);
    if (!hasFlagChange) return;

    let shown = foundry.utils.getProperty(changes, FLAG_PORTRAIT_SHOWN);
    if (typeof shown === "undefined")
      shown = foundry.utils.getProperty(actor, FLAG_PORTRAIT_SHOWN);

    const actorId = actor.id;
    const img = _getActorImage(actor);

    // Берём кастомное имя, если задано
    const name = getActorDisplayName(actor);

    if (shown) {
      openLocalPortrait({ actorId, img, name, appendAsNewest: true });
    } else {
      closeLocalPortrait(actorId);
    }
  });
  
  Hooks.on("deleteActor", actor => {
    if (!actor?.id || actor.isToken) return;
    if (activePortraitDrag?.actorId === actor.id) finishPortraitDrag(null, { cancelled: true });
    for (const poses of scenePoses.values()) poses.delete(actor.id);
    closeLocalPortrait(actor.id);
  });

  // === Автообновление имён на портретах при rename актёра ===
  Hooks.on("updateActor", (actor, changed) => {
    const flipFlagPath = `flags.${MODULE_ID}.portraitFlipX`;
    const flipChanged = foundry.utils.hasProperty(changed, flipFlagPath);
    const displayNameChanged =
      ("name" in changed) ||
      foundry.utils.hasProperty(changed, FLAG_DISPLAY_NAME) ||
      foundry.utils.hasProperty(changed, FLAG_PORTRAIT_EMOTION) ||
      foundry.utils.hasProperty(changed, FLAG_CUSTOM_EMOTIONS);

    if (!displayNameChanged && !flipChanged)
      return;

    if (flipChanged) {
      const flip = !!foundry.utils.getProperty(actor, flipFlagPath);
      _setLocalFlipByActorId(actor.id, flip);
    }

    if (!displayNameChanged) return;

    const root = document.getElementById("ginzzzu-portrait-layer");
    if (!root) return;

    const actorId = actor.id;
    const wrapper = root.querySelector(`.ginzzzu-portrait-wrapper[data-actor-id="${actorId}"]`);
    if (!wrapper) return;

    const rawName = actor.name || "";
    const displayName = _getDisplayName(actor);

    // сохраняем "сырое" имя и публичное
    wrapper.dataset.rawName = rawName;
    wrapper.dataset.displayName = displayName || "";

    // обновляем текст плашки (badges live in names container)
    try {
      const namesContainer = root.querySelector('#ginzzzu-portrait-names');
      const badge = namesContainer ? namesContainer.querySelector(`.ginzzzu-portrait-name[data-actor-id="${actorId}"]`) : null;
      if (badge) {
        let innerEl = badge.querySelector('.ginzzzu-portrait-name-inner');
        if (!innerEl) {
          innerEl = document.createElement('span');
          innerEl.className = 'ginzzzu-portrait-name-inner';
          badge.textContent = '';
          badge.appendChild(innerEl);
        }
        innerEl.textContent = displayName || rawName || "";
      }
    } catch (e) {}

    // обновляем alt у картинки
    const img = wrapper.querySelector("img.ginzzzu-portrait");
    if (img) {
      img.dataset.rawName = rawName;
      img.alt = displayName || rawName || "Portrait";
    }
  });

let portraitSocketHandlersRegistered = false;

function registerPortraitSocketHandlers() {
  if (portraitSocketHandlersRegistered || !game.socket) return;
  portraitSocketHandlersRegistered = true;

  game.socket.on(`module.${MODULE_ID}`, (data) => {
    if (!data) return;
    if (data.type === "portraitLayout" || data.type === "requestPortraitLayout") {
      receivePortraitLayout(data);
      return;
    }

    if (data.type === "portraitDragPreview") {
      applyRemotePortraitDragPreview(data);
      return;
    }

    if (data.type === "portraitManualTransform") {
      const actorId = String(data.actorId || "");
      const userId = String(data.userId || "");
      if (data.userId === game.user?.id) return;
      if (data.sceneId && data.sceneId !== canvas?.scene?.id) return;
      if (!actorId || !userId || !canUserReorderPortrait(actorId, userId)) return;

      if (!decodePortraitPose(data.pose, localViewport())) return;
      if (Number.isFinite(Number(data.zIndex))) {
        setPortraitManualZIndex(actorId, Number(data.zIndex));
      }
      applyPortraitManualTransform(actorId, null, {
        pose: data.pose, animate: !!data.animate
      });
      return;
    }

    if (!game.user?.isGM) return;

    if (data.type === "flipPortrait") {
      const { actorId, isFlipped } = data;
      if (!actorId) return;

      setSharedPortraitFlip(actorId, !!isFlipped);
      return;
    }

    if (data.type === "reorderPortraits") {
      const actorId = String(data.actorId || "");
      const userId = String(data.userId || "");
      if (data.sceneId && data.sceneId !== canvas?.scene?.id) return;
      if (!actorId || !userId || !canUserReorderPortrait(actorId, userId)) return;

      setSharedPortraitSequence(data.sequence, {
        applyLocal: true,
        movedActorId: actorId,
        skipPermissionCheck: true
      });
    }

  });
}

let portraitsHidden;

function syncPortraitVisibility() {
  const hidden = portraitsHiddenForCurrentUser();
  if (hidden === portraitsHidden) return;
  portraitsHidden = hidden;

  if (hidden) {
    // Closing portraits normally can change shared focus and actor emotions.
    if (activePortraitDrag) finishPortraitDrag(null, { cancelled: true });
    pendingPortraitOpens.clear();
    const root = document.getElementById("ginzzzu-portrait-layer");
    root?.querySelectorAll(".ginzzzu-portrait-wrapper").forEach(stopPortraitBreathing);
    root?.remove();
    domStore().clear();
    portraitManualZIndexes.clear();
    portraitLayerOrder = [];
    return;
  }

  try {
    registerPortraitAnimationActivityHandlers();
    restoreScenePortraitFocus();

    // Поднимем уже отмеченные портреты (если есть)
    for (const actor of game.actors ?? []) {
      let shown = foundry.utils.getProperty(actor, FLAG_PORTRAIT_SHOWN);
      if (typeof shown !== "undefined" && shown) {
        const img = _getActorImage(actor);
        const name = getActorDisplayName(actor);

        openLocalPortrait({ actorId: actor.id, img, name });
      }
    }
    // Apply tone after initial population
    _toneApplyToRootVars();
    // первая раскладка
    setTimeout(() => relayoutDomHud(), 0);
  } catch (e) {
    console.error(e);
  }
}

Hooks.once("ready", () => {
  registerPortraitSocketHandlers();
  syncPortraitScene();
  Hooks.on("userConnected", (user, connected) => {
    if (!connected) {
      for (const [key, state] of remotePortraitDrags) {
        if (state.userId !== user.id) continue;
        remotePortraitDrags.delete(key);
        clearPortraitDragVisual(state, { animateBack: true });
      }
    }
    if (user.isGM) {
      syncPortraitScene();
      relayoutDomHud();
    }
  });
  Hooks.on("ginzzzuPortraitVisibilityChanged", syncPortraitVisibility);
  syncPortraitVisibility();

  // React to emotion / customEmotions changes to keep portrait image in sync with active emotion
  Hooks.on("updateActor", (actor, changes) => {
    try {
      if (!actor?.id) return;

      // Проверяем, что изменилось именно то, что влияет на картинку эмоции
      const emotionChanged = foundry.utils.hasProperty(changes, FLAG_PORTRAIT_EMOTION);
      const customEmotionsChanged = foundry.utils.hasProperty(changes, FLAG_CUSTOM_EMOTIONS);
      const heightMultiplierChanged = foundry.utils.hasProperty(changes, FLAG_PORTRAIT_HEIGHT_MULTIPLIER);
      const verticalOffsetChanged = foundry.utils.hasProperty(changes, FLAG_PORTRAIT_VERTICAL_OFFSET_PERCENT);
      const emotionHeightMultiplierChanged = foundry.utils.hasProperty(changes, FLAG_EMOTION_HEIGHT_MULTIPLIER);
      const customImageChanged = foundry.utils.hasProperty(changes, FLAG_PORTRAIT_CUSTOM_IMAGE);
      const breathingMultiplierChanged = foundry.utils.hasProperty(changes, FLAG_PORTRAIT_BREATHING_MULTIPLIER);
      const baseImageChanged = actorUpdateTouchesPortraitBaseImage(changes);

      const artChanged = emotionChanged || customEmotionsChanged || customImageChanged || baseImageChanged;
      if (!artChanged && !heightMultiplierChanged && !verticalOffsetChanged && !emotionHeightMultiplierChanged && !breathingMultiplierChanged) return;

      // An emotion can change before the initial portrait has finished loading.
      const pending = pendingPortraitOpens.get(actor.id);
      if (pending && artChanged) {
        const img = _getActorImage(actor);
        if (img && img !== pending.img) {
          openLocalPortrait({ actorId: actor.id, img, name: getActorDisplayName(actor), appendAsNewest: pending.appendAsNewest });
        }
        return;
      }

      // Only touch the HUD after confirming this Actor update is relevant.
      // PF2e sheets can emit frequent, deeply nested updates while editing.
      const root = document.getElementById("ginzzzu-portrait-layer");
      if (!root) return;

      const wrapper = root.querySelector(`.ginzzzu-portrait-wrapper[data-actor-id="${actor.id}"]`);
      if (!wrapper) return;

      const imgEl = wrapper.querySelector("img.ginzzzu-portrait");
      if (!imgEl) return;

      if (verticalOffsetChanged || emotionChanged || customEmotionsChanged) {
        applyPortraitVerticalOffset(wrapper, actor);
      }

      const newImg = artChanged && _getActorImage(actor);
      if (newImg) {
        let resolvedNewImg = newImg;
        try {
          // Resolve relative paths against document base so they compare correctly
          resolvedNewImg = new URL(newImg, document.baseURI).href;
        } catch (e) {
          try { resolvedNewImg = new URL(newImg, window.location.href).href; } catch (e2) {}
        }
        if (imgEl.src === resolvedNewImg) {
          // A -> B -> A while B is decoding or fading: invalidate B even
          // though the correct image is already mounted.
          if (wrapper.dataset?.threeoPortraitClosing !== "1" && wrapper.dataset?.threeoEmotionTransitionToken) {
            delete wrapper.dataset.threeoEmotionTransitionToken;
            wrapper.cancelEmotionFade?.();
          }
        } else {
          _applyEmotionImageWithTransition(wrapper, imgEl, newImg);
        }
      }

      // If height multiplier changed, trigger relayout
      if (heightMultiplierChanged || emotionHeightMultiplierChanged) {
        relayoutDomHud();
      }

      if (breathingMultiplierChanged) {
        applyPortraitBreathing({ root });
      }

    } catch (e) {
      console.error("[threeO-portraits] updateActor hook (emotion image) failed:", e);
    }
  });
});

  // Регистрация хукoв и слушателей, которые используют внутренние функции — внутри IIFE
  Hooks.on("canvasReady", () => {
    if (portraitSocketHandlersRegistered && portraitSceneId !== canvas?.scene?.id) syncPortraitScene();
    restoreScenePortraitFocus();
    _toneApplyToRootVars();

    // восстановим флип портретов из флага сцены
     try {
      const flippedAll = canvas?.scene?.getFlag?.(MODULE_ID, "flipped") || {};
      if (flippedAll && typeof flippedAll === "object") {
        for (const [actorId, isFlipped] of Object.entries(flippedAll)) {
        _setLocalFlipByActorId(actorId, !!isFlipped);
        }
       }
      } catch (e2) {
        console.error("[threeO-portraits] canvasReady flip restore error:", e2);
    }
    try {
      applySharedPortraitSequence(getSharedPortraitSequence(), { animate: false });
    } catch (e3) {
      console.error("[threeO-portraits] canvasReady sequence restore error:", e3);
    }
  });

  Hooks.on("updateScene", (scene, diff) => {
    if (scene.id !== canvas?.scene?.id) return;

    if ("darkness" in diff || "environment" in diff) {
      _toneApplyToRootVars();
    }

    const modFlags = diff.flags?.[MODULE_ID];
    if (!modFlags) return;

    // Наш общий фокус: flags[MODULE_ID].focusedActorId
    if (Object.prototype.hasOwnProperty.call(modFlags, "focusedActorId")) {
      const focusedId = modFlags.focusedActorId ?? null;
      setPortraitFocusByActorId(focusedId);
    }

    // Общий флип: flags[MODULE_ID].flipped[actorId]
    if (Object.prototype.hasOwnProperty.call(modFlags, "flipped")) {
      const flippedPatch = modFlags.flipped;
      if (flippedPatch && typeof flippedPatch === "object") {
        for (const [actorId, isFlipped] of Object.entries(flippedPatch)) {
          _setLocalFlipByActorId(actorId, !!isFlipped);
        }
      }
    }

    if (Object.prototype.hasOwnProperty.call(modFlags, "portraitSequence")) {
      const sequence = normalizePortraitSequence(modFlags.portraitSequence);
      if (activePortraitDrag) {
        pendingSharedPortraitSequence = sequence;
      } else {
        applySharedPortraitSequence(sequence, { animate: true });
      }
    }
  });

  Hooks.on("lightingRefresh", _scheduleToneRefresh);

  // Перераскладка при изменении размера окна
  // Use a debounced handler so rapid resizes trigger a single relayout.
  let __threeo_portraits_resizeTimer = null;
  function _onWindowResizeDebounced() {
    if (activePortraitDrag) activePortraitDrag.viewport = localViewport();
    if (__threeo_portraits_resizeTimer) clearTimeout(__threeo_portraits_resizeTimer);
    __threeo_portraits_resizeTimer = setTimeout(() => {
      try {
        sendPortraitLayout();
        // Re-apply adaptive tone vars (in case viewport change affects lighting perception)
        _toneApplyToRootVars();
        relayoutDomHud();
        // The pointer can stay still while a resize changes the stored base
        // offset and the viewport fraction represented by the drag delta.
        if (activePortraitDrag) {
          const state = activePortraitDrag;
          state.manualTransform = getAppliedPortraitManualTransform(state.wrapper, state.actorId);
          if (state.dragging) emitPortraitDragPreview(state, "move");
        }
      } catch (e) {
        console.error("[threeO-portraits] resize handler error:", e);
      }
    }, 120);
  }
  window.addEventListener("resize", _onWindowResizeDebounced, { passive: true });
  const offsetSettingKeys = new Set([
    "portraitLeftOffsetPercent", "portraitRightOffsetPercent", "portraitBottomOffsetPercent", "portraitBottomOffset",
    "resizeToFit", "portraitRespectAspectRatio", "portraitAllowOverlap", "portraitSpacingPx",
    "portraitStartCenterX", "portraitStartCenterY"
  ].map(key => `${MODULE_ID}.${key}`));
  let offsetLayoutFrame = null;
  Hooks.on("updateSetting", setting => {
    if (!offsetSettingKeys.has(setting?.key) || offsetLayoutFrame !== null) return;
    offsetLayoutFrame = requestAnimationFrame(() => {
      offsetLayoutFrame = null;
      relayoutDomHud();
    });
  });
  Hooks.on("canvasReady", () => relayoutDomHud());
  Hooks.on("collapseSidebar", function(a, collapsed) {
    setTimeout(() => {
      sendPortraitLayout();
      relayoutDomHud();
    }, 500);
  });

  // ---- Тоггл из чарника ----
  async function togglePortrait(actorOrId) {
    // Accept either an Actor object or an actor id string (or a token-like wrapper)
    if (!isGM()) return;
    let actor = actorOrId;
    try {
      if (typeof actor === "string") {
        actor = game.actors?.get(actor);
      } else if (actor && typeof actor === "object" && !actor.update && actor.id) {
        // Could be a Token or some wrapper that contains an id
        actor = game.actors?.get(actor.id);
      }
    } catch (e) {
      // ignore and handle below
    }

    if (!actor || typeof actor.update !== "function") {
      console.warn("[threeO-portraits] togglePortrait: actor not found or invalid:", actorOrId);
      return;
    }

    const shown = !!foundry.utils.getProperty(actor, FLAG_PORTRAIT_SHOWN);
    try {
      await actor.update({ [FLAG_PORTRAIT_SHOWN]: !shown });
    } catch (e) {
      console.error("[threeO-portraits] togglePortrait error:", e);
    }
  }

    // ---- Тоггл из чарника ----
  function getActorDisplayName(actorOrId) {
    // Accept either an Actor object or an actor id string (or a token-like wrapper)
    let actor = actorOrId;
    try {
      if (typeof actor === "string") {
        actor = game.actors?.get(actor);
      } else if (actor && typeof actor === "object" && !actor.update && actor.id) {
        // Could be a Token or some wrapper that contains an id
        actor = game.actors?.get(actor.id);
      }
    } catch (e) {
      // ignore and handle below
    }

    if (!actor || typeof actor.update !== "function") {
      console.warn("[threeO-portraits] getActorDisplayName: actor not found or invalid:", actorOrId);
      return;
    }

    return getActorPortraitDisplayName(actor);
  }


  function closeAllLocalPortraits() {
    pendingPortraitOpens.clear();
    const ids = Array.from(domStore().keys());
    ids.forEach(id => closeLocalPortrait(id));
  }

  function getActivePortraits() {
    const ids = Array.from(domStore().keys());
    return ids;
  }

  // === Blur Effect Management ===
  // Track timeout for blur removal to allow cancellation on rapid show/hide
  
  function applyBlur() {
    const root = getDomHud();
    if (!root) return;
    if (isPortraitUiHidden(root)) {
      clearPortraitBlur(root);
      return;
    }

    // Cancel any pending blur removal timeout
    if (_blurRemovalTimeout !== null) {
      clearTimeout(_blurRemovalTimeout);
      _blurRemovalTimeout = null;
    }

    const blurEnabled = game.settings.get(MODULE_ID, "portraitBlurEnabled");
    if (!blurEnabled) return;

    const blurStrength = Math.max(1, Math.min(30, Number(game.settings.get(MODULE_ID, "portraitBlurStrength")) || 8));
    const blurSpeed = Math.max(100, Math.min(2000, Number(game.settings.get(MODULE_ID, "portraitBlurSpeed")) || 400));

    root.style.setProperty("--ginzzzu-blur-strength-value", `${blurStrength}px`);
    root.style.setProperty("--ginzzzu-blur-speed-value", `${blurSpeed}ms`);
    root.classList.add("ginzzzu-portrait-blur-active");
  }

  function removeBlur() {
    const root = getDomHud();
    if (!root) return;
    if (isPortraitUiHidden(root)) {
      clearPortraitBlur(root);
      return;
    }

    // Check if there are any active portraits left
    const activePortraits = getActivePortraits();
    if (activePortraits.length > 0) {
      // Still have portraits, keep blur
      return;
    }

    // Cancel any pending removal timeout to avoid conflicts
    if (_blurRemovalTimeout !== null) {
      clearTimeout(_blurRemovalTimeout);
      _blurRemovalTimeout = null;
    }

    // Smoothly transition blur back to 0px
    root.style.setProperty("--ginzzzu-blur-strength-value", "0px");
    
    // Remove class after transition completes to reset everything
    const blurSpeed = Math.max(100, Math.min(2000, Number(game.settings.get(MODULE_ID, "portraitBlurSpeed")) || 400));
    _blurRemovalTimeout = setTimeout(() => {
      root.classList.remove("ginzzzu-portrait-blur-active");
      root.style.removeProperty("--ginzzzu-blur-strength-value");
      root.style.removeProperty("--ginzzzu-blur-speed-value");
      _blurRemovalTimeout = null;
    }, blurSpeed);
  }

  async function changePortraitEmotion(ev, actorOrDoc) {
    const actor = actorOrDoc;
    if (!actor) return;

    // Build list of options: none, standard emotions, custom emotions
    const customEmotions = foundry.utils.getProperty(actor, FLAG_CUSTOM_EMOTIONS) || [];
    const current = foundry.utils.getProperty(actor, FLAG_PORTRAIT_EMOTION) ?? "none";

    const escape = (s) => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

    const options = [];
    // None first
    options.push({ value: "none", label: `${escape(EMOTIONS.none.emoji || "")} ${escape(EMOTIONS.none.label)}`.trim() });

    // Show standard emotions only if actor allows it (flag defaults to true)
    const showStandard = (() => {
      try {
        const raw = foundry.utils.getProperty(actor, FLAG_SHOW_STANDARD_EMOTIONS);
        return raw !== false;
      } catch {
        return true;
      }
    })();

    if (showStandard) {
      for (const [key, preset] of Object.entries(EMOTIONS)) {
        if (key === "none") continue;
        const localized = (function() {
          try { return game.i18n.localize(`GINZZZUPORTRAITS.PortraitToolbar.${preset.label}`) || preset.label; } catch { return preset.label; }
        })();
        options.push({ value: key, label: `${escape(preset.emoji || "")}${preset.emoji ? ' ' : ''}${escape(localized)}` });
      }
    }
    if (Array.isArray(customEmotions) && customEmotions.length) {
      customEmotions.forEach((c, idx) => {
        const key = `custom_${idx}`;
        const name = c.displayName || c.name || (`Custom ${idx+1}`);
        options.push({ value: key, label: `${escape(c.emoji || '•')} ${escape(name)}` });
      });
    }

    const html = `<div class="form-group"><label>${escape(game.i18n.localize('GINZZZUPORTRAITS.changePortraitEmotion') || 'Change emotion')}</label><select id="threeo-change-emo-select" style="width:100%">${options.map(o => `<option value="${o.value}" ${String(o.value) === String(current) ? 'selected' : ''}>${o.label}</option>`).join('')}</select></div>`;

    new Dialog({
      title: game.i18n.localize('GINZZZUPORTRAITS.changePortraitEmotion') || 'Change emotion',
      content: html,
      buttons: {
        ok: {
          icon: '<i class="fas fa-save"></i>',
          label: game.i18n.localize('GINZZZUPORTRAITS.PortraitConfig.save') || 'Save',
          callback: async (dlgHtml) => {
            try {
              const val = dlgHtml.find('#threeo-change-emo-select').val();
              const updateData = {};
              if (!val || val === 'none') {
                updateData[FLAG_PORTRAIT_EMOTION] = null;
                updateData[FLAG_EMOTION_HEIGHT_MULTIPLIER] = null;
              } else if (String(val).startsWith('custom_')) {
                const idx = Number(String(val).split('_')[1] || 0);
                const custom = (Array.isArray(customEmotions) && customEmotions[idx]) ? customEmotions[idx] : null;
                const h = custom && typeof custom.heightMultiplier === 'number' ? custom.heightMultiplier : 1;
                updateData[FLAG_PORTRAIT_EMOTION] = val;
                updateData[FLAG_EMOTION_HEIGHT_MULTIPLIER] = h;
              } else {
                updateData[FLAG_PORTRAIT_EMOTION] = val;
                updateData[FLAG_EMOTION_HEIGHT_MULTIPLIER] = 1;
              }

              await actor.update(updateData);
            } catch (e) {
              console.error('[GinzzzuPortraits] failed to change portrait emotion', e);
            }
          }
        },
        cancel: {
          label: game.i18n.localize('Cancel') || 'Cancel'
        }
      },
      default: 'ok'
    }).render(true);
  }

  // Экспорт
  globalThis.GinzzzuPortraits = {
  togglePortrait,
  configurePortrait,
  changePortraitEmotion,
  getActorDisplayName,
  preloadPortraitImage: (src) => {
    if (typeof src !== "string" || !src.trim()) return;
    _preloadImage(src.trim(), 10000).catch(() => {});
  },
  closeAllLocalPortraits,
  getActivePortraits,
  applyPortraitBreathing,
  refreshDisplayNames: refreshPortraitDisplayNames
  };



// === System-agnostic UI controls (directory + token HUD) ===

function registerGmActorUiHooks() {
  if (!game.user?.isGM) return;

Hooks.on("getActorContextOptions", async (app, menuItems) => {
  if (!game.user.isGM) {
    return;
  }
  const getActorData = /* @__PURE__ */ __name((target) => {
    return game.actors.get($(target).data("entry-id"));
  }, "getActorData");
  menuItems.splice(
    3,
    0,
    {
      name: "GINZZZUPORTRAITS.configurePortrait",
      condition: /* @__PURE__ */ __name((target) => {
        const actor = getActorData(target);
        return actor;
      }, "condition"),
      icon: '<i class="fas fa-user-edit"></i>',
      callback: /* @__PURE__ */ __name((target) => globalThis.GinzzzuPortraits.configurePortrait(null, getActorData(target)), "callback")
    }
  );

  menuItems.splice(
    4,
    0,
    {
      name: "GINZZZUPORTRAITS.changePortraitEmotion",
      condition: /* @__PURE__ */ __name((target) => {
        const actor = getActorData(target);
        return actor;
      }, "condition"),
      icon: '<i class="fas fa-exchange-alt"></i>',
      callback: /* @__PURE__ */ __name((target) => globalThis.GinzzzuPortraits.changePortraitEmotion(null, getActorData(target)), "callback")
    }
  );
  menuItems.splice(
    3,
    0,
    {
      name: "GINZZZUPORTRAITS.showCharacterPortrait",
      condition: /* @__PURE__ */ __name((target) => {
        const actor = getActorData(target);
        return actor && !globalThis.GinzzzuPortraits.getActivePortraits().includes(actor.id);
      }, "condition"),
      icon: '<i class="fas fa-theater-masks"></i>',
      callback: /* @__PURE__ */ __name((target) => globalThis.GinzzzuPortraits.togglePortrait(getActorData(target)), "callback")
    },
    {
      name: "GINZZZUPORTRAITS.hideCharacterPortrait",
      condition: /* @__PURE__ */ __name((target) => {
        const actor = getActorData(target);
        return actor && globalThis.GinzzzuPortraits.getActivePortraits().includes(actor.id);
      }, "condition"),
      icon: '<i class="fas fa-theater-masks"></i>',
      callback: /* @__PURE__ */ __name((target) => globalThis.GinzzzuPortraits.togglePortrait(getActorData(target)), "callback")
    }
  );
});


Hooks.on("getActorSheetHeaderButtons", (app, buttons) => {
    if (!game.user.isGM) {
        return;
    }

    let theatreButtons = [];
    if (app.document.isOwner) {
        // Only prototype actors
        if (!app.document.token) {
            theatreButtons.push({
              action: "configure-theatre",
              label: "",
              class: "configure-theatre",
              icon: "fas fa-user-edit",
              onclick: (ev) => globalThis.GinzzzuPortraits.configurePortrait(ev, app.document.sheet)
            });
        }
        theatreButtons.push({
          action: "add-to-theatre-navbar",
          label: "",
          class: "add-to-theatre-navbar",
          icon: "fas fa-theater-masks",
          onclick: (ev) => globalThis.GinzzzuPortraits.togglePortrait(app.document)
        });

        // Change emotion button
        theatreButtons.push({
          action: "change-portrait-emotion",
          label: "",
          class: "change-portrait-emotion",
          icon: "fas fa-exchange-alt",
          onclick: (ev) => globalThis.GinzzzuPortraits.changePortraitEmotion(ev, app.document)
        });
    }
    buttons.unshift(...theatreButtons);
});

Hooks.on("getHeaderControlsDocumentSheetV2", (app, buttons) => {
  if (!game.user.isGM) {
    return;
  }
  
  let theatreButtons = [];
  if (app.document.isOwner && app.document.documentName === "Actor") {
    if (!app.document.token) {
      theatreButtons.push({
        action: "configure-theatre",
        label: "GINZZZUPORTRAITS.configurePortrait",
        class: "configure-theatre",
        icon: "fas fa-user-edit",
        onClick: /* @__PURE__ */ __name(async (ev) => globalThis.GinzzzuPortraits.configurePortrait(ev, app.document.sheet), "onClick")
      });
    }
    theatreButtons.push({
      action: "add-to-theatre-navbar",
      label: "GINZZZUPORTRAITS.toggleCharacterPortrait",
      class: "add-to-theatre-navbar",
      icon: "fas fa-theater-masks",
      onClick: /* @__PURE__ */ __name(async (ev) => {
        await globalThis.GinzzzuPortraits.togglePortrait(app.document);
      }, "onClick")
    });

    // Change emotion button
    theatreButtons.push({
      action: "change-portrait-emotion",
      label: "GINZZZUPORTRAITS.changePortraitEmotion",
      class: "change-portrait-emotion",
      icon: "fas fa-exchange-alt",
      onClick: /* @__PURE__ */ __name(async (ev) => globalThis.GinzzzuPortraits.changePortraitEmotion(ev, app.document), "onClick")
    });
  }
  buttons.unshift(...theatreButtons);
});
}

Hooks.once("setup", registerGmActorUiHooks);

function normalizePortraitSequence(sequence) {
  if (!Array.isArray(sequence)) return [];

  const seen = new Set();
  const normalized = [];

  for (const actorId of sequence) {
    const id = String(actorId || "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    normalized.push(id);
  }

  return normalized;
}

function getSharedPortraitSequence() {
  try {
    return normalizePortraitSequence(canvas?.scene?.getFlag?.(MODULE_ID, "portraitSequence") || []);
  } catch (e) {
    return [];
  }
}

function getCurrentPortraitSequence() {
  const root = getDomHud();
  if (!root) return [];

  const rail = getPortraitRail(root);
  const imgs = Array.from(rail.querySelectorAll("img.ginzzzu-portrait"));

  return normalizePortraitSequence(imgs.map(img => img.dataset.actorId).filter(Boolean));
}

function getShownPortraitActorIds() {
  const ids = [];

  try {
    for (const actor of game.actors ?? []) {
      if (foundry.utils.getProperty(actor, FLAG_PORTRAIT_SHOWN)) ids.push(actor.id);
    }
  } catch (e) {}

  return normalizePortraitSequence(ids);
}

function sanitizeSharedPortraitSequence(sequence) {
  const current = getCurrentPortraitSequence();
  const allowedIds = new Set([...getShownPortraitActorIds(), ...current]);
  const sanitized = normalizePortraitSequence(sequence).filter(actorId => allowedIds.has(actorId));

  for (const actorId of current) {
    if (!sanitized.includes(actorId)) sanitized.push(actorId);
  }

  return sanitized;
}

function applySharedPortraitSequence(sequence = getSharedPortraitSequence(), {
  animate = true,
  promoteActorId = null
} = {}) {
  const normalized = normalizePortraitSequence(sequence);

  const root = getDomHud();
  if (!root || !normalized.length) return false;

  if (activePortraitDrag) {
    pendingSharedPortraitSequence = normalized;
    return false;
  }

  const rail = getPortraitRail(root);
  if (!rail) return false;

  const wrappers = Array.from(rail.querySelectorAll(".ginzzzu-portrait-wrapper"));
  if (!wrappers.length) return false;

  const byActorId = new Map(wrappers.map(wrapper => [wrapper.dataset.actorId, wrapper]));
  const ordered = normalized
    .map(actorId => byActorId.get(actorId))
    .filter(Boolean);

  const orderedSet = new Set(ordered);
  for (const wrapper of wrappers) {
    if (!orderedSet.has(wrapper)) ordered.push(wrapper);
  }

  const changed = ordered.some((wrapper, index) => wrappers[index] !== wrapper);
  if (!changed) {
    const pendingSwapStates = preparePendingRemoteSwapDragsForSequence(ordered);
    finishPendingRemoteSwapDragsAfterSequence(pendingSwapStates);
    applyPortraitLayerOrder({ root, promoteActorId });
    scheduleNamePositionsUpdate();
    return false;
  }

  const firstRects = animate ? collectFirstRects() : null;
  const pendingSwapStates = preparePendingRemoteSwapDragsForSequence(ordered);
  for (const wrapper of ordered) {
    rail.appendChild(wrapper);
  }

  if (animate) relayoutDomHud(firstRects);
  else relayoutDomHud();

  finishPendingRemoteSwapDragsAfterSequence(pendingSwapStates);
  if (promoteActorId) applyPortraitLayerOrder({ root, promoteActorId });

  scheduleNamePositionsUpdate();
  return true;
}

function setSharedPortraitSequence(sequence, {
  applyLocal = false,
  movedActorId = null,
  userId = game.user?.id,
  skipPermissionCheck = false
} = {}) {
  if (!skipPermissionCheck && movedActorId && !canUserReorderPortrait(movedActorId, userId)) return;

  const sanitized = sanitizeSharedPortraitSequence(sequence);
  const serialized = JSON.stringify(sanitized);

  if (applyLocal) {
    applySharedPortraitSequence(sanitized, { animate: true, promoteActorId: movedActorId });
  }

  if (!game.user?.isGM) {
    try {
      game.socket?.emit?.(`module.${MODULE_ID}`, {
        type: "reorderPortraits",
        actorId: movedActorId,
        userId: game.user?.id,
        sceneId: canvas?.scene?.id,
        sequence: sanitized
      });
    } catch (e) {
      console.error("[threeO-portraits] reorder socket emit failed:", e);
    }
    return;
  }

  const scene = canvas?.scene;
  if (!scene) return;

  const currentSerialized = JSON.stringify(getSharedPortraitSequence());
  if (serialized === currentSerialized) return;

  scene.update({ [`flags.${MODULE_ID}.portraitSequence`]: sanitized }).catch(e => {
    console.error("[threeO-portraits] setSharedPortraitSequence error:", e);
  });
}

function setSyncedPortraitManualTransform(actorId, transform, {
  applyLocal = false,
  userId = game.user?.id,
  skipPermissionCheck = false,
  animate = false,
  zIndex = null
} = {}) {
  const id = String(actorId || "").trim();
  if (!id) return;
  if (!skipPermissionCheck && !canUserReorderPortrait(id, userId)) return;

  const normalized = normalizePortraitManualTransform(transform);

  if (applyLocal) {
    if (Number.isFinite(Number(zIndex))) setPortraitManualZIndex(id, Number(zIndex));
    applyPortraitManualTransform(id, normalized, { animate });
  }

  try {
    game.socket?.emit?.(`module.${MODULE_ID}`, {
      type: "portraitManualTransform",
      actorId: id,
      userId: game.user?.id,
      sceneId: canvas?.scene?.id,
      pose: encodePortraitPose(normalized, localViewport()),
      animate: !!animate,
      zIndex: Number.isFinite(Number(zIndex)) ? Number(zIndex) : null
    });
  } catch (e) {
    console.error("[threeO-portraits] portrait transform socket emit failed:", e);
  }
}

Hooks.once("ready", () => {
  requestAnimationFrame(() => applySharedPortraitSequence(getSharedPortraitSequence(), { animate: false }));
});

})();
