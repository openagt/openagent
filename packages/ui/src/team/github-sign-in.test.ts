import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { githubSignIn } from './github-sign-in.js'

/** GitHub played: what each address was asked, and what it answers. */
function playGitHub(answers: Record<string, unknown>) {
  const asked: { url: string; body?: string; authorization?: string }[] = []
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    asked.push({ url: String(url), ...(typeof init?.body === 'string' ? { body: init.body } : {}), ...(headers.get('authorization') ? { authorization: headers.get('authorization')! } : {}) })
    return new Response(JSON.stringify(answers[String(url)] ?? {}), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  return { asked, fetchImpl }
}

test('a GitHub out of reach is said so, with what to do, not as "fetch failed"', async () => {
  const offline = githubSignIn(async () => Promise.reject(new TypeError('fetch failed')), 'client')
  const words = { message: 'GitHub did not answer. Is this computer online? Try again.' }
  await assert.rejects(offline.start(), words)
  await assert.rejects(offline.who('gho_identity'), words)
})

test('the sign-in asks GitHub for no scope at all, and its token only reads who the person is', async () => {
  const { asked, fetchImpl } = playGitHub({
    'https://github.com/login/device/code': { device_code: 'dev', user_code: 'K7QM-2XRD', verification_uri: 'https://github.com/login/device', expires_in: 900, interval: 5 },
    'https://github.com/login/oauth/access_token': { access_token: 'gho_identity', token_type: 'bearer', scope: '' },
    'https://api.github.com/user': { login: 'nitedani', id: 1, name: 'Dani', avatar_url: 'https://avatars.githubusercontent.com/u/1' },
  })
  const signIn = githubSignIn(fetchImpl, 'client')
  const code = await signIn.start()
  assert.equal(code.userCode, 'K7QM-2XRD')
  // An empty scope: GitHub's page lists no access to the account, its repositories, keys or organizations.
  assert.equal(new URLSearchParams(asked[0]!.body).get('scope'), '')
  const poll = await signIn.poll(code.deviceCode)
  assert.deepEqual(poll, { state: 'done', token: 'gho_identity' })
  assert.deepEqual(await signIn.who('gho_identity'), { login: 'nitedani', id: 1, name: 'Dani', avatar: 'https://avatars.githubusercontent.com/u/1' })
  assert.deepEqual(
    asked.filter(one => one.authorization).map(one => one.url),
    ['https://api.github.com/user'],
  )
})
