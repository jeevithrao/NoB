// Original, small line illustrations for the neighbourhood passport.
import { Flower2, TreeDeciduous, Landmark, Coffee, House, Theater, Building2, Church, Castle, Cog, MapPin } from 'lucide-react'

const marks = {
  'malleshwaram': Flower2,
  'cubbon-park': TreeDeciduous,
  'rt-nagar': House,
  'mg-road': Landmark,
  'shivajinagar': Landmark,
  'jayanagar': House,
  'indiranagar': Coffee,
  'koramangala': Theater,
  'whitefield': Building2,
  'yelahanka': Castle,
  'rajajinagar': Cog,
  'fraser-town': Church,
}

export default function StampMark({ slug }) {
  if (slug === 'basavanagudi') return (
    <svg className="stamp-mark" viewBox="0 0 48 40" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 30h36M2 34h44M12 27c-1.5-5 1-9 6-11 3-3 6-6 10-3l4 2 5-1 4 3-1 5-5 2-5-2-2 5H12Z" fill="currentColor" fillOpacity=".08" />
      <path d="M34 15c-1-3 0-5 2-7 1 3 1 5 0 6m2 0c3-1 4-3 4-6 2 2 2 5 0 7M15 27c4 0 7-2 9-4m-3 4h13m-22-1c-5 1-7-2-5-5m21-8c0 5 1 7 5 9m-8-11c-1-3-3-5-5-5" />
      <circle cx="38" cy="18" r="0.8" fill="currentColor" stroke="none" />
    </svg>
  )
  const Mark = marks[slug] || MapPin
  return <Mark className="stamp-mark" strokeWidth={1.45} aria-hidden="true" />
}
