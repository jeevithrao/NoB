import test from 'node:test'
import assert from 'node:assert/strict'
import * as kit from '../../docs/frontend-kit/api.js'
import * as canonical from '../src/api.js'

test('reference client and production client have exactly the same exports', () => {
  assert.deepEqual(Object.keys(kit), Object.keys(canonical))
  for (const name of Object.keys(canonical)) assert.equal(kit[name], canonical[name])
})
test('repeated query parameters and structured API errors use the real implementation', async () => {
  let url
  const api = kit.createApi({baseUrl:'https://example.test', fetchImpl:async input => {
    url = new URL(input)
    return new Response(JSON.stringify({error:{code:'VALIDATION_ERROR',message:'Invalid query',fields:{q:'Bad search'}}}), {status:422,headers:{'Content-Type':'application/json'}})
  }})
  await assert.rejects(api.tours.list({theme:['Heritage','Nature'],q:'old town'}), err => {
    assert.ok(err instanceof canonical.ApiError)
    assert.equal(err.code,'VALIDATION_ERROR');assert.equal(err.status,422)
    assert.deepEqual(err.fields,{q:'Bad search'})
    return true
  })
  assert.deepEqual(url.searchParams.getAll('theme'),['Heritage','Nature'])
  assert.equal(url.searchParams.get('q'),'old town')
})
test('reference client also has the mutation timeout and does not blindly retry', async()=>{
  let calls = 0
  const api = kit.createApi({baseUrl:'https://example.test',timeoutMs:20,fetchImpl:()=>{calls++;return new Promise(()=>{})}})
  await assert.rejects(api.purchases.buy('walk-id'), err => err.network === true && /timed out/i.test(err.message))
  assert.equal(calls,1)
})
test('format helpers keep current display spacing and handle unrated and invalid values', () => {
  assert.equal(kit.metaLine({distance_km:1.5,duration_min:60}),'1.5 km · 60 min')
  assert.equal(kit.metaLine({distance_km:null,duration_min:60}),'60 min')
  assert.equal(kit.formatDistance(0),'0 km')
  assert.equal(kit.formatDuration(null),'')
  assert.equal(kit.starString(4.5),'★★★★★')
  assert.equal(kit.starString(-3),'☆☆☆☆☆')
  assert.equal(kit.starString(12),'★★★★★')
})
