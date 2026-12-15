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
    coming_soon: tour.coming_soon === true, windowsText: (tour.recommended_windows || []).join('\n'),
    timing_note: tour.timing_note ?? '', languagesText: (tour.languages || []).join(', '),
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
  const windows = String(form.windowsText || '').split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
  const languages = String(form.languagesText || '').split(',').map(s=>s.trim()).filter(Boolean)
  if (windows.length > 4 || windows.some(s=>s.length > 80)) throw Error('Enter up to four walking windows, one per line (80 characters each).')
  if (languages.length > 12 || languages.some(s=>s.length > 80)) throw Error('Enter up to twelve languages (80 characters each).')
  return { coming_soon: form.coming_soon === true, recommended_windows: windows, timing_note: bounded(form.timing_note, 'Timing note', 500), languages, name, city, description: bounded(form.description, 'Description', 10000), price_paise, is_free,
    duration_min: minutes ? Number(minutes) : null, distance_km: distance ? Number(distance) : null,
    theme: bounded(form.theme, 'Theme', 50), difficulty, start_point: bounded(form.start_point, 'Start point', 255),
    neighbourhood_id, is_featured: form.is_featured === true }
}

// Coordinates are decimal degrees, and the server stores seven fractional digits.
export function stopFields(stop = {}) {
  return {name:stop.name ?? '', lat:String(stop.lat ?? ''), lng:String(stop.lng ?? ''), trigger_radius_m:String(stop.trigger_radius_m ?? 30), blurb:stop.blurb ?? '', narrative_text:stop.narrative_text ?? ''}
}
export function validateStop(form) {
  const coordinate = (v,label,max) => {
    const s=String(v ?? '').trim()
    if (!/^-?\d{1,3}(?:\.\d{1,7})?$/.test(s) || Math.abs(Number(s))>max) throw Error(`${label} must be between -${max} and ${max} (up to seven decimal places).`)
    return Number(s)
  }
  const radius=String(form.trigger_radius_m ?? '').trim()
  if (!/^\d{1,3}$/.test(radius) || +radius<20 || +radius>500) throw Error('Trigger radius must be 20–500 whole metres.')
  return {name:bounded(form.name,'Stop name',255,true),lat:coordinate(form.lat,'Latitude',90),lng:coordinate(form.lng,'Longitude',180),trigger_radius_m:Number(radius),blurb:bounded(form.blurb,'Short blurb',255),narrative_text:bounded(form.narrative_text,'Narration text',20000)}
}
export function activeOrder(stops) {
  return stops.filter(s=>!s.archived_at).sort((a,b)=>a.order_index-b.order_index).map(s=>s.id)
}
export function moveStop(ids, from, to) {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from<0 || to<0 || from>=ids.length || to>=ids.length) return [...ids]
  const copy=[...ids]; const [id]=copy.splice(from,1);copy.splice(to,0,id);return copy
}

// Route editing uses decimal WGS84 longitude/latitude pairs.
export function routePoint(lng,lat) {
  const parse=(v,max)=>{
    if(typeof v!=='number'&&(typeof v!=='string'||!v.trim()||!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(v.trim())))throw Error('Enter valid decimal coordinates.')
    const n=Number(v)
    if(!Number.isFinite(n)||Math.abs(n)>max)throw Error('Coordinate is out of range.')
    // Round the decimal digits, not the binary floating-point product.
    // Numeric canvas inputs use their shortest decimal representation.
    const decimal=String(typeof v==='number'?n:v.trim())
    const negative=decimal.startsWith('-')
    const [mantissa,exponent='0']=decimal.replace(/^[-+]/,'').split('e')
    const [integer,fraction='']=mantissa.split('.')
    const digits=integer+fraction,position=integer.length+Number(exponent)
    const whole=position<=0?'0':digits.slice(0,position).padEnd(position,'0')
    const tail=position<=0?'0'.repeat(-position)+digits:digits.slice(position)
    const magnitude=Number(whole)
    if(magnitude>max||(magnitude===max&&/[1-9]/.test(tail)))throw Error('Coordinate is out of range.')
    const units=magnitude*1e7+Number(tail.slice(0,7).padEnd(7,'0'))+(tail[7]>='5'?1:0)
    return units===0?0:(negative?-units:units)/1e7
  }
  return [parse(lng,180),parse(lat,90)]
}

export function validateRoute(points){
  if(!Array.isArray(points)||points.length<2||points.length>5000)throw Error('A route needs 2–5000 points.')
  const coordinates=points.map(p=>{if(!Array.isArray(p)||p.length!==2||p.some(n=>typeof n!=='number'))throw Error('Use longitude and latitude pairs.');return routePoint(...p)})
  if(!coordinates.some(p=>p[0]!==coordinates[0][0]||p[1]!==coordinates[0][1]))throw Error('The route must contain at least two different points.')
  return {type:'LineString',coordinates}
}

export function routeLength(points){
  let sum=0;const rad=Math.PI/180
  for(let i=1;i<points.length;i++){const [a,b]=points[i-1].map(v=>v*rad),[c,d]=points[i].map(v=>v*rad);const h=Math.sin((d-b)/2)**2+Math.cos(b)*Math.cos(d)*Math.sin((c-a)/2)**2;sum+=12742*Math.asin(Math.sqrt(Math.min(1,Math.max(0,h))))}
  return sum
}

