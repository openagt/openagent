---
name: designs
description: When you are asked for a mock, a design, a few options of a page or a screen, or how something could look: make it as a design with the designs command, one strong board unless options are asked for, and look at it before you say it is done.
---

# Designs

A design is a folder, `<yyyy-mm-dd>_<slug>` (today's date and a short kebab-case name), holding `design.json` and one HTML file per board. OpenAgent keeps it outside the repository: never commit one. Write and read it only with the `designs` command on your PATH, run inside the project's repository. Each command prints JSON; a refusal exits 1, with the reason on stderr.

```
designs put <folder>/<file> < file   write design.json or a board (<name>.html); makes the folder
designs look <folder> [<board>] [--state <s>] [--width <px>]
                                     draw the boards as put, to PNGs you open (a page at 1280 unless --width)
designs get <folder> [<board>]       the boards as they are now, to HTML files you change and put again
designs show <folder>                the design as read
designs list                         the project's designs, newest first
designs comments <folder>            every comment thread, and which still owe an answer
designs answer <folder> <id> < text  answer a comment in its thread
designs pick <folder> <option>       record the option picked, only when the person says which
designs built <folder> <pr-url>      once the PR building it is open: its body links the design
```

Put `design.json` first, then each board as soon as it is written, in its order: the person watches the design fill in. Don't write the boards elsewhere to put them all at the end. To change a design, put again the files that change, `design.json` whole.

One thing asked, one design. Every later ask about it (bolder, another try, start from scratch, dark, a comment on a board) changes the boards it is about in place: put them again under the same file, title and place. Don't keep the old one beside it to compare: an answer's Undo brings it back. Add a board only when the person asks for options ("give me 3 versions") or for a screen the design doesn't have yet. Make a new design only for something else.

A question, or words to pick from ("give me 3 titles", names, a tagline), is answered in words alone: change no board, and add no switcher to one. Once the person picks, put the pick in.

## Ask first

Before the first board of a new design, ask 2 or 3 quick choice questions on what the ask leaves open, each with 3 or 4 options and the one you recommend: the look, the style (photo-led, type-led, illustrated), the sections it has. Write the looks for this product, in your own words, each saying its mood, its type and its colours: far apart, so the person picks between different pages, not shades of one, and none the look of another design of the project (below). Recommend the one that fits what the product is and who it is for, not the one you offered last time. An existing app's screen has its look already: ask only about what it shows. Ask them together with your tool for asking where it takes several, else one at a time as the ask skill says. Skip what the ask already says; ask nothing for a later change, or when nobody will answer you: take what you would recommend, and say so.

## Make it good

- **One strong page first**: one board, the screen asked for, made as good as you can. More options only when the person asks for them; a phone board, or a dark one, only when asked too.
- **A screen of an existing app matches it exactly.** Before drawing one of its screens, read that screen's code: colours, fonts, sizes, spacing, radii, icons, components, copy. Use those values, not close ones, so the board looks like a screenshot of the shipped app.
- **A new product, with no look yet, gets a real one of its own**, chosen for what it is, never a default: a display font and a text font that fit it, a few colours with one accent, and a picture that says what it is (an illustration, a pattern or a mark, drawn in SVG). Use them on every board. It is not the look of the project's other designs either, unless the person asks for theirs: `designs list` names them and `designs look <folder>` shows one, so look at the newest few first, and take other fonts and other colours.
- **Options, when asked for, differ in idea**: layout, flow, what is shown or left out. Not colour, not wording. If two can't be told apart in a sentence, they are one.
- **The board is the screen alone.** No strip, label or note on it saying what it is: an option's idea goes in its title (`B · Filters always in view`), what it costs in your reply.
- **On an app's screen, show the states that matter**, not one happy screen: long text and many items, empty, error. Pick the ones this design could get wrong, as views of its board.
- **Real words**: the product's own labels and realistic data, at real lengths.
- **Leave out**: lorem ipsum, emoji for icons, fake browser frames; on an existing app's screens, fonts, colours, gradients, glows or shadows it doesn't use.
- **Look once.** `designs look <folder>`, open every PNG, fix what is wrong in one pass, look at what you fixed, and stop.
- **Reply in one or two plain lines**, once: what you made or changed; with options, what each costs, and which you recommend and why. The person sees the boards: no pixel sizes or CSS, no list of every tweak, no markdown, nothing about looking at it, files or commits. A question only when its answer would decide.

## design.json

```json
{
  "title": "Checkout page",
  "boards": [{ "file": "checkout.html", "title": "Checkout", "x": 0, "y": 0, "w": 1280, "h": 800 }]
}
```

- A board's `title` names what it shows: `Checkout`. Options asked for are each a letter, ` · `, and a few words (`A · One column`, `B · Summary on the side`): the person picks one by its letter.
- `x`, `y`, `w`, `h` place and size it in CSS pixels (a phone is 390 by 844). Leave 120 between boards.
- `"page": true` makes a board a responsive page that fills the width it gets and scrolls; `w` and `h` only place it. Use it when the options are views of one page the person switches between, and list them in `options`: `{ "id": "a", "title": "A · Tabs on top", "board": "page.html", "state": "a" }`.
- The command fills in `asked`, `session`, `made` and keeps `status`. Never set `status`.

## A board

One whole HTML page: CSS in a `<style>`, pictures as inline SVG. Fonts come from Google Fonts by its `<link>` (the canvas and `designs look` both load them); a product's own font that isn't there is embedded as base64. Nothing else is fetched: it runs sandboxed, so embed what it needs. Scripts may run its controls.

A board with controls names the view it shows, so a link, a comment or an option opens that view: call `designs.setState('<a few words>')` each time a control changes it, and start from `designs.state` (`null` for none).

```html
<script>
  const show = view => { document.body.dataset.view = view; designs.setState(view) }
  show(designs.state ?? 'a')
  tabs.addEventListener('click', event => show(event.target.dataset.view))
</script>
```

Mark a control `data-control`, itself or the bar that holds it (`<nav id="tabs" data-control>`): one click on the canvas then works it, where any other click selects.

A fixed-size screen inside a page board (a phone among the views) is marked `data-screen="390x844"`.

## Comments

A comment for you comes as a message: the design, board, view and element, the words, and a picture of the board with what the person drew on it. One that says "About: the whole design" was typed with nothing pointed at: it is about every board it means, not only the one in the picture. Look at the picture, change the boards with `designs put`, then answer in its thread with `designs answer <folder> <id>`: one or two plain lines on what you changed, or why not. That is your whole answer: end your turn without a message of your own, or the person reads it twice. `designs comments <folder>` shows what was said before.

People also change a board by hand, on the canvas: its words, an element's CSS (its `style`), the order of things. Their changes are in the board's file, not in your copy of it. An Undo on one of your answers changes the boards too. The message says which boards were changed since you wrote them, and `designs put` refuses to write over one: `designs get <folder> <board>` gives it as it is now, make your change in that file, keep theirs, and put it. They also rename, copy and delete boards, from a board's menu: then `design.json` is on that list, and `designs put` refuses a `design.json` until `designs get <folder>` gave you the design as it is now, its `design.json` beside its boards. Keep their boards as they left them: a board they deleted stays deleted.
