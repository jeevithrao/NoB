import test from 'node:test'
import assert from 'node:assert/strict'
import {mapGeometry,normalizeDownload,pickDownload} from '../src/download-store.js'
const stops=[{id:'a',coords:[12.9,77.6]},{id:'b',coords:[12.91,77.61]}]
const route={type:'LineString',coordinates:[[77.6,12.9],[77.62,12.905],[77.61,12.91]]}
test('recorded GeoJSON swaps axes and preserves every bend and stop in bounds',()=>{
 const g=mapGeometry(stops,route)
 assert.equal(g.source,'recorded')
 assert.deepEqual(g.line,[[12.9,77.6],[12.905,77.62],[12.91,77.61]])
 assert.deepEqual(g.bounds,[...g.line,...stops.map(s=>s.coords)])
 assert.deepEqual(route.coordinates,[[77.6,12.9],[77.62,12.905],[77.61,12.91]])
})
test('absent, corrupt and degenerate routes use straight-line stop order',()=>{
 for(const r of [null,undefined,{type:'Point',coordinates:[77,12]},{type:'LineString',coordinates:[[77,12],[77,12]]},{type:'LineString',coordinates:[[77,12],[181,12]]},{type:'LineString',coordinates:[[77,12],[77,91]]},{type:'LineString',coordinates:[['77',12],[77,13]]}]){
  const g=mapGeometry(stops,r);assert.equal(g.source,'straight');assert.deepEqual(g.line,stops.map(s=>s.coords))
 }
 assert.equal(mapGeometry([stops[0]],null).line.length,1)
 assert.equal(mapGeometry([],null).bounds.length,0)
})
test('resuming an older downloaded walk renders its saved route, not latest route',()=>{
 const raw={tour_id:'t',content_version:1,route,stops:stops.map(s=>({id:s.id,name:s.id,lat:s.coords[0],lng:s.coords[1],audio_url:'https://nob.test/'+s.id+'.mp3'}))}
 const saved={...normalizeDownload('t',raw),sessionId:'active'}
 const latest=normalizeDownload('t',{...raw,content_version:2,route:null})
 const candidate=pickDownload(latest,saved,null,'t')
 assert.equal(candidate.contentVersion,1)
 assert.equal(mapGeometry(candidate.stops,candidate.route).source,'recorded')
 assert.deepEqual(mapGeometry(candidate.stops,candidate.route).line,mapGeometry(stops,route).line)
})
