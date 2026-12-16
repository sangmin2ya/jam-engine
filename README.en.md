<p align="center">
  <img src="docs/logo.svg" alt="JAM ENGINE" width="488">
</p>

<p align="center"><a href="README.md">한국어</a> · <b>English</b></p>

<p align="center">
  A lightweight engine and browser editor for three.js prototypes.<br>
  Tune layout, post-processing and values in the editor instead of code, then build with Vite as usual.
</p>

<p align="center">
  <img alt="three.js" src="https://img.shields.io/badge/three.js-0.187-black?logo=threedotjs">
  <img alt="Vite" src="https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white">
  <img alt="License" src="https://img.shields.io/badge/license-MIT-green">
</p>

<p align="center">
  <img src="docs/images/demo-en.gif" alt="Editor demo" width="900">
</p>

---

## Install

```bash
git clone https://github.com/sangmin2ya/jam-engine.git
cd jam-engine
npm install && npm run build:editor
npm run dev
```

The sample game runs at `localhost:5173` and the editor at `localhost:5173/__editor/`.

> Requires Node.js 20.19+, three 0.170+ and Vite 8.

### Windows launcher

Double-click `JamEngine.bat` in the cloned folder. It installs and builds what is missing, then opens a menu. It works regardless of the PowerShell execution policy or `&&` support.

```
  [1] MyGame      C:\...\MyGame      ← projects you have opened (projects.local.json, not committed)
  [N] New project
  [C] Connect an existing three.js project
  [S] Open the sample
  [U] Update the engine (git pull → npm install → rebuild editor)
```

- Drop a project folder onto `JamEngine.bat` to connect and open it directly
- Opens the Node.js download page if Node is missing or too old; rebuilds the editor when its source changed
- If the engine folder moves, the link is repaired the next time a project is opened

---

## Features

- **Scene editor** — place objects and cameras with Unity-style controls (QWER, right-click fly, F to focus). Everything is saved to `scene.json`
- **Render pipeline** — toggle pixelate, outline, palette, bloom and more with live preview. Save presets and reuse them across projects
- **Play mode** — tweak objects and values while the real game runs. Pause, frame step and a built-in profiler
- **Tunables** — numbers declared in code become sliders you can adjust during play and save
- **Components · Prefabs · Colliders** — declare props and the inspector is generated for you
- **Works with existing projects** — add one `attach()` call to any three.js project
- **Korean / English** — switch in Settings. Add a file to `packages/editor/src/locales/*.json` to support another language

The editor only runs on the dev server. Builds are the usual `index.html + assets/`.

---

## Usage

Add the plugin to `vite.config.js`.

```js
import { defineConfig } from 'vite';
import jam from '@jam/vite-plugin';

export default defineConfig({ plugins: [jam()] });
```

**New project** — build the scene in the editor and keep only logic in code.

```ts
// src/main.ts
import { createGame } from '@jam/runtime';

await createGame({ scene: 'main' });
```

```ts
// src/components/Spinner.ts — exported classes register in the editor automatically
import { Component, prop } from '@jam/runtime';

export class Spinner extends Component {
  static props = { speed: prop.number(90) };
  declare speed: number;

  update(dt: number) {
    this.object.rotation.y += this.speed * dt * (Math.PI / 180);
  }
}
```

**Existing project** — keep your scene code and add a single line.

```ts
import { attach } from '@jam/runtime/compat';

attach({ scene, camera, renderer });
```

> Not published to npm yet. Clone this repo and link the packages with a `file:` path,
> e.g. `"@jam/runtime": "file:../jam-engine/packages/runtime"`

---

## Screenshots

<table>
  <tr>
    <td colspan="2"><img src="docs/images/editor-en.png" alt="Scene editing"></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/pipeline-en.png" alt="Render pipeline"></td>
    <td width="50%"><img src="docs/images/play-en.png" alt="Play mode and profiler"></td>
  </tr>
</table>

---

## Built with

<table>
  <tr><td>Rendering</td><td><a href="https://threejs.org/">three.js</a></td></tr>
  <tr><td>Dev server · build</td><td><a href="https://vite.dev/">Vite</a></td></tr>
  <tr><td>Editor UI</td><td><a href="https://react.dev/">React</a>, <a href="https://dockview.dev/">dockview</a>, <a href="https://zustand.docs.pmnd.rs/">zustand</a>, <a href="https://lucide.dev/">Lucide</a></td></tr>
  <tr><td>Language</td><td><a href="https://www.typescriptlang.org/">TypeScript</a></td></tr>
  <tr><td>Testing</td><td><a href="https://vitest.dev/">Vitest</a>, <a href="https://playwright.dev/">Playwright</a></td></tr>
  <tr><td>AI coworkers</td><td><a href="https://www.anthropic.com/claude">Claude</a> Fable 5.2, Opus 5.5</td></tr>
</table>
