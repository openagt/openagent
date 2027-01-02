import { describe, expect, test } from 'vitest'
import { agentOptions, modelEfforts, modelName, newestAndMore, sharedStart } from './models.js'

const LEVELS = [{ id: 'low' }, { id: 'medium' }, { id: 'high' }]
const CLAUDE = { id: 'claude-code', label: 'Claude Code', list: 'claude', models: { models: [{ id: 'opus', name: 'Opus 5.5', resolvedId: 'claude-opus-5-5', efforts: LEVELS }, { id: 'haiku', name: 'Haiku 5.5' }] } }

describe('modelName', () => {
  test('a listed model is named as its agent names it, by its id or the full id it runs today', () => {
    expect(modelName(CLAUDE, 'opus')).toBe('Opus 5.5')
    expect(modelName(CLAUDE, 'claude-opus-5-5')).toBe('Opus 5.5')
  })

  test('a model the agent does not list, or an agent not answered yet, is named by its id', () => {
    expect(modelName(CLAUDE, 'fable')).toBe('fable')
    expect(modelName(undefined, 'opus')).toBe('opus')
    expect(modelName({ ...CLAUDE, models: { models: [], error: 'not logged in' } }, 'opus')).toBe('opus')
  })
})

describe('agentOptions', () => {
  test('every agent provider, in the order the distribution has them, with the models it listed by its own names, or why there are none', () => {
    const options = agentOptions([CLAUDE, { id: 'codex', label: 'Codex', models: { models: [], error: 'not logged in' } }])
    expect(options.map(o => [o.value, o.label, o.list, o.models.map(m => m.label), o.models.length ? undefined : o.modelsNote])).toEqual([
      ['claude-code', 'Claude Code', 'claude', ['Opus 5.5', 'Haiku 5.5'], undefined],
      ['codex', 'Codex', undefined, [], 'not logged in'],
    ])
  })

  test('an agent whose program is not on the computer is said not installed', () => {
    const [codex] = agentOptions([{ id: 'codex', label: 'Codex', models: { models: [], error: '`codex` could not start: spawn codex ENOENT', missing: true } }])
    expect([codex?.modelsNote, codex?.missing]).toEqual(['Codex is not installed.', true])
  })

  test('an account offered fewer models than its program ships with has a line saying how many; none when nothing is missing or the bundled list was not read', () => {
    const luna = { models: [{ id: 'gpt-6-luna', name: 'GPT-6-Luna' }, { id: 'gpt-5.6-luna', name: 'GPT-5.6-Luna' }] }
    const of = (models: object) => agentOptions([{ id: 'codex', label: 'Codex', models } as never])[0]!.fewerNote
    const eleven = [...Array.from({ length: 9 }, (_, at) => ({ id: `gpt-${at}`, name: `GPT-${at}` })), ...luna.models]
    expect(of({ ...luna, shipped: eleven })).toBe('Codex offers 2 models on this account.')
    expect(of({ models: [luna.models[0]], shipped: eleven })).toBe('Codex offers 1 model on this account.')
    expect(of({ ...luna, shipped: luna.models })).toBeUndefined()
    expect(of(luna)).toBeUndefined()
    expect(of({ models: [], error: 'not logged in' })).toBeUndefined()
  })

  test("the models its program ships with that the account does not offer are offered greyed, in the program's order, saying why by the account's email and plan, else its name (#2523)", () => {
    const luna = [{ id: 'gpt-6-luna', name: 'GPT-6-Luna' }]
    const shipped = [{ id: 'gpt-6.2-sol', name: 'GPT-6.2-Sol' }, ...luna, { id: 'gpt-5.5-sol', name: 'GPT-5.5-Sol' }]
    const of = (more: object, models: object = { models: luna, shipped }) => agentOptions([{ id: 'codex', label: 'Codex', models, ...more } as never])[0]!
    const free = of({ account: { name: 'Suleiman', email: 'ada@example.com', plan: 'free' } })
    expect(free.models).toEqual([{ value: 'gpt-6-luna', label: 'GPT-6-Luna' }])
    expect(free.unoffered).toEqual([
      { value: 'gpt-6.2-sol', label: 'GPT-6.2-Sol', unoffered: 'Codex does not offer it on ada@example.com, a free plan' },
      { value: 'gpt-5.5-sol', label: 'GPT-5.5-Sol', unoffered: 'Codex does not offer it on ada@example.com, a free plan' },
    ])
    expect(of({ account: { name: 'Rom', email: 'rom@example.com' } }).unoffered[0]!.unoffered).toBe('Codex does not offer it on rom@example.com')
    expect(of({ account: { name: 'Rom' } }).unoffered[0]!.unoffered).toBe('Codex does not offer it on the account Rom')
    expect(of({}).unoffered[0]!.unoffered).toBe('Codex does not offer it on this account')
    // Nothing is greyed where the bundled list was not read, or the account listed none.
    expect(of({}, { models: luna }).unoffered).toEqual([])
    expect(of({}, { models: [], error: 'not logged in' }).unoffered).toEqual([])
  })

  test('before the agents answer, there are none', () => {
    expect(agentOptions(undefined)).toEqual([])
  })
})

