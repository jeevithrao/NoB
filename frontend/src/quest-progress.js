// The stamp is exclusively a projection of server-confirmed quest state.
const kinds = new Set(['quiz','observation','reflection','photo','historical_photo'])
const outcomes = new Set([null,'completed','skipped'])
const fail = () => { throw new Error('Quest progress could not be verified. Refresh before trying again.') }
export function validateQuestState(data, sessionId, version, stopIds) {
  if (!data || data.session_id !== sessionId || data.content_version !== version ||
      typeof data.locked !== 'boolean' || !Array.isArray(data.quests) || data.quests.length > 100) fail()
  const ids = new Set(), stops = new Set(stopIds)
  const quests = data.quests.map(q => {
    if (!q || typeof q.id !== 'string' || !q.id || ids.has(q.id) || !stops.has(q.stop_id) ||
        !kinds.has(q.kind) || !outcomes.has(q.outcome) || typeof q.prompt !== 'string' ||
        !q.prompt.trim() || !(q.hint === null || typeof q.hint === 'string') ||
        !Array.isArray(q.choices) || !q.choices.every(c => typeof c === 'string') ||
        (q.kind === 'quiz' ? q.choices.length < 2 || q.choices.length > 6 : q.choices.length !== 0) ||
        typeof q.stop_visited !== 'boolean' || typeof q.completion_supported !== 'boolean' ||
        (q.photo_saved !== undefined && (typeof q.photo_saved !== 'boolean' || q.photo_saved && (!['photo','historical_photo'].includes(q.kind) || q.outcome !== 'completed'))) ||
        Object.hasOwn(q,'correct_option_index')) fail()
    const ref=q.historical_reference??null
    if(ref!==null){
      const fields=['image_id','title','era','credit','source_url','rights','rights_note']
      if(q.kind!=='historical_photo'||typeof ref!=='object'||fields.some(k=>typeof ref[k]!=='string'||!ref[k].trim())||
        !['public_domain','cc0','cc_by','cc_by_sa','written_permission'].includes(ref.rights))fail()
      try{const url=new URL(ref.source_url);if(url.protocol!=='https:'||url.username||url.password)fail()}catch{fail()}
    }
    if(q.kind==='historical_photo'&&q.completion_supported&&!ref)fail()
    ids.add(q.id)
    return {id:q.id, stop_id:q.stop_id, kind:q.kind, prompt:q.prompt, hint:q.hint,
      choices:q.choices.slice(), outcome:q.outcome, stop_visited:q.stop_visited,
      completion_supported:q.completion_supported,photo_saved:q.photo_saved===true,historical_reference:ref===null?null:Object.fromEntries(['image_id','title','era','credit','source_url','rights','rights_note'].map(k=>[k,ref[k]]))}
  })
  // The API sends only unlocked prompts. The ordered piece manifest contains
  // identifiers/outcomes, never future questions. Old offline caches are accepted.
  const pieces = data.pieces ?? quests.map(q=>({id:q.id,outcome:q.outcome}))
  if (!Array.isArray(pieces)||pieces.length>100||pieces.some(q=>!q||typeof q.id!=='string'||!q.id||!outcomes.has(q.outcome))||new Set(pieces.map(q=>q.id)).size!==pieces.length) fail()
  const pieceMap = new Map(pieces.map(q=>[q.id,q.outcome]))
  if(quests.some(q=>!pieceMap.has(q.id)||pieceMap.get(q.id)!==q.outcome))fail()
  const unlockedStops=data.unlocked_stop_ids??quests.filter(q=>q.stop_visited).map(q=>q.stop_id)
  if(!Array.isArray(unlockedStops)||unlockedStops.some(id=>!stops.has(id)))fail()
  const revealed = pieces.filter(q => q.outcome === 'completed').map(q => q.id)
  const skipped = pieces.filter(q => q.outcome === 'skipped').length
  const p = data.progress
  const unlocked = pieces.length > 0 && revealed.length === pieces.length
  if (!p || p.total !== pieces.length || p.completed !== revealed.length || p.skipped !== skipped ||
      p.stamp_unlocked !== unlocked || !Array.isArray(p.revealed_quest_ids) ||
      JSON.stringify(p.revealed_quest_ids) !== JSON.stringify(revealed)) fail()
  return {session_id:sessionId,content_version:version,locked:data.locked,quests,pieces,unlocked_stop_ids:[...new Set(unlockedStops)],
    progress:{total:pieces.length,completed:revealed.length,skipped,revealed_quest_ids:revealed,stamp_unlocked:unlocked}}
}
export function questAttemptBody(quest, version, action, selected) {
  if (!Number.isSafeInteger(version) || version < 1 || !quest || quest.outcome === 'completed') fail()
  if (action === 'skip' && quest.outcome === null && quest.stop_visited) return {content_version:version,action:'skip'}
  if (action !== 'complete' || !quest.stop_visited || !quest.completion_supported) fail()
  if (quest.kind === 'quiz') {
    if (!Number.isInteger(selected) || selected < 0 || selected >= quest.choices.length) fail()
    return {content_version:version,action:'complete',choice_index:selected}
  }
  if (quest.kind === 'observation' || quest.kind === 'reflection') return {content_version:version,action:'complete',acknowledged:true}
  fail()
}
// Each quest owns a non-overlapping segment of the same artwork. The final
// shorter row stretches to fill the canvas rather than leaving blank pieces.
export function stampSegments(count) {
  if (!Number.isInteger(count) || count < 1 || count > 100) return []
  const cols = Math.ceil(Math.sqrt(count)), rows = Math.ceil(count / cols)
  return Array.from({length:count},(_,i) => {
    const row = Math.floor(i / cols), col = i % cols
    const width = Math.min(cols,count-row*cols)
    return [row/rows*100, (width-col-1)/width*100, (rows-row-1)/rows*100, col/width*100]
  })
}
