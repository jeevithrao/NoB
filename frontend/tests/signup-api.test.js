import test from 'node:test'
import assert from 'node:assert/strict'
import { createApi } from '../src/api.js'

test('signup sends the verification code and stores credentials only after successful verification', async () => {
  const calls = []
  const api = createApi({ baseUrl: 'https://example.test/api', fetchImpl: async (url, options) => {
    calls.push([url, JSON.parse(options.body)])
    const response = url.endsWith('/request-signup-otp') ? { message: 'Check email' } :
      { access_token: 'access', refresh_token: 'refresh', user: { email: 'walker@example.com' } }
    return new Response(JSON.stringify(response), { status: 200, headers: { 'content-type': 'application/json' } })
  } })
  await api.auth.requestSignupOtp('walker@example.com')
  assert.equal(api.isSignedIn(), false)
  assert.deepEqual(calls[0], ['https://example.test/api/auth/request-signup-otp', { email: 'walker@example.com' }])
  await api.auth.signup({ email: 'walker@example.com', otp: '012345', password: 'password123', acceptedTerms: true })
  assert.equal(calls[1][0], 'https://example.test/api/auth/signup')
  assert.equal(calls[1][1].otp, '012345')
  assert.equal(api.isSignedIn(), true)
})
