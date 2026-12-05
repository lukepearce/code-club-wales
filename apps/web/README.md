# codeclub.wales: Spark Editor

The homepage is a code editor for the club: HTML, CSS, JavaScript (with KAPLAY, React, p5.js, three.js, Matter.js, confetti and anime.js) and Python (Skulpt, with turtle and `input()`), plus step-by-step tutorials.

- **No build step.** Plain files; Vercel serves this folder as is.
- **Nothing loads from other websites.** Every library is in `vendor/`, so library-network filters only need to allow codeclub.wales. `vendor/` is cached for 30 days (see `vercel.json`).
- **No accounts yet.** `window.SPARK_SERVER = false` in `index.html` puts the editor in browser-only mode: work saves in the browser and kids keep it with **Keep a copy** (download or copy text) and **Import a project file**. The editor already has an accounts/projects API client (`api/…` routes) ready for when the backend gets project storage.
- **Kids' code runs in a sandboxed iframe** (`allow-scripts`, no `allow-same-origin`), so it can't touch the editor or any cookies.

## Mistake checker

Underlines with hover messages, and friendly console messages before a run:
- a bracket/quote checker for JS, CSS, Python and `<script>` tags in HTML
- `acorn` for other JavaScript syntax errors
- Skulpt's compiler for Python, with line-based explanations for missing colons and indentation

## React projects

Switching on React makes every `.js`/`.jsx` file a module. When a kid presses Run, Sucrase (in the editor) turns JSX and `import`/`export` into plain JavaScript, and a small loader in the preview links the files. So kids write real React: `import { useState } from "react"`, `import MemeText from "./MemeText.jsx"`, even `import "./style.css"` and `import frog from "./frog.svg"`. React is the development build so its warnings are readable.

## Tutorials

`lessons.js` holds the tutorials (Meme Generator in React, Dodge Game in KAPLAY). Each has a starter project and steps; each step has an explanation, code with new lines highlighted, and a `check()` that reads the kid's code and returns `true` or a hint. Progress is saved with the project. To add a tutorial, add an object to `SPARK_LESSONS` following the comment at the top of the file.

## Hover help

Point at a function or variable to see what it does and what it takes. p5.js help is built from p5's own reference (`vendor/docs/p5.json`, made by `tools/build-p5-docs.py`); JavaScript, Python/turtle, three.js, Matter.js, confetti and anime.js help is hand-written in kid-friendly words in `docs.js`. Library help only shows when that library is switched on.

## Vendored versions

| File | Package |
|---|---|
| `vendor/cm/*` | codemirror 5.65.18 (+ lint, runmode addons, jsx mode) |
| `vendor/acorn.min.js` | acorn 8.14.0 + acorn-jsx 5.3.2 (bundled, `tools/build-vendor.sh`) |
| `vendor/sucrase.min.js` | sucrase 3.35.1 (bundled, `tools/build-vendor.sh`) |
| `vendor/libs/react.js` | react + react-dom 19.3.1, development build (bundled, `tools/build-vendor.sh`) |
| `vendor/libs/kaplay.js` | kaplay 3001.0.19 |
| `vendor/skulpt*.js` | skulpt 1.2.0 |
| `vendor/libs/p5.min.js` | p5 1.11.3 |
| `vendor/libs/three.min.js` | three 0.160.0 |
| `vendor/libs/matter.min.js` | matter-js 0.20.0 |
| `vendor/libs/confetti.browser.js` | canvas-confetti 1.9.3 |
| `vendor/libs/anime.min.js` | animejs 3.2.2 |

To update one, `npm pack <name>@<version>`, copy the file over, and bump the table.
