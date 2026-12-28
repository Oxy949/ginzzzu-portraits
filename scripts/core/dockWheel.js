// Handle wheel input once, in capture phase, before Foundry's canvas handlers.
export function attachDockWheelScrolling(root, { canCycleEmotion, cycleEmotion } = {}) {
  const players = root.querySelector(".players");
  const favorites = root.querySelector(".npc-favs");
  const rail = root.querySelector(".npcs .rail");
  const emotionWheelState = new Map();
  root.addEventListener("wheel", event => {
    const card = event.shiftKey && event.target?.closest?.(".item[data-actor-id]");
    if (card && root.contains(card) && canCycleEmotion?.(card.dataset.actorId)) {
      let delta = event.deltaY || event.deltaX;
      if (event.deltaMode === 1) delta *= 16;
      else if (event.deltaMode === 2) delta *= window.innerHeight;
      if (!delta) return;
      event.preventDefault();
      event.stopPropagation();

      const actorId = card.dataset.actorId;
      const state = emotionWheelState.get(actorId) || { accumulated: 0, lastStep: 0, lastEvent: 0 };
      const now = Date.now();
      if (now - state.lastEvent > 400) state.accumulated = 0;
      state.lastEvent = now;
      emotionWheelState.set(actorId, state);
      if (now - state.lastStep < 180) return;
      state.accumulated += delta;
      if (Math.abs(state.accumulated) >= 40) {
        state.accumulated = 0;
        state.lastStep = now;
        cycleEmotion?.(actorId, Math.sign(delta));
      }
      return;
    }

    const verticalTarget = [players, favorites].find(element => element?.contains(event.target));
    const target = verticalTarget || rail;
    if (!target) return;
    const property = verticalTarget ? "scrollTop" : "scrollLeft";
    let delta = verticalTarget ? event.deltaY : (event.deltaX || event.deltaY);
    if (event.deltaMode === 1) delta *= 16;
    else if (event.deltaMode === 2) delta *= window.innerHeight;
    if (!delta) return;
    event.preventDefault();
    event.stopPropagation();
    target[property] += delta;
  }, { passive: false, capture: true });
}
