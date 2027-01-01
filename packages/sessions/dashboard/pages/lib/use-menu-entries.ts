import { useRef, type ComponentType } from 'react'
import { useOptionsAt, usePolled } from '@openagt/ui/module'
import type { UiMenuEntry, UiPromptSaveProps } from '@openagt/sessions/parts'

// What the message box's `/` menu and its Commands menu offer (#2394): what the modules at
// `composer.menu` list in the box's project, which a pick puts in the box, and the panel that saves
// what the box holds as one. The shell names no module: with none there, the box offers nothing and
// no way to save.

/** An entry the box offers, with the option that offers it, and whether it can be deleted. */
export type MenuEntry = UiMenuEntry & { from: string; removable?: true }

/** The entries of the box in one project. */
export interface MenuEntries {
  /** What the modules offer: each module's in its own order, the modules in theirs. */
  list: MenuEntry[]
  /** Every module answered what it offers: with one still read, or refused, none of its entries is not said to be none there. */
  known: boolean
  /** Delete one, through the module that offers it, then read them again; why it was refused, when it was. */
  remove(entry: MenuEntry): Promise<string | undefined>
  /** The panel that saves what the box holds, with its package: the first module's. None where no module has one. */
  saver: { Save: ComponentType<UiPromptSaveProps>; package: string } | undefined
  /** Read them again now: one was saved. */
  reload(): void
}

const NONE: MenuEntry[] = []

/**
 * The entries of the box in project `projectId` (`SESSIONS_ID` for a session with no project, none
 * for no box). Read every few seconds: a skill written into the project's folder, here or in a
 * terminal, is a command from then on, and one that reached the branch agents start from stops
 * waiting. Kept under the project, so the next box of the project shows them from its first frame.
 */
export function useMenuEntries(projectId: string | null): MenuEntries {
  const options = useOptionsAt('composer.menu', projectId ?? undefined)
  const offering = projectId === null ? [] : options.map(({ option, host }) => ({ option, host, from: `${option.package}/${option.id}` }))
  // What each module listed last: one whose read fails keeps its entries, and no other's are held back.
  const listed = useRef(new Map<string, MenuEntry[]>())
  const { value, reload } = usePolled<MenuEntry[]>(
    projectId === null || offering.length === 0
      ? null
      : async () =>
          (
            await Promise.all(
              offering.map(async ({ option, host, from }) => {
                const key = `${projectId} ${from}`
                const entries = await option.list(host, projectId).catch(() => undefined)
                if (entries) listed.current.set(key, entries.map(entry => ({ ...entry, from, ...(option.remove ? { removable: true as const } : {}) })))
                return listed.current.get(key) ?? NONE
              }),
            )
          ).flat(),
    NONE,
    15_000,
    [projectId, offering.map(({ from }) => from).join(' ')],
    { remember: `menu ${projectId}` },
  )
  const saver = offering.find(({ option }) => option.Save !== undefined)?.option
  return {
    list: offering.length === 0 ? NONE : value,
    known: offering.every(({ from }) => listed.current.has(`${projectId} ${from}`)),
    async remove(entry) {
      const of = offering.find(({ from }) => from === entry.from)
      if (projectId === null || !of?.option.remove) return undefined
      const removed = await of.option.remove(of.host, projectId, entry.id).catch((err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : String(err) }))
      await reload()
      return removed.ok ? undefined : removed.error
    },
    saver: saver?.Save && { Save: saver.Save, package: saver.package },
    reload: () => void reload(),
  }
}
