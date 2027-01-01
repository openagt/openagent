import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

// Codex's request_user_input is under development (`features.default_mode_request_user_input`, off
// by default) and its messages are marked EXPERIMENTAL; request_user_input_async, which a model may be
// given beside it (codex-cli 0.177.4), is said as an agent message carrying its questions. The `codex`
// on this computer says what it speaks in a schema of its own (`codex app-server generate-json-schema`),
// so this checks that every field the driver reads and every request it sends is still there, and
// fails when an update takes one away. No model is asked. It runs the real `codex`, so only with
// `OPENAGENT_NETWORK_TESTS=1`, as every test of a real agent does, and where `codex` is installed.

/** What the real `codex` is started with: the test runner's stand-in hands it on. */
const REAL = { ...process.env, OPENAGENT_TEST_REAL_AGENT: '1' }
const wanted = process.env['OPENAGENT_NETWORK_TESTS'] === '1'
const installed = wanted && spawnSync('codex', ['--version'], { encoding: 'utf8', env: REAL }).status === 0
const skip = !wanted ? 'starts the real `codex`: OPENAGENT_NETWORK_TESTS=1' : installed ? false : 'no `codex` on PATH: the wire test of request_user_input did not run'

type Schema = { oneOf?: Schema[]; properties?: Record<string, Schema>; required?: string[]; enum?: string[]; $ref?: string; items?: Schema; type?: string | string[]; definitions?: Record<string, Schema> }

/** The definition of the params of the message `method` names in a ServerRequest, ClientRequest or ServerNotification schema. */
function paramsOf(file: Schema, method: string): Schema | undefined {
  const message = file.oneOf?.find(one => one.properties?.['method']?.enum?.includes(method))
  const ref = message?.properties?.['params']?.$ref?.replace('#/definitions/', '')
  return ref === undefined ? undefined : file.definitions?.[ref]
}

/** The definition a `$ref` names. */
const defined = (file: Schema, ref: string | undefined): Schema | undefined => (ref === undefined ? undefined : file.definitions?.[ref.replace('#/definitions/', '')])

test('the installed codex still asks request_user_input, still says request_user_input_async’s questions, and is still stopped, in the shape the driver reads', { skip }, () => {
  const features = execFileSync('codex', ['features', 'list'], { encoding: 'utf8', env: REAL })
  assert.match(features, /^default_mode_request_user_input\s/m, 'the feature that gives the agent its question tool')

  const dir = mkdtempSync(join(tmpdir(), 'codex-schema-'))
  try {
    execFileSync('codex', ['app-server', 'generate-json-schema', '--out', dir], { stdio: 'ignore', env: REAL })
    const read = (name: string): Schema => JSON.parse(readFileSync(join(dir, name), 'utf8')) as Schema
    const server = read('ServerRequest.json')
    const asked = paramsOf(server, 'item/tool/requestUserInput')
    assert.ok(asked, 'Codex asks with item/tool/requestUserInput')
    for (const key of ['threadId', 'turnId', 'questions']) assert.ok(asked.required?.includes(key), `its params carry ${key}`)
    const question = defined(server, asked.properties?.['questions']?.items?.$ref)
    for (const key of ['question', 'header']) assert.ok(question?.required?.includes(key), `a question has its ${key}`)
    for (const key of ['options', 'isSecret']) assert.ok(question?.properties?.[key], `a question may have ${key}`)
    const option = defined(server, question?.properties?.['options']?.items?.$ref)
    for (const key of ['label', 'description']) assert.ok(option?.required?.includes(key), `an option has its ${key}`)

    const notifications = read('ServerNotification.json')
    const item = defined(notifications, paramsOf(notifications, 'item/completed')?.properties?.['item']?.$ref)
    const message = item?.oneOf?.find(one => one.properties?.['type']?.enum?.includes('agentMessage'))
    const asyncQuestion = defined(notifications, message?.properties?.['questions']?.items?.$ref)
    assert.ok(asyncQuestion?.required?.includes('title'), 'an agent message carries the questions of request_user_input_async, each with its title')
    assert.equal(asyncQuestion?.properties?.['options']?.items?.type, 'string', 'its options are labels alone')

    const interrupt = paramsOf(read('ClientRequest.json'), 'turn/interrupt')
    assert.deepEqual(interrupt?.required, ['threadId', 'turnId'], 'a turn is stopped by its conversation and its id')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
