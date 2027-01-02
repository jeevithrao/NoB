import test from 'node:test'
import assert from 'node:assert/strict'
import { colleaguePathAllowed } from '../vite.colleague-preview.config.js'
test('public catalogue, basic authentication and signed audio are proxied',()=>{
  for(const p of ['/api/tours','/api/auth/signup','/api/auth/login','/api/purchases','/api/sessions/123/quests','/api/media/audio/stop.mp3?exp=1&sig=x','/media/images/tours/x.jpg']) assert.equal(colleaguePathAllowed(p),true,p)
})
test('never proxy admin, OTP, docs, draft rehearsal, or ambiguous paths',()=>{
  for(const p of ['/api/admin/tours','/api/auth/admin/login','/api/auth/request-otp','/api/auth/verify-otp','/api/auth/forgot-password','/api/auth/reset-password','/api/docs','/api/openapi.json','/api/tours/local-rehearsal','/api/tours/../admin','/api/tours/%2e%2e/admin','/api//tours','/api/tours\\admin','/media/private/x']) assert.equal(colleaguePathAllowed(p),false,p)
})
