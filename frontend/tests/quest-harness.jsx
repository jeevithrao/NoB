import {useEffect,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import QuestPanel,{useQuestProgress,QuestStamp} from '../src/QuestPanel.jsx'
const stops=[{id:'s1',n:'Market'},{id:'s2',n:'Temple'}]
const live={session:{id:'session'},sessionVersion:3,owner:'walker',stops}
const walk={neighbourhood:'malleshwaram'}
const definitions=[
  {id:'q1',stop_id:'s1',kind:'quiz',prompt:'Which tree?',hint:'Look around',choices:['Neem','Banyan'],outcome:null,stop_visited:true,completion_supported:true},
  {id:'q2',stop_id:'s2',kind:'observation',prompt:'Find a doorway',hint:null,choices:[],outcome:null,stop_visited:false,completion_supported:true}
]
window.fixture={writes:0,flushes:0,valid:true,visit:()=>{definitions[1].stop_visited=true}}
const progress=()=>{const revealed=definitions.filter(q=>q.outcome==='completed').map(q=>q.id);return {total:2,completed:revealed.length,skipped:definitions.filter(q=>q.outcome==='skipped').length,revealed_quest_ids:revealed,stamp_unlocked:revealed.length===2}}
const api={sessions:{
  quests:async()=>({session_id:'session',content_version:window.fixture.valid?3:4,locked:false,quests:structuredClone(definitions),progress:progress()}),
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
  const sealed=useRef(false)
  const controller=useQuestProgress({live,api,flush:async()=>{window.fixture.flushes++},isCurrent:()=>true,online,sealed})
  useEffect(()=>{if(online)controller.refresh()},[online])
  return <><button type="button" onClick={()=>setOnline(x=>!x)}>Toggle network</button>
    <button type="button" onClick={()=>{sealed.current=true;setFinish(true)}}>Finish fixture</button>
    {finish?<QuestStamp data={controller.confirmed.current} slug={walk.neighbourhood}/>:<QuestPanel controller={controller} live={live} walk={walk} cur={0} online={online} finishing={finish}/>}</>
}
createRoot(document.getElementById('root')).render(<Test/>)
