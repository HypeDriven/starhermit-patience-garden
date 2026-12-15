import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
const dir = resolve('.');
const { chromium } = createRequire(import.meta.url)('playwright-core');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  if (path === 'api/v1/time') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ serverTime: Date.now(), serverTimeIso: new Date().toISOString() })); return; }
  const f = join(dir, path);
  if (path.split('/').some((p) => p.startsWith('.') || p === '..') || !existsSync(f)) { res.writeHead(404).end(); return; }
  try { res.writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' }).end(readFileSync(f)); } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const errs = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/adapter|GL Driver|\/api\//.test(m.text())) errs.push(m.text()); });
page.on('pageerror', (e) => errs.push('pageerror ' + e.message));
const out = 'out/playtest/casual'; mkdirSync(out, { recursive: true });
let n = 0;
const shot = async (t = '') => { n++; await page.screenshot({ path: `${out}/${String(n).padStart(2, '0')}.png`, timeout: 15000 }).catch((e) => console.log('shot fail', n)); console.log('shot', n, t); };
const find = (name) => page.getByRole('button', { name, exact: true }).or(page.getByRole('checkbox', { name, exact: true })).or(page.getByText(name, { exact: true })).first();
const activate = async (name, next, role = 'button') => {
  const t = page.getByRole(role, { name, exact: true }).first();
  await t.waitFor({ timeout: 20000 });
  for (let a = 0; a < 3; a++) { await page.waitForTimeout(400); if (await t.isVisible()) await t.evaluate((el) => el.click()); if (!next || await next.waitFor({ timeout: 2500 }).then(() => true, () => false)) return; }
};
const click = async (name) => { const el = find(name); if (!(await el.isVisible().catch(() => false))) return false; const b = await el.boundingBox(); if (!b) return false; await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await page.waitForTimeout(500); return true; };
const names = async () => page.evaluate(() => [...document.querySelectorAll('button,[role=button],[role=checkbox]')].map((e) => e.getAttribute('aria-label') || e.textContent.trim()).filter(Boolean));
try {
  await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 });
  await page.waitForTimeout(4000);
  await shot('title');
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await page.mouse.move(720, 450);
  await activate('Settings', settings);
  await page.mouse.wheel(0, 480); await page.waitForTimeout(1400);
  await activate('Interface', page.getByRole('option', { name: '2D cards', exact: true }), 'combobox');
  await activate('2D cards', null, 'option');
  await activate('Done', find('Play'));
  await shot('2d set');
  await click('Play'); await page.waitForTimeout(800); await shot('play menu');
  console.log('menu', (await names()).join(' | '));
  await click('Practice'); await page.waitForTimeout(800); await shot('practice');
  await click('Begin');
  await find('Pause (Esc)').waitFor({ timeout: 40000 });
  await page.waitForTimeout(3000); await shot('table');
  console.log('table', (await names()).slice(0, 60).join(' | '));
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('KeyH'); await page.waitForTimeout(600); await shot('hint');
    const all = await names();
    const stock = all.find((x) => /^Stock, \d+ cards/.test(x));
    if (stock) await click(stock); else await click('⟳ Draw');
    await page.waitForTimeout(500); await shot('draw');
    // try a click on any visible Ace to bank
    for (const a of ['Ace of Spades', 'Ace of Hearts', 'Ace of Clubs', 'Ace of Diamonds']) if (await click(a)) { await click(a); break; }
    await shot('after');
    if (i === 1) { const u = (await names()).find((x) => /undo/i.test(x)); console.log('undo btn', u); if (u) await click(u); else await page.keyboard.press('KeyU'); await page.waitForTimeout(500); await shot('undo'); }
  }
  console.log('final', (await names()).slice(0, 80).join(' | '));
} catch (e) { console.log('FAIL', String(e.message).split('\n')[0]); await shot('failed'); }
console.log('errors', JSON.stringify(errs.slice(0, 8)));
await browser.close(); server.close();
