import { defineModule, RunOrder, type RunContext } from '@openagt/hooks'

// uncertainty, a plugin kept per project, off until a person switches it on (#3003): its skill has an
// agent rate how uncertain its work is, after the work, in its pull request's body, and set the pull
// request to merge on its own once its checks pass at 1 or less. It only adds a way to merge, and
// knows nothing of how a run was told to publish: a run told to set its pull request to merge on its
// own still does, whatever the rating, and one told only to open it merges it at low uncertainty.
// Off, an agent rates nothing, and merges only what it was told to.

/** What every run is told, so that the skill is read when it matters: before a pull request is opened, not only when its description comes to mind. */
export const FOLLOW_SKILL = 'Before you open a pull request, and when a choice of an open one of yours is settled, follow your uncertainty skill: it says how to rate the work in its body, and when it may merge on its own.'

function tells(ctx: RunContext): void {
  ctx.context.push({ text: FOLLOW_SKILL })
}

export default defineModule({
  name: 'uncertainty',
  plugin: { scope: 'project', label: 'Uncertainty', about: 'Agents rate how uncertain their work is, and their pull requests merge on their own at low uncertainty.' },
  hooks: {
    'run.skills': () => [{ name: 'uncertainty', dir: new URL('../', import.meta.url) }],
    'run.step': [{ order: RunOrder.CONTEXT, name: 'follow the uncertainty skill', run: tells }],
  },
})
