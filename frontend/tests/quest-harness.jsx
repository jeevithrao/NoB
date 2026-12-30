import {useEffect,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import QuestPanel,{useQuestProgress,QuestStamp} from '../src/QuestPanel.jsx'
import AchievementPostcard from '../src/AchievementPostcard.jsx'
import QuestPassport from '../src/QuestPassport.jsx'
import {appendOutbox,appendQuestAttempt,readOutbox,drainOutbox} from '../src/walk-outbox.js'
const stops=[{id:'s1',n:'Market'},{id:'s2',n:'Temple'}]
const live={session:{id:'session'},sessionVersion:3,owner:'walker',stops}
const walk={t:'Market and temple',tag:'Malleshwaram',neighbourhood:'malleshwaram'}
const identity={tourId:'tour',sessionId:'session',contentVersion:3}
const owner=live.owner
const definitions=[
  {id:'q1',stop_id:'s1',kind:'quiz',prompt:'Which tree?',hint:'Look around',choices:['Neem','Banyan'],outcome:null,stop_visited:true,completion_supported:true},
  {id:'q2',stop_id:'s2',kind:'observation',prompt:'Find a doorway',hint:null,choices:[],outcome:null,stop_visited:false,completion_supported:true}
]
if(new URLSearchParams(location.search).get('historical')==='1'){
  definitions[0]={...definitions[0],kind:'historical_photo',choices:[],prompt:'Recreate this historic view',hint:null,historical_reference:{image_id:'archive',title:'Historic market',era:'c. 1920',credit:'Fixture creator',source_url:'https://example.test/archive',rights:'cc0',rights_note:'Synthetic test fixture'}}
}
window.fixture={writes:0,flushes:0,valid:true,visit:()=>appendOutbox(localStorage,owner,identity,[{id:'arrive2',stopId:'s2',type:'arrived',at:new Date()}])}
const progress=()=>{const revealed=definitions.filter(q=>q.outcome==='completed').map(q=>q.id);return {total:2,completed:revealed.length,skipped:definitions.filter(q=>q.outcome==='skipped').length,revealed_quest_ids:revealed,stamp_unlocked:revealed.length===2}}
const api={sessions:{
  quests:async()=>({session_id:'session',content_version:window.fixture.valid?3:4,locked:false,quests:structuredClone(definitions.filter(q=>q.stop_visited)),pieces:definitions.map(q=>({id:q.id,outcome:q.outcome})),unlocked_stop_ids:definitions.filter(q=>q.stop_visited).map(q=>q.stop_id),progress:progress()}),
  questReference:async(sid,id)=>{
    if(sid!=='session'||id!=='q1')throw Error('Invalid reference request')
    const canvas=document.createElement('canvas');canvas.width=20;canvas.height=20
    canvas.getContext('2d').fillRect(0,0,20,20)
    return new Promise(resolve=>canvas.toBlob(resolve,'image/webp'))
  },
  uploadQuestPhoto:async(sid,id,version,file)=>{
    if(sid!=='session'||id!=='q1'||version!==3||!file.size||!window.fixture.flushes)throw Error('Invalid photo request')
    window.fixture.writes++
    definitions[0].outcome='completed';definitions[0].photo_saved=true
    return {quest_id:id,outcome:'completed',progress:progress()}
  },
  attemptQuest:async(sid,id,body)=>{
    if(sid!=='session'||body.content_version!==3||!window.fixture.flushes)throw Error('Invalid request')
    window.fixture.writes++
    const q=definitions.find(x=>x.id===id)
    if(body.action==='skip')q.outcome='skipped'
    else if(q.kind==='quiz'&&body.choice_index!==1)return {quest_id:id,outcome:'incorrect',progress:progress()}
    else if(q.stop_visited)q.outcome='completed'
    else throw Error('Not visited')
    return {quest_id:id,outcome:q.outcome,progress:progress()}
  }
}}
function Test(){
  const [online,setOnline]=useState(true)
  const [finish,setFinish]=useState(false)
  const [cur,setCur]=useState(0)
  const sealed=useRef(false)
  const controller=useQuestProgress({live,api,flush:async()=>{window.fixture.flushes++;return drainOutbox({storage:localStorage,owner,isCurrent:()=>true,send:async(_,batch)=>{definitions[1].stop_visited=true;return {accepted:batch.length,duplicate:0,session:{id:'session',tour_id:'tour',content_version:3,completed:false}}},attempt:api.sessions.attemptQuest})},isCurrent:()=>true,online,sealed,storage:localStorage,getPending:()=>readOutbox(localStorage,owner),queueOffline:(id,body)=>appendQuestAttempt(localStorage,owner,identity,id,body,'queued-'+id)})
  useEffect(()=>{if(online)controller.refresh()},[online,cur])
  return <><button type="button" onClick={()=>setOnline(x=>!x)}>Toggle network</button>
    <button type="button" onClick={()=>{window.fixture.visit();setCur(1)}}>Next fixture checkpoint</button>
    <button type="button" onClick={()=>{sealed.current=true;setFinish(true)}}>Finish fixture</button>
    {finish?<><QuestStamp data={controller.confirmed.current} slug={walk.neighbourhood}/><AchievementPostcard summary={{completed:true,tour_name:walk.t,distance_km:1.2,duration_min:45,quest_stamp:controller.confirmed.current}} walk={walk}/></>:<QuestPanel controller={controller} live={live} walk={walk} cur={cur} online={online} finishing={finish}/>}</>
}
const archive=Array.from({length:13},(_,i)=>({
  session_id:'archive-'+i,tour_id:'tour-'+i,tour_name:i===0?'Unlocked historic walk':'Partial walk '+i,
  completed_at:'2026-12-25T12:00:00Z',neighbourhood_name:'Malleshwaram',neighbourhood_slug:'malleshwaram',
  distance_km:1.2,duration_min:45,quest_stamp:{quests:[{id:'a'},{id:'b'}],progress:{total:2,completed:i===0?2:1,skipped:0,revealed_quest_ids:i===0?['a','b']:['a'],stamp_unlocked:i===0}}
}))
const archiveApi={me:{questAchievements:async({limit,cursor})=>{
  const offset=cursor?archive.findIndex(x=>x.session_id===cursor)+1:0
  const items=archive.slice(offset,offset+limit)
  return {items,next_cursor:offset+limit<archive.length?items.at(-1).session_id:null}
}}}
createRoot(document.getElementById('root')).render(new URLSearchParams(location.search).get('passport')==='1'?<QuestPassport api={archiveApi}/>:<Test/>)
