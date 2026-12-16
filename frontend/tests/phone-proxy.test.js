import test from 'node:test'
import assert from 'node:assert/strict'
import config from '../vite.phone-auth.config.js'
const proxy = Object.values(config.preview.proxy)[0]
test('phone preview forwards allowed walker auth/media routes and blocks admin/docs/traversals', () => {
  for (const url of ['/api/auth/request-signup-otp', '/api/auth/signup', '/api/auth/verify-otp', '/api/tours', '/media/audio/test.mp3?sig=x']) {
    assert.equal(proxy.bypass({ url }), undefined, url)
  }
  for (const url of ['/api/admin', '/api/docs', '/api/auth/admin/login', '/api/tours/../admin', '/api/tours/%2e%2e/admin']) {
    assert.equal(proxy.bypass({ url }), false, url)
  }
  assert.equal(proxy.rewrite('/api/auth/request-signup-otp'), '/auth/request-signup-otp')
})
