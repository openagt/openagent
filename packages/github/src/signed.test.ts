import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunContext } from '@openagt/hooks'
import { fakeRun } from '@openagt/hooks/testing'
import { ASSETS_URL } from './comment.js'
import type { GhRunner } from './gh.js'
import { githubModule } from './module.js'
import { namedAfterCreate } from './signed.js'

// A request an agent opened with `gh pr create` gets, when the turn ends, what `github open` gives one:
// the line that says what wrote it and links its session, and its place on the run's record (#3035).

const RUN = '2026-12-21T15-51-55-648Z'
const SKILLS_2 = 'https://github.com/openagt/skills/pull/2'
const LINE = `<img src="${ASSETS_URL}/claude.svg" width="16" height="16" align="top" alt="Claude Code"> (opus-5-5, xhigh effort) · [@brillout's session](http://localhost:4200/openagent/${RUN})`

/** The log as it was for openagt/skills#2: opened with `gh` from a clone in `/tmp`, its address cut off the answer by `tail`, and read back a moment later. */
const LOG = [
  { kind: 'start', prompt: '/reply', by: { openagent: 'scheduler', row: 'reply', for: 'brillout' } },
  { kind: 'action', label: 'Bash', detail: 'cd /tmp/fix && cat > pr.md …', whole: 'cd /tmp/fix && cat > pr.md <<EOF\nOne skill\nEOF\ngh pr create -R openagt/skills --title "New skill" --body-file pr.md 2>&1 | tail -1', id: 't1', at: '2026-12-23T11:33:43.970Z' },
  { kind: 'output', id: 't1', text: '', at: '2026-12-23T11:33:46.100Z' },
  { kind: 'action', label: 'Bash', detail: 'gh pr list -R openagt/skills --json number,url', id: 't2', at: '2026-12-23T11:33:47.465Z' },
  { kind: 'output', id: 't2', text: `{"number":2,"url":"${SKILLS_2}"}`, at: '2026-12-23T11:33:47.976Z' },
]

interface Pull {
  login: string
  createdAt: string
  state: string
  body: string
  branch: string
}

const PULL: Pull = { login: 'brillout-agent', createdAt: '2026-12-23T11:33:45Z', state: 'open', body: 'One skill', branch: 'agent-uncertainty-skill' }

/** A run's turn ends, its log `log`, on a GitHub that has `pulls` by address: what was written there, and the run. */
async function turnEnds(pulls: Record<string, Pull>, log: readonly object[] = LOG, account: string | null = 'brillout-agent', turns = 1): Promise<{ written: string[]; asked: string[]; ctx: RunContext }> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'signed-')))
  try {
    const project = join(dir, 'openagent')
    const workspace = join(project, '.branches', 'agent-x')
    await mkdir(join(workspace, '.openagent'), { recursive: true })
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: project })
    execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/openagt/openagent.git'], { cwd: project })
    await writeFile(join(workspace, '.openagent', `${RUN}.json`), JSON.stringify({ id: RUN, driver: 'claude-code', model: 'claude-opus-5-5', effort: 'xhigh' }))
    await writeFile(join(workspace, '.openagent', `${RUN}.jsonl`), log.map(line => JSON.stringify(line) + '\n').join(''))
    const written: string[] = []
    const asked: string[] = []
    const gh: GhRunner = async (args, _cwd, env) => {
      assert.equal(env?.['GH_TOKEN'], 'the-accounts', 'as the account the run works as')
      const path = args.find(arg => arg.startsWith('repos/'))!
      const pull = pulls[path.replace('repos/', 'https://github.com/').replace('/pulls/', '/pull/')]
      if (pull === undefined) throw new Error('gh: Not Found (HTTP 404)')
      if (!args.includes('PATCH')) return (asked.push(path), JSON.stringify(pull))
      pull.body = args.find(arg => arg.startsWith('body='))!.slice('body='.length)
      written.push(pull.body)
      return ''
    }
    const ctx = fakeRun({ id: RUN, project: { id: 'openagent', name: 'openagent', dir: project }, workspace, facts: account !== null ? { github: { account } } : {}, env: { GH_TOKEN: 'the-accounts', XDG_CONFIG_HOME: join(dir, 'config') } })
    const steps = githubModule({ gh, requestOfBranch: async () => undefined }).hooks['run.step'] ?? []
    for (let turn = 0; turn < turns; turn++) for (const name of ['sign the pull requests opened with gh', 'read the pull request back']) await steps.find(step => step.name === name)!.run(ctx)
    return { written, asked, ctx }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test("a request the agent opened with gh pr create opens with the line github open writes, its session's link in it, once its turn ends, and is on the run's record", async () => {
  const { written, ctx } = await turnEnds({ [SKILLS_2]: { ...PULL } }, LOG, 'brillout-agent', 2)
  assert.deepEqual(written, [`${LINE}\n\nOne skill`], 'once, however many turns end')
  assert.deepEqual(ctx.facts.github, { account: 'brillout-agent', copyPrs: [{ repo: 'skills', number: 2, url: SKILLS_2, branch: 'agent-uncertainty-skill' }] })
})

