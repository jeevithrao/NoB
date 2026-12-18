export function fail(message){return Object.assign(new Error(message),{nob:true})}

export function readOutbox(storage,owner){
  if(!owner)return null
  try{
    const raw=storage.getItem('nob.pending.'+owner)
    const p=JSON.parse(raw||storage.getItem('nob.pending')||'null')
    if(!p||p.userId!==owner)return null
    if(!p.tourId||!Array.isArray(p.events))throw Error('invalid record')
    return {...p,contentVersion:p.contentVersion??null,sessionId:p.sessionId||null}
  }catch{throw fail('Saved walk progress cannot be read. Do not clear browser storage; contact support.')}
}

export function writeOutbox(storage,owner,p){
  try{
    const key='nob.pending.'+owner
    // Copy a legacy record before removing it; never remove another account's data.
    if(p)storage.setItem(key,JSON.stringify(p))
    const legacy=JSON.parse(storage.getItem('nob.pending')||'null')
    if(legacy?.userId===owner)storage.removeItem('nob.pending')
    if(!p)storage.removeItem(key)
  }catch{throw fail('Unable to save walk progress on this device. Free storage and retry before closing the walk.')}
}

export function appendOutbox(storage,owner,identity,events,completed=false){
  if(!owner)throw fail('Sign in before recording progress.')
  const cur=readOutbox(storage,owner),version=identity.contentVersion??null
  if(cur&&(cur.tourId!==identity.tourId||cur.contentVersion!==version||(cur.sessionId&&identity.sessionId&&cur.sessionId!==identity.sessionId)))throw fail('Another walk has unsynchronized progress. Reconnect and sync it before continuing.')
  const p=cur||{userId:owner,tourId:identity.tourId,sessionId:identity.sessionId||null,contentVersion:version,events:[],completed:false}
  if(p.completed&&events.length)throw fail('Completion is already pending. Reconnect to finish synchronization.')
  const ids=new Set(p.events.map(e=>e.id))
  for(const e of events){if(!e.id||!e.stopId)throw fail('Invalid walk event.');if(!ids.has(e.id)){p.events.push({...e,at:new Date(e.at).toISOString()});ids.add(e.id)}}
  p.sessionId=p.sessionId||identity.sessionId||null
  p.completed=p.completed||completed
  writeOutbox(storage,owner,p)
  return p
}

export function sameOutbox(a,b){return !!a&&!!b&&a.userId===b.userId&&a.tourId===b.tourId&&a.contentVersion===b.contentVersion&&(!a.sessionId||!b.sessionId||a.sessionId===b.sessionId)}

export function checkSession(session,expected){
  if(!session?.id||session.tour_id!==expected.tourId||(session.content_version??null)!==(expected.contentVersion??null)||(expected.sessionId&&session.id!==expected.sessionId)||session.completed)throw fail('Walk session or content version changed. Progress has been retained; reconnect or contact support.')
  return session
}

export async function drainOutbox({storage,owner,isCurrent,start,send,complete,summary,onProgress=()=>{},onComplete=()=>{}}){
  const ensure=()=>{if(!isCurrent())throw fail('Account changed. Progress remains saved for the original walker.')}
  const reload=expected=>{ensure();const p=readOutbox(storage,owner);if(!sameOutbox(p,expected))throw fail('Saved progress changed during synchronization. Reopen the walk.');return p}
  ensure()
  let p=readOutbox(storage,owner)
  if(!p)return null
  if(!p.sessionId){
    // Only recover previously stored legacy events; new versioned walks must start online.
    if(p.contentVersion!==null)throw fail('Versioned progress is missing its authorized session. Contact support.')
    const s=checkSession(await start(p.tourId,null),p)
    p=reload(p);p.sessionId=s.id;writeOutbox(storage,owner,p)
  }
  while(p.events.length){
    const batch=p.events.slice(0,200)
    const r=await send(p.sessionId,batch)
    checkSession(r?.session,p)
    if(!Number.isInteger(r.accepted)||!Number.isInteger(r.duplicate)||r.accepted+r.duplicate!==batch.length)throw fail('The server did not acknowledge the complete event batch.')
    p=reload(p)
    const acknowledged=new Set(batch.map(e=>e.id))
    // Preserve events appended while the request was in flight.
    onProgress(p,r.session)
    p.events=p.events.filter(e=>!acknowledged.has(e.id))
    writeOutbox(storage,owner,p)
  }
  if(p.completed){
    const done=await complete(p.sessionId)
    p=reload(p)
    if(!done?.completed||done.id!==p.sessionId||(done.content_version??null)!==p.contentVersion||p.events.length)throw fail('Completion could not be confirmed. Progress remains saved.')
    const result=await summary(p.sessionId)
    p=reload(p)
    if(!result?.completed||result.session_id!==p.sessionId||result.tour_id!==p.tourId||p.events.length)throw fail('Completion summary could not be confirmed.')
    await onComplete(p,result)
    reload(p);writeOutbox(storage,owner,null)
    return result
  }
  // Synchronous read/clear; never clear newly appended events.
  p=reload(p)
  if(!p.events.length&&!p.completed)writeOutbox(storage,owner,null)
  return null
}
