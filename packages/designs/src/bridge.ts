// What Designs puts in every board before the agent's page: a small script that speaks with the
// canvas by postMessage, since a board runs as a page of no origin and the canvas reaches nothing
// in it. It tells the canvas the board's state (`a-240-dark`, which the board says with
// `designs.setState`, or a `{ designs: 'state', state }` message of its own), its size and how far
// it is scrolled; it answers which element stands at a point, for a person picking one; it starts
// the board in the state the canvas gives it (`designs.state`), so a link opens the same view; and
// it draws each screen the page marks `data-screen="390x844"` at that size, scaled down to fit
// its place, a click showing it at full size. Nothing of the dashboard is in reach of it.

/** What a board says to the canvas. */
export type BoardSays =
  | { designs: 'state'; state: string }
  | { designs: 'size'; w: number; h: number }
  | { designs: 'scroll'; x: number; y: number }
  | { designs: 'at'; ask: number; element: PickedElement | null }

/** What the canvas asks a board. */
export type CanvasAsks = { designs: 'at'; ask: number; x: number; y: number } | { designs: 'scroll-by'; dx: number; dy: number }

/** An element a person picked in a board: what it is in words, a selector the agent finds it by, and where it is on the board's page. */
export interface PickedElement {
  /** `button · Pay $130.00` */
  label: string
  /** `main > div.side > div.card > span.btn` */
  selector: string
  rect: { x: number; y: number; w: number; h: number }
}

/** The longest a board's state is: a few words of its own picks, not a document. */
export const MAX_STATE = 120

/** What a board said to the canvas, checked: a frame's message is anyone's. */
export function boardSays(data: unknown): BoardSays | undefined {
  if (typeof data !== 'object' || data === null) return undefined
  const said = data as Record<string, unknown>
  const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
  if (said['designs'] === 'state' && typeof said['state'] === 'string') return { designs: 'state', state: said['state'].slice(0, MAX_STATE) }
  if (said['designs'] === 'size' && finite(said['w']) && finite(said['h'])) return { designs: 'size', w: said['w'], h: said['h'] }
  if (said['designs'] === 'scroll' && finite(said['x']) && finite(said['y'])) return { designs: 'scroll', x: said['x'], y: said['y'] }
  if (said['designs'] === 'at' && finite(said['ask'])) return { designs: 'at', ask: said['ask'], element: pickedElement(said['element']) }
  return undefined
}

/** An element a page sent, checked; null for anything else. */
export function pickedElement(value: unknown): PickedElement | null {
  if (typeof value !== 'object' || value === null) return null
  const raw = value as Record<string, unknown>
  const rect = raw['rect'] as Record<string, unknown> | undefined
  const n = (key: string) => (rect && typeof rect[key] === 'number' && Number.isFinite(rect[key]) ? (rect[key] as number) : 0)
  if (typeof raw['label'] !== 'string' || typeof raw['selector'] !== 'string') return null
  return { label: raw['label'].slice(0, 120), selector: raw['selector'].slice(0, 400), rect: { x: n('x'), y: n('y'), w: n('w'), h: n('h') } }
}

