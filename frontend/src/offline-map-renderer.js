// Loaded only after the local archive has passed verification.
import * as ml from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import {PMTiles} from 'pmtiles'
import {mapGeometry} from './download-store.js'
import {routeDirectionMarkers} from './route-directions.js'
import {coversWalk} from './offline-map-contract.js'
import {offlineStyle} from './offline-map-style.js'

ml.setWorkerUrl(workerUrl)
const scheme='nob-local-map'
const archives=new Map()
let serial=0
const lngLat=([lat,lng])=>[lng,lat]
const stopClass=(i,cur)=>'wmark '+(i<cur?'done':i===cur?'now':'todo')

// No remote fallback is possible: only registered, verified local Source objects.
async function localTile(request,controller){
  const match=new RegExp('^'+scheme+'://([a-z0-9-]+)/(\\d+)/(\\d+)/(\\d+)\\.mvt$').exec(request.url)
  const entry=match&&archives.get(match[1])
  if(!entry)throw Error('Unknown local map tile.')
  const [z,x,y]=match.slice(2).map(Number)
  if(![z,x,y].every(Number.isSafeInteger)||z<0||z>entry.maxZoom||x<0||y<0||x>=2**z||y>=2**z)throw Error('Invalid local map tile.')
  const result=await entry.archive.getZxy(z,x,y,controller.signal)
  return {data:result?.data||new Uint8Array(0)}
}
function register(release){
  const key=release.manifest.sha256+'-'+(++serial).toString(36)
  if(!archives.size)ml.addProtocol(scheme,localTile)
  archives.set(key,{archive:new PMTiles(release.source),maxZoom:release.manifest.maxZoom})
  return {url:scheme+'://'+key+'/{z}/{x}/{y}.mvt',close:()=>{archives.delete(key);if(!archives.size)ml.removeProtocol(scheme)}}
}

export function createOfflineRenderer({container,release,stops,route,cur=0,user=null,reduced=false,onFailure=()=>{},onReady=()=>{}}){
  const geometry=mapGeometry(stops,route)
  if(!coversWalk(release.manifest,geometry.bounds))throw Error('Saved map does not cover this walk.')
  const registration=register(release)
  let map,closed=false,failed=false,me=null,observer
  const markers=[], arrows=[]
  function destroy(){
    if(closed)return
    closed=true
    observer?.disconnect()
    me?.remove()
    markers.forEach(m=>m.remove());arrows.forEach(m=>m.remove())
    try{map?.remove()}finally{registration.close()}
  }
  function fail(e){
    if(closed||failed||e?.name==='AbortError')return
    failed=true
    onFailure(e)
  }
  const fit=()=>{
    if(closed||!map)return
    const bounds=new ml.LngLatBounds()
    geometry.bounds.forEach(p=>bounds.extend(lngLat(p)))
    map.fitBounds(bounds,{padding:30,maxZoom:17.5,duration:reduced?0:220})
  }
  const locate=p=>{if(!closed&&p)map.jumpTo({center:lngLat(p),zoom:17})}
  const setProgress=current=>markers.forEach((m,i)=>{
    const el=m.getElement()
    el.classList.remove('done','now','todo')
    el.classList.add(i<current?'done':i===current?'now':'todo')
  })
  const setUser=p=>{
    if(closed)return
    if(!p){me?.remove();me=null;return}
    if(!me){
      const el=document.createElement('div')
      el.className='wuser nob-vector-user'
      el.append(document.createElement('i'))
      me=new ml.Marker({element:el,anchor:'center'}).setLngLat(lngLat(p)).addTo(map)
      el.setAttribute('aria-hidden','true')
    }else me.setLngLat(lngLat(p))
  }
  try{
    map=new ml.Map({container,style:offlineStyle(release.manifest,registration.url,geometry),center:lngLat(geometry.bounds[0]),zoom:15,maxZoom:19,scrollZoom:false,dragRotate:false,pitchWithRotate:false,renderWorldCopies:false,attributionControl:false,fadeDuration:reduced?0:150})
    map.on('error',e=>fail(e.error||e))
    map.on('webglcontextlost',()=>fail(Error('Map graphics context lost.')))
    map.touchZoomRotate?.disableRotation()
    for(const arrow of routeDirectionMarkers(geometry)){
      const el=document.createElement('div');el.className='route-direction-marker';el.setAttribute('aria-hidden','true')
      const tip=document.createElement('span');tip.textContent='▲';tip.style.transform=`rotate(${arrow.angle}deg)`;el.append(tip)
      arrows.push(new ml.Marker({element:el,anchor:'center'}).setLngLat(lngLat(arrow.point)).addTo(map))
    }
    stops.forEach((stop,i)=>{
      const el=document.createElement('div')
      el.className=stopClass(i,cur)+' nob-vector-stop'
      el.textContent=String(i+1)
      const marker=new ml.Marker({element:el,anchor:'center'}).setLngLat(lngLat(stop.coords)).addTo(map)
      el.setAttribute('aria-hidden','true')
      markers.push(marker)
    })
    setUser(user)
    // Initial fit is nonanimated so data can load before the user interacts.
    const bounds=new ml.LngLatBounds()
    geometry.bounds.forEach(p=>bounds.extend(lngLat(p)))
    map.fitBounds(bounds,{padding:30,maxZoom:17.5,duration:0})
    observer=new ResizeObserver(()=>{if(!closed)map.resize()})
    observer.observe(container)
    map.once('load',()=>{if(!closed&&!failed)onReady()})
    return {map,fit,locate,setProgress,setUser,destroy}
  }catch(e){destroy();throw e}
}
