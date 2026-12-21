// Cache untransformed flex anchors when the local row changes. Drag events
// then need no layout reads, regardless of tilt, mirroring or breathing.
export function portraitSlots({ widths, gap, offsets, centerX, centerY, bottom, viewport, heights, multipliers }) {
  const total = widths.reduce((sum, width) => sum + width, 0) + gap * Math.max(0, widths.length - 1);
  const { left, railWidth, leftPadding, rightPadding, top } = offsets;
  let x = left + centerX + (railWidth + leftPadding - rightPadding - total) / 2;
  const floor = viewport.height - offsets.bottom;
  const y = centerY + (bottom ? floor : (top + floor) / 2);
  return widths.map((width, i) => {
    // Use the actual pixel-snapped height. Character and emotion multipliers
    // should still take effect when the art changes after a drag.
    const height = multipliers[i] > 0 ? heights[i] / multipliers[i] / viewport.height : 0;
    const slot = { x: x + width / 2, y, height };
    x += width + gap;
    return slot;
  });
}

// Share the anchor of the moved portrait, independent of each client's slot.
// Keep the row fit separate from zoom so picking up a remote portrait doesn't
// clamp its displayed size to the local wheel limits.
export function encodePortraitPose({ x, y, tilt, scale, fit = 1 }, viewport, slot) {
  return {
    x: (slot.x + x) / viewport.width, y: (slot.y + y) / viewport.height,
    height: slot.height * fit, tilt, scale
  };
}

export function validPortraitPose(pose) {
  return !!pose && [pose.x, pose.y, pose.height, pose.tilt, pose.scale].every(Number.isFinite)
    && pose.height >= 0 && pose.height <= 3 && pose.scale >= 0.1 && pose.scale <= 4
    && Math.abs(pose.tilt) <= 180;
}

export function decodePortraitPose(pose, viewport, slot) {
  if (!slot || !validPortraitPose(pose)) return null;
  const x = pose.x * viewport.width - slot.x, y = pose.y * viewport.height - slot.y;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const fit = slot.height > 0 && pose.height > 0 ? pose.height / slot.height : 1;
  return { x, y, tilt: pose.tilt, scale: pose.scale, fit };
}
