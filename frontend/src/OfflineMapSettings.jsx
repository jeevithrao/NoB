import {useEffect,useRef,useState} from 'react'
import {Map as MapIcon,Download,Trash2,RefreshCw} from 'lucide-react'
import {getOfflineMap,fetchMapManifest,downloadOfflineMap,removeOfflineMap} from './offline-map-store.js'

const size=bytes=>(bytes/1024/1024).toFixed(1)+' MiB'
const failure=e=>e?.nob?e.message:'Map operation failed. Check your connection or available device storage and try again.'

export default function OfflineMapSettings(){
  const [saved,setSaved]=useState(null)
  const [local,setLocal]=useState('checking')
  const [offer,setOffer]=useState(null)
  const [phase,setPhase]=useState('idle')
  const [progress,setProgress]=useState(null)
  const [message,setMessage]=useState('')
  const [error,setError]=useState('')
  const task=useRef(null)
  const mounted=useRef(false)
  const busy=phase!=='idle'||local==='checking'
  const refresh=async signal=>{
    try{
      const release=await getOfflineMap({signal})
      if(!mounted.current||signal?.aborted)return
      setSaved(release?.manifest||null);setLocal(release?'saved':'empty')
    }catch(e){
      if(!mounted.current||signal?.aborted)return
      setSaved(null);setLocal('unreadable')
    }
  }
  useEffect(()=>{
    mounted.current=true
    const ctl=new AbortController()
    refresh(ctl.signal)
    return ()=>{mounted.current=false;ctl.abort();task.current?.abort();task.current=null}
  },[])
  const run=async(kind,action)=>{
    if(task.current||!mounted.current)return
    const ctl=new AbortController()
    task.current=ctl
    setPhase(kind);setProgress(null);setError('');setMessage('')
    const timer=setTimeout(()=>ctl.abort(new Error('Map operation timed out.')),120000)
    try{await action(ctl.signal)}
    catch(e){
      if(mounted.current&&task.current===ctl){
        if(ctl.signal.aborted)setMessage('Map operation cancelled or timed out. Checking saved map…')
        else setError(failure(e))
      }
    }finally{
      clearTimeout(timer)
      if(mounted.current&&task.current===ctl){
        await refresh()
        if(mounted.current&&task.current===ctl){task.current=null;setPhase('idle');setProgress(null)}
      }
    }
  }
  const check=()=>run('check',async signal=>{
    setOffer(null)
    const m=await fetchMapManifest({signal})
    if(!signal.aborted&&mounted.current){
      setOffer(m)
      setMessage(saved?.sha256===m.sha256?'Your saved map is current.':'Map available. Review the size before downloading.')
    }
  })
  const download=()=>run('download',async signal=>{
    if(!offer)return
    const m=await downloadOfflineMap({signal,expectedManifest:offer,onProgress:p=>{if(!signal.aborted&&mounted.current)setProgress(p)}})
    if(mounted.current){setOffer(null);setMessage('Offline map saved on this device.')}
  })
  const remove=()=>{
    if(task.current||!window.confirm('Remove the offline map from this device? Walk audio and progress will be kept.'))return
    run('remove',async()=>{await removeOfflineMap();if(mounted.current){setOffer(null);setMessage('Offline map removed. Walk audio and progress are unchanged.')}})
  }
  const pct=progress?.total?Math.min(100,Math.floor(progress.received/progress.total*100)):0
  return <section className="settings-section nob-map-settings" aria-label="Offline maps">
    <h2>Offline maps</h2>
    <div className="nob-map-settings-card">
      <div className="nob-map-settings-head">
        <MapIcon size={20} strokeWidth={1.8} aria-hidden="true"/>
        <div><strong>Bengaluru walking map</strong>
          <p>{local==='checking'?'Checking this device…':local==='saved'?'Saved on this device · '+size(saved.bytes):local==='unreadable'?'Saved map could not be verified':'Not downloaded'}</p>
        </div>
      </div>
      <p>Central Bengaluru pilot coverage. Only walks inside the saved area show the basemap. Other walks use the route-only guide. Street and place labels are not yet available.</p>
      {saved&&<p>Map data: {saved.sourceDate}. Shared on this device, separate from your walk audio and account.</p>}
      {offer&&<div className="nob-map-offer"><strong>{size(offer.bytes)} · {offer.sourceDate}</strong><p>{saved?.sha256===offer.sha256?'Already saved.':'Download once on Wi-Fi before heading out.'}</p></div>}
      {phase==='download'&&<div className="nob-map-progress">
        <label htmlFor="nob-map-progress">{progress?.phase==='verify'?'Verifying map…':progress?.phase==='ready'?'Saving map…':progress?'Downloading · '+pct+'%':'Preparing download…'}</label>
        <progress id="nob-map-progress" max={100} value={progress?pct:undefined}/>
      </div>}
      <div className="nob-map-settings-actions">
        <button type="button" className="nob-map-action" disabled={busy} onClick={check}><RefreshCw size={15} aria-hidden="true"/>{saved?'Check for update':'Check map availability'}</button>
        {offer&&saved?.sha256!==offer.sha256&&<button type="button" className="nob-map-action primary" disabled={busy} onClick={download}><Download size={16} aria-hidden="true"/>{saved?'Update offline map':'Download offline map'}</button>}
        {(local==='saved'||local==='unreadable')&&<button type="button" className="nob-map-action" disabled={busy} onClick={remove}><Trash2 size={15} aria-hidden="true"/>Remove offline map</button>}
        {(phase==='check'||phase==='download')&&<button type="button" className="nob-map-action" onClick={()=>task.current?.abort()}>Cancel</button>}
      </div>
      {message&&<p role="status" className="nob-map-message">{message}</p>}
      {error&&<p role="alert" className="nob-map-error">{error}</p>}
      <p className="nob-map-note">Browser storage may be cleared or evicted. Check the saved map before going offline. Internet is still needed for initial sign-in and walk authorization.</p>
      <p className="nob-map-note"><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a> · <a href="https://docs.protomaps.com/basemaps/downloads" target="_blank" rel="noreferrer">Protomaps</a></p>
    </div>
  </section>
}
