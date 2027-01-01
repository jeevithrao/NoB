import test from 'node:test'
import assert from 'node:assert/strict'
import {managedPhoto,managedGallery} from '../src/managed-photos.js'
const root='https://walker.example.test'
const key='/media/images/tours/00000000-0000-0000-0000-000000000001/1234567890abcdef1234567890abcdef.jpg'
const url=root+key+'?exp=123&sig=abc'
test('accept only same API origin signed managed image paths',()=>{
  assert.equal(managedPhoto(url,'/api',root+'/walk'),url)
  assert.equal(managedPhoto(url,root),url)
  for(const bad of [null,'https://evil.test'+key+'?exp=123&sig=abc',root+key,'data:image/jpeg;base64,a',root+'/media/audio/example.mp3?exp=123&sig=abc',root+'/media/images/legacy.jpg?exp=123&sig=abc',root+key+'?sig=abc',url+'#hash'])assert.equal(managedPhoto(bad,root),null)
})
test('gallery omits unmanaged URLs and limits display to three',()=>{
  assert.deepEqual(managedGallery(['bad',url,url,url,url],root),[url,url,url])
  assert.deepEqual(managedGallery(null,root),[])
})

test('same-origin signed relative preview media and normalized WebP work',()=>{
  const path=key.replace(/\.jpg$/,'.webp')+'?exp=123&sig=abc'
  assert.equal(managedPhoto(path,'/api',root+'/walk'),root+path)
  assert.equal(managedPhoto(root+path,'/api',root+'/walk'),root+path)
  assert.equal(managedPhoto(path,'https://other.example.test/api',root+'/walk'),null)
})
