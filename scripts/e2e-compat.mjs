// Compat-mode check: editor attached to a plain three.js project via attach().
// usage: node scripts/e2e-compat.mjs http://localhost:5198 <outDir>
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://localhost:5198';
const out = process.argv[3] ?? '.';
const results = [];
const check = (name, ok, extra = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`);
};
const H = { 'x-jam-editor': '1' };

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
// checks below look for Korean UI text: pin the editor language
await page.addInitScript(() => localStorage.getItem('jam.lang') || localStorage.setItem('jam.lang', '"ko"'));

const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const row = (name) => page.locator('.tree-row', { has: page.locator('.row-name', { hasText: new RegExp(`^${name}$`) }) }).first();

try {
  await page.goto(`${base}/__editor/`);
  await page.waitForSelector('text=viewport connected (compat)', { timeout: 20000 });
  await page.waitForTimeout(1200);
  check('editor detects a plain three.js project (compat)', (await page.locator('.doc-title', { hasText: '호환 모드' }).count()) === 1);
  check('live hierarchy lists named objects', (await row('Box').count()) === 1 && (await row('Ball').count()) === 1);

  await row('Ball').click();
  await page.waitForTimeout(500);
  const posY = page.locator('.section', { has: page.locator('.section-title', { hasText: 'Transform' }) }).locator('.prop-row').first().locator('.num-field').nth(1);
  await posY.click();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('2.5');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  await page.keyboard.press('Control+S');
  await page.waitForTimeout(800);
  const ov = await (await fetch(`${base}/__jam/api/file?path=src/data/overrides.json`)).json().catch(() => null);
  check('editing the live object records an override and Ctrl+S saves overrides.json', ov?.Ball?.position?.[1] === 2.5, JSON.stringify(ov));
  await page.screenshot({ path: `${out}/e2e-compat.png` });

  // the plain game applies the override on load
  const game = await browser.newPage();
  await game.goto(`${base}/`);
  await game.waitForTimeout(2000);
  const y = await game.evaluate(() => (globalThis).__JAM_HOOK__?.attached?.[0]?.scene.getObjectByName('Ball')?.position.y);
  check('game applies overrides.json at startup', y === 2.5, String(y));
  await game.close();
} catch (e) {
  check('unexpected exception', false, e.message);
  await page.screenshot({ path: `${out}/e2e-compat-fail.png` });
} finally {
  await fetch(`${base}/__jam/api/file?path=src/data/overrides.json`, { method: 'DELETE', headers: H }).catch(() => {});
  check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}
