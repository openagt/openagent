import type { ModuleDefinition } from './module.js'

/**
 * A hook a package offers itself (#3194): the package that calls it defines it (`defineHook`) and exports
 * it, and a module that fills it depends on that package, as on any package whose function it calls.
 * Called with what the module brings, it makes an entry of the module's `adds`; the package reads the
 * entries of the modules that are on back with `Hooks.added`.
 */
export interface Hook<T> {
  (value: T): Added
  /** What `module` brings to this hook, in its own order. */
  of(module: ModuleDefinition): T[]
}

/** What a module brings to another package, made by that package's {@link Hook}. */
export interface Added {
  /** The hook it is for. */
  readonly hook: string
  /** It does something in a run: a person can have a run go without the plugin. */
  readonly inRuns: boolean
  readonly value: unknown
}

/** Define a hook, named with what it takes ("session step"). `check` throws for a value that is wrong. */
export function defineHook<T>(name: string, { inRuns = false, check }: { inRuns?: boolean; check?: (value: T) => void } = {}): Hook<T> {
  const add = (value: T): Added => {
    check?.(value)
    return { hook: name, inRuns, value }
  }
  return Object.assign(add, { of: (module: ModuleDefinition) => (module.adds ?? []).filter(added => added.hook === name).map(added => added.value as T) })
}
