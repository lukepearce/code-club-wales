/**
 * site-placeholder — the ONE page every `<label>.codeclub.wales` subdomain
 * without a live Personal site serves. Unclaimed names, claimed-but-never-
 * published names, and unpublished sites all get this IDENTICAL page with a
 * 200, so a visitor (or a probing crawler) can never tell WHY a subdomain is
 * dark. Friendly and reason-free by design — never a naked 404, never an
 * error. Self-contained (inline styles, no external assets) because it is
 * served from the API with no static-asset pipeline behind it.
 *
 * Presentable now; the club-branded redesign (coral/gold/sage, grain texture)
 * lands with the images + polish slice.
 */
export const PLACEHOLDER_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Code Club Wales</title>
    <style>
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
        background: #fdf6ec;
        color: #3a3a3a;
        text-align: center;
      }
      main {
        padding: 2rem;
      }
      h1 {
        font-size: 1.6rem;
        margin: 0 0 0.5rem;
      }
      p {
        margin: 0.25rem 0;
        color: #6b6b6b;
      }
      a {
        color: #e07a5f;
      }
    </style>
  </head>
  <body>
    <main>
      <h1>Nothing here yet&hellip;</h1>
      <p>This corner of Code Club Wales is waiting for something brilliant.</p>
      <p><a href="https://codeclub.wales">Visit codeclub.wales</a></p>
    </main>
  </body>
</html>
`;
