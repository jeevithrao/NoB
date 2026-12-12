import {validateMapManifest,manifestError,createLocalMapSource,coversWalk} from './offline-map-contract.js'

const MANIFEST_PATH='/maps/bengaluru/manifest.json'
const DB='nob-offline-maps-v1', STORE='releases', KEY='bengaluru'
const checkAbort=signal=>{if(signal?.aborted)throw signal.reason||manifestError('Map download cancelled.')}

export async function verifyMapBlob(manifest,blob,{signal,cryptoImpl=globalThis.crypto}={}){
  const m=validateMapManifest(manifest)
  checkAbort(signal)
  if(!(blob instanceof Blob)||blob.size!==m.bytes)throw manifestError('Offline map file is incomplete.')
  const h=new Uint8Array(await blob.slice(0,127).arrayBuffer())
  if(h.length!==127||String.fromCharCode(...h.slice(0,7))!=='PMTiles'||h[7]!==3||h[99]!==1)throw manifestError('Invalid PMTiles v3 vector archive.')
  const v=new DataView(h.buffer)
  for(let i=8;i<72;i+=16){
    const offset=v.getBigUint64(i,true),length=v.getBigUint64(i+8,true)
    if((i!==40&&length===0n)||(length>0n&&(offset<127n||offset+length>BigInt(blob.size))))throw manifestError('Invalid map archive section.')
  }
  const bounds=Array.from({length:4},(_,i)=>v.getInt32(102+i*4,true)/1e7)
  if(h[100]!==m.minZoom||h[101]!==m.maxZoom||bounds.some((b,i)=>b!==m.bounds[i]))throw manifestError('Map header does not match the release coverage.')
  if(!cryptoImpl?.subtle)throw manifestError('Secure map verification is unavailable on this device.')
  checkAbort(signal)
  const digest=await cryptoImpl.subtle.digest('SHA-256',await blob.arrayBuffer())
  checkAbort(signal)
  const hex=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')
  if(hex!==m.sha256)throw manifestError('Map checksum does not match. Download again.')
  return {manifest:m,blob}
}

async function readBounded(response,max,signal,onProgress=()=>{}){
  if(response.status!==200||!response.body)throw manifestError('Map download is unavailable. Try again online.')
  const length=response.headers.get('content-length')
  if(length!==null&&(!/^\d+$/.test(length)||Number(length)>max))throw manifestError('Map download exceeds the allowed size.')
  const reader=response.body.getReader()
  let n=0,parts=[]
  try{
    while(true){
      checkAbort(signal)
      const {done,value}=await reader.read()
      checkAbort(signal)
      if(done)break
      n+=value.byteLength
      if(n>max)throw manifestError('Map download exceeds the allowed size.')
      parts.push(value);onProgress(n)
    }
    return new Blob(parts)
  }catch(e){try{await reader.cancel()}catch{}throw e}
  finally{reader.releaseLock()}
}

export function openMapRepository(indexedDBImpl=globalThis.indexedDB){
  if(!indexedDBImpl)return Promise.reject(manifestError('Offline map storage is unavailable.'))
  return new Promise((resolve,reject)=>{
    const req=indexedDBImpl.open(DB,1)
    let blocked=false
    req.onupgradeneeded=()=>{req.result.createObjectStore(STORE)}
    req.onerror=()=>reject(manifestError('Offline map storage could not be opened.'))
    req.onblocked=()=>{blocked=true;reject(manifestError('Close other NoB tabs and try again.'))}
    req.onsuccess=()=>{
      const db=req.result
      if(blocked){db.close();return}
      db.onversionchange=()=>db.close()
      resolve({
        close:()=>db.close(),
        read:()=>new Promise((ok,no)=>{
          const tx=db.transaction(STORE,'readonly'),r=tx.objectStore(STORE).get(KEY)
          tx.oncomplete=()=>ok(r.result||{generation:null,release:null})
          tx.onabort=()=>no(manifestError('Could not read saved map.'))
          tx.onerror=()=>no(manifestError('Could not read saved map.'))
        }),
        replace:(expected,release,signal)=>new Promise((ok,no)=>{
          // CAS + put in one readwrite transaction. A stale update cannot
          // overwrite a newer download or undo a removal in another tab.
          const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE),r=store.get(KEY)
          let failure
          const abort=()=>{failure=signal?.reason||manifestError('Map download cancelled.');try{tx.abort()}catch{}}
          signal?.addEventListener('abort',abort,{once:true})
          const cleanup=()=>signal?.removeEventListener('abort',abort)
          tx.oncomplete=()=>{cleanup();ok()}
          tx.onabort=()=>{cleanup();no(failure||manifestError('Could not save map. Check available storage and retry.'))}
          tx.onerror=()=>{failure=manifestError('Could not save map. Check available storage and retry.')}
          if(signal?.aborted){abort();return}
          r.onsuccess=()=>{
            if((r.result?.generation??null)!==expected){failure=manifestError('Map storage changed in another tab. Try again.');tx.abort();return}
            try{checkAbort(signal);store.put({generation:globalThis.crypto.randomUUID(),release},KEY)}
            catch(e){failure=e;tx.abort()}
          }
        }),
      })
    }
  })
}

