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

// Maps URLs are treated as local input, never fetched or followed automatically.
// A map viewport (@lat,lng) is not necessarily its selected place.
const mapsNumber = '[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)'
const mapsPair = new RegExp('^\\s*('+mapsNumber+')\\s*,\\s*('+mapsNumber+')\\s*$')
function locationPair(value) {
  const m=mapsPair.exec(value)
  if(!m)return null
  const [lng,lat]=routePoint(m[2],m[1])
  return {kind:'point',lat,lng}
}
export function parseGoogleMapsLocation(input) {
  const value=String(input??'').trim()
  if(!value||value.length>4096)throw Error('Paste one Google Maps link or a latitude, longitude pair (up to 4096 characters).')
  const pair=locationPair(value)
  if(pair)return pair
  let url
  try{url=new URL(value)}catch{throw Error('Paste a Google Maps link or a latitude, longitude pair.')}
  if(url.protocol!=='https:'||url.username||url.password||url.port)throw Error('Use an HTTPS Google Maps link.')
  const host=url.hostname
  const isShort=(host==='maps.app.goo.gl'&&/^\/[A-Za-z0-9_-]+\/?$/.test(url.pathname))||
    (host==='goo.gl'&&/^\/maps\/[A-Za-z0-9_-]+\/?$/.test(url.pathname))
  if(isShort)return {kind:'short',url:url.href}
  const isMapsHost=['google.com','www.google.com','maps.google.com','google.co.in','www.google.co.in','maps.google.co.in'].includes(host)
  const isMapsPath=/^\/maps(?:\/|$)/.test(url.pathname)||(host.startsWith('maps.google.')&&url.pathname==='/')
  if(!isMapsHost||!isMapsPath)throw Error('Use a Google Maps location link.')
  // Directions, panoramas or multiple destinations are not individual stop pins.
  if(/^\/maps\/(?:dir|streetview)(?:\/|$)/.test(url.pathname)||url.searchParams.has('destination')||url.searchParams.has('origin')||url.searchParams.get('map_action')==='pano')
    return {kind:'unresolved',url:url.href}
  let path
  try{path=decodeURIComponent(url.pathname)}catch{throw Error('This Maps link is not valid.')}
  const candidates=[]
  // Explicit coordinate searches are supported; a place ID can identify a
  // different location, so do not use a search query as its exact pin.
  if(!url.searchParams.has('query_place_id')){
    for(const key of ['query','q']){
      for(const q of url.searchParams.getAll(key)){
        const p=locationPair(q);if(p)candidates.push(p)
      }
    }
  }
  const search=path.match(/^\/maps\/(?:place|search)\/([^/]+)/)
  if(search){
    const p=locationPair(search[1]);if(p)candidates.push(p)
    // Expanded place links often encode the selected pin in the data segment.
    // Never infer a point from the @ viewport; reject conflicting pin pairs.
    const pin=new RegExp('!3d('+mapsNumber+')!4d('+mapsNumber+')(?=!|/|$)','g')
    for(const m of path.matchAll(pin))candidates.push(locationPair(m[1]+','+m[2]))
  }
  if(candidates.length&&candidates.every(p=>p.lat===candidates[0].lat&&p.lng===candidates[0].lng))
    return {...candidates[0],url:url.href}
  return {kind:'unresolved',url:url.href}
}

