/* Spark Editor: a code editor for Code Club. Plain ES2017, no build step. */
(function () {
'use strict';

// ---------------------------------------------------------------- helpers
var $ = function (s, el) { return (el || document).querySelector(s); };
var $$ = function (s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); };
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function uid() { var a = new Uint8Array(8); crypto.getRandomValues(a); return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }
function ext(name) { var m = /\.([a-z0-9]+)$/i.exec(name || ''); return m ? m[1].toLowerCase() : ''; }
function ago(t) {
  if (!t) return '';
  var s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  var d = new Date(t); return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}
var ls = {
  get: function (k, d) { try { var v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
  del: function (k) { try { localStorage.removeItem(k); } catch (e) {} }
};
var toastTimer;
function toast(msg) { var t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.hidden = true; }, 2600); }

// ---------------------------------------------------------------- modal
var modalOnClose = null;
function modal(title, html, actions, opts) {
  opts = opts || {};
  $('#modalTitle').textContent = title;
  $('#modalBody').innerHTML = html;
  $('.modal').className = 'modal' + (opts.wide ? ' wide' : '');
  var box = $('#modalActions'); box.innerHTML = '';
  var close = function () { $('#modalBack').hidden = true; if (modalOnClose) { var f = modalOnClose; modalOnClose = null; f(); } };
  (actions || [{ label: 'Close' }]).forEach(function (a) {
    var b = document.createElement('button');
    b.className = 'btn ' + (a.cls || 'ghost'); b.textContent = a.label; b.type = 'button';
    b.onclick = function () { if (a.onClick) { var r = a.onClick(close, b); if (r === false) return; if (!a.keep) close(); } else close(); };
    if (a.primary) b.dataset.primary = '1';
    box.appendChild(b);
  });
  modalOnClose = opts.onClose || null;
  $('#modalBack').hidden = false;
  var first = $('#modalBody input:not([type=checkbox]):not([type=color]), #modalBody textarea');
  setTimeout(function () { (first || box.lastChild).focus(); }, 30);
  return { close: close, body: $('#modalBody') };
}
$('#modalBack').addEventListener('mousedown', function (e) { if (e.target.id === 'modalBack') $('#modalActions button:first-child').click(); });
$('#modalBody').addEventListener('keydown', function (e) {
  if (e.key === 'Enter' && e.target.tagName === 'INPUT') { var p = $('#modalActions [data-primary]'); if (p) { e.preventDefault(); p.click(); } }
});
function confirmBox(title, text, yes, onYes, danger) {
  modal(title, '<p>' + text + '</p>', [{ label: 'Cancel' }, { label: yes, cls: danger ? 'danger' : 'primary', primary: true, onClick: onYes }]);
}

// ---------------------------------------------------------------- themes
var THEMES = {
  midnight: { label: 'Midnight', bg: '#17151f', panel: '#1f1c2a', panel2: '#262236', line: '#34304a', ink: '#f1eefb', muted: '#a49fbf', accent: '#ff7a59', accentInk: '#1b1022', run: '#2fbf71', runInk: '#08180f', sel: '#3d3760', cursor: '#ffd166',
    't-kw': '#ff8fab', 't-str': '#9be37a', 't-num': '#ffd166', 't-com': '#7d7899', 't-def': '#7cc7ff', 't-var': '#f1eefb', 't-prop': '#c9b6ff', 't-tag': '#ff8fab', 't-attr': '#ffd166', 't-op': '#ffb38a', 't-builtin': '#7cf0d8' },
  daylight: { label: 'Daylight', bg: '#ffffff', panel: '#f4f2fa', panel2: '#ebe8f5', line: '#d9d5e8', ink: '#1d1a2b', muted: '#6b6685', accent: '#e2553a', accentInk: '#ffffff', run: '#1f9d5a', runInk: '#ffffff', sel: '#d8d2f5', cursor: '#e2553a',
    't-kw': '#c2185b', 't-str': '#2e7d32', 't-num': '#b35c00', 't-com': '#8d88a3', 't-def': '#1565c0', 't-var': '#1d1a2b', 't-prop': '#6a1b9a', 't-tag': '#c2185b', 't-attr': '#b35c00', 't-op': '#d84315', 't-builtin': '#00838f' },
  bubblegum: { label: 'Bubblegum', bg: '#fff5fa', panel: '#ffe4f1', panel2: '#ffd3e8', line: '#f5b8d5', ink: '#3b1030', muted: '#9a5a80', accent: '#8e44ff', accentInk: '#ffffff', run: '#00a884', runInk: '#ffffff', sel: '#ffc2df', cursor: '#8e44ff',
    't-kw': '#d6007a', 't-str': '#00897b', 't-num': '#8e44ff', 't-com': '#c290ad', 't-def': '#2b59c3', 't-var': '#3b1030', 't-prop': '#a0006b', 't-tag': '#d6007a', 't-attr': '#8e44ff', 't-op': '#ff6f00', 't-builtin': '#00897b' },
  forest: { label: 'Forest', bg: '#12201a', panel: '#172a21', panel2: '#1e3529', line: '#2b4a3a', ink: '#e6f2ea', muted: '#93b3a1', accent: '#f2c94c', accentInk: '#1a1400', run: '#4cd07d', runInk: '#06140b', sel: '#2d5240', cursor: '#f2c94c',
    't-kw': '#f2994a', 't-str': '#b8e986', 't-num': '#f2c94c', 't-com': '#6f8f7d', 't-def': '#6fcf97', 't-var': '#e6f2ea', 't-prop': '#a3d9b1', 't-tag': '#f2994a', 't-attr': '#f2c94c', 't-op': '#eb5757', 't-builtin': '#56ccf2' },
  ocean: { label: 'Deep sea', bg: '#0b1d2e', panel: '#10263b', panel2: '#163049', line: '#234563', ink: '#e3f1ff', muted: '#8db0cf', accent: '#29d3c3', accentInk: '#021816', run: '#4ade80', runInk: '#04140a', sel: '#1d4466', cursor: '#ffcf5c',
    't-kw': '#ff7eb6', 't-str': '#a5e075', 't-num': '#ffcf5c', 't-com': '#5f84a6', 't-def': '#5ac8fa', 't-var': '#e3f1ff', 't-prop': '#b39dff', 't-tag': '#ff7eb6', 't-attr': '#ffcf5c', 't-op': '#ff9e64', 't-builtin': '#29d3c3' },
  contrast: { label: 'High contrast', bg: '#000000', panel: '#0a0a0a', panel2: '#1c1c1c', line: '#777777', ink: '#ffffff', muted: '#dddddd', accent: '#ffff00', accentInk: '#000000', run: '#00ff66', runInk: '#000000', sel: '#444444', cursor: '#ffff00',
    't-kw': '#ff5cff', 't-str': '#00ff66', 't-num': '#ffff00', 't-com': '#b0b0b0', 't-def': '#00e5ff', 't-var': '#ffffff', 't-prop': '#ffb000', 't-tag': '#ff5cff', 't-attr': '#ffff00', 't-op': '#ff8c00', 't-builtin': '#00e5ff' }
};
var PICKERS = [['bg', 'Background'], ['panel', 'Panels'], ['ink', 'Text'], ['accent', 'Highlight'], ['run', 'Run button'], ['cursor', 'Cursor'],
  ['t-kw', 'Keywords'], ['t-str', 'Strings'], ['t-num', 'Numbers'], ['t-com', 'Comments'], ['t-def', 'Names'], ['t-prop', 'Properties'],
  ['t-tag', 'HTML tags'], ['t-attr', 'Attributes'], ['t-op', 'Operators'], ['t-builtin', 'Built-ins']];
function hex2rgb(h) { h = h.replace('#', ''); if (h.length === 3) h = h.replace(/./g, '$&$&'); var n = parseInt(h, 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
function mix(a, b, t) { var x = hex2rgb(a), y = hex2rgb(b); return '#' + x.map(function (v, i) { return ('0' + Math.round(v + (y[i] - v) * t).toString(16)).slice(-2); }).join(''); }
function inkFor(bg) { var c = hex2rgb(bg); return (c[0] * 299 + c[1] * 587 + c[2] * 114) / 1000 > 150 ? '#111111' : '#ffffff'; }
function fullCustom(c) {
  var base = THEMES[c.base] || THEMES.midnight;
  var t = Object.assign({}, base, c);
  t.panel2 = mix(t.panel, t.ink, 0.06); t.line = mix(t.panel, t.ink, 0.16); t.muted = mix(t.ink, t.bg, 0.38);
  t.sel = mix(t.bg, t.accent, 0.3); t['t-var'] = t.ink; t.accentInk = inkFor(t.accent); t.runInk = inkFor(t.run);
  return t;
}
var settings = Object.assign({ theme: 'midnight', custom: null, fs: 15, outW: null }, ls.get('spark.settings', {}));
function currentTheme() { return settings.theme === 'custom' && settings.custom ? fullCustom(settings.custom) : (THEMES[settings.theme] || THEMES.midnight); }
function applyTheme() {
  var t = currentTheme(), r = document.documentElement.style;
  Object.keys(t).forEach(function (k) { if (k !== 'label' && k !== 'base') r.setProperty('--' + k, t[k]); });
  r.setProperty('--fs', settings.fs + 'px');
  if (settings.outW) r.setProperty('--outW', settings.outW + 'px');
  if (cm) cm.refresh();
}
var settingsTimer;
function saveSettings() {
  ls.set('spark.settings', settings);
  clearTimeout(settingsTimer);
  if (server && token) settingsTimer = setTimeout(function () { api('PUT', 'settings', settings).catch(function () {}); }, 800);
}

// ---------------------------------------------------------------- libraries
// window.SPARK_CDN is set only by the practice copy hosted as a Claude artifact; self-hosted servers use local files.
var CDN = window.SPARK_CDN || null;
var LIBS = [
  { id: 'kaplay', name: 'KAPLAY', ver: '3001', file: 'vendor/libs/kaplay.js', size: '190 KB', desc: 'Make 2D games. Add objects built from components (sprite, pos, area, body), then react to keys and collisions.', detect: /\bkaplay\s*\(/ },
  { id: 'react', name: 'React', ver: '19.3', file: 'vendor/libs/react.js', size: '430 KB', desc: 'Build apps from components. Write JSX in .jsx files and import between files, like a real React project.', detect: /from\s+["']react(-dom)?(\/client)?["']|\bReact\.|\buseState\s*\(/ },
  { id: 'p5', name: 'p5.js', ver: '1.11.3', file: 'vendor/libs/p5.min.js', cdn: 'p5@1.11.3/lib/p5.min.js', size: '1 MB', desc: 'Draw, animate and make games on a canvas. Use setup() and draw().', detect: /\bcreateCanvas\s*\(|\bfunction\s+draw\s*\(/ },
  { id: 'three', name: 'three.js', ver: 'r160', file: 'vendor/libs/three.min.js', cdn: 'three@0.160.0/build/three.min.js', size: '650 KB', desc: '3D shapes, cameras and lights. Use THREE.Scene().', detect: /\bTHREE\./ },
  { id: 'matter', name: 'Matter.js', ver: '0.20', file: 'vendor/libs/matter.min.js', cdn: 'matter-js@0.20.0/build/matter.min.js', size: '80 KB', desc: '2D physics: gravity, bouncing and crashing things. Use Matter.Engine.', detect: /\bMatter\./ },
  { id: 'confetti', name: 'Confetti', ver: '1.9', file: 'vendor/libs/confetti.browser.js', cdn: 'canvas-confetti@1.9.3/dist/confetti.browser.js', size: '10 KB', desc: 'Throw confetti! Call confetti().', detect: /\bconfetti\s*\(/ },
  { id: 'anime', name: 'anime.js', ver: '3.2', file: 'vendor/libs/anime.min.js', cdn: 'animejs@3.2.2/lib/anime.min.js', size: '17 KB', desc: 'Smooth animations for anything on the page. Use anime({...}).', detect: /\banime\s*\(/ }
];
var libCache = {};
function usesReact() { return !!project && project.kind !== 'python' && project.libs.indexOf('react') >= 0; }
function isJsx(name) { var e = ext(name); return e === 'jsx' || (usesReact() && (e === 'js' || e === 'mjs')); }
var sucraseLoading = null;
function ensureSucrase() {
  if (window.sucrase) return Promise.resolve();
  if (!sucraseLoading) sucraseLoading = loadScript('vendor/sucrase.min.js').catch(function (e) { sucraseLoading = null; throw e; });
  return sucraseLoading;
}
function loadLib(id) {
  var lib = LIBS.filter(function (l) { return l.id === id; })[0];
  if (!lib) return Promise.resolve(null);
  if (CDN) return Promise.resolve({ id: id, name: lib.name, src: CDN + lib.cdn });
  if (!libCache[id]) {
    libCache[id] = fetch(lib.file).then(function (r) { if (!r.ok) throw new Error('Could not load ' + lib.name); return r.text(); })
      .then(function (text) { return { id: id, name: lib.name, text: text }; })
      .catch(function (e) { delete libCache[id]; throw e; });
  }
  return libCache[id];
}

// ---------------------------------------------------------------- server + stores
var server = null; // health info when a club server is present
var token = ls.get('spark.token', null);
var me = ls.get('spark.me', null);
function api(method, path, body) {
  var headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  return fetch('api/' + path, { method: method, headers: headers, body: body ? JSON.stringify(body) : undefined }).then(function (r) {
    return r.json().catch(function () { return {}; }).then(function (data) {
      if (!r.ok) { var e = new Error(data.error || ('Error ' + r.status)); e.status = r.status; throw e; }
      return data;
    });
  });
}
function detectServer() {
  if (window.SPARK_SERVER === false) return Promise.resolve(null); // static deploy: practice mode only
  var ctl = window.AbortController ? new AbortController() : null;
  var t = setTimeout(function () { if (ctl) ctl.abort(); }, 6000);
  return fetch('api/health', { signal: ctl ? ctl.signal : undefined, cache: 'no-store' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) { clearTimeout(t); return j && j.ok ? j : null; })
    .catch(function () { clearTimeout(t); return null; });
}
var memoryProjects = {};
var LocalStore = {
  kind: 'local',
  all: function () { var a = ls.get('spark.projects', null); return a || memoryProjects; },
  put: function (all) { if (!ls.set('spark.projects', all)) { memoryProjects = all; if (ls.get('spark.projects', null)) throw Object.assign(new Error('This browser is full. Save your project to a file.'), { status: 507 }); } },
  list: function () { var a = this.all(); return Promise.resolve(Object.keys(a).map(function (k) { return a[k]; }).sort(function (x, y) { return y.updated - x.updated; })); },
  get: function (id) { var p = this.all()[id]; return p ? Promise.resolve(JSON.parse(JSON.stringify(p))) : Promise.reject(new Error('Project not found')); },
  create: function (p) { var a = this.all(); p = JSON.parse(JSON.stringify(p)); p.id = uid(); p.created = p.updated = Date.now(); a[p.id] = p; this.put(a); return Promise.resolve(p); },
  save: function (p) { var a = this.all(); p.updated = Date.now(); a[p.id] = JSON.parse(JSON.stringify(p)); this.put(a); return Promise.resolve({ updated: p.updated }); },
  remove: function (id) { var a = this.all(); delete a[id]; this.put(a); return Promise.resolve(); }
};
var ServerStore = {
  kind: 'server',
  list: function () { return api('GET', 'projects').then(function (r) { return r.projects; }); },
  get: function (id) { return api('GET', 'projects/' + id); },
  create: function (p) { return api('POST', 'projects', strip(p)); },
  save: function (p) { return api('PUT', 'projects/' + p.id, strip(p)); },
  remove: function (id) { return api('DELETE', 'projects/' + id); },
  share: function (id) { return api('POST', 'projects/' + id + '/share'); },
  unshare: function (id) { return api('DELETE', 'projects/' + id + '/share'); }
};
function strip(p) { return { name: p.name, kind: p.kind, libs: p.libs, files: p.files }; }
function store() { return server && token ? ServerStore : LocalStore; }

// ---------------------------------------------------------------- starters
var STARTERS = {
  web: { name: 'My web page', kind: 'web', libs: [], files: [
    { name: 'index.html', content: '<!DOCTYPE html>\n<html>\n  <head>\n    <title>My web page</title>\n    <link rel="stylesheet" href="style.css">\n  </head>\n  <body>\n    <h1>Hello, world!</h1>\n    <p>Change this text, then press Run.</p>\n    <button id="btn">Click me</button>\n\n    <script src="script.js"></script>\n  </body>\n</html>\n' },
    { name: 'style.css', content: 'body {\n  font-family: "Segoe UI", sans-serif;\n  background: #fff8e7;\n  color: #222;\n  padding: 20px;\n}\n\nh1 {\n  color: #e2553a;\n}\n\nbutton {\n  font-size: 18px;\n  padding: 10px 20px;\n  border-radius: 10px;\n  border: none;\n  background: #2fbf71;\n  color: white;\n  cursor: pointer;\n}\n' },
    { name: 'script.js', content: 'const btn = document.getElementById("btn");\nlet clicks = 0;\n\nbtn.addEventListener("click", function () {\n  clicks = clicks + 1;\n  console.log("You clicked", clicks, "times");\n});\n' }] },
  p5: { name: 'My p5 sketch', kind: 'web', libs: ['p5'], files: [
    { name: 'index.html', content: '<!DOCTYPE html>\n<html>\n  <head>\n    <link rel="stylesheet" href="style.css">\n  </head>\n  <body>\n    <script src="sketch.js"></script>\n  </body>\n</html>\n' },
    { name: 'sketch.js', content: 'let x = 200;\nlet speed = 3;\n\nfunction setup() {\n  createCanvas(400, 400);\n}\n\nfunction draw() {\n  background(30, 30, 60);\n  fill(255, 120, 90);\n  noStroke();\n  circle(x, height / 2, 60);\n\n  x = x + speed;\n  if (x > width - 30 || x < 30) {\n    speed = -speed;\n  }\n}\n\nfunction mousePressed() {\n  console.log("You clicked at", mouseX, mouseY);\n}\n' },
    { name: 'style.css', content: 'body {\n  margin: 0;\n  display: flex;\n  justify-content: center;\n  align-items: center;\n  min-height: 100vh;\n  background: #111;\n}\n' }] },
  react: { name: 'My React app', kind: 'web', libs: ['react'], files: [
    { name: 'index.html', content: '<!DOCTYPE html>\n<html>\n  <head>\n    <title>My React app</title>\n    <link rel="stylesheet" href="style.css">\n  </head>\n  <body>\n    <div id="root"></div>\n    <script src="main.jsx"></script>\n  </body>\n</html>\n' },
    { name: 'main.jsx', content: 'import { createRoot } from "react-dom/client";\nimport App from "./App.jsx";\n\n// Draw the App component inside <div id="root">\ncreateRoot(document.getElementById("root")).render(<App />);\n' },
    { name: 'App.jsx', content: 'import { useState } from "react";\n\nexport default function App() {\n  const [count, setCount] = useState(0);\n\n  return (\n    <main>\n      <h1>Hello, React!</h1>\n      <button onClick={() => setCount(count + 1)}>\n        Clicked {count} times\n      </button>\n    </main>\n  );\n}\n' },
    { name: 'style.css', content: 'body {\n  font-family: "Segoe UI", sans-serif;\n  background: #f4f1ff;\n  color: #222;\n  padding: 24px;\n}\n\nbutton {\n  font-size: 18px;\n  padding: 10px 20px;\n  border: none;\n  border-radius: 10px;\n  background: #6c4cff;\n  color: white;\n  cursor: pointer;\n}\n' }] },
  kaplay: { name: 'My KAPLAY game', kind: 'web', libs: ['kaplay'], files: [
    { name: 'index.html', content: '<!DOCTYPE html>\n<html>\n  <head>\n    <title>My game</title>\n    <link rel="stylesheet" href="style.css">\n  </head>\n  <body>\n    <script src="game.js"></script>\n  </body>\n</html>\n' },
    { name: 'game.js', content: '// Start the game\nkaplay({ width: 640, height: 400, background: "#1e1e3c", letterbox: true });\nloadBean();\n\n// A game object is built from components\nconst bean = add([\n  sprite("bean"),\n  pos(320, 200),\n  anchor("center"),\n  area(),\n]);\n\n// Move with the arrow keys\nconst SPEED = 240;\nonKeyDown("left", () => bean.move(-SPEED, 0));\nonKeyDown("right", () => bean.move(SPEED, 0));\nonKeyDown("up", () => bean.move(0, -SPEED));\nonKeyDown("down", () => bean.move(0, SPEED));\n\nbean.onClick(() => debug.log("Hi!"));\n' },
    { name: 'style.css', content: 'html, body {\n  margin: 0;\n  height: 100%;\n  background: #111;\n  overflow: hidden;\n}\n' }] },
  python: { name: 'My Python program', kind: 'python', libs: [], files: [
    { name: 'main.py', content: '# Your first Python program\nname = input("What\'s your name? ")\nprint("Hello, " + name + "!")\n\nfor i in range(1, 6):\n    print(i, "x 7 =", i * 7)\n' }] },
  turtle: { name: 'Turtle drawing', kind: 'python', libs: [], files: [
    { name: 'main.py', content: 'import turtle\n\nt = turtle.Turtle()\nt.speed(0)\ncolours = ["red", "orange", "gold", "green", "blue", "purple"]\n\nfor i in range(36):\n    t.color(colours[i % 6])\n    t.forward(150)\n    t.left(170)\n' }] }
};
var STARTER_CARDS = [
  { id: 'web', title: 'Web page', sub: 'HTML, CSS and JavaScript', art: '<svg class="art" viewBox="0 0 200 96" preserveAspectRatio="xMidYMid slice"><rect width="200" height="96" fill="var(--panel2)"/><rect x="40" y="16" width="120" height="70" rx="8" fill="var(--bg)" stroke="var(--line)"/><circle cx="52" cy="26" r="3" fill="var(--accent)"/><circle cx="62" cy="26" r="3" fill="var(--cursor)"/><circle cx="72" cy="26" r="3" fill="var(--run)"/><rect x="52" y="40" width="70" height="8" rx="4" fill="var(--t-kw)"/><rect x="52" y="54" width="96" height="6" rx="3" fill="var(--muted)" opacity=".5"/><rect x="52" y="66" width="44" height="12" rx="6" fill="var(--run)"/></svg>' },
  { id: 'react', title: 'React app', sub: 'Components, JSX and state', art: '<svg class="art" viewBox="0 0 200 96" preserveAspectRatio="xMidYMid slice"><rect width="200" height="96" fill="#2a2150"/><rect x="28" y="14" width="144" height="68" rx="10" fill="#3b2f73"/><rect x="40" y="26" width="56" height="44" rx="8" fill="#6c4cff"/><rect x="104" y="26" width="56" height="20" rx="6" fill="#9b87ff"/><rect x="104" y="50" width="56" height="20" rx="6" fill="#c7bbff"/><text x="68" y="54" text-anchor="middle" font-family="Consolas,monospace" font-size="14" fill="#fff">&lt;/&gt;</text></svg>' },
  { id: 'kaplay', title: 'KAPLAY game', sub: 'Make a 2D game', art: '<svg class="art" viewBox="0 0 200 96" preserveAspectRatio="xMidYMid slice"><rect width="200" height="96" fill="#1e1e3c"/><rect x="0" y="74" width="200" height="22" fill="#3c7a4e"/><rect x="130" y="50" width="18" height="24" rx="3" fill="#7ad08f"/><rect x="164" y="40" width="18" height="34" rx="3" fill="#7ad08f"/><ellipse cx="60" cy="46" rx="18" ry="16" fill="#ffd166"/><circle cx="54" cy="42" r="3" fill="#1e1e3c"/><circle cx="66" cy="42" r="3" fill="#1e1e3c"/><path d="M53 52q7 6 14 0" stroke="#1e1e3c" stroke-width="2.5" fill="none" stroke-linecap="round"/><path d="M40 70q20-14 40 0" stroke="#ffd166" stroke-width="2" fill="none" stroke-dasharray="3 4" opacity=".6"/></svg>' },
  { id: 'p5', title: 'p5.js sketch', sub: 'Drawing, animation and games', art: '<svg class="art" viewBox="0 0 200 96" preserveAspectRatio="xMidYMid slice"><rect width="200" height="96" fill="#1e1e3c"/><circle cx="70" cy="50" r="26" fill="#ff785a"/><circle cx="120" cy="38" r="16" fill="#ffd166" opacity=".9"/><circle cx="150" cy="64" r="11" fill="#7cc7ff"/><circle cx="42" cy="74" r="6" fill="#9be37a"/></svg>' },
  { id: 'python', title: 'Python', sub: 'Print, input, loops', art: '<svg class="art" viewBox="0 0 200 96" preserveAspectRatio="xMidYMid slice"><rect width="200" height="96" fill="var(--bg)"/><text x="24" y="42" font-family="Consolas,monospace" font-size="18" fill="var(--t-builtin)">print(<tspan fill="var(--t-str)">"hi!"</tspan>)</text><text x="24" y="70" font-family="Consolas,monospace" font-size="16" fill="var(--muted)">&gt;&gt;&gt; hi!</text></svg>' },
  { id: 'turtle', title: 'Python turtle', sub: 'Draw with code', art: '<svg class="art" viewBox="0 0 200 96" preserveAspectRatio="xMidYMid slice"><rect width="200" height="96" fill="#ffffff"/><g fill="none" stroke-width="2"><path d="M100 10 112 40 146 40 118 58 128 88 100 70 72 88 82 58 54 40 88 40z" stroke="#e2553a"/><path d="M100 22 108 42 130 42 112 54 118 74 100 62 82 74 88 54 70 42 92 42z" stroke="#1f9d5a"/></g></svg>' }
];

// ---------------------------------------------------------------- state
var project = null;     // the open project
var readOnly = false;   // viewing someone's shared project
var sharedFrom = null;  // {owner}
var current = null;     // current file name
var docs = {};          // file name -> CodeMirror.Doc
var cm = null;
var dirty = false, saveTimer = null, draftTimer = null;
var errMarks = [];

// ---------------------------------------------------------------- views
function show(view) {
  $('#home').hidden = view !== 'home';
  $('#ide').hidden = view !== 'ide';
  $('#ideActions').hidden = view !== 'ide';
  $('#projTitleWrap').hidden = view !== 'ide';
  if (view === 'ide' && cm) setTimeout(function () { cm.refresh(); }, 0);
}
function setBanner(html) {
  var b = $('#banner');
  b.innerHTML = html || ''; b.hidden = !html;
  document.body.classList.toggle('with-banner', !!html);
}
function refreshBanner() {
  if (readOnly) return setBanner('');
  if (!server) return setBanner('<span><b>Heads up:</b> your work saves in this browser only. Library computers wipe it when you log off, so keep a copy before you go.</span>' + (project ? '<button class="btn primary" style="height:32px" data-keep>Keep a copy</button>' : ''));
  if (!token) return setBanner('<span><b>Not logged in:</b> your work will be lost when this computer logs off.</span><button class="btn primary" style="height:32px" data-login>Log in to save</button>');
  setBanner('');
}
$('#banner').addEventListener('click', function (e) { if (e.target.closest('[data-login]')) openLogin(); if (e.target.closest('[data-keep]')) exportProject(); });

function renderAccount() {
  var b = $('#accountBtn');
  b.hidden = !server;
  if (!server) return;
  b.textContent = token && me ? me : 'Log in';
}

function goHome() {
  flushSave();
  stopRun();
  project = null; readOnly = false; sharedFrom = null;
  if (location.search) history.replaceState(null, '', location.pathname);
  show('home'); refreshBanner(); renderHome();
}
$('#homeBtn').onclick = goHome;

function renderHome() {
  $('#hello').textContent = token && me ? 'Hi ' + me + '! Make something' : 'Make something';
  $('#starters').innerHTML = STARTER_CARDS.map(function (c) {
    return '<button class="card" data-starter="' + c.id + '">' + c.art + '<span class="txt"><b>' + esc(c.title) + '</b><small>' + esc(c.sub) + '</small></span></button>';
  }).join('');
  renderTutorials();
  var list = $('#projectList');
  list.innerHTML = '<div class="empty">Loading…</div>';
  store().list().then(function (items) {
    var html = '';
    if (server && !token) html += '<div class="empty" style="grid-column:1/-1">Log in to see the projects you saved last time. <button class="btn primary" style="height:34px;margin-left:8px" data-login>Log in</button> <button class="btn" style="height:34px" data-signup>Make an account</button></div>';
    if (!items.length && !(server && !token)) html += '<div class="empty" style="grid-column:1/-1">No projects yet. Pick one of the starters above.</div>';
    html += items.map(function (p) {
      return '<div class="prow"><button class="open" data-open="' + esc(p.id) + '"><b>' + esc(p.name) + '</b><small>' + ago(p.updated) + (p.shareId ? ' · shared' : '') + '</small></button>' +
        '<span class="pill">' + (p.lesson ? 'Tutorial' : p.kind === 'python' ? 'Python' : (p.libs && p.libs.indexOf('react') >= 0 ? 'React' : p.libs && p.libs.indexOf('kaplay') >= 0 ? 'KAPLAY' : p.libs && p.libs.indexOf('p5') >= 0 ? 'p5.js' : 'Web')) + '</span>' +
        '<button class="icon" title="Delete" data-del="' + esc(p.id) + '" data-name="' + esc(p.name) + '">✕</button></div>';
    }).join('');
    list.innerHTML = html;
  }).catch(function (e) {
    if (e.status === 401) { logoutLocal(); renderHome(); return; }
    list.innerHTML = '<div class="empty">Couldn’t load your projects: ' + esc(e.message) + '</div>';
  });
}
$('#home').addEventListener('click', function (e) {
  var t;
  if ((t = e.target.closest('[data-starter]'))) return newFromStarter(t.dataset.starter);
  if ((t = e.target.closest('[data-lesson]'))) return startLesson(t.dataset.lesson);
  if ((t = e.target.closest('[data-open]'))) return openProject(t.dataset.open);
  if ((t = e.target.closest('[data-del]'))) {
    var id = t.dataset.del;
    return confirmBox('Delete project?', 'This deletes <b>' + esc(t.dataset.name) + '</b> for good.', 'Delete', function () { store().remove(id).then(renderHome).catch(function (er) { toast(er.message); }); }, true);
  }
  if (e.target.closest('[data-login]')) return openLogin();
  if (e.target.closest('[data-signup]')) return openLogin('signup');
});

function newFromStarter(id) {
  var s = JSON.parse(JSON.stringify(STARTERS[id]));
  store().create(s).then(function (p) { openLoaded(p); }).catch(function (e) { toast(e.message); });
}
function openProject(id) {
  store().get(id).then(function (p) {
    var d = ls.get('spark.draft', null);
    if (d && d.id === p.id && d.at > (p.updated || 0) + 1000) { p = d.project; setTimeout(function () { markDirty(); toast('Got back changes that hadn’t saved yet'); }, 100); }
    openLoaded(p);
  }).catch(function (e) { toast(e.message); });
}

// ---------------------------------------------------------------- editor
function modeFor(name) {
  if (isJsx(name)) return 'jsx';
  return { html: 'htmlmixed', htm: 'htmlmixed', css: 'css', js: 'javascript', mjs: 'javascript', json: { name: 'javascript', json: true }, py: 'python', svg: 'xml', xml: 'xml' }[ext(name)] || 'text/plain';
}
var DOT = { html: '#ff7a59', htm: '#ff7a59', css: '#5ac8fa', js: '#ffd166', jsx: '#9b87ff', py: '#4ade80', json: '#c9b6ff', txt: '#a49fbf', md: '#a49fbf' };
function initEditor() {
  cm = CodeMirror($('#editorHost'), {
    theme: 'spark', lineNumbers: true, gutters: ['CodeMirror-lint-markers', 'CodeMirror-linenumbers'], autoCloseBrackets: true, autoCloseTags: true, matchBrackets: true, styleActiveLine: true,
    indentUnit: 2, tabSize: 2, indentWithTabs: false, lineWrapping: false, inputStyle: 'textarea', value: '',
    extraKeys: {
      'Ctrl-Enter': function () { run(); }, 'Cmd-Enter': function () { run(); },
      'Ctrl-S': function () { saveNow(true); }, 'Cmd-S': function () { saveNow(true); },
      'Ctrl-/': 'toggleComment', 'Cmd-/': 'toggleComment',
      Tab: function (c) { if (c.somethingSelected()) c.indentSelection('add'); else c.replaceSelection(new Array(c.getOption('indentUnit') + 1).join(' '), 'end'); },
      'Shift-Tab': 'indentLess'
    }
  });
}
function docFor(f) {
  if (!docs[f.name]) {
    var d = CodeMirror.Doc(f.content, modeFor(f.name));
    d.on('change', function () { f.content = d.getValue(); clearErrMarks(); markDirty(); });
    docs[f.name] = d;
  }
  return docs[f.name];
}
function fileByName(n) { return project && project.files.filter(function (f) { return f.name === n; })[0]; }

function openLoaded(p, opts) {
  opts = opts || {};
  stopRun();
  project = p; readOnly = !!opts.readOnly; sharedFrom = opts.sharedFrom || null;
  if (!project.libs) project.libs = [];
  docs = {}; dirty = false;
  $('#projName').value = project.name;
  $('#projName').readOnly = readOnly;
  var first = project.kind === 'python' ? (fileByName('main.py') || project.files[0]) : (project.files.filter(function (f) { return /\.(js|py)$/.test(f.name); })[0] || project.files[0]);
  setStatus(readOnly ? '' : 'Saved');
  show('ide');
  refreshBanner();
  $('#readonlyBar').hidden = !readOnly;
  if (readOnly) $('#readonlyBar').innerHTML = '<span>You’re looking at <b>' + esc(project.name) + '</b> by <b>' + esc(sharedFrom.owner) + '</b>. Make your own copy to change it.</span><button class="btn primary" id="remixBtn">Remix</button>';
  $('#newFileBtn').hidden = readOnly; $('#uploadLabel').hidden = readOnly;
  $('#shareBtn').hidden = readOnly || !server || (server && !server.sharing);
  var py = project.kind === 'python';
  $('#repl').hidden = py;
  resetStage();
  clearLog();
  sys(py ? 'Press Run to start your Python program.' : 'console.log messages show up here.');
  openFile(first ? first.name : null);
  renderLibsOn();
  renderLesson();
  if (project.libs.indexOf('p5') >= 0) loadP5Docs();
}
function renderFiles() {
  var ul = $('#fileList');
  ul.innerHTML = project.files.map(function (f) {
    var col = f.type === 'image' ? '#c9b6ff' : (DOT[ext(f.name)] || '#a49fbf');
    return '<li class="' + (f.name === current ? 'on' : '') + '"><button class="f" data-file="' + esc(f.name) + '"><span class="dot" style="background:' + col + '"></span>' + esc(f.name) + '</button>' +
      (readOnly ? '' : '<button class="icon" title="Rename" data-ren="' + esc(f.name) + '">✎</button><button class="icon" title="Delete" data-rm="' + esc(f.name) + '">✕</button>') + '</li>';
  }).join('');
}
$('#fileList').addEventListener('click', function (e) {
  var t;
  if ((t = e.target.closest('[data-file]'))) return openFile(t.dataset.file);
  if ((t = e.target.closest('[data-ren]'))) return renameFile(t.dataset.ren);
  if ((t = e.target.closest('[data-rm]'))) return removeFile(t.dataset.rm);
});
function openFile(name) {
  current = name;
  var f = fileByName(name);
  var host = $('#editorHost');
  var prev = $('.img-view', host); if (prev) prev.parentNode.removeChild(prev);
  if (f && f.type === 'image') {
    var v = document.createElement('div');
    v.className = 'img-view';
    v.style.cssText = 'position:absolute;inset:0;z-index:5;background:var(--bg);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:20px;text-align:center';
    v.innerHTML = '<img alt="" style="max-width:90%;max-height:60%;image-rendering:auto;background:repeating-conic-gradient(#ddd 0 25%,#fff 0 50%) 0 0/16px 16px;border-radius:8px">' +
      '<div style="color:var(--muted)">Use it in HTML: <code style="color:var(--t-str)">&lt;img src="' + esc(name) + '"&gt;</code><br>or in p5.js: <code style="color:var(--t-str)">loadImage("' + esc(name) + '")</code></div>';
    $('img', v).src = f.content;
    host.appendChild(v);
  } else if (f) {
    cm.swapDoc(docFor(f));
    var py = ext(name) === 'py';
    cm.setOption('indentUnit', py ? 4 : 2); cm.setOption('tabSize', py ? 4 : 2);
    cm.setOption('readOnly', readOnly);
    var lintable = /^(js|jsx|mjs|py|css|html|htm)$/.test(ext(name));
    cm.setOption('lint', lintable ? { getAnnotations: lintFor(name), delay: 450 } : false);
    if (py && !(window.Sk && Sk.compile)) ensureSkulpt(true).then(function () { if (current === name && cm.performLint) cm.performLint(); }).catch(function () {});
    setTimeout(function () { cm.refresh(); if (!readOnly) cm.focus(); }, 0);
  }
  renderFiles();
}
var NAME_RE = /^[A-Za-z0-9_\-][A-Za-z0-9_\-. ]{0,40}\.[A-Za-z0-9]{1,6}$/;
function checkName(n, except) {
  if (!NAME_RE.test(n)) return 'Use letters, numbers, - or _, and end with a type like .js';
  if (fileByName(n) && n !== except) return 'There’s already a file called that';
  return '';
}
$('#newFileBtn').onclick = function () {
  var py = project.kind === 'python';
  var m = modal('New file', '<label class="field">File name<input id="nfName" placeholder="' + (py ? 'helper.py' : 'about.html') + '"></label><p>' +
    (py ? 'Make a <b>.py</b> file and use it from main.py with <code>import</code>.' : 'End it with <b>.html</b>, <b>.css</b> or <b>.js</b>. Link CSS and JS files from your HTML.') + '</p><p class="err" id="nfErr"></p>',
    [{ label: 'Cancel' }, { label: 'Make file', cls: 'primary', primary: true, onClick: function () {
      var n = $('#nfName').value.trim(); var er = checkName(n);
      if (er) { $('#nfErr').textContent = er; return false; }
      project.files.push({ name: n, content: '', type: 'text' }); markDirty(); openFile(n);
    } }]);
};
function renameFile(old) {
  modal('Rename file', '<label class="field">New name<input id="rnName" value="' + esc(old) + '"></label><p class="err" id="rnErr"></p>',
    [{ label: 'Cancel' }, { label: 'Rename', cls: 'primary', primary: true, onClick: function () {
      var n = $('#rnName').value.trim(); if (n === old) return;
      var er = checkName(n, old); if (er) { $('#rnErr').textContent = er; return false; }
      var f = fileByName(old);
      if (docs[old]) { f.content = docs[old].getValue(); delete docs[old]; }
      f.name = n;
      if (current === old) current = n;
      markDirty(); openFile(current);
    } }]);
}
function removeFile(n) {
  if (project.files.length < 2) return toast('A project needs at least one file');
  confirmBox('Delete file?', 'Delete <b>' + esc(n) + '</b>?', 'Delete', function () {
    project.files = project.files.filter(function (f) { return f.name !== n; }); delete docs[n];
    markDirty(); if (current === n) openFile(project.files[0].name); else renderFiles();
  }, true);
}
$('#uploadInput').onchange = function (e) {
  Array.prototype.forEach.call(e.target.files, function (file) {
    if (file.size > 600 * 1024) { toast(file.name + ' is too big (600 KB max). Try a smaller image.'); return; }
    var r = new FileReader();
    r.onload = function () {
      var n = file.name.toLowerCase().replace(/[^a-z0-9_\-.]/g, '-').replace(/^-+/, '') || 'image.png';
      var base = n, i = 2; while (fileByName(n)) { n = base.replace(/(\.[a-z0-9]+)$/, '-' + i + '$1'); i++; }
      project.files.push({ name: n, content: r.result, type: 'image' }); markDirty(); openFile(n);
    };
    r.readAsDataURL(file);
  });
  e.target.value = '';
};
$('#projName').addEventListener('input', function () { if (readOnly) return; project.name = this.value || 'Untitled'; markDirty(); });

// ---------------------------------------------------------------- saving
function setStatus(t, bad) { var s = $('#saveStatus'); s.textContent = t; s.className = 'status' + (bad ? ' bad' : ''); }
function markDirty() {
  if (readOnly || !project) return;
  dirty = true; setStatus('Saving soon…');
  clearTimeout(draftTimer); draftTimer = setTimeout(function () { ls.set('spark.draft', { id: project.id, at: Date.now(), project: project }); }, 300);
  clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 1500);
}
function saveNow(manual) {
  clearTimeout(saveTimer);
  if (!project || readOnly) return Promise.resolve();
  if (!dirty) { if (manual) toast('All saved'); return Promise.resolve(); }
  dirty = false; setStatus('Saving…');
  var p = project;
  return store().save(p).then(function (r) {
    p.updated = r.updated || Date.now();
    ls.del('spark.draft');
    if (project === p && !dirty) setStatus(store().kind === 'local' ? (server ? 'Saved on this computer only' : 'Saved in this browser') : 'Saved');
    if (manual) toast('Saved');
  }).catch(function (e) {
    dirty = true;
    if (e.status === 401) { logoutLocal(); setStatus('Log in to save', true); openLogin(); return; }
    setStatus('Not saved yet. Trying again…', true);
    saveTimer = setTimeout(saveNow, 5000);
  });
}
function flushSave() { if (dirty) saveNow(); }
window.addEventListener('beforeunload', function (e) { if (dirty) { saveNow(); e.preventDefault(); e.returnValue = ''; } });

// ---------------------------------------------------------------- console
var logEl = $('#log');
var pending = [], flushQueued = false, lastLine = null;
function addLine(cls, text, extra) {
  if (cls === 'error' && settings.hideConsole) { hiddenErrors++; applyPanels(); }
  pending.push({ cls: cls, text: String(text), extra: extra });
  if (!flushQueued) { flushQueued = true; requestAnimationFrame(flushLog); }
}
function flushLog() {
  flushQueued = false;
  var atBottom = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 40;
  var batch = pending; pending = [];
  if (batch.length > 400) batch = batch.slice(-400);
  batch.forEach(function (it) {
    if (lastLine && lastLine.dataset.key === it.cls + '|' + it.text && !it.extra) {
      var c = $('.count', lastLine); var n = c ? +c.textContent + 1 : 2;
      if (!c) { c = document.createElement('span'); c.className = 'count'; lastLine.insertBefore(c, lastLine.firstChild); }
      c.textContent = n; return;
    }
    var d = document.createElement('div'); d.className = it.cls; d.dataset.key = it.cls + '|' + it.text;
    d.appendChild(document.createTextNode(it.text));
    if (it.extra && it.extra.loc) {
      var a = document.createElement('a'); a.href = '#'; a.textContent = '  ' + it.extra.loc.file + ' line ' + it.extra.loc.line;
      a.onclick = function (ev) { ev.preventDefault(); jumpTo(it.extra.loc.file, it.extra.loc.line); };
      d.appendChild(a);
    }
    if (it.extra && it.extra.hint) { var h = document.createElement('div'); h.className = 'sys'; h.style.cssText = 'padding:2px 0 0;border:0'; h.textContent = '💡 ' + it.extra.hint; d.appendChild(h); }
    if (it.extra && it.extra.button) { var b = document.createElement('button'); b.className = 'btn primary'; b.style.cssText = 'height:30px;margin-left:10px'; b.textContent = it.extra.button.label; b.onclick = it.extra.button.onClick; d.appendChild(b); }
    logEl.appendChild(d); lastLine = d;
  });
  while (logEl.childNodes.length > 1000) logEl.removeChild(logEl.firstChild);
  if (atBottom) logEl.scrollTop = logEl.scrollHeight;
}
function sys(t, extra) { addLine('sys', t, extra); }
function clearLog() { pending = []; logEl.innerHTML = ''; lastLine = null; pyLine = null; }
$('#clearBtn').onclick = clearLog;

var HINTS = [
  [/is not defined/, 'Check the spelling. Capital letters matter, and you need to make a variable (let x = …) before you use it.'],
  [/Cannot read propert(y|ies) of (null|undefined)/, 'Something is empty. If you used getElementById, check the id matches your HTML, and that your script is at the bottom of <body>.'],
  [/is not a function/, 'You called something with () that isn’t a function. Check the spelling, or turn on the right library.'],
  [/Unexpected token|Unexpected end of input|missing \)/, 'There’s a typing mistake: look for a missing bracket, quote or comma near that line.'],
  [/NameError/, 'Python doesn’t know that name. Check the spelling (capitals matter) and that you set it before using it.'],
  [/IndentationError|unindent|indent/i, 'Line up your spaces. Code inside if/for/def needs to be moved in by 4 spaces.'],
  [/can only concatenate str|cannot concatenate 'str'|unsupported operand type.*str/, 'You’re joining text and a number. Wrap the number in str(), like "Score: " + str(score).'],
  [/SyntaxError/, 'Python couldn’t read a line. Look for a missing colon : at the end of if/for/def, or a missing bracket or quote.'],
  [/TypeError: .* int\(\)|invalid literal for int/, 'int() needs a whole number written in text, like "42".'],
  [/maximum call stack|RecursionError/i, 'A function keeps calling itself forever.']
];
function hintFor(msg) { for (var i = 0; i < HINTS.length; i++) if (HINTS[i][0].test(msg)) return HINTS[i][1]; return null; }
function clearErrMarks() { errMarks.forEach(function (m) { try { m.doc.removeLineClass(m.line, 'background', 'err-line'); } catch (e) {} }); errMarks = []; }
function markError(file, line) {
  var f = fileByName(file); if (!f || f.type === 'image' || !line) return;
  var d = docFor(f); var l = Math.max(0, Math.min(d.lineCount() - 1, line - 1));
  d.addLineClass(l, 'background', 'err-line'); errMarks.push({ doc: d, line: l });
}
function jumpTo(file, line) {
  if (!fileByName(file)) return;
  openFile(file); var l = Math.max(0, line - 1);
  cm.setCursor({ line: l, ch: 0 }); cm.scrollIntoView({ line: l, ch: 0 }, 120); cm.focus();
}

// ---------------------------------------------------------------- code checker (underlines + friendly errors)
var OPEN = { '(': ')', '[': ']', '{': '}' }, CLOSE = { ')': '(', ']': '[', '}': '{' };
var BR_NAME = { '(': 'round bracket (', ')': 'round bracket )', '[': 'square bracket [', ']': 'square bracket ]', '{': 'curly bracket {', '}': 'curly bracket }' };
// Finds the first bracket or quote problem, skipping strings and comments. lang: js | py | css
function bracketCheck(text, lang) {
  var stack = [], line = 0, col = 0, i = 0, n = text.length, prev = '';
  function at(l, c) { return { line: l, ch: c }; }
  function step() { if (text[i] === '\n') { line++; col = 0; } else col++; i++; }
  while (i < n) {
    var c = text[i], c2 = text.substr(i, 2), c3 = text.substr(i, 3);
    // comments
    if ((lang === 'js' && c2 === '//') || (lang === 'py' && c === '#')) { while (i < n && text[i] !== '\n') step(); continue; }
    if ((lang === 'js' || lang === 'css') && c2 === '/*') {
      var sl = line, sc = col; step(); step();
      while (i < n && text.substr(i, 2) !== '*/') step();
      if (i >= n) return { from: at(sl, sc), to: at(sl, sc + 2), message: 'This comment /* is never closed. Add */ where the comment ends.' };
      step(); step(); continue;
    }
    // python triple-quoted strings
    if (lang === 'py' && (c3 === '"""' || c3 === "'''")) {
      var tl = line, tc = col; step(); step(); step();
      while (i < n && text.substr(i, 3) !== c3) { if (text[i] === '\\') step(); step(); }
      if (i >= n) return { from: at(tl, tc), to: at(tl, tc + 3), message: 'This ' + c3 + ' text is never closed. Add another ' + c3 + ' at the end.' };
      step(); step(); step(); prev = 'x'; continue;
    }
    // strings
    if (c === '"' || c === "'" || (lang === 'js' && c === '`')) {
      var ql = line, qc = col; step();
      while (i < n && text[i] !== c) {
        if (text[i] === '\\') { step(); if (i < n) step(); continue; }
        if (text[i] === '\n' && c !== '`') break;
        step();
      }
      if (i >= n || text[i] !== c) return { from: at(ql, qc), to: at(ql, qc + 1), message: 'This text is missing its closing ' + c + ' quote mark.' };
      step(); prev = 'x'; continue;
    }
    // js regex literal (best guess)
    if (lang === 'js' && c === '/' && /^$|[(,=:[!&|?{};+\-*%<>~^]$/.test(prev)) {
      var rl = line, save = i, sCol = col; step(); var inClass = false, ok = false;
      while (i < n && text[i] !== '\n') {
        if (text[i] === '\\') { step(); if (i < n) step(); continue; }
        if (text[i] === '[') inClass = true; else if (text[i] === ']') inClass = false;
        else if (text[i] === '/' && !inClass) { ok = true; break; }
        step();
      }
      if (ok) { step(); prev = 'x'; continue; }
      i = save; line = rl; col = sCol; step(); prev = '/'; continue;
    }
    if (OPEN[c]) stack.push({ ch: c, line: line, col: col });
    else if (CLOSE[c]) {
      var top = stack.pop();
      if (!top) return { from: at(line, col), to: at(line, col + 1), message: 'Extra ' + BR_NAME[c] + ' here. There is nothing for it to close.' };
      if (top.ch !== CLOSE[c]) return { from: at(line, col), to: at(line, col + 1), message: 'This ' + BR_NAME[c] + ' doesn’t match the ' + BR_NAME[top.ch] + ' on line ' + (top.line + 1) + '. Did you forget a ' + OPEN[top.ch] + ' ?' };
    }
    if (!/\s/.test(c)) prev = c;
    step();
  }
  if (stack.length) { var u = stack[stack.length - 1]; return { from: at(u.line, u.col), to: at(u.line, u.col + 1), message: 'This ' + BR_NAME[u.ch] + ' is never closed. Add a ' + OPEN[u.ch] + ' to close it.' }; }
  return null;
}
var JS_FRIENDLY = [
  [/^Expected corresponding JSX closing tag for <(.+)>/, 'This tag doesn’t match. The <$1> above needs a matching </$1>.'],
  [/^Unterminated JSX contents/, 'A JSX tag is never closed. Check every <tag> has a </tag>, or ends with />.'],
  [/^Adjacent JSX elements must be wrapped/, 'A component can only give back one outer element. Wrap these in <div>…</div> or <>…</>.'],
  [/^JSX attributes must only be assigned a non-empty expression/, 'Something is missing inside the { } here.'],
  [/^'import' and 'export' may appear only with 'sourceType: module'/, 'import and export only work in React projects. Turn on React in Libraries, or remove this line.'],
  [/^Unexpected token/, 'Something here doesn’t make sense to JavaScript. Look for a missing comma, bracket, quote or + sign just before this spot.'],
  [/^Unterminated string/, 'This text is missing its closing quote mark.'],
  [/^Unterminated template/, 'This `text` is missing its closing ` backtick.'],
  [/^Identifier '(.+)' has already been declared/, 'You already made a variable called $1. Use a different name, or drop the let/const to change the old one.'],
  [/^Unexpected keyword '(.+)'/, '“$1” can’t go here. Check the line above for something unfinished.'],
  [/^'return' outside of function/, 'return only works inside a function.'],
  [/^Assigning to rvalue/, 'You can only put a value into a variable. Did you mean == or === to compare?'],
  [/^Unexpected character/, 'There’s a character JavaScript doesn’t understand here. Check for odd quote marks pasted from somewhere else.'],
  [/^Invalid or unexpected token|^Unexpected string/, 'Something is missing before this text. Maybe a comma or + sign?']
];
function jsCheck(text, jsx) {
  if (!jsx) { var b = bracketCheck(text, 'js'); if (b) return b; }
  if (!window.acorn) return null;
  var parser = jsx && window.acornJsxParser ? window.acornJsxParser : acorn.Parser;
  try { parser.parse(text, { ecmaVersion: 'latest', sourceType: usesReact() ? 'module' : 'script', allowAwaitOutsideFunction: true, allowHashBang: true }); return null; }
  catch (e) {
    var raw = String(e.message).replace(/\s*\(\d+:\d+\)$/, '');
    var msg = raw;
    for (var k = 0; k < JS_FRIENDLY.length; k++) { var m = JS_FRIENDLY[k][0].exec(raw); if (m) { msg = JS_FRIENDLY[k][1].replace(/\$1/g, m[1] || ''); break; } }
    var l = e.loc ? e.loc.line - 1 : 0, ch = e.loc ? e.loc.column : 0;
    return { from: { line: l, ch: ch }, to: { line: l, ch: ch + 1 }, message: msg + (msg !== raw ? ' (' + raw + ')' : '') };
  }
}
function pyCheck(text, fname) {
  var b = bracketCheck(text, 'py'); if (b) return b;
  if (!(window.Sk && Sk.compile)) return null;
  try { if (!pyRunning) Sk.configure({ __future__: Sk.python3 }); Sk.compile(text, fname || 'main.py', 'exec', true); return null; }
  catch (e) {
    var line = 1;
    if (e.traceback && e.traceback.length) line = e.traceback[0].lineno || 1;
    else if (e.args && e.args.v && e.args.v.length > 2 && e.args.v[2]) line = Sk.ffi ? Sk.ffi.remapToJs(e.args.v[2]) : 1;
    var raw = e.toString ? e.toString() : String(e);
    var msg = raw.replace(/ on line \d+$/, '');
    var better = pyExplain(text.split('\n'), Math.max(0, (+line || 1) - 1));
    if (better) return better;
    if (/IndentationError|indent/i.test(raw)) msg = 'The spaces at the start of this line don’t line up. Code inside if/for/while/def needs 4 more spaces than the line above. (' + msg + ')';
    else if (/bad input|invalid syntax/.test(raw)) msg = 'Python can’t read this line. Look for a missing : at the end of if/for/while/def, or a missing quote, bracket or comma. (' + msg + ')';
    line = Math.max(0, (+line || 1) - 1);
    var lineText = text.split('\n')[line] || '';
    var start = lineText.length - lineText.replace(/^\s+/, '').length;
    return { from: { line: line, ch: start }, to: { line: line, ch: Math.max(start + 1, lineText.length) }, message: msg };
  }
}
var PY_BLOCK = /^\s*(if|elif|else|for|while|def|class|try|except|finally|with)\b/;
function indentOf(t) { return t.length - t.replace(/^[ \t]+/, '').length; }
function codePart(t) { return t.replace(/#.*$/, '').replace(/\s+$/, ''); }
// Turns Python's vague "bad input" into something a kid can act on, by looking at the line and the one before it.
function pyExplain(lines, L) {
  function mk(l, msg) { var t = lines[l] || ''; var st = indentOf(t); return { from: { line: l, ch: st }, to: { line: l, ch: Math.max(st + 1, t.length) }, message: msg }; }
  for (var l = Math.max(0, L - 1); l <= L && l < lines.length; l++) {
    var c = codePart(lines[l]);
    if (PY_BLOCK.test(c) && c.slice(-1) !== ':') return mk(l, 'Add a colon : at the end of this line. Lines starting with ' + c.trim().split(/[\s(:]/)[0] + ' need one.');
  }
  var p = L - 1; while (p >= 0 && !codePart(lines[p]).trim()) p--;
  if (p < 0) return null;
  var prev = codePart(lines[p]), cur = lines[L] || '';
  if (prev.slice(-1) === ':' && indentOf(cur) <= indentOf(lines[p])) return mk(L, 'This line needs moving in by 4 spaces, because the line above ends with a colon :');
  if (prev.slice(-1) !== ':' && indentOf(cur) > indentOf(lines[p])) return mk(L, 'This line has extra spaces at the start. Line it up with the line above.');
  return null;
}
// Checks <script> blocks inside an HTML file with the JavaScript checker.
function htmlCheck(text) {
  var re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, m;
  while ((m = re.exec(text))) {
    if (/\bsrc\s*=/i.test(m[1]) || (/\btype\s*=/i.test(m[1]) && !/javascript|module/i.test(m[1]))) continue;
    var start = m.index + m[0].indexOf('>') + 1;
    var before = text.slice(0, start), lineOff = before.split('\n').length - 1, colOff = start - (before.lastIndexOf('\n') + 1);
    var r = jsCheck(m[2]);
    if (r) {
      [r.from, r.to].forEach(function (pos) { if (pos.line === 0) pos.ch += colOff; pos.line += lineOff; });
      r.message = 'In a <script> tag: ' + r.message; return r;
    }
  }
  return null;
}
function checkFile(f) {
  if (f.type === 'image') return null;
  var e = ext(f.name);
  if (e === 'js' || e === 'mjs' || e === 'jsx') return jsCheck(f.content, isJsx(f.name));
  if (e === 'py') return pyCheck(f.content, f.name);
  if (e === 'html' || e === 'htm') return htmlCheck(f.content);
  if (e === 'css') return bracketCheck(f.content.replace(/url\([^)]*\)/g, function (s) { return s.replace(/[^\n]/g, ' '); }), 'css');
  return null;
}
function lintFor(name) {
  return function (text) {
    var f = { name: name, content: text }, r = checkFile(f);
    return r ? [{ from: CodeMirror.Pos(r.from.line, r.from.ch), to: CodeMirror.Pos(r.to.line, r.to.ch), message: r.message, severity: 'error' }] : [];
  };
}
// Checks files before a run. Reports problems in the console. Returns names of files with errors.
function precheck(files) {
  var bad = [];
  files.forEach(function (f) {
    var r = checkFile(f); if (!r) return;
    bad.push(f.name); markError(f.name, r.from.line + 1);
    addLine('error', 'Mistake in ' + f.name + ': ' + r.message, { loc: { file: f.name, line: r.from.line + 1 } });
  });
  return bad;
}

// ---------------------------------------------------------------- running: web
var frame = null, runId = 0, running = false, syntaxBad = [];
function resetStage(msg) {
  var st = $('#stage');
  $$('iframe,.turtle,.exit-full', st).forEach(function (n) { n.parentNode.removeChild(n); });
  frame = null;
  var py = project && project.kind === 'python';
  st.className = 'stage' + (py ? ' py' : '');
  $('#outTitle').textContent = py ? 'Drawing' : 'Preview';
  $('#stageEmpty').hidden = false;
  $('#stageEmpty').innerHTML = '<span>' + (msg || (py ? 'Your turtle drawings appear here.<br>Text output goes in the console below.' : 'Press <b>Run</b> to see your code go.')) + '</span>';
}
function stopRun() {
  runId++;
  if (pyRunning) { pyStop = true; if (pyAsk) { var r = pyAsk.reject; pyAsk = null; endAsk(); r(new Error('__stopped__')); } }
  if (frame) { resetStage('Stopped. Press <b>Run</b> to start again.'); }
  running = false;
}
$('#stopBtn').onclick = function () { stopRun(); if (project && project.kind === 'python') sys('Stopped.'); };
$('#runBtn').onclick = function () { run(); };
document.addEventListener('keydown', function (e) {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !$('#ide').hidden) { e.preventDefault(); run(); }
  if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S') && !$('#ide').hidden) { e.preventDefault(); saveNow(true); }
  if (e.key === 'Escape') { if (!$('#modalBack').hidden) $('#modalActions button:first-child').click(); else if ($('#stage').classList.contains('full') && !fsEl()) setFullUI(false); $('#moreMenu').hidden = true; }
});

function run(entry) {
  if (!project) return;
  flushSave();
  clearErrMarks();
  if (project.kind === 'python') return runPython();
  return runWeb(entry);
}

function safeScript(s) { return String(s).replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--'); }
function bridge(RID) {
  var P = window.parent;
  function send(type, args, extra) { try { P.postMessage({ __spark: RID, type: type, args: args, extra: extra || null }, '*'); } catch (e) {} }
  function fmt(v, d, seen) {
    d = d || 0; seen = seen || [];
    var t = typeof v;
    if (v === null) return 'null';
    if (t === 'undefined') return 'undefined';
    if (t === 'string') return d ? JSON.stringify(v) : v;
    if (t === 'number' || t === 'boolean' || t === 'bigint') return String(v);
    if (t === 'symbol') return v.toString();
    if (t === 'function') return 'ƒ ' + (v.name || 'anonymous') + '()';
    if (v instanceof Error) return v.name + ': ' + v.message;
    if (typeof Element !== 'undefined' && v instanceof Element) return '<' + v.tagName.toLowerCase() + (v.id ? ' id="' + v.id + '"' : '') + (typeof v.className === 'string' && v.className ? ' class="' + v.className + '"' : '') + '>';
    if (seen.indexOf(v) >= 0) return '[circular]';
    if (d > 2) return Array.isArray(v) ? '[…]' : '{…}';
    seen = seen.concat([v]);
    try {
      if (Array.isArray(v)) { var a = v.slice(0, 50).map(function (x) { return fmt(x, d + 1, seen); }); if (v.length > 50) a.push('… ' + (v.length - 50) + ' more'); return '[' + a.join(', ') + ']'; }
      var keys = Object.keys(v);
      var cn = v.constructor && v.constructor.name && v.constructor.name !== 'Object' ? v.constructor.name + ' ' : '';
      var parts = keys.slice(0, 30).map(function (k) { return k + ': ' + fmt(v[k], d + 1, seen); });
      if (keys.length > 30) parts.push('…');
      return cn + '{' + parts.join(', ') + '}';
    } catch (e) { return String(v); }
  }
  ['log', 'info', 'warn', 'error', 'debug'].forEach(function (m) {
    var orig = console[m];
    console[m] = function () { send(m, [].slice.call(arguments).map(function (x) { return fmt(x); })); if (orig) try { orig.apply(console, arguments); } catch (e) {} };
  });
  console.table = console.log;
  console.clear = function () { send('clear', []); };
  window.addEventListener('error', function (e) {
    var tg = e.target;
    if (tg && tg !== window && (tg.src || tg.href)) { send('error', ['Could not load ' + (tg.src || tg.href) + '. It might be missing, mistyped or blocked.']); return; }
    send('error', [e.message || 'Error'], { file: e.filename, line: e.lineno, stack: e.error && e.error.stack ? String(e.error.stack) : '' });
  }, true);
  window.addEventListener('unhandledrejection', function (e) { var r = e.reason; send('error', ['Uncaught (in promise) ' + (r && r.message ? r.name + ': ' + r.message : fmt(r))], { stack: r && r.stack ? String(r.stack) : '' }); });
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null; if (!a) return;
    var h = a.getAttribute('href'); if (!h || h.charAt(0) === '#') return;
    e.preventDefault();
    if (/^(https?:)?\/\//i.test(h)) send('ext', [a.href]); else send('nav', [h.replace(/^\.\//, '')]);
  }, true);
  window.addEventListener('message', function (e) {
    if (e.source !== P || !e.data || e.data.__sparkEval !== RID) return;
    try { var r = (0, eval)(e.data.code); send('result', [fmt(r, 1)]); } catch (err) { send('error', [err.name + ': ' + err.message]); }
  });
}

// React projects: every .js/.jsx file is a module. Sucrase turns JSX and import/export into plain
// JavaScript with require(), and a tiny loader in the preview links the files together.
function moduleLoader(assets) {
  var defs = {}, cache = {};
  var ext = { 'react': 'React', 'react-dom': 'ReactDOM', 'react-dom/client': 'ReactDOM', 'kaplay': 'kaplay' };
  window.__spark_define = function (name, fn) { defs[name] = fn; };
  function resolve(req) {
    var n = req.replace(/^\.?\//, '');
    var tries = [n, n + '.jsx', n + '.js', n + '/index.jsx', n + '/index.js'];
    for (var i = 0; i < tries.length; i++) if (defs[tries[i]] || assets[tries[i]]) return tries[i];
    return null;
  }
  window.__spark_require = function require(req) {
    if (/^data:/.test(req)) return { __esModule: true, 'default': req }; // an image that was already swapped for its data
    if (ext[req]) {
      var g = window[ext[req]];
      if (!g) throw new Error('"' + req + '" isn’t switched on. Turn it on in Libraries.');
      return g;
    }
    var name = resolve(req);
    if (!name) throw new Error('Can’t find "' + req + '". Check the file name. Capital letters matter! You can import other files with "./Name.jsx", or the libraries react and react-dom/client.');
    if (cache[name]) return cache[name].exports;
    var a = assets[name];
    if (a) {
      if (a.css !== undefined) { var st = document.createElement('style'); st.setAttribute('data-file', name); st.textContent = a.css; document.head.appendChild(st); cache[name] = { exports: {} }; }
      else cache[name] = { exports: { __esModule: true, 'default': a.url } };
      return cache[name].exports;
    }
    var module = { exports: {} }; cache[name] = module;
    defs[name].call(window, require, module, module.exports);
    return module.exports;
  };
}
function compileModule(f) {
  try {
    return window.sucrase.transform(f.content, { transforms: ['jsx', 'imports'], jsxRuntime: 'classic', production: true, filePath: f.name }).code;
  } catch (e) {
    var line = e.loc ? e.loc.line : 0;
    return 'throw new SyntaxError(' + JSON.stringify(String(e.message).replace(/\s*\(\d+:\d+\)$/, '') + (line ? ' (' + f.name + ' line ' + line + ')' : '')) + ');';
  }
}

function buildDoc(entry, libs, rid) {
  var map = {}; project.files.forEach(function (f) { map[f.name] = f; });
  var images = project.files.filter(function (f) { return f.type === 'image'; });
  function sub(s) {
    images.forEach(function (img) {
      ['"', "'", '('].forEach(function (q) {
        var close = q === '(' ? ')' : q;
        s = s.split(q + img.name + close).join(q + img.content + close).split(q + './' + img.name + close).join(q + img.content + close);
      });
    });
    return s;
  }
  var html;
  if (map[entry] && map[entry].type !== 'image') html = map[entry].content;
  else {
    html = '<!DOCTYPE html>\n<html><head>' + project.files.filter(function (f) { return ext(f.name) === 'css'; }).map(function (f) { return '<link rel="stylesheet" href="' + f.name + '">'; }).join('') +
      '</head><body>' + (usesReact() ? '<div id="root"></div>' : '') + project.files.filter(function (f) { return usesReact() ? /^main\.jsx?$/.test(f.name) : ext(f.name) === 'js'; }).map(function (f) { return '<script src="' + f.name + '"></script>'; }).join('') + '</body></html>';
  }
  html = html.replace(/<link\b[^>]*>/gi, function (tag) {
    var m = /href\s*=\s*["']?([^"'\s>]+)/i.exec(tag);
    if (m && /stylesheet/i.test(tag)) { var n = m[1].replace(/^\.\//, ''); if (map[n]) return '<style data-file="' + esc(n) + '">\n' + sub(map[n].content).replace(/<\/style/gi, '<\\/style') + '\n</style>'; }
    return tag;
  });
  var react = usesReact();
  html = html.replace(/<script\b([^>]*?)\bsrc\s*=\s*["']?([^"'\s>]+)["']?([^>]*)>\s*<\/script\s*>/gi, function (all, a, src, b) {
    var n = src.replace(/^\.\//, '');
    if (react && map[n] && /^(jsx?|mjs)$/.test(ext(n))) return '<script>__spark_require(' + JSON.stringify(n) + ');\n//# sourceURL=start-' + n + '\n</script>';
    if (map[n] && map[n].type !== 'image') return '<script' + a + b + '>' + safeScript(sub(map[n].content)) + '\n//# sourceURL=' + n + '\n</script>';
    return all;
  });
  html = sub(html);
  var head = '<script>(' + bridge.toString() + ')(' + rid + ');\n//# sourceURL=spark-console.js\n</script>' +
    libs.map(function (l) { return l.src ? '<script src="' + esc(l.src) + '"></script>' : '<script>' + safeScript(l.text) + '\n//# sourceURL=' + l.id + '.lib.js\n</script>'; }).join('');
  if (react) {
    var assets = {};
    project.files.forEach(function (f) {
      if (f.type === 'image') assets[f.name] = { url: f.content };
      else if (ext(f.name) === 'css') assets[f.name] = { css: sub(f.content) };
    });
    head += '<script>(' + moduleLoader.toString() + ')(' + JSON.stringify(assets).replace(/<\//g, '<\\/') + ');\n//# sourceURL=spark-modules.js\n</script>' +
      project.files.filter(function (f) { return f.type !== 'image' && /^(jsx?|mjs)$/.test(ext(f.name)); }).map(function (f) {
        // keep the code on the wrapper's first line so error line numbers match the file
        return '<script>__spark_define(' + JSON.stringify(f.name) + ', function (require, module, exports) {' + safeScript(sub(compileModule(f))) + '\n});\n//# sourceURL=' + f.name + '\n</script>';
      }).join('');
  }
  var m;
  if ((m = /<head\b[^>]*>/i.exec(html))) return html.slice(0, m.index + m[0].length) + head + html.slice(m.index + m[0].length);
  if ((m = /<html\b[^>]*>/i.exec(html))) return html.slice(0, m.index + m[0].length) + '<head>' + head + '</head>' + html.slice(m.index + m[0].length);
  if ((m = /<!doctype[^>]*>/i.exec(html))) return html.slice(0, m.index + m[0].length) + head + html.slice(m.index + m[0].length);
  return head + html;
}

function libHints() {
  var code = project.files.filter(function (f) { return /\.(jsx?|html)$/.test(f.name); }).map(function (f) { return f.content; }).join('\n');
  LIBS.forEach(function (l) {
    if (project.libs.indexOf(l.id) < 0 && l.detect.test(code)) {
      sys('This looks like ' + l.name + ' code, but ' + l.name + ' is turned off.', { button: { label: 'Turn on ' + l.name, onClick: function () { project.libs.push(l.id); markDirty(); renderLibsOn(); run(); } } });
    }
  });
}

function runWeb(entry) {
  entry = entry || 'index.html';
  var rid = ++runId; running = true;
  clearLog();
  var slow = CDN ? [] : project.libs.filter(function (id) { return !libCache[id]; });
  syntaxBad = precheck(project.files.filter(function (f) { return /\.(jsx?|mjs|css|html?)$/.test(f.name); }));
  if (slow.length) sys('Loading ' + slow.map(function (id) { return LIBS.filter(function (l) { return l.id === id; })[0].name; }).join(', ') + '… (first time only)');
  Promise.all(project.libs.map(loadLib).concat(usesReact() ? [ensureSucrase()] : [])).then(function (libs) {
    if (rid !== runId) return;
    libs = libs.slice(0, project.libs.length);
    libHints();
    var docHtml = buildDoc(entry, libs.filter(Boolean), rid);
    var st = $('#stage');
    $$('iframe', st).forEach(function (n) { n.parentNode.removeChild(n); });
    $('#stageEmpty').hidden = true;
    var f = document.createElement('iframe');
    f.setAttribute('sandbox', 'allow-scripts allow-modals allow-pointer-lock allow-forms allow-popups');
    f.setAttribute('allow', 'autoplay; fullscreen; gamepad');
    f.title = 'Preview';
    st.appendChild(f); frame = f;
    f.srcdoc = docHtml;
    setTimeout(function () { if (rid === runId && f) try { f.focus(); } catch (e) {} }, 300);
  }).catch(function (e) { addLine('error', e.message + '. The library file couldn’t download. Check the connection and press Run again.'); });
}

function locate(extra) {
  if (!extra) return null;
  var names = project.files.map(function (f) { return f.name; });
  var re = /([A-Za-z0-9_\-. ]+\.(?:jsx?|mjs|html)):(\d+)(?::\d+)?/g, m;
  var stack = extra.stack || '';
  while ((m = re.exec(stack))) { var n = m[1].trim().split('/').pop(); if (names.indexOf(n) >= 0) return { file: n, line: +m[2] }; }
  if (extra.file) { var b = String(extra.file).split('/').pop(); if (names.indexOf(b) >= 0) return { file: b, line: extra.line }; }
  return null;
}
window.addEventListener('message', function (e) {
  if (!frame || e.source !== frame.contentWindow) return;
  var d = e.data; if (!d || d.__spark !== runId) return;
  var text = (d.args || []).join(' ');
  switch (d.type) {
    case 'clear': clearLog(); break;
    case 'error':
      if (syntaxBad.length && /SyntaxError/.test(text)) break; // already explained by the checker
      var loc = locate(d.extra); if (loc) markError(loc.file, loc.line);
      addLine('error', text, { loc: loc, hint: hintFor(text) }); break;
    case 'warn': addLine('warn', text); break;
    case 'info': addLine('info', text); break;
    case 'result': addLine('result', text); break;
    case 'nav':
      var target = d.args[0].split('#')[0].split('?')[0];
      if (fileByName(target)) { sys('Going to ' + target); run(target); } else addLine('warn', 'There’s no file called ' + target + ' in this project.');
      break;
    case 'ext': addLine('sys', 'Links to other websites open outside the editor: ' + d.args[0]); break;
    default: addLine('', text);
  }
});
$('#repl').addEventListener('submit', function (e) {
  e.preventDefault();
  var inp = $('#replInput'), v = inp.value;
  if (pyAsk) { var a = pyAsk; pyAsk = null; endAsk(); a.resolve(v); return; }
  if (!v.trim()) return;
  inp.value = '';
  addLine('echo', '› ' + v);
  if (!frame) { addLine('warn', 'Press Run first, then you can try code here.'); return; }
  frame.contentWindow.postMessage({ __sparkEval: runId, code: v }, '*');
});

// ---------------------------------------------------------------- running: python (Skulpt)
var pyRunning = false, pyStop = false, pyAsk = null, pyLine = null, skulptLoading = null;
function loadScript(src) {
  return new Promise(function (res, rej) { var s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = function () { rej(new Error('Could not load ' + src)); }; document.head.appendChild(s); });
}
function ensureSkulpt(quiet) {
  if (window.Sk && Sk.builtinFiles) return Promise.resolve();
  if (!skulptLoading) {
    if (!quiet) sys('Loading Python… (first time only)');
    var sb = CDN ? CDN + 'skulpt@1.2.0/dist/' : 'vendor/';
    skulptLoading = loadScript(sb + 'skulpt.min.js').then(function () { return loadScript(sb + 'skulpt-stdlib.js'); })
      .catch(function (e) { skulptLoading = null; throw e; });
  }
  return skulptLoading;
}
function pyWrite(text) {
  var parts = String(text).split('\n');
  parts.forEach(function (part, i) {
    if (i > 0 || !pyLine) { flushLog(); pyLine = document.createElement('div'); pyLine.className = 'out'; logEl.appendChild(pyLine); lastLine = null; }
    if (part) pyLine.appendChild(document.createTextNode(part));
  });
  if (pyLine && !pyLine.firstChild) pyLine.appendChild(document.createTextNode(''));
  logEl.scrollTop = logEl.scrollHeight;
}
function endAsk() { $('#repl').classList.remove('ask'); $('#repl').hidden = true; $('#replInput').placeholder = 'Type JavaScript and press Enter'; }
function pyInput(prompt) {
  return new Promise(function (resolve, reject) {
    if (prompt) pyWrite(String(prompt));
    var r = $('#repl'); r.hidden = false; r.classList.add('ask');
    var inp = $('#replInput'); inp.value = ''; inp.placeholder = 'Type your answer and press Enter'; inp.focus();
    pyAsk = { resolve: function (v) { var s = document.createElement('b'); s.textContent = v; s.style.color = 'var(--cursor)'; if (!pyLine) pyWrite(''); pyLine.appendChild(s); pyWrite('\n'); resolve(v); }, reject: reject };
  });
}
function runPython() {
  var rid = ++runId;
  if (settings.hideConsole) setConsoleHidden(false);
  pyStop = true; // stop any older run at its next step
  clearLog();
  var py = project.files.filter(function (f) { return ext(f.name) === 'py'; });
  var main = fileByName('main.py') || py[0];
  if (!main) { addLine('error', 'Add a file called main.py to run Python.'); return; }
  var all = py.map(function (f) { return f.content; }).join('\n');
  var pyRun = function () {
  var wantsTurtle = /\b(import\s+turtle|from\s+turtle\b)/.test(all);
  ensureSkulpt().then(function () {
    if (rid !== runId) return;
    resetStage();
    var st = $('#stage');
    if (wantsTurtle) {
      $('#stageEmpty').hidden = true;
      var t = document.createElement('div'); t.className = 'turtle'; t.id = 'turtleTarget'; st.appendChild(t);
    }
    pyStop = false; pyRunning = true; pyLine = null;
    var files = {}; py.forEach(function (f) { files[f.name] = f.content; });
    Sk.configure({
      output: function (t) { if (rid === runId) pyWrite(t); },
      read: function (x) {
        var n = String(x).replace(/^\.\//, '');
        if (files[n] !== undefined && n !== main.name) return files[n];
        if (Sk.builtinFiles && Sk.builtinFiles.files[x] !== undefined) return Sk.builtinFiles.files[x];
        throw 'File not found: \'' + x + '\'';
      },
      inputfun: pyInput, inputfunTakesPrompt: true,
      __future__: Sk.python3, execLimit: null, yieldLimit: 100, killableWhile: true, killableFor: true
    });
    if (wantsTurtle) {
      Sk.TurtleGraphics = Sk.TurtleGraphics || {};
      if (Sk.TurtleGraphics.reset) try { Sk.TurtleGraphics.reset(); } catch (e) {}
      Sk.TurtleGraphics.target = 'turtleTarget';
      Sk.TurtleGraphics.width = Math.max(200, st.clientWidth - 4);
      Sk.TurtleGraphics.height = Math.max(200, st.clientHeight - 4);
    }
    var modName = main.name.replace(/\.py$/, '');
    return Sk.misceval.asyncToPromise(function () { return Sk.importMainWithBody(modName, false, main.content, true); },
      { '*': function () { if (pyStop || rid !== runId) throw new Error('__stopped__'); } })
      .then(function () { if (rid === runId) { pyRunning = false; sys('Program finished.'); } })
      .catch(function (err) {
        pyRunning = false;
        if (pyAsk) { pyAsk = null; endAsk(); }
        var msg = err && err.message === '__stopped__' ? null : (err && err.toString ? err.toString() : String(err));
        if (!msg || msg.indexOf('__stopped__') >= 0 || rid !== runId) return;
        var loc = null;
        if (err.traceback && err.traceback.length) {
          var tb = err.traceback[0]; var fn = String(tb.filename || main.name).replace(/^\.\//, '');
          if (!/\.py$/.test(fn)) fn += '.py';
          if (!fileByName(fn)) fn = main.name;
          loc = { file: fn, line: tb.lineno };
          markError(fn, tb.lineno);
        }
        pyLine = null;
        addLine('error', msg, { loc: loc, hint: hintFor(msg) });
      });
  }).catch(function (e) { addLine('error', e.message + '. Check the connection and press Run again.'); });
  };
  ensureSkulpt().then(function () {
    if (rid !== runId) return;
    if (precheck(py).length) { sys('Fix the mistake above, then press Run again.'); return; }
    pyRun();
  }).catch(function (e) { addLine('error', e.message + '. Check the connection and press Run again.'); });
}

// ---------------------------------------------------------------- output panel extras
function fsEl() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
function setFullUI(on) {
  var st = $('#stage'); st.classList.toggle('full', on);
  var x = $('.exit-full', st);
  if (on && !x) { x = document.createElement('button'); x.className = 'btn exit-full'; x.textContent = 'Exit full screen (Esc)'; x.onclick = toggleFull; st.appendChild(x); }
  if (!on && x) x.parentNode.removeChild(x);
  setTimeout(function () { if (frame) try { frame.contentWindow.dispatchEvent(new Event('resize')); } catch (e) {} }, 60);
}
function toggleFull() {
  var st = $('#stage');
  if (fsEl()) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
  if (st.classList.contains('full')) { setFullUI(false); return; }
  var req = st.requestFullscreen || st.webkitRequestFullscreen;
  if (req) {
    try {
      var p = req.call(st);
      if (p && p.catch) p.catch(function () { setFullUI(true); });
      return;
    } catch (e) {}
  }
  setFullUI(true); // fallback when the browser won't do real full screen
}
document.addEventListener('fullscreenchange', function () { setFullUI(!!fsEl()); });
document.addEventListener('webkitfullscreenchange', function () { setFullUI(!!fsEl()); });
$('#popoutBtn').onclick = toggleFull;
(function splitter() {
  var sp = $('#splitter'), dragging = false;
  sp.addEventListener('mousedown', function (e) { dragging = true; sp.classList.add('drag'); document.body.style.userSelect = 'none'; $$('iframe').forEach(function (f) { f.style.pointerEvents = 'none'; }); e.preventDefault(); });
  window.addEventListener('mousemove', function (e) {
    if (!dragging) return;
    var w = Math.max(280, Math.min(window.innerWidth - 420, window.innerWidth - e.clientX));
    settings.outW = w; document.documentElement.style.setProperty('--outW', w + 'px');
  });
  window.addEventListener('mouseup', function () {
    if (!dragging) return; dragging = false; sp.classList.remove('drag'); document.body.style.userSelect = '';
    $$('iframe').forEach(function (f) { f.style.pointerEvents = ''; }); cm.refresh(); saveSettings();
  });
})();

// ---------------------------------------------------------------- hover help for library functions
var p5Docs = null, p5DocsLoading = null;
function loadP5Docs() {
  if (!p5DocsLoading) {
    p5DocsLoading = fetch('vendor/docs/p5.json').then(function (r) { return r.ok ? r.json() : {}; })
      .then(function (d) { p5Docs = Object.assign(d, (window.SPARK_DOCS || {}).p5extra || {}); })
      .catch(function () { p5DocsLoading = null; });
  }
  return p5DocsLoading;
}
var DOC_LABEL = { kaplay: 'KAPLAY', react: 'React', js: 'JavaScript', py: 'Python', three: 'three.js', matter: 'Matter.js', confetti: 'Confetti', anime: 'anime.js', p5: 'p5.js' };
function docSets() {
  var D = window.SPARK_DOCS || {}, sets = [];
  if (!project) return sets;
  if (project.kind === 'python') return D.py ? [{ id: 'py', map: D.py }] : [];
  if (D.js) sets.push({ id: 'js', map: D.js });
  if (project.libs.indexOf('p5') >= 0) { if (p5Docs) sets.push({ id: 'p5', map: p5Docs }); else loadP5Docs(); }
  ['kaplay', 'react', 'three', 'matter', 'confetti', 'anime'].forEach(function (id) { if (project.libs.indexOf(id) >= 0 && D[id]) sets.push({ id: id, map: D[id] }); });
  return sets; // later sets win
}
function suffixIndex(map) {
  if (map.__suffix) return map.__suffix;
  var idx = {};
  Object.keys(map).forEach(function (k) {
    var parts = k.split('.');
    for (var i = 1; i < parts.length - 1; i++) { var s = parts.slice(i).join('.'); if (!(s in idx)) idx[s] = k; }
  });
  try { Object.defineProperty(map, '__suffix', { value: idx }); } catch (e) {}
  return idx;
}
function lookupDoc(chain) {
  var sets = docSets();
  function find(key) {
    for (var i = sets.length - 1; i >= 0; i--) {
      var m = sets[i].map;
      if (Object.prototype.hasOwnProperty.call(m, key)) return { name: key, e: m[key], src: sets[i].id };
      var alias = suffixIndex(m)[key];
      if (alias) return { name: alias, e: m[alias], src: sets[i].id };
    }
    return null;
  }
  var r;
  for (var i = 0; i < chain.length - 1; i++) if ((r = find(chain.slice(i).join('.')))) return r;
  var last = chain[chain.length - 1];
  if (chain.length > 1) return find('.' + last);
  return find(last) || (project.kind === 'python' ? find('.' + last) : null);
}
function sigText(name, sig) {
  var n = name.replace(/^\./, '');
  return n + '(' + sig.p.map(function (p) { return p.o ? '[' + p.n + ']' : p.n; }).join(', ') + ')';
}
function docHtml(hit) {
  var e = hit.e, h = '';
  if (e.k === 'f') {
    var s0 = e.sigs[0];
    h += '<div class="dt-sig">' + esc(sigText(hit.name, s0)) + '</div>';
    if (e.d) h += '<div class="dt-desc">' + esc(e.d) + '</div>';
    if (s0.p.length) {
      h += '<ul class="dt-params">' + s0.p.map(function (p) {
        var meta = [p.t, p.o ? 'optional' : ''].filter(Boolean).join(', ');
        return '<li><code>' + esc(p.n) + '</code>' + (meta ? ' <span class="dt-meta">' + esc(meta) + '</span>' : '') + (p.d ? ' – ' + esc(p.d) : '') + '</li>';
      }).join('') + '</ul>';
    }
    if (e.sigs.length > 1) h += '<div class="dt-also">Also: ' + e.sigs.slice(1).map(function (s) { return '<code>' + esc(sigText(hit.name, s)) + '</code>'; }).join(' · ') + '</div>';
    if (s0.r && (s0.r.d || s0.r.t)) h += '<div class="dt-ret">Gives back: ' + esc([s0.r.t, s0.r.d].filter(Boolean).join(' – ')) + '</div>';
  } else {
    h += '<div class="dt-sig">' + esc(hit.name.replace(/^\./, '')) + (e.t ? ' <span class="dt-meta">' + esc(e.t) + '</span>' : '') + '</div>';
    if (e.d) h += '<div class="dt-desc">' + esc(e.d) + '</div>';
  }
  return h + '<div class="dt-src">' + esc(DOC_LABEL[hit.src] || '') + '</div>';
}
var docTip = null, docTimer = null, docKey = '';
function hideDocTip() { clearTimeout(docTimer); if (docTip && docTip.parentNode) docTip.parentNode.removeChild(docTip); docTip = null; docKey = ''; }
function showDocAt(x, y) {
  if (!cm || !project) return hideDocTip();
  var pos = cm.coordsChar({ left: x, top: y }, 'window');
  var text = cm.getLine(pos.line) || '', W = /[\w$]/, ch = pos.ch;
  if (!W.test(text.charAt(ch)) && W.test(text.charAt(ch - 1))) ch--;
  if (!W.test(text.charAt(ch))) return hideDocTip();
  var s = ch, en = ch;
  while (s > 0 && W.test(text.charAt(s - 1))) s--;
  while (en < text.length && W.test(text.charAt(en))) en++;
  var a = cm.charCoords({ line: pos.line, ch: s }, 'window'), b = cm.charCoords({ line: pos.line, ch: en }, 'window');
  if (x < a.left - 2 || x > b.left + 2 || y < a.top || y > a.bottom) return hideDocTip();
  var word = text.slice(s, en);
  if (/^\d/.test(word)) return hideDocTip();
  var tok = cm.getTokenAt({ line: pos.line, ch: s + 1 });
  if (tok && /string|comment/.test(tok.type || '')) return hideDocTip();
  var chain = [word], p = s;
  while (text.charAt(p - 1) === '.') {
    var q = p - 1, r = q;
    while (r > 0 && W.test(text.charAt(r - 1))) r--;
    if (r === q) break;
    chain.unshift(text.slice(r, q)); p = r;
  }
  var hit = lookupDoc(chain);
  if (!hit) return hideDocTip();
  var key = pos.line + ':' + s;
  if (key === docKey && docTip) return;
  hideDocTip(); docKey = key;
  docTip = document.createElement('div'); docTip.className = 'doc-tip'; docTip.innerHTML = docHtml(hit);
  document.body.appendChild(docTip);
  var w = docTip.offsetWidth, h = docTip.offsetHeight;
  var left = Math.max(8, Math.min(a.left - 8, window.innerWidth - w - 8));
  var top = a.bottom + 6; if (top + h > window.innerHeight - 8) top = Math.max(8, a.top - h - 6);
  docTip.style.left = left + 'px'; docTip.style.top = top + 'px';
}
function initDocHover() {
  var wrap = cm.getWrapperElement();
  wrap.addEventListener('mousemove', function (e) {
    if (e.target.closest && e.target.closest('.CodeMirror-lint-mark-error,.CodeMirror-lint-marker-error,.CodeMirror-gutters')) return hideDocTip();
    clearTimeout(docTimer);
    var x = e.clientX, y = e.clientY;
    docTimer = setTimeout(function () { showDocAt(x, y); }, 250);
  });
  wrap.addEventListener('mouseleave', hideDocTip);
  cm.on('keydown', hideDocTip); cm.on('scroll', hideDocTip); cm.on('mousedown', hideDocTip); cm.on('swapDoc', hideDocTip);
}

// ---------------------------------------------------------------- hide/show files and console
var hiddenErrors = 0;
function applyPanels() {
  $('#ide').classList.toggle('files-hidden', !!settings.hideFiles);
  $('#filesToggle').textContent = settings.hideFiles ? '»' : '«';
  $('#filesToggle').title = settings.hideFiles ? 'Show files' : 'Hide files';
  $('#filesToggle').setAttribute('aria-expanded', String(!settings.hideFiles));
  var out = $('.output'); out.classList.toggle('console-hidden', !!settings.hideConsole);
  if (!settings.hideConsole) hiddenErrors = 0;
  var b = $('#consoleToggle');
  b.textContent = settings.hideConsole ? (hiddenErrors ? 'Show (' + hiddenErrors + ' error' + (hiddenErrors > 1 ? 's' : '') + ')' : 'Show') : 'Hide';
  b.classList.toggle('alert', !!(settings.hideConsole && hiddenErrors));
  b.setAttribute('aria-expanded', String(!settings.hideConsole));
  if (cm) setTimeout(function () { cm.refresh(); }, 0);
}
function setConsoleHidden(on) { settings.hideConsole = on; applyPanels(); saveSettings(); }
$('#filesToggle').onclick = function () { settings.hideFiles = !settings.hideFiles; applyPanels(); saveSettings(); };
$('#sideCollapse').onclick = function () { settings.hideFiles = true; applyPanels(); saveSettings(); };
$('#consoleToggle').onclick = function () { setConsoleHidden(!settings.hideConsole); };

// ---------------------------------------------------------------- tutorials (lesson panel)
function lessonById(id) { return (window.SPARK_LESSONS || []).filter(function (l) { return l.id === id; })[0] || null; }
function startLesson(id) {
  var l = lessonById(id); if (!l) return;
  var p = JSON.parse(JSON.stringify(l.project));
  p.files.forEach(function (f) { if (!f.type) f.type = 'text'; });
  p.lesson = { id: l.id, step: 0, done: [] };
  store().create(p).then(function (np) { if (!np.lesson) np.lesson = p.lesson; openLoaded(np); }).catch(function (e) { toast(e.message); });
}
function stripComments(code, name) {
  var e = ext(name);
  if (e === 'py') return code.replace(/#.*$/gm, '');
  if (e === 'html' || e === 'htm') return code.replace(/<!--[\s\S]*?-->/g, '');
  return code.replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'\\])\/\/.*$/gm, '$1');
}
function lessonApi() {
  return {
    has: function (n) { return !!fileByName(n); },
    code: function (n) { var f = fileByName(n); return f && f.type !== 'image' ? stripComments(f.content, n) : ''; }
  };
}
function highlight(text, file, pre) {
  // "+ " at the start of a line marks it as new
  var lines = text.split('\n'), isNew = [];
  var clean = lines.map(function (l, i) { isNew[i] = /^\+ ?/.test(l); return l.replace(/^\+ ?/, ''); }).join('\n');
  var row = 0, lineEl = null;
  function newLine() { lineEl = document.createElement('span'); lineEl.className = 'ls-line' + (isNew[row] ? ' ls-new' : ''); pre.appendChild(lineEl); }
  newLine();
  var put = function (tok, style) {
    if (tok === '\n') { row++; newLine(); return; }
    var n = style ? document.createElement('span') : document.createTextNode(tok);
    if (style) { n.className = 'cm-' + style.replace(/ +/g, ' cm-'); n.textContent = tok; }
    lineEl.appendChild(n);
  };
  if (CodeMirror.runMode) CodeMirror.runMode(clean, modeFor(file), put);
  else clean.split('\n').forEach(function (l, i) { if (i) put('\n'); put(l, null); });
  return clean;
}
function renderLesson() {
  var panel = $('#lessonPanel');
  var on = !!(project && project.lesson && lessonById(project.lesson.id));
  $('#ide').classList.toggle('has-lesson', on);
  $('#sideTabs').hidden = !on;
  if (!on) { panel.hidden = true; $('#filesBox').hidden = false; return; }
  var tab = project.lesson.tab || 'lesson';
  $$('#sideTabs [data-tab]').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === tab); b.setAttribute('aria-selected', String(b.dataset.tab === tab)); });
  panel.hidden = tab !== 'lesson'; $('#filesBox').hidden = tab === 'lesson';
  var L = lessonById(project.lesson.id), i = Math.max(0, Math.min(L.steps.length - 1, project.lesson.step || 0)), st = L.steps[i];
  var done = project.lesson.done || [];
  var last = i === L.steps.length - 1;
  panel.innerHTML =
    '<div class="ls-head"><span class="ls-title">' + esc(L.title) + '</span><span class="ls-count">Step ' + (i + 1) + ' of ' + L.steps.length + '</span></div>' +
    '<div class="ls-bar" aria-hidden="true"><i style="width:' + Math.round(((i + (done.indexOf(i) >= 0 ? 1 : 0)) / L.steps.length) * 100) + '%"></i></div>' +
    '<div class="ls-body" id="lsBody"><h3>' + (done.indexOf(i) >= 0 ? '<span class="ls-tick" aria-label="done">✓</span> ' : '') + esc(st.title) + '</h3>' + st.intro +
    '<div id="lsCode"></div>' + (st.outro || '') + '<div class="ls-result" id="lsResult" role="status"></div></div>' +
    '<div class="ls-nav"><button class="btn ghost" data-ls="back"' + (i === 0 ? ' disabled' : '') + '>Back</button>' +
    (last ? '' : '<button class="btn ' + (done.indexOf(i) >= 0 ? 'ghost' : 'primary') + '" data-ls="check">Check my step</button>') +
    (last ? '<button class="btn ghost" data-ls="restart">Back to step 1</button>' : '<button class="btn ' + (done.indexOf(i) >= 0 ? 'primary' : 'ghost') + '" data-ls="next">Next</button>') + '</div>';
  var box = $('#lsCode');
  (st.code || []).forEach(function (c) {
    var wrap = document.createElement('div'); wrap.className = 'ls-code';
    var head = document.createElement('div'); head.className = 'ls-code-head';
    var label = document.createElement('button'); label.className = 'ls-file'; label.textContent = c.file; label.title = 'Open ' + c.file;
    label.onclick = function () { if (fileByName(c.file)) { openFile(c.file); if (window.innerWidth < 900) cm.focus(); } else toast('Make a file called ' + c.file + ' first, with the + button in Files.'); };
    var copy = document.createElement('button'); copy.className = 'icon wide'; copy.textContent = 'Copy';
    head.appendChild(label); head.appendChild(copy);
    var pre = document.createElement('pre'); pre.className = 'cm-s-spark';
    var plain = highlight(c.text, c.file, pre);
    copy.onclick = function () { copyText(plain); };
    wrap.appendChild(head); wrap.appendChild(pre); box.appendChild(wrap);
  });
}
function setLessonStep(i) { project.lesson.step = i; markDirty(); renderLesson(); var b = $('#lsBody'); if (b) b.scrollTop = 0; }
$('#sideTabs').addEventListener('click', function (e) {
  var b = e.target.closest('[data-tab]'); if (!b || !project || !project.lesson) return;
  project.lesson.tab = b.dataset.tab; renderLesson();
});
$('#lessonPanel').addEventListener('click', function (e) {
  var b = e.target.closest('[data-ls]'); if (!b || !project || !project.lesson) return;
  var L = lessonById(project.lesson.id), i = project.lesson.step || 0, act = b.dataset.ls;
  if (act === 'back') return setLessonStep(Math.max(0, i - 1));
  if (act === 'next') return setLessonStep(Math.min(L.steps.length - 1, i + 1));
  if (act === 'restart') return setLessonStep(0);
  if (act === 'check') {
    var res = $('#lsResult');
    // mistakes first: a step can't pass with a red underline
    var bad = null;
    project.files.some(function (f) { var r = checkFile(f); if (r) { bad = { f: f.name, r: r }; return true; } return false; });
    var out = bad ? 'There’s a mistake in ' + bad.f + ' on line ' + (bad.r.from.line + 1) + ': ' + bad.r.message : L.steps[i].check(lessonApi());
    if (out === true) {
      project.lesson.done = (project.lesson.done || []).filter(function (x) { return x !== i; }).concat([i]);
      markDirty(); renderLesson();
      res = $('#lsResult'); res.className = 'ls-result ok';
      res.textContent = ['Nice work!', 'Brilliant!', 'Spot on!', 'You got it!', 'Sorted!'][i % 5] + ' Press Next when you’re ready.';
      run();
    } else {
      res.className = 'ls-result hint'; res.textContent = 'Nearly! ' + out;
    }
  }
});
function renderTutorials() {
  var list = window.SPARK_LESSONS || [];
  $('#tutorials').innerHTML = list.map(function (l) {
    return '<button class="card" data-lesson="' + esc(l.id) + '">' + l.art + '<span class="txt"><b>' + esc(l.title) + '</b><small>' + esc(l.sub) + '</small><small class="lvl">' + l.steps.length + ' steps · ' + esc(l.level) + '</small></span></button>';
  }).join('');
}

// ---------------------------------------------------------------- libraries dialog
function renderLibsOn() {
  var on = LIBS.filter(function (l) { return project.libs.indexOf(l.id) >= 0; });
  $('#libsOn').innerHTML = on.length ? 'Libraries on:<br>' + on.map(function (l) { return '<span class="pill">' + esc(l.name) + '</span>'; }).join('') : '';
  $('#libsBtn').textContent = on.length ? 'Libraries (' + on.length + ')' : 'Libraries';
}
$('#libsBtn').onclick = function () {
  if (project.kind === 'python') {
    return modal('Python libraries', '<p>Python projects come with <b>turtle</b>, <b>random</b>, <b>math</b> and <b>time</b> built in. Just <code>import</code> them.</p><p>The libraries list is for web projects (HTML and JavaScript).</p>');
  }
  var html = '<p>Turn on a library and your code can use it. They’re stored on this site, so they work even when other websites are blocked.</p>' +
    LIBS.map(function (l) {
      var on = project.libs.indexOf(l.id) >= 0;
      return '<label class="lib' + (on ? ' on' : '') + '"><input type="checkbox" data-lib="' + l.id + '"' + (on ? ' checked' : '') + (readOnly ? ' disabled' : '') + '><span><b>' + esc(l.name) + ' <small>' + esc(l.ver) + ' · ' + esc(l.size) + '</small></b><small>' + esc(l.desc) + '</small></span></label>';
    }).join('') + (server ? '<p>Need a different library? Add a <code>&lt;script src="https://…"&gt;</code> line to your HTML. It only works if the library network allows that website.</p>' : '');
  var m = modal('Libraries', html, [{ label: 'Done', cls: 'primary', primary: true }]);
  $$('[data-lib]', m.body).forEach(function (cb) {
    cb.onchange = function () {
      var id = cb.dataset.lib;
      project.libs = project.libs.filter(function (x) { return x !== id; });
      if (cb.checked) project.libs.push(id);
      cb.closest('.lib').classList.toggle('on', cb.checked);
      markDirty(); renderLibsOn();
      if (cb.checked) loadLib(id).catch(function () {});
      if (cb.checked && id === 'p5') loadP5Docs();
    };
  });
};

// ---------------------------------------------------------------- colours dialog
function swatch(id, t) {
  return '<button class="swatch' + (settings.theme === id ? ' on' : '') + '" data-theme-id="' + id + '"><pre style="background:' + t.bg + ';color:' + t['t-var'] + '">' +
    '<span style="color:' + t['t-kw'] + '">def</span> <span style="color:' + t['t-def'] + '">hi</span>():\n  <span style="color:' + t['t-builtin'] + '">print</span>(<span style="color:' + t['t-str'] + '">"yo"</span>, <span style="color:' + t['t-num'] + '">7</span>)\n<span style="color:' + t['t-com'] + '"># nice</span></pre><span>' + esc(t.label || 'My colours') + '</span></button>';
}
$('#themeBtn').onclick = function () {
  var draw = function () {
    var ids = Object.keys(THEMES);
    var html = '<div class="themes">' + ids.map(function (id) { return swatch(id, THEMES[id]); }).join('') +
      (settings.custom ? swatch('custom', Object.assign(fullCustom(settings.custom), { label: 'My colours' })) : '') + '</div>' +
      '<h3 style="font-size:17px;margin:4px 0 8px">Make your own</h3><p>Change any colour. It saves to your account.</p>' +
      '<div class="pickers">' + PICKERS.map(function (p) { return '<label><input type="color" data-pick="' + p[0] + '" value="' + currentTheme()[p[0]] + '">' + esc(p[1]) + '</label>'; }).join('') + '</div>' +
      '<div style="display:flex;gap:10px;align-items:center;margin-top:14px"><span>Text size</span><button class="btn" data-fs="-1">A−</button><b>' + settings.fs + 'px</b><button class="btn" data-fs="1">A+</button></div>';
    return html;
  };
  var m = modal('Colours', draw(), [{ label: 'Done', cls: 'primary', primary: true }], { wide: true });
  var body = m.body;
  var rebind = function () {
    $$('[data-theme-id]', body).forEach(function (b) { b.onclick = function () { settings.theme = b.dataset.themeId; applyTheme(); saveSettings(); body.innerHTML = draw(); rebind(); }; });
    $$('[data-pick]', body).forEach(function (inp) {
      inp.oninput = function () {
        if (settings.theme !== 'custom' || !settings.custom) { var base = settings.theme in THEMES ? settings.theme : 'midnight'; var t = THEMES[base]; settings.custom = { base: base }; PICKERS.forEach(function (p) { settings.custom[p[0]] = t[p[0]]; }); settings.theme = 'custom'; }
        settings.custom[inp.dataset.pick] = inp.value; applyTheme(); saveSettings();
      };
      inp.onchange = function () { body.innerHTML = draw(); rebind(); };
    });
    $$('[data-fs]', body).forEach(function (b) { b.onclick = function () { settings.fs = Math.max(11, Math.min(26, settings.fs + (+b.dataset.fs))); applyTheme(); saveSettings(); body.innerHTML = draw(); rebind(); }; });
  };
  rebind();
};

// ---------------------------------------------------------------- more menu, export, import
$('#moreBtn').onclick = function (e) {
  var m = $('#moreMenu'); var r = this.getBoundingClientRect();
  m.style.top = (r.bottom + 6) + 'px'; m.style.right = (window.innerWidth - r.right) + 'px'; m.style.left = 'auto';
  m.hidden = !m.hidden; e.stopPropagation();
};
document.addEventListener('click', function (e) { if (!e.target.closest('#moreMenu')) $('#moreMenu').hidden = true; });
$('#moreMenu').addEventListener('click', function (e) {
  var b = e.target.closest('[data-act]'); if (!b) return; $('#moreMenu').hidden = true;
  var act = b.dataset.act;
  if (act === 'export') exportProject();
  if (act === 'duplicate') { var c = JSON.parse(JSON.stringify(strip(project))); c.name = project.name + ' (copy)'; store().create(c).then(function (p) { openLoaded(p); toast('Made a copy'); }).catch(function (er) { toast(er.message); }); }
  if (act === 'fontUp' || act === 'fontDown') { settings.fs = Math.max(11, Math.min(26, settings.fs + (act === 'fontUp' ? 1 : -1))); applyTheme(); saveSettings(); }
  if (act === 'newtab') toggleFull();
});
function exportProject() {
  var data = JSON.stringify({ spark: 1, name: project.name, kind: project.kind, libs: project.libs, files: project.files, lesson: project.lesson || undefined });
  var fname = (project.name.replace(/[^A-Za-z0-9 _\-]/g, '').trim() || 'project') + '.spark.json';
  var m = modal('Save project to a file', '<p>Download this file and keep it on a USB stick or in your email. Use <b>Import a project file</b> on the home page to open it again.</p>' +
    '<p><button class="btn primary" id="dlBtn">Download ' + esc(fname) + '</button></p><p>If the download doesn’t work, copy this text and paste it into a document instead:</p>' +
    '<textarea id="exportText" readonly></textarea>', [{ label: 'Copy text', onClick: function () { copyText($('#exportText').value); return false; } }, { label: 'Done', cls: 'primary' }]);
  $('#exportText').value = data;
  $('#dlBtn').onclick = function () {
    try {
      var url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
      var a = document.createElement('a'); a.href = url; a.download = fname; document.body.appendChild(a); a.click(); a.parentNode.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    } catch (e) { toast('Download didn’t work here. Use Copy text instead.'); }
  };
}
function copyText(t) {
  var done = function () { toast('Copied'); };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, fallback); else fallback();
  function fallback() { var ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); done(); } catch (e) { toast('Select the text and press Ctrl+C'); } ta.parentNode.removeChild(ta); }
}
$('#importBtn').onclick = function () {
  modal('Import a project file', '<label class="field">Choose a .spark.json file<input type="file" id="impFile" accept=".json,application/json"></label><p>…or paste the project text here:</p><textarea id="impText"></textarea><p class="err" id="impErr"></p>',
    [{ label: 'Cancel' }, { label: 'Import', cls: 'primary', primary: true, onClick: function (close) {
      var go = function (txt) {
        try {
          var p = JSON.parse(txt);
          if (!p || !Array.isArray(p.files) || !p.files.length) throw new Error();
          store().create({ name: String(p.name || 'Imported project'), kind: p.kind === 'python' ? 'python' : 'web', libs: Array.isArray(p.libs) ? p.libs : [], files: p.files, lesson: p.lesson && lessonById(p.lesson.id) ? p.lesson : undefined })
            .then(function (np) { close(); openLoaded(np); toast('Imported'); }).catch(function (e) { $('#impErr').textContent = e.message; });
        } catch (e) { $('#impErr').textContent = 'That doesn’t look like a project file.'; }
      };
      var f = $('#impFile').files[0];
      if (f) { var r = new FileReader(); r.onload = function () { go(r.result); }; r.readAsText(f); } else go($('#impText').value);
      return false;
    } }]);
};

// ---------------------------------------------------------------- sharing
$('#shareBtn').onclick = function () {
  if (!server) return;
  if (!token) return modal('Share', '<p>Log in first, then you can share your project with a link.</p>', [{ label: 'Cancel' }, { label: 'Log in', cls: 'primary', onClick: function () { setTimeout(function () { openLogin(); }, 10); } }]);
  saveNow().then(function () { return ServerStore.share(project.id); }).then(function (r) {
    var link = location.origin + location.pathname + '?share=' + r.shareId;
    modal('Share your project', '<p>Anyone with this link can see your code, run it and make their own copy. They can’t change yours.</p>' +
      '<div class="copyrow"><input id="shareLink" readonly value="' + esc(link) + '"><button class="btn primary" id="copyLink">Copy</button></div>' +
      '<p style="margin-top:12px">Don’t put your real name, school or photos of yourself in projects you share.</p>',
      [{ label: 'Stop sharing', cls: 'danger', onClick: function () { ServerStore.unshare(project.id).then(function () { toast('Link turned off'); }); } }, { label: 'Done', cls: 'primary', primary: true }]);
    $('#copyLink').onclick = function () { copyText(link); };
  }).catch(function (e) { toast(e.message); });
};
document.addEventListener('click', function (e) {
  if (!e.target.closest('#remixBtn')) return;
  var copy = strip(project); copy.name = project.name + ' (remix)';
  var go = function () { store().create(copy).then(function (p) { history.replaceState(null, '', location.pathname); openLoaded(p); toast('This copy is yours now'); }).catch(function (er) { toast(er.message); }); };
  if (server && !token) return openLogin(null, go);
  go();
});

// ---------------------------------------------------------------- accounts
function logoutLocal() { token = null; me = null; ls.del('spark.token'); ls.del('spark.me'); renderAccount(); refreshBanner(); }
function openLogin(mode, after) {
  if (!server) {
    return modal('Practice mode', '<p>This copy of the editor isn’t connected to a club server, so there are no accounts. Projects stay in this browser only.</p><p>Use <b>More → Save project to a file</b> to keep your work.</p>');
  }
  mode = mode || 'login';
  var draw = function () {
    return '<div class="seg"><button class="btn' + (mode === 'login' ? ' on' : '') + '" data-mode="login">Log in</button><button class="btn' + (mode === 'signup' ? ' on' : '') + '" data-mode="signup">New account</button></div>' +
      '<label class="field">Username<input id="lgUser" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="20"></label>' +
      '<label class="field">Password<input id="lgPass" type="password" autocomplete="' + (mode === 'signup' ? 'new-password' : 'current-password') + '"></label>' +
      (mode === 'signup' && server.needsClubCode ? '<label class="field">Club code <small style="font-weight:400;color:var(--muted)">(ask a mentor)</small><input id="lgCode" autocapitalize="none"></label>' : '') +
      (mode === 'signup' ? '<p>Don’t use your real name as your username. Write your password down somewhere safe. A mentor can reset it if you forget.</p>' : '') +
      '<p class="err" id="lgErr"></p>' +
      (server.mentorReset ? '<p style="font-size:13px"><a href="#" id="mentorLink" style="color:var(--muted)">Mentor: reset a password</a></p>' : '');
  };
  var m = modal(mode === 'signup' ? 'Make an account' : 'Log in', draw(), [{ label: 'Cancel' }, { label: 'Go', cls: 'primary', primary: true, keep: true, onClick: function (close, btn) {
    var u = $('#lgUser').value.trim().toLowerCase(), pw = $('#lgPass').value;
    if (!u || !pw) { $('#lgErr').textContent = 'Type your username and password'; return false; }
    btn.disabled = true;
    api('POST', mode, { username: u, password: pw, clubCode: $('#lgCode') ? $('#lgCode').value : '' }).then(function (r) {
      token = r.token; me = r.username; ls.set('spark.token', token); ls.set('spark.me', me);
      if (r.settings && r.settings.theme) { settings = Object.assign(settings, r.settings); ls.set('spark.settings', settings); applyTheme(); }
      close(); renderAccount(); refreshBanner(); toast('Hi ' + me + '!');
      afterLogin(after);
    }).catch(function (e) { btn.disabled = false; $('#lgErr').textContent = e.message; });
    return false;
  } }]);
  var rebind = function () {
    $('#modalTitle').textContent = mode === 'signup' ? 'Make an account' : 'Log in';
    $$('[data-mode]', m.body).forEach(function (b) { b.onclick = function () { mode = b.dataset.mode; m.body.innerHTML = draw(); rebind(); $('#lgUser').focus(); }; });
    var ml = $('#mentorLink'); if (ml) ml.onclick = function (e) { e.preventDefault(); mentorTools(); };
  };
  rebind();
}
function afterLogin(after) {
  // move work done before logging in into the account
  var local = LocalStore.all(); var ids = Object.keys(local);
  var openId = project && store() === ServerStore && project.id && local[project.id] ? project.id : null;
  var finish = function (moved) {
    if (after) return after();
    if (openId && moved[openId]) { openLoaded(moved[openId]); return; }
    if (project && !readOnly) { openLoaded(project); return; }
    if (!$('#home').hidden) renderHome();
  };
  if (!ids.length) return finish({});
  confirmBox('Keep your work?', 'You made ' + ids.length + ' project' + (ids.length > 1 ? 's' : '') + ' on this computer before logging in. Move ' + (ids.length > 1 ? 'them' : 'it') + ' into your account?', 'Move into my account', function () {
    var moved = {};
    ids.reduce(function (pr, id) {
      return pr.then(function () { return ServerStore.create(local[id]).then(function (np) { moved[id] = np; return LocalStore.remove(id); }); });
    }, Promise.resolve()).then(function () { toast('Moved into your account'); finish(moved); }).catch(function (e) { toast(e.message); finish(moved); });
  });
}
function mentorTools() {
  modal('Mentor: reset a password', '<label class="field">Mentor password<input id="mPass" type="password"></label><label class="field">Coder’s username<input id="mUser" autocapitalize="none"></label><label class="field">New password for them<input id="mNew"></label><p class="err" id="mErr"></p>',
    [{ label: 'Cancel' }, { label: 'Reset password', cls: 'primary', primary: true, keep: true, onClick: function (close) {
      api('POST', 'mentor', { action: 'reset', mentorPassword: $('#mPass').value, username: $('#mUser').value.trim(), newPassword: $('#mNew').value })
        .then(function () { close(); toast('Password reset'); }).catch(function (e) { $('#mErr').textContent = e.message; });
      return false;
    } }]);
}
$('#accountBtn').onclick = function () {
  if (!server || !token) return openLogin();
  modal('Your account', '<p>You’re logged in as <b>' + esc(me) + '</b>. Your projects save to the club server, so they’ll be here next week on any computer.</p><p>Log out when you finish so the next person can’t open your projects.</p>',
    [{ label: 'Close' }, { label: 'Log out', cls: 'danger', onClick: function () {
      saveNow().then(function () { return api('POST', 'logout').catch(function () {}); }).then(function () { logoutLocal(); goHome(); toast('Logged out'); });
    } }]);
};

// ---------------------------------------------------------------- boot
initEditor();
initDocHover();
applyTheme();
applyPanels();
detectServer().then(function (h) {
  server = h;
  if (!server) { token = null; me = null; }
  renderAccount();
  var go = function () {
    $('#boot').hidden = true;
    var sid = /[?&]share=([a-z0-9]+)/.exec(location.search);
    if (server && sid) {
      api('GET', 'shared/' + sid[1]).then(function (p) { openLoaded(p, { readOnly: true, sharedFrom: { owner: p.owner } }); })
        .catch(function (e) { toast(e.message); goHome(); });
      return;
    }
    goHome();
  };
  if (server && token) {
    api('GET', 'me').then(function (r) {
      me = r.username; ls.set('spark.me', me);
      if (r.settings && r.settings.theme) { settings = Object.assign(settings, r.settings); ls.set('spark.settings', settings); applyTheme(); }
      renderAccount();
    }).catch(function (e) { if (e.status === 401) logoutLocal(); }).then(go);
  } else go();
});
})();
