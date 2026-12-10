// Draft metadata only. All persistence is explicit; publishing is not an editor operation.
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function draftFields(tour = {}) {
  const p = tour.price_paise
  return {
    name: tour.name ?? '', city: tour.city ?? 'Bangalore', description: tour.description ?? '',
    price: Number.isSafeInteger(p) && p >= 0 ? `${Math.floor(p / 100)}.${String(p % 100).padStart(2, '0')}` : '',
    is_free: tour.is_free === true, duration_min: String(tour.duration_min ?? ''), distance_km: String(tour.distance_km ?? ''),
    theme: tour.theme ?? '', difficulty: tour.difficulty ?? '', start_point: tour.start_point ?? '',
    neighbourhood_id: tour.neighbourhood_id ?? '', is_featured: tour.is_featured === true,
  }
}
function bounded(value, name, max, required = false) {
  const v = String(value ?? '').trim()
  if (required && !v) throw Error(`${name} is required.`)
  if (v.length > max) throw Error(`${name} must be ${max} characters or fewer.`)
  return v || null
}
export function parsePaise(value) {
  const s = String(value ?? '').trim()
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(s)) throw Error('Enter a valid price in rupees (up to two decimal places).')
  const [whole, fraction = ''] = s.split('.')
  const paise = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  if (!Number.isSafeInteger(paise) || paise > 2147483647) throw Error('Price exceeds the supported limit.')
  return paise
}
export function validateDraft(form) {
  const name = bounded(form.name, 'Walk name', 255, true)
  const city = bounded(form.city, 'City', 100, true)
  const is_free = form.is_free === true
  const price_paise = is_free ? 0 : parsePaise(form.price)
  if (!is_free && price_paise === 0) throw Error('Enter a positive price or choose Free walk.')
  const minutes = String(form.duration_min ?? '').trim()
  if (minutes && (!/^\d{1,4}$/.test(minutes) || +minutes < 1 || +minutes > 1440)) throw Error('Duration must be 1–1440 whole minutes.')
  const distance = String(form.distance_km ?? '').trim()
  if (distance && (!/^\d{1,3}(?:\.\d{1,2})?$/.test(distance) || +distance <= 0 || +distance > 999.99)) throw Error('Distance must be greater than 0 and at most 999.99 km.')
  const difficulty = form.difficulty || null
  if (difficulty && !['Easy', 'Moderate', 'Hard'].includes(difficulty)) throw Error('Choose a valid difficulty.')
  const neighbourhood_id = form.neighbourhood_id || null
  if (neighbourhood_id && !UUID.test(neighbourhood_id)) throw Error('Choose a valid neighbourhood.')
  return { name, city, description: bounded(form.description, 'Description', 10000), price_paise, is_free,
    duration_min: minutes ? Number(minutes) : null, distance_km: distance ? Number(distance) : null,
    theme: bounded(form.theme, 'Theme', 50), difficulty, start_point: bounded(form.start_point, 'Start point', 255),
    neighbourhood_id, is_featured: form.is_featured === true }
}
