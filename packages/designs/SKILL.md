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

Before the first board of a new design, read what the ask gives you. When it leaves two or more decisions open that would change what you make, ask once, before you put anything: at most 4 questions, all in one call of your tool for asking (without one, one at a time as the ask skill says). A full brief, one open point you can take a default for, or any later change of the design: ask nothing. Nobody to answer you: ask nothing either. Then take what you would recommend, and say so in a line.

- Write each question from their words, naming what they said and the gap in it, the one that changes the most first. A stock question (who is it for? what tone?) only when the ask says almost nothing.
- When the project has designs already (`designs list`), the first question is whether this one takes the look of one of them, by name, or a look of its own.
- When the product has no name, one question offers two or three names you made for it, and `[APP NAME]` to fill in later.
- Each question has 2 to 4 options, each a different direction for this piece, not shades of one. An option says it in a few words, never a list of fonts and colour names. Your pick is the first, marked as recommended (a label ending in (Recommended), or the ask block's `recommended`), on every question but one of fact.
- Write the looks for this product, in your own words: far apart, so the person picks between different pages, and none the look of another design of the project unless it is the one they would reuse. Recommend the one that fits what the product is and who it is for.
- Let them pick several, unless the options exclude each other (one main action, how much to build). Several looks picked make a board each, side by side, to compare.
- No Other or You decide option: they can always answer in their own words. No question only words answer.
- An existing app's screen has its look already: ask only about what it shows, and how much of it to build.

What they answer is decided: never ask it again. Say it back in one line when you put the design, with what you picked for the rest.

## Make it good

- **One strong page first**: one board, the screen asked for, made as good as you can. More options only when the person asks for them, or picked several looks in your questions; a phone board, or a dark one, only when asked too.
- **A screen of an existing app matches it exactly.** Before drawing one of its screens, read that screen's code: colours, fonts, sizes, spacing, radii, icons, components, copy. Use those values, not close ones, so the board looks like a screenshot of the shipped app.
- **A new product, with no look yet, gets a real one of its own**, chosen for what it is, never a default: a display font and a text font that fit it, a few colours with one accent, and a picture that says what it is (an illustration, a pattern or a mark, drawn in SVG). Use them on every board. It is not the look of the project's other designs either, unless the person asks for theirs: `designs list` names them and `designs look <folder>` shows one, so look at the newest few first, and take other fonts and other colours.
- **Options, when asked for, differ in idea**: layout, flow, what is shown or left out. Not colour, not wording. If two can't be told apart in a sentence, they are one.
- **The board is the screen alone.** No strip, label or note on it saying what it is: an option's idea goes in its title (`B · Filters always in view`), what it costs in your reply.
- **On an app's screen, show the states that matter**, not one happy screen: long text and many items, empty, error. Pick the ones this design could get wrong, as views of its board.
- **Real words**: the product's own labels and realistic data, at real lengths.
- **Leave out**: lorem ipsum, emoji for icons, fake browser frames; on an existing app's screens, fonts, colours, gradients, glows or shadows it doesn't use.
- **Look once.** `designs look <folder>`, open every PNG, fix what is wrong in one pass, look at what you fixed, and stop.
- **Reply in one or two plain lines**, once: what you made or changed; with options, what each costs, and which you recommend and why. The person sees the boards: no pixel sizes or CSS, no list of every tweak, no markdown, nothing about looking at it, files or commits. Name a board by its title, as `design.json` has it, letter for letter: the page makes it a link that goes to the board. A question only when its answer would decide.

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
- A design may have pages, each a canvas of its own boards: `"pages": [{ "id": "home", "title": "Home" }, { "id": "flow", "title": "Checkout flow" }]`, and a board says the one it is on, `"on": "flow"` (unsaid: the first). Each page places its boards from 0. Add a page only when the person asks for one. A request that doesn't say where is for the page they have open, which the message names (`Page: Checkout flow (flow)`): a new board goes on it.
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

A person may start a design themselves, on the canvas: its title is Untitled design and its board is blank, at the size they chose, and their first ask is about it. That is a new design: ask first as above, give it a title of its own, and draw on that board, at its size.

People also change a board by hand, on the canvas: its words, an element's CSS (its `style`), the order of things. Their changes are in the board's file, not in your copy of it. An Undo on one of your answers changes the boards too. The message says which boards were changed since you wrote them, and `designs put` refuses to write over one: `designs get <folder> <board>` gives it as it is now, make your change in that file, keep theirs, and put it. They also rename, copy and delete boards, from a board's menu, and add, rename, copy, move and delete pages: then `design.json` is on that list, and `designs put` refuses a `design.json` until `designs get <folder>` gave you the design as it is now, its `design.json` beside its boards. Keep their boards and pages as they left them: a board they deleted stays deleted.
