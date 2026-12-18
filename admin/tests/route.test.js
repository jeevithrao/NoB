import test from 'node:test'
import assert from 'node:assert/strict'
import {routePoint,validateRoute,routeLength,routeBounds} from '../src/editor.js'
test('exact decimal coordinate conversion and bounds',()=>{assert.deepEqual(routePoint('77.60000004','12.90000005'),[77.6,12.9000001]);for(const p of [[null,0],['',0],['1e2',0],[181,0],[0,91],[0,NaN]])assert.throws(()=>routePoint(...p))})
test('invalid and degenerate route rejected',()=>{for(const p of [[],[[0,0],[0,0]],[[181,0],[0,0]],[[0,0],['1',0]],Array.from({length:5001},()=>[0,0])])assert.throws(()=>validateRoute(p));assert.deepEqual(validateRoute([[77.6,12.9],[77.61,12.91]]),{type:'LineString',coordinates:[[77.6,12.9],[77.61,12.91]]})})
test('distance and canvas bounds',()=>{assert.ok(Math.abs(routeLength([[0,0],[0,1]])-111.195)<.01);const b=routeBounds([[180,90],[179.9,89.9]]);assert.ok(b.left+b.x<=180.000001&&b.bottom+b.y<=90.000001);assert.ok(routeBounds([]).left<77.5946)})

test('decimal half ties are symmetric, numeric inputs consistent, bounds exact',()=>{
  const cases=[[["77.60000004","12.90000005"],[77.6,12.9000001]],[["-77.60000005","-12.90000005"],[-77.6000001,-12.9000001]],[[77.60000004,12.90000005],[77.6,12.9000001]],[[5e-8,-5e-8],[1e-7,-1e-7]],[[".000000049","-.000000049"],[0,0]],[["179.99999995","-89.99999995"],[180,-90]],[["180.000000000000000","90."],[180,90]],[["00077.600000050","+012.90000005"],[77.6000001,12.9000001]],[[5e-324,-5e-324],[0,0]],[[0,0],[0,0]]]
  for(const [input,want] of cases){const got=routePoint(...input);assert.deepEqual(got,want);assert.deepEqual(routePoint(...got),want)}
  for(const p of [['180.000000000000000001',0],[0,'-90.000000000000000001'],[Infinity,0],['12.3.4',0]])assert.throws(()=>routePoint(...p))
})
