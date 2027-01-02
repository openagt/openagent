import { spawn } from 'node:child_process'
import { homedir } from 'node:os'

// OpenCode's own server, asked what its command line has no word for: a sign-in whose page opens on
// another device, and the models of one account. Each time a private one, on a port of its own, which
// ends with what it was asked: the one OpenCode keeps in the background knows the person's own file alone.

const START_MS = 20_000

/** A call of the server's: its answer's `data`, where it has one. Throws what the server says is wrong. */
export type Ask = (method: 'GET' | 'POST' | 'DELETE', path: string, body?: object) => Promise<unknown>

/** What {@link onServer} starts, swapped in tests. */
export type OnServer = <T>(env: NodeJS.ProcessEnv, use: (ask: Ask) => Promise<T>) => Promise<T>

/** Run `use` on a server of OpenCode's in `env`, on the account its `OPENCODE_DB` names, and end it. */
export const onServer: OnServer = async (env, use) => {
  const cwd = env['HOME'] || homedir()
  const child = spawn('opencode', ['serve', '--port', '0'], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
  const closed = new Promise<void>(resolve => child.once('close', () => resolve()))
  try {
    const { url, password } = await new Promise<{ url: string; password: string }>((resolve, reject) => {
      let out = ''
      const timer = setTimeout(() => reject(new Error(`OpenCode's server did not start within ${START_MS / 1000}s`)), START_MS)
      const read = (chunk: Buffer): void => {
        out += chunk.toString('utf8')
        const [, url] = /listening on (http:\S+)/.exec(out) ?? []
        const [, password] = /server password (\S+)/.exec(out) ?? []
        if (url === undefined || password === undefined) return
        clearTimeout(timer)
        resolve({ url, password })
      }
      child.stdout.on('data', read)
      child.stderr.on('data', read)
      child.once('error', err => (clearTimeout(timer), reject(new Error(`\`opencode\` could not start: ${err.message}`))))
      child.once('close', code => (clearTimeout(timer), reject(new Error(`OpenCode's server ended as it started (code ${code})`))))
    })
    const authorization = `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`
    return await use(async (method, path, body) => {
      const address = new URL(path, url)
      address.searchParams.set('location[directory]', cwd)
      const answer = await fetch(address, { method, headers: { authorization, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) })
      const text = await answer.text()
      const read = (() => {
        try {
          return JSON.parse(text) as { data?: unknown; message?: unknown }
        } catch {
          return undefined
        }
      })()
      if (!answer.ok) throw new Error(typeof read?.message === 'string' && read.message !== '' ? read.message : `OpenCode answered ${answer.status}`)
      return read?.data
    })
  } finally {
    child.kill('SIGTERM')
    await closed
  }
}
