import {useEffect, useRef, useState} from 'react'
import StampMark from './StampMark.jsx'
import {validateQuestState, questAttemptBody, stampSegments} from './quest-progress.js'
import './quest-panel.css'

const networkMessage = 'Reconnect to refresh quests. Your walk and audio can continue offline.'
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
export function useQuestProgress({live,api,flush,isCurrent,online,sealed}) {
  const enabled=Boolean(live && !live.test && live.session?.id && Number.isSafeInteger(live.sessionVersion) && live.sessionVersion>0)
  const [data,setData]=useState(null), [busy,setBusy]=useState(''), [error,setError]=useState(''), [feedback,setFeedback]=useState('')
  const operation=useRef(''), mounted=useRef(false), confirmed=useRef(null)
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
  const current=()=>mounted.current && enabled && isCurrent()
  const read=async()=>{
    const raw=await deadline(signal=>api.sessions.quests(live.session.id,signal))
    return validateQuestState(raw,live.session.id,live.sessionVersion,live.stops.map(s=>s.id))
  }
  const save=data=>{if(current()){confirmed.current=data;setData(data)}}
  const canStart=()=>current() && !sealed.current && !operation.current && online
  async function refresh(){
    if(!canStart())return
    operation.current='refresh';setBusy('refresh');setError('')
    try{
      await deadline(()=>flush())
      if(!current()||sealed.current)return
      save(await read())
    }catch(e){if(current())setError(e.message||networkMessage)}
    finally{operation.current='';if(current())setBusy('')}
  }
  async function attempt(id,action,selected){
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
  return {enabled,data,busy,error,feedback,refresh,attempt,operation,confirmed}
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

function QuestCard({quest,stop,disabled,onAttempt}) {
  const [selected,setSelected]=useState(null)
  const [hint,setHint]=useState(false)
  const done=quest.outcome==='completed', skipped=quest.outcome==='skipped'
  return <article className="quest-item">
    <p className="quest-caption">{stop?.n||'Checkpoint'} · {done?'Completed':skipped?'Skipped':!quest.stop_visited?'Not visited':'Ready'}</p>
    <h3>{quest.prompt}</h3>
    {!done && <>
      {quest.hint&&<button type="button" className="quest-text-btn" aria-expanded={hint} onClick={()=>setHint(x=>!x)}>{hint?'Hide hint':'Show hint'}</button>}
      {hint&&<p className="quest-hint">{quest.hint}</p>}
      {!quest.completion_supported?<p className="quest-caption">Photo submissions are not available yet.</p>:!quest.stop_visited?<p className="quest-caption">Visit this checkpoint and sync your arrival first.</p>:quest.kind==='quiz'&&
        <fieldset className="quest-options"><legend>Choose one answer</legend>{quest.choices.map((choice,i)=><label key={i}><input type="radio" name={'quest-'+quest.id} checked={selected===i} disabled={disabled} onChange={()=>setSelected(i)}/><span>{choice}</span></label>)}</fieldset>}
      <div className="quest-actions">
        {quest.completion_supported&&quest.stop_visited&&<button type="button" className="btn-primary" disabled={disabled||(quest.kind==='quiz'&&selected===null)} onClick={()=>onAttempt(quest.id,'complete',selected)}>{quest.kind==='quiz'?'Check answer':'Mark complete'}</button>}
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
  const disabled=!online||Boolean(q.busy)||finishing||q.data?.locked||Boolean(q.error)
  const current=live.stops[cur]?.id
  const ordered=q.data?[...q.data.quests.filter(x=>x.stop_id===current),...q.data.quests.filter(x=>x.stop_id!==current)]:[]
  return <section className="quest-panel" aria-label="Walk quests">
    {q.data&&<QuestStamp data={q.data} slug={walk.neighbourhood}/>}
    {!online&&<p className="quest-caption" role="status">{networkMessage}</p>}
    {q.error&&<p role="alert" className="quest-caption">{q.error}</p>}
    {q.feedback&&<p role="status" className="quest-feedback">{q.feedback}</p>}
    <div className="quest-actions">
      {ordered.length>0&&<button className="btn-ghost" type="button" aria-expanded={show} onClick={()=>setShow(x=>!x)}>{show?'Hide quests':'View quests'}</button>}
      <button type="button" className="quest-text-btn" disabled={!online||Boolean(q.busy)||finishing} onClick={q.refresh}>{q.busy?'Syncing…':'Refresh quests'}</button>
    </div>
    {show&&ordered.map(quest=><QuestCard key={quest.id} quest={quest} stop={live.stops.find(s=>s.id===quest.stop_id)} disabled={disabled} onAttempt={q.attempt}/>)}
  </section>
}
