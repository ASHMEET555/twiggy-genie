export const ETA_SPEED_KMH = 25;
export const ETA_ROAD_FACTOR = 1.25;
export const EARTH_RADIUS_KM = 6371;

export type Coordinates = {
  lat: number;
  lng: number;
};

function toRadians(value: number): number {
  return (value * Math.PI) / 180;
}

export function haversineKm(from: Coordinates, to: Coordinates): number {
  const dLat = toRadians(to.lat - from.lat);
  const dLng = toRadians(to.lng - from.lng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(from.lat)) *
      Math.cos(toRadians(to.lat)) *
      Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))));
}

export function travelMinutes(from: Coordinates, to: Coordinates): number {
  return Math.ceil((haversineKm(from, to) * ETA_ROAD_FACTOR * 60) / ETA_SPEED_KMH);
}

export function dishEtaMinutes(
  prepMinutes: number,
  from: Coordinates,
  to: Coordinates,
): number {
  return prepMinutes + travelMinutes(from, to);
}

export function meanCoordinates(points: Coordinates[]): Coordinates {
  const lat = points.reduce((sum, point) => sum + point.lat, 0) / points.length;
  const lng = points.reduce((sum, point) => sum + point.lng, 0) / points.length;
  return {
    lat: Number(lat.toFixed(5)),
    lng: Number(lng.toFixed(5)),
  };
}
