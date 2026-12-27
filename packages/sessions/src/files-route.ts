import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AppRoute } from '@openagt/hooks'
import { fileNameOf, isFileName, keepFile, keptFilePath } from '@openagt/agent-driver'
import { FILE_MAX_BYTES, FILE_MAX_SIZE } from '@openagt/agent-driver/browser'
import { FILE_NAME_HEADER, FILES_ROUTE } from './file-address.js'

/**
 * The files a message goes with (`composer.attachments`): `POST /_files` keeps the file its body is, its
 * own name in the {@link FILE_NAME_HEADER} header, streamed to the store rather than sent whole in a
 * call, and answers the name it is kept under; `GET /_files/<name>` downloads one, for a chip in the
 * chat. Only the dashboard's own page sends a file: one of another site cannot send the header
 * without the browser asking first, which nothing here answers, and one the browser says another
 * site's page sent is refused. A file downloaded is never shown in the dashboard's origin: it comes
 * as an attachment, of no kind the browser would run.
 */
export const filesRoute: AppRoute = {
  path: FILES_ROUTE,
  async handle(req, res) {
    const site = req.headers['sec-fetch-site']
    if (site !== undefined && site !== 'same-origin' && site !== 'none') return void res.writeHead(403, { 'content-type': 'text/plain' }).end('cross-site request forbidden')
    const path = new URL(req.url ?? '/', 'http://localhost').pathname
    if (path === FILES_ROUTE && req.method === 'POST') return keep(req, res)
    if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405, { 'content-type': 'text/plain', allow: 'GET, POST' }).end('files are kept and read here')
    return serve(req, res, nameIn(path))
  },
}

async function keep(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const answer = (status: number, body: { ok: true; name: string } | { ok: false; error: string }) => {
    // What the caller still sends is not read: past the bound, the connection ends once the answer is out.
    const unread = !req.complete
    if (unread) res.on('finish', () => req.destroy())
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...(unread ? { connection: 'close' } : {}) }).end(JSON.stringify(body))
  }
  const header = req.headers[FILE_NAME_HEADER]
  let given: string | undefined
  try {
    given = typeof header === 'string' ? decodeURIComponent(header) : undefined
  } catch {
    given = undefined
  }
  if (given === undefined) return answer(400, { ok: false, error: 'The file came with no name' })
  if (Number(req.headers['content-length'] ?? 0) > FILE_MAX_BYTES) return answer(413, { ok: false, error: `The file is larger than ${FILE_MAX_SIZE}` })
  const kept = await keepFile(given, req)
  answer(kept.ok ? 200 : 413, kept)
}

async function serve(req: IncomingMessage, res: ServerResponse, name: string | undefined): Promise<void> {
  const found = name !== undefined ? await stat(keptFilePath(name)).catch(() => undefined) : undefined
  if (name === undefined || !found?.isFile()) return void res.writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'no-store' }).end('no such file on this computer')
  res.writeHead(200, {
    'content-type': 'application/octet-stream',
    'content-length': found.size,
    'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileNameOf(name))}`,
    'cache-control': 'private, max-age=31536000, immutable',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox",
  })
  if (req.method === 'HEAD') return void res.end()
  createReadStream(keptFilePath(name)).on('error', () => res.destroy()).pipe(res)
}

/** The file's name a path past the route names: `/_files/<sha256>/<name>`; none for any other path. */
function nameIn(path: string): string | undefined {
  if (!path.startsWith(`${FILES_ROUTE}/`)) return undefined
  try {
    const name = path.slice(FILES_ROUTE.length + 1).split('/').map(decodeURIComponent).join('/')
    return isFileName(name) ? name : undefined
  } catch {
    return undefined
  }
}
