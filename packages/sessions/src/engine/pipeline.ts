import { FOR_RESTART, type RunContext, type RunOutcome } from '@openagt/hooks'

/** A step of a run: sessions' own, or a module's (`run.step`), named with it and its package when that is a plugin. */
export interface Step {
  /** What it does, in a few words, for the run's log and its errors: "make the checkout". */
  readonly name: string
  readonly module?: string
  readonly plugin?: string
  run(ctx: RunContext): void | Promise<void>
}

/** A run's steps, each in the order it runs in. */
export interface Steps {
  /** What prepares the run, then the agent's turns. */
  readonly work: readonly Step[]
  /** What finishes it, whatever its end. */
  readonly finish: readonly Step[]
}

/** How a run's pipeline went: the run's outcome, and every step that threw with what it threw. */
export interface PipelineResult {
  outcome: RunOutcome
  errors: { step: Step; error: unknown }[]
}

/**
 * Run a run's steps:
 *
 * - The first one that throws of those that prepare it, or the agent's turns, fails the run, named
 *   in its outcome, and the rest of them are skipped. A stop asked before one of them starts skips
 *   the rest too, and the run is stopped, or paused when OpenAgent stops to start again
 *   ({@link FOR_RESTART}).
 * - The turns set the outcome; one that sets none leaves the run done.
 * - Each step that finishes the run runs, also after another threw, so a failed run still gets its
 *   record saved and its checkout reclaimed. What they throw is in `errors`, and does not change
 *   the outcome.
 */
export async function runPipeline({ work, finish }: Steps, ctx: RunContext): Promise<PipelineResult> {
  const errors: PipelineResult['errors'] = []
  let ended: RunOutcome | undefined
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
