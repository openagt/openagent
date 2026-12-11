// The demo's designs (see README.md): what the demo project "shop" keeps in its repository's
// `designs/` folder, and the design a `design` run's agent puts board by board, each board a whole
// HTML page of the shop, self-contained, as the designs skill asks an agent for.

/** A board of a demo design: its file, title, place and size, and its page. */
interface DemoBoard {
  file: string
  title: string
  x: number
  y: number
  w: number
  h: number
  html: string
}

/** A demo design: its folder, its design.json's facts beside its boards, and its boards. */
export interface DemoDesign {
  folder: string
  facts: { title: string; asked: string; made: string; status: 'open' | 'picked' | 'built'; picked?: string; pr?: string; session?: string }
  boards: DemoBoard[]
}

const STYLE = `*{box-sizing:border-box;margin:0}body{font:14px/1.45 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;color:#1c1917;background:#fafaf9}
header{display:flex;align-items:center;gap:24px;padding:18px 40px;background:#fff;border-bottom:1px solid #e7e5e4}
.logo{font-weight:700;font-size:18px;letter-spacing:-.02em}.logo b{color:#c2410c}nav{display:flex;gap:18px;color:#57534e}.cart{margin-left:auto;color:#57534e}
main{padding:32px 40px;display:flex;gap:28px}h1{font-size:26px;letter-spacing:-.02em;margin-bottom:18px}h2{font-size:15px;margin-bottom:12px}
.card{background:#fff;border:1px solid #e7e5e4;border-radius:12px;padding:20px}.col{flex:1;display:flex;flex-direction:column;gap:16px}.side{width:360px;flex:none}
label{display:block;font-size:12px;color:#78716c;margin-bottom:4px}.field{border:1px solid #d6d3d1;border-radius:8px;height:38px;padding:9px 12px;color:#a8a29e;background:#fff}
.row{display:flex;gap:12px}.row>*{flex:1}.grid{display:grid;gap:12px}.line{display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid #f5f5f4}
.total{font-weight:700;font-size:17px;border:0;padding-top:14px}.btn{display:block;text-align:center;background:#c2410c;color:#fff;border-radius:10px;padding:12px;font-weight:600}
.ghost{background:#f5f5f4;color:#1c1917}.item{display:flex;gap:14px;align-items:center;padding:10px 0}.thumb{width:56px;height:56px;border-radius:10px;flex:none}
.muted{color:#78716c;font-size:13px}.steps{display:flex;gap:8px;margin-bottom:18px}.step{flex:1;height:6px;border-radius:3px;background:#e7e5e4}.step.on{background:#c2410c}
.pill{display:inline-block;font-size:12px;padding:3px 10px;border-radius:99px;background:#ffedd5;color:#9a3412}`

