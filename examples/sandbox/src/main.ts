import { createGame } from '@jam/runtime';

// Scene layout, camera and render pipeline live in src/scenes/*.scene.json and src/data/*.json
// (edit them in the jam editor: http://localhost:5173/__editor/). Code only holds game logic.
const game = await createGame({ scene: 'main', container: document.getElementById('app')! });

(window as any).game = game;
