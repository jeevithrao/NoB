import {useEffect,useRef,useState} from 'react'
import './quest-panel.css'

function PhotoItem({photo,api,onDelete}){
  const [url,setUrl]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const mounted=useRef(false)
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
  useEffect(()=>()=>{if(url)URL.revokeObjectURL(url)},[url])
  async function view(){
    if(busy)return
    setBusy(true);setError('')
    try{
      const blob=await api.sessions.questPhoto(photo.session_id,photo.quest_id)
      if(mounted.current)setUrl(URL.createObjectURL(blob))
    }catch(e){if(mounted.current)setError(e.message||'Could not load the photo.')}
    finally{if(mounted.current)setBusy(false)}
  }
  async function remove(){
    if(busy||!window.confirm('Delete this private photo? Your earned stamp piece will remain.'))return
    setBusy(true);setError('')
    try{await api.sessions.deleteQuestPhoto(photo.session_id,photo.quest_id);if(mounted.current)onDelete(photo)}
    catch(e){if(mounted.current)setError(e.message||'Could not delete the photo. Try again.')}
    finally{if(mounted.current)setBusy(false)}
  }
  return <article className="quest-photo-library-item">
    <strong>{photo.tour_name}</strong>
    <p className="quest-caption">{new Date(photo.created_at).toLocaleDateString('en-IN')} · {Math.ceil(photo.size_bytes/1024)} KB</p>
    {url&&<img className="quest-private-preview" src={url} alt="Your private quest photo"/>}
    <div className="quest-actions">
      {url?<><a className="quest-text-btn" href={url} download="footnotes-quest-photo.webp">Download photo</a><button type="button" className="quest-text-btn" onClick={()=>setUrl('')}>Hide photo</button></>:<button type="button" className="quest-text-btn" disabled={busy} onClick={view}>{busy?'Please wait…':'View photo'}</button>}
      <button type="button" className="quest-text-btn" disabled={busy} onClick={remove}>Delete photo</button>
    </div>
    {error&&<p role="alert">{error}</p>}
  </article>
}
export default function MyQuestPhotos({api}){
  const [rows,setRows]=useState(null),[error,setError]=useState(''),[retry,setRetry]=useState(0)
  useEffect(()=>{
    let dead=false;setError('');setRows(null)
    api.me.questPhotos().then(data=>{if(!Array.isArray(data)||data.length>50)throw Error('Invalid photo list.');if(!dead)setRows(data)})
      .catch(e=>{if(!dead)setError(e.message||'Could not load photos.')})
    return()=>{dead=true}
  },[api,retry])
  return <section className="quest-photo-library" aria-label="My quest photos">
    <p className="quest-caption">Only you can view these saved photos. They are resized and stripped of image metadata. Deletion removes the active copy; backup retention may apply.</p>
    {error?<><p role="alert">{error}</p><button className="btn-ghost" type="button" onClick={()=>setRetry(n=>n+1)}>Retry</button></>:rows===null?<p role="status">Loading your photos…</p>:rows.length===0?<p className="quest-caption">You have no saved quest photos.</p>:<>
      <p className="quest-caption">{rows.length} of 50 private photos</p>
      {rows.map(photo=><PhotoItem key={photo.session_id+':'+photo.quest_id} photo={photo} api={api} onDelete={item=>setRows(old=>old.filter(x=>x.session_id!==item.session_id||x.quest_id!==item.quest_id))}/>)}
    </>}
  </section>
}
