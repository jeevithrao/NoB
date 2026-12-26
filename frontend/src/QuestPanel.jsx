import {useEffect, useRef, useState} from 'react'
import StampMark from './StampMark.jsx'
import {validateQuestState, questAttemptBody, stampSegments} from './quest-progress.js'
import './quest-panel.css'

const networkMessage = 'Reconnect to refresh quests. Your walk and audio can continue offline.'
const cacheKey=live=>live?.owner&&live.session?.id&&Number.isSafeInteger(live.sessionVersion)?'nob.quest.'+live.owner+'.'+live.session.id+'.'+live.sessionVersion:null
function cachedState(live,storage){try{const key=cacheKey(live);if(key&&storage){return validateQuestState(JSON.parse(storage.getItem(key)),live.session.id,live.sessionVersion,live.stops.map(s=>s.id))}}catch{}return null}
function deadline(task, ms=15000) {
  const controller = new AbortController()
  let timer
  const timeout = new Promise((_,reject) => {
    timer=setTimeout(() => {controller.abort(); reject(new Error('Quest request timed out. Refresh to check saved progress.'))},ms)
  })
  return Promise.race([Promise.resolve().then(()=>task(controller.signal)),timeout]).finally(()=>clearTimeout(timer))
}

// No local answer keys or optimistic awards. The live session and owner must
// still match before each network operation, including after the arrival sync.
export function useQuestProgress({live,api,flush,isCurrent,online,sealed,storage,queueOffline,getPending}) {
  const enabled=Boolean(live && !live.test && live.session?.id && Number.isSafeInteger(live.sessionVersion) && live.sessionVersion>0)
  const [data,setData]=useState(()=>cachedState(live,storage)), [busy,setBusy]=useState(''), [error,setError]=useState(''), [feedback,setFeedback]=useState('')
  const operation=useRef(''), mounted=useRef(false), confirmed=useRef(data)
  const pendingFor=()=>{try{const p=getPending?.();return p?.sessionId===live?.session?.id&&p?.contentVersion===live?.sessionVersion?p.questAttempts||[]:[]}catch{return []}}
  const [pending,setPending]=useState(pendingFor)
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
  const current=()=>mounted.current && enabled && isCurrent()
  const read=async()=>{
    const raw=await deadline(signal=>api.sessions.quests(live.session.id,signal))
    return validateQuestState(raw,live.session.id,live.sessionVersion,live.stops.map(s=>s.id))
  }
  const save=data=>{if(current()){confirmed.current=data;setData(data);try{const key=cacheKey(live);if(key&&storage)storage.setItem(key,JSON.stringify(data))}catch{}setPending(pendingFor())}}
  const canStart=()=>current() && !sealed.current && !operation.current && online
  async function refresh(){
    if(!canStart())return
    operation.current='refresh';setBusy('refresh');setError('')
    try{
      await deadline(()=>flush())
      if(!current()||sealed.current)return
      save(await read())
      if(pending.length&&!pendingFor().length)setFeedback('Queued answers checked. Review any unrevealed stamp pieces.')
    }catch(e){if(current())setError(e.message||networkMessage)}
    finally{operation.current='';if(current())setBusy('')}
  }
  async function attempt(id,action,selected){
    if(!online&&current()&&!sealed.current&&!operation.current&&queueOffline){
      setError('');setFeedback('')
      try{
        const saved=confirmed.current
        const quest=saved?.quests.find(q=>q.id===id)
        if(!quest||saved.locked)throw new Error('Connect once to download these quests.')
        const local=getPending?.()
        const visited=quest.stop_visited||Boolean(local?.sessionId===live.session.id&&local.events.some(e=>e.stopId===quest.stop_id&&e.type==='arrived'))
        const body=questAttemptBody({...quest,stop_visited:visited},live.sessionVersion,action,selected)
        const record=queueOffline(id,body)
        setPending(record.questAttempts)
        setFeedback('Answer saved on this device. Stamp pieces unlock only after synchronization.')
      }catch(e){setError(e.message||networkMessage)}
      return
    }
    if(!canStart())return
    operation.current='submit';setBusy('submit');setError('');setFeedback('')
    try{
      await deadline(()=>flush())
      if(!current()||sealed.current)return
      const before=await read()
      if(!current()||sealed.current)return
      save(before)
      const quest=before.quests.find(q=>q.id===id)
      if(before.locked||!quest)throw new Error('This quest is no longer available.')
      // A prior request or another tab may already have completed it.
      if(quest.outcome==='completed'){setFeedback('Quest already completed.');return}
      if(action==='skip' && quest.outcome==='skipped'){setFeedback('Quest already skipped.');return}
      const body=questAttemptBody(quest,live.sessionVersion,action,selected)
      const result=await deadline(signal=>api.sessions.attemptQuest(live.session.id,id,body,signal))
      if(!current()||sealed.current)return
      if(!result||result.quest_id!==id||!['completed','skipped','incorrect'].includes(result.outcome))
        throw new Error('Quest response could not be verified. Refresh before trying again.')
      // Re-read authoritative outcomes, including any simultaneous changes.
      const after=await read()
      if(!current()||sealed.current)return
      save(after)
      const latest=after.quests.find(q=>q.id===id)
      setFeedback(latest?.outcome==='completed'?'Stamp piece revealed!':result.outcome==='incorrect'?'Not quite. Try another answer.':latest?.outcome==='skipped'?'Quest skipped. You can return before finishing the walk.':'Refresh to check your quest.')
    }catch(e){
      if(current())setError((e.message||networkMessage)+' Refresh to check before retrying.')
    }finally{operation.current='';if(current())setBusy('')}
  }
  async function uploadPhoto(id,file){
    if(!canStart()||!file||file.size<1||file.size>8*1024*1024)return
    operation.current='submit';setBusy('submit');setError('');setFeedback('')
    try{
      await deadline(()=>flush())
      if(!current()||sealed.current)return
      const before=await read()
      if(!current()||sealed.current)return
      save(before)
      const q=before.quests.find(q=>q.id===id)
      if(!q||!['photo','historical_photo'].includes(q.kind)||!q.completion_supported||before.locked||!q.stop_visited)throw new Error('Visit and sync this checkpoint first.')
      if(q.outcome==='completed'){setFeedback('Quest already completed.');return}
      const result=await deadline(signal=>api.sessions.uploadQuestPhoto(live.session.id,id,live.sessionVersion,file,signal),30000)
      if(!current()||sealed.current)return
      if(result?.quest_id!==id||result.outcome!=='completed')throw new Error('Photo upload could not be verified.')
      const after=await read();if(!current()||sealed.current)return
      save(after)
      if(!after.quests.some(x=>x.id===id&&x.outcome==='completed'))throw new Error('Refresh to verify your photo quest reward.')
      setFeedback('Photo quest completed. Manage your private photo in Settings.')
    }catch(e){if(current())setError((e.message||networkMessage)+' Refresh to verify before trying again.')}
    finally{operation.current='';if(current())setBusy('')}
  }
  async function loadReference(id){
    if(!current()||!online)throw new Error('Connect to view the historical reference.')
    const blob=await deadline(signal=>api.sessions.questReference(live.session.id,id,signal))
    if(!current())throw new Error('Walk changed. Reopen the quest.')
    return blob
  }
  return {enabled,data,busy,error,feedback,refresh,attempt,uploadPhoto,loadReference,operation,confirmed,pending,offlineEnabled:Boolean(queueOffline),localVisited:stopId=>{try{const local=getPending?.();return Boolean(local?.sessionId===live?.session.id&&local.events.some(e=>e.stopId===stopId&&e.type==='arrived'))}catch{return false}}}
}

