import {useEffect,useRef,useState} from 'react'
import StampMark from './StampMark.jsx'
import './quest-panel.css'

function wrap(ctx,text,width,limit=3){
  const words=String(text||'').split(/\s+/),lines=[]
  let line=''
  for(const word of words){
    const next=line?line+' '+word:word
    if(ctx.measureText(next).width>width&&line){lines.push(line);line=word}
    else line=next
  }
  if(line)lines.push(line)
  if(lines.length>limit)lines.splice(limit-1,lines.length-limit+1,lines[limit-1]+'…')
  return lines.map(x=>{while(x.length>1&&ctx.measureText(x).width>width)x=x.slice(0,-2)+'…';return x})
}
async function renderCard(summary,walk,svg){
  const canvas=document.createElement('canvas');canvas.width=1080;canvas.height=1350
  const ctx=canvas.getContext('2d');if(!ctx)throw Error('Image export is unavailable.')
  ctx.fillStyle='#f4f0ea';ctx.fillRect(0,0,1080,1350)
  ctx.strokeStyle='#416d60';ctx.lineWidth=3;ctx.strokeRect(46,46,988,1258)
  ctx.strokeStyle='#a88e72';ctx.lineWidth=1;ctx.strokeRect(58,58,964,1234)
  ctx.fillStyle='#416d60';ctx.textAlign='center';ctx.font='600 36px sans-serif'
  ctx.fillText('FOOTNOTES OF BANGALORE',540,142)
  ctx.font='26px sans-serif';ctx.fillText('NEIGHBOURHOOD WALK · ACHIEVEMENT',540,192)
  ctx.strokeStyle='#995f45';ctx.lineWidth=7;ctx.beginPath();ctx.arc(540,425,174,0,Math.PI*2);ctx.stroke()
  ctx.lineWidth=2;ctx.beginPath();ctx.arc(540,425,161,0,Math.PI*2);ctx.stroke()
  if(svg){
    const copy=svg.cloneNode(true);copy.setAttribute('width','220');copy.setAttribute('height','220');copy.setAttribute('xmlns','http://www.w3.org/2000/svg');copy.setAttribute('color','#995f45')
    const url=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(copy)],{type:'image/svg+xml'}))
    try{const im=new Image();await new Promise((resolve,reject)=>{im.onload=resolve;im.onerror=reject;im.src=url});ctx.drawImage(im,430,315,220,220)}finally{URL.revokeObjectURL(url)}
  }
  ctx.fillStyle='#995f45';ctx.font='600 28px sans-serif';ctx.fillText('STAMP UNLOCKED',540,636)
  ctx.fillStyle='#2e2520';ctx.font='600 62px Georgia, serif'
  const lines=wrap(ctx,summary.tour_name||walk.t,850)
  lines.forEach((line,i)=>ctx.fillText(line,540,720+i*69))
  const bottom=720+(lines.length-1)*69
  ctx.font='28px sans-serif';ctx.fillText(String(walk.tag||summary.neighbourhood?.name||'Bangalore'),540,bottom+53,840)
  ctx.strokeStyle='#c4b49f';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(130,1000);ctx.lineTo(950,1000);ctx.stroke()
  const pts=summary.quest_stamp.progress
  const values=[[pts.completed+'/'+pts.total,'Quests'],[summary.distance_km==null?'–':summary.distance_km+' km','Route distance'],[summary.duration_min==null?'–':summary.duration_min+' min','Guide estimate']]
  values.forEach(([v,label],i)=>{const x=240+i*300;ctx.fillStyle='#416d60';ctx.font='600 48px sans-serif';ctx.fillText(v,x,1084,260);ctx.font='26px sans-serif';ctx.fillStyle='#2e2520';ctx.fillText(label,x,1134,260)})
  ctx.font='24px sans-serif';ctx.fillStyle='#655345';ctx.fillText('A little more of Bangalore, discovered.',540,1242)
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('Could not create postcard.')),'image/png'))
}
export default function AchievementPostcard({summary,walk}){
  const [file,setFile]=useState(null),[preview,setPreview]=useState(''),[busy,setBusy]=useState(false),[note,setNote]=useState('')
  const mark=useRef(null),active=useRef(true)
  useEffect(()=>{active.current=true;return()=>{active.current=false}},[])
  useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview)},[preview])
  if(!summary?.completed||summary.offline||!summary.quest_stamp?.progress?.stamp_unlocked)return null
  const create=async()=>{
    if(busy)return
    setBusy(true);setNote('')
    try{const blob=await renderCard(summary,walk,mark.current?.querySelector('svg'));if(active.current){setFile(new File([blob],'footnotes-achievement.png',{type:'image/png'}));setPreview(URL.createObjectURL(blob))}}
    catch{if(active.current)setNote('Could not create the postcard. Please try again.')}
    finally{if(active.current)setBusy(false)}
  }
  const download=()=>{if(!preview)return;const a=document.createElement('a');a.href=preview;a.download=file.name;a.click()}
  const share=async()=>{if(!file)return;try{await navigator.share({files:[file],title:'Footnotes of Bangalore'})}catch(e){if(e.name!=='AbortError')setNote('Sharing is unavailable. You can download the image instead.')}}
  return <section className="quest-postcard" aria-label="Achievement postcard">
    <span ref={mark} hidden><StampMark slug={walk.neighbourhood}/></span>
    {!preview?<button type="button" className="btn-ghost" disabled={busy} onClick={create}>{busy?'Creating postcard…':'Preview achievement postcard'}</button>:<>
      <img className="quest-postcard-image" width="1080" height="1350" src={preview} alt="Your unlocked neighbourhood stamp, walk name, completed quests and planned route metrics"/>
      <div className="quest-actions"><button type="button" className="btn-primary" onClick={download}>Download image</button>
      {navigator.canShare?.({files:[file]})&&<button type="button" className="btn-ghost" onClick={share}>Share image</button>}</div>
    </>}
    {note&&<p role="status">{note}</p>}
  </section>
}
