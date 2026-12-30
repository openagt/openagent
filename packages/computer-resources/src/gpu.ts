import { execFile } from 'node:child_process'

/** This computer's NVIDIA GPUs together, now. */
export interface Gpu {
  /** The share of their time they worked, on average: 0 to 1. */
  busy: number
  /** Their memory, in bytes. */
  used: number
  total: number
}

const MIB = 1024 ** 2
const QUERY = ['--query-gpu=utilization.gpu,memory.used,memory.total', '--format=csv,noheader,nounits']

/** What `nvidia-smi` prints for {@link QUERY}, a line per GPU: `34, 2048, 12288`. A GPU that does not say how busy it is counts as not busy. */
export function gpuIn(printed: string): Gpu | undefined {
  const gpus = printed.trim().split('\n').map(line => line.split(',').map(Number)).filter(([, used, total]) => Number.isFinite(used) && Number.isFinite(total))
  if (gpus.length === 0) return undefined
  const sum = (at: number): number => gpus.reduce((all, gpu) => all + (gpu[at] || 0), 0)
  return { busy: sum(0) / gpus.length / 100, used: sum(1) * MIB, total: sum(2) * MIB }
}

const nvidiaSmi = (): Promise<string> => new Promise((resolve, reject) => execFile('nvidia-smi', QUERY, { timeout: 5_000 }, (err, stdout) => (err ? reject(err) : resolve(stdout))))

/** How long an answer stands: several pages ask together. */
const KEPT_MS = 4_000

/** Asks for the GPUs, each time they are wanted; a computer with no `nvidia-smi` is asked once. */
export function gpuReader(print: () => Promise<string> = nvidiaSmi, now: () => number = Date.now): () => Promise<Gpu | undefined> {
  let last: { at: number; gpu: Promise<Gpu | undefined> } | undefined
  let none = false
  return async () => {
    if (none) return undefined
    if (last === undefined || now() - last.at > KEPT_MS) {
      last = {
        at: now(),
        gpu: print().then(gpuIn, (err: NodeJS.ErrnoException) => {
          none = err.code === 'ENOENT'
          return undefined
        }),
      }
    }
    return last.gpu
  }
}
