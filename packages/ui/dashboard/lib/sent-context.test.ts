import { describe, expect, test } from 'vitest'
import { restartedPrompt, type RunEvent } from '@openagt/hooks'
import { messageContexts, sentPrompt, type LoadedEvent } from './sent-context.js'

const prompt = (text: string): RunEvent => ({ kind: 'driver', event: { type: 'start', prompt: text } })
const loaded = (fields: Partial<LoadedEvent> = {}): RunEvent => ({ kind: 'driver', event: { type: 'loaded', files: [], servers: [{ name: 'docs', instructions: 'Search first.' }], skills: [{ name: 'deploy', description: 'Deploy.' }], ...fields } })
const conversation = (sessionId: string): RunEvent => ({ kind: 'session-update', sessionId })
const none = { added: [], changed: [], gone: [] }

describe('the context of each message', () => {
  test("a file's text, a server's or a skill's description that only one of two turns has is no change; another text is one", () => {
    const later = prompt('two')
    const file = (text?: string) => ({ path: 'AGENTS.md', ...(text !== undefined ? { text } : {}) })
    const full = loaded({ files: [file('Be brief.')] })
    const late = loaded({ files: [file()], servers: [{ name: 'docs' }], skills: [{ name: 'deploy' }] })
    for (const events of [[prompt('one'), full, later, late], [prompt('one'), late, later, full]]) expect(messageContexts(events).get(later)).toEqual({ first: false })
    expect(messageContexts([prompt('one'), full, later, loaded({ files: [file('Be thorough.')] })]).get(later)?.change?.files).toEqual({ ...none, changed: [file('Be thorough.')] })
  })

  test("a skill's SKILL.md that says something else is no change: the agent has it only once it uses the skill", () => {
    const later = prompt('two')
    const deploy = (file: string, description = 'Deploy.') => loaded({ skills: [{ name: 'deploy', description, file }] })
    expect(messageContexts([prompt('one'), deploy('a.md'), later, deploy('b.md')]).get(later)).toEqual({ first: false })
    expect(messageContexts([prompt('one'), deploy('a.md'), later, deploy('b.md', 'Ship.')]).get(later)?.change?.skills.changed).toEqual([{ name: 'deploy', description: 'Ship.', file: 'b.md' }])
  })

  test('a change OpenAgent restarted into counts for the message whose work went on, and is not said again', () => {
    const [one, two, three] = [prompt('one'), prompt('two'), prompt('three')]
    const gone = loaded({ servers: [] })
    const contexts = messageContexts([one, loaded(), two, loaded(), prompt(restartedPrompt([])), gone, three, gone])
    expect(contexts.get(two)).toEqual({ first: false, change: { files: none, skills: none, servers: { ...none, gone: [{ name: 'docs', instructions: 'Search first.' }] } } })
    expect(contexts.get(three)).toEqual({ first: false })
  })

  test("a message its agent started a fresh conversation with is a first message again, the context it has said anew in the log or not, its words and all", () => {
    const two: RunEvent = { kind: 'driver', event: { type: 'start', prompt: 'two', attached: 'Your earlier conversation in this run is gone.' } }
    const three = prompt('three')
    const gone = loaded({ servers: [] })
    const log = [prompt('one'), conversation('a'), loaded(), two, conversation('b')]
    expect(messageContexts(log).get(two)).toEqual({ first: true, loaded: (loaded() as { event: LoadedEvent }).event })
    const contexts = messageContexts([...log, gone, three, conversation('b'), gone])
    expect(sentPrompt(two, contexts.get(two))).toEqual({ words: 'two', injected: [{ text: 'Your earlier conversation in this run is gone.' }], loaded: (gone as { event: LoadedEvent }).event })
    expect(contexts.get(three)).toEqual({ first: false })
    // In the end of a long log, too: the conversation before it is among the lines the page is sent of what came before.
    expect(messageContexts([two, conversation('b')], { from: 100, earlier: [conversation('a'), loaded()] }).get(two)?.first).toBe(true)
    expect(messageContexts([two, conversation('a')], { from: 100, earlier: [conversation('a'), loaded()] }).get(two)).toEqual({ first: false })
  })

  test('a fresh conversation OpenAgent went on in after a restart makes no message a first one: that prompt has no row', () => {
    const [one, two, three] = [prompt('one'), prompt('two'), prompt('three')]
    const contexts = messageContexts([one, conversation('a'), loaded(), two, conversation('a'), prompt(restartedPrompt([])), conversation('b'), three, conversation('b')])
    expect([two, three].map(message => contexts.get(message))).toEqual([{ first: false }, { first: false }])
  })

  test('in the end of a log, the first message is a later one, read against what was loaded before it', () => {
    const two = prompt('two')
    expect(messageContexts([two, loaded()], { from: 100, earlier: [loaded()] }).get(two)).toEqual({ first: false })
    expect(messageContexts([two, loaded({ skills: [] })], { from: 100, earlier: [loaded()] }).get(two)?.change?.skills.gone.map(skill => skill.name)).toEqual(['deploy'])
  })
})
