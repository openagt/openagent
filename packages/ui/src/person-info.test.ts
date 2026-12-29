import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { PERSON } from '@openagt/local-data'
import { SETTINGS_FILE, settingsIn } from '@openagt/plugins'
import { memoryStore } from '@openagt/local-data/testing'
import { isPersonName, PERSON_INFO } from './person-info.js'

test("the person's name and picture: saved with the person, each part read strictly, and none set is the computer's", async () => {
  const store = memoryStore()
  const settings = settingsIn(store)
  assert.deepEqual(await settings.get(PERSON_INFO), {})
  await settings.set(PERSON_INFO, { name: 'Ada Lovelace', picture: 'https://avatars.example/ada.png', login: 'ada' })
  assert.deepEqual(await settings.get(PERSON_INFO), { name: 'Ada Lovelace', picture: 'https://avatars.example/ada.png', login: 'ada' })
  assert.match((await store.read(PERSON, SETTINGS_FILE)) ?? '', /"user-info\.person"/)

  // Only a picture on the web, and a name that is one line: what is not valid goes, the rest stays.
  const saved = (value: unknown) => store.save(PERSON, { [SETTINGS_FILE]: JSON.stringify({ 'user-info.person': value }) })
  await saved({ name: ' Ada ', picture: 'file:///etc/passwd' })
  assert.deepEqual(await settings.get(PERSON_INFO), { name: 'Ada' })
  await saved({ name: 'a\nb', picture: 'https://avatars.example/ada.png' })
  assert.deepEqual(await settings.get(PERSON_INFO), { picture: 'https://avatars.example/ada.png' })
  await saved('Ada')
  assert.deepEqual(await settings.get(PERSON_INFO), {})
  assert.equal(isPersonName('x'.repeat(61)), false)
})
