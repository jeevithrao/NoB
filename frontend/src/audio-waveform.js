// Decorative waveform bars, shared by preview and stop players. Playback
// progress is derived from the actual media clock (or explicit demo clock).
export const WAVE_HEIGHTS = Object.freeze([
  7, 12, 20, 29, 18, 10, 16, 27, 36, 23, 13, 8,
  15, 25, 34, 41, 29, 17, 11, 22, 32, 24, 14, 8,
  13, 24, 38, 31, 19, 10, 17, 29, 40, 28, 15, 9,
  20, 33, 25, 14, 22, 36, 25, 16, 9, 14, 8, 5,
])

export function playbackPosition(current, duration) {
  const total = Number.isFinite(duration) && duration > 0 ? duration : 0
  const elapsed = Number.isFinite(current) ? Math.max(0, Math.min(total, current)) : 0
  return { total, elapsed, progress: total ? elapsed / total : 0 }
}

export function barFill(progress, index) {
  const position = Number.isFinite(progress) ? progress : 0
  return Math.max(0, Math.min(100, (position * WAVE_HEIGHTS.length - index) * 100))
}
