// Only a confirmed first neighbourhood award may trigger the live celebration.
// The prototype remains demonstrable without creating any backend stamp.
export function shouldCelebrateStamp({ live, walk, summary }) {
  if (!walk?.neighbourhood || walk.previewOnly || walk.testWalk) return false
  if (!live) return true
  return !!summary && walk.id != null && summary.tour_id === walk.id && summary.completed === true &&
    summary.stamp_earned === true && !summary.offline
}

export const STAMP_CELEBRATION_MS = 2700
