// End-to-end check of the editor against a running sandbox dev server.
// usage: node scripts/e2e-editor.mjs http://localhost:5173 <outDir>
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://localhost:5173';
const out = process.argv[3] ?? '.';
const SCENE = 'src/scenes/main.scene.json';
const results = [];
const check = (name, ok, extra = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`);
};

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
// checks below look for Korean UI text: pin the editor language
await page.addInitScript(() => localStorage.getItem('jam.lang') || localStorage.setItem('jam.lang', '"ko"'));

const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && !m.text().includes('404') && errors.push(m.text()));

const readScene = () => page.evaluate(async (p) => JSON.parse(await (await fetch('/__jam/api/file?path=' + p)).text()), SCENE);
const original = await (await fetch(`${base}/__jam/api/file?path=${SCENE}`)).text();
const row = (name) => page.locator('.tree-row', { has: page.locator('.row-name', { hasText: new RegExp(`^${name}$`) }) }).first();

try {
  await page.goto(`${base}/__editor/`);
  await page.waitForSelector('text=viewport connected (edit)', { timeout: 20000 });
  check('editor boots and viewport connects (edit)', true);
  await page.waitForTimeout(1500);

  // ---- select from hierarchy
  await row('Player').click();
  await page.waitForTimeout(300);
  const nameVal = await page.locator('.node-header .text-input').inputValue();
  check('hierarchy click selects node → inspector shows it', nameVal === 'Player', nameVal);
  check('inspector shows component sections', (await page.locator('.section-title', { hasText: 'PlayerController' }).count()) === 1 && (await page.locator('.section-title', { hasText: 'CapsuleCollider' }).count()) === 1);

  // ---- edit a transform value by typing
  const posX = page.locator('.section', { has: page.locator('.section-title', { hasText: 'Transform' }) }).locator('.prop-row').first().locator('.num-field').first();
  await posX.click();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('1+1');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  check('number field accepts expression (1+1 → 2)', (await posX.innerText()).includes('2'));
  check('title shows dirty marker', (await page.locator('.doc-title').innerText()).includes('●'));

  // ---- save
  await page.keyboard.press('Control+S');
  await page.waitForTimeout(600);
  let saved = await readScene();
  const player = saved.nodes.find((n) => n.name === 'Player');
  check('Ctrl+S writes scene.json with the new position', player.position[0] === 2, JSON.stringify(player.position));

  // ---- undo / redo
  await page.locator('.viewport-toolbar').click({ position: { x: 900, y: 10 } });
  await page.keyboard.press('Control+Z');
  await page.waitForTimeout(200);
  check('Ctrl+Z undoes the change', (await posX.innerText()).trim().endsWith('0'), await posX.innerText());
  await page.keyboard.press('Control+Y');
  await page.waitForTimeout(200);
  check('Ctrl+Y redoes the change', (await posX.innerText()).includes('2'));
  await page.keyboard.press('Control+Z');

  // ---- hover shortcut: E on a hierarchy row collapses it
  const treesBefore = await page.locator('.row-name', { hasText: /^Tree$/ }).count();
  await row('Environment').hover();
  await page.keyboard.press('e');
  await page.waitForTimeout(200);
  const treesAfter = await page.locator('.row-name', { hasText: /^Tree$/ }).count();
  check('hover + E toggles expand of the hovered row', treesBefore === 2 && treesAfter === 0, `${treesBefore} → ${treesAfter}`);
  await page.keyboard.press('e');
  await page.waitForTimeout(200);

  // ---- hover shortcut: A toggles active on hovered row
  await row('Chest').hover();
  await page.keyboard.press('a');
  await page.waitForTimeout(200);
  check('hover + A deactivates hovered row', (await row('Chest').getAttribute('class')).includes('inactive'));
  await page.keyboard.press('a');

  // ---- Shift+C adds a fitted collider
  await row('Chest').click();
  await page.waitForTimeout(300);
  await page.locator('.viewport-toolbar').hover();
  await page.keyboard.press('Shift+C');
  await page.waitForTimeout(400);
  const hasCollider = await page.locator('.section-title', { hasText: /Collider/ }).count();
  check('Shift+C adds a collider fitted to the mesh', hasCollider === 1);
  await page.screenshot({ path: `${out}/e2e-collider.png` });

  // ---- inspector hover shortcut: Shift+X on the collider section removes it
  await page.locator('.section', { has: page.locator('.section-title', { hasText: /Collider/ }) }).locator('.section-header').hover();
  await page.keyboard.press('Shift+X');
  await page.waitForTimeout(300);
  check('inspector hover + Shift+X removes the hovered component', (await page.locator('.section-title', { hasText: /Collider/ }).count()) === 0);

  // ---- context menus open exactly at the pointer, even on low rows (portal, not clipped)
  for (const name of ['MainCamera', 'Chest']) {
    const box = await row(name).boundingBox();
    const px = box.x + 60, py = box.y + box.height / 2;
    await page.mouse.click(px, py, { button: 'right' });
    await page.waitForTimeout(200);
    const m = await page.locator('.menu').boundingBox();
    const top = await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.menu'), [m.x + 20, m.y + m.height - 10]);
    check(`context menu on ${name} opens at the pointer and is on top`, Math.abs(m.x - px) <= 1 && (Math.abs(m.y - py) <= 1 || m.y + m.height <= 900) && top, `menu ${Math.round(m.x)},${Math.round(m.y)} pointer ${Math.round(px)},${Math.round(py)}`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
  }
  check('Escape closes the context menu', (await page.locator('.menu').count()) === 0);

  // ---- duplicate + delete
  await row('Chest').click();
  await page.locator('.viewport-toolbar').hover();
  await page.keyboard.press('Control+D');
  await page.waitForTimeout(400);
  check('Ctrl+D duplicates', (await page.locator('.row-name', { hasText: /^Chest \(1\)$/ }).count()) === 1);
  await page.keyboard.press('Delete');
  await page.waitForTimeout(400);
  check('Delete removes', (await page.locator('.row-name', { hasText: /^Chest \(1\)$/ }).count()) === 0);

  // ---- 2D toggle + game view
  await page.keyboard.press('2');
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/e2e-2d.png` });
  await page.keyboard.press('2');
  await page.locator('.workspace-tabs button', { hasText: 'Game' }).click();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${out}/e2e-gameview.png` });
  await page.locator('.workspace-tabs button', { hasText: '3D' }).click();

  // ---- restore the file before play (play auto-saves)
  await page.evaluate(async ([p, text]) => fetch('/__jam/api/file?path=' + p, { method: 'PUT', headers: { 'x-jam-editor': '1' }, body: text }), [SCENE, original]);
  await page.waitForTimeout(800);

  // ---- play mode
  await page.locator('.play-btn').first().click();
  await page.waitForSelector('text=viewport connected (play)', { timeout: 20000 });
  await page.waitForTimeout(1500);
  check('play mode connects to the real game page', true);
  check('hierarchy switches to live tree', (await page.locator('.live-banner').count()) === 1 && (await page.locator('.tree-row').count()) > 3);
  await page.locator('.dv-tab', { hasText: 'Tunables' }).click();
  await page.waitForTimeout(1200);
  check('tunables panel lists player group', (await page.locator('.tunable-title', { hasText: 'player' }).count()) === 1);
  await page.screenshot({ path: `${out}/e2e-play.png` });
  const editConnects = () => page.locator('.log-text', { hasText: 'viewport connected (edit)' }).count();
  const before = await editConnects();
  await page.locator('.play-btn').first().click();
  await page.waitForFunction((n) => document.querySelectorAll('.statusbar span')[2]?.textContent === 'viewport: edit' && [...document.querySelectorAll('.log-text')].filter((e) => e.textContent === 'viewport connected (edit)').length > n, before, { timeout: 20000 });
  check('stop returns to edit viewport', (await page.locator('.live-banner').count()) === 0);

  // English UI: switch language, every visible menu/panel string comes from locales/en.json
  await page.evaluate(() => localStorage.setItem('jam.lang', '"en"'));
  await page.reload();
  await page.waitForFunction(() => document.querySelector('.scene-tree .tree-row'), null, { timeout: 30000 });
  const menus = await page.locator('.menu-btn').allTextContents();
  check('English UI: menu bar is translated', menus.join(',').startsWith('Scene,Edit,Window'), menus.join(','));
  const hangul = await page.evaluate(() => {
    const out = [];
    const walk = document.createTreeWalker(document.querySelector('.app'), NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const v = walk.currentNode.nodeValue.trim();
      if (/[\uac00-\ud7a3]/.test(v) && !walk.currentNode.parentElement.closest('.tree-row, .fs-row, .log-text')) out.push(v);
    }
    return out;
  });
  check('English UI: no Korean text in the chrome', hangul.length === 0, hangul.slice(0, 5).join(' | '));
  await page.evaluate(() => localStorage.setItem('jam.lang', '"ko"'));
} catch (e) {
  check('unexpected exception', false, e.message);
  await page.screenshot({ path: `${out}/e2e-fail.png` });
} finally {
  // never leave the sample scene modified
  await fetch(`${base}/__jam/api/file?path=${SCENE}`, { method: 'PUT', headers: { 'x-jam-editor': '1' }, body: original });
  check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}
