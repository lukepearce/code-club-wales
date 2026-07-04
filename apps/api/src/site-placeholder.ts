/**
 * site-placeholder — the ONE page every `<label>.codeclub.wales` subdomain
 * without a live Personal site serves. Unclaimed names, claimed-but-never-
 * published names, and unpublished sites all get this IDENTICAL page with a
 * 200, so a visitor (or a probing crawler) can never tell WHY a subdomain is
 * dark. Friendly and reason-free by design — never a naked 404, never an
 * error. Self-contained (inline styles, no external requests — the grain
 * texture is an inline data URI) because it is served from the API with no
 * static-asset pipeline behind it.
 *
 * The design is the club's paper look (apps/web + the SPA share it): paper
 * background with soft coral/ink radial washes, the fractal-noise grain
 * overlay, a mono eyebrow, a serif display heading, and the coral/gold/sage
 * accent dots. System font stacks stand in for the webfonts — a placeholder
 * must never phone home for typography.
 */
export const PLACEHOLDER_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Code Club Wales</title>
    <style>
      :root {
        --ink: #1c2151;
        --ink-2: #2f3c7e;
        --coral: #f96167;
        --coral-deep: #c5453d;
        --gold: #f9e795;
        --gold-deep: #b08800;
        --sage: #5a7d65;
        --paper: #faf7f0;
        --line: rgba(28, 33, 81, 0.12);
      }
      * {
        box-sizing: border-box;
      }
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
        background: var(--paper);
        background-image:
          radial-gradient(circle at 88% 5%, rgba(249, 97, 103, 0.07), transparent 38%),
          radial-gradient(circle at 12% 90%, rgba(47, 60, 126, 0.07), transparent 38%);
        color: var(--ink);
        line-height: 1.55;
      }
      .grain {
        pointer-events: none;
        position: fixed;
        inset: 0;
        opacity: 0.3;
        mix-blend-mode: multiply;
        background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='200' height='200'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.06 0'/></filter><rect width='100%25' height='100%25' filter='url(%23n)'/></svg>");
      }
      main {
        position: relative;
        max-width: 30rem;
        margin: 1.5rem;
        padding: 2.5rem 2.25rem 2.25rem;
        background: #fff;
        border: 1px solid var(--line);
        border-left: 4px solid var(--coral);
        border-radius: 0 4px 4px 0;
        box-shadow:
          0 1px 0 rgba(28, 33, 81, 0.04),
          0 10px 28px -10px rgba(28, 33, 81, 0.12);
      }
      .eyebrow {
        display: flex;
        align-items: center;
        gap: 10px;
        font-family: ui-monospace, 'Cascadia Mono', 'Segoe UI Mono', Menlo, monospace;
        font-size: 11px;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.18em;
        color: var(--coral-deep);
        margin-bottom: 1.25rem;
      }
      .eyebrow::before {
        content: '';
        width: 28px;
        height: 1px;
        background: var(--coral);
      }
      h1 {
        font-family: Georgia, 'Times New Roman', serif;
        font-weight: 400;
        font-size: clamp(1.9rem, 6vw, 2.5rem);
        letter-spacing: -0.02em;
        line-height: 1.1;
        margin: 0 0 1rem;
      }
      h1 em {
        font-style: italic;
        color: var(--coral);
      }
      p {
        margin: 0 0 0.75rem;
        color: rgba(28, 33, 81, 0.78);
        font-size: 0.95rem;
      }
      .dots {
        display: flex;
        gap: 8px;
        margin: 1.5rem 0 0;
      }
      .dots span {
        width: 10px;
        height: 10px;
        border-radius: 50%;
      }
      .dot-coral {
        background: var(--coral);
      }
      .dot-gold {
        background: var(--gold);
        border: 1px solid var(--gold-deep);
      }
      .dot-sage {
        background: var(--sage);
      }
      a {
        color: var(--coral-deep);
        text-decoration-color: var(--coral);
        text-underline-offset: 3px;
      }
    </style>
  </head>
  <body>
    <div class="grain"></div>
    <main>
      <div class="eyebrow">Code Club Wales</div>
      <h1>Something <em>brilliant</em> could live here&hellip;</h1>
      <p>
        Every Crew member gets a corner of the web to call their own. This one is still waiting
        for its grand opening.
      </p>
      <p>
        In the meantime, come and see what we get up to at
        <a href="https://codeclub.wales">codeclub.wales</a>.
      </p>
      <div class="dots" aria-hidden="true">
        <span class="dot-coral"></span>
        <span class="dot-gold"></span>
        <span class="dot-sage"></span>
      </div>
    </main>
  </body>
</html>
`;