// Only a resolved pin changes coordinates. An optional invalid/short link
// never invalidates a manually entered coordinate pair.
export function applyWalkLocation(row,input){
  row.locationInput=String(input??'')
  if(!row.locationInput.trim())return null
  const candidate=parseGoogleMapsLocation(row.locationInput)
  if(candidate.kind==='point'){
    row.form.lat=String(candidate.lat)
    row.form.lng=String(candidate.lng)
  }
  return candidate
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

// Unified route editor: each row retains its identity, including unsaved rows.
// Existing hidden metadata is never written by this simpler editor.
export function walkRouteRows(tour) {
  return tour.stops.filter(s=>!s.archived_at).sort((a,b)=>a.order_index-b.order_index)
    .map(s=>({key:s.id,id:s.id,form:stopFields(s),file:null,removeAudio:false}))
}
export function newWalkRow(key) {
  return {key,id:null,form:stopFields(),file:null,removeAudio:false}
}
export function validateMp3(file) {
  if (!file || !/\.mp3$/i.test(file.name||'') || !file.size || file.size>25*1024*1024)
    throw Error('Choose a nonempty MP3 file no larger than 25 MB.')
}
export function walkRowBody(row) {
  // Only the exposed fields are changed; retain all other metadata server-side.
  const {name,lat,lng}=validateStop({...row.form,blurb:'',narrative_text:''})
  return {name,lat,lng,...(!row.id?{trigger_radius_m:Number(row.form.trigger_radius_m)}:{})}
}
export function validateWalkRows(rows) {
  if(rows.length>200)throw Error('At most 200 stops are supported.')
  if(new Set(rows.map(r=>r.key)).size!==rows.length)throw Error('Duplicate stop row.')
  return rows.map((row,i)=>{
    try {
      const body=walkRowBody(row)
      if(row.file)validateNarration(row.file)
      if(row.removeAudio&&row.file)throw Error('Choose either remove or replace audio.')
      return body
    }catch(ex){throw Error('Stop '+(i+1)+': '+ex.message)}
  })
}
export function walkRowMatches(stop,body) {
  return Boolean(stop&&!stop.archived_at&&stop.name===body.name&&Number(stop.lat)===body.lat&&Number(stop.lng)===body.lng)
}
export function routeMapPoints(rows) {
  return rows.flatMap((row,index)=>{
    try {
      const lat=String(row.form.lat).trim(),lng=String(row.form.lng).trim()
      if(!lat||!lng)return []
      return [{index:index+1,name:row.form.name.trim()||'Stop '+(index+1),point:routePoint(lng,lat)}]
    }catch{return []}
  })
}
// Import candidate checkpoints separately from the actual walking polyline.
function checkpoint(name,lat,lng,index) {
  const form = stopFields({name: String(name||'').trim() || 'Checkpoint '+index, lat:String(lat??'').trim(), lng:String(lng??'').trim()})
  const body = validateStop(form)
  return {name:body.name,lat:body.lat,lng:body.lng}
}
function checkpointCsv(line) {
  if (!line.includes('"')) return line.split(',')
  const fields=[];let value='', quoted=false
  for(let i=0;i<line.length;i++){
    const c=line[i]
    if(c==='"'){if(quoted&&line[i+1]==='"'){value+='"';i++}else quoted=!quoted}
    else if(c===','&&!quoted){fields.push(value);value=''}
    else value+=c
  }
  if(quoted)throw Error('Unclosed CSV quote.')
  fields.push(value);return fields
}
export function parseCheckpointList(source) {
  if(typeof source!=='string'||source.length>200000)throw Error('Paste at most 200 KB of checkpoint data.')
  const lines=source.replace(/^\uFEFF/,'').split(/\r?\n/).map((text,i)=>({text:text.trim(),line:i+1})).filter(x=>x.text)
  if(lines.length&&/^name\s*[,\t]\s*lat(?:itude)?\s*[,\t]\s*(?:lng|lon|longitude)$/i.test(lines[0].text))lines.shift()
  if(!lines.length||lines.length>200)throw Error('Import 1–200 checkpoints at a time.')
  return lines.map(({text,line},i)=>{
    try{
      // Also accept the field-notes format: "2. 12.942026/77.569701 - Water tank".
      const noteText=text.replace(/^\d+\.\s+/,'')
      const notes=[...noteText.matchAll(/(-?\d+(?:\.\d+)?)\s*\/\s*(-?\d+(?:\.\d+)?)/g)]
      if(notes.length>1)throw Error('Enter one coordinate pair per line.')
      if(notes.length===1){
        const note=notes[0],label=(noteText.slice(0,note.index)+' '+noteText.slice(note.index+note[0].length)).trim().replace(/^[-–: ]+|[-–: ]+$/g,'').trim()
        return checkpoint(label,note[1],note[2],i+1)
      }
      const fields=text.includes('\t')?text.split('\t'):checkpointCsv(text)
      if(fields.length!==3)throw Error('Use name, latitude, longitude (CSV or tab-separated).')
      return checkpoint(fields[0],fields[1],fields[2],i+1)
    }catch(ex){throw Error('Line '+line+': '+ex.message)}
  })
}
// Route vertices are ordered geometry only, never checkpoint records.
export function parseRoutePointList(source) {
  if(typeof source!=='string'||source.length>500000)throw Error('Paste at most 500 KB of route coordinates.')
  const lines=source.replace(/^\uFEFF/,'').split(/\r?\n/).map((text,i)=>({text:text.trim(),line:i+1})).filter(x=>x.text)
  if(lines.length&&/^(?:name\s*[,\t]\s*)?lat(?:itude)?\s*[,\t]\s*(?:lng|lon|longitude)$/i.test(lines[0].text))lines.shift()
  if(lines.length<2||lines.length>5000)throw Error('Enter 2–5000 route points in walking order.')
  const points=lines.map(({text,line})=>{
    try{
      const noteText=text.replace(/^\d+\.\s+/,'')
      const notes=[...noteText.matchAll(/(-?\d+(?:\.\d+)?)\s*\/\s*(-?\d+(?:\.\d+)?)/g)]
      if(notes.length>1)throw Error('Enter only one latitude/longitude pair per line.')
      if(notes.length===1)return routePoint(notes[0][2],notes[0][1])
      const fields=noteText.includes('\t')?noteText.split('\t'):checkpointCsv(noteText)
      if(fields.length!==2&&fields.length!==3)throw Error('Use latitude, longitude or name, latitude, longitude.')
      return routePoint(fields.at(-1),fields.at(-2))
    }catch(ex){throw Error('Line '+line+': '+ex.message)}
  })
  return validateRoute(points).coordinates
}
export function parseGpxWaypoints(source) {
  if(typeof source!=='string'||source.length>5*1024*1024||/<!\s*(?:DOCTYPE|ENTITY)/i.test(source))throw Error('GPX must be plain XML without DTDs or entities (max 5 MB).')
  const xml=new DOMParser().parseFromString(source,'application/xml'),root=xml.documentElement
  if(root.localName!=='gpx'||xml.getElementsByTagName('parsererror').length)throw Error('Invalid GPX XML.')
  const nodes=Array.from(root.children).filter(n=>n.localName==='wpt')
  if(!nodes.length)throw Error('No explicit GPX waypoints found. Track and route points are geometry, not checkpoints.')
  if(nodes.length>200)throw Error('At most 200 checkpoint waypoints are supported.')
  return nodes.map((node,i)=>checkpoint(Array.from(node.children).find(n=>n.localName==='name')?.textContent,node.getAttribute('lat'),node.getAttribute('lon'),i+1))
}
export function applyCheckpoint(row,point,name) {
  const candidate=checkpoint(name||row.form.name,point[1].toFixed(7),point[0].toFixed(7),1)
  row.form.name=candidate.name;row.form.lat=String(candidate.lat);row.form.lng=String(candidate.lng);row.locationInput=''
  return row
}
// Web Mercator fit, only one visible viewport; no offline prefetch or API requests.
export function mapViewport(points,width=800,height=400,view=null) {
  if((!points.length&&!view)||points.some(p=>!p.every(Number.isFinite)||Math.abs(p[1])>85.05112878))return null
  if(view&&(!Array.isArray(view.center)||view.center.length!==2||!view.center.every(Number.isFinite)||Math.abs(view.center[0])>180||Math.abs(view.center[1])>85.05112878||!Number.isInteger(view.z)))return null
  const world=([lng,lat])=>[(lng+180)/360,(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2]
  const xy=points.map(world), minX=Math.min(...xy.map(p=>p[0])),maxX=Math.max(...xy.map(p=>p[0])),minY=Math.min(...xy.map(p=>p[1])),maxY=Math.max(...xy.map(p=>p[1]))
  let z=19
  while(z>0&&((maxX-minX)*256*2**z>width-88||(maxY-minY)*256*2**z>height-88))z--
  if(view)z=Math.max(3,Math.min(19,view.z))
  const scale=256*2**z, center= view?world(view.center):[(minX+maxX)/2,(minY+maxY)/2], cx=center[0]*scale,cy=center[1]*scale
  const left=cx-width/2,top=cy-height/2
  const project=p=>{const [x,y]=world(p);return [x*scale-left,y*scale-top]}
  const unproject=(x,y)=>{const lng=((x+left)/scale)*360-180,lat=Math.atan(Math.sinh(Math.PI*(1-2*(y+top)/scale)))*180/Math.PI;return [Math.max(-180,Math.min(180,lng)),Math.max(-85.05112878,Math.min(85.05112878,lat))]}
  const tiles=[]
  const limit=2**z
  for(let y=Math.floor(top/256);y<=Math.floor((top+height-1)/256);y++)for(let x=Math.floor(left/256);x<=Math.floor((left+width-1)/256);x++){
    if(y>=0&&y<limit)tiles.push({z,x:((x%limit)+limit)%limit,y,left:x*256-left,top:y*256-top})
  }
  return {project,unproject,center:unproject(width/2,height/2),tiles,z,width,height}
}

export const QUEST_KINDS = [
  ['quiz','Multiple-choice quiz'], ['observation','Observation'], ['reflection','Reflection'],
  ['photo','Private photo'], ['historical_photo','Historical photo comparison'],
]
export function questForm(q = {}, stopId = '') {
  return { id:q.id || globalThis.crypto.randomUUID(), stop_id:q.stop_id || stopId,
    kind:q.kind || 'quiz', prompt:q.prompt ?? '', hint:q.hint ?? '',
    choicesText:Array.isArray(q.choices) ? q.choices.join('\n') : '',
    correctNumber:Number.isInteger(q.correct_option_index) ? String(q.correct_option_index+1) : '', historical_reference:q.historical_reference??null }
}
export function validateQuestDraft(rows, stops) {
  if(!Array.isArray(rows)||rows.length>100)throw Error('A walk may contain at most 100 quests.')
  if(rows.filter(q=>['photo','historical_photo'].includes(q.kind)).length>10)throw Error('A walk may contain at most 10 photo quests.')
  const validStops=new Set(stops.map(s=>s.id)), seen=new Set()
  return rows.map((q,i)=>{
    const label='Quest '+(i+1)
    if(!UUID.test(q.id)||seen.has(q.id))throw Error(label+': invalid or duplicate quest ID.')
    seen.add(q.id)
    if(!validStops.has(q.stop_id))throw Error(label+': choose an active checkpoint.')
    if(!QUEST_KINDS.some(([kind])=>kind===q.kind))throw Error(label+': choose a quest type.')
    const prompt=bounded(q.prompt,label+' prompt',1000,true),hint=bounded(q.hint,label+' hint',500)
    let choices=[],correct_option_index=null
    if(q.kind==='quiz'){
      choices=String(q.choicesText||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean)
      if(choices.length<2||choices.length>6||choices.some(c=>c.length>180)||new Set(choices.map(c=>c.toLowerCase())).size!==choices.length)
        throw Error(label+': enter two to six distinct choices (180 characters each).')
      const answer=String(q.correctNumber||'').trim()
      if(!/^[1-6]$/.test(answer)||Number(answer)>choices.length)throw Error(label+': select a valid correct option number.')
      correct_option_index=Number(answer)-1
    }
    return {id:q.id,stop_id:q.stop_id,kind:q.kind,prompt,hint,choices,correct_option_index,...(q.kind==='historical_photo'&&q.historical_reference?{historical_reference:q.historical_reference}:{})}
  })
}


// Navigation checkpoints are route vertices, never Stop records. The ordinary
// GeoJSON route stays authoritative for every customer client and offline package.
export const NARRATION_ACCEPT = '.mp3,.m4a,.mp4,.aac,.wav,.ogg,audio/mpeg,audio/mp4,audio/aac,audio/wav,audio/ogg'
export function validateNarration(file) {
  if (!file || !/\.(?:mp3|m4a|mp4|aac|wav|ogg)$/i.test(file.name||'') || !Number.isFinite(file.size) || file.size<1 || file.size>25*1024*1024)
    throw Error('Choose MP3, M4A, MP4, AAC, WAV or Ogg audio up to 25 MB.')
}
export const legKey = (from,to) => JSON.stringify([from.key,to.key])
const sameVertex = (a,b) => a[0]===b[0] && a[1]===b[1]
export function newRouteCheckpoint(point=null) {
  return {form:{lat:point?String(point[1]):'',lng:point?String(point[0]):''},locationInput:''}
}
// Only split an existing route when every stop is an exact ordered vertex.
// Existing GPX/verified geometry with merely nearby stops remains untouched.
export function splitCheckpointLegs(rows,points) {
  if (!points.length) return new Map()
  const pins=routeMapPoints(rows).map(p=>p.point)
  if(pins.length!==rows.length||pins.length<2||!sameVertex(points[0],pins[0])||!sameVertex(points.at(-1),pins.at(-1)))return null
  const legs=new Map()
  let cursor=0
  for(let i=1;i<pins.length;i++){
    const end=i===pins.length-1?points.length-1:points.findIndex((p,j)=>j>=cursor&&sameVertex(p,pins[i]))
    if(end<cursor||!sameVertex(points[end],pins[i]))return null
    legs.set(legKey(rows[i-1],rows[i]),points.slice(cursor+1,end).map(newRouteCheckpoint))
    cursor=end
  }
  return legs
}
export function checkpointPath(rows,legs) {
  const pins=routeMapPoints(rows).map(p=>p.point)
  if(pins.length!==rows.length||pins.length<2)throw Error('Enter locations for at least two stops before saving the route.')
  const result=[pins[0]]
  for(let i=1;i<rows.length;i++){
    for(const [j,checkpoint] of (legs.get(legKey(rows[i-1],rows[i]))||[]).entries()){
      try{result.push(routePoint(checkpoint.form.lng,checkpoint.form.lat))}
      catch(ex){throw Error('Checkpoint '+i+'.'+(j+1)+': '+ex.message)}
    }
    result.push(pins[i])
  }
  return validateRoute(result).coordinates
}
export function orphanCheckpointCount(rows,legs){
  const valid=new Set(rows.slice(1).map((row,i)=>legKey(rows[i],row)))
  return [...legs.entries()].filter(([key])=>!valid.has(key)).reduce((n,[,points])=>n+points.length,0)
}

// A leg may have just one checkpoint. Accept the same field-note syntax as the
// full route importer, but return only navigation vertices (no stop records).
export function parseLegCheckpointList(source){
  if(typeof source!=='string'||source.length>200000)throw Error('Paste at most 200 KB of checkpoint data.')
  const lines=source.replace(/^\uFEFF/,'').split(/\r?\n/).map((text,i)=>({text:text.trim(),line:i+1})).filter(x=>x.text)
  if(lines.length&&/^(?:name\s*[,\t]\s*)?lat(?:itude)?\s*[,\t]\s*(?:lng|lon|longitude)$/i.test(lines[0].text))lines.shift()
  if(!lines.length||lines.length>200)throw Error('Enter 1–200 checkpoints in walking order.')
  return lines.map(({text,line})=>{
    try{
      const noteText=text.replace(/^\d+\.\s+/,'')
      const notes=[...noteText.matchAll(/(-?\d+(?:\.\d+)?)\s*\/\s*(-?\d+(?:\.\d+)?)/g)]
      if(notes.length>1)throw Error('Enter only one latitude/longitude pair per line.')
      if(notes.length===1)return routePoint(notes[0][2],notes[0][1])
      const fields=noteText.includes('\t')?noteText.split('\t'):checkpointCsv(noteText)
      if(fields.length!==2&&fields.length!==3)throw Error('Use latitude, longitude or name, latitude, longitude.')
      return routePoint(fields.at(-1),fields.at(-2))
    }catch(ex){throw Error('Line '+line+': '+ex.message)}
  })
}

// Owner-supplied, ordered Basavanagudi master route. Checkpoint rows are
// geometry only. The spelling, BS codes, coordinates and order are intentional.
export const BASAVANAGUDI_ROUTE = Object.freeze([
  ['BS1','The Bugle Rock Park',12.942205,77.570371],
  ['BS2','The DVG memorial water tank',12.942026,77.569701],
  ['CP1',null,12.942251,77.569782],
  ['BS3','The DVG umbrella',12.942164,77.569875],
  ['CP2',null,12.942575,77.569669],
  ['CP3',null,12.942905,77.569483],
  ['BS4','The watch tower',12.943047,77.569151],
  ['CP4',null,12.943073,77.569177],
  ['CP5',null,12.942956,77.569386],
  ['CP6',null,12.942396,77.569228],
  ['BS5','big bull temple',12.942148,77.568256],
  ['CP7',null,12.941838,77.568077],
  ['BS6','The Vrishabhavati river',12.941679,77.567769],
  ['BS7','outside the bull temple',12.941968,77.568042],
  ['BS7.5','Outside the temple dravidian style architecture',12.942099,77.568167],
  ['BS8','the ganesha temple',12.942812,77.568040],
  ['BS9','sreenivasa brahmin’s bakery',12.943433,77.567936],
  ['CP8',null,12.948670,77.567620],
  ['BS10','The Ramakrishna matha',12.948728,77.567156],
  ['CP9',null,12.948575,77.566744],
  ['CP10',null,12.948574,77.566453],
  ['CP11',null,12.948677,77.566215],
  ['BS11','Vanilvas Road',12.948326,77.567922],
  ['BS12','DVG road',12.948129,77.571599],
  ['BS13','Mahalakshmi tiffin room',12.947037,77.571611],
  ['BS14','DVG road and Gandhi Bazaar intersection',12.945485,77.571395],
  ['BS15','Vidyarthi bhavan',12.945147,77.571458],
  ['BS16','conservancy lane',12.944896,77.571191],
  ['CP12',null,12.944846,77.571453],
  ['BS17','Basavanagudi Union and Service Club',12.944162,77.573423],
  ['BS18','MN Krishna Rao road junction',12.944077,77.573663],
  ['BS19','MN Krishna Rao park',12.943810,77.573671],
  ['BS20','Centre of Indian Trade Unions',12.943668,77.568754],
].map(Object.freeze))

const presetName = text => String(text||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase()
export const isBasavanagudiPreset = tour => ['basavanagudi','basavanagudi walk'].includes(presetName(tour?.name))
const basavaStops = () => BASAVANAGUDI_ROUTE.filter(([,name])=>name!==null)
const basavaPoints = () => BASAVANAGUDI_ROUTE.map(([, ,lat,lng])=>[lng,lat])
function exactBsCode(text){
  const matches=[...String(text||'').matchAll(/(?:^|[^a-z0-9])bs\s*(\d+(?:\.\d+)?)(?=$|[^a-z0-9.])/gi)]
  return matches.length===1?'BS'+Number(matches[0][1]):null
}

// Match by an explicit BS code, exact normalized name, or exact coordinate.
// Reuse an existing identity only if the relationship is unique in both
// directions. Never assume rows in an older draft share the new stop order.
export function buildBasavanagudiSetup(tour){
  if(!isBasavanagudiPreset(tour))throw Error('This preset is only for Basavanagudi.')
  const active=(tour.stops||[]).filter(s=>!s.archived_at)
  const targets=basavaStops()
  const candidates=targets.map(([code,name,lat,lng])=>active.filter(s=>
    exactBsCode(s.name)===code||presetName(s.name)===presetName(name)||
    (Number(s.lat)===lat&&Number(s.lng)===lng)))
  const occurrences=new Map()
  for(const group of candidates)for(const stop of group)occurrences.set(stop.id,(occurrences.get(stop.id)||0)+1)
  const used=new Set()
  const rows=targets.map(([code,name,lat,lng],i)=>{
    const group=candidates[i]
    const match=group.length===1&&occurrences.get(group[0].id)===1?group[0]:null
    if(match)used.add(match.id)
    return {key:match?.id||'preset-'+code,id:match?.id||null,sourceCode:code,
      form:{...stopFields(match||{}),name,lat:String(lat),lng:String(lng)},file:null,removeAudio:false}
  })
  const points=validateRoute(basavaPoints()).coordinates
  const legs=splitCheckpointLegs(rows,points)
  if(!legs)throw Error('The prepared route could not be matched to its stops.')
  return {rows,points,legs,matched:used.size,unmatched:active.filter(s=>!used.has(s.id))}
}
export function basavanagudiCodeForRow(row){
  if(row.sourceCode)return row.sourceCode
  const candidates=basavaStops().filter(([,name,lat,lng])=>
    presetName(row.form.name)===presetName(name)&&Number(row.form.lat)===lat&&Number(row.form.lng)===lng)
  return candidates.length===1?candidates[0][0]:null
}
export function basavanagudiSetupMatches(rows,points){
  const stops=basavaStops()
  return rows.length===stops.length&&rows.every((row,i)=>{
    const [,name,lat,lng]=stops[i]
    return row.form.name===name&&Number(row.form.lat)===lat&&Number(row.form.lng)===lng
  })&&JSON.stringify(points)===JSON.stringify(basavaPoints())
}

// Suggest explicit filename-code matches only, never infer from array order.
// The admin still reviews and confirms the assignment before anything uploads.
export function suggestBasavanagudiAudio(rows,files){
  const codes=files.map(file=>exactBsCode(String(file.name||'').replace(/\.[^.]+$/,'')))
  return files.map((file,i)=>{
    const code=codes[i]
    if(!code||codes.filter(c=>c===code).length!==1)return {file,key:''}
    const matches=rows.filter(row=>basavanagudiCodeForRow(row)===code)
    return {file,key:matches.length===1?matches[0].key:''}
  })
}

// Keep the publish action discoverable, but fail closed unless the saved draft
// is eligible and the server's readiness check has returned no blockers.
export function publicationBlockers(d) {
  const issues=Array.isArray(d?.problems)?[...d.problems]:['Publication readiness has not been confirmed. Reload the walk.']
  if(d?.archived_at)issues.push('Restore the archived walk before publishing.')
  if(d?.is_published!==false)issues.push('This walk is not an unpublished draft.')
  if(d?.draft_editable!==true)issues.push('This walk is protected or not editable. Previously published or purchased walks cannot be republished from this draft.')
  const points=d?.route?.coordinates
  if(!Array.isArray(points)||points.length<2||!points.some(p=>JSON.stringify(p)!==JSON.stringify(points[0]))) {
    if(!issues.includes('Save the verified walking route.'))issues.push('Save the verified walking route.')
  }
  return [...new Set(issues)]
}
