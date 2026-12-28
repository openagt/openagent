import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { oneAtATime } from './one-at-a-time.js'

const tick = (): Promise<void> => new Promise(resolve => setImmediate(resolve))

test('oneAtATime runs those of one session in the order they came', async () => {
  const order: string[] = []
  let releaseFirst = (): void => {}
  const first = oneAtATime('/tmp/a', async () => {
    order.push('first:start')
    await new Promise<void>(resolve => (releaseFirst = resolve))
    order.push('first:end')
  })
  const second = oneAtATime('/tmp/a', async () => {
    order.push('second')
  })
  await tick()
  // The second holder must not have started while the first is parked.
  assert.deepEqual(order, ['first:start'])
  releaseFirst()
  await Promise.all([first, second])
  assert.deepEqual(order, ['first:start', 'first:end', 'second'])
})

test('those of different sessions never wait for each other', async () => {
  const order: string[] = []
  let release = (): void => {}
  const held = oneAtATime('/tmp/a', async () => {
    await new Promise<void>(resolve => (release = resolve))
    order.push('a')
  })
  await oneAtATime('/tmp/b', async () => {
    order.push('b')
  })
  assert.deepEqual(order, ['b']) // b finished while a was still parked
  release()
  await held
})

test('a failed holder surfaces its own error and does not poison the next one (#refuse-loudly)', async () => {
  await assert.rejects(
    oneAtATime('/tmp/a', async () => {
      throw new Error('teardown broke')
    }),
    /teardown broke/,
  )
  assert.equal(await oneAtATime('/tmp/a', async () => 'ran'), 'ran')
})
