// Photos for each place.
// Order of lookup for every photo slot:
//   1. your own file in public/images/  (<slug>.jpg, <slug>-1.jpg, <slug>-2.jpg, <slug>-3.jpg)
//   2. a URL you paste into REMOTE below, e.g. 'cubbon-park': 'https://…/photo.jpg'
//   3. the real photo from the place's Wikipedia article (loaded in the browser, no API key)
//   4. the original coloured emoji tile, if none of the above load
// Slots 0-3 map to the main photo + the 3 gallery photos on the walk detail page.
export const REMOTE = {}

// Locally bundled lead images are licensed Wikimedia Commons photographs.
export const LOCAL_PHOTO_CREDITS = {
  malleshwaram: {
    name: 'Malleshwaram', alt: 'Gopura at Kadu Malleshwara Temple, Malleshwaram',
    title: 'Kadu Malleshwara Temple.jpg',
    author: 'Mythic Society Inscriptions 3D Scanning Project',
    license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    source: 'https://commons.wikimedia.org/wiki/File:Kadu_Malleshwara_Temple.jpg',
  },
  basavanagudi: {
    name: 'Basavanagudi', alt: 'Sri Big Bull Temple, Basavanagudi',
    title: 'Sri Big Bull Temple, Basavangudi, Bengaluru, India.jpg',
    author: 'N. Vivekananthamoorthy',
    license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    source: 'https://commons.wikimedia.org/wiki/File:Sri_Big_Bull_Temple,_Basavangudi,_Bengaluru,_India.jpg',
  },
  'rt-nagar': {
    name: 'RT Nagar', alt: 'Aerial view of RT Nagar, TV Tower and Palace Ground',
    title: 'Aerial view of the TV Tower, RT Nagar and Palace Ground.jpg',
    author: 'Vinu Thomas',
    license: 'CC BY-SA 2.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/2.0/',
    source: 'https://commons.wikimedia.org/wiki/File:Aerial_view_of_the_TV_Tower,_RT_Nagar_and_Palace_Ground.jpg',
  },
}

// Wikipedia article titles whose lead photo is used for each slot (index = slot)
export const WIKI = {
  malleshwaram: ['Kadu_Malleshwara_Temple', 'Malleshwaram', 'Nandishwara_Teertha_Temple', 'Kadu_Malleshwara_Temple'],
  basavanagudi: ['Dodda_Basavana_Gudi', 'Basavanagudi', 'Dodda_Ganeshana_Gudi', 'Bugle_Rock'],
  'cubbon-park': ['Cubbon_Park', 'Attara_Kacheri', 'Government_Museum,_Bangalore', 'Cubbon_Park'],
  'mg-road': ["St._Mark's_Cathedral,_Bangalore", 'M_G_Road,_Bangalore', 'Cubbon_Park', 'Attara_Kacheri'],
}

const base = import.meta.env.BASE_URL
export const localPhoto = (slug, n = 0) => `${base}images/${slug}${n ? '-' + n : ''}.jpg`

const cache = new Map()
// Resolves to { big, small } image URLs for a Wikipedia article, or null
export function wikiImage(title) {
  if (!cache.has(title)) {
    const p = fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`)
      .then(r => (r.ok ? r.json() : null))
      .then(j => {
        const s = j && j.thumbnail && j.thumbnail.source
        return s ? { big: s.replace(/\/[0-9]+px-/, '/800px-'), small: s } : null
      })
      .catch(() => null)
    cache.set(title, p)
    // a failed lookup (offline, server error, no photo yet) is not remembered: the next attempt asks again
    p.then(v => { if (!v && cache.get(title) === p) cache.delete(title) })
  }
  return cache.get(title)
}

// Alt text for a photo slot: the Wikipedia article title it comes from
export const altFor = (slug, n = 0) => {
  if (n === 0 && LOCAL_PHOTO_CREDITS[slug]) return LOCAL_PHOTO_CREDITS[slug].alt
  const t = (WIKI[slug] || [])[n]
  return t ? t.replace(/_/g, ' ') : slug.replace(/-/g, ' ')
}
