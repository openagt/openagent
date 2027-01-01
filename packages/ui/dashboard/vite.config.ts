import { readFile } from 'node:fs/promises'
import http from 'node:http'
import { createRequire } from 'node:module'
import { connect } from 'node:net'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, type Plugin, type UserConfig } from 'vite'
import { fontLicenses } from '../../../scripts/font-licenses.mjs'
import { scanClasses } from './module/vite.ts'
import { dashboardStylesVersion } from '../src/dashboard/page-styles.ts'

// Opt-in (`pnpm dev:openagent`, i.e. OPENAGENT_IN_DEV_SERVER=1): let the dev server actually start sessions.
//
// `pnpm dev` alone is the Vite dev server with no OpenAgent behind it, so nothing answers `/_rpc` and
// a start fails (the same gap that leaves preferences unpersisted in dev). This plugin brings OpenAgent up *inside the dev
// server's own process* and proxies `/_rpc` (the calls and the changes' WebSocket) to it, so the
// live-reload UI gets the full backend, session-starting included.
//
// In-process, not spawned: the CLI is foreground-only, so there is no detached OpenAgent to reuse and
// nothing to leave behind — Ctrl-C on the dev server takes OpenAgent with it. `runOpenAgent` blocks
// until shutdown, so it is left unawaited and `onListening` reports the port it bound.
//
// The proxy middleware is registered synchronously so it lands ahead of Vite's own handling of the
// path; it holds requests until OpenAgent is up. Left out by default so the plain dev server stays a
// pure UI harness with no backend behind it.
function openagentInDevServer(): Plugin {
  let ready: Promise<void> | undefined
  return {
    name: 'openagent:in-dev-server',
    apply: 'serve',
    // What the computer's modules share, in the import map the plugin before this one wrote, as OpenAgent writes it into the built page.
    transformIndexHtml: {
      order: 'post',
      async handler(page) {
        if (!ready) return page
        await ready
        const { withShared } = (await import(new URL('../dist/dashboard/page.js', import.meta.url).href)) as typeof import('../src/dashboard/page.js')
        return withShared(page)
      },
    },
    configureServer(server) {
      if (!process.env.OPENAGENT_IN_DEV_SERVER) return
      let target: { hostname: string; port: string } | null = null
      ready = (async () => {
        // The one place here that genuinely wants the *build*: this runs in the Vite config's own
        // Node process, outside any transform pipeline, so plain `src/` TypeScript would not load.
        // The specifier is a URL rather than a literal so it stays a runtime import — and the type
        // comes from the source it is built from, so a signature change is still an error here.
        const built = new URL('../dist/openagent.js', import.meta.url).href
        const { runOpenAgent } = (await import(built)) as typeof import('../src/openagent.js')
        // The dashboard and the sessions it starts go through OpenAgent's distribution, this
        // repository's `@openagt/dashboard`, as its `openagent` hands it down.
        const { handDownDistribution } = (await import(new URL('../dist/cli/distribution.js', import.meta.url).href)) as typeof import('../src/cli/distribution.js')
        handDownDistribution(process.env, fileURLToPath(new URL('../../dashboard/dist/distribution.js', import.meta.url)))
        // Ephemeral port: the dev server owns the address the browser talks to, and binding 4200
        // would collide with an `openagent` the developer is running in another terminal.
        const url = await new Promise<string>((resolvePromise, rejectPromise) => {
          void runOpenAgent({ port: 0, onListening: state => resolvePromise(state.url) }).then(
            () => rejectPromise(new Error('OpenAgent ended before it bound')),
            rejectPromise,
          )
        })
        const bound = new URL(url)
        target = { hostname: bound.hostname, port: bound.port || '4200' }
        server.config.logger.info(`\n[openagent] started at ${url} — starting sessions is enabled\n`)
      })().catch((err: unknown) => {
        server.config.logger.error(
          `[openagent] did not start (${err instanceof Error ? err.message : String(err)}); ` +
            `reads still work, but starting a session stays disabled`,
        )
      })

      // Registered up front (not after the await) so it sits ahead of Vite's own handling; the
      // request waits on `ready` when it arrives before OpenAgent has come up.
      server.middlewares.use((req, res, next) => {
        const url = req.originalUrl ?? req.url ?? ''
        // OpenAgent's paths are `/_` and a name: the calls, the modules' files (#1774) and routes, the page sheet. Vite's own begin with `/@` or `/__`.
        if (!/^\/_[a-z]/.test(url)) return next()
        const forward = (dest: { hostname: string; port: string }): void => {
          // Host header left as the browser sent it (localhost:<devport>), so OpenAgent's same-origin
          // guard passes; the SSE stream just rides the piped response.
          const proxyReq = http.request(
            { hostname: dest.hostname, port: dest.port, method: req.method, path: url, headers: req.headers },
            proxyRes => {
              res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers)
              proxyRes.pipe(res)
            },
          )
          proxyReq.on('error', () => {
            if (!res.headersSent) {
              res.statusCode = 502
              res.end('openagent dev proxy error')
            }
          })
          req.pipe(proxyReq)
        }
        if (target) return forward(target)
        // OpenAgent still coming up, or it failed: once `ready` settles, proxy if it is up, otherwise
        // fall through, which 404s the call rather than hanging it.
        void ready!.then(() => (target ? forward(target) : next()))
      })
      // A WebSocket of OpenAgent's (the changes, a live room), passed on as it came. Vite's own is at `/`.
      server.httpServer?.on('upgrade', (req, socket, head) => {
        if (!target || !/^\/_[a-z]/.test(req.url ?? '')) return
        const openagent = connect(Number(target.port), target.hostname)
        const lines = req.rawHeaders.map((word: string, at: number) => word + (at % 2 === 0 ? ': ' : '\r\n')).join('')
        openagent.write(`GET ${req.url} HTTP/1.1\r\n${lines}\r\n`)
        openagent.write(head)
        openagent.pipe(socket).pipe(openagent)
        openagent.on('error', () => socket.destroy())
        socket.on('error', () => openagent.destroy())
      })
    },
  }
}

