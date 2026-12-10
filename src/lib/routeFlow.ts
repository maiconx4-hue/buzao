export type ScreenPoint = { x: number; y: number };
export type ScreenSegment = { a: ScreenPoint; b: ScreenPoint; start: number; length: number };

/** Bus tracking overrides balloon selection without changing GPS or scoring. */
export function routePresentation(sharing: boolean, followId: string | null | undefined, balloonRouteId: string | null | undefined) {
  const cleanMap = sharing || Boolean(followId);
  return { cleanMap, flowRouteId: cleanMap ? null : balloonRouteId ?? null };
}

/** Only an explicitly selected/followed line shows flow at street-level zoom. */
export function shouldShowRouteFlow(activeRouteId: string | null | undefined, zoom: number, sharing = false) {
  return !sharing && Boolean(activeRouteId) && Number.isFinite(zoom) && zoom >= 14;
}

/** Nearby balloons are references, not duplicates of the active line's fixed name. */
export function shouldShowRouteLabel(routeId: string, activeRouteId: string | null | undefined, nearbyRouteIds: readonly string[], sharing = false) {
  return !sharing && routeId !== activeRouteId && nearbyRouteIds.includes(routeId);
}

/** Screen-space lengths keep arrow spacing stable at every zoom. Input order is travel order. */
export function measureRoute(points: ScreenPoint[]) {
  const segments: ScreenSegment[] = [];
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (!a || !b) continue;
    const size = Math.hypot(b.x - a.x, b.y - a.y);
    if (!Number.isFinite(size) || size === 0) continue;
    segments.push({ a, b, start: length, length: size });
    length += size;
  }
  return { segments, length };
}

export function pointAlongRoute(segments: ScreenSegment[], distance: number) {
  const segment = segments.find((s) => distance >= s.start && distance <= s.start + s.length);
  if (!segment) return null;
  const t = (distance - segment.start) / segment.length;
  return {
    x: segment.a.x + (segment.b.x - segment.a.x) * t,
    y: segment.a.y + (segment.b.y - segment.a.y) * t,
    angle: Math.atan2(segment.b.y - segment.a.y, segment.b.x - segment.a.x) * 180 / Math.PI,
  };
}

/** Clip without losing travel distance, so animation never resets at the viewport edge. */
export function visibleRouteSegments(segments: ScreenSegment[], box: { left: number; top: number; right: number; bottom: number }) {
  const visible: ScreenSegment[] = [];
  if (box.left > box.right || box.top > box.bottom) return visible;
  for (const s of segments) {
    let lo = 0;
    let hi = 1;
    const dx = s.b.x - s.a.x;
    const dy = s.b.y - s.a.y;
    for (const [p, q] of [[-dx, s.a.x - box.left], [dx, box.right - s.a.x], [-dy, s.a.y - box.top], [dy, box.bottom - s.a.y]]) {
      if (p == null || q == null) continue;
      if (p === 0) { if (q < 0) hi = -1; }
      else if (p < 0) lo = Math.max(lo, q / p);
      else hi = Math.min(hi, q / p);
    }
    if (lo > hi) continue;
    visible.push({ a: { x: s.a.x + dx * lo, y: s.a.y + dy * lo },
      b: { x: s.a.x + dx * hi, y: s.a.y + dy * hi },
      start: s.start + lo * s.length, length: (hi - lo) * s.length });
  }
  return visible;
}

/** Find visible points even when both endpoints of a long segment are offscreen. */
export function routeLabelCandidates(segments: ScreenSegment[], box: { left: number; top: number; right: number; bottom: number }) {
  const candidates = visibleRouteSegments(segments, box).flatMap((s) => [0.5, 0.25, 0.75].map((t) => ({
    x: s.a.x + (s.b.x - s.a.x) * t, y: s.a.y + (s.b.y - s.a.y) * t,
  })));
  const cx = (box.left + box.right) / 2;
  const cy = (box.top + box.bottom) / 2;
  return candidates.sort((a, b) => Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy));
}