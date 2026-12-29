import {useEffect, useRef, useState} from 'react'
import './party-walk.css'

function PartyRoster({party,stops}) {
  return <div className="party-roster">
    {party.members.map(m=><div key={m.slot} className="party-member"><span><strong>{m.you?'You':m.slot===0?'Host':'Walker '+(m.slot+1)}</strong>{m.you&&m.slot===0?' · Host':''}</span><span>{m.completed?'Finished':m.stops_visited?Math.min(m.stops_visited,stops)+' / '+stops+' stops':'Ready to start'}</span></div>)}
  </div>
}

function useParty(api,live,enabled=true,pollSolo=false) {
  const [party,setParty]=useState(null),[loaded,setLoaded]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const generation=useRef(0), partyRef=useRef(null)
  useEffect(()=>{
    if(!enabled||!live.sessionVersion)return
    let alive=true, inFlight=false
    const refresh=async()=>{
      if(inFlight)return
      inFlight=true
      const g=generation.current
      try{const result=await api.sessions.party(live.session.id);if(alive&&g===generation.current){partyRef.current=result;setParty(result);setLoaded(true);setError('')}}
      catch(e){if(alive&&g===generation.current){setError(e.message||'Could not refresh party.');setLoaded(true)}}
      finally{inFlight=false}
    }
    refresh()
    const timer=setInterval(()=>{if(pollSolo||partyRef.current)refresh()},5000)
    window.addEventListener("online",refresh)
    return()=>{alive=false;clearInterval(timer);window.removeEventListener("online",refresh)}
  },[live.session.id,enabled])
  const change=async(fn)=>{
    if(busy)return
    generation.current++;setBusy(true);setError('')
    try{const result=await fn();partyRef.current=result;setParty(result);setLoaded(true)}
    catch(e){setError(e.message||'Could not join the party.')}
    finally{generation.current++;setBusy(false)}
  }
  return {party,loaded,error,busy,change}
}

export function PartyLobby({api,live,onStart,walk}) {
  const {party,loaded,error,busy,change}=useParty(api,live,true,true)
  const [code,setCode]=useState(''),[copied,setCopied]=useState(false)
  const [sharing,setSharing]=useState(false)
  const share=async()=>{
    if(sharing)return
    setSharing(true);setCopied(false)
    try{
      if(navigator.share)await navigator.share({title:'Footnotes walking party',text:'Join '+walk.t+' on Footnotes. Party code: '+party.code.toUpperCase()})
      else {await navigator.clipboard.writeText(party.code.toUpperCase());setCopied(true)}
    }catch{}finally{setSharing(false)}
  }
  return <div className="party-lobby">
    <p className="party-eyebrow">Walk together</p>
    <h1>{walk.t}</h1>
    <p>Explore the same walk with friends. Each person hears their own audio and gets a quest from the checkpoint's available variants.</p>
    {party?<section className="party-card">
      <div className="party-code"><span>Party code</span><strong>{party.code.toUpperCase()}</strong></div>
      <button className="btn-ghost" type="button" onClick={share} disabled={sharing}>{copied?'Copied!':'Share code'}</button>
      <PartyRoster party={party} stops={live.stops.length}/>
      <p className="party-note">Everyone needs their own access to this walk. Start when your group is ready.</p>
    </section>:<section className="party-card">
      <button className="btn-ghost" type="button" disabled={!loaded||busy} onClick={()=>change(()=>api.sessions.createParty(live.session.id))}>Create a party</button>
      <form onSubmit={e=>{e.preventDefault();change(()=>api.sessions.joinParty(live.session.id,code.trim()))}}>
        <label htmlFor="party-code">Have a code?</label>
        <div className="party-join"><input id="party-code" value={code} onChange={e=>setCode(e.target.value.toUpperCase().replace(/[^0-9A-F]/g,''))} maxLength={12} placeholder="Enter code" autoCapitalize="characters" autoComplete="off"/><button className="btn-ghost" disabled={!loaded||busy||code.length!==12}>Join</button></div>
      </form>
    </section>}
    {error&&<p role="alert" className="party-note">{error}</p>}
    <button className="btn-primary" type="button" disabled={busy||!loaded} onClick={onStart}>{party?'Start walk with party':'Continue solo'}</button>
  </div>
}

export function PartyStatus({api,live}) {
  const {party,error}=useParty(api,live)
  if(!party)return null
  return <details className="party-status"><summary>Walking party · {party.members.length} {party.members.length===1?'walker':'walkers'}</summary>
    <div className="party-code"><span>Invite code</span><strong>{party.code.toUpperCase()}</strong></div>
    <PartyRoster party={party} stops={live.stops.length}/>
    {error&&<p role="status" className="party-note">Connection lost · showing last known progress.</p>}
  </details>
}
