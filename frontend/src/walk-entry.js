// The purchase API and package authorization remain the source of truth.
// Only actual public walks and current-account bookings get an active CTA.
export const purchaseLabel = walk => walk.testWalk ? 'Dummy buy' : walk.free === true || walk.price === 'Free' ? 'Get free walk' : 'Buy walk'

export function walkEntryAction({ walk, live, signedIn, upcoming = [], past = [], justPurchased = false }) {
  if (walk.previewOnly) return 'unavailable'
  if (walk.testWalk) return justPurchased ? 'start' : 'buy'
  if (!live || !signedIn) return 'buy'
  const booking = upcoming.find(b => b.tourId === walk.id)
  if (booking?.deviceStatus === 'other_device') return 'bookings'
  if (booking?.walkStatus === 'in_progress') return 'resume'
  if (booking || justPurchased) return 'start'
  if (past.some(b => b.tourId === walk.id && b.walkStatus === 'completed')) return 'passport'
  return 'buy'
}
