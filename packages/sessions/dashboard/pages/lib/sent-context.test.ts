import { describe, expect, test } from 'vitest'
import { restartedPrompt } from '../../../src/browser.js'
import type { SessionEvent } from '../../../src/log/session-event.js'
import type { GivenItem } from '@openagt/agent-driver/browser'
import { messageContexts, sentPrompt, type LoadedEvent } from './sent-context.js'

const prompt = (text: string): SessionEvent => ({ kind: 'driver', event: { type: 'start', prompt: text } })
const DOCS = { name: 'docs', text: 'Search first.' }
const loaded = ({ files = [], servers = [DOCS], skills = [{ name: 'deploy', text: 'Deploy.' }] }: { files?: GivenItem[]; servers?: GivenItem[]; skills?: GivenItem[] } = {}): SessionEvent => ({ kind: 'driver', event: { type: 'loaded', given: [{ label: 'Files', items: files }, { label: 'MCP servers', items: servers }, { label: 'Skills', items: skills }] } })
const conversation = (agentProviderSessionId: string): SessionEvent => ({ kind: 'agent-provider-session', agentProviderSessionId })
const none = { added: [], changed: [], gone: [] }

describe('the context of each message', () => {
  test("a file's text, a server's or a skill's description that only one of two turns has is no change; another text is one", () => {
    const later = prompt('two')
    const file = (text?: string) => ({ name: 'AGENTS.md', ...(text !== undefined ? { text } : {}) })
    const full = loaded({ files: [file('Be brief.')] })
    const late = loaded({ files: [file()], servers: [{ name: 'docs' }], skills: [{ name: 'deploy' }] })
    for (const events of [[prompt('one'), full, later, late], [prompt('one'), late, later, full]]) expect(messageContexts(events).get(later)).toEqual({ first: false })
    expect(messageContexts([prompt('one'), full, later, loaded({ files: [file('Be thorough.')] })]).get(later)?.change?.given).toContainEqual({ label: 'Files', ...none, changed: [file('Be thorough.')] })
  })

  test("a skill's SKILL.md that says something else is no change: the agent has it only once it uses the skill", () => {
    const later = prompt('two')
    const skill = (kept: string, text: string) => ({ name: 'deploy', text, items: [{ name: 'SKILL.md', kept }] })
    const deploy = (kept: string, text = 'Deploy.') => loaded({ skills: [skill(kept, text)] })
    expect(messageContexts([prompt('one'), deploy('a.md'), later, deploy('b.md')]).get(later)).toEqual({ first: false })
    expect(messageContexts([prompt('one'), deploy('a.md'), later, deploy('b.md', 'Ship.')]).get(later)?.change?.given).toEqual([{ label: 'Skills', ...none, changed: [skill('b.md', 'Ship.')] }])
  })

  test('a change OpenAgent restarted into counts for the message whose work went on, and is not said again', () => {
    const [one, two, three] = [prompt('one'), prompt('two'), prompt('three')]
    const gone = loaded({ servers: [] })
    const contexts = messageContexts([one, loaded(), two, loaded(), prompt(restartedPrompt([])), gone, three, gone])
    expect(contexts.get(two)).toEqual({ first: false, change: { given: [{ label: 'MCP servers', ...none, gone: [DOCS] }] } })
    expect(contexts.get(three)).toEqual({ first: false })
  })

  test("a message its agent started a fresh conversation with is a first message again, the context it has said anew in the log or not, its words and all", () => {
    const two: SessionEvent = { kind: 'driver', event: { type: 'start', prompt: 'two', attached: 'Your earlier conversation in this session is gone.' } }
    const three = prompt('three')
    const gone = loaded({ servers: [] })
    const log = [prompt('one'), conversation('a'), loaded(), two, conversation('b')]
    expect(messageContexts(log).get(two)).toEqual({ first: true, loaded: (loaded() as { event: LoadedEvent }).event })
    const contexts = messageContexts([...log, gone, three, conversation('b'), gone])
    expect(sentPrompt(two, contexts.get(two))).toEqual({ words: 'two', injected: [{ text: 'Your earlier conversation in this session is gone.' }], loaded: (gone as { event: LoadedEvent }).event })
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
    expect(messageContexts([two, loaded({ skills: [] })], { from: 100, earlier: [loaded()] }).get(two)?.change?.given.map(({ label, gone }) => [label, gone.map(item => item.name)])).toEqual([['Skills', ['deploy']]])
  })
})