export function QuestStamp({data,slug,label}) {
  if(!data?.progress?.total)return null
  const {progress,quests}=data
  const revealed=new Set(progress.revealed_quest_ids)
  const segments=stampSegments(quests.length)
  return <div className="quest-stamp-wrap">
    <div className={'quest-stamp-art'+(progress.stamp_unlocked?' unlocked':'')} role="img" aria-label={progress.completed+' of '+progress.total+' stamp pieces revealed'}>
      {quests.map((q,i)=>revealed.has(q.id)&&<div key={q.id} className="quest-stamp-layer" style={{clipPath:'inset('+segments[i].map(v=>v+'%').join(' ')+')'}}>
        <div className="quest-stamp-inner"><StampMark slug={slug}/></div>
      </div>)}
    </div>
    <div><strong>{progress.stamp_unlocked?'Stamp unlocked':label||'Your neighbourhood stamp'}</strong>
      <p className="quest-caption">{progress.completed} of {progress.total} pieces revealed{progress.skipped>0?' · '+progress.skipped+' skipped':''}</p>
      <progress value={progress.completed} max={progress.total} aria-label="Stamp pieces revealed"/>
    </div>
  </div>
}

const rightsLabels={public_domain:'Public domain',cc0:'CC0',cc_by:'CC BY',cc_by_sa:'CC BY-SA',written_permission:'Used with permission'}
function PhotoQuestInput({disabled,onUpload,online,reference,onReference}) {
  const [file,setFile]=useState(null),[preview,setPreview]=useState(''),[consent,setConsent]=useState(false),[error,setError]=useState('')
  const [oldUrl,setOldUrl]=useState(''),[loadingReference,setLoadingReference]=useState(false),[referenceError,setReferenceError]=useState('')
  const alive=useRef(false)
  useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
  useEffect(()=>()=>{if(oldUrl)URL.revokeObjectURL(oldUrl)},[oldUrl])
  async function viewReference(){
    if(loadingReference||!online)return
    setLoadingReference(true);setReferenceError('')
    try{const blob=await onReference();if(alive.current)setOldUrl(URL.createObjectURL(blob))}
    catch(e){if(alive.current)setReferenceError(e.message||'Could not load reference.')}
    finally{if(alive.current)setLoadingReference(false)}
  }
  const choose=e=>{
    const next=e.target.files?.[0]
    setConsent(false);setError('');setFile(null);setPreview('')
    if(!next)return
    if(next.size<1||next.size>8*1024*1024||!['image/jpeg','image/png','image/webp'].includes(next.type)){setError('Choose a JPEG, PNG or WebP photo up to 8 MB.');return}
    setFile(next);setPreview(URL.createObjectURL(next))
  }
  useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview)},[preview])
  return <div className="quest-photo-input">
    <p className="quest-caption">{reference?'Recreate the historical view from a safe, permitted position. Compare what has changed.':'Take or select a photo of the landmark.'} Avoid faces, private details and restricted photography.</p>
    {reference&&<div className="quest-reference-details">
      <strong>{reference.title} · {reference.era}</strong>
      <p className="quest-caption">{reference.credit} · {rightsLabels[reference.rights]}. {reference.rights_note}</p>
      <a className="quest-text-btn" href={reference.source_url} target="_blank" rel="noopener noreferrer">Historical source and credit</a>
      {!oldUrl&&<button type="button" className="quest-text-btn" disabled={!online||loadingReference} onClick={viewReference}>{loadingReference?'Loading historical photo…':'View historical photo'}</button>}
      {referenceError&&<p role="alert">{referenceError}</p>}
    </div>}
    {reference&&oldUrl&&<div className="quest-comparison">
      <figure><img className="quest-private-preview" src={oldUrl} alt={reference.title+' — '+reference.era}/><figcaption>{reference.era}</figcaption></figure>
      <figure>{preview?<img className="quest-private-preview" src={preview} alt="Your present-day comparison"/>:<div className="quest-comparison-empty">Choose your present-day photo</div>}<figcaption>Today</figcaption></figure>
    </div>}
    {!online?<p className="quest-caption">Connect to upload. Photos are not queued or stored locally by this app.</p>:<>
      <label className="quest-photo-label">Choose photo<input type="file" accept="image/jpeg,image/png,image/webp" disabled={disabled||Boolean(reference&&!oldUrl)} onChange={choose}/></label>
      {preview&&!reference&&<img className="quest-private-preview" src={preview} alt="Selected photo preview"/>}
      {file&&<label className="quest-photo-consent"><input type="checkbox" checked={consent} disabled={disabled} onChange={e=>setConsent(e.target.checked)}/>I confirm I can upload this photo. Store a private, resized copy in my account. I can delete it in Settings.</label>}
      {error&&<p role="alert">{error}</p>}
      <button type="button" className="btn-primary" disabled={disabled||!file||!consent||Boolean(reference&&!oldUrl)} onClick={()=>onUpload(file)}>Upload private photo</button>
    </>}
  </div>
}

