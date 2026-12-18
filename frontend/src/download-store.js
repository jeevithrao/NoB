export function downloadError(message){return Object.assign(new Error(message),{nob:true})}

export function validVersion(v){return Number.isSafeInteger(v)&&v>=1}

export function validPoint(p){return Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<=180&&Math.abs(p[1])<=90}

export function normalizeDownload(tourId,pkg){
  if(!pkg||pkg.tour_id!==tourId||!validVersion(pkg.content_version)||!Array.isArray(pkg.stops)||!pkg.stops.length)throw downloadError('The walk package is incomplete. Try downloading it again.')
  const seen=new Set()
  const stops=pkg.stops.map(s=>{
    if(!s||typeof s.id!=='string'||!s.id||seen.has(s.id)||typeof s.name!=='string'||!validPoint([s.lng,s.lat])||typeof s.audio_url!=='string'||!s.audio_url)throw downloadError('The walk contains an invalid stop. Please contact the team.')
    seen.add(s.id)
    return {id:s.id,e:s.icon,n:s.name,d:s.blurb,coords:[s.lat,s.lng],radius:s.trigger_radius_m,audioUrl:s.audio_url}
  })
  const r=pkg.route
  const route=r&&r.type==='LineString'&&Array.isArray(r.coordinates)&&r.coordinates.length>=2&&r.coordinates.length<=5000&&r.coordinates.every(validPoint)?{type:'LineString',coordinates:r.coordinates.map(p=>[...p])}:null
  return {stops,contentVersion:pkg.content_version,route,sessionId:null,stops_visited:0}
}

export function pickDownload(fresh,saved,pending,tourId){
  const active=Boolean(saved&&(saved.sessionId||saved.stops_visited>0||pending?.tourId===tourId))
  if(!fresh){if(!saved?.stops?.length)throw downloadError('No saved walk is available offline. Connect to download it.');return saved}
  if(active){
    if(!validVersion(saved.contentVersion)||saved.contentVersion!==fresh.contentVersion)return saved
    return {...fresh,sessionId:saved.sessionId||null,...(saved.sessionVersion===undefined?{}:{sessionVersion:saved.sessionVersion}),stops_visited:saved.stops_visited||0}
  }
  return fresh
}

export function scopedAudioKey(url,owner,tourId,version){
  const base=url.split('?')[0]
  if(!validVersion(version))return base
  if(!owner||!tourId)throw downloadError('Sign in before downloading a walk.')
  return base+'?nob-user='+encodeURIComponent(owner)+'&nob-tour='+encodeURIComponent(tourId)+'&nob-version='+version
}

export function commitDownload(storage,key,candidate,session=null){
  if(!candidate?.stops?.length)throw downloadError('Cannot save an empty walk.')
  const next={...candidate,sessionId:session?.id||candidate.sessionId||null,stops_visited:Math.max(session?.stops_visited||0,candidate.stops_visited||0),savedAt:Date.now()}
  let current
  try{current=JSON.parse(storage.getItem(key)||'null')}catch{throw downloadError('Saved walk storage cannot be read. Your download was not replaced.')}
  if(current?.sessionId&&(current.sessionId!==next.sessionId||(current.contentVersion??null)!==(next.contentVersion??null)))throw downloadError('An existing walk session is protected. Reopen the walk before changing its download.')
  if(current?.sessionId&&current.sessionId===next.sessionId){next.stops_visited=Math.max(next.stops_visited,current.stops_visited||0);if(next.sessionVersion===undefined&&current.sessionVersion!==undefined)next.sessionVersion=current.sessionVersion}
  try{storage.setItem(key,JSON.stringify(next))}catch{throw downloadError('Not enough offline storage. Your previous download was not replaced.')}
  return next
}

export async function stageDownload(candidate,{prepare,commit,isCurrent=()=>true,release=()=>{}}){
  const audio=await prepare(candidate)
  try{
    if(!isCurrent())throw downloadError('Walk download was cancelled.')
    const saved=commit(candidate)
    return {saved,audio}
  }catch(e){release(audio);throw e}
}

// Leaflet expects [latitude, longitude]; GeoJSON stores the opposite order.
export function mapGeometry(stops,route){
  const stopPoints=stops.map(s=>s.coords).filter(p=>Array.isArray(p)&&p.length===2&&validPoint([p[1],p[0]])).map(p=>[...p])
  const recorded=route?.type==='LineString'&&Array.isArray(route.coordinates)&&route.coordinates.length>=2&&route.coordinates.length<=5000&&route.coordinates.every(validPoint)&&route.coordinates.some(p=>p[0]!==route.coordinates[0][0]||p[1]!==route.coordinates[0][1])
  const line=recorded?route.coordinates.map(([lng,lat])=>[lat,lng]):stopPoints
  return {source:recorded?'recorded':'straight',line,bounds:[...line,...stopPoints]}
}
