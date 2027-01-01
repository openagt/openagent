import { existsSync } from 'node:fs'
import { delimiter, join } from 'node:path'

/** Where Chrome usually lives, per platform. First hit wins. */
const CHROME_PATHS: Record<string, string[]> = {
  darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium'],
  linux: ['/opt/google/chrome/chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'],
  win32: ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'],
}

/** The names looked for on `PATH` when no well-known path exists. */
const CHROME_BINARIES = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']

/**
 * The Chrome to launch, or `undefined` when the computer has none. `CHROME_PATH` wins. `exists` is
 * a parameter so a test does not depend on what the host has installed.
 */
export function resolveChromePath(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform, exists: (path: string) => boolean = existsSync): string | undefined {
  if (env.CHROME_PATH && exists(env.CHROME_PATH)) return env.CHROME_PATH
  for (const candidate of CHROME_PATHS[platform] ?? []) if (exists(candidate)) return candidate
  const exts = platform === 'win32' ? ['.exe', ''] : ['']
  for (const name of CHROME_BINARIES) {
    for (const dir of (env.PATH ?? '').split(delimiter).filter(Boolean)) {
      for (const ext of exts) if (exists(join(dir, name + ext))) return join(dir, name + ext)
    }
  }
  return undefined
}