function QuestCard({quest,stop,disabled,onAttempt,onUpload,onReference,online}) {
  const [selected,setSelected]=useState(null)
  const [hint,setHint]=useState(false)
  const done=quest.outcome==='completed', skipped=quest.outcome==='skipped', isPhoto=['photo','historical_photo'].includes(quest.kind)
  return <article className="quest-item">
    <p className="quest-caption">{stop?.n||'Checkpoint'} · {done?'Completed':skipped?'Skipped':!quest.stop_visited?'Not visited':'Ready'}</p>
    <h3>{quest.prompt}</h3>
    {done&&isPhoto&&<p className="quest-caption">{quest.photo_saved?'Private photo saved · Settings → My quest photos':'Photo removed · stamp piece retained'}</p>}
    {!done && <>
      {quest.hint&&<button type="button" className="quest-text-btn" aria-expanded={hint} onClick={()=>setHint(x=>!x)}>{hint?'Hide hint':'Show hint'}</button>}
      {hint&&<p className="quest-hint">{quest.hint}</p>}
      {!quest.completion_supported?<p className="quest-caption">Photo submissions are not available yet.</p>:!quest.stop_visited?<p className="quest-caption">Visit this checkpoint and sync your arrival first.</p>:quest.kind==='quiz'&&
        <fieldset className="quest-options"><legend>Choose one answer</legend>{quest.choices.map((choice,i)=><label key={i}><input type="radio" name={'quest-'+quest.id} checked={selected===i} disabled={disabled} onChange={()=>setSelected(i)}/><span>{choice}</span></label>)}</fieldset>}
      {isPhoto&&quest.completion_supported&&quest.stop_visited&&<PhotoQuestInput key={quest.historical_reference?.image_id||quest.id} disabled={disabled} online={online} reference={quest.historical_reference} onReference={()=>onReference(quest.id)} onUpload={file=>onUpload(quest.id,file)}/>}
      <div className="quest-actions">
        {!isPhoto&&quest.completion_supported&&quest.stop_visited&&<button type="button" className="btn-primary" disabled={disabled||(quest.kind==='quiz'&&selected===null)} onClick={()=>onAttempt(quest.id,'complete',selected)}>{quest.kind==='quiz'?'Check answer':'Mark complete'}</button>}
        {!skipped&&<button type="button" className="quest-text-btn" disabled={disabled} onClick={()=>onAttempt(quest.id,'skip')}>Skip quest</button>}
      </div>
    </>}
  </article>
}