// What the dashboard shares with a module (#1774). A module is a package that adds to the dashboard;
// it imports these by bare name and bundles none of them, and the import map this plugin writes into
// index.html points each name at the dashboard's own copy, so the module renders in the same React and
// uses the same components. Each is built as an entry of its own that shares its chunks with the
// dashboard's main entry, fingerprinted like them (`/assets/host/<name>-<hash>.js`): the import map, in
// the page that is always asked for again, names this version's, so a browser keeps them for good and a
// page opened again asks for none of them.
//
// React ships as CommonJS, and a re-export of CommonJS (`export * from 'react'`) keeps none of its
// names, so each React entry is generated: its names are read off the very package the build uses,
// here, so an upgrade that adds a name can never leave it out. `@openagt/ui/module` and `@openagt/ui/module/sessions` are real files.

const HOST_MODULES: Record<string, string> = {
  react: 'react',
  'react/jsx-runtime': 'react-jsx-runtime',
  'react-dom': 'react-dom',
  'react-dom/client': 'react-dom-client',
}
const HOST_PREFIX = 'virtual:openagent-host:'
const MODULE_APIS: Record<string, { entry: string; file: string }> = {
  '@openagt/ui/module': { entry: 'host/module', file: fileURLToPath(new URL('./module/index.ts', import.meta.url)) },
  '@openagt/ui/module/sessions': { entry: 'host/module-sessions', file: fileURLToPath(new URL('./module/sessions.ts', import.meta.url)) },
}

function openagentHostModules(): Plugin {
  const require = createRequire(import.meta.url)
  let serving = false
  return {
    name: 'openagent:host-modules',
    configResolved(config) {
      serving = config.command === 'serve'
    },
    resolveId(id) {
      return id.startsWith(HOST_PREFIX) ? id : undefined
    },
    load(id) {
      if (!id.startsWith(HOST_PREFIX)) return undefined
      const spec = id.slice(HOST_PREFIX.length)
      const names = Object.keys(require(spec) as object).filter(name => name !== 'default')
      return [`import M from '${spec}'`, 'export default M', ...names.map(name => `export const ${name} = M.${name}`)].join('\n')
    },
    transformIndexHtml: {
      // After the bundle is written: the map names each host entry by its fingerprinted file.
      order: 'post',
      handler(_html, { bundle }) {
        const built = (name: string): string => {
          const chunk = Object.values(bundle ?? {}).find(output => output.type === 'chunk' && output.isEntry && output.name === name)
          if (!chunk) throw new Error(`the build wrote no ${name} entry`)
          return `/${chunk.fileName}`
        }
        const imports: Record<string, string> = {}
        for (const [spec, file] of Object.entries(HOST_MODULES)) imports[spec] = serving ? `/@id/${HOST_PREFIX}${spec}` : built(`host/${file}`)
        for (const [spec, { entry, file }] of Object.entries(MODULE_APIS)) imports[spec] = serving ? `/@fs${file}` : built(entry)
        return [{ tag: 'script', attrs: { type: 'importmap' }, children: JSON.stringify({ imports }, null, 2), injectTo: 'head-prepend' }]
      },
    },
  }
}

