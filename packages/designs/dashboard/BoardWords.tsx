import { piecesOf, useBoardLinks } from './lib/boardlinks.js'

/** An answer's words, each board they name a link that goes to it on the canvas; plain words where nothing gives a way to the boards. */
export function BoardWords({ text }: { text: string }) {
  const links = useBoardLinks()
  if (!links) return <>{text}</>
  return piecesOf(text, links.boards).map((piece, at) =>
    'board' in piece ? (
      <button
        key={at}
        type="button"
        data-board-link={piece.board}
        onClick={event => {
          event.stopPropagation()
          links.go(piece.board)
        }}
        className="focus-ring rounded-sm font-medium underline decoration-current/40 underline-offset-2 hover:decoration-current"
      >
        {piece.words}
      </button>
    ) : (
      <span key={at}>{piece.words}</span>
    ),
  )
}
