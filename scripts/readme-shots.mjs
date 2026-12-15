// Captures the README screenshots from a running sandbox dev server.
// usage: node scripts/readme-shots.mjs http://localhost:5173 docs/images
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://localhost:5173';
const out = process.argv[3] ?? 'docs/images';
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
// checks below look for Korean UI text: pin the editor language
await page.addInitScript(() => localStorage.getItem('jam.lang') || localStorage.setItem('jam.lang', '"ko"'));

page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(base + '/__editor/');
await page.waitForFunction(() => document.querySelector('.scene-tree .tree-row'), null, { timeout: 30000 });
await page.waitForTimeout(2500);

// 1. scene editing: select the player so the gizmo, collider and inspector show
await page.click('.scene-tree .tree-row:has-text("Player")');
await page.waitForTimeout(1200);
await page.screenshot({ path: `${out}/editor.png` });

// 2. render pipeline workspace
await page.click('.workspace-tabs button:has-text("Pipeline")');
await page.waitForTimeout(2000);
await page.screenshot({ path: `${out}/pipeline.png` });
await page.click('.workspace-tabs button:has-text("3D")');
await page.waitForTimeout(800);

// 3. play mode with the Stats profiler
await page.click('.dv-tab:has-text("Stats")');
await page.click('.play-controls .play-btn');
await page.waitForFunction(() => document.querySelector('.app.is-playing'), null, { timeout: 20000 });
await page.waitForTimeout(4000);
await page.screenshot({ path: `${out}/play.png` });
await page.click('.play-controls .play-btn');
await page.waitForTimeout(1000);
await browser.close();
console.log('saved to', out);
