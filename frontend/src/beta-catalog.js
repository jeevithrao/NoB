// Public discovery only. Keep the complete hydrated catalogue available for
// existing purchases and walk sessions; never delete or unpublish tours here.
// These editorial windows are recommendations, not verified venue hours.
export const BETA_WALKS = [
  {
    slug: 'malleshwaram', name: 'Malleshwaram', icon: '🌸', bg: '#DCE7DD', theme: 'Heritage',
    overview: 'Discover the rhythm of old Bengaluru through Malleshwaram’s heritage, everyday neighbourhood traditions and lively street culture. A self-guided audio experience invites you to slow down, notice the details and connect with the character of this neighbourhood.',
    windows: ['7:00–11:00 AM', '4:30–7:00 PM'],
    timingNote: 'Suggested windows for a comfortable walk; allow time to finish before the window ends. Venue access and timings are not yet verified.',
  },
  {
    slug: 'basavanagudi', name: 'Basavanagudi', icon: '📚', bg: '#8EB0A5', theme: 'Culture',
    overview: 'Experience the cultural and spiritual character of Basavanagudi through its traditional streets, local life and temple heritage. Follow an audio-led story at your own pace and discover the quieter details of this beloved Bengaluru neighbourhood.',
    windows: ['7:00 AM–12:00 PM', '6:00–8:00 PM'],
    timingNote: 'Morning and evening are recommended for this temple-focused walk; finish before noon or by 8 PM. Individual temple opening hours and access must be confirmed before visiting.',
  },
  {
    slug: 'rt-nagar', name: 'RT Nagar', icon: '🚶', bg: '#DCE7DD', theme: '',
    overview: 'An audio-led exploration of RT Nagar is being prepared. The final story, route and practical details will be shared when the walk is ready.',
    windows: ['7:00–10:00 AM', '4:00–6:00 PM'],
    timingNote: 'Provisional suggestions only. The final route, opening hours and walking windows have not been confirmed.',
  },
]

const key = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '')
const canonical = value => key(value) === 'malleswaram' ? 'malleshwaram' : key(value)
export const betaProfile = slug => BETA_WALKS.find(item => canonical(item.slug) === canonical(slug))
const same = (a, b) => canonical(a) === canonical(b)
const rank = slug => { const n=BETA_WALKS.findIndex(item=>same(item.slug,slug)); return n<0?BETA_WALKS.length:n }

// Explicitly allow one public walk per approved neighbourhood. Use actual IDs
// when available; preview IDs are presentation-only and cannot be purchased.
export function betaWalks(catalogue = [], live = false) {
  if (live) return [...catalogue].sort((a,b)=>rank(a.neighbourhood)-rank(b.neighbourhood))
  return BETA_WALKS.map(item => {
    const actual = catalogue.find(w => same(w.neighbourhood || w.tag, item.slug))
    const presentation = {
      t: item.name, tag: item.name, overview: item.overview,
      recommendedWindows: item.windows, timingNote: item.timingNote,
    }
    if (actual) return {...actual, ...presentation, previewOnly: false}
    return {
      id: 'preview:' + item.slug, ...presentation, neighbourhood: item.slug,
      icon: item.icon, bg: item.bg, theme: item.theme, previewOnly: true,
      meta: 'Coming soon', price: '', stars: '', rating: '', reviewCount: 0,
      duration: '', distance: '', start: '', difficulty: '', language: '',
      stops: [], included: [], tags: [],
    }
  })
}

// Promote Basavanagudi only in the Home featured stack. Preserve catalogue order
// elsewhere, and never fabricate or change the availability of a live walk.
export function featuredWalks(catalogue = [], live = false) {
  const items = betaWalks(catalogue, live)
  const isBasavanagudi = w => same(w.neighbourhood || w.tag, 'basavanagudi')
  return [...items.filter(isBasavanagudi), ...items.filter(w => !isBasavanagudi(w))]
}

export function betaNeighbourhoods(neighbourhoods = [], catalogue = [], live = false) {
  if (live) return neighbourhoods.filter(n=>catalogue.some(w=>same(w.neighbourhood,n.slug))).sort((a,b)=>rank(a.slug)-rank(b.slug)).map(n=>{
    const items=catalogue.filter(w=>same(w.neighbourhood,n.slug))
    const available=items.filter(w=>!w.previewOnly).length
    return {...n,tagline:available?available+' walk'+(available===1?'':'s')+' available':'Coming soon'}
  })
  const publicWalks = betaWalks(catalogue)
  return BETA_WALKS.map((item, index) => {
    const n = neighbourhoods.find(h => same(h.slug || h.name, item.slug))
    return {
      ...n, slug: n?.slug || item.slug, name: item.name, bg: n?.bg || item.bg,
      emoji: n?.emoji || item.icon,
      tagline: publicWalks[index].previewOnly ? 'Coming soon' : '1 walk available',
      description: n?.description || item.overview,
    }
  })
}

// Preserve all real booking/history data; filter only promotional reviews.
export function betaReviews(reviews = [], catalogue = [], live = false) {
  const ids = new Set(betaWalks(catalogue,live).filter(w => !w.previewOnly).map(w => w.id))
  return reviews.filter(r => ids.has(r.walkId))
}
