/* Hover help for Spark Editor. p5.js help comes from vendor/docs/p5.json (built from p5's own reference);
   everything else is written here, in kid-friendly words.
   D('name(param, [optionalParam])', 'What it does.', { param: 'what it is' }, 'what it gives back')
   A name starting with "." is a method or property on something, like .push or t.forward. */
(function () {
  'use strict';
  function D(sig, d, p, r) {
    var m = /^([^(]+)(?:\((.*)\))?$/.exec(sig);
    var name = m[1].trim(), e;
    if (m[2] === undefined) e = { k: 'v', d: d };
    else {
      var params = m[2].trim() ? m[2].split(/\s*,\s*/).map(function (x) {
        var o = /^\[.*\]$/.test(x); var n = x.replace(/[[\]]/g, '');
        return { n: n, d: (p && p[n.replace(/^\.\.\.|^\*/, '')]) || '', o: o };
      }) : [];
      e = { k: 'f', d: d, sigs: [{ p: params }] };
      if (r) e.sigs[0].r = { d: r };
    }
    return [name, e];
  }
  function set(list) { var o = {}; list.forEach(function (x) { o[x[0]] = x[1]; }); return o; }

  var js = set([
    D('console.log(...values)', 'Shows values in the console. Brilliant for checking what your code is doing.', { values: 'Anything you want to see. Put commas between several things.' }),
    D('console.warn(...values)', 'Shows a yellow warning in the console.', { values: 'What to show.' }),
    D('console.error(...values)', 'Shows a red error message in the console.', { values: 'What to show.' }),
    D('console.clear()', 'Empties the console.'),
    D('document.getElementById(id)', 'Finds the element on the page with this id, like <p id="score">.', { id: 'The id, in quotes, without a #. Example: "score"' }, 'the element, or null if nothing has that id'),
    D('document.querySelector(selector)', 'Finds the first element that matches a CSS selector.', { selector: 'A CSS selector in quotes, like "#score", ".card" or "button".' }, 'the element, or null'),
    D('document.querySelectorAll(selector)', 'Finds every element that matches a CSS selector.', { selector: 'A CSS selector in quotes, like ".card".' }, 'a list of elements (use .forEach to go through them)'),
    D('document.createElement(tagName)', 'Makes a new element. It isn’t on the page until you add it with appendChild.', { tagName: 'The kind of element, like "div", "p" or "img".' }, 'the new element'),
    D('document.body', 'The <body> of the page. Use document.body.appendChild(…) to add things to the page.'),
    D('.addEventListener(type, listener)', 'Runs your function every time something happens to this element.', { type: 'What to listen for, in quotes: "click", "keydown", "mousemove", "input"…', listener: 'The function to run. It gets an event object with details.' }),
    D('.appendChild(child)', 'Puts an element inside this one, at the end.', { child: 'The element to add (made with document.createElement).' }),
    D('.remove()', 'Takes this element off the page.'),
    D('.textContent', 'The text inside an element. Set it to change the words: el.textContent = "Hi!"'),
    D('.innerHTML', 'The HTML inside an element. Setting it replaces everything inside.'),
    D('.style', 'Change the CSS of one element, like el.style.color = "red" or el.style.left = "20px".'),
    D('.value', 'What’s typed into an <input> or chosen in a <select>. It’s always text, so use Number(…) for maths.'),
    D('.classList', 'The element’s classes. Use .classList.add("big"), .remove("big") or .toggle("big").'),
    D('.toggle(className)', 'Adds the class if it isn’t there, removes it if it is.', { className: 'The class name in quotes, without a dot.' }),
    D('setTimeout(callback, ms)', 'Runs a function once, after a wait.', { callback: 'The function to run.', ms: 'How long to wait, in milliseconds (1000 = 1 second).' }, 'an id you can pass to clearTimeout to cancel it'),
    D('setInterval(callback, ms)', 'Runs a function again and again, with a gap in between.', { callback: 'The function to run.', ms: 'The gap in milliseconds (1000 = 1 second).' }, 'an id you can pass to clearInterval to stop it'),
    D('clearInterval(id)', 'Stops something you started with setInterval.', { id: 'The id that setInterval gave you.' }),
    D('clearTimeout(id)', 'Cancels something you started with setTimeout.', { id: 'The id that setTimeout gave you.' }),
    D('requestAnimationFrame(callback)', 'Runs your function just before the next screen redraw, about 60 times a second if you call it again each time. The smooth way to animate.', { callback: 'The function that draws the next frame.' }),
    D('Math.random()', 'Gives a random number from 0 up to (not including) 1. For a whole number 1–6: Math.floor(Math.random() * 6) + 1', {}, 'a number between 0 and 1'),
    D('Math.floor(x)', 'Rounds a number down to a whole number. 4.9 becomes 4.', { x: 'The number.' }),
    D('Math.ceil(x)', 'Rounds a number up to a whole number. 4.1 becomes 5.', { x: 'The number.' }),
    D('Math.round(x)', 'Rounds to the nearest whole number. 4.5 becomes 5.', { x: 'The number.' }),
    D('Math.abs(x)', 'Makes a number positive. -7 becomes 7.', { x: 'The number.' }),
    D('Math.max(...numbers)', 'Gives the biggest of the numbers.', { numbers: 'Numbers separated by commas.' }),
    D('Math.min(...numbers)', 'Gives the smallest of the numbers.', { numbers: 'Numbers separated by commas.' }),
    D('Math.sqrt(x)', 'Square root. Math.sqrt(9) is 3.', { x: 'The number.' }),
    D('Math.PI', 'π, about 3.14159. Handy for circles and angles.'),
    D('parseInt(text)', 'Turns text like "42" into the number 42.', { text: 'The text to turn into a whole number.' }, 'a number, or NaN if it isn’t one'),
    D('Number(value)', 'Turns text into a number. Number("3.5") is 3.5.', { value: 'What to turn into a number.' }),
    D('String(value)', 'Turns something into text.', { value: 'What to turn into text.' }),
    D('alert(message)', 'Pops up a message box. The page waits until someone presses OK.', { message: 'What to say.' }),
    D('prompt(message, [defaultText])', 'Pops up a box asking the user to type something.', { message: 'The question.', defaultText: 'Text already filled in.' }, 'what they typed (as text), or null if they pressed Cancel'),
    D('confirm(message)', 'Pops up an OK / Cancel question.', { message: 'The question.' }, 'true for OK, false for Cancel'),
    D('.push(...items)', 'Adds things to the end of a list (array).', { items: 'What to add.' }, 'the new length of the list'),
    D('.pop()', 'Takes the last thing off a list and gives it to you.'),
    D('.shift()', 'Takes the first thing off a list and gives it to you.'),
    D('.length', 'How many things are in a list, or how many letters are in some text.'),
    D('.includes(item)', 'Checks if a list (or text) contains something.', { item: 'What to look for.' }, 'true or false'),
    D('.indexOf(item)', 'Finds where something is in a list. The first spot is 0.', { item: 'What to look for.' }, 'its position, or -1 if it isn’t there'),
    D('.forEach(callback)', 'Runs a function once for every item in a list.', { callback: 'A function like (item, index) => { … }.' }),
    D('.map(callback)', 'Makes a new list by changing every item.', { callback: 'A function that gets an item and returns the new one.' }, 'the new list'),
    D('.filter(callback)', 'Makes a new list with only the items you keep.', { callback: 'A function that returns true to keep an item.' }, 'the new list'),
    D('.join([separator])', 'Glues a list together into one piece of text.', { separator: 'What goes between items. Default is a comma.' }),
    D('.split(separator)', 'Chops text into a list.', { separator: 'Where to cut, like " " for each word.' }, 'a list of pieces'),
    D('.toUpperCase()', 'Gives the text in CAPITALS.'),
    D('.toLowerCase()', 'Gives the text in lowercase.'),
    D('JSON.stringify(value)', 'Turns a list or object into text, so you can save or show it.', { value: 'The thing to turn into text.' }),
    D('JSON.parse(text)', 'Turns JSON text back into a list or object.', { text: 'Text made by JSON.stringify.' }),
    D('localStorage.setItem(key, value)', 'Saves some text in this browser. Library computers wipe it when you log off!', { key: 'A name for it.', value: 'The text to save.' }),
    D('localStorage.getItem(key)', 'Gets text you saved with setItem.', { key: 'The name you saved it under.' }, 'the text, or null if nothing was saved')
  ]);

  var py = set([
    D('print(*values, [sep], [end])', 'Shows things in the console.', { values: 'What to show. Put commas between several things.', sep: 'What goes between them. Default is a space.', end: 'What goes at the end. Default is a new line.' }),
    D('input([prompt])', 'Asks the user to type something and waits for Enter.', { prompt: 'The question to show.' }, 'what they typed, as text. Use int(…) if you want a number'),
    D('int(x)', 'Turns text or a decimal into a whole number. int("7") is 7, int(3.9) is 3.', { x: 'What to turn into a whole number.' }),
    D('float(x)', 'Turns text into a decimal number. float("2.5") is 2.5.', { x: 'What to turn into a number.' }),
    D('str(x)', 'Turns something into text, so you can join it with + like "Score: " + str(score).', { x: 'What to turn into text.' }),
    D('len(s)', 'How many things are in a list, or letters in some text.', { s: 'The list or text.' }),
    D('range([start], stop, [step])', 'Makes a run of numbers for a for loop. range(5) is 0, 1, 2, 3, 4.', { start: 'Where to start. Default 0.', stop: 'Where to stop. It stops BEFORE this number.', step: 'How much to count by. Default 1.' }),
    D('abs(x)', 'Makes a number positive.', { x: 'The number.' }),
    D('round(number, [digits])', 'Rounds a number.', { number: 'The number.', digits: 'How many decimal places to keep. Default 0.' }),
    D('min(*values)', 'Gives the smallest.', { values: 'Numbers, or a list.' }),
    D('max(*values)', 'Gives the biggest.', { values: 'Numbers, or a list.' }),
    D('sum(items)', 'Adds up all the numbers in a list.', { items: 'A list of numbers.' }),
    D('sorted(items)', 'Gives a sorted copy of a list.', { items: 'The list.' }),
    D('type(x)', 'Tells you what kind of thing something is: int, str, list…', { x: 'Anything.' }),
    D('.append(item)', 'Adds something to the end of a list.', { item: 'What to add.' }),
    D('.insert(index, item)', 'Puts something into a list at a position.', { index: 'Where to put it. 0 is the start.', item: 'What to add.' }),
    D('.remove(item)', 'Removes the first matching thing from a list.', { item: 'What to remove.' }),
    D('.pop([index])', 'Takes something out of a list and gives it to you.', { index: 'Which position. Default is the last one.' }),
    D('.upper()', 'Gives the text in CAPITALS.'),
    D('.lower()', 'Gives the text in lowercase.'),
    D('.strip()', 'Removes spaces from the start and end of some text.'),
    D('.split([sep])', 'Chops text into a list.', { sep: 'Where to cut. Default is any spaces.' }),
    D('.replace(old, new)', 'Swaps every copy of some text for something else.', { old: 'What to find.', new: 'What to put instead.' }),
    D('.join(items)', 'Glues a list of text together. ", ".join(names) puts a comma between each.', { items: 'A list of text.' }),
    D('random.randint(a, b)', 'A random whole number from a to b. Both ends can come up.', { a: 'Smallest.', b: 'Biggest.' }),
    D('random.choice(items)', 'Picks one thing at random from a list.', { items: 'The list to pick from.' }),
    D('random.random()', 'A random decimal from 0 up to 1.'),
    D('random.shuffle(items)', 'Mixes up a list into a random order.', { items: 'The list to shuffle.' }),
    D('math.sqrt(x)', 'Square root. math.sqrt(16) is 4.0.', { x: 'The number.' }),
    D('math.pi', 'π, about 3.14159.'),
    D('math.floor(x)', 'Rounds down.', { x: 'The number.' }),
    D('math.ceil(x)', 'Rounds up.', { x: 'The number.' }),
    D('time.sleep(seconds)', 'Pauses the program.', { seconds: 'How long to wait. 0.5 is half a second.' }),
    D('turtle.Turtle()', 'Makes a new turtle to draw with. Usually written t = turtle.Turtle()', {}, 'your turtle'),
    D('turtle.Screen()', 'Gets the drawing screen, so you can change its colour or listen for keys.', {}, 'the screen'),
    D('turtle.done()', 'Says the drawing is finished.'),
    D('.forward(distance)', 'Moves the turtle forward, drawing a line if the pen is down.', { distance: 'How many steps (pixels).' }),
    D('.fd(distance)', 'Short for forward.', { distance: 'How many steps.' }),
    D('.backward(distance)', 'Moves the turtle backwards.', { distance: 'How many steps.' }),
    D('.back(distance)', 'Moves the turtle backwards.', { distance: 'How many steps.' }),
    D('.left(angle)', 'Turns the turtle left.', { angle: 'How far to turn, in degrees. 90 is a quarter turn.' }),
    D('.lt(angle)', 'Short for left.', { angle: 'Degrees to turn.' }),
    D('.right(angle)', 'Turns the turtle right.', { angle: 'How far to turn, in degrees. 90 is a quarter turn.' }),
    D('.rt(angle)', 'Short for right.', { angle: 'Degrees to turn.' }),
    D('.penup()', 'Lifts the pen, so moving doesn’t draw.'),
    D('.pendown()', 'Puts the pen down, so moving draws again.'),
    D('.pensize(width)', 'Sets how thick lines are.', { width: 'Thickness in pixels.' }),
    D('.color(colour, [fill])', 'Sets the pen colour (and fill colour).', { colour: 'A name like "red" or a code like "#ff8800".', fill: 'A different colour for filling shapes.' }),
    D('.pencolor(colour)', 'Sets the line colour.', { colour: 'A name like "blue" or "#3366ff".' }),
    D('.fillcolor(colour)', 'Sets the colour used by begin_fill/end_fill.', { colour: 'A colour name or code.' }),
    D('.begin_fill()', 'Start of a shape to fill in. Draw it, then call end_fill().'),
    D('.end_fill()', 'Fills in the shape you drew since begin_fill().'),
    D('.goto(x, y)', 'Moves the turtle straight to a spot. (0, 0) is the middle.', { x: 'Left/right. Bigger is further right.', y: 'Up/down. Bigger is higher.' }),
    D('.setheading(angle)', 'Points the turtle a direction. 0 is right, 90 is up.', { angle: 'Direction in degrees.' }),
    D('.circle(radius, [extent])', 'Draws a circle.', { radius: 'How big. The circle goes to the turtle’s left.', extent: 'Only draw part of it, in degrees (180 = half).' }),
    D('.dot([size], [colour])', 'Draws a filled dot where the turtle is.', { size: 'How wide.', colour: 'What colour.' }),
    D('.speed(speed)', 'How fast the turtle draws.', { speed: '1 is slow, 10 is fast, 0 is fastest.' }),
    D('.shape(name)', 'Changes how the turtle looks.', { name: '"turtle", "arrow", "circle", "square", "triangle" or "classic".' }),
    D('.hideturtle()', 'Hides the turtle (it still draws).'),
    D('.showturtle()', 'Shows the turtle again.'),
    D('.write(text, [move], [align], [font])', 'Writes text where the turtle is.', { text: 'What to write.', move: 'True to move the turtle along.', align: '"left", "center" or "right".', font: 'Like ("Arial", 20, "normal").' }),
    D('.stamp()', 'Leaves a copy of the turtle’s shape on the drawing.'),
    D('.home()', 'Sends the turtle back to the middle, facing right.'),
    D('.clear()', 'Wipes this turtle’s drawings.'),
    D('.xcor()', 'Where the turtle is left/right.'),
    D('.ycor()', 'Where the turtle is up/down.'),
    D('.bgcolor(colour)', 'Sets the background colour of the screen.', { colour: 'A name or code, like "black".' }),
    D('.onkey(fun, key)', 'Runs a function when a key is pressed. Call listen() too.', { fun: 'The function to run (no brackets).', key: 'The key, like "Up", "space" or "a".' }),
    D('.listen()', 'Makes the screen listen for key presses.')
  ]);

  var three = set([
    D('THREE.Scene()', 'Makes a 3D world to put things in.', {}, 'the scene'),
    D('THREE.PerspectiveCamera(fov, aspect, near, far)', 'Makes a camera that sees like your eyes.', { fov: 'How wide it sees, in degrees. 75 is normal.', aspect: 'Width ÷ height, like innerWidth / innerHeight.', near: 'Closest thing it can see, like 0.1.', far: 'Furthest thing it can see, like 1000.' }),
    D('THREE.WebGLRenderer([options])', 'Makes the thing that draws your scene on a canvas.', { options: 'Like { antialias: true } for smoother edges.' }),
    D('THREE.BoxGeometry(width, height, depth)', 'A box shape.', { width: 'Size left to right.', height: 'Size up and down.', depth: 'Size front to back.' }),
    D('THREE.SphereGeometry(radius, [widthSegments], [heightSegments])', 'A ball shape.', { radius: 'How big.', widthSegments: 'Smoothness around (try 32).', heightSegments: 'Smoothness top to bottom (try 16).' }),
    D('THREE.PlaneGeometry(width, height)', 'A flat rectangle, good for floors.', { width: 'Width.', height: 'Height.' }),
    D('THREE.TorusGeometry(radius, tube)', 'A doughnut shape.', { radius: 'Size of the ring.', tube: 'Thickness of the ring.' }),
    D('THREE.MeshBasicMaterial(options)', 'A flat colour that ignores lights.', { options: 'Like { color: 0xff8800 } or { color: "orange" }.' }),
    D('THREE.MeshStandardMaterial(options)', 'A material that reacts to lights. You need a light to see it!', { options: 'Like { color: "orange" }.' }),
    D('THREE.MeshNormalMaterial()', 'A rainbow material that shows which way surfaces face. No lights needed.'),
    D('THREE.Mesh(geometry, material)', 'A 3D object: a shape with a material. Add it with scene.add(mesh).', { geometry: 'The shape, like new THREE.BoxGeometry(1, 1, 1).', material: 'What it looks like.' }),
    D('THREE.AmbientLight(color, [intensity])', 'Soft light that lights everything evenly.', { color: 'Light colour, like "white".', intensity: 'Brightness. 1 is normal.' }),
    D('THREE.DirectionalLight(color, [intensity])', 'Light like the sun, coming from one direction.', { color: 'Light colour.', intensity: 'Brightness.' }),
    D('THREE.PointLight(color, [intensity])', 'Light like a bulb, shining out in all directions.', { color: 'Light colour.', intensity: 'Brightness.' }),
    D('.setSize(width, height)', 'Sets how big the drawing is.', { width: 'Width in pixels.', height: 'Height in pixels.' }),
    D('.render(scene, camera)', 'Draws one picture of the scene from the camera.', { scene: 'Your THREE.Scene.', camera: 'Your camera.' }),
    D('.setAnimationLoop(callback)', 'Runs your function every frame, so things can move.', { callback: 'A function that moves things and calls render.' }),
    D('.domElement', 'The <canvas> the renderer draws on. Add it with document.body.appendChild(renderer.domElement).'),
    D('.add(object)', 'Puts something into the scene (or a group).', { object: 'A mesh, light or group.' }),
    D('.position', 'Where something is: .position.x, .y, .z, or .position.set(x, y, z).'),
    D('.rotation', 'How something is turned, in radians: .rotation.x, .y, .z. Math.PI is half a turn.'),
    D('.set(x, y, z)', 'Sets x, y and z at once.', { x: 'Left/right.', y: 'Up/down.', z: 'Towards/away from you.' }),
    D('.lookAt(x, y, z)', 'Turns the camera (or object) to face a point.', { x: 'x of the point.', y: 'y of the point.', z: 'z of the point.' })
  ]);

  var matter = set([
    D('Matter.Engine.create([options])', 'Makes the physics engine, which runs gravity and crashes.', { options: 'Usually leave empty.' }, 'the engine (its world is engine.world)'),
    D('Matter.Render.create(options)', 'Makes a simple drawing of the physics world.', { options: 'Like { element: document.body, engine: engine }.' }),
    D('Matter.Render.run(render)', 'Starts drawing.', { render: 'What Render.create gave you.' }),
    D('Matter.Runner.create()', 'Makes a runner, which keeps the physics ticking.'),
    D('Matter.Runner.run(runner, engine)', 'Starts the physics running.', { runner: 'From Runner.create().', engine: 'Your engine.' }),
    D('Matter.Bodies.rectangle(x, y, width, height, [options])', 'Makes a box-shaped body.', { x: 'Centre, left/right.', y: 'Centre, up/down.', width: 'Width.', height: 'Height.', options: 'Like { isStatic: true } for something that never moves (a floor), or { restitution: 0.9 } for bouncy.' }),
    D('Matter.Bodies.circle(x, y, radius, [options])', 'Makes a ball-shaped body.', { x: 'Centre, left/right.', y: 'Centre, up/down.', radius: 'How big.', options: 'Like { restitution: 0.9 } for bouncy, or { isStatic: true }.' }),
    D('Matter.Bodies.polygon(x, y, sides, radius, [options])', 'Makes a shape with any number of sides.', { x: 'Centre x.', y: 'Centre y.', sides: 'How many sides (3 = triangle).', radius: 'How big.', options: 'Extra settings.' }),
    D('Matter.Composite.add(composite, object)', 'Adds bodies into the world so they take part in physics.', { composite: 'Usually engine.world.', object: 'A body, or a list of bodies.' }),
    D('Matter.World.add(world, object)', 'Older way to add bodies to the world (same as Composite.add).', { world: 'engine.world.', object: 'A body or list of bodies.' }),
    D('Matter.Body.setVelocity(body, velocity)', 'Sets how fast a body is moving.', { body: 'Which body.', velocity: 'Like { x: 5, y: -10 } (negative y is up).' }),
    D('Matter.Body.applyForce(body, position, force)', 'Gives a body a push.', { body: 'Which body.', position: 'Where to push, usually body.position.', force: 'A small push like { x: 0.05, y: 0 }.' }),
    D('Matter.Body.setPosition(body, position)', 'Teleports a body.', { body: 'Which body.', position: 'Like { x: 200, y: 100 }.' }),
    D('Matter.Events.on(object, eventName, callback)', 'Runs a function when something happens, like bodies crashing.', { object: 'Usually the engine.', eventName: 'Like "collisionStart" or "beforeUpdate".', callback: 'The function to run.' }),
    D('Matter.Mouse.create(element)', 'Tracks the mouse over the drawing.', { element: 'Usually render.canvas.' }),
    D('Matter.MouseConstraint.create(engine, options)', 'Lets you grab and fling bodies with the mouse. Add it to the world.', { engine: 'Your engine.', options: 'Like { mouse: mouse }.' })
  ]);

  var confetti = set([
    D('confetti([options])', 'Fires a burst of confetti!', { options: 'Optional settings, like { particleCount: 150, spread: 70, origin: { y: 0.6 } }. Also: angle (90 = up), colors (["#ff0000", "#00ff00"]), startVelocity, gravity, scalar (size).' }, 'a promise that finishes when the confetti has landed'),
    D('confetti.reset()', 'Clears away all the confetti.')
  ]);

  var anime = set([
    D('anime(params)', 'Animates elements on the page.', { params: 'Like { targets: ".box", translateX: 250, rotate: "1turn", duration: 800, easing: "easeInOutQuad", loop: true, direction: "alternate" }. targets is what to move: a CSS selector or element.' }, 'the animation (you can .pause() and .play() it)'),
    D('anime.timeline([params])', 'Makes a timeline so animations play one after another. Add steps with .add({ … }).', { params: 'Settings shared by every step, like { easing: "linear", duration: 500 }.' }),
    D('anime.stagger(value, [options])', 'Gives each target a little more delay (or value) than the last.', { value: 'Like 100 for 100 ms between each.', options: 'Like { from: "center" }.' }),
    D('anime.random(min, max)', 'A random whole number between min and max.', { min: 'Smallest.', max: 'Biggest.' }),
    D('.pause()', 'Pauses the animation.'),
    D('.play()', 'Plays the animation.'),
    D('.restart()', 'Starts the animation again from the beginning.')
  ]);

  var p5extra = set([
    D('setup()', 'You write this function. p5 runs it once at the start. Put createCanvas here.'),
    D('draw()', 'You write this function. p5 runs it again and again, about 60 times a second. Put your drawing code here.'),
    D('preload()', 'You write this function. p5 runs it before setup, to load images and sounds.'),
    D('mousePressed()', 'You write this function. p5 runs it whenever the mouse button is pressed.'),
    D('mouseReleased()', 'You write this function. p5 runs it whenever the mouse button is let go.'),
    D('mouseClicked()', 'You write this function. p5 runs it after a click.'),
    D('mouseMoved()', 'You write this function. p5 runs it whenever the mouse moves (with no button pressed).'),
    D('mouseDragged()', 'You write this function. p5 runs it when the mouse moves with a button pressed.'),
    D('keyPressed()', 'You write this function. p5 runs it whenever a key is pressed. Check key or keyCode inside.'),
    D('keyReleased()', 'You write this function. p5 runs it whenever a key is let go.'),
    D('keyTyped()', 'You write this function. p5 runs it when a letter, number or symbol key is typed.'),
    D('windowResized()', 'You write this function. p5 runs it when the window changes size. Call resizeCanvas(windowWidth, windowHeight) inside.'),
    D('PI', 'π, about 3.14159. Half a turn in radians.'),
    D('TWO_PI', 'A full turn in radians (about 6.28).'),
    D('HALF_PI', 'A quarter turn in radians (about 1.57).'),
    D('QUARTER_PI', 'An eighth of a turn in radians (about 0.79).'),
    D('WEBGL', 'Use createCanvas(400, 400, WEBGL) to draw in 3D.'),
    D('CENTER', 'Means “the middle”. Used with rectMode, imageMode, textAlign…'),
    D('LEFT_ARROW', 'The left arrow key. Use with keyIsDown(LEFT_ARROW) or keyCode === LEFT_ARROW.'),
    D('RIGHT_ARROW', 'The right arrow key. Use with keyIsDown(RIGHT_ARROW).'),
    D('UP_ARROW', 'The up arrow key. Use with keyIsDown(UP_ARROW).'),
    D('DOWN_ARROW', 'The down arrow key. Use with keyIsDown(DOWN_ARROW).')
  ]);

  window.SPARK_DOCS = { js: js, py: py, three: three, matter: matter, confetti: confetti, anime: anime, p5extra: p5extra };
})();
