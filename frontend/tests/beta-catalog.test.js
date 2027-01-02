import test from 'node:test'
import assert from 'node:assert/strict'
import { betaWalks, betaNeighbourhoods, betaReviews, featuredWalks } from '../src/beta-catalog.js'

const catalogue = [
  { id: 'm', neighbourhood: 'malleshwaram', t: 'Original walk', desc: 'Stop list', stops: [{ n: 'Private stop' }] },
  { id: 'b', neighbourhood: 'basavanagudi', t: 'Original walk B' },
  { id: 'c', neighbourhood: 'cubbon-park', t: 'Existing booked tour' },
  { id: 'dup', neighbourhood: 'malleshwaram' },
]

test('public discovery has only the three approved walks, in order', () => {
  const visible = betaWalks(catalogue)
  assert.deepEqual(visible.map(w => w.t), ['Malleshwaram', 'Basavanagudi', 'RT Nagar'])
  assert.deepEqual(visible.map(w => w.id), ['m', 'b', 'preview:rt-nagar'])
  assert.equal(catalogue.length, 4)
  assert.equal(catalogue[2].id, 'c')
  assert.equal(catalogue[0].t, 'Original walk')
  assert.equal(visible[0].stops[0].n, 'Private stop')
  assert.ok(!visible[0].overview.includes('Private stop'))
})

test('unconfigured RT Nagar is explicit non-purchasable preview with no invented route or price', () => {
  const rt = betaWalks(catalogue)[2]
  assert.equal(rt.previewOnly, true)
  assert.equal(rt.price, '')
  assert.equal(rt.distance, '')
  assert.equal(rt.stops.length, 0)
  assert.ok(rt.timingNote.includes('not been confirmed'))
})

test('a published RT Nagar from the API uses its real tour ID and metadata', () => {
  const rt = betaWalks([...catalogue, { id: 'rt-real', neighbourhood: 'r.t.-nagar', price: '₹150', stops: [{ n: 'Internal' }] }])[2]
  assert.equal(rt.previewOnly, false)
  assert.equal(rt.id, 'rt-real')
  assert.equal(rt.price, '₹150')
})

test('recommended timing windows exist for all public walks; temple-hours caveat retained', () => {
  const visible = betaWalks(catalogue)
  assert.ok(visible.every(w => w.recommendedWindows.length === 2 && w.timingNote))
  assert.ok(visible[1].recommendedWindows.includes('6:00–8:00 PM'))
  assert.match(visible[1].timingNote, /opening hours/)
})

test('neighbourhood discovery and promotional reviews follow the same allow-list', () => {
  assert.deepEqual(betaNeighbourhoods([{ slug: 'cubbon-park' }], catalogue).map(n => n.name), ['Malleshwaram', 'Basavanagudi', 'RT Nagar'])
  assert.deepEqual(betaReviews([{walkId:'m'}, {walkId:'c'}, {walkId:'b'}], catalogue).map(r => r.walkId), ['m', 'b'])
})

test('live discovery respects actual admin catalogue and coming-soon visibility',()=>{
  const data=[{id:'new',t:'New approved walk',neighbourhood:'rt-nagar',overview:'Admin story',recommendedWindows:['9 AM'],previewOnly:true}]
  assert.deepEqual(betaWalks(data,true),data)
  assert.deepEqual(betaWalks([],true),[])
  const hoods=betaNeighbourhoods([{slug:'rt-nagar',name:'RT Nagar'},{slug:'cubbon-park',name:'Cubbon Park'}],data,true)
  assert.equal(hoods.length,1);assert.equal(hoods[0].tagline,'Coming soon')
})

test('home featured stack starts with Basavanagudi, then Malleshwaram and RT Nagar', () => {
  const featured = featuredWalks(catalogue)
  assert.deepEqual(featured.map(w => w.t), ['Basavanagudi', 'Malleshwaram', 'RT Nagar'])
  assert.deepEqual(featured.map(w => w.id), ['b', 'm', 'preview:rt-nagar'])
  assert.equal(featured[2].previewOnly, true)
  assert.deepEqual(betaWalks(catalogue).map(w => w.id), ['m', 'b', 'preview:rt-nagar'])
})

test('live featured order preserves real walk objects, availability and input order', () => {
  const data = [
    { id: 'rt', neighbourhood: 'rt-nagar', previewOnly: true },
    { id: 'm', neighbourhood: 'malleshwaram' },
    { id: 'b', neighbourhood: 'basavanagudi', price: '₹199' },
    { id: 'else', neighbourhood: 'other' },
  ]
  const featured = featuredWalks(data, true)
  assert.deepEqual(featured.map(w => w.id), ['b', 'm', 'rt', 'else'])
  assert.equal(featured[0], data[2])
  assert.equal(featured[2], data[0])
  assert.equal(featured[2].previewOnly, true)
  assert.deepEqual(data.map(w => w.id), ['rt', 'm', 'b', 'else'])
  assert.deepEqual(featuredWalks([data[0], data[1]], true).map(w => w.id), ['m', 'rt'])
  assert.deepEqual(featuredWalks([], true), [])
})
