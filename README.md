# rubensanosh.github.io

Source for my personal site and portfolio: [rubensanosh.github.io](https://rubensanosh.github.io).

Static HTML, CSS, and a small amount of vanilla JavaScript on GitHub Pages. No framework, no build step.

## Layout

- `index.html` — the entire page
- `style.css` — the design: palette, type, layout, responsive rules
- `main.js` — the scroll-driven greeting wall, section reveals, local clock, index dialog, and playable TinySweeper board
- `favicon.svg` — the site mark

## The design

A cobalt broadcast screen opens the page: greetings in many languages move sideways against a ghosted `RUBEN` as you scroll. The screen is treated like curved CRT glass, with scanlines, a slow refresh band, a glass reflection, and a chromatic edge on the type. Below it, the site settles into a warm paper dossier for the written work, and the contact section returns to the blue screen.

The colours are blue, white, and black. The display and interface type is Archivo, metadata is JetBrains Mono, and the greeting wall loads Noto Sans subsets only for the script it needs.

The featured TinySweeper board is a real 6 × 6 game with four mines. Click to dig, right-click or hold to flag, or use `F` on a focused cell. The board is generated on first click and has a reset control.

## Running locally

Open `index.html` in a browser, or serve the folder if you want a real origin:

```
python -m http.server 8000
```

Then visit `http://localhost:8000`.

## Editing

Sections and copy are in `index.html`. The design tokens are the custom properties at the top of `style.css`. The greeting rows are marked with `data-shift`, `data-dir`, `data-speed`, and `data-base`; the base value is the starting horizontal offset in `vw`, and the scroll shift is applied by `main.js`.

## Accessibility

The greeting wall is decorative and marked `aria-hidden`; the real page title and description are in the document outline. Reduced-motion users get a static hero and no scroll reveals. The full index is a native modal dialog with focus handled by the browser.

TinySweeper cells are labelled buttons with a live game status, so the board can be played with the keyboard as well as a pointer.

## Elsewhere

- GitHub — [github.com/RubenSanosh](https://github.com/RubenSanosh)
- LinkedIn — [linkedin.com/in/rubensanosh](https://www.linkedin.com/in/rubensanosh/)
- Email — rubensanosh@gmail.com