export function parseGpx(source){
  if(typeof source!=='string'||source.length>5*1024*1024||/<!\s*(?:DOCTYPE|ENTITY)/i.test(source))throw Error('GPX must be plain XML without DTDs or entities (max 5 MB).')
  const xml=new DOMParser().parseFromString(source,'application/xml'),root=xml.documentElement
  if(root.localName!=='gpx'||xml.getElementsByTagName('parsererror').length)throw Error('Invalid GPX XML.')
  const children=(node,name)=>Array.from(node.children).filter(x=>x.localName===name)
  const tracks=children(root,'trk'),routes=children(root,'rte')
  if(tracks.length+routes.length!==1)throw Error('Import exactly one track or route. Multiple paths must be joined deliberately before import.')
  const segments=tracks.length?children(tracks[0],'trkseg'):[]
  if(tracks.length&&segments.length!==1)throw Error('Import a single continuous track segment; disconnected segments are not joined automatically.')
  const nodes=tracks.length?children(segments[0],'trkpt'):children(routes[0],'rtept')
  if(nodes.length>5000)throw Error('GPX contains more than 5000 points. Simplify it before importing.')
  const points=nodes.map(p=>routePoint(p.getAttribute('lon'),p.getAttribute('lat')))
  return validateRoute(points).coordinates
}

export function routeBounds(points){
  const usable=points.filter(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite))
  const center=usable.length?[(Math.min(...usable.map(p=>p[0]))+Math.max(...usable.map(p=>p[0])))/2,(Math.min(...usable.map(p=>p[1]))+Math.max(...usable.map(p=>p[1])))/2]:[77.5946,12.9716]
  const spanX=Math.max(.006,...usable.map(p=>Math.abs(p[0]-center[0])*2))*1.25
  const spanY=Math.max(.004,...usable.map(p=>Math.abs(p[1]-center[1])*2))*1.25
  const x=Math.min(360,spanX),y=Math.min(180,spanY)
  const left=Math.max(-180,Math.min(180-x,center[0]-x/2)),bottom=Math.max(-90,Math.min(90-y,center[1]-y/2))
  return {left,bottom,x,y}
}

// Match narrations explicitly, not from filename ordering. Limit a batch to the
// default server upload allowance (the server may enforce a stricter quota).
export const MAX_NARRATION_BATCH = 20
export function narrationFiles(files, activeCount) {
  const selected = Array.from(files || [])
  if (!selected.length || selected.length > Math.min(MAX_NARRATION_BATCH, activeCount)) throw Error('Choose between one and ' + Math.min(MAX_NARRATION_BATCH, activeCount) + ' MP3 files.')
  const names = new Set()
  for (const file of selected) {
    if (!(file instanceof Blob) || !file.size || file.size > 25 * 1024 * 1024 || !/\.mp3$/i.test(file.name || '')) throw Error('Each file must be a nonempty MP3 no larger than 25 MB.')
    const name = file.name.toLowerCase()
    if (names.has(name)) throw Error('Duplicate filenames are not allowed. Rename the files so each recording can be identified.')
    names.add(name)
  }
  return selected.map(file => ({ file, stopId: '' }))
}

export function narrationPlan(tour, rows) {
  if (tour?.is_published !== false || tour.draft_editable !== true || tour.archived_at || !UUID.test(tour.id || '') || !Number.isSafeInteger(tour.content_version) || tour.content_version < 1) throw Error('Only an editable, unpublished draft can receive narrations.')
  const active = new Map(tour.stops.filter(s => !s.archived_at).map(s => [s.id, s]))
  narrationFiles(rows.map(r => r.file), active.size)
  const assigned = new Set()
  return rows.map(({file, stopId}) => {
    const stop = active.get(stopId)
    if (!stop || !UUID.test(stopId)) throw Error('Assign every file to an active stop.')
    if (assigned.has(stopId)) throw Error('Assign only one file to each stop.')
    assigned.add(stopId)
    return {file, stopId, stopName: stop.name, replace: Boolean(stop.audio_filename)}
  })
}

// Every upload is its own guarded mutation. Verify exact version increment
// AND attachment before continuing. Partial success is intentionally retained,
// never rolled back or silently retried on an uncertain response.
export const uploadNarrationBatch = async (tour, rows, { upload, refresh, isCurrent = () => true, onUpdate = () => {} }) => {
  const plan = narrationPlan(tour, rows)
  let latest = tour, confirmed = 0
  const ensure = () => { if (!isCurrent()) throw Error('Admin session or editor changed. Reopen the walk to inspect the server state.') }
  try {
    for (const [index, item] of plan.entries()) {
      ensure()
      const version = latest.content_version
      const currentStop = latest.stops.find(s => s.id === item.stopId && !s.archived_at)
      if (!currentStop || latest.draft_editable !== true || latest.is_published !== false || latest.archived_at) throw Error('The draft or stop changed. Reopen the walk.')
      onUpdate({index, status:'uploading', confirmed, tour:latest})
      const result = await upload(latest.id, item.stopId, version, item.file)
      ensure()
      if (!result || result.id !== item.stopId || result.archived_at || typeof result.audio_filename !== 'string' || !result.audio_filename || result.audio_filename === currentStop.audio_filename) throw Error('The new audio attachment could not be confirmed.')
      const next = await refresh(latest.id)
      ensure()
      const saved = next?.stops?.find(s => s.id === item.stopId && !s.archived_at)
      if (next?.id !== latest.id || next.content_version !== version + 1 || next.draft_editable !== true || next.is_published !== false || next.archived_at || saved?.audio_filename !== result.audio_filename) throw Error('The draft changed or the new attachment could not be confirmed.')
      latest = next
      confirmed++
      onUpdate({index, status:'saved', confirmed, tour:latest})
    }
    return {tour:latest, confirmed}
  } catch (error) {
    // Keep already-confirmed rows visible, and flag the attempted row as
    // unconfirmed even when the server may in fact have committed it.
    if (isCurrent()) onUpdate({index:confirmed, status:'unconfirmed', confirmed, tour:latest})
    throw Object.assign(new Error(error?.message || 'Upload could not be confirmed.'), {confirmed})
  }
}
