import { readdir, readFile, readlink, realpath } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * Whether a process of this computer uses one of `folders`: it works in it, has a file of it open, runs a program in
 * it, or was given a path of it, whoever started it: a session, or a person's editor or server. Read from `/proc`,
 * Linux only: elsewhere nothing is found, and how long the folder was not used says it alone. This process is never one.
 */
export async function inUse(folders: readonly string[], proc = '/proc'): Promise<boolean> {
  const names = [...new Set((await Promise.all(folders.map(async folder => [folder, await realpath(folder).catch(() => folder)]))).flat())]
  const inside = (target: string): boolean => names.some(name => target === name || target.startsWith(`${name}/`))
  // `--dir=/…/<folder>/site`: the folder anywhere in an argument, ending there or going on into it.
  const given = (arg: string): boolean =>
    names.some(name => {
      for (let at = arg.indexOf(name); at >= 0; at = arg.indexOf(name, at + 1)) if (!/[\w.-]/.test(arg[at + name.length] ?? '')) return true
      return false
    })
  const uses = async (pid: string): Promise<boolean> => {
    const dir = join(proc, pid)
    const link = (name: string): Promise<string> => readlink(join(dir, name)).catch(() => '')
    const [cwd, exe, line, fds] = await Promise.all([link('cwd'), link('exe'), readFile(join(dir, 'cmdline'), 'utf8').catch(() => ''), readdir(join(dir, 'fd')).catch((): string[] => [])])
    if (inside(cwd) || inside(exe) || line.split('\0').some(given)) return true
    return (await Promise.all(fds.map(fd => link(join('fd', fd))))).some(inside)
  }
  const pids = (await readdir(proc).catch((): string[] => [])).filter(name => /^\d+$/.test(name) && Number(name) !== process.pid)
  return (await Promise.all(pids.map(uses))).some(Boolean)
}
