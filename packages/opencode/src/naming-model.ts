import { isFree } from './free-models.js'

// The small model that names a session on OpenCode. OpenCode has the models of many providers, and one
// provider may serve those of many companies (OpenCode Zen, OpenRouter, Copilot): the person's words
// go to no company the session's own model does not take them to.

/** What the small models are called, the first choice first: each by the words its id has. */
const SMALL = [['luna'], ['haiku'], ['flash', 'lite'], ['flash'], ['mini'], ['nano']]

/** One that answers in something else than words. */
const NO_WORDS = /\b(image|audio|tts|live)\b/

/** Where a model runs and who made it: its provider with any folder after it, and the first word of its name (`claude`), past the region Amazon Bedrock puts before it. */
function madeBy(id: string): string {
  const name = id.lastIndexOf('/') + 1
  return id.slice(0, name) + words(id.slice(name).replace(/^(us|eu|apac|global)\./, ''))[0]
}

const words = (id: string): string[] => id.toLowerCase().split(/[^a-z0-9]+/)

/** Whether `a` is a newer version than `b`, by the numbers in their ids. */
function newer(a: string, b: string): boolean {
  const [x, y] = [a, b].map(id => (id.match(/\d+/g) ?? []).map(Number)) as [number[], number[]]
  const at = x.findIndex((part, i) => part !== y[i])
  return at !== -1 && x[at]! > (y[at] ?? -1)
}

/**
 * The one of `models` that names a session on `model`: the newest small one of the same provider and
 * the same maker. A free model names its own sessions, which costs nothing. None where there is no small one.
 */
export function namingModel(model: string, models: readonly string[]): string | undefined {
  if (isFree(model)) return model
  const near = models.filter(id => madeBy(id) === madeBy(model) && !NO_WORDS.test(id))
  for (const small of SMALL) {
    const found = near.filter(id => small.every(word => words(id).includes(word)))
    if (found.length > 0) return found.reduce((best, id) => (newer(id, best) ? id : best))
  }
  return undefined
}
