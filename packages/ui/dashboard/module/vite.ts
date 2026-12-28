import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Scanner } from '@tailwindcss/oxide'
import react from '@vitejs/plugin-react'
import { defineConfig as defineBuild, type Plugin, type UserConfig } from 'vite'
import { defineConfig as defineTests, type ViteUserConfig } from 'vitest/config'
import { compileStyles, type ModuleRules } from '../../src/dashboard/page-styles.ts'

// How a module package builds and tests its dashboard part, the same for every module: its
// `dashboard/vite.config.ts` is `export default moduleBuild(import.meta.url)`, its
// `dashboard/vitest.config.ts` is `export default moduleTests(import.meta.url)`, the URL naming
// the module's `dashboard/` folder.

/**
 * The module's build: one browser module, `dist/dashboard/dashboard.js`, plus its class list
 * ({@link classList}), from which the dashboard draws its classes in the page's one sheet. React and
 * `@openagt/ui/module` stay bare imports: the dashboard's import map supplies its own running
 * copies, so the module shares the page's React and components instead of bundling them.
 */
export function moduleBuild(configUrl: string): UserConfig {
  const at = (path: string) => fileURLToPath(new URL(path, configUrl))
  return defineBuild({
    root: at('.'),
    plugins: [classList(at('.'))],
    // A library's build leaves this to whoever bundles it, and nobody does: a page has no `process`.
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: {
      outDir: at('../dist/dashboard'),
      emptyOutDir: true,
      lib: {
        entry: at('./index.tsx'),
        formats: ['es'],
        fileName: () => 'dashboard.js',
      },
      rollupOptions: {
        external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@openagt/ui/module'],
      },
    },
  })
}

/** The dashboard's vocabulary: the one theme every compile of its classes reads. */
const VOCABULARY = fileURLToPath(new URL('./theme.css', import.meta.url))

/**
 * The class names the source under `dir` draws with: what Tailwind's scanner finds there that the
 * vocabulary, or the build's own `rules`, gives a rule, sorted. A custom property's name is kept
 * too: it draws no rule of its own, but brings the theme's value with it.
 */
export async function scanClasses(dir: string, rules: readonly ModuleRules[] = []): Promise<string[]> {
  const candidates = new Scanner({ sources: [{ base: dir, pattern: '**/*', negated: false }] }).scan()
  const drawn = classNamesIn(await compileStyles(await readFile(VOCABULARY, 'utf8'), rules, candidates))
  return candidates.filter(name => name.startsWith('--') || drawn.has(name)).sort()
}

/** Every class a selector of `css` names, unescaped. */
function classNamesIn(css: string): Set<string> {
  const unescape = (name: string) => name.replace(/\\([0-9a-fA-F]{1,6}) ?|\\(.)/g, (_, hex: string | undefined, char: string) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : char))
  return new Set([...css.matchAll(/\.((?:\\[0-9a-fA-F]{1,6} ?|\\.|[\w-]|[^\x00-\x7f])+)/g)].map(match => unescape(match[1]!)))
}

/**
 * Writes the build's class list, `classes.txt`, one name per line beside its JS; and its own rules,
 * `styles.css` in the folder it builds, beside them when it has some.
 */
function classList(dir: string): Plugin {
  return {
    name: 'openagent:class-list',
    apply: 'build',
    async generateBundle() {
      const css = await readFile(join(dir, 'styles.css'), 'utf8').catch(() => undefined)
      const rules = css === undefined ? [] : [{ module: dir, css }]
      this.emitFile({ type: 'asset', fileName: 'classes.txt', source: `${(await scanClasses(dir, rules)).join('\n')}\n` })
      if (css !== undefined) this.emitFile({ type: 'asset', fileName: 'styles.css', source: css })
    },
  }
}

/**
 * The module's unit tests: the JSX transform, a DOM, and `@openagt/ui/module` with its test
 * kit, `@openagt/ui/module/testing`, resolved to OpenAgent's own source, since the tests
 * render the module inside a fake host and never load the dashboard.
 */
export function moduleTests(configUrl: string): ViteUserConfig {
  const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))
  return defineTests({
    root: fileURLToPath(new URL('.', configUrl)),
    plugins: [react()],
    resolve: {
      alias: [
        { find: /^@openagt\/ui\/module$/, replacement: here('./index.ts') },
        { find: /^@openagt\/ui\/module\/testing$/, replacement: here('./testing.tsx') },
      ],
    },
    test: {
      environment: 'jsdom',
      globals: true,
      include: ['**/*.test.ts', '**/*.test.tsx'],
      exclude: ['node_modules/**', 'dist/**'],
      setupFiles: [here('./vitest.setup.ts')],
      // Comfortably above the setup's 5s query ceiling, so a test that does hit the ceiling reports
      // the element it was waiting for instead of dying on vitest's own 5s limit first.
      testTimeout: 20_000,
    },
  })
}
