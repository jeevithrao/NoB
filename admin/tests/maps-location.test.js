import test from 'node:test'
import assert from 'node:assert/strict'
import {parseGoogleMapsLocation,newWalkRow,validateWalkRows,routeMapPoints} from '../src/editor.js'

test('coordinate pair copied from a map pin retains latitude/longitude order and precision',()=>{
  assert.deepEqual(parseGoogleMapsLocation('12.9430, 77.5700'),{kind:'point',lat:12.943,lng:77.57})
  assert.deepEqual(parseGoogleMapsLocation('-12.943012345, +77.570012345'),{kind:'point',lat:-12.9430123,lng:77.5700123})
  assert.throws(()=>parseGoogleMapsLocation('91, 77.57'),/range/)
})
test('documented coordinate search URL and legacy coordinate query',()=>{
  for(const link of ['https://www.google.com/maps/search/?api=1&query=12.9430%2C77.5700','https://maps.google.com/?q=12.9430%2C77.5700','https://www.google.co.in/maps/place/12.9430,77.5700/']){
    const p=parseGoogleMapsLocation(link)
    assert.equal(p.kind,'point');assert.equal(p.lat,12.943);assert.equal(p.lng,77.57)
  }
})
test('expanded place data pin takes precedence over viewport coordinates',()=>{
  const p=parseGoogleMapsLocation('https://www.google.com/maps/place/Example/@12.91,77.6,17z/data=!4m6!3m5!1sfoo!8m2!3d12.9430!4d77.5700!16sfoo')
  assert.equal(p.kind,'point');assert.equal(p.lat,12.943);assert.equal(p.lng,77.57)
})
test('short links require explicit expansion; viewport, multi-pin, place-ID and direction URLs are not guessed',()=>{
  assert.equal(parseGoogleMapsLocation('https://maps.app.goo.gl/AbC123').kind,'short')
  assert.equal(parseGoogleMapsLocation('https://goo.gl/maps/AbC123').kind,'short')
  for(const u of [
    'https://www.google.com/maps/@12.94,77.57,17z',
    'https://www.google.com/maps/place/Example/@12.94,77.57,17z',
    'https://www.google.com/maps/search/?api=1&query=12.94%2C77.57&query_place_id=abc',
    'https://www.google.com/maps/dir/?api=1&origin=12.94,77.57&destination=12.95,77.58',
    'https://www.google.com/maps/place/Example/data=!3d12.94!4d77.57!3d12.95!4d77.58',
    'https://www.google.com/maps/search/?api=1&query=12.94,77.57&q=12.95,77.58'
  ]) assert.equal(parseGoogleMapsLocation(u).kind,'unresolved',u)
})
test('URL input rejects bad schemes, untrusted hosts, userinfo, non-map paths and malformed values',()=>{
  for(const u of ['javascript:alert(1)','https://google.com.evil.test/maps?q=12,77','https://google.com@evil.test/maps?q=12,77','https://foo@www.google.com/maps?q=12,77','http://www.google.com/maps?q=12,77','https://www.google.com:8080/maps?q=12,77','https://www.google.com/url?q=12,77','not a link','https://www.google.com/maps/place/%GG','https://maps.app.goo.gl/','https://www.google.com/maps?q=12,181']) assert.throws(()=>parseGoogleMapsLocation(u),undefined,u)
})
test('unapplied link cannot silently submit a previous location; applied pin matches existing API payload',()=>{
  const row=newWalkRow('new-1')
  Object.assign(row.form,{name:'First',lat:'12.9',lng:'77.6'})
  row.locationPending=true
  assert.throws(()=>validateWalkRows([row]),/Stop 1: Use or clear/)
  const p=parseGoogleMapsLocation('12.9430,77.5700')
  Object.assign(row.form,{lat:String(p.lat),lng:String(p.lng)})
  row.locationPending=false
  assert.deepEqual(validateWalkRows([row]),[{name:'First',lat:12.943,lng:77.57,trigger_radius_m:30}])
  assert.deepEqual(routeMapPoints([row])[0].point,[77.57,12.943])
})
