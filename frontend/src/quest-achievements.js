// Validate the minimal server archive; never synthesize pieces from local data.
const fail=()=>{throw Error('Quest achievements could not be verified. Refresh to try again.')}
const text=(x,max=1000)=>typeof x==='string'&&x.trim().length>0&&x.length<=max
const metric=x=>x===null||(typeof x==='number'&&Number.isFinite(x)&&x>=0)
export function validateArchivedStamp(data){
  if(!data||!Array.isArray(data.quests)||data.quests.length<1||data.quests.length>100)fail()
  const ids=data.quests.map(q=>q?.id)
  if(!ids.every(id=>text(id,80))||new Set(ids).size!==ids.length)fail()
  const p=data.progress
  if(!p||p.total!==ids.length||!Number.isSafeInteger(p.completed)||!Number.isSafeInteger(p.skipped)||
    p.completed<0||p.skipped<0||p.completed+p.skipped>p.total||!Array.isArray(p.revealed_quest_ids)||
    p.revealed_quest_ids.length!==p.completed||new Set(p.revealed_quest_ids).size!==p.completed||
    JSON.stringify(p.revealed_quest_ids)!==JSON.stringify(ids.filter(id=>p.revealed_quest_ids.includes(id)))||
    p.stamp_unlocked!==(p.completed===p.total))fail()
  return {quests:ids.map(id=>({id})),progress:{total:p.total,completed:p.completed,skipped:p.skipped,revealed_quest_ids:p.revealed_quest_ids.slice(),stamp_unlocked:p.stamp_unlocked}}
}
export function validateAchievementPage(raw,limit=12,cursor=null){
  if(!raw||!Array.isArray(raw.items)||raw.items.length>limit||!(raw.next_cursor===null||text(raw.next_cursor,80)))fail()
  const seen=new Set()
  const items=raw.items.map(row=>{
    if(!row||!text(row.session_id,80)||seen.has(row.session_id)||row.session_id===cursor||!text(row.tour_id,80)||!text(row.tour_name)||
      !text(row.completed_at,100)||!Number.isFinite(Date.parse(row.completed_at))||
      !(row.neighbourhood_name===null||text(row.neighbourhood_name,255))||
      !(row.neighbourhood_slug===null||text(row.neighbourhood_slug,120))||
      !metric(row.distance_km)||!(row.duration_min===null||Number.isSafeInteger(row.duration_min)&&row.duration_min>=0))fail()
    seen.add(row.session_id)
    return {session_id:row.session_id,tour_id:row.tour_id,tour_name:row.tour_name,completed_at:row.completed_at,
      neighbourhood_name:row.neighbourhood_name,neighbourhood_slug:row.neighbourhood_slug,distance_km:row.distance_km,
      duration_min:row.duration_min,quest_stamp:validateArchivedStamp(row.quest_stamp)}
  })
  if(raw.next_cursor!==null&&(items.length!==limit||raw.next_cursor!==items.at(-1)?.session_id))fail()
  return {items,next_cursor:raw.next_cursor}
}
