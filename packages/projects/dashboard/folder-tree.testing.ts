// A small home folder for the folder browser's tests, answered as the server's `browseFolder` answers.

const HOME = '/home/me'

/** Each folder's folders: `notes` and `oss/vike` hold a repo. */
const TREE: Record<string, { name: string; repo?: boolean }[]> = {
  '/': [{ name: 'home' }],
  '/home': [{ name: 'me' }],
  [HOME]: [{ name: '.config' }, { name: 'notes', repo: true }, { name: 'oss' }],
  [`${HOME}/oss`]: [{ name: 'lib' }, { name: 'vike', repo: true }],
  [`${HOME}/oss/lib`]: [],
  [`${HOME}/oss/vike`]: [],
  [`${HOME}/notes`]: [],
  [`${HOME}/.config`]: [],
}

/** The words the server says of the home folder. */
export const HOME_REFUSED = 'Your home folder cannot be a project: pick a folder in it.'

/** What `browseFolder` answers for `path` in the tree. */
export function browseTree(path: string) {
  const expanded = path === '' || path === '~' ? HOME : path.startsWith('~/') ? `${HOME}/${path.slice(2)}` : path
  const abs = expanded.length > 1 ? expanded.replace(/\/+$/, '') : expanded
  const folders = TREE[abs]
  if (!folders) return { ok: false as const, error: `There is no folder at ${abs}.` }
  const parent = abs === '/' ? undefined : abs.slice(0, abs.lastIndexOf('/')) || '/'
  return {
    ok: true as const,
    path: abs,
    ...(parent !== undefined ? { parent } : {}),
    separator: '/',
    home: HOME,
    folders: folders.map(one => ({ name: one.name, path: `${abs === '/' ? '' : abs}/${one.name}`, repo: one.repo === true })),
    repo: false,
    ...(abs === HOME || abs === '/' ? { refused: abs === HOME ? HOME_REFUSED : 'The top of the disk cannot be a project: pick a folder in it.' } : {}),
  }
}
