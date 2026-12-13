// How big a board's small picture is drawn, for a design's card (`thumbs.ts`): the card asks for it
// at the size it shows the board, in screen pixels, in a few steps, so a board shown at about the
// same size on two cards, or on two screens, is one picture. Nothing here touches a disk, so the
// dashboard imports it as it is.

/** The longest sides a board's small picture is drawn at, in pixels, each twice the one before: the last, the most a card asks for. */
export const THUMB_SIDES = [40, 80, 160, 320, 640] as const

/** The step a picture shown `pixels` long, on its longest side, in screen pixels, is drawn at: the smallest that is as long, else the longest there is. */
export function thumbSide(pixels: number): number {
  return THUMB_SIDES.find(side => side >= pixels) ?? THUMB_SIDES[THUMB_SIDES.length - 1]!
}
