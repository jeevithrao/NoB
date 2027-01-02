import test from 'node:test'
import assert from 'node:assert/strict'
import {publicationBlockers} from '../src/editor.js'
const ready={is_published:false,draft_editable:true,problems:[],route:{coordinates:[[77.57,12.94],[77.571,12.941]]}}
test('saved eligible draft with no blockers can publish',()=>assert.deepEqual(publicationBlockers(ready),[]))
test('missing audio and server errors are preserved',()=>assert.deepEqual(publicationBlockers({...ready,problems:['Stop 21 (Centre of Indian Trade Unions) has no audio.']}),['Stop 21 (Centre of Indian Trade Unions) has no audio.']))
test('missing or degenerate route blocks publication without duplicate message',()=>{
  for(const route of [null,{coordinates:[]},{coordinates:[[77,12],[77,12]]}])assert.deepEqual(publicationBlockers({...ready,route}),['Save the verified walking route.'])
  assert.deepEqual(publicationBlockers({...ready,route:null,problems:['Save the verified walking route.']}),['Save the verified walking route.'])
})
test('protected, published, archived and unverified states fail closed',()=>{
  for(const change of [{draft_editable:false},{is_published:true},{archived_at:'2026-12-31'},{problems:null}])assert.ok(publicationBlockers({...ready,...change}).length)
})
