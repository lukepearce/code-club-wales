# Personal sites are no-build: the browser runs exactly the files the member sees

Personal-site authoring moves in-app (AI-assisted editing, drafts, publishing), which forced the question of whether the platform ever runs a build step over member-authored files. We decided it never does: a Personal site is a flat set of browser-native files (HTML/CSS/JS + raster images) served verbatim — no JSX, no Astro, no bundler, no npm dependencies.

Three reasons, in order:

1. **View-source honesty is the pedagogy.** What the kid wrote is what the browser ran. A compile step breaks the most teachable property the platform has.
2. **Security/complexity.** Building untrusted, kid-AI-directed input (with dependency resolution) on the same Railway service that holds the database is a serious execution surface, bought for zero curriculum need — state management is teachable browser-natively, staged: vanilla JS state + render function → ES modules across files → Preact via ESM import maps from a CDN (real hooks, no build).
3. **Preview latency.** The AI-edit → preview loop must be instant; a build in that loop kills it.

JSX/Astro/Vite are deliberately assigned to the **graduation path**: a member who outgrows no-build moves to local dev + real tooling + external hosting — the platform's exit working as designed, not a ceiling to engineer around.

## Considered options

- **Build pipeline on publish** — unlocks JSX/Astro; rejected for the execution surface, preview latency, and loss of view-source honesty.
- **Client-side Babel (babel-standalone)** — JSX without a server build; rejected as the worst of both: slow pages and the file still isn't what runs.
