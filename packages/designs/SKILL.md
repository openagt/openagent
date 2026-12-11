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
designs pick <folder> <board>  say which board the person picked, only when they tell you
designs built <folder> <pr>    say the design is built, by the pull request at that address: its body
                               gets a link to the design and a picture of the board picked
```

## Make one

1. `<DATE>` is today, yyyy-mm-dd; `<SLUG>` a short kebab-case name of what it shows.
2. Several options, each a board: two to five ways the thing could be, unless you were asked for one. When it changes a page that exists, its first board is how it is today, so the options are seen beside it.
3. Put `design.json` first, every board listed, so the person sees the canvas take shape; then put the boards one by one, in the order listed. A board not written yet shows as being written.
4. A board is one whole HTML page, self-contained: its CSS in a `<style>`, its pictures inline SVG, no script it needs, nothing fetched from the network. It is drawn in a sandboxed frame at the board's `w` by `h`. For the project's own screens, use the project's own colours, type and components as its code has them, with real words, not lorem ipsum.
5. Look at it before you say it is done: open each board in a browser at its size (the `browser` skill, when you have it, a screenshot of the file), and fix what is off. Nothing to commit: the design is kept as you put it.
6. In your reply, name the design by its folder, and say in one line what each board is.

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

- `title`: what the design is about. Each board's `title`: its letter, ` · `, and in a few words what it does differently; the page calls a board by its letter ("Picked B").
- `x`, `y`, `w`, `h`: where the board stands on the canvas and its size, in CSS pixels; a phone's screen is 390 by 844. Leave 120 between boards. A board with no place stands right of the one before it, and one with no size is 1280 by 800.
- The command fills in `asked` (who asked), `session` (your session) and `made` (when) where you leave them out, and keeps where the design stands (`status`: `open`, `picked` with `picked`, the board's file, or `built` with `pr`) when you put it again. Where it stands is the person's to say: never change it unless they tell you.

To change a design, put the files that change again, `design.json` whole. To build the board the person picked, work as for any other task; once your pull request is open, `designs built <folder> <its address>`: its body then links to the design, with a picture of the board picked, which the team sees on GitHub.