/** The Latin file of the page's own font (tailwind.css, lib/fonts.ts), as fontsource names it. */
const PRELOADED_FONT = 'ibm-plex-sans-latin-wght-normal'

/**
 * The page's font is fetched with the page, not once its text is laid out, so the first frame has
 * it. Code's and a document's font come when text uses them: most pages draw neither.
 */
function openagentPreloadFont(): Plugin {
  return {
    name: 'openagent:preload-font',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, { bundle }) {
        const file = Object.keys(bundle ?? {}).find(fileName => fileName.startsWith(`assets/${PRELOADED_FONT}-`) && fileName.endsWith('.woff2'))
        if (!file) throw new Error(`the build wrote no ${PRELOADED_FONT}.woff2`)
        return [{ tag: 'link', attrs: { rel: 'preload', href: `/${file}`, as: 'font', type: 'font/woff2', crossorigin: '' }, injectTo: 'head' }]
      },
    },
  }
}

/**
 * What OpenAgent compiles the page sheet from (src/dashboard/page-styles.ts), written into the
 * bundle: the dashboard's class list, `classes.txt`, and the vocabulary it was drawn with,
 * `vocabulary.css`; and the version of the two, which the page names its sheet by
 * (`import.meta.env.OPENAGENT_CLASSES`).
 */
function openagentClassList(): Plugin {
  let vocabulary = ''
  let classes = ''
  return {
    name: 'openagent:class-list',
    async config() {
      vocabulary = await readFile(new URL('./module/theme.css', import.meta.url), 'utf8')
      classes = `${(await scanClasses(fileURLToPath(new URL('.', import.meta.url)))).join('\n')}\n`
      return { define: { 'import.meta.env.OPENAGENT_CLASSES': JSON.stringify(dashboardStylesVersion(vocabulary, classes)) } }
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'classes.txt', source: classes })
      this.emitFile({ type: 'asset', fileName: 'vocabulary.css', source: vocabulary })
    },
  }
}

// Dashboard (#405): a plain Vite SPA — React + Tailwind v4 + shadcn, talking to OpenAgent over
// plain HTTP (`POST /_rpc/<name>`, plus an SSE stream for the live feed). `index.html` beside this
// file is the whole entry; OpenAgent serves the built output as static files with an SPA fallback.
export default defineConfig({
  // The dashboard is a directory inside `packages/ui` rather than a package of its own
  // (A7), so `root` is pinned to this file's directory instead of inherited from the cwd — the
  // scripts that run it live one level up.
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [openagentHostModules(), openagentInDevServer(), openagentPreloadFont(), fontLicenses(), react(), tailwindcss(), openagentClassList()],
  build: {
    // Straight into the package's own dist, where OpenAgent serves it from. There used to be a
    // copy step between the two — a whole turbo task — because the bundle was built in a
    // different package.
    outDir: fileURLToPath(new URL('../dist/dashboard-bundle', import.meta.url)),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        ...Object.fromEntries(Object.values(MODULE_APIS).map(({ entry, file }) => [entry, file])),
        ...Object.fromEntries(Object.entries(HOST_MODULES).map(([spec, file]) => [`host/${file}`, `${HOST_PREFIX}${spec}`])),
      },
      // The host entries are imported by name from outside the bundle, so their exports must survive.
      preserveEntrySignatures: 'exports-only',
    },
  },
  server: {
    port: 4300,
  },
} as UserConfig)