/** The script, for a board that starts in `state`. Plain old JavaScript: it runs in whatever page the agent wrote. */
export function bridgeScript(state: string | undefined): string {
  return `<script data-designs-bridge>(function () {
  var to = window.parent;
  var say = function (message) { try { to.postMessage(message, '*'); } catch (e) {} };
  window.designs = {
    state: ${JSON.stringify(state ?? null).replace(/</g, '\\u003c')},
    setState: function (state) { window.designs.state = String(state); say({ designs: 'state', state: String(state) }); }
  };
  var text = function (el) { return (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim(); };
  var step = function (el) {
    var name = el.tagName.toLowerCase();
    if (el.id) return name + '#' + el.id;
    var cls = (el.getAttribute('class') || '').trim().split(/\\s+/).filter(Boolean).slice(0, 2);
    var part = name + (cls.length ? '.' + cls.join('.') : '');
    var parent = el.parentElement;
    if (parent) {
      var same = Array.prototype.filter.call(parent.children, function (c) { return c.tagName === el.tagName; });
      if (same.length > 1) part += ':nth-of-type(' + (same.indexOf(el) + 1) + ')';
    }
    return part;
  };
  var selector = function (el) {
    var parts = [];
    for (var at = el; at && at.nodeType === 1 && at !== document.body && at !== document.documentElement; at = at.parentElement) {
      parts.unshift(step(at));
      if (at.id) break;
    }
    return parts.join(' > ') || 'body';
  };
  var describe = function (el) {
    var words = text(el);
    var r = el.getBoundingClientRect();
    return {
      label: el.tagName.toLowerCase() + (words ? ' · ' + (words.length > 40 ? words.slice(0, 39) + '…' : words) : ''),
      selector: selector(el),
      rect: { x: r.left + window.scrollX, y: r.top + window.scrollY, w: r.width, h: r.height }
    };
  };
  window.addEventListener('message', function (event) {
    if (event.source !== to) return;
    var asked = event.data || {};
    if (asked.designs === 'at') {
      var el = document.elementFromPoint(asked.x, asked.y);
      var screen = el && el.closest && el.closest('[data-designs-screen]');
      if (screen) el = screen.firstElementChild || el;
      say({ designs: 'at', ask: asked.ask, element: el && el !== document.documentElement ? describe(el) : null });
    } else if (asked.designs === 'scroll-by') window.scrollBy(asked.dx, asked.dy);
  });
  var size = function () {
    var root = document.documentElement;
    say({ designs: 'size', w: root.scrollWidth, h: Math.max(root.scrollHeight, document.body ? document.body.scrollHeight : 0) });
  };
  window.addEventListener('scroll', function () { say({ designs: 'scroll', x: window.scrollX, y: window.scrollY }); }, { passive: true });
  window.addEventListener('resize', function () { fit(); size(); });
  // The screens a page draws at a phone's size, or any other: kept at it, scaled down to fit.
  var screens = [];
  var fit = function () {
    screens.forEach(function (s) {
      var room = s.box.parentElement ? s.box.parentElement.clientWidth : s.w;
      var scale = Math.min(1, room / s.w);
      s.box.style.width = s.w * scale + 'px';
      s.box.style.height = s.h * scale + 'px';
      s.el.style.transform = 'scale(' + scale + ')';
    });
  };
  var full = function (s) {
    var back = document.createElement('div');
    back.setAttribute('data-designs-full', '');
    back.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.55);overflow:auto;display:flex;justify-content:center;align-items:flex-start;padding:24px;cursor:zoom-out';
    var copy = s.el.cloneNode(true);
    copy.style.transform = 'none';
    copy.style.position = 'static';
    copy.style.flex = 'none';
    copy.style.boxShadow = '0 12px 40px rgba(0,0,0,.35)';
    back.appendChild(copy);
    var close = function () { back.remove(); document.removeEventListener('keydown', onKey); };
    var onKey = function (event) { if (event.key === 'Escape') close(); };
    back.addEventListener('click', function (event) { if (event.target === back) close(); });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(back);
  };
  var start = function () {
    Array.prototype.forEach.call(document.querySelectorAll('[data-screen]'), function (el) {
      var m = /^(\\d+)\\s*[x×]\\s*(\\d+)$/.exec(el.getAttribute('data-screen') || '');
      if (!m || el.closest('[data-designs-screen]')) return;
      var s = { el: el, w: +m[1], h: +m[2], box: document.createElement('div') };
      s.box.setAttribute('data-designs-screen', '');
      s.box.style.cssText = 'position:relative;overflow:hidden;cursor:zoom-in;flex:none;max-width:100%';
      el.parentNode.insertBefore(s.box, el);
      s.box.appendChild(el);
      el.style.width = s.w + 'px';
      el.style.height = s.h + 'px';
      el.style.transformOrigin = '0 0';
      el.style.position = 'absolute';
      el.style.left = '0';
      el.style.top = '0';
      s.box.addEventListener('click', function () { full(s); });
      screens.push(s);
    });
    fit();
    size();
    if (window.ResizeObserver) new ResizeObserver(function () { fit(); size(); }).observe(document.body);
    if (window.designs.state !== null) say({ designs: 'state', state: String(window.designs.state) });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();</script>`
}

/**
 * A board's page with the bridge in it, first thing in its head, so the page's own scripts find
 * `designs.state` set: after its doctype, which must stay first, or the page is drawn in quirks mode.
 */
export function withBridge(html: string, state: string | undefined, extra = ''): string {
  const script = bridgeScript(state) + extra
  const head = /<head(\s[^>]*)?>/i.exec(html)
  if (head) return html.slice(0, head.index + head[0].length) + script + html.slice(head.index + head[0].length)
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)
  if (doctype) return html.slice(0, doctype[0].length) + script + html.slice(doctype[0].length)
  return script + html
}
