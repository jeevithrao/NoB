import test from 'node:test'
import assert from 'node:assert/strict'
import {createApi} from '../src/api.js'

test('private photo requests preserve multipart boundaries and never cache bytes', async()=>{
  const values=new Map([['nob.access','fixture-token']]), calls=[]
  let type='image/webp', size=12
  const api=createApi({storage:{getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},fetchImpl:async(url,opt)=>{
    calls.push({url,opt})
    if(opt.method==='DELETE') return new Response(null,{status:204})
    if(url.endsWith('/photo') && opt.method==='GET') return new Response(new Uint8Array(size),{headers:{'content-type':type}})
    return new Response('[]',{headers:{'content-type':'application/json'}})
  }})
  const signal=new AbortController().signal
  await api.sessions.uploadQuestPhoto('session','quest',3,new File(['photo'],'example.jpg',{type:'image/jpeg'}),signal)
  const {opt}=calls[0]
  assert.equal(opt.signal,signal)
  assert.ok(opt.body instanceof FormData)
  assert.equal(opt.body.get('content_version'),'3')
  assert.equal(opt.body.get('consent'),'true')
  assert.equal(opt.body.get('file').name,'example.jpg')
  assert.equal(opt.headers['Content-Type'],undefined)
  assert.equal((await api.sessions.questPhoto('session','quest')).size,12)
  type='text/html'
  await assert.rejects(api.sessions.questPhoto('session','quest'),/Invalid private photo/)
  type='image/webp';size=512*1024+1
  await assert.rejects(api.sessions.questPhoto('session','quest'),/Invalid private photo size/)
  assert.equal(await api.sessions.deleteQuestPhoto('session','quest'),null)
  assert.deepEqual(await api.me.questPhotos(),[])
  for(const {opt} of calls){
    assert.equal(opt.headers.Authorization,'Bearer fixture-token')
    assert.equal(opt.cache,'no-store')
  }
})
