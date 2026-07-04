// Game Plan poster — the pure template functions ported verbatim from
// apps/web/lessons/phase-1-grill-me.html. These build the celebratory poster as
// an HTML string, both for the inline render and for the self-contained
// standalone HTML keepsake (Download / Print). EVERY model- or user-supplied
// value is HTML-escaped before it goes into the markup, exactly as the original
// does — that is what makes rendering these strings via dangerouslySetInnerHTML
// safe against injection.

/** The structured game plan the summary mode returns (parsed from the model JSON). */
export interface GamePlan {
  gameName: string;
  tagline: string;
  bigIdea: string;
  coreLoop: string;
  mainAction: string;
  howYouWin: string;
  v1: string;
  notInV1: string[];
  nextStep: string;
  hypeLine: string;
}

/** The bits of lesson state the poster renders. */
export interface PlanState {
  name: string;
  plan: GamePlan | null;
  planRaw: string;
}

export function escapeHtml(value: unknown): string {
  return String(value).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
  );
}

/** Minimal Markdown -> HTML for the final game plan fallback (non-JSON model output). */
export function renderMarkdown(md: string): string {
  const lines = String(md).split('\n');
  let html = '';
  let inList = false;
  const inline = (t: string): string =>
    escapeHtml(t)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>');
  for (const line of lines) {
    const t = line.trim();
    if (/^#\s+/.test(t)) {
      if (inList) {
        html += '</ul>';
        inList = false;
      }
      html += `<h1>${inline(t.replace(/^#\s+/, ''))}</h1>`;
    } else if (/^##\s+/.test(t)) {
      if (inList) {
        html += '</ul>';
        inList = false;
      }
      html += `<h2>${inline(t.replace(/^##\s+/, ''))}</h2>`;
    } else if (/^[-*]\s+/.test(t)) {
      if (!inList) {
        html += '<ul>';
        inList = true;
      }
      html += `<li>${inline(t.replace(/^[-*]\s+/, ''))}</li>`;
    } else if (t === '') {
      if (inList) {
        html += '</ul>';
        inList = false;
      }
    } else {
      if (inList) {
        html += '</ul>';
        inList = false;
      }
      html += `<p>${inline(t)}</p>`;
    }
  }
  if (inList) html += '</ul>';
  return html;
}

/** Pull a clean game-plan object out of the model's (possibly fenced) JSON. Throws on non-JSON. */
export function parsePlan(text: string): GamePlan {
  let t = String(text ?? '').trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1]!.trim();
  const s = t.indexOf('{');
  const e = t.lastIndexOf('}');
  if (s >= 0 && e > s) t = t.slice(s, e + 1);
  const o = JSON.parse(t) as Record<string, unknown>;
  return {
    gameName: String(o.gameName ?? o.name ?? 'My Game').trim() || 'My Game',
    tagline: String(o.tagline ?? '').trim(),
    bigIdea: String(o.bigIdea ?? '').trim(),
    coreLoop: String(o.coreLoop ?? '').trim(),
    mainAction: String(o.mainAction ?? '').trim(),
    howYouWin: String(o.howYouWin ?? '').trim(),
    v1: String(o.v1 ?? o.smallestVersion ?? '').trim(),
    notInV1: Array.isArray(o.notInV1) ? o.notInV1.map((x) => String(x).trim()).filter(Boolean) : [],
    nextStep: String(o.nextStep ?? '').trim(),
    hypeLine: String(o.hypeLine ?? '').trim(),
  };
}

function prettyDate(): string {
  try {
    return new Date().toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  } catch {
    return '';
  }
}