/** A page of the shop: its head, and `body` under it. */
function shop(body: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${STYLE}</style></head><body><header><span class="logo">sh<b>o</b>p</span><nav><span>New</span><span>Kitchen</span><span>Garden</span><span>Sale</span></nav><span class="cart">Cart · 3</span></header>${body}</body></html>`
}

const ITEMS = [
  ['Stoneware mug', 'Sand, 350 ml', '$18.00', '#e7d3b8'],
  ['Linen apron', 'Rust', '$42.00', '#c2410c'],
  ['Olive wood board', 'Large', '$64.00', '#a16207'],
] as const

const items = ITEMS.map(([name, detail, price, colour]) => `<div class="item"><div class="thumb" style="background:${colour}"></div><div style="flex:1"><div>${name}</div><div class="muted">${detail}</div></div><div>${price}</div></div>`).join('')
const summary = `<div class="line"><span>Subtotal</span><span>$124.00</span></div><div class="line"><span>Shipping</span><span>$6.00</span></div><div class="line total"><span>Total</span><span>$130.00</span></div>`
const address = `<div class="grid"><div class="row"><div><label>First name</label><div class="field">Ada</div></div><div><label>Last name</label><div class="field">Lovelace</div></div></div><div><label>Street</label><div class="field">12 Garden Row</div></div><div class="row"><div><label>City</label><div class="field">London</div></div><div><label>Postcode</label><div class="field">N1 7AA</div></div></div></div>`
const payment = `<div class="grid"><div><label>Card number</label><div class="field">4242 4242 4242 4242</div></div><div class="row"><div><label>Expiry</label><div class="field">08 / 29</div></div><div><label>CVC</label><div class="field">123</div></div></div></div>`

const CHECKOUT_TODAY = shop(`<main style="display:block;max-width:760px"><h1>Checkout</h1><div class="card" style="margin-bottom:16px"><h2>Your cart</h2>${items}</div><div class="card" style="margin-bottom:16px"><h2>Shipping</h2>${address}</div><div class="card" style="margin-bottom:16px"><h2>Payment</h2>${payment}</div></main>`)
const CHECKOUT_A = shop(`<main style="display:block;max-width:640px;margin:0 auto"><div class="steps"><div class="step on"></div><div class="step on"></div><div class="step"></div></div><h1>Where should it go?</h1><div class="card" style="margin-bottom:16px">${address}</div><span class="btn">Continue to payment</span><p class="muted" style="text-align:center;margin-top:12px">3 items · $130.00</p></main>`)
const CHECKOUT_B = shop(`<main><div class="col"><h1 style="margin:0">Checkout</h1><div class="card"><h2>Shipping</h2>${address}</div><div class="card"><h2>Payment</h2>${payment}</div></div><div class="side"><div class="card"><h2>Order</h2>${items}${summary}<span class="btn" style="margin-top:16px">Pay $130.00</span></div></div></main>`)

const PHONE_STYLE = '<style>main{padding:20px;display:block}header{padding:14px 20px}nav{display:none}</style>'
const productCard = (variant: 'a' | 'b') =>
  shop(
    `${PHONE_STYLE}<main><div class="card" style="padding:0;overflow:hidden"><div style="height:${variant === 'a' ? 300 : 360}px;background:linear-gradient(135deg,#e7d3b8,#c2410c)"></div><div style="padding:18px"><span class="pill">${variant === 'a' ? 'New' : 'Best seller'}</span><h1 style="margin:10px 0 4px">Stoneware mug</h1><p class="muted">Thrown by hand in Devon. Sand glaze, 350 ml.</p><div class="row" style="align-items:center;margin-top:18px"><b style="font-size:22px;flex:none">$18.00</b><span class="btn">Add to cart</span></div>${variant === 'b' ? '<p class="muted" style="margin-top:14px">★★★★★ 214 reviews · Ships tomorrow</p>' : ''}</div></div></main>`,
  )

const ORDERS = [
  ['#1042', 'Delivered', 'Aug 2', '$130.00'],
  ['#1037', 'On its way', 'Jul 28', '$64.00'],
  ['#1021', 'Delivered', 'Jul 9', '$42.00'],
  ['#1003', 'Returned', 'Jun 21', '$18.00'],
] as const
const ordersTable = ORDERS.map(([number, state, day, total]) => `<div class="line" style="padding:14px 0"><b>${number}</b><span class="muted">${day}</span><span class="pill">${state}</span><span>${total}</span></div>`).join('')
const ordersCards = ORDERS.map(([number, state, day, total]) => `<div class="card"><div class="row" style="align-items:center"><b style="flex:none">${number}</b><span class="muted">${day}</span><span class="pill" style="flex:none">${state}</span></div><div style="display:flex;gap:8px;margin-top:12px">${ITEMS.map(([, , , colour]) => `<div class="thumb" style="width:40px;height:40px;background:${colour}"></div>`).join('')}<b style="margin-left:auto;align-self:center">${total}</b></div></div>`).join('')
const ORDERS_TODAY = shop(`<main style="display:block;max-width:820px"><h1>Your orders</h1><div class="card">${ordersTable}</div></main>`)
const ORDERS_A = shop(`<main style="display:block;max-width:820px"><h1>Your orders</h1><div class="grid" style="grid-template-columns:1fr 1fr">${ordersCards}</div></main>`)
const ORDERS_B = shop(`<main><div class="side"><div class="card"><h2>Orders</h2>${ORDERS.map(([number, state]) => `<div class="line"><b>${number}</b><span class="muted">${state}</span></div>`).join('')}</div></div><div class="col"><div class="card"><h1 style="margin-bottom:6px">Order #1042</h1><p class="muted" style="margin-bottom:12px">Delivered Aug 2 to 12 Garden Row</p>${items}${summary}</div></div></main>`)

const CART_TODAY = shop(`<main style="display:block;max-width:760px"><h1>Cart</h1><div class="card">${items}${summary}</div><span class="btn" style="margin-top:16px;width:240px">Checkout</span></main>`)
const CART_A = shop(`<main><div class="col"><h1 style="margin:0">Cart</h1><div class="card">${items}</div></div><div class="side"><div class="card"><h2>Summary</h2>${summary}<span class="btn" style="margin-top:16px">Checkout</span><span class="btn ghost" style="margin-top:8px">Keep shopping</span></div></div></main>`)
const CART_B = shop(`<main style="display:block;max-width:760px"><h1>Cart</h1><div class="card" style="margin-bottom:16px">${items}</div><div class="card" style="display:flex;align-items:center;gap:16px"><div style="flex:1"><b style="font-size:18px">$130.00</b><div class="muted">Free shipping over $150: add $20 more</div><div class="steps" style="margin:8px 0 0"><div class="step on"></div><div class="step on"></div><div class="step on"></div><div class="step"></div></div></div><span class="btn" style="width:200px">Checkout</span></div></main>`)
const CART_C = shop(`<main style="display:block"><h1>Cart</h1><div class="grid" style="grid-template-columns:repeat(3,1fr)">${ITEMS.map(([name, detail, price, colour]) => `<div class="card" style="padding:0;overflow:hidden"><div style="height:180px;background:${colour}"></div><div style="padding:14px"><div>${name}</div><div class="muted">${detail} · ${price}</div></div></div>`).join('')}</div><div class="card" style="margin-top:16px;display:flex;justify-content:space-between;align-items:center"><b>Total $130.00</b><span class="btn" style="width:200px">Checkout</span></div></main>`)

const wide = (at: number, row = 0) => ({ x: at * 1400, y: row * 920, w: 1280, h: 800 })

/** The designs the demo project keeps in its repository, as merged: one picked, one built, one open. */
export const SHOP_DESIGNS: DemoDesign[] = [
  {
    folder: '2026-08-03_checkout-page',
    facts: { title: 'Checkout page options', asked: 'demo', made: '2026-08-03T10:12:00.000Z', status: 'picked', picked: 'b.html' },
    boards: [
      { file: 'today.html', title: 'Today', ...wide(0), html: CHECKOUT_TODAY },
      { file: 'a.html', title: 'A · One step at a time', ...wide(1), html: CHECKOUT_A },
      { file: 'b.html', title: 'B · Order on the side', ...wide(2), html: CHECKOUT_B },
    ],
  },
  {
    folder: '2026-08-02_product-card',
    facts: { title: 'Product card on a phone', asked: 'demo', made: '2026-08-02T15:40:00.000Z', status: 'built', picked: 'b.html', pr: 'https://github.com/demo/shop/pull/12' },
    boards: [
      { file: 'a.html', title: 'A · Picture first', x: 0, y: 0, w: 390, h: 844, html: productCard('a') },
      { file: 'b.html', title: 'B · With reviews', x: 510, y: 0, w: 390, h: 844, html: productCard('b') },
    ],
  },
  {
    folder: '2026-08-01_order-history',
    facts: { title: 'Order history', asked: 'demo', made: '2026-08-01T09:05:00.000Z', status: 'open' },
    boards: [
      { file: 'today.html', title: 'Today', ...wide(0), html: ORDERS_TODAY },
      { file: 'a.html', title: 'A · Cards', ...wide(1), html: ORDERS_A },
      { file: 'b.html', title: 'B · List and detail', ...wide(0, 1), html: ORDERS_B },
    ],
  },
]

/** The design a `design` run's agent puts, board by board: the cart page's options. */
export const CART_DESIGN: Omit<DemoDesign, 'folder'> & { slug: string } = {
  slug: 'cart-page',
  facts: { title: 'Cart page options', asked: 'demo', made: '', status: 'open' },
  boards: [
    { file: 'today.html', title: 'Today', ...wide(0), html: CART_TODAY },
    { file: 'a.html', title: 'A · Summary on the side', ...wide(1), html: CART_A },
    { file: 'b.html', title: 'B · Free shipping bar', ...wide(0, 1), html: CART_B },
    { file: 'c.html', title: 'C · Big pictures', ...wide(1, 1), html: CART_C },
  ],
}

/** A design's design.json, as the designs command writes it. */
export function designJsonOf(design: Pick<DemoDesign, 'facts' | 'boards'>): string {
  return `${JSON.stringify({ ...design.facts, boards: design.boards.map(({ html: _html, ...board }) => board) }, null, 2)}\n`
}

/** A design's files, by their paths in the repository. */
export function designFiles(design: DemoDesign): Record<string, string> {
  const dir = `designs/${design.folder}`
  return { [`${dir}/design.json`]: designJsonOf(design), ...Object.fromEntries(design.boards.map(board => [`${dir}/${board.file}`, board.html])) }
}
