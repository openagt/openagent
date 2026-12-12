import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { askText, replyText, rethinkText, sentAsk } from './ask.js'
import type { Design } from './design.js'
import type { Comment } from './thread.js'

const design: Design = { title: 'Pay (new)', status: 'open', made: '2026-12-10T00:00:00.000Z', boards: [{ file: 'a.html', title: 'A · Big button', x: 0, y: 0, w: 400, h: 300 }] }
const comment: Comment = { id: 'cabc12', kind: 'ask', board: 'a.html', at: [0, 0], marks: [], by: { name: 'Ana' }, made: '2026-12-12T10:00:00.000Z', text: 'Make it green\n> and keep the words', replies: [] }
const folder = '2026-12-10_pay'

test('what an ask, a reply and a call for a different try send the agent is read back: which design and comment, and the words alone', () => {
  assert.deepEqual(sentAsk(askText(design, folder, comment, '/data/designs/2026-12-10_pay/comments/cabc12.png')), { kind: 'ask', by: 'Ana', title: 'Pay (new)', folder, id: 'cabc12', words: 'Make it green\n> and keep the words' })
  assert.deepEqual(sentAsk(replyText(design, folder, comment, 'Greener', 'Sam')), { kind: 'reply', by: 'Sam', title: 'Pay (new)', folder, id: 'cabc12', words: 'Greener' })
  const again = rethinkText(design, folder, comment, { text: 'Make it green', by: 'Ana' }, 'It is green now', 'Sam', true, undefined)
  assert.deepEqual(sentAsk(again), { kind: 'rethink', by: 'Sam', title: 'Pay (new)', folder, id: 'cabc12', words: 'Make it green' })
  assert.match(again, /^Sam asked for another try at what Ana commented on the design/)
  assert.match(rethinkText(design, folder, comment, { text: 'x', by: 'Ana' }, undefined, 'Ana', false, undefined), /^Ana asked for another try at what they commented/)
  assert.doesNotMatch(rethinkText(design, folder, comment, { text: 'x', by: 'Ana' }, undefined, 'Ana', false, undefined), /taken out of the boards|Your last try/)
})

test('the boards changed by hand since the agent read them are named in each, before how to answer, and the message is read back the same', () => {
  const texts = [
    askText(design, folder, comment, undefined, ['a.html', 'b.html']),
    replyText(design, folder, comment, 'Greener', 'Sam', ['a.html', 'b.html']),
    rethinkText(design, folder, comment, { text: 'Make it green', by: 'Ana' }, 'It is green now', 'Sam', true, undefined, ['a.html', 'b.html']),
  ]
  for (const text of texts) {
    assert.match(text, /\nChanged since you wrote them, by hand or by an undo: a\.html, b\.html\. Get each as it is now before you change it \(`designs get 2026-12-10_pay`\), and keep what they changed\.\nChange the boards/)
    assert.equal(sentAsk(text)?.id, 'cabc12')
  }
  assert.match(askText(design, folder, comment, undefined, ['a.html']), /Changed since you wrote it, by hand or by an undo: a\.html\. Get it as it is now/)
  assert.doesNotMatch(askText(design, folder, comment, undefined), /by hand/)
})

test('each asks for the boards changed in place, a new board only for options or a new screen, words to pick from in words, and one short plain answer in the thread alone', () => {
  for (const text of [askText(design, folder, comment, undefined), replyText(design, folder, comment, 'Greener', 'Sam'), rethinkText(design, folder, comment, { text: 'x', by: 'Ana' }, 'y', 'Sam', true, undefined)]) {
    assert.match(text, /Change the boards it is about in place with `designs put` \(a new board only when they ask for options or a new screen\)/)
    assert.match(text, /A question, or words to pick from \(titles, names\), changes no board: answer it in words\./)
    assert.match(text, /answer in the comment's thread, in one or two plain lines, no markdown and no pixel sizes, and end your turn with no message of your own: `designs answer/)
  }
})

test('any other message is none of ours, whatever it quotes', () => {
  assert.equal(sentAsk('Make the cart page'), undefined)
  assert.equal(sentAsk('Ana commented on the design "Pay" (2026-12-10_pay):\n\n> x'), undefined, 'no comment named to answer')
  assert.equal(sentAsk('Ana commented on the design "Pay" (../secret):\n\n> x\n\ndesigns answer ../secret c1 < answer.md'), undefined)
  assert.equal(sentAsk(`Please read this:\n${askText(design, folder, comment, undefined)}`), undefined, 'only as the whole message')
})

test('an ask typed with nothing pointed at is about the whole design, and says on which board its pin and its picture are', () => {
  const text = askText(design, folder, { ...comment, whole: true }, undefined)
  assert.match(text, /\nAbout: the whole design, every board it means \(its pin stands on A · Big button, a\.html, where the picture is of\)\n/)
  assert.doesNotMatch(text, /\nBoard: |Element: /)
  assert.equal(sentAsk(text)?.id, 'cabc12')
  // One about a board says the board and the element, as before.
  assert.match(askText(design, folder, comment, undefined), /\nBoard: A · Big button \(a\.html\)\nElement: the whole board\n/)
})
