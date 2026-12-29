import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startDashboard } from './dashboard/server.js'
import { testDashboardOptions } from './dashboard-rpc/test-context.js'
import { CERTIFICATE_FILE, KEY_FILE, certificateNames, readSecureAddress, secureAddressDir } from '@openagt/local-data/secure-address'

const NAME = 'dash.openagent.test'

/** A certificate for `name` alone, signed by itself. */
async function makeCertificate(dir: string, name: string): Promise<void> {
  await mkdir(dir, { recursive: true })
  const config = join(dir, 'openssl.cnf')
  await writeFile(config, `[req]\ndistinguished_name = dn\nprompt = no\n[dn]\nCN = ${name}\n[ext]\nsubjectAltName = DNS:${name}\nbasicConstraints = critical, CA:FALSE\nkeyUsage = critical, digitalSignature, keyEncipherment\nextendedKeyUsage = serverAuth\n`)
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, KEY_FILE), '-out', join(dir, CERTIFICATE_FILE), '-days', '30', '-config', config, '-extensions', 'ext'], { stdio: 'ignore' })
}

/** A POST to the RPC mount, as a page on `host` makes it. Over HTTPS it trusts only `ca`, for `servername`. */
function post(url: string, host: string, tls?: { ca: string; servername: string }): Promise<number> {
  return new Promise((resolvePromise, rejectPromise) => {
    const origin = `${tls ? 'https' : 'http'}://${host}`
    const options = { method: 'POST', headers: { host, origin, 'content-type': 'application/json' }, ...(tls ?? {}) }
    const req = (tls ? httpsRequest : httpRequest)(url, options, res => {
      res.resume()
      res.on('end', () => resolvePromise(res.statusCode ?? 0))
    })
    req.on('error', rejectPromise)
    req.end('[]')
  })
}

test('certificateNames reads the DNS names of a subjectAltName, and nothing else', () => {
  assert.deepEqual(certificateNames('DNS:a.test, IP Address:127.0.0.1, DNS:b.test'), ['a.test', 'b.test'])
  assert.deepEqual(certificateNames(undefined), [])
})

test('readSecureAddress: none without a certificate; the name is read off the certificate', async () => {
  const home = await mkdtemp(join(tmpdir(), 'secure-address-'))
  const env = { XDG_CONFIG_HOME: home }
  try {
    assert.equal(await readSecureAddress(env), undefined)
    await makeCertificate(secureAddressDir(env), NAME)
    const secure = await readSecureAddress(env)
    assert.equal(secure?.name, NAME)
    assert.equal(secure?.cert, await readFile(join(secureAddressDir(env), CERTIFICATE_FILE), 'utf8'))
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('the secure address answers its name over HTTPS, and only there; a rebound name gets no further than the certificate', async () => {
  const home = await mkdtemp(join(tmpdir(), 'secure-address-'))
  const bundle = join(home, 'bundle')
  await mkdir(bundle)
  await writeFile(join(bundle, 'index.html'), '<!doctype html>')
  await makeCertificate(join(home, 'keys'), NAME)
  const key = await readFile(join(home, 'keys', KEY_FILE), 'utf8')
  const cert = await readFile(join(home, 'keys', CERTIFICATE_FILE), 'utf8')
  const dash = await startDashboard(testDashboardOptions({ clientBundleDir: bundle, secure: { name: NAME, key, cert, port: 0 } }))
  try {
    assert.ok(dash.secureUrl, 'the secure address is answered')
    const secureUrl = new URL(dash.secureUrl)
    assert.equal(secureUrl.hostname, NAME)
    // What the browser does once the name points here: it calls 127.0.0.1, says the name, and checks the certificate is for it.
    const at = `https://127.0.0.1:${secureUrl.port}/_rpc/onProjects`
    assert.notEqual(await post(at, NAME, { ca: cert, servername: NAME }), 403)

    // A page on another name made to point here: the certificate is not for it, so the browser stops at once.
    await assert.rejects(post(at, 'evil.com', { ca: cert, servername: 'evil.com' }), /altnames|certificate/i)
    // Even past the certificate, its Host is refused.
    assert.equal(await post(at, 'evil.com', { ca: cert, servername: NAME }), 403)

    // Over plain HTTP the name is any other: it could be pointed here by whoever answers for it.
    assert.equal(await post(`${dash.url}/_rpc/onProjects`, NAME), 403)
  } finally {
    await dash.close()
    await rm(home, { recursive: true, force: true })
  }
})
