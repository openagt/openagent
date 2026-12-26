import { createHooks, DISTRIBUTION_ENV, loadHandedDown, type Hooks } from '@openagt/hooks'

/** The hooks of the distribution handed down to this process, as read last, by the file they were read off. */
let read: { file: string; hooks: Promise<Hooks | undefined> } | undefined

/**
 * The hooks of the distribution handed down to this process ({@link DISTRIBUTION_ENV}), none where
 * none was. Read once for each distribution file: its modules were found and loaded again at every
 * call, a thousand file calls of each page's first batch.
 */
export function handedDownHooks(env: NodeJS.ProcessEnv = process.env): Promise<Hooks | undefined> {
  const file = env[DISTRIBUTION_ENV] ?? ''
  if (read?.file !== file) {
    const hooks = loadHandedDown(env).then(modules => (modules ? createHooks(modules) : undefined))
    // A distribution that did not load is read again at the next call, not kept as its answer.
    hooks.catch(() => {
      if (read?.hooks === hooks) read = undefined
    })
    read = { file, hooks }
  }
  return read.hooks
}
