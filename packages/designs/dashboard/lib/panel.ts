// The panels the page opens over the canvas's top right, under the bar's buttons: the list of
// comments, and every ask so far. A comment opened from one keeps the panel open, its thread beside
// its pin, clear of the panel, where the canvas is wide enough for both.

/** What a panel takes of the canvas's width, at its right: its own 320, and the 8 beside it. */
export const PANEL_ROOM = 328

/** The narrowest canvas a panel and a thread stand side by side on: a thread's 320, its pin and the room around them, left of the panel. */
const SIDE_BY_SIDE = PANEL_ROOM + 392

/**
 * Whether a panel stays open beside a thread on a canvas this wide: on a narrower one (a session's
 * tab, a phone) it makes way for the thread. A page with no layout (a test's) has no width: taken as wide.
 */
export const staysBeside = (canvas: Pick<HTMLElement, 'clientWidth'> | null): boolean => !canvas || canvas.clientWidth === 0 || canvas.clientWidth >= SIDE_BY_SIDE
