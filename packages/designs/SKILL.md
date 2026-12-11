---
name: designs
description: When you are asked for a mock, a design, a few options of a page or a screen, or how something could look: make it as a design, several options as boards, with the designs command, and look at it before you say it is done.
---

# Designs

A design is a folder, `<DATE>_<SLUG>`, kept by OpenAgent for the project on this computer, not in the repository: one HTML file per board, and `design.json`, which names the design and places its boards on a canvas. The person sees it in OpenAgent's Designs page, and beside your chat as you write it, board by board; everyone on this OpenAgent sees the same designs, and Copy link opens one for a teammate. Never commit a design, or put one in the repository.

Write its files with the `designs` command, which is on your PATH: run it as `designs`, never through `npx`. Every command prints one JSON document; a refusal is `{"ok":false,"reason":…}` with why on stderr, exit 1.

```
designs put <folder>/<file>    write one file of a design from stdin, making the folder when new
                               (designs put 2026-12-11_checkout-page/design.json < draft.json)
designs list                   every design of the project, newest first
designs show <folder>          one design as read, and the boards written so far
designs look <folder> [<board>] [--state <s>] [--width <px>]
                               draw the boards as they were put, each at its size, in its state: PNG
                               files to look at (a page board at --width, 1280 unsaid)
designs comments <folder>      every comment on the design, and whether an answer is still owed
designs answer <folder> <id>   answer a comment, from stdin, in its thread
designs pick <folder> <option> say which option the person picked, only when they tell you
designs built <folder> <pr>    say the design is built, by the pull request at that address: its body
                               gets a link to the design and a picture of the option picked
```

## Make one

1. `<DATE>` is today, yyyy-mm-dd; `<SLUG>` a short kebab-case name of what it shows.
2. Several options: two to five ways the thing could be, unless you were asked for one. When it changes a page that exists, show how it is today too, so the options are seen beside it.
3. Choose how the options are laid out:
   - **Boards on a canvas**, one per option, each at a fixed size: for screens whose size is the point (a phone's screen, a dialog, a page at 1280), and for options seen side by side.
   - **One page with controls** (`"page": true`): for options that are sections of one page, or ways of a thing the person switches between (tabs on top, a floating card, a toggle under a title). The page fills the width it gets (the Designs page, the session tab, a phone) and scrolls; its text and controls reflow. Name its options in `options`, so the person can pick one.
4. Put `design.json` first, every board listed, so the person sees the canvas take shape; then put the boards one by one, in the order listed. A board not written yet shows as being written.
5. A board is one whole HTML page, self-contained: its CSS in a `<style>`, its pictures inline SVG, nothing fetched from the network (it runs sandboxed, with no network and no origin). It may run scripts, for its own controls. For the project's own screens, use the project's own colours, type and components as its code has them, with real words, not lorem ipsum.
6. Look at the design as you put it, never at a scratch copy of it: `designs look <folder>` draws each board from what was put, at its size and in its state; open the pictures, and fix what is off. A page board, look at it at a phone's width too (`--width 390`). Nothing to commit: the design is kept as you put it.
7. In your reply, name the design by its folder, and say in one line what each option is.

## design.json

```json
{
  "title": "Checkout page options",
  "boards": [
    { "file": "today.html", "title": "Today", "x": 0, "y": 0, "w": 1280, "h": 800 },
    { "file": "a.html", "title": "A · One column", "x": 1400, "y": 0, "w": 1280, "h": 800 },
    { "file": "b.html", "title": "B · Summary on the side", "x": 0, "y": 920, "w": 1280, "h": 800 }
  ]
}
```

- `title`: what the design is about. Each board's `title`: its letter, ` · `, and in a few words what it does differently; the page calls an option by its letter ("Picked B").
- `x`, `y`, `w`, `h`: where the board stands on the canvas and its size, in CSS pixels; a phone's screen is 390 by 844. Leave 120 between boards. A board with no place stands right of the one before it, and one with no size is 1280 by 800.
- `"page": true` on a board: a responsive page, drawn as wide as there is room; `w` and `h` then only place it on the canvas. When every board is a page, the person sees one at a time, filling the view.
- `options`, when the options are not the boards themselves: each `{ "id": "a", "title": "A · Tabs on top", "board": "page.html", "state": "a" }`, the board it is on and the state that board shows it in.
- The command fills in `asked` (who asked), `session` (your session) and `made` (when) where you leave them out, and keeps where the design stands (`status`: `open`, `picked` with `picked`, the option's id, or `built` with `pr`) when you put it again. Where it stands is the person's to say: never change it unless they tell you.

## A board's state

A board with controls says which view it shows, so a link opens the same view, a comment records the view it was made on, and an option can be one view of a page: `designs.setState('a-240-dark')`, a few words of your own, up to 120 characters, each time a control changes it. When it loads, `designs.state` is the view to start in (`null` for none): read it before you draw.

```html
<script>
  const show = view => { document.body.dataset.view = view; designs.setState(view) }
  show(designs.state ?? 'a')
  tabs.addEventListener('click', event => show(event.target.dataset.view))
</script>
```

A screen drawn in a page (a phone in a page board) keeps its size: mark it `data-screen="390x844"`, and it is scaled down to fit where it stands, a click showing it at full size.

## Comments

The person comments on a design from the canvas: an element they picked, or a whole board, maybe a drawing over it, and their words. A sticky note is for people: it wakes nobody. Asking the agent comes to the session that made the design, as a message: which design, board, view and element, the words, and a picture of the board with what was drawn on it.

1. Read it, and look at the picture.
2. Change the boards it is about with `designs put`, as for any change: they are drawn anew on the canvas.
3. Answer in the comment's thread: `designs answer <folder> <id> < answer.md`, in a few lines, what you changed, or why not. The comment shows an answer owed until you do; the boards you put since are named in your answer.

`designs comments <folder>` shows every thread, to see what was said before.

To change a design, put the files that change again, `design.json` whole. To build the option the person picked, work as for any other task; once your pull request is open, `designs built <folder> <its address>`: its body then links to the design, with a picture of the option picked, which the team sees on GitHub.
