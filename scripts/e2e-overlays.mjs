// Every popup (context menus, dropdowns, popovers, floating windows) must render above all docks,
// tabs and the viewport iframe. Samples a grid of points inside each popup with elementFromPoint.
// usage: node scripts/e2e-overlays.mjs http://localhost:5199
import { chromium } from 'playwright';
const base = process.argv[2] ?? 'http://localhost:5199';
const results = [];
const check = (name, ok, extra = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`); };
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
// checks below look for Korean UI text: pin the editor language
await p.addInitScript(() => localStorage.getItem('jam.lang') || localStorage.setItem('jam.lang', '"ko"'));

await p.goto(`${base}/__editor/`);
await p.evaluate(() => localStorage.removeItem('jam-editor:layout:v2'));
await p.reload();
await p.waitForSelector('text=viewport connected (edit)');
await p.waitForTimeout(1200);
const row = (n) => p.locator('.tree-row', { has: p.locator('.row-name', { hasText: new RegExp(`^${n}$`) }) }).last();

/** fraction of sample points inside `sel` whose topmost element belongs to it, plus what covers the rest */
const coverage = (sel) => p.evaluate((sel) => {
  const el = [...document.querySelectorAll(sel)].pop();
  if (!el) return { ok: 0, total: 0, covers: ['(missing)'] };
  const r = el.getBoundingClientRect();
  let ok = 0, total = 0; const covers = new Set();
  for (let i = 1; i < 8; i++) for (let j = 1; j < 8; j++) {
    const x = r.left + (r.width * i) / 8, y = r.top + (r.height * j) / 8;
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) { covers.add('(offscreen)'); total++; continue; }
    total++;
    const t = document.elementFromPoint(x, y);
    if (t && el.contains(t)) ok++; else covers.add(t ? (t.className?.baseVal ?? t.className ?? t.tagName).toString().slice(0, 50) || t.tagName : 'null');
  }
  return { ok, total, covers: [...covers] };
}, sel);
const verify = async (name, sel) => {
  await p.waitForTimeout(250);
  const c = await coverage(sel);
  check(name, c.total > 0 && c.ok === c.total, `${c.ok}/${c.total}${c.covers.length ? ' covered by ' + c.covers.join(', ') : ''}`);
  await p.keyboard.press('Escape');
  await p.mouse.click(1000, 712); // neutral spot (status bar) to dismiss anything left
  await p.waitForTimeout(150);
};

// 1. hierarchy context menu on the lowest visible row (FileSystem dock is right below)
const rows = p.locator('.scene-tree .tree-row');
const last = rows.nth((await rows.count()) - 1);
const lb = await last.boundingBox();
await p.mouse.click(lb.x + 40, Math.min(lb.y + 10, 440), { button: 'right' });
await verify('hierarchy context menu (bottom row) over FileSystem dock', '.menu');

// 2. FileSystem context menu near the bottom of the window
const fsRows = p.locator('.fs-row');
const fb = await fsRows.nth((await fsRows.count()) - 1).boundingBox();
await p.mouse.click(fb.x + 40, Math.min(fb.y + 10, 690), { button: 'right' });
await verify('FileSystem context menu near window bottom', '.menu');

// 3. component ⋮ menu at the inspector's right edge (must flip left over the viewport iframe)
await row('Player').click();
await p.waitForTimeout(400);
await p.locator('.section-right .icon-btn').first().click();
await verify('component menu at right edge (over viewport iframe)', '.menu');

// 4. component header right-click
const hdr = p.locator('.section-header', { hasText: 'PlayerController' });
const hb = await hdr.boundingBox();
await p.mouse.click(hb.x + 60, hb.y + 10, { button: 'right' });
await verify('component header context menu', '.menu');

// 5. top menubar dropdowns (over the viewport iframe + docks)
for (const label of ['씬', '편집', '창']) {
  await p.locator('.menu-btn', { hasText: label }).click();
  await verify(`top menu "${label}"`, '.menu');
}

// 6. snap popover (over viewport iframe)
await p.locator('.tool-btn.caret').first().click();
await verify('snap popover over viewport', '.popover');

// 7. icon/colour popup (Alt+click a hierarchy row)
const rb = await row('Sun').boundingBox();
await p.keyboard.down('Alt');
await p.mouse.click(rb.x + 60, rb.y + 10);
await p.keyboard.up('Alt');
await verify('Alt+click icon/colour popup', '.meta-popup');

// 8. add-pass menu in the Pipeline tab (inspector dock)
await p.locator('.dv-tab', { hasText: 'Pipeline' }).click();
await p.waitForTimeout(300);
await p.locator('.pipeline-panel .btn', { hasText: '패스 추가' }).click();
await verify('Pipeline "add pass" menu', '.menu');
await p.locator('.dv-tab', { hasText: 'Inspector' }).click();

// 9. view-options dropdown (toolbar is narrow at 1280)
const eye = p.locator('.tool-btn.caret-btn');
if (await eye.count()) { await eye.click(); await verify('viewport view-options dropdown', '.menu'); }

// 10. floating component window over the viewport
await row('Player').click();
await p.waitForTimeout(300);
await p.locator('.section-right .icon-btn').first().click();
await p.locator('.menu-item', { hasText: '분리 창으로' }).click();
await p.waitForTimeout(300);
const c = await coverage('.floating-window');
check('floating component window above docks/iframe', c.ok === c.total, `${c.ok}/${c.total} ${c.covers.join(', ')}`);

await b.close();
const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