export function planStyles(): string {
  return `<style>
@import url('https://fonts.googleapis.com/css2?family=Caveat:wght@700&family=Fraunces:ital,opsz,wght@1,9..144,600..900&family=JetBrains+Mono:wght@500;700&family=Manrope:wght@400;500;600;700&display=swap');
.gp{font-family:"Manrope",system-ui,sans-serif;color:#1c2151;line-height:1.55;padding:8px}
.gp *{box-sizing:border-box}
.gp-card{max-width:760px;margin:0 auto;background:#fff;border:1px solid rgba(28,33,81,.12);border-radius:16px;overflow:hidden;box-shadow:0 18px 50px -28px rgba(28,33,81,.5)}
.gp-hero{position:relative;padding:34px 30px 30px;color:#fff;background:linear-gradient(135deg,#2f3c7e 0%,#c5453d 70%,#f96167 100%);overflow:hidden}
.gp-hero:before{content:"";position:absolute;inset:0;background-image:radial-gradient(circle at 12% 22%,rgba(255,255,255,.5) 0 1.5px,transparent 2px),radial-gradient(circle at 85% 18%,rgba(255,255,255,.4) 0 1.5px,transparent 2px),radial-gradient(circle at 70% 75%,rgba(255,255,255,.35) 0 1.5px,transparent 2px),radial-gradient(circle at 30% 80%,rgba(255,255,255,.3) 0 1.5px,transparent 2px);opacity:.8;pointer-events:none}
.gp-kicker{position:relative;font-family:"JetBrains Mono",monospace;font-size:11px;letter-spacing:.22em;text-transform:uppercase;color:#f9e795;font-weight:700;margin-bottom:10px}
.gp-title{position:relative;font-family:"Fraunces",serif;font-style:italic;font-weight:800;font-size:clamp(34px,7.5vw,58px);line-height:1;margin:0 0 10px;text-shadow:0 2px 0 rgba(28,33,81,.25)}
.gp-tag{position:relative;font-size:clamp(15px,3.4vw,19px);font-weight:600;color:rgba(255,255,255,.92);max-width:48ch}
.gp-by{position:relative;display:inline-block;margin-top:16px;font-family:"JetBrains Mono",monospace;font-size:11px;letter-spacing:.08em;text-transform:uppercase;background:rgba(255,255,255,.16);border:1px solid rgba(255,255,255,.35);border-radius:999px;padding:6px 13px}
.gp-body{padding:24px 26px}
.gp-panel{border:1px solid rgba(28,33,81,.12);border-left:5px solid #2f3c7e;border-radius:10px;padding:14px 16px;margin-bottom:14px;background:#faf7f0}
.gp-panel.a-coral{border-left-color:#f96167}.gp-panel.a-gold{border-left-color:#b08800}.gp-panel.a-sage{border-left-color:#5a7d65}.gp-panel.a-ink{border-left-color:#2f3c7e}
.gp-h{display:flex;align-items:center;gap:9px;margin-bottom:5px}
.gp-ico{font-size:20px;line-height:1}
.gp-label{font-family:"JetBrains Mono",monospace;font-size:11px;letter-spacing:.13em;text-transform:uppercase;font-weight:700;color:#c5453d}
.gp-panel.a-ink .gp-label{color:#2f3c7e}.gp-panel.a-sage .gp-label{color:#3f5a48}.gp-panel.a-gold .gp-label{color:#b08800}
.gp-txt{font-size:16px;line-height:1.55}
.gp-build{background:#fff8db;border:1px solid #e7cf72;border-left:5px solid #b08800;border-radius:12px;padding:18px;margin-bottom:14px}
.gp-build .gp-label{color:#8a6a00;font-size:12px}
.gp-build .gp-txt{font-size:17px;font-weight:600}
.gp-chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
.gp-chip{font-family:"JetBrains Mono",monospace;font-size:12px;background:#f0ece1;border:1px solid rgba(28,33,81,.14);border-radius:999px;padding:6px 11px;color:#2f3c7e}
.gp-next{background:linear-gradient(135deg,#f96167,#c5453d);color:#fff;border-radius:12px;padding:18px 20px;margin-bottom:18px}
.gp-next .gp-label{color:#f9e795}
.gp-next .gp-txt{font-size:17px;font-weight:600}
.gp-hype{text-align:center;font-family:"Caveat",cursive;font-size:clamp(24px,5vw,34px);color:#c5453d;line-height:1.15;margin:6px 6px 16px}
.gp-foot{text-align:center;font-family:"JetBrains Mono",monospace;font-size:10.5px;letter-spacing:.14em;text-transform:uppercase;color:rgba(28,33,81,.5);padding-top:6px;border-top:1px dashed rgba(28,33,81,.15)}
.gp-flag{font-size:13px}
@media print{.gp{padding:0}.gp-card{box-shadow:none;border:none}}
</style>`;
}

