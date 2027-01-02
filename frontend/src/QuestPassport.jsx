import {useEffect,useState} from 'react'
import {QuestStamp} from './QuestPanel.jsx'
import AchievementPostcard from './AchievementPostcard.jsx'
import {validateAchievementPage} from './quest-achievements.js'
import './quest-panel.css'

const LIMIT=12
export default function QuestPassport({api}){
  const [items,setItems]=useState([]),[cursor,setCursor]=useState(null),[next,setNext]=useState(null)
  const [loading,setLoading]=useState(true),[error,setError]=useState(''),[retry,setRetry]=useState(0)
  const [loaded,setLoaded]=useState(false),[expanded,setExpanded]=useState(null)
  useEffect(()=>{
    const controller=new AbortController()
    let active=true
    const timer=setTimeout(()=>controller.abort(),15000)
    setLoading(true);setError('')
    api.me.questAchievements({limit:LIMIT,cursor,signal:controller.signal})
      .then(raw=>validateAchievementPage(raw,LIMIT,cursor))
      .then(page=>{
        if(!active)return
        setItems(old=>cursor?[...old,...page.items.filter(x=>!old.some(y=>y.session_id===x.session_id))]:page.items)
        setNext(page.next_cursor);setLoaded(true)
      }).catch(e=>{if(active)setError(controller.signal.aborted?'Achievement request timed out. Check your connection.':e.message||'Could not load quest achievements.')})
      .finally(()=>{clearTimeout(timer);if(active)setLoading(false)})
    return()=>{active=false;clearTimeout(timer);controller.abort()}
  },[api,cursor,retry])
  function refresh(){setCursor(null);setNext(null);setItems([]);setLoaded(false);setExpanded(null);setLoading(true);setRetry(n=>n+1)}
  return <section className="passport-quests" aria-label="Quest achievements">
    <div className="passport-quests-heading"><h2>Quest achievements</h2>
      <button className="quest-text-btn" type="button" disabled={loading} onClick={refresh}>Refresh</button></div>
    <p className="quest-caption">Every finished quest walk keeps its own stamp. Unlock all pieces to create a shareable postcard.</p>
    {!loaded&&loading&&<div role="status" className="passport-quests-skeleton"><div/><div/><span>Loading quest achievements…</span></div>}
    {error&&<div role="alert" className="quest-caption">{error} <button className="quest-text-btn" disabled={loading} onClick={()=>setRetry(n=>n+1)}>Retry</button></div>}
    {loaded&&!items.length&&!loading&&!error&&<p className="quest-caption">No quest walks completed yet. Finish a walk with quests to see your progress here.</p>}
    {items.map(item=>{
      const unlocked=item.quest_stamp.progress.stamp_unlocked
      const walk={t:item.tour_name,tag:item.neighbourhood_name||'Bangalore',neighbourhood:item.neighbourhood_slug}
      return <article className="passport-quest-card" key={item.session_id}>
        <h3>{item.tour_name}</h3>
        <p className="quest-caption">{[item.neighbourhood_name,new Date(item.completed_at).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'})].filter(Boolean).join(' · ')}</p>
        <QuestStamp data={item.quest_stamp} slug={walk.neighbourhood} label="Partial quest stamp"/>
        <p className="quest-caption">{[item.distance_km!=null?item.distance_km+' km route':null,item.duration_min!=null?item.duration_min+' min guide estimate':null].filter(Boolean).join(' · ')}</p>
        {unlocked&&<button type="button" className="quest-text-btn" aria-expanded={expanded===item.session_id} onClick={()=>setExpanded(id=>id===item.session_id?null:item.session_id)}>{expanded===item.session_id?'Close postcard':'Open postcard'}</button>}
        {unlocked&&expanded===item.session_id&&<AchievementPostcard summary={{...item,completed:true}} walk={walk}/>}
      </article>
    })}
    {loaded&&next&&!error&&<button type="button" className="btn-ghost" disabled={loading} onClick={()=>{setLoading(true);setCursor(next)}}>{loading?'Loading…':'Load more achievements'}</button>}
    {loaded&&loading&&!next&&<p role="status" className="quest-caption">Loading achievements…</p>}
  </section>
}
