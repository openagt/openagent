import { GitMerge } from 'lucide-react'
import type { UiProject, UiSaidEntry } from '@openagt/hooks/ui'
import type { PublishPick } from '../../src/client.js'
import { pickIn } from '../../src/client.js'
import { useMountedModules } from '../lib/use-modules.js'
import { onIn } from './Places.js'
import { SetupRow } from './SessionSetup.js'
import { Segmented } from './ui/segmented.js'

/** A level of the menu: its pick, and what the menu says of it. */
export interface AutoLevel {
  id: PublishPick
  label: string
  description?: string | undefined
}

/** The menu's first line, the shell's own: no level, so nothing is added to the message. */
const OFF: AutoLevel = { id: 'nothing', label: 'Off', description: 'Adds nothing to your message. The agent decides, and usually commits.' }

/**
 * The levels the menu offers in the project `projectId` (`project`, as a place is given it; none
 * for a session with no project, or one not read yet), in order: Off, then each module's
 * (`composer.auto`) where it says it is offered. A session with no project is offered every level:
 * it publishes its copies of repos, wherever each is.
 */
export function useAutoLevels(projectId: string, project: UiProject | undefined): AutoLevel[] {
  const options = useMountedModules().options['composer.auto']
  const modules = options.filter(option => onIn(option, projectId) && (option.offered?.(project) ?? true)).map((option): AutoLevel => ({ id: option.id as PublishPick, label: option.label, description: option.description }))
  return [OFF, ...modules]
}

/** The pick in force among `levels`: the one saved, else Commit, else the furthest offered short of the saved one. */
export function autoPickIn(saved: PublishPick | undefined, levels: readonly AutoLevel[]): PublishPick {
  return pickIn(saved, levels.map(level => level.id))
}

/** The level in the words the menu button's hover says: "Off" alone would not say what is off. */
export function autoSaid(publish: PublishPick, levels: readonly AutoLevel[]): string {
  return publish === 'nothing' ? 'Auto off' : (levels.find(level => level.id === publish)?.label ?? publish)
}

/**
 * The level on the menu button itself, after the model and the account (#2526): a person sees what
 * the agent is told to do with its work before the Start, without opening the menu. Off adds nothing
 * to the message, so it says nothing there either.
 */
export function autoEntry(publish: PublishPick, levels: readonly AutoLevel[]): UiSaidEntry | undefined {
  const level = publish === 'nothing' ? undefined : levels.find(one => one.id === publish)
  return level ? { words: level.label, icon: GitMerge } : undefined
}

// The "When it finishes" row of the box's menu, under the session's own lines: how far the agent
// publishes its work when it finishes (the Auto level), every level in view, one press each, what
// each does on its hover. The menu button's hover says the pick with the menu shut.
// One level holds for all the session works in (his pick, over a level per repo): with no project, a
// small line under it says what the level is for, the session's copies of repos (`covers`).
export function AutoMenu({
  publish,
  levels,
  onPublish,
  covers,
}: {
  /** The publish pick in force. */
  publish: PublishPick
  /** The levels the project is offered ({@link useAutoLevels}). */
  levels: readonly AutoLevel[]
  onPublish: (pick: PublishPick) => void
  /** What the level is for, in a session with no project: said under the row. */
  covers?: string | undefined
}) {
  return (
    <SetupRow icon={<GitMerge aria-hidden />} label="When it finishes">
      <Segmented size="sm" label="When it finishes" value={publish} options={levels.map(level => ({ value: level.id, label: level.label, description: level.description }))} onChange={onPublish} />
      {covers !== undefined && <span className="w-full text-xs text-muted-foreground">{covers}</span>}
    </SetupRow>
  )
}

/** What a level is for in a session with no project: the copies of repos it has, its only work. Nothing to say of a project's. */
export function autoCovers(noProject: boolean): string | undefined {
  return noProject ? 'For each copied repo it changed' : undefined
}
