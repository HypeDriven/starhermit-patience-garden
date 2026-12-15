import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
const dir = resolve('.');
const OUT = join(dir, 'out/playtest/desktop'); mkdirSync(OUT, { recursive: true });
function findPW() {
  for (const r of [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))]) {
    const p = join(r, 'node_modules', 'playwright-core');
    if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core');
  }
  return createRequire(import.meta.url)('playwright-core');
}
const { chromium } = findPW();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  if (path === 'api/v1/time') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ serverTime: Date.now(), serverTimeIso: new Date().toISOString() })); return; }
  const parts = path.split('/');
  if (parts.some((p) => p.startsWith('.') || p === '..') || ['tests', 'tools', 'node_modules', 'out'].includes(parts[0])) { res.writeHead(404).end(); return; }
  const file = join(dir, path);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') console.log('# console error:', m.text().slice(0, 200)); });
page.on('pageerror', (e) => console.log('# pageerror', e.message));
let n = 0;
const shot = async (tag = '') => { n++; await page.screenshot({ path: join(OUT, String(n).padStart(2, '0') + '.png'), timeout: 10000 }).catch((e) => console.log('# shot fail', n)); console.log(`# shot ${n} ${tag}`); };
const names = async (role = 'button') => page.getByRole(role).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.textContent.trim())).catch(() => []);
const act = async (name, role = 'button', wait = 500) => {
  const t = page.getByRole(role, { name, exact: true }).first();
  if (!(await t.waitFor({ timeout: 8000 }).then(() => true, () => false))) { console.log('# missing', name); return false; }
  await t.evaluate((el) => el.click()); await page.waitForTimeout(wait); return true;
};
const click = async (name) => {
  const t = page.getByRole('button', { name, exact: true }).first();
  if (!(await t.count())) return false;
  await t.evaluate((el) => el.click()).catch(() => {}); await page.waitForTimeout(250); return true;
};
const text = async () => page.evaluate(() => document.body.innerText.slice(0, 600)).catch(() => '');
try {
  await page.goto(url, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 });
  await page.waitForTimeout(4000); await shot('title');
  console.log('# buttons', JSON.stringify(await names()));
  await page.mouse.move(720, 450);
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await act('Settings'); await page.mouse.wheel(0, 480); await page.waitForTimeout(1400);
  await act('Interface', 'combobox'); await act('2D cards', 'option'); await shot('settings'); await act('Done');
  await shot('home');
  await act('Play'); await shot('choose-table');
  console.log('# buttons', JSON.stringify(await names()));
  for (const mode of ['Daily', 'Score Chase']) { // peek at modes
    if (await act(mode, 'button', 1500)) { await shot(mode); console.log('# buttons', mode, JSON.stringify(await names())); await page.keyboard.press('Escape'); await page.waitForTimeout(600); }
  }
  await act('Practice', 'button', 1000); await shot('practice');
  console.log('# buttons', JSON.stringify(await names()));
  await act('Begin', 'button', 3000);
  await page.getByRole('button', { name: 'Pause (Esc)' }).waitFor({ timeout: 30000 });
  await page.waitForTimeout(3000); await shot('board');
  const cardRe = /^(Ace|Two|Three|Four|Five|Six|Seven|Eight|Nine|Ten|Jack|Queen|King) of /;
  let ended = false, idle = 0;
  for (let it = 0; it < 60 && !ended; it++) {
    const all = await names();
    const cards = all.filter((x) => cardRe.test(x));
    const before = all.join('|');
    // try double click to bank each card
    let moved = false;
    for (const c of cards) {
      const t = page.getByRole('button', { name: c, exact: true }).first();
      const b = await t.boundingBox().catch(() => null); if (!b) continue;
      await page.mouse.dblclick(b.x + b.width / 2, b.y + b.height / 2); await page.waitForTimeout(350);
      if ((await names()).join('|') !== before) { moved = true; break; }
    }
    if (!moved) {
      await page.keyboard.press('KeyH'); await page.waitForTimeout(300);
      for (const a of cards) for (const b of [...cards, 'Foundation Spades','Foundation Hearts','Foundation Diamonds','Foundation Clubs']) {
        if (a === b) continue;
        if (!(await click(a))) continue; await click(b);
        if ((await names()).join('|') !== before) { moved = true; break; }
      }
    }
    if (!moved) { await page.keyboard.press('KeyD'); await page.waitForTimeout(400); }
    idle = moved ? 0 : idle + 1;
    if (it % 6 === 0) await shot('play ' + it);
    const tx = await text(); if (/complete|Victory|You win|No more moves|Game over|Results/i.test(tx)) { ended = true; console.log('# END', tx.replace(/\n/g, ' / ')); }
    if (idle > 25) break;
  }
  await shot('end'); console.log('# text', (await text()).replace(/\n/g, ' / '));
  console.log('# buttons', JSON.stringify(await names()));
} catch (e) { console.log('# FAIL', e.message.split('\n')[0]); await shot('fail'); }
await browser.close(); server.close(); process.exit(0);
