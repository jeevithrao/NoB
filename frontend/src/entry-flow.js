// Keep the branded splash separate from account/session routing.
// Signed-out visitors always have access to the original introduction.
export function afterSplash({ live, signedIn, consentRequired, replay = false }) {
  if (!live || !signedIn || replay) return 'about'
  return consentRequired ? 'consent' : 'home'
}

export function afterIntro({ live, signedIn }) {
  return live && signedIn ? 'home' : 'welcome'
}
