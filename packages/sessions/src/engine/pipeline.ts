import type { SessionContext, SessionOutcome } from '../plugin.js'
import { FOR_RESTART } from '@openagt/agent-driver'

/** A step of a session: sessions' own, or a plugin's (`SessionPlugin`), with its package. */
export interface Step {
  /** What it does, in a few words, for the session's log and its errors: "make the session's folder". */
  readonly name: string
  readonly plugin?: string
  run(ctx: SessionContext): void | Promise<void>
}

/** A session's steps, each in the order it runs in. */
export interface Steps {
  /** What prepares the session, then the agent's turns. */
  readonly work: readonly Step[]
  /** What finishes it, whatever its end. */
  readonly finish: readonly Step[]
}

/** How a session's pipeline went: the session's outcome, and every step that threw with what it threw. */
export interface PipelineResult {
  outcome: SessionOutcome
  errors: { step: Step; error: unknown }[]
}

/**
 * Run a session's steps:
 *
 * - The first one that throws of those that prepare it, or the agent's turns, fails the session, named
 *   in its outcome, and the rest of them are skipped. A stop asked before one of them starts skips
 *   the rest too, and the session is stopped, or paused when OpenAgent stops to start again
 *   ({@link FOR_RESTART}).
 * - The turns set the outcome; one that sets none leaves the session done.
 * - Each step that finishes the session runs, also after another threw, so a failed session still gets its
 *   record saved and its copy reclaimed. What they throw is in `errors`, and does not change
 *   the outcome.
 */
export async function runPipeline({ work, finish }: Steps, ctx: SessionContext): Promise<PipelineResult> {
  const errors: PipelineResult['errors'] = []
  let ended: SessionOutcome | undefined
  for (const step of work) {
    if (ctx.signal.aborted) {
      ended = { status: ctx.signal.reason === FOR_RESTART ? 'paused' : 'stopped' }
      break
    }
    try {
      const before = ctx.context.length
      await step.run(ctx)
      if (step.plugin !== undefined) for (const part of ctx.context.slice(before)) part.plugin = step.plugin
    } catch (error) {
      errors.push({ step, error })
      ended = { status: 'failed', error: `${step.name}: ${error instanceof Error ? error.message : String(error)}` }
      break
    }
  }
  ctx.outcome = ended ?? ctx.outcome ?? { status: 'done' }
  for (const step of finish) {
    try {
      await step.run(ctx)
    } catch (error) {
      errors.push({ step, error })
    }
  }
  return { outcome: ctx.outcome, errors }
}
