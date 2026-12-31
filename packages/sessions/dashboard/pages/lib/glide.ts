/**
 * How the chat goes to a place the person asked for: gliding there, or at once for one whose system asks for less
 * motion. A browser leaves that to the page: it glides through any scroll the page asks to be `smooth`.
 */
export function glide(): 'smooth' | 'auto' {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
}
