import { describe, expect, test } from 'vitest'
import { restartedPrompt, type RunEvent } from '@openagt/hooks'
import { messageContexts, type LoadedEvent } from './sent-context.js'

const prompt = (text: string): RunEvent => ({ kind: 'driver', event: { type: 'start', prompt: text } })
const loaded = (fields: Partial<LoadedEvent> = {}): RunEvent => ({ kind: 'driver', event: { type: 'loaded', files: [], servers: [{ name: 'docs', instructions: 'Search first.' }], skills: [{ name: 'deploy', description: 'Deploy.' }], ...fields } })
const none = { added: [], changed: [], gone: [] }

describe('the context of each message', () => {
  test("a server's text or a skill's description that only one of two turns has is no change", () => {
    const later = prompt('two')
    const late = loaded({ servers: [{ name: 'docs' }], skills: [{ name: 'deploy' }] })
    for (const events of [[prompt('one'), loaded(), later, late], [prompt('one'), late, later, loaded()]]) expect(messageContexts(events).get(later)).toEqual({ first: false })
  })

  test('a change OpenAgent restarted into counts for the message whose work went on, and is not said again', () => {
    const [one, two, three] = [prompt('one'), prompt('two'), prompt('three')]
    const gone = loaded({ servers: [] })
    const contexts = messageContexts([one, loaded(), two, loaded(), prompt(restartedPrompt([])), gone, three, gone])
    expect(contexts.get(two)).toEqual({ first: false, change: { files: none, skills: none, servers: { ...none, gone: [{ name: 'docs', instructions: 'Search first.' }] } } })
    expect(contexts.get(three)).toEqual({ first: false })
  })

  test('in the end of a log, the first message is a later one, read against what was loaded before it', () => {
    const two = prompt('two')
    expect(messageContexts([two, loaded()], { from: 100, earlier: [loaded()] }).get(two)).toEqual({ first: false })
    expect(messageContexts([two, loaded({ skills: [] })], { from: 100, earlier: [loaded()] }).get(two)?.change?.skills.gone.map(skill => skill.name)).toEqual(['deploy'])
  })
})
