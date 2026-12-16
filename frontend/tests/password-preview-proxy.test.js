import test from 'node:test'
import assert from 'node:assert/strict'
import config from '../vite.password-preview.config.js'
const proxy = Object.values(config.preview.proxy)[0]
test('password preview forwards standard sign in and walker APIs only', () => {
  for (const url of ['/api/auth/signup','/api/auth/login','/api/auth/refresh','/api/auth/logout','/api/auth/me','/api/tours','/media/audio/example.mp3?sig=x']) {
    assert.equal(proxy.bypass({url}), undefined, url)
  }
  for (const url of ['/api/auth/request-otp','/api/auth/request-signup-otp','/api/auth/verify-otp','/api/auth/google','/api/auth/forgot-password','/api/auth/reset-password','/api/admin','/api/docs','/api/auth/admin/login','/api/tours/../admin','/api/tours/%2e%2e/admin']) {
    assert.equal(proxy.bypass({url}), false, url)
  }
  assert.equal(proxy.rewrite('/api/auth/login'), '/auth/login')
})
