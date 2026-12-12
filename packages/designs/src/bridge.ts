// What Designs puts in every board before the agent's page: a small script that speaks with the
// canvas by postMessage, since a board runs as a page of no origin and the canvas reaches nothing
// in it. It tells the canvas the board's state (`a-240-dark`, which the board says with
// `designs.setState`, or a `{ designs: 'state', state }` message of its own), its size and how far
// it is scrolled; it answers which element stands at a point, for a person picking one; it starts
// the board in the state the canvas gives it (`designs.state`), so a link opens the same view; and
// it draws each screen the page marks `data-screen="390x844"` at that size, scaled down to fit
// its place, a click showing it at full size. Nothing of the dashboard is in reach of it.
//
// For editing a board by hand, it picks as claude.ai's canvas does: a click picks the innermost
// thing under the pointer, and a double click on words lets them be typed over, in place, at once.
// It sets an element's own CSS, and
// moves it among its siblings. It names an element by its path (which child it is, from the body
// down, as the board's file has them), and says its tag and words, so the server finds the same
// element in the file (`hand.ts`).

/** What a board says to the canvas. */
export type BoardSays =
  | { designs: 'state'; state: string }
  | { designs: 'size'; w: number; h: number }
  | { designs: 'scroll'; x: number; y: number }
  | { designs: 'at'; ask: number; element: PickedElement | null; hand?: Hand; edit?: true }
  | { designs: 'place'; ask: number; to: number; line: Rect | null }
  | { designs: 'words'; path: number[]; text?: string }

/** What the canvas asks a board. */
export type CanvasAsks =
  /** The innermost element at a point; `edit`, a double click: its words, if it holds words alone, are to be typed over. */
  | { designs: 'at'; ask: number; x: number; y: number; edit?: true }
  /** The element at a path, as it is now. */
  | { designs: 'element'; ask: number; path: number[] }
  /** Let the words of the element at a path be typed over; the board says `words` once the person is done. */
  | { designs: 'words'; path: number[] }
  /** Set the own CSS of the element at a path; answered as `at`. */
  | { designs: 'style'; ask: number; path: number[]; css: string }
  /** Set the address of the link at a path; answered as `at`. */
  | { designs: 'link'; ask: number; path: number[]; href: string }
  /** Where the element at a path would go among its siblings, dropped at a point; answered as `place`. */
  | { designs: 'place'; ask: number; path: number[]; x: number; y: number }
  /** Move the element at a path to a place among its siblings; answered as `at`. */
  | { designs: 'move'; ask: number; path: number[]; to: number }
  | { designs: 'scroll-by'; dx: number; dy: number }

/** A box on a board's page, in its pixels. */
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** What editing an element by hand needs of it: where it is in the board's file, and how it looks now. */
export interface Hand {
  /** Which child it is of its parent, and so on from the body. */
  path: number[]
  tag: string
  /** It holds words alone: they can be typed over. */
  words: boolean
  /** The start of its words, spaces as one: what the server tells it by. */
  said: string
  /** Its own CSS: its `style`, as written. */
  css: string
  /** How it is drawn now, by CSS property: its colour, its size of type, its padding. */
  looks: Record<string, string>
  /** What it is, and what holds it, in a word or two each, as a design tool's layers name them: the outermost first, the element itself last, one for each step of its path. */
  layers: string[]
  /** A link's address. */
  href?: string
}

/** The CSS properties the Properties panel shows of an element. */
export const LOOKS = [
  'color',
  'background-color',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'text-decoration-line',
  'line-height',
  'letter-spacing',
  'text-align',
  'width',
  'height',
  'padding',
  'margin',
  'border-radius',
  'border-top-style',
  'border-top-width',
  'border-top-color',
  'opacity',
] as const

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
  if (said['designs'] === 'at' && finite(said['ask'])) {
    const hand = handOf(said['hand'])
    return { designs: 'at', ask: said['ask'], element: pickedElement(said['element']), ...(hand ? { hand } : {}), ...(said['edit'] === true ? { edit: true as const } : {}) }
  }
  if (said['designs'] === 'place' && finite(said['ask']) && finite(said['to'])) return { designs: 'place', ask: said['ask'], to: Math.max(0, Math.round(said['to'])), line: rectOf(said['line']) }
  const path = pathOf(said['path'])
  if (said['designs'] === 'words' && path) return { designs: 'words', path, ...(typeof said['text'] === 'string' ? { text: said['text'].slice(0, MAX_WORDS) } : {}) }
  return undefined
}

/** The longest words one element is given by hand. */
const MAX_WORDS = 20_000

const pathOf = (value: unknown): number[] | undefined => (Array.isArray(value) && value.length > 0 && value.length <= 200 && value.every(n => typeof n === 'number' && Number.isInteger(n) && n >= 0) ? (value as number[]) : undefined)

function rectOf(value: unknown): Rect | null {
  if (typeof value !== 'object' || value === null) return null
  const raw = value as Record<string, unknown>
  const n = (key: string) => (typeof raw[key] === 'number' && Number.isFinite(raw[key]) ? (raw[key] as number) : undefined)
  const [x, y, w, h] = [n('x'), n('y'), n('w'), n('h')]
  return x === undefined || y === undefined || w === undefined || h === undefined ? null : { x, y, w, h }
}

