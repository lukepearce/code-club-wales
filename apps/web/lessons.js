/* Spark tutorials. Each lesson has a starter project and steps.
   A step: { title, intro (HTML), code: [{ file, text }], outro (HTML), check(c) }.
   In code text, start a line with "+ " to highlight it as new.
   check(c) returns true when the step is done, or a hint (string). c.code(name) gives a file's code without
   comments, c.has(name) says whether a file exists. */
(function () {
  'use strict';
  function svg(s) { return 'data:image/svg+xml;base64,' + btoa(s); }

  // Original drawings for the meme generator (made for Spark, free to use).
  var FROG = svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 450"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7cc7ff"/><stop offset="1" stop-color="#c9ecff"/></linearGradient></defs><rect width="600" height="450" fill="url(#s)"/><rect y="360" width="600" height="90" fill="#5fae6b"/><ellipse cx="300" cy="300" rx="190" ry="120" fill="#4caf50"/><ellipse cx="300" cy="320" rx="150" ry="80" fill="#8bd88f"/><circle cx="210" cy="190" r="70" fill="#4caf50"/><circle cx="390" cy="190" r="70" fill="#4caf50"/><circle cx="210" cy="185" r="50" fill="#fff"/><circle cx="390" cy="185" r="50" fill="#fff"/><circle cx="218" cy="190" r="22" fill="#1b1b2f"/><circle cx="382" cy="190" r="22" fill="#1b1b2f"/><circle cx="226" cy="182" r="7" fill="#fff"/><circle cx="390" cy="182" r="7" fill="#fff"/><ellipse cx="300" cy="300" rx="46" ry="40" fill="#1b1b2f"/><ellipse cx="300" cy="318" rx="26" ry="14" fill="#ff7a8a"/><ellipse cx="200" cy="290" rx="24" ry="12" fill="#ff9aa8" opacity=".6"/><ellipse cx="400" cy="290" rx="24" ry="12" fill="#ff9aa8" opacity=".6"/></svg>');
  var ROBOT = svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 450"><rect width="600" height="450" fill="#ffb15c"/><circle cx="90" cy="80" r="40" fill="#ffc985"/><circle cx="520" cy="380" r="60" fill="#ffc985"/><rect x="290" y="40" width="20" height="60" fill="#5b6475"/><circle cx="300" cy="40" r="18" fill="#ff5d73"/><rect x="150" y="100" width="300" height="250" rx="40" fill="#b8c1d1"/><rect x="170" y="120" width="260" height="210" rx="30" fill="#d9e0ea"/><rect x="120" y="190" width="30" height="80" rx="12" fill="#5b6475"/><rect x="450" y="190" width="30" height="80" rx="12" fill="#5b6475"/><rect x="200" y="160" width="80" height="70" rx="14" fill="#1b1b2f"/><rect x="320" y="160" width="80" height="70" rx="14" fill="#1b1b2f"/><rect x="222" y="178" width="36" height="34" rx="8" fill="#5df2ff"/><rect x="342" y="178" width="36" height="34" rx="8" fill="#5df2ff"/><rect x="220" y="260" width="160" height="40" rx="10" fill="#1b1b2f"/><g fill="#5df2ff"><rect x="232" y="270" width="20" height="20" rx="3"/><rect x="262" y="270" width="20" height="20" rx="3"/><rect x="292" y="270" width="20" height="20" rx="3"/><rect x="322" y="270" width="20" height="20" rx="3"/><rect x="352" y="270" width="16" height="20" rx="3"/></g></svg>');
  var SPACE = svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 450"><rect width="600" height="450" fill="#14123a"/><g fill="#fff"><circle cx="60" cy="60" r="3"/><circle cx="150" cy="120" r="2"/><circle cx="520" cy="70" r="3"/><circle cx="460" cy="160" r="2"/><circle cx="90" cy="330" r="2"/><circle cx="560" cy="300" r="3"/><circle cx="300" cy="40" r="2"/><circle cx="240" cy="400" r="2"/><circle cx="380" cy="420" r="3"/><circle cx="30" cy="200" r="2"/></g><circle cx="320" cy="250" r="120" fill="#ff7a59"/><circle cx="280" cy="210" r="28" fill="#ff9b80"/><circle cx="360" cy="300" r="18" fill="#e0603f"/><circle cx="350" cy="200" r="12" fill="#e0603f"/><ellipse cx="320" cy="250" rx="210" ry="44" fill="none" stroke="#ffd166" stroke-width="14" transform="rotate(-14 320 250)"/><g transform="translate(110 150) rotate(30)"><rect x="-14" y="-40" width="28" height="70" rx="14" fill="#e3e7f1"/><circle cx="0" cy="-12" r="8" fill="#5ac8fa"/><path d="M-14 20 L-26 38 L-14 32 Z M14 20 L26 38 L14 32 Z" fill="#ff5d73"/><path d="M-8 30 Q0 58 8 30 Z" fill="#ffd166"/></g></svg>');

  var MEME_CSS = 'body {\n  font-family: "Segoe UI", sans-serif;\n  background: #f4f1ff;\n  color: #222;\n  padding: 20px;\n}\n\nh1 {\n  color: #6c4cff;\n}\n\n/* The meme: a picture with text on top */\n.meme {\n  position: relative;\n  width: 100%;\n  max-width: 480px;\n}\n\n.meme img {\n  display: block;\n  width: 100%;\n  border-radius: 12px;\n}\n\n.meme-text {\n  position: absolute;\n  left: 0;\n  right: 0;\n  margin: 0;\n  padding: 0 12px;\n  text-align: center;\n  font-family: Impact, "Arial Black", sans-serif;\n  font-size: 36px;\n  text-transform: uppercase;\n  color: white;\n  text-shadow: 2px 2px 0 #000, -2px -2px 0 #000, 2px -2px 0 #000, -2px 2px 0 #000;\n}\n\n.top {\n  top: 10px;\n}\n\n.bottom {\n  bottom: 10px;\n}\n\n/* The boxes and buttons */\n.controls {\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n  max-width: 480px;\n  margin-top: 16px;\n}\n\ninput, button {\n  font-size: 18px;\n  padding: 8px 12px;\n  border-radius: 8px;\n  border: 2px solid #c9bfff;\n}\n\nbutton {\n  background: #6c4cff;\n  color: white;\n  border: none;\n  cursor: pointer;\n}\n';

  var meme = {
    id: 'meme-generator',
    title: 'Meme Generator',
    sub: 'React · components, props and state',
    level: 'Know a bit of HTML',
    art: '<svg class="art" viewBox="0 0 200 96" preserveAspectRatio="xMidYMid slice"><rect width="200" height="96" fill="#2a2150"/><rect x="50" y="10" width="100" height="76" rx="8" fill="#7cc7ff"/><ellipse cx="100" cy="66" rx="34" ry="20" fill="#4caf50"/><circle cx="86" cy="48" r="9" fill="#fff"/><circle cx="114" cy="48" r="9" fill="#fff"/><circle cx="87" cy="49" r="4" fill="#1b1b2f"/><circle cx="113" cy="49" r="4" fill="#1b1b2f"/><ellipse cx="100" cy="68" rx="7" ry="6" fill="#1b1b2f"/><text x="100" y="26" text-anchor="middle" font-family="Impact,Arial Black,sans-serif" font-size="11" fill="#fff" stroke="#000" stroke-width=".6">WHEN THE CODE</text><text x="100" y="82" text-anchor="middle" font-family="Impact,Arial Black,sans-serif" font-size="11" fill="#fff" stroke="#000" stroke-width=".6">WORKS</text></svg>',
    project: {
      name: 'Meme Generator', kind: 'web', libs: ['react'],
      files: [
        { name: 'index.html', content: '<!DOCTYPE html>\n<html>\n  <head>\n    <title>Meme Generator</title>\n    <link rel="stylesheet" href="style.css">\n  </head>\n  <body>\n    <div id="root"></div>\n    <script src="main.jsx"></script>\n  </body>\n</html>\n' },
        { name: 'main.jsx', content: 'import { createRoot } from "react-dom/client";\nimport App from "./App.jsx";\n\n// Draw the App component inside <div id="root">\ncreateRoot(document.getElementById("root")).render(<App />);\n' },
        { name: 'App.jsx', content: 'export default function App() {\n  return (\n    <main>\n      <h1>Meme Generator</h1>\n    </main>\n  );\n}\n' },
        { name: 'style.css', content: MEME_CSS },
        { name: 'frog.svg', type: 'image', content: FROG },
        { name: 'robot.svg', type: 'image', content: ROBOT },
        { name: 'space.svg', type: 'image', content: SPACE }
      ]
    },
    steps: [
      {
        title: 'Meet your first component',
        intro: '<p>A React app is built from <b>components</b>. A component is a function that gives back what to show on the screen.</p><p>Open <code>App.jsx</code>. The bit that looks like HTML is called <b>JSX</b>. It goes inside <code>return ( … )</code>.</p><p><b>Your turn:</b> change the title to a name for your meme generator, then press <b>Run</b>.</p>',
        code: [{ file: 'App.jsx', text: 'export default function App() {\n  return (\n    <main>\n+      <h1>The Meme Machine</h1>\n    </main>\n  );\n}' }],
        outro: '<p><code>export default</code> means other files can use this component. <code>main.jsx</code> imports it and draws it on the page.</p>',
        check: function (c) {
          var app = c.code('App.jsx');
          if (!/<h1>[\s\S]+?<\/h1>/.test(app)) return 'Keep the <h1> and </h1> tags. Just change the words between them.';
          if (/<h1>\s*Meme Generator\s*<\/h1>/.test(app)) return 'Change the words between <h1> and </h1> to your own title.';
          return true;
        }
      },
      {
        title: 'Show a picture',
        intro: '<p>Your project already has three pictures: <code>frog.svg</code>, <code>robot.svg</code> and <code>space.svg</code>. Click them in the file list to see them.</p><p>Add a box for the meme with a picture inside. In JSX, you write <code>className</code> instead of <code>class</code>, and tags with nothing inside end with <code>/&gt;</code>.</p>',
        code: [{ file: 'App.jsx', text: 'export default function App() {\n  return (\n    <main>\n      <h1>The Meme Machine</h1>\n+      <div className="meme">\n+        <img src="frog.svg" alt="A surprised frog" />\n+      </div>\n    </main>\n  );\n}' }],
        outro: '<p>The <code>alt</code> text describes the picture for people who use screen readers. Always add one.</p>',
        check: function (c) {
          var app = c.code('App.jsx');
          if (!/<div\s+className=["']meme["']\s*>/.test(app)) return 'Add <div className="meme"> … </div>. Check you wrote className, not class.';
          if (!/<img\b[^>]*\bsrc=/.test(app)) return 'Put an <img src="frog.svg" … /> inside the meme box.';
          if (!/<img\b[^>]*\balt=/.test(app)) return 'Give the picture some alt text, like alt="A surprised frog".';
          if (!/<img\b[^>]*\/>/.test(app)) return 'An <img> has nothing inside it, so end it with /> in JSX.';
          return true;
        }
      },
      {
        title: 'Add the meme text',
        intro: '<p>Memes have text at the top and bottom. Add two paragraphs inside the meme box. The CSS in <code>style.css</code> already puts them over the picture, using the classes <code>top</code> and <code>bottom</code>.</p>',
        code: [{ file: 'App.jsx', text: '      <div className="meme">\n        <img src="frog.svg" alt="A surprised frog" />\n+        <p className="meme-text top">When the code works</p>\n+        <p className="meme-text bottom">first time</p>\n      </div>' }],
        outro: '<p>Run it. Change the words to make it funny!</p>',
        check: function (c) {
          var app = c.code('App.jsx');
          if (!/className=["']meme-text top["']/.test(app)) return 'Add <p className="meme-text top">…</p> inside the meme box.';
          if (!/className=["']meme-text bottom["']/.test(app)) return 'Add <p className="meme-text bottom">…</p> as well.';
          return true;
        }
      },
      {
        title: 'Give it a memory with useState',
        intro: '<p>Right now the text is typed straight into the JSX. To let people change it, the component needs to <b>remember</b> it. That’s what <code>useState</code> does.</p><p><code>useState("…")</code> gives you two things: the value, and a function to change it. When you change it, React redraws the component for you.</p>',
        code: [{ file: 'App.jsx', text: '+import { useState } from "react";\n\nexport default function App() {\n+  const [topText, setTopText] = useState("When the code works");\n+  const [bottomText, setBottomText] = useState("first time");\n\n  return (\n    <main>\n      <h1>The Meme Machine</h1>\n      <div className="meme">\n        <img src="frog.svg" alt="A surprised frog" />\n+        <p className="meme-text top">{topText}</p>\n+        <p className="meme-text bottom">{bottomText}</p>\n      </div>\n    </main>\n  );\n}' }],
        outro: '<p>Curly brackets <code>{ }</code> in JSX mean “put the value of this JavaScript here”. It should look the same as before, but now the text lives in state.</p>',
        check: function (c) {
          var app = c.code('App.jsx');
          if (!/import\s*\{[^}]*\buseState\b[^}]*\}\s*from\s*["']react["']/.test(app)) return 'Add import { useState } from "react"; at the very top of App.jsx.';
          if (!/const\s*\[\s*topText\s*,\s*setTopText\s*\]\s*=\s*useState\(/.test(app)) return 'Make the top text state: const [topText, setTopText] = useState("…");';
          if (!/const\s*\[\s*bottomText\s*,\s*setBottomText\s*\]\s*=\s*useState\(/.test(app)) return 'Make the bottom text state too: const [bottomText, setBottomText] = useState("…");';
          if (!/\{\s*topText\s*\}/.test(app) || !/\{\s*bottomText\s*\}/.test(app)) return 'Show the state in the JSX with {topText} and {bottomText}.';
          return true;
        }
      },
      {
        title: 'Type your own text',
        intro: '<p>Now add two text boxes. Each one shows the state as its <code>value</code>, and when you type, <code>onChange</code> calls the setter with the new text.</p><p>This is called a <b>controlled input</b>: React state is the one place the text lives.</p>',
        code: [{ file: 'App.jsx', text: '      </div>\n\n+      <div className="controls">\n+        <input\n+          value={topText}\n+          onChange={(e) => setTopText(e.target.value)}\n+        />\n+        <input\n+          value={bottomText}\n+          onChange={(e) => setBottomText(e.target.value)}\n+        />\n+      </div>\n    </main>' }],
        outro: '<p>Run it and type in the boxes. The meme changes as you type!</p>',
        check: function (c) {
          var app = c.code('App.jsx');
          if ((app.match(/<input\b/g) || []).length < 2) return 'Add two <input /> boxes inside <div className="controls">.';
          if (!/value=\{\s*topText\s*\}/.test(app) || !/value=\{\s*bottomText\s*\}/.test(app)) return 'Give each input a value: value={topText} and value={bottomText}.';
          if (!/setTopText\(\s*e\.target\.value\s*\)/.test(app) || !/setBottomText\(\s*e\.target\.value\s*\)/.test(app)) return 'Each input needs onChange={(e) => setTopText(e.target.value)} (and the same with setBottomText).';
          return true;
        }
      },
      {
        title: 'Make a reusable component',
        intro: '<p>The two text paragraphs are nearly the same. Good engineers don’t repeat themselves: let’s make a <b>MemeText</b> component and use it twice.</p><p>Press <b>+</b> in the files list and make a file called <code>MemeText.jsx</code>. Components get their settings through <b>props</b>.</p>',
        code: [
          { file: 'MemeText.jsx', text: '+export default function MemeText({ text, position }) {\n+  return <p className={"meme-text " + position}>{text}</p>;\n+}' },
          { file: 'App.jsx', text: 'import { useState } from "react";\n+import MemeText from "./MemeText.jsx";\n\n…\n      <div className="meme">\n        <img src="frog.svg" alt="A surprised frog" />\n+        <MemeText text={topText} position="top" />\n+        <MemeText text={bottomText} position="bottom" />\n      </div>' }
        ],
        outro: '<p>Component names start with a capital letter, so React can tell <code>&lt;MemeText&gt;</code> apart from normal tags like <code>&lt;p&gt;</code>. Now if you want to change how meme text works, there’s only one place to change.</p>',
        check: function (c) {
          if (!c.has('MemeText.jsx')) return 'Make a new file called MemeText.jsx with the + button above the files list.';
          var mt = c.code('MemeText.jsx'), app = c.code('App.jsx');
          if (!/export\s+default\s+function\s+MemeText\s*\(/.test(mt)) return 'In MemeText.jsx, write export default function MemeText({ text, position }) { … }';
          if (!/\{\s*text\s*\}/.test(mt)) return 'MemeText should show its text prop with {text}.';
          if (!/import\s+MemeText\s+from\s+["']\.\/MemeText(\.jsx)?["']/.test(app)) return 'In App.jsx, add import MemeText from "./MemeText.jsx"; near the top.';
          if ((app.match(/<MemeText\b/g) || []).length < 2) return 'Use <MemeText … /> twice in App.jsx, once for the top and once for the bottom.';
          if (!/position=["']top["']/.test(app) || !/position=["']bottom["']/.test(app)) return 'Give each MemeText a position: position="top" and position="bottom".';
          return true;
        }
      },
      {
        title: 'Choose a picture',
        intro: '<p>Let’s add a button that changes the picture. First, make a list of pictures <b>outside</b> the component (it never changes, so it doesn’t need to be state). Then keep the current picture in state.</p>',
        code: [{ file: 'App.jsx', text: 'import MemeText from "./MemeText.jsx";\n\n+const pictures = ["frog.svg", "robot.svg", "space.svg"];\n\nexport default function App() {\n+  const [picture, setPicture] = useState(pictures[0]);\n  const [topText, setTopText] = useState("When the code works");\n  …\n\n+  function nextPicture() {\n+    const next = (pictures.indexOf(picture) + 1) % pictures.length;\n+    setPicture(pictures[next]);\n+  }\n\n  return (\n    …\n+        <img src={picture} alt="Meme picture" />\n    …\n      <div className="controls">\n        …\n+        <button onClick={nextPicture}>Next picture</button>\n      </div>' }],
        outro: '<p><code>%</code> gives the remainder after dividing, so after the last picture it goes back to the first. Notice <code>onClick={nextPicture}</code> with no brackets after it: you give React the function, and React calls it on each click.</p>',
        check: function (c) {
          var app = c.code('App.jsx');
          if (!/const\s+pictures\s*=\s*\[[^\]]*\.svg[^\]]*\.svg/.test(app)) return 'Make a list of pictures: const pictures = ["frog.svg", "robot.svg", "space.svg"];';
          if (!/const\s*\[\s*picture\s*,\s*setPicture\s*\]\s*=\s*useState\(/.test(app)) return 'Keep the picture in state: const [picture, setPicture] = useState(pictures[0]);';
          if (!/src=\{\s*picture\s*\}/.test(app)) return 'Make the <img> use the state: src={picture}';
          if (!/onClick=\{/.test(app) || !/setPicture\(/.test(app)) return 'Add a button with onClick that calls setPicture with the next picture.';
          return true;
        }
      },
      {
        title: 'Upload your own picture',
        intro: '<p>Let people use their own picture. An <code>&lt;input type="file"&gt;</code> lets them choose one, and <code>URL.createObjectURL</code> turns the file into an address the <code>&lt;img&gt;</code> can show.</p><p>Write the handler as a named function. Named functions make code easier to read than long code inside the JSX.</p>',
        code: [{ file: 'App.jsx', text: '+  function handleUpload(e) {\n+    const file = e.target.files[0];\n+    if (file) {\n+      setPicture(URL.createObjectURL(file));\n+    }\n+  }\n\n  return (\n    …\n      <div className="controls">\n        …\n+        <input type="file" accept="image/*" onChange={handleUpload} />\n      </div>' }],
        outro: '<p>The <code>if (file)</code> check matters: if someone opens the picker and presses Cancel, there’s no file, and the code would break without it.</p>',
        check: function (c) {
          var app = c.code('App.jsx');
          if (!/type=["']file["']/.test(app)) return 'Add <input type="file" accept="image/*" onChange={handleUpload} /> inside the controls.';
          if (!/URL\.createObjectURL\(/.test(app)) return 'In handleUpload, use URL.createObjectURL(file) and pass it to setPicture.';
          if (!/files\[0\]/.test(app)) return 'Get the chosen file with e.target.files[0].';
          return true;
        }
      },
      {
        title: 'Make it yours',
        intro: '<p><b>You built a React app!</b> You used components, props, state, events and more than one file. That’s how real React apps are made.</p><p>Pick a challenge:</p><ul><li><b>Text size:</b> add <code>const [size, setSize] = useState(36)</code>, an <code>&lt;input type="range" min="16" max="72"&gt;</code>, and pass <code>style={{ fontSize: size }}</code> into MemeText.</li><li><b>Text colour:</b> try <code>&lt;input type="color"&gt;</code> and a <code>color</code> prop.</li><li><b>Random:</b> a button that picks a random picture and random words from lists.</li><li><b>Your own pictures:</b> add images with the picture button in the files list, then add them to <code>pictures</code>.</li></ul><p>Remember to <b>Keep a copy</b> before you log off.</p>',
        code: [],
        outro: '',
        check: function () { return true; }
      }
    ]
  };

  var dodge = {
    id: 'dodge-game',
    title: 'Dodge Game',
    sub: 'KAPLAY · components, events and scenes',
    level: 'Know variables and functions',
    art: '<svg class="art" viewBox="0 0 200 96" preserveAspectRatio="xMidYMid slice"><rect width="200" height="96" fill="#1e1e3c"/><rect y="76" width="200" height="20" fill="#7fc8ff"/><rect x="120" y="44" width="16" height="32" fill="#ffb4ff" stroke="#fff" stroke-width="2"/><rect x="160" y="56" width="16" height="20" fill="#ffb4ff" stroke="#fff" stroke-width="2"/><ellipse cx="56" cy="40" rx="15" ry="13" fill="#9be37a"/><circle cx="51" cy="37" r="2.5" fill="#1e1e3c"/><circle cx="61" cy="37" r="2.5" fill="#1e1e3c"/><path d="M50 45q6 5 12 0" stroke="#1e1e3c" stroke-width="2" fill="none"/><text x="14" y="20" font-family="Consolas,monospace" font-size="12" fill="#fff">SCORE 128</text></svg>',
    project: {
      name: 'Dodge Game', kind: 'web', libs: ['kaplay'],
      files: [
        { name: 'index.html', content: '<!DOCTYPE html>\n<html>\n  <head>\n    <title>Dodge Game</title>\n    <link rel="stylesheet" href="style.css">\n  </head>\n  <body>\n    <script src="game.js"></script>\n  </body>\n</html>\n' },
        { name: 'game.js', content: '// Your game goes here. Follow the steps on the left!\n' },
        { name: 'style.css', content: 'html, body {\n  margin: 0;\n  height: 100%;\n  background: #111;\n  overflow: hidden;\n}\n' }
      ]
    },
    steps: [
      {
        title: 'Start the game',
        intro: '<p><b>KAPLAY</b> is a library for making games. Everything in a KAPLAY game is a <b>game object</b>, and you build each object from a list of <b>components</b>. Each component gives it one ability.</p><p>Start KAPLAY, load the built-in character “bean”, and add a bean to the screen.</p>',
        code: [{ file: 'game.js', text: '+kaplay({ width: 640, height: 400, background: "#1e1e3c", letterbox: true });\n+loadBean();\n\n+add([\n+  sprite("bean"),\n+  pos(80, 40),\n+]);' }],
        outro: '<p>Press <b>Run</b>. <code>sprite("bean")</code> makes it look like bean, and <code>pos(80, 40)</code> puts it 80 pixels from the left and 40 from the top. Try changing the numbers.</p>',
        check: function (c) {
          var g = c.code('game.js');
          if (!/\bkaplay\s*\(/.test(g)) return 'Start with kaplay({ … }); at the top.';
          if (!/\bloadBean\s*\(\s*\)/.test(g)) return 'Load the character with loadBean();';
          if (!/\badd\s*\(\s*\[[\s\S]*sprite\(\s*["']bean["']\s*\)/.test(g)) return 'Add the bean: add([ sprite("bean"), pos(80, 40) ]);';
          return true;
        }
      },
      {
        title: 'Gravity and a floor',
        intro: '<p>Let’s make bean fall and land. We need three things:</p><ul><li><code>setGravity</code> to turn gravity on</li><li><code>area()</code> and <code>body()</code> on bean, so it can bump into things and fall</li><li>a floor with <code>body({ isStatic: true })</code>, so it holds still</li></ul><p>Store bean in a <code>const</code> called <code>player</code>, so we can talk to it later.</p>',
        code: [{ file: 'game.js', text: 'kaplay({ width: 640, height: 400, background: "#1e1e3c", letterbox: true });\nloadBean();\n+setGravity(1600);\n\n+const player = add([\n  sprite("bean"),\n  pos(80, 40),\n+  area(),\n+  body(),\n]);\n\n+// The floor\n+add([\n+  rect(width(), 48),\n+  pos(0, height() - 48),\n+  area(),\n+  body({ isStatic: true }),\n+  color(127, 200, 255),\n+]);' }],
        outro: '<p>See how the floor and bean use some of the same components? Components are like Lego: small pieces you can mix in any object.</p>',
        check: function (c) {
          var g = c.code('game.js');
          if (!/\bsetGravity\s*\(/.test(g)) return 'Turn gravity on with setGravity(1600);';
          if (!/const\s+player\s*=\s*add\s*\(/.test(g)) return 'Store the bean: const player = add([ … ]);';
          if (!/\barea\s*\(/.test(g) || !/\bbody\s*\(\s*\)/.test(g)) return 'Give the player area() and body() components.';
          if (!/isStatic\s*:\s*true/.test(g)) return 'Add a floor with body({ isStatic: true }) so it doesn’t fall too.';
          return true;
        }
      },
      {
        title: 'Jump!',
        intro: '<p>Games react to <b>events</b>, like a key press. <code>onKeyPress</code> runs your function each time a key is pressed.</p><p>Only jump if bean is standing on something, or players could jump forever in the air.</p>',
        code: [{ file: 'game.js', text: '+onKeyPress("space", () => {\n+  if (player.isGrounded()) {\n+    player.jump();\n+  }\n+});' }],
        outro: '<p>Run it, click the game, and press <b>space</b>. If the keys don’t work, click on the game first so it’s listening.</p>',
        check: function (c) {
          var g = c.code('game.js');
          if (!/onKeyPress\(\s*["']space["']/.test(g)) return 'Listen for the space key: onKeyPress("space", () => { … });';
          if (!/player\.jump\s*\(/.test(g)) return 'Inside it, call player.jump();';
          if (!/player\.isGrounded\s*\(/.test(g)) return 'Only jump when player.isGrounded() is true.';
          return true;
        }
      },
      {
        title: 'Trees that move',
        intro: '<p>Now for something to dodge. Write a function that adds a tree, then asks KAPLAY to run the same function again after a random wait. That keeps the trees coming.</p><ul><li><code>move(LEFT, 240)</code> slides the tree left</li><li><code>"tree"</code> is a <b>tag</b>, a name for this kind of object</li><li><code>offscreen({ destroy: true })</code> removes trees that leave the screen, so the game doesn’t fill up with thousands of them</li></ul>',
        code: [{ file: 'game.js', text: '+function spawnTree() {\n+  add([\n+    rect(48, rand(32, 96)),\n+    area(),\n+    outline(4),\n+    pos(width(), height() - 48),\n+    anchor("botleft"),\n+    color(255, 180, 255),\n+    move(LEFT, 240),\n+    offscreen({ destroy: true }),\n+    "tree",\n+  ]);\n+  wait(rand(0.5, 1.5), spawnTree);\n+}\n\n+spawnTree();' }],
        outro: '<p>Cleaning up things you’ve finished with is a big part of good engineering. Games, apps and websites all slow down if they never tidy up.</p>',
        check: function (c) {
          var g = c.code('game.js');
          if (!/function\s+spawnTree\s*\(/.test(g)) return 'Write a function called spawnTree() { … }.';
          if (!/move\(\s*LEFT/.test(g)) return 'Give the tree move(LEFT, 240) so it slides towards bean.';
          if (!/["']tree["']/.test(g)) return 'Tag the tree by adding "tree" at the end of its component list.';
          if (!/wait\([\s\S]*?,\s*spawnTree\s*\)/.test(g)) return 'At the end of spawnTree, call wait(rand(0.5, 1.5), spawnTree); to make the next tree.';
          if (!/\bspawnTree\s*\(\s*\)\s*;?\s*$/m.test(g.replace(/function\s+spawnTree\s*\(\s*\)/, ''))) return 'Call spawnTree(); once, after the function, to start the trees.';
          return true;
        }
      },
      {
        title: 'Crash!',
        intro: '<p>When bean hits a tree, something should happen. <code>player.onCollide("tree", …)</code> runs your function when bean touches anything tagged <code>"tree"</code>. That’s why tags are useful.</p>',
        code: [{ file: 'game.js', text: '+player.onCollide("tree", () => {\n+  addKaboom(player.pos);\n+  shake();\n+});' }],
        outro: '<p>Kaboom! Next we’ll keep score and end the game properly.</p>',
        check: function (c) {
          var g = c.code('game.js');
          if (!/player\.onCollide\(\s*["']tree["']/.test(g)) return 'Use player.onCollide("tree", () => { … });';
          if (!/\bshake\s*\(/.test(g) && !/addKaboom\s*\(/.test(g)) return 'Inside onCollide, do something: try addKaboom(player.pos); and shake();';
          return true;
        }
      },
      {
        title: 'Keep score',
        intro: '<p>The longer you survive, the higher your score. Keep the score in a variable, show it with a <code>text()</code> object, and add to it every frame with <code>onUpdate</code>.</p>',
        code: [{ file: 'game.js', text: '+let score = 0;\n\n+const scoreLabel = add([\n+  text(score),\n+  pos(24, 24),\n+]);\n\n+onUpdate(() => {\n+  score++;\n+  scoreLabel.text = score;\n+});' }],
        outro: '<p><code>let</code> is for values that change (the score). <code>const</code> is for things that stay the same thing (the label object). Choosing the right one helps other people understand your code.</p>',
        check: function (c) {
          var g = c.code('game.js');
          if (!/let\s+score\s*=\s*0/.test(g)) return 'Make the score: let score = 0;';
          if (!/const\s+scoreLabel\s*=\s*add\(\s*\[\s*text\(/.test(g)) return 'Show it: const scoreLabel = add([ text(score), pos(24, 24) ]);';
          if (!/onUpdate\(/.test(g) || !/scoreLabel\.text\s*=/.test(g)) return 'In onUpdate, add 1 to score and set scoreLabel.text = score;';
          return true;
        }
      },
      {
        title: 'Game over and play again',
        intro: '<p>Games have screens: playing, game over, maybe a menu. In KAPLAY these are <b>scenes</b>.</p><p>This step is a <b>refactor</b>: moving code around to make it better organised, without changing what it does. Put everything after <code>setGravity</code> inside <code>scene("game", () =&gt; { … })</code>. Then add a <code>"lose"</code> scene, and go there when bean crashes.</p>',
        code: [{ file: 'game.js', text: 'kaplay({ width: 640, height: 400, background: "#1e1e3c", letterbox: true });\nloadBean();\nsetGravity(1600);\n\n+scene("game", () => {\n  const player = add([ … ]);\n  // …the floor, jumping, trees and score go in here too…\n\n  player.onCollide("tree", () => {\n    addKaboom(player.pos);\n    shake();\n+    go("lose", score);\n  });\n+});\n\n+scene("lose", (score) => {\n+  add([\n+    text("Game over!\\nScore: " + score),\n+    pos(center()),\n+    anchor("center"),\n+  ]);\n+  onKeyPress("space", () => go("game"));\n+});\n\n+go("game");' }],
        outro: '<p>Select the code you want to move, press <b>Tab</b> to indent it, and check the brackets line up. Each scene starts fresh, so the score goes back to 0 when you play again.</p>',
        check: function (c) {
          var g = c.code('game.js');
          if (!/scene\(\s*["']game["']/.test(g)) return 'Wrap the game in scene("game", () => { … });';
          if (!/scene\(\s*["']lose["']/.test(g)) return 'Add a game over scene: scene("lose", (score) => { … });';
          if (!/go\(\s*["']lose["']/.test(g)) return 'When bean crashes, go to the lose scene: go("lose", score);';
          if (!/go\(\s*["']game["']/.test(g)) return 'Start the game at the bottom with go("game"); and restart it from the lose scene.';
          return true;
        }
      },
      {
        title: 'Make it yours',
        intro: '<p><b>You made a game!</b> You used components, tags, events, a function that schedules itself, and scenes. That’s the same way big games are organised.</p><p>Pick a challenge:</p><ul><li><b>Speed up:</b> make the trees faster as the score goes up. Store the speed in a variable and use it in <code>move(LEFT, speed)</code>.</li><li><b>High score:</b> keep a <code>let best = 0</code> outside the scenes and show it on the game over screen.</li><li><b>Coins:</b> add objects tagged <code>"coin"</code> that give you points when you touch them. Use <code>destroy(coin)</code> to collect them.</li><li><b>Your own character:</b> add a picture with the picture button in the files list, then use <code>loadSprite("me", "me.png")</code> and <code>sprite("me")</code>.</li></ul><p>Remember to <b>Keep a copy</b> before you log off.</p>',
        code: [],
        outro: '',
        check: function () { return true; }
      }
    ]
  };

  window.SPARK_LESSONS = [meme, dodge];
})();
