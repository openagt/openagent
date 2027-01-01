import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isPidAlive } from '@openagt/agent-driver'
import { RESTART_MS, Signals } from './signals.js'

const until = async (holds: () => boolean | Promise<boolean>, what: string): Promise<void> => {
  for (let i = 0; i < 500; i++) {
    if (await holds()) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.fail(`never: ${what}`)
}

test("an automation's signal runs while the automation is wanted, each print named by it; one that ends is said, and started again a minute later; no longer wanted, or at the stop, it ends", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'signals-'))
  const came: string[] = []
  const lines: string[] = []
  let now = 0
  const signals = new Signals(dir, name => void came.push(name), line => void lines.push(line), () => now)
  const env = async (): Promise<Record<string, string>> => ({ WHO: 'octo' })
  const pid = async (name: string): Promise<number> => Number(await readFile(join(dir, name), 'utf8').catch(() => '0'))
  try {
    // It prints, and waits for the end of its input, as a signal does.
    const stays = { name: 'reply', shell: 'echo $$ > "$WHO.pid"; echo came; read -r line; echo over > over' }
    await signals.keep([stays], async () => undefined)
    assert.equal(await pid('octo.pid'), 0, 'nothing runs with no account to run as')
    await signals.keep([stays], env)
    await until(() => came.length === 1, 'its print')
    const first = await pid('octo.pid')
    await signals.keep([stays], env)
    assert.equal(await pid('octo.pid'), first, 'one of it')
    await signals.keep([], env)
    await until(() => !isPidAlive(first), 'its end once its automation is off')
    assert.deepEqual([came, lines], [['reply'], []], 'an end it was told is no failure')

    const fails = { name: 'reply', shell: 'echo x >> runs; echo "cannot start" >&2; exit 1' }
    const runs = async (): Promise<number> => (await readFile(join(dir, 'runs'), 'utf8').catch(() => '')).length / 2
    await signals.keep([fails], env)
    await until(() => lines.length === 2, 'why it ended')
    assert.deepEqual(lines, ['cannot start', '[scheduler] the signal of reply ended, and is started again in a minute: cannot start'])
    now += RESTART_MS - 1
    await signals.keep([fails], env)
    assert.equal(await runs(), 1)
    now += 1
    await signals.keep([fails], env)
    await until(async () => (await runs()) === 2, 'its second start')

    await signals.keep([stays], env)
    await until(() => came.length === 2, 'the changed command running')
    signals.stop()
    const last = await pid('octo.pid')
    await until(() => !isPidAlive(last), 'its end at the stop')
  } finally {
    signals.stop()
    await rm(dir, { recursive: true, force: true })
  }
})