export function planCardHTML(plan: GamePlan, name: string): string {
  const esc = escapeHtml;
  const panel = (ico: string, label: string, accent: string, text: string): string =>
    text
      ? `<div class="gp-panel ${accent}"><div class="gp-h"><span class="gp-ico">${ico}</span><span class="gp-label">${esc(label)}</span></div><div class="gp-txt">${esc(text)}</div></div>`
      : '';
  const by = name ? `Designed by ${esc(name)}` : 'A Code Club Wales game';
  const chips = (plan.notInV1 || []).map((x) => `<span class="gp-chip">${esc(x)}</span>`).join('');
  return `<div class="gp"><div class="gp-card">
  <div class="gp-hero">
    <div class="gp-kicker">✦ Game Plan · Code Club Wales ✦</div>
    <h1 class="gp-title">${esc(plan.gameName)}</h1>
    ${plan.tagline ? `<div class="gp-tag">${esc(plan.tagline)}</div>` : ''}
    <div class="gp-by">${by} · ${esc(prettyDate())}</div>
  </div>
  <div class="gp-body">
    ${panel('🎮', 'The big idea', 'a-ink', plan.bigIdea)}
    ${panel('🔁', 'Core loop', 'a-coral', plan.coreLoop)}
    ${panel('🔘', 'The one main action', 'a-sage', plan.mainAction)}
    ${panel('🏆', 'How you win', 'a-gold', plan.howYouWin)}
    ${plan.v1 ? `<div class="gp-build"><div class="gp-h"><span class="gp-ico">🧱</span><span class="gp-label">Build this first (v1)</span></div><div class="gp-txt">${esc(plan.v1)}</div></div>` : ''}
    ${chips ? `<div class="gp-panel a-ink"><div class="gp-h"><span class="gp-ico">🧊</span><span class="gp-label">Saved for later</span></div><div class="gp-chips">${chips}</div></div>` : ''}
    ${plan.nextStep ? `<div class="gp-next"><div class="gp-h"><span class="gp-ico">🚀</span><span class="gp-label">Your next step</span></div><div class="gp-txt">${esc(plan.nextStep)}</div></div>` : ''}
    ${plan.hypeLine ? `<div class="gp-hype">${esc(plan.hypeLine)}</div>` : ''}
    <div class="gp-foot"><span class="gp-flag">🏴󠁧󠁢󠁷󠁬󠁳󠁿</span> Made at Code Club Wales</div>
  </div>
</div></div>`;
}

/** The inline poster (styles + card), or a Markdown fallback when the model returned non-JSON. */
export function planInnerHTML(state: PlanState): string {
  if (state.plan) return planStyles() + planCardHTML(state.plan, state.name);
  return (
    planStyles() +
    `<div class="gp"><div class="gp-card"><div class="gp-body">${renderMarkdown(state.planRaw || '')}</div></div></div>`
  );
}

/** A filename-safe slug for the downloaded keepsake. */
export function planFileSlug(state: PlanState): string {
  const base = (state.plan && state.plan.gameName) || state.name || 'game-plan';
  return (
    base
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'game-plan'
  );
}

/** The self-contained standalone HTML keepsake (Download / Print). */
export function buildStandaloneHTML(state: PlanState): string {
  const title =
    state.plan && state.plan.gameName ? `${state.plan.gameName} — Game Plan` : 'My Game Plan';
  const inner = state.plan
    ? planCardHTML(state.plan, state.name)
    : `<div class="gp"><div class="gp-card"><div class="gp-body">${renderMarkdown(state.planRaw || '')}</div></div></div>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(title)}</title>
${planStyles()}
<style>body{margin:0;background:#faf7f0;background-image:radial-gradient(circle at 88% 6%,rgba(249,97,103,.08),transparent 40%),radial-gradient(circle at 10% 92%,rgba(47,60,126,.08),transparent 40%);padding:28px 12px}</style>
</head><body>${inner}</body></html>`;
}
