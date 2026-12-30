/** Canonical straight-line great-circle distance in metres.
 * Coordinates are WGS84 decimal degrees, ordered latitude, longitude.
 * Invalid coordinates produce NaN so they can never trigger an arrival.
 */
export function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  if (![lat1, lng1, lat2, lng2].every(Number.isFinite) ||
      Math.abs(lat1) > 90 || Math.abs(lat2) > 90 ||
      Math.abs(lng1) > 180 || Math.abs(lng2) > 180) return NaN;
  const toRad = (degrees: number) => degrees * Math.PI / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  // Floating point rounding near antipodal locations can push h above one.
  const a = Math.max(0, Math.min(1, h));
  return 2 * 6371000 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
