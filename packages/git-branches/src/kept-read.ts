/** A read kept under the stamp of what it is read from: when it was read, and the read again behind it. */
export interface Kept<T> {
  at: number
  stamp: string
  value: Promise<T>
  again?: Promise<unknown>
}

/**
 * `read`'s answer, read again only once what it is read from changed (`stamp`). Once `freshMs` old
 * with nothing changed, for what no stamp sees, it is answered as it was and read again behind the
 * answer, which the next ask gets: no caller waits on that read, made with `readBehind` when it is
 * given. A read that failed is not kept.
 */
export function keptRead<T>(reads: Map<string, Kept<T>>, key: string, stamp: string, freshMs: number, read: () => Promise<T>, readBehind: () => Promise<T> = read): Promise<T> {
  const known = reads.get(key)
  if (known?.stamp === stamp) {
    if (Date.now() - known.at >= freshMs && !known.again) {
      const again = readBehind()
      known.again = again
      again.then(
        () => {
          if (reads.get(key) === known) reads.set(key, { at: Date.now(), stamp, value: again })
        },
        () => {
          if (reads.get(key) === known) delete known.again
        },
      )
    }
    return known.value
  }
  const value = read()
  const entry: Kept<T> = { at: Date.now(), stamp, value }
  reads.set(key, entry)
  value.catch(() => {
    if (reads.get(key) === entry) reads.delete(key)
  })
  return value
}
