import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { byOf, byWords, personOf, sameBy } from './by.js'

test('who did something is read from a log line as far as it names someone, a picture only at an https address', () => {
  assert.deepEqual(byOf({ login: 'brillout', name: 'Rom', avatar: 'https://avatars.example.com/rom', extra: 1 }), { login: 'brillout', name: 'Rom', avatar: 'https://avatars.example.com/rom' })
  assert.deepEqual(byOf({ login: 'brillout', avatar: 'javascript:alert(1)' }), { login: 'brillout' })
  assert.equal(byOf({ login: 'not a login' }), undefined)
  assert.equal(byOf('brillout'), undefined)
  assert.deepEqual(byOf({ openagent: 'update' }), { openagent: 'update' })
  assert.deepEqual(byOf({ openagent: 'scheduler', row: 'reply', for: 'brillout' }), { openagent: 'scheduler', row: 'reply', for: 'brillout' })
  assert.deepEqual(byOf({ openagent: 'scheduler', for: 'two words' }), { openagent: 'scheduler' })
  assert.equal(byOf({ openagent: 'someone' }), undefined)
})

test('a person is the same by their username, as GitHub says, whatever its case; OpenAgent is never a person', () => {
  assert.ok(sameBy({ login: 'Brillout' }, { login: 'brillout', name: 'Rom' }))
  assert.ok(!sameBy({ login: 'brillout' }, { login: 'suleimansh' }))
  assert.ok(!sameBy({ openagent: 'update' }, { login: 'brillout' }))
  assert.deepEqual(personOf({ login: 'brillout', name: 'Rom', id: 1, owner: false, teamOwner: 'suleimansh' }), { login: 'brillout', name: 'Rom' })
})

test('the agent is told who by their name and username, and what OpenAgent did by why', () => {
  assert.equal(byWords({ login: 'brillout', name: 'Rom' }), 'Rom (@brillout)')
  assert.equal(byWords({ login: 'brillout' }), '@brillout')
  assert.equal(byWords({ openagent: 'scheduler', row: 'reply', for: 'brillout' }), "OpenAgent's scheduler (its row reply), for @brillout's comment")
})