export async function fetchMapManifest({fetchImpl=globalThis.fetch,signal}={}){
  checkAbort(signal)
  const response=await fetchImpl(MANIFEST_PATH,{signal,redirect:'error',cache:'no-store',credentials:'same-origin'})
  const raw=await readBounded(response,16384,signal)
  let m
  try{m=validateMapManifest(JSON.parse(await raw.text()))}catch(e){throw manifestError('No valid offline map release is available.')}
  checkAbort(signal)
  return m
}

export async function downloadOfflineMap({repository,fetchImpl=globalThis.fetch,signal,onProgress=()=>{},expectedManifest}={}){
  const own=!repository,repo=repository||await openMapRepository()
  try{
    checkAbort(signal)
    const before=await repo.read()
    const options={signal,redirect:'error',cache:'no-store',credentials:'same-origin'}
    const m=await fetchMapManifest({fetchImpl,signal})
    if(expectedManifest&&JSON.stringify(validateMapManifest(expectedManifest))!==JSON.stringify(m))throw manifestError('Map release changed. Check availability again before downloading.')
    checkAbort(signal)
    // Never replace a verified identical archive merely to refresh metadata.
    if(before.release?.manifest?.sha256===m.sha256){
      try{
        const verified=await verifyMapBlob(m,before.release.blob,{signal})
        checkAbort(signal)
        // Guard against a simultaneous remove/update even on the reuse path.
        if((await repo.read()).generation!==before.generation)throw manifestError('Map storage changed in another tab. Try again.')
        onProgress({phase:'ready',received:m.bytes,total:m.bytes})
        return verified.manifest
      }catch(e){checkAbort(signal);if((await repo.read()).generation!==before.generation)throw e}
    }
    onProgress({phase:'download',received:0,total:m.bytes})
    const archive=await fetchImpl(m.path,options)
    const blob=await readBounded(archive,m.bytes,signal,n=>onProgress({phase:'download',received:n,total:m.bytes}))
    checkAbort(signal)
    onProgress({phase:'verify',received:blob.size,total:m.bytes})
    const release=await verifyMapBlob(m,blob,{signal})
    checkAbort(signal)
    await repo.replace(before.generation,release,signal)
    onProgress({phase:'ready',received:m.bytes,total:m.bytes})
    return m
  }finally{if(own)repo.close()}
}

export async function getOfflineMap({repository,points,signal}={}){
  const own=!repository,repo=repository||await openMapRepository()
  try{
    checkAbort(signal)
    const {release}=await repo.read()
    if(!release)return null
    const verified=await verifyMapBlob(release.manifest,release.blob,{signal})
    if(points&&!coversWalk(verified.manifest,points))return null
    return {...verified,source:createLocalMapSource(verified.manifest,verified.blob)}
  }finally{if(own)repo.close()}
}

export async function removeOfflineMap({repository}={}){
  const own=!repository,repo=repository||await openMapRepository()
  try{const before=await repo.read();await repo.replace(before.generation,null)}
  finally{if(own)repo.close()}
}
