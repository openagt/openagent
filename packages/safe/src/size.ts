// How large the VM is: half of the computer by default, and as the person picks it. Plain words
// and numbers, which Settings › Safe reads too; what the computer has is `room.ts`'s.

/** The VM's size. */
export interface VmSize {
  cpus: number
  /** In GiB, as every size here: what people call GB of memory. */
  memory: number
  /** The most its disk grows to: it takes what it holds, no more. */
  disk: number
}

/** What the computer has. */
export interface Room {
  cpus: number
  memory: number
  /** What is free on the disk the VM is kept on. */
  freeDisk: number
}

/** The most a VM's disk is proposed, however much is free. */
const DISK_MOST = 100
/** The least disk a VM can be made with: its Linux and OpenAgent take 3. */
export const DISK_LEAST = 5
/** Below these a VM works, and gets slow or full soon. */
const ADVISED = { memory: 4, freeDisk: 10 }

/** The size proposed: half the processors and the memory, and the free disk up to 100 GB. */
export function proposedSize(room: Room): VmSize {
  return {
    cpus: Math.max(1, Math.floor(room.cpus / 2)),
    memory: Math.max(1, Math.floor(room.memory / 2)),
    disk: Math.min(DISK_MOST, Math.max(DISK_LEAST, room.freeDisk)),
  }
}

/** What is recommended where the VM would have less: it is said, and keeps nobody from making one. */
export function sizeAdvice(size: VmSize, room: Room): string | undefined {
  if (size.memory >= ADVISED.memory && size.disk >= ADVISED.freeDisk && room.freeDisk >= ADVISED.freeDisk) return undefined
  return `We recommend at least ${ADVISED.memory} GB of memory and ${ADVISED.freeDisk} GB of free disk.`
}

/** Why a VM cannot have `size` on a computer with `room`, in words; `had` is the size it has, whose disk does not shrink. */
export function wrongSize(size: VmSize, room: Room, had?: VmSize): string | undefined {
  const whole = (value: number) => Number.isInteger(value) && value > 0
  if (!whole(size.cpus) || !whole(size.memory) || !whole(size.disk)) return 'CPUs, memory and disk must be whole numbers above 0.'
  if (size.cpus > room.cpus) return `This computer has only ${room.cpus} CPU${room.cpus === 1 ? '' : 's'}.`
  if (size.memory > room.memory) return `This computer has only ${room.memory} GB of memory.`
  if (had && size.disk < had.disk) return `The VM's disk can only grow: it has ${had.disk} GB.`
  if (size.disk < DISK_LEAST) return `The VM needs at least ${DISK_LEAST} GB of disk.`
  return undefined
}