export default function QuestPanel({controller:q,live,walk,cur,online,finishing}) {
  const [show,setShow]=useState(false)
  if(!q.enabled)return null
  // Existing walks with no quests keep the original audio experience.
  if(q.data?.quests.length===0&&!q.error)return null
  if(!q.data&&!q.error&&online)return null
  const disabled=(!online&&!q.offlineEnabled)||Boolean(q.busy)||finishing||q.data?.locked||(online&&Boolean(q.error))
  const current=live.stops[cur]?.id
  const ordered=q.data?[...q.data.quests.filter(x=>x.stop_id===current),...q.data.quests.filter(x=>x.stop_id!==current)]:[]
  return <section className="quest-panel" aria-label="Walk quests">
    {q.data&&<QuestStamp data={q.data} slug={walk.neighbourhood}/>}
    {!online&&<p className="quest-caption" role="status">{q.offlineEnabled&&q.data?'Offline · Answers are saved for verification on reconnect.':networkMessage}</p>}
    {q.pending.length>0&&<p role="status" className="quest-caption">{q.pending.length} quest {q.pending.length===1?'attempt':'attempts'} waiting to sync</p>}
    {q.error&&<p role="alert" className="quest-caption">{q.error}</p>}
    {q.feedback&&<p role="status" className="quest-feedback">{q.feedback}</p>}
    <div className="quest-actions">
      {ordered.length>0&&<button className="btn-ghost" type="button" aria-expanded={show} onClick={()=>setShow(x=>!x)}>{show?'Hide quests':'View quests'}</button>}
      <button type="button" className="quest-text-btn" disabled={!online||Boolean(q.busy)||finishing} onClick={q.refresh}>{q.busy?'Syncing…':'Refresh quests'}</button>
    </div>
    {show&&ordered.map(quest=><QuestCard key={quest.id} quest={{...quest,stop_visited:quest.stop_visited||(!online&&q.localVisited(quest.stop_id))}} stop={live.stops.find(s=>s.id===quest.stop_id)} disabled={disabled||q.pending.some(p=>p.questId===quest.id)} onAttempt={q.attempt} onUpload={q.uploadPhoto} onReference={q.loadReference} online={online}/>)}
  </section>
}
