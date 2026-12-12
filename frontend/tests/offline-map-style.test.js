import test from 'node:test'
import assert from 'node:assert/strict'
import {validateStyleMin} from '@maplibre/maplibre-gl-style-spec'
import {offlineStyle} from '../src/offline-map-style.js'
const manifest={bounds:[77.54,12.91,77.64,13.04],minZoom:0,maxZoom:15}
const tileUrl='nob-local-map://fixture/{z}/{x}/{y}.mvt'
test('offline style passes installed MapLibre style specification for recorded, approximate and single-stop walks',()=>{
 for(const geometry of [{source:'recorded',line:[[12.97,77.59],[12.98,77.6]]},{source:'straight',line:[[12.97,77.59],[12.98,77.6]]},{source:'straight',line:[[12.97,77.59]]}]){
   const style=offlineStyle(manifest,tileUrl,geometry)
   const errors=validateStyleMin(style)
   assert.deepEqual(errors.map(e=>e.message),[])
   assert.equal(style.sources.city.tiles[0],tileUrl)
   assert.equal(style.glyphs,undefined)
   assert.equal(style.sprite,undefined)
   assert.equal(style.sources.walk.data.features.length,geometry.line.length>1?1:0)
   const road=style.layers.find(l=>l.id==='road-casing')
   assert.equal(road.paint['line-width'][0],'interpolate')
   const route=style.layers.find(l=>l.id==='walk-line')
   assert.equal(Object.hasOwn(route.paint,'line-dasharray'),geometry.source==='straight')
 }
})
