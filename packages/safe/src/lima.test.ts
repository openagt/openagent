import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { lima } from './lima.js'
import { vmPlaces } from './places.js'

test('Lima that took too long is said with how long OpenAgent waited', async () => {
  const places = vmPlaces({ XDG_CONFIG_HOME: mkdtempSync(join(tmpdir(), 'lima-')) })
  mkdirSync(join(places.lima, 'bin'), { recursive: true })
  writeFileSync(join(places.lima, 'bin', 'limactl'), '#!/bin/sh\nkill -TERM $$\n', { mode: 0o755 })
  await assert.rejects(lima(['list'], { places }), { message: 'OpenAgent stopped waiting after 1 minute' })
  await assert.rejects(lima(['create'], { places, timeoutMs: 60 * 60_000 }), { message: 'OpenAgent stopped waiting after 60 minutes' })
})
