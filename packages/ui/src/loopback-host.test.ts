import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { hostnameFromHostHeader, isOwnHost } from './loopback-host.js'

test("the dashboard's own names are localhost and its two addresses", () => {
  for (const host of ['localhost', '127.0.0.1', '::1', '[::1]']) assert.equal(isOwnHost(host), true, host)
})

test('no other address of this computer is: the one its VM is reached at only in the VM itself', () => {
  for (const host of ['127.0.0.2', '127.42.0.0', '127.255.255.255']) assert.equal(isOwnHost(host, false), false, host)
  assert.equal(isOwnHost('127.42.0.0', true), true)
  assert.equal(isOwnHost('127.42.0.1', true), false)
})

test('a name that merely starts with 127. is not its own — that is the rebound host', () => {
  // The DNS-rebinding case the guard exists for: `127.evil.com` resolves to 127.0.0.1. Bind-all
  // and routable addresses are not its own either.
  for (const host of ['127.evil.com', '127.0.0.1.evil.com', '0.0.0.0', '::', '10.0.0.5', '']) assert.equal(isOwnHost(host), false, host)
})

test('a Host header is read without its port, and an IPv6 literal keeps its brackets', () => {
  assert.equal(hostnameFromHostHeader('127.0.0.1:4200'), '127.0.0.1')
  assert.equal(hostnameFromHostHeader('localhost'), 'localhost')
  // Splitting on the first colon would mangle this into `[`.
  assert.equal(hostnameFromHostHeader('[::1]:4200'), '[::1]')
  assert.equal(hostnameFromHostHeader('[::1]'), '[::1]')
})
