// A workaround for a browser's page translation (Chrome's, Edge's): it puts each text of the page in a
// `<font>` of its own, behind React's back. React then removes a text that is no longer where it put
// it, or adds something before one, the browser throws NotFoundError, and the whole dashboard is gone
// for its error page (facebook/react#11538). An agent at work changes the page every second, so a
// translated dashboard did not last. As T3 Code works around it.

/**
 * Let React change a page a browser translated: a node already taken out is left out, and one whose
 * neighbour was taken out goes last. For as long as the page lives; returns the undo, for the tests.
 */
export function workAroundPageTranslation(): () => void {
  const { removeChild, insertBefore } = Node.prototype
  Node.prototype.removeChild = function <T extends Node>(this: Node, child: T): T {
    return child.parentNode === this ? (removeChild.call(this, child) as T) : child
  }
  Node.prototype.insertBefore = function <T extends Node>(this: Node, node: T, before: Node | null): T {
    return insertBefore.call(this, node, before?.parentNode === this ? before : null) as T
  }
  return () => Object.assign(Node.prototype, { removeChild, insertBefore })
}
