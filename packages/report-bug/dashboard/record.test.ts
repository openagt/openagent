import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { FILE_MAX } from '../src/limits.js'
import { clock, record, RECORD_BITS, RECORD_MAX_S, recordType } from './record.js'
import { FakeRecorder, fakeStream } from './testing.js'

const Recorder = FakeRecorder as unknown as typeof MediaRecorder

beforeEach(() => {
  vi.useFakeTimers()
  FakeRecorder.supported = ['video/webm']
})
afterEach(() => vi.useRealTimers())

test('a length is said as a clock says it', () => {
  expect([0, 9, 42, 60, 118].map(clock)).toEqual(['0:00', '0:09', '0:42', '1:00', '1:58'])
})

test('a browser records MP4 (H.264) where it can, which plays everywhere, else WebM', () => {
  expect(recordType(type => type.startsWith('video/'))).toBe('video/mp4;codecs=avc1.42E01E')
  expect(recordType(type => type === 'video/mp4' || type.startsWith('video/webm'))).toBe('video/mp4')
  expect(recordType(type => type.startsWith('video/webm'))).toBe('video/webm;codecs=vp9')
  expect(recordType(() => false)).toBe('video/webm')
})

test('two minutes at the bit rate asked for fit what GitHub takes', () => {
  expect((RECORD_BITS / 8) * RECORD_MAX_S).toBeLessThan(FILE_MAX)
})

test('a recording runs at the bit rate that fits, a part each second, and says how long it has run', async () => {
  FakeRecorder.supported = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm']
  const stream = fakeStream()
  const ticks: number[] = []
  const recording = record(stream, seconds => ticks.push(seconds), Recorder)
  expect(FakeRecorder.last.options).toEqual({ mimeType: 'video/mp4;codecs=avc1.42E01E', videoBitsPerSecond: RECORD_BITS })
  expect([FakeRecorder.last.state, FakeRecorder.last.slice]).toEqual(['recording', 1000])
  FakeRecorder.last.give(1000)
  vi.advanceTimersByTime(3000)
  expect(ticks).toEqual([1, 2, 3])
  recording.stop()
  const { blob, seconds } = await recording.done
  // Its type alone: what the file is attached as.
  expect([blob.type, blob.size, seconds]).toEqual(['video/mp4', 1004, 3])
  expect(stream.track.stop).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(5000)
  expect(ticks).toEqual([1, 2, 3])
})

test('a recording stops by itself at its longest length', async () => {
  const recording = record(fakeStream(), () => {}, Recorder)
  vi.advanceTimersByTime((RECORD_MAX_S - 1) * 1000)
  expect(FakeRecorder.last.state).toBe('recording')
  vi.advanceTimersByTime(1000)
  expect(FakeRecorder.last.state).toBe('inactive')
  expect((await recording.done).seconds).toBe(RECORD_MAX_S)
})

test("a recording stops when the sharing is stopped from the browser's own bar", async () => {
  const stream = fakeStream()
  const recording = record(stream, () => {}, Recorder)
  vi.advanceTimersByTime(42_000)
  stream.track.dispatchEvent(new Event('ended'))
  const { blob, seconds } = await recording.done
  expect([blob.type, seconds]).toEqual(['video/webm', 42])
})

test('a recording stops before its file is larger than GitHub takes', async () => {
  const recording = record(fakeStream(), () => {}, Recorder)
  FakeRecorder.last.give(5 * 1024 * 1024)
  expect(FakeRecorder.last.state).toBe('recording')
  FakeRecorder.last.give(5 * 1024 * 1024 - 256 * 1024)
  expect(FakeRecorder.last.state).toBe('inactive')
  expect((await recording.done).blob.size).toBeLessThanOrEqual(FILE_MAX)
})

test('a browser that cannot record says so, and the sharing is stopped', async () => {
  const stream = fakeStream()
  const recording = record(stream, () => {}, Recorder)
  FakeRecorder.last.onerror?.()
  await expect(recording.done).rejects.toThrow('The browser could not record it.')
  expect(stream.track.stop).toHaveBeenCalled()
})
