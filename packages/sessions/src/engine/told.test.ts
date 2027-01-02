import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { Told } from './told.js'

const FORK = 'Your GitHub account cannot write to this project: your pushes go to its fork me/shop.'
const COMMENTS = 'OpenAgent brings you new comments on your pull requests as messages.'
const COMMIT = 'When you finish, if you changed any file, commit your work.'
const PR = 'When you finish, if you changed any file, commit your work, push your branch and open its pull request with `github open`.'

/** A record of two conversations: the first gone, the session going on in a fresh one, with a message read mid-turn there. */
const told = (...texts: string[]) => texts.map(text => ({ text }))

const DIARY = [
  { kind: 'start', prompt: 'Fix it', attached: `${FORK}\n\n${COMMENTS}`, added: COMMIT },
  { kind: 'agent-provider-session', agentProviderSessionId: 'a' },
  { kind: 'said', text: 'Done.' },
  { kind: 'start', prompt: 'And this.', attached: 'Your earlier conversation in this session is gone.', added: COMMIT },
  { kind: 'agent-provider-session', agentProviderSessionId: 'b' },
  { kind: 'steered', text: 'Ship it.', id: 'm1', added: PR },
  // One that never reached a conversation: no session line after it.
  { kind: 'start', prompt: 'Lost.', attached: 'Never read.' },
]

test("what a conversation was told is read off its messages in the record, the ones the session line after each names it; another conversation's are not its", () => {
  const b = Told.from(DIARY, 'b')
  assert.deepEqual(b.newParts(told(FORK, COMMENTS, 'Your earlier conversation in this session is gone.', 'Never read.')), told(FORK, COMMENTS, 'Never read.'), 'the first conversation was told those, not this one')
  assert.equal(b.newSentence(PR), undefined, 'the sentence it read last, mid-turn')
  assert.equal(b.newSentence(COMMIT), COMMIT, 'an earlier one goes again: it is no longer the one in force')

  const a = Told.from(DIARY, 'a')
  assert.deepEqual(a.newParts(told(FORK, COMMENTS)), [], 'each part is found in what went, word for word')
  assert.equal(a.newSentence(COMMIT), undefined)
  assert.equal(a.hasSentence(), true)

  const none = Told.from(DIARY, undefined)
  assert.deepEqual(none.newParts(told(FORK)), told(FORK), 'a record that names no conversation: a fresh one, told nothing')
  assert.equal(none.hasSentence(), false)
})

test('what goes is taken in as it goes, and a conversation that starts afresh forgets it all', () => {
  const going = new Told()
  going.heard({ type: 'start', prompt: 'Fix it', attached: FORK, added: COMMIT })
  going.heard({ type: 'text', text: FORK })
  assert.deepEqual(going.newParts(told(FORK)), [])
  going.heard({ type: 'steered', text: 'Ship it.', added: PR })
  assert.equal(going.newSentence(PR), undefined)
  going.forget()
  assert.deepEqual([going.newParts(told(FORK)), going.newSentence(PR)], [told(FORK), PR])
})
