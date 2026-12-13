// The sizes of the first board a person chooses for a design they start (`blank.ts`), as claude.ai's
// canvas offers them. Nothing here touches a disk, so the dashboard imports it as it is.

/** The first boards a person chooses between, by the word that names each: its title and its size. */
export const FIRST_BOARDS = {
  desktop: { title: 'Desktop', w: 1280, h: 800 },
  phone: { title: 'Phone', w: 390, h: 844 },
  square: { title: 'Square', w: 1080, h: 1080 },
  letter: { title: 'Letter', w: 816, h: 1056 },
} as const

export type FirstBoard = keyof typeof FIRST_BOARDS

export const isFirstBoard = (value: unknown): value is FirstBoard => typeof value === 'string' && Object.hasOwn(FIRST_BOARDS, value)
