import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mayTrain } from './free-models.js'
import { namingModel } from './naming-model.js'

// Which model names a session, and which free ones may learn from what is sent to them.

const MODELS = [
  'anthropic/claude-haiku-4-5-20251001', 'anthropic/claude-haiku-5-5', 'anthropic/claude-opus-5-5',
  'openai/gpt-5.6-luna', 'openai/gpt-6-luna', 'openai/gpt-6.3-astra',
  'google/gemini-3-flash', 'google/gemini-3-flash-lite', 'google/gemini-3-flash-lite-image', 'google/gemini-3-pro',
  'opencode/big-pickle', 'opencode/claude-opus-5-5', 'opencode/deepseek-v4.1-flash-free', 'opencode/gpt-6-luna', 'opencode/kimi-k3',
  'openrouter/anthropic/claude-haiku-5.5', 'openrouter/anthropic/claude-opus-5.5', 'openrouter/google/gemini-3-flash',
  'amazon-bedrock/us.anthropic.claude-haiku-5-5-v1:0', 'amazon-bedrock/us.meta.llama-5-mini', 'amazon-bedrock/anthropic.claude-opus-5-5-v1:0',
]

test("a session is named on the newest small model of its own model's provider and maker", () => {
  const names = (model: string) => namingModel(model, MODELS)
  assert.equal(names('anthropic/claude-opus-5-5'), 'anthropic/claude-haiku-5-5')
  assert.equal(names('openai/gpt-6.3-astra'), 'openai/gpt-6-luna')
  assert.equal(names('google/gemini-3-pro'), 'google/gemini-3-flash-lite')
  assert.equal(names('openrouter/anthropic/claude-opus-5.5'), 'openrouter/anthropic/claude-haiku-5.5')
  assert.equal(names('amazon-bedrock/anthropic.claude-opus-5-5-v1:0'), 'amazon-bedrock/us.anthropic.claude-haiku-5-5-v1:0')
})

test('never on one of another maker, though the provider has it: the session is then not named', () => {
  assert.equal(namingModel('opencode/claude-opus-5-5', MODELS), undefined)
  assert.equal(namingModel('opencode/kimi-k3', MODELS), undefined)
})

test('a free model names its own sessions', () => {
  for (const free of ['opencode/big-pickle', 'opencode/deepseek-v4.1-flash-free', 'openrouter/meta/llama-5:free']) assert.equal(namingModel(free, MODELS), free)
})

test("a free model of OpenCode's may learn from what is sent to it, but for those its docs say do not", () => {
  for (const id of ['opencode/big-pickle', 'opencode/mimo-v2.6-flash-free', 'opencode/one-that-came-out-since-free']) assert.equal(mayTrain(id), true, id)
  for (const id of ['opencode/deepseek-v4.1-flash-free', 'opencode/hy4-flash-free', 'opencode/muse-ember-1.1-free', 'opencode/claude-opus-5-5', 'openai/gpt-6-luna']) assert.equal(mayTrain(id), false, id)
})