describe('modelEfforts', () => {
  test('the levels the picked model offers, by its own id or the full id it runs', () => {
    expect(modelEfforts(CLAUDE, 'opus')).toEqual(LEVELS)
    expect(modelEfforts(CLAUDE, 'claude-opus-5-5')).toEqual(LEVELS)
  })

  test('a model that offers none, no model, and an agent not answered yet all offer none', () => {
    expect(modelEfforts(CLAUDE, 'haiku')).toEqual([])
    expect(modelEfforts(CLAUDE, undefined)).toEqual([])
    expect(modelEfforts(undefined, 'opus')).toEqual([])
  })
})

describe("a row's models", () => {
  const of = (...labels: string[]) => labels.map(label => ({ value: label, label }))
  const said = (...labels: string[]) => {
    const { newest, more } = newestAndMore(of(...labels))
    return [newest.map(model => model.label), more.map(model => model.label)]
  }

  test('the first of each family is in view, every other one under More, both in the agent\'s order', () => {
    expect(said('Opus 5.5', 'Fable 5.2', 'Sonnet 5.5', 'Haiku 5.5', 'Fable 5.1', 'Sonnet 5', 'Opus 4.8')).toEqual([['Opus 5.5', 'Fable 5.2', 'Sonnet 5.5', 'Haiku 5.5'], ['Fable 5.1', 'Sonnet 5', 'Opus 4.8']])
    expect(said('GPT-6.2-Sol', 'GPT-6.2-Astra', 'GPT-6.1 Terra', 'GPT-6.1-Sol', 'GPT-6-Luna', 'GPT-5.6-Terra')).toEqual([['GPT-6.2-Sol', 'GPT-6.2-Astra', 'GPT-6.1 Terra', 'GPT-6-Luna'], ['GPT-6.1-Sol', 'GPT-5.6-Terra']])
  })

  test('four models or fewer are all in view, with no More, whatever their families', () => {
    expect(said('GPT-6-Luna', 'GPT-5.6-Luna')).toEqual([['GPT-6-Luna', 'GPT-5.6-Luna'], []])
    expect(said('Opus 5.5', 'Opus 4.8', 'Opus 4.5', 'Haiku 5.5')).toEqual([['Opus 5.5', 'Opus 4.8', 'Opus 4.5', 'Haiku 5.5'], []])
    expect(said('Opus 5.5')).toEqual([['Opus 5.5'], []])
  })

  test("the models the account does not offer come after its own: in view where all fit, else under More, never putting one it offers out of view (#2523)", () => {
    const split = (models: string[], unoffered: string[]) => {
      const { newest, more } = newestAndMore(of(...models), of(...unoffered))
      return [newest.map(model => model.label), more.map(model => model.label)]
    }
    expect(split(['GPT-6-Luna', 'GPT-5.6-Luna'], ['GPT-6.2-Sol'])).toEqual([['GPT-6-Luna', 'GPT-5.6-Luna', 'GPT-6.2-Sol'], []])
    expect(split(['GPT-6-Luna', 'GPT-5.6-Luna'], ['GPT-6.2-Sol', 'GPT-6.2-Astra', 'GPT-6.1 Terra'])).toEqual([['GPT-6-Luna', 'GPT-5.6-Luna'], ['GPT-6.2-Sol', 'GPT-6.2-Astra', 'GPT-6.1 Terra']])
    expect(split(['A 1', 'B 1', 'C 1', 'D 1', 'A 0'], ['E 1'])).toEqual([['A 1', 'B 1', 'C 1', 'D 1'], ['A 0', 'E 1']])
  })

  test('a fifth family is under More', () => {
    expect(said('A 1', 'B 1', 'C 1', 'D 1', 'E 1')).toEqual([['A 1', 'B 1', 'C 1', 'D 1'], ['E 1']])
  })

  test('what every name starts with is left out, and nothing where they share no word', () => {
    expect(sharedStart(of('GPT-6.2-Sol', 'GPT-6-Luna'))).toBe('GPT-')
    expect(sharedStart(of('Opus 5.5', 'Fable 5.2'))).toBe('')
    expect(sharedStart(of('OpenCode / Big Pickle', 'OpenCode / Flint 1.1'))).toBe('OpenCode / ')
    expect(sharedStart(of('OpenCode / Big Pickle', 'OpenAI / GPT-5.5'))).toBe('')
    expect(sharedStart(of('GPT-5.6'))).toBe('')
  })
})
