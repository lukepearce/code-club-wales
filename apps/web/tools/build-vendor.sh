#!/usr/bin/env bash
# Rebuilds the bundled vendor files (React, Sucrase, acorn + JSX). Plain copies (KAPLAY, p5, CodeMirror…) are listed in README.md.
set -euo pipefail
work=$(mktemp -d); cd "$work"
npm init -y >/dev/null
npm i --silent react@19.3.1 react-dom@19.3.1 sucrase@3.35.1 acorn@8.14.0 acorn-jsx@5.3.2 esbuild@0.24.2
mkdir entries
echo "import * as React from 'react'; import * as ReactDOM from 'react-dom'; import * as ReactDOMClient from 'react-dom/client'; window.React = React; window.ReactDOM = Object.assign({}, ReactDOM, ReactDOMClient);" > entries/react.js
echo "import { transform } from 'sucrase'; window.sucrase = { transform };" > entries/sucrase.js
echo "const acorn = require('acorn'); const jsx = require('acorn-jsx'); window.acorn = acorn; window.acornJsxParser = acorn.Parser.extend(jsx());" > entries/acorn.js
b=node_modules/.bin/esbuild
# React's development build: bigger, but its warnings are readable (production errors are just codes).
$b entries/react.js --bundle --minify --format=iife --define:process.env.NODE_ENV='"development"' --target=es2017 --outfile=react.js
$b entries/sucrase.js --bundle --minify --format=iife --target=es2017 --outfile=sucrase.min.js
$b entries/acorn.js --bundle --minify --format=iife --target=es2017 --outfile=acorn.min.js
echo "Built in $work: copy react.js to vendor/libs/, sucrase.min.js and acorn.min.js to vendor/"
