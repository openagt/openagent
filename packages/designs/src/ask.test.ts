import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { answeredIn, askText, replyText, rethinkText, sentAsk } from './ask.js'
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
  assert.doesNotMatch(rethinkText(design, folder, comment, { text: 'x', by: 'Ana' }, undefined, 'Ana', false, undefined), /removed from the boards|Your last try/)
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
    assert.match(text, /answer in the comment's thread, in one or two plain lines, no markdown and no pixel sizes: `designs answer 2026-12-10_pay cabc12 < answer\.md` \(`designs comments 2026-12-10_pay` shows the whole thread\)\./)
    // Its last words: nothing is written after the answer, which the chat would say a second time.
    assert.ok(text.endsWith('That answer is your whole reply: end your turn right after it, writing nothing more (no summary, no "I answered your comment").'))
  }
})

test('a comment was answered in its thread by a command line that ran `designs answer` on it, wherever in the line and however it is fed its words; not by one that failed, nor one on another comment', () => {
  const sent = sentAsk(askText(design, folder, comment, undefined))!
  // As an agent ran it: its words piped in, between a `cd` and its clean-up.
  const piped = `cd /home/openagent/projects/shop/.branches/agent-pay && printf '%s\n' 'The button is green now, its words as they were.' | designs answer 2026-12-10_pay cabc12 | jq -c .ok && rm -rf $TMPDIR/pay && branches status | jq -c '{clean}'`
  assert.equal(answeredIn([{ command: 'designs get 2026-12-10_pay' }, { command: piped }], sent.folder, sent.id), true)
  assert.equal(answeredIn([{ command: 'designs answer 2026-12-10_pay cabc12 < answer.md' }], sent.folder, sent.id), true)
  assert.equal(answeredIn([{ command: piped, failed: true }], sent.folder, sent.id), false)
  assert.equal(answeredIn([{ command: 'designs answer 2026-12-10_pay cabc123 < answer.md' }, { command: 'designs comments 2026-12-10_pay' }], sent.folder, sent.id), false)
  // The line as a row of the chat shows it, cut before the words that answer, says nothing: the chat judges by the line whole.
  assert.equal(answeredIn([{ command: `${piped.slice(0, 80)}…` }], sent.folder, sent.id), false)
})

test('any other message is none of ours, whatever it quotes', () => {
  assert.equal(sentAsk('Make the cart page'), undefined)
  assert.equal(sentAsk('Ana commented on the design "Pay" (2026-12-10_pay):\n\n> x'), undefined, 'no comment named to answer')
  assert.equal(sentAsk('Ana commented on the design "Pay" (../secret):\n\n> x\n\ndesigns answer ../secret c1 < answer.md'), undefined)
  assert.equal(sentAsk(`Please read this:\n${askText(design, folder, comment, undefined)}`), undefined, 'only as the whole message')
})

test('an ask typed with nothing pointed at is about the whole design, and says which board its picture is of', () => {
  const text = askText(design, folder, { ...comment, whole: true }, undefined)
  assert.match(text, /\nAbout: the whole design, every board it means \(the picture is of A · Big button, a\.html\)\n/)
  assert.doesNotMatch(text, /\nBoard: |Element: /)
  assert.equal(sentAsk(text)?.id, 'cabc12')
  // One about a board says the board and the element, as before.
  assert.match(askText(design, folder, comment, undefined), /\nBoard: A · Big button \(a\.html\)\nElement: the whole board\n/)
})

test('in a design of several pages, each says the page its board is on, which the person has open; a design of one page says none', () => {
  const paged: Design = { ...design, pages: [{ id: 'home', title: 'Home' }, { id: 'flow', title: 'Checkout flow' }], boards: [{ ...design.boards[0]!, on: 'flow' }] }
  assert.match(askText(paged, folder, comment, undefined), /\nPage: Checkout flow \(flow\)\nBoard: A · Big button \(a\.html\)\n/)
  assert.match(replyText(paged, folder, comment, 'Greener', 'Sam'), /\nPage: Checkout flow \(flow\)\n/)
  assert.match(askText(paged, folder, { ...comment, whole: true }, undefined), /\nAbout: the whole design, .*\nPage: Checkout flow \(flow\)\n/)
  assert.equal(sentAsk(askText(paged, folder, comment, undefined))?.id, 'cabc12')
  assert.doesNotMatch(askText(design, folder, comment, undefined), /Page: /)
  assert.doesNotMatch(askText({ ...paged, pages: [paged.pages![1]!] }, folder, comment, undefined), /Page: /)
})
