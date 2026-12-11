// Loaded only after the local archive has passed verification.
import * as ml from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import {PMTiles} from 'pmtiles'
import {mapGeometry} from './download-store.js'
import {coversWalk} from './offline-map-contract.js'

ml.setWorkerUrl(workerUrl)
const scheme='nob-local-map'
const archives=new Map()
let serial=0
const lngLat=([lat,lng])=>[lng,lat]
const collection=features=>({type:'FeatureCollection',features})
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

export function offlineStyle(manifest,tileUrl,geometry){
  const recorded=geometry.source==='recorded'
  const features=geometry.line.length>1?[{type:'Feature',properties:{},geometry:{type:'LineString',coordinates:geometry.line.map(lngLat)}}]:[]
  const roadWidth=['interpolate',['linear'],['zoom'],11,.5,15,1.8,19,5]
  const layer=(id,type,sourceLayer,paint,filter)=>({id,type,source:'city','source-layer':sourceLayer,paint,...(filter?{filter}:{})})
  const polygons=['==',['geometry-type'],'Polygon']
  const lines=['==',['geometry-type'],'LineString']
  return {version:8,sources:{
    city:{type:'vector',tiles:[tileUrl],bounds:manifest.bounds,minzoom:manifest.minZoom,maxzoom:manifest.maxZoom},
    walk:{type:'geojson',data:collection(features)},
  },layers:[
    {id:'paper',type:'background',paint:{'background-color':'#F0E8DB'}},
    layer('earth','fill','earth',{'fill-color':'#F0E8DB'},polygons),
    layer('landuse','fill','landuse',{'fill-color':['match',['get','kind'],'park','#D4DCC3','forest','#D0D9C1','grass','#DEE1CB','#E8DECD'],'fill-opacity':.75},polygons),
    layer('water','fill','water',{'fill-color':'#BACFD0'},polygons),
    layer('buildings','fill','buildings',{'fill-color':'#CDBDA6','fill-outline-color':'#B5A38C','fill-opacity':.82},polygons),
    layer('road-casing','line','roads',{'line-color':'#C8B89F','line-width':['+',roadWidth,1.8]},lines),
    layer('roads','line','roads',{'line-color':'#FAF7F1','line-width':roadWidth},lines),
    {id:'walk-casing',type:'line',source:'walk',layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':'#2E2520','line-width':8,...(recorded?{}:{'line-dasharray':[1,1.6]})}},
    {id:'walk-line',type:'line',source:'walk',layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':'#E8845F','line-width':4,...(recorded?{}:{'line-dasharray':[1,1.6]})}},
  ]}
}

export function createOfflineRenderer({container,release,stops,route,cur=0,user=null,reduced=false,onFailure=()=>{},onReady=()=>{}}){
  const geometry=mapGeometry(stops,route)
  if(!coversWalk(release.manifest,geometry.bounds))throw Error('Saved map does not cover this walk.')
  const registration=register(release)
  let map,closed=false,failed=false,me=null,observer
  const markers=[]
  function destroy(){
    if(closed)return
    closed=true
    observer?.disconnect()
    me?.remove()
    markers.forEach(m=>m.remove())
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