/** What a page said of an element for editing it, checked; none for anything else. */
export function handOf(value: unknown): Hand | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const raw = value as Record<string, unknown>
  const path = pathOf(raw['path'])
  if (!path || typeof raw['tag'] !== 'string' || !/^[a-z][a-z0-9-]*$/.test(raw['tag']) || typeof raw['said'] !== 'string' || typeof raw['css'] !== 'string') return undefined
  const given = typeof raw['looks'] === 'object' && raw['looks'] !== null ? (raw['looks'] as Record<string, unknown>) : {}
  const looks: Record<string, string> = {}
  for (const name of LOOKS) if (typeof given[name] === 'string') looks[name] = (given[name] as string).slice(0, 200)
  const layers = Array.isArray(raw['layers']) && raw['layers'].length === path.length && raw['layers'].every(each => typeof each === 'string') ? (raw['layers'] as string[]).map(each => each.slice(0, 80)) : path.map(() => '')
  const href = typeof raw['href'] === 'string' ? { href: raw['href'].slice(0, 2_000) } : {}
  return { path, tag: raw['tag'], words: raw['words'] === true, said: raw['said'].slice(0, 400), css: raw['css'].slice(0, MAX_WORDS), looks, layers, ...href }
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
  // Editing by hand. An element's parent and children as the board's file has them: a screen's box
  // is the bridge's, and stands for the screen in it; what the bridge added is no child.
  var up = function (el) { var p = el.parentElement; return p && p.hasAttribute('data-designs-screen') ? p.parentElement : p; };
  var kids = function (parent) {
    var out = [];
    Array.prototype.forEach.call(parent.children, function (c) {
      if (c.hasAttribute('data-designs-full') || c.hasAttribute('data-designs-bridge')) return;
      out.push(c.hasAttribute('data-designs-screen') && c.firstElementChild ? c.firstElementChild : c);
    });
    return out;
  };
  var pathOf = function (el) {
    var path = [];
    for (var at = el; at && at !== document.body; at = up(at)) {
      var parent = up(at);
      var index = parent ? kids(parent).indexOf(at) : -1;
      if (index < 0) return null;
      path.unshift(index);
    }
    return path.length ? path : null;
  };
  var byPath = function (path) {
    var at = document.body;
    for (var i = 0; at && path && i < path.length; i++) at = kids(at)[path[i]];
    return at && at !== document.body ? at : null;
  };
  var said = function (el) { return (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 300); };
  // Words can be typed over where an element holds words alone.
  var wordy = function (el) {
    if (/^(script|style|img|input|textarea|select|svg|canvas|video|iframe|br|hr)$/i.test(el.tagName)) return false;
    for (var i = 0; i < el.children.length; i++) if (el.children[i].tagName !== 'BR') return false;
    return /\\S/.test(el.textContent || '');
  };
  var LOOKS = ${JSON.stringify(LOOKS)};
  // An element in a word or two, as a design tool's layers name it: what it is, and the start of its words.
  var KINDS = { h1: 'Heading', h2: 'Heading', h3: 'Heading', h4: 'Heading', h5: 'Heading', h6: 'Heading', p: 'Text', span: 'Text', a: 'Link', button: 'Button', img: 'Image', svg: 'Icon', ul: 'List', ol: 'List', li: 'Item', nav: 'Nav', header: 'Header', footer: 'Footer', section: 'Section', main: 'Main', form: 'Form', input: 'Field', label: 'Label', table: 'Table' };
  var named = function (el) {
    var tag = el.tagName.toLowerCase(), kind = KINDS[tag];
    if (!kind) {
      var shown = window.getComputedStyle(el);
      kind = /flex/.test(shown.display) ? (/column/.test(shown.flexDirection) ? 'Column' : 'Row') : /grid/.test(shown.display) ? 'Grid' : 'Box';
    }
    var words = text(el);
    return kind + (words ? ' \u201c' + (words.length > 24 ? words.slice(0, 23) + '\u2026' : words) + '\u201d' : '');
  };
  var hand = function (el) {
    // A screen is sized by the bridge: its style is not the file's.
    if (!el || el.hasAttribute('data-screen') || (el.closest && el.closest('[data-designs-full]'))) return null;
    var path = pathOf(el);
    if (!path) return null;
    var computed = window.getComputedStyle(el), looks = {};
    LOOKS.forEach(function (name) { looks[name] = computed.getPropertyValue(name); });
    var layers = [];
    for (var at = el; at && at !== document.body; at = up(at)) layers.unshift(named(at));
    var held = { path: path, tag: el.tagName.toLowerCase(), words: wordy(el), said: said(el), css: el.getAttribute('style') || '', looks: looks, layers: layers };
    if (held.tag === 'a') held.href = el.getAttribute('href') || '';
    return held;
  };
  var answer = function (ask, el, edit) {
    var message = { designs: 'at', ask: ask, element: el && el !== document.documentElement ? describe(el) : null };
    var held = message.element ? hand(el) : null;
    if (held) message.hand = held;
    if (edit) message.edit = true;
    say(message);
  };
  // The innermost thing under a point, as the file has it: a screen's box stands for the screen in it.
  var innermost = function (x, y) {
    var el = document.elementFromPoint(x, y);
    var screen = el && el.closest && el.closest('[data-designs-screen]');
    if (screen && el === screen) el = screen.firstElementChild || el;
    return el && el !== document.body && el !== document.documentElement ? el : null;
  };
  var pick = function (asked) {
    var el = innermost(asked.x, asked.y);
    return { el: el, edit: !!(el && asked.edit && wordy(el)) };
  };
  // An element's words typed over, in place: Enter or a press elsewhere keeps them, Escape puts the old ones back.
  var typing = null;
  var words = function (el) {
    var path = el && pathOf(el);
    if (typing || !path || !wordy(el)) return;
    var was = el.innerHTML, had = el.getAttribute('contenteditable');
    typing = el;
    el.setAttribute('contenteditable', 'plaintext-only');
    if (el.contentEditable !== 'plaintext-only') el.setAttribute('contenteditable', 'true');
    el.focus();
    try {
      var range = document.createRange();
      range.selectNodeContents(el);
      var selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    } catch (e) {}
    var done = function (keep) {
      if (typing !== el) return;
      typing = null;
      el.removeEventListener('blur', onBlur);
      el.removeEventListener('keydown', onKey);
      if (had === null) el.removeAttribute('contenteditable'); else el.setAttribute('contenteditable', had);
      var text = (el.innerText || el.textContent || '').replace(/\\u00a0/g, ' ').replace(/\\n+$/, '');
      if (!keep || !/\\S/.test(text) || el.innerHTML === was) {
        el.innerHTML = was;
        say({ designs: 'words', path: path });
      } else say({ designs: 'words', path: path, text: text });
    };
    var onBlur = function () { done(true); };
    var onKey = function (event) {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); done(false); el.blur(); }
      else if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); el.blur(); }
    };
    el.addEventListener('blur', onBlur);
    el.addEventListener('keydown', onKey);
  };
  // Where an element would go among its siblings, dropped at a point: before the first one whose
  // middle is after the point, along the way they are laid; and the line to draw there.
  var place = function (el, x, y) {
    var parent = up(el);
    var all = kids(parent);
    var others = all.filter(function (c) { return c !== el; });
    var rects = others.map(function (c) { return c.getBoundingClientRect(); });
    var a = all[0].getBoundingClientRect(), b = all.length > 1 ? all[1].getBoundingClientRect() : null;
    var row = !!b && Math.abs(a.top - b.top) < Math.min(a.height, b.height) / 2;
    var to = others.length;
    for (var i = 0; i < rects.length; i++) {
      if (row ? x < rects[i].left + rects[i].width / 2 : y < rects[i].top + rects[i].height / 2) { to = i; break; }
    }
    var line = null;
    if (rects.length) {
      var r = rects[Math.min(to, rects.length - 1)], last = to >= rects.length;
      line = row ? { x: (last ? r.right : r.left) - 1, y: r.top, w: 3, h: r.height } : { x: r.left, y: (last ? r.bottom : r.top) - 1, w: r.width, h: 3 };
      line.x += window.scrollX;
      line.y += window.scrollY;
    }
    return { to: to, line: line };
  };
  var holder = function (el) { var p = el.parentElement; return p && p.hasAttribute('data-designs-screen') ? p : el; };
  window.addEventListener('message', function (event) {
    if (event.source !== to) return;
    var asked = event.data || {};
    if (asked.designs === 'at') {
      var picked = pick(asked);
      answer(asked.ask, picked.el, picked.edit);
    } else if (asked.designs === 'element') answer(asked.ask, byPath(asked.path));
    else if (asked.designs === 'words') words(byPath(asked.path));
    else if (asked.designs === 'style') {
      var styled = byPath(asked.path);
      if (styled && hand(styled)) {
        if (asked.css) styled.setAttribute('style', String(asked.css)); else styled.removeAttribute('style');
      }
      answer(asked.ask, styled);
    } else if (asked.designs === 'link') {
      var linked = byPath(asked.path);
      if (linked && linked.tagName === 'A' && hand(linked)) {
        if (asked.href) linked.setAttribute('href', String(asked.href)); else linked.removeAttribute('href');
      }
      answer(asked.ask, linked);
    } else if (asked.designs === 'place') {
      var dragged = byPath(asked.path);
      var at = dragged ? place(dragged, asked.x, asked.y) : { to: 0, line: null };
      say({ designs: 'place', ask: asked.ask, to: at.to, line: at.line });
    } else if (asked.designs === 'move') {
      var moved = byPath(asked.path);
      if (moved) {
        var others = kids(up(moved)).filter(function (c) { return c !== moved; });
        up(moved).insertBefore(holder(moved), others[asked.to] ? holder(others[asked.to]) : null);
      }
      answer(asked.ask, moved);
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
