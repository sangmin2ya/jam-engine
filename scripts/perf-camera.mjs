// Measures editor main-thread cost while the scene camera moves (RMB-drag fly in the viewport).
// usage: node scripts/perf-camera.mjs http://localhost:5199
import { chromium } from 'playwright';
const base = process.argv[2] ?? 'http://localhost:5199';
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 1600, height: 900 } });
// checks below look for Korean UI text: pin the editor language
await p.addInitScript(() => localStorage.getItem('jam.lang') || localStorage.setItem('jam.lang', '"ko"'));

await p.goto(`${base}/__editor/`);
await p.waitForSelector('text=viewport connected (edit)');
await p.waitForTimeout(1500);
// count React commits of the editor: wrap the zustand setState-driven renders via a MutationObserver on the top bar + gizmo
await p.evaluate(() => {
  const w = window;
  w.__mut = { topbar: 0, statusbar: 0, toolbar: 0, gizmo: 0 };
  const watch = (sel, k) => { const el = document.querySelector(sel); if (el) new MutationObserver((m) => (w.__mut[k] += m.length)).observe(el, { subtree: true, attributes: true, childList: true, characterData: true }); };
  watch('.topbar', 'topbar'); watch('.statusbar', 'statusbar'); watch('.viewport-toolbar', 'toolbar'); watch('.view-gizmo', 'gizmo');
  w.__long = 0;
  new PerformanceObserver((l) => l.getEntries().forEach((e) => (w.__long += e.duration))).observe({ type: 'longtask', buffered: false });
});
const cdp = await p.context().newCDPSession(p);
await cdp.send('Performance.enable');
const metric = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
const m0 = await metric();
const ifr = await p.locator('.viewport-iframe').boundingBox();
const cx = ifr.x + ifr.width / 2, cy = ifr.y + ifr.height / 2;
await p.mouse.move(cx, cy);
const t0 = Date.now();
await p.mouse.down({ button: 'right' });
for (let i = 0; i < 120; i++) { await p.mouse.move(cx + Math.sin(i / 10) * 200, cy + Math.cos(i / 13) * 80); }
await p.mouse.up({ button: 'right' });
const ms = Date.now() - t0;
const m1 = await metric();
const r = await p.evaluate(() => ({ ...window.__mut, longTaskMs: Math.round(window.__long) }));
// parent page only: the viewport iframe is same-process but these metrics cover the whole page's main thread
console.log(JSON.stringify({ dragMs: ms, scriptMs: Math.round((m1.ScriptDuration - m0.ScriptDuration) * 1000), layoutMs: Math.round((m1.LayoutDuration - m0.LayoutDuration) * 1000), styleMs: Math.round((m1.RecalcStyleDuration - m0.RecalcStyleDuration) * 1000), domMutations: r }));
await b.close();
