import { haversine, isLatLngArray, snapToPath, type LatLng } from "@/lib/geo";

export const NEARBY_ROUTE_RADIUS_M = 300;

/** Public route geometry only; never uses a passenger's sharing history. */
export function findNearbyRoutes<T extends { id: string; geometry: unknown }>(
  routes: T[],
  position: LatLng,
) {
  return routes.flatMap((route) => {
    const path = route.geometry;
    if (!isLatLngArray(path) || path.length < 2 ||
      !path.every((point) => point.every(Number.isFinite)) ||
      !position.every(Number.isFinite)) return [];
    const distance = haversine(position, snapToPath(position, path));
    return distance <= NEARBY_ROUTE_RADIUS_M ? [{ route, distance }] : [];
  }).sort((a, b) => a.distance - b.distance).map(({ route }) => route);
}