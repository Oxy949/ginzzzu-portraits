// Manual offsets are relative to the viewport, never to a rotated bounding box.
// Tilt and scale are absolute so successive drags do not accumulate rounding errors.
export function encodePortraitPose({ x, y, tilt, scale }, { width, height }) {
  return { x: x / width, y: y / height, tilt, scale };
}

export function decodePortraitPose(pose, { width, height }) {
  if (!pose || ![pose.x, pose.y, pose.tilt, pose.scale].every(Number.isFinite)
      || pose.scale <= 0 || pose.scale > 4 || Math.abs(pose.tilt) > 180) return null;
  const x = pose.x * width, y = pose.y * height;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y, tilt: pose.tilt, scale: pose.scale };
}

export function validPortraitViewport(view) {
  return view && [view.width, view.height, view.sidebarWidth, view.dpr, view.portraitHeight].every(Number.isFinite)
    && view.width > 0 && view.height > 0 && view.width <= 65536 && view.height <= 65536
    && view.sidebarWidth >= 0 && view.sidebarWidth <= view.width
    && view.dpr > 0 && view.dpr <= 16 && view.portraitHeight >= 0 && view.portraitHeight <= 2;
}

// Project horizontal slots and vertical distances independently. Artwork still
// uses height: 100% and width: auto, so different aspect ratios never stretch it.
export function projectPortraitOffsets(offsets, sx, sy) {
  return {
    left: offsets.left * sx, railWidth: offsets.railWidth * sx,
    leftPadding: offsets.leftPadding * sx, rightPadding: offsets.rightPadding * sx,
    top: offsets.top * sy, bottom: offsets.bottom * sy
  };
}