test('a request merged or closed by then keeps its text, and is on the record all the same', async () => {
  const { written, ctx } = await turnEnds({ [SKILLS_2]: { ...PULL, state: 'closed' } })
  assert.deepEqual([written, ctx.facts.github?.copyPrs?.length], [[], 1])
})

test("a request that is not the call's is left as it is: another account's, one opened before the call, and another session's of the same moment", async () => {
  const others: Pull[] = [
    { ...PULL, login: 'someone' },
    { ...PULL, createdAt: '2026-12-23T11:32:00Z' },
    { ...PULL, body: `${LINE.replace(RUN, '2026-12-22T09-00-00-000Z')}\n\nTheirs` },
  ]
  for (const pull of others) {
    const { written, ctx } = await turnEnds({ [SKILLS_2]: pull })
    assert.deepEqual([written, ctx.facts.github], [[], { account: 'brillout-agent' }])
  }
})

test('GitHub is asked nothing for a run that ran no gh pr create, or that works as no account; one it cannot answer for is left for the next turn', async () => {
  const opened = LOG.filter(line => !('id' in line) || line.id !== 't1')
  assert.deepEqual((await turnEnds({ [SKILLS_2]: { ...PULL } }, opened)).asked, [])
  assert.deepEqual((await turnEnds({ [SKILLS_2]: { ...PULL } }, LOG, null)).asked, [])
  assert.deepEqual((await turnEnds({})).ctx.facts.github, { account: 'brillout-agent' })
})

test('the requests of a gh pr create are those its agent names within a minute of its answer, not what a person said nor what comes later', () => {
  const at = (seconds: number) => new Date(Date.parse('2026-12-23T11:00:00Z') + seconds * 1000).toISOString()
  const pull = (number: number) => `https://github.com/o/r/pull/${number}`
  const log = [
    { kind: 'output', id: 'a', text: pull(1), at: at(0) },
    { kind: 'action', label: 'Bash', detail: 'pnpm test && gh pr create --fill', id: 'b', at: at(10) },
    { kind: 'prompt', text: pull(2), at: at(20) },
    { kind: 'output', id: 'b', text: `Warning: 1 uncommitted change\n${pull(3)}\n`, at: at(300) },
    { kind: 'said', text: `Opened ${pull(3)}, after ${pull(4)}.`, at: at(310) },
    { kind: 'said', text: pull(5), at: at(400) },
  ]
  const text = log.map(line => JSON.stringify(line)).join('\n') + '\nnot json\n'
  assert.deepEqual([...namedAfterCreate(text).keys()], [pull(3), pull(4)])
  assert.equal(namedAfterCreate(text.replace('gh pr create', 'gh pr view')).size, 0)
})
