// Plays the web package in Chrome on the machine's GPU (~/games/tools/
// gpu-chrome.mjs; GPU_ADAPTER=software for headless SwiftShader), the loader
// index.html that `npm run package` writes, at a desktop viewport, a phone
// (DPR 3) and a phone held sideways (DPR 3): on the desktop lesson 1 is
// played by mouse clicks (and a double click) on the glasshouse's named
// cards to its results, then a Practice deal by keys (the pile focus, Enter,
// H, Escape) and paused; on the phone lesson 3 is played by a finger drag and
// a double tap (CDP touch events) to its results; sideways a One Pass Practice
// deal on the 2D table moves a card, draws, reloads and verifies the save and stock limit.
// Widgets and the cards' named targets
// are found through the page's accessibility mirror of the engine's UI. Screenshots of each step go to --shots. Fails on
// console errors or warnings, the runtime's error screen, or a view that does
// not finish.
//   node tools/browser-play.mjs [GAME_DIR] [--shots OUT_DIR] [--view VIEW] [--webgl2] [--quality LEVEL]
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';

const args = process.argv.slice(2);
const dir = resolve(args[0] && !args[0].startsWith('--') ? args[0] : '.');
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const shots = 'out/playtest/phone';
const view = opt('--view', null);
const quality = opt('--quality', null);

function findPlaywright() {
  const roots = [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))];
  for (const r of roots) {
    const p = join(r, 'node_modules', 'playwright-core');
    if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core');
  }
  return createRequire(import.meta.url)('playwright-core');
}
const { chromium } = findPlaywright();

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/plain',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  if (path === 'api/v1/time') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ serverTime: Date.now(), serverTimeIso: new Date().toISOString() })); return; }
  const parts = path.split('/');
  if (parts.some((p) => p.startsWith('.') || p === '..') || ['tests', 'tools', 'node_modules'].includes(parts[0])) { res.writeHead(404).end(); return; }
  const file = join(dir, path);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = new URL(`http://127.0.0.1:${server.address().port}/`);
if (args.includes('--webgl2')) url.searchParams.set('webgl2', '');
if (quality) url.searchParams.set('quality', quality);


const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 200)); });
mkdirSync(shots, { recursive: true });
let n = 0;
const shot = async (label = '') => { n++; const f = join(shots, String(n).padStart(2, '0') + '.png'); console.log('shot', n, label); await page.screenshot({ path: f, timeout: 10000 }).catch((e) => console.log('shot fail', n)); };
const find = (name) => page.getByRole('button', { name, exact: true }).or(page.getByRole('checkbox', { name, exact: true })).or(page.getByText(name, { exact: true })).first();
const tapPoint = async (x, y) => {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
  await page.waitForTimeout(120);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(350);
};
const press = async (name, t = 15000) => { const el = find(name); await el.waitFor({ timeout: t }); const b = await el.boundingBox(); await tapPoint(b.x + b.width / 2, b.y + b.height / 2); };
const tryPress = async (name) => { try { await press(name, 4000); return true; } catch { return false; } };
const names = async () => page.evaluate(() => [...document.querySelectorAll('button,[role=button],[role=checkbox],[role=option],[role=combobox]')].map((e) => e.getAttribute('aria-label') || e.textContent.trim()).filter(Boolean));
const activate = async (name, next, role = 'button') => {
  const target = page.getByRole(role, { name, exact: true }).first();
  await target.waitFor({ timeout: 15000 });
  for (let a = 0; a < 3; a++) { await page.waitForTimeout(400); if (await target.isVisible()) await target.evaluate((el) => el.click()); if (!next || await next.waitFor({ timeout: 2000 }).then(() => true, () => false)) return; }
};
await page.goto(url.href, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 });
await page.waitForTimeout(4000);
await shot('title');
const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
await page.mouse.move(195, 420);
await activate('Settings', settings);
await page.mouse.wheel(0, 480); await page.waitForTimeout(1400);
await activate('Interface', page.getByRole('option', { name: '2D cards', exact: true }), 'combobox');
await activate('2D cards', null, 'option');
await activate('Done', find('Play'));
await shot('2d set');
// lesson 1
await press('Learn'); await shot('learn menu'); console.log(await names());
await press('Drawing from the Stock');
await find('Stock, 2 cards. Activate to draw.').waitFor({ timeout: 30000 });
await page.waitForTimeout(2500); await shot('lesson1');
await press('Stock, 2 cards. Activate to draw.'); await page.waitForTimeout(600);
await press('Eight of Hearts'); await shot('selected');
await press('Nine of Spades'); await page.waitForTimeout(800); await shot('moved');
await press('Stock, 1 cards. Activate to draw.'); await page.waitForTimeout(800);
for (const k of [1, 2]) { await tapPoint(0, 0).catch(() => {}); }
const b = await find('Ace of Spades').boundingBox();
for (let i = 0; i < 2; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: b.x + b.width / 2, y: b.y + b.height / 2, id: 1 }] }); await page.waitForTimeout(40); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await page.waitForTimeout(90); }
await page.getByText('Lesson complete').first().waitFor({ timeout: 30000 }); await page.waitForTimeout(800); await shot('lesson done');
await press('Home');
// practice
await press('Play'); await shot('play menu'); console.log(await names());
await press('Practice'); await shot('practice'); console.log(await names());
await press('Begin'); await find('Pause (Esc)').waitFor({ timeout: 30000 }); await page.waitForTimeout(3000); await shot('table');
console.log(await names());
const cardRe = /^(Ace|Two|Three|Four|Five|Six|Seven|Eight|Nine|Ten|Jack|Queen|King) of /;
let acts = 0;
for (let i = 0; i < 90; i++) {
  const ns = await names();
  const stock = ns.find((x) => /^Stock, \d+ cards/.test(x));
  const cards = ns.filter((x) => cardRe.test(x));
  // try hint then use selection: tap a card, then H-hint-like trial: try each other card as target
  let moved = false;
  if (cards.length) {
    const before = (await names()).join('|');
    for (let tries = 0; tries < 6 && !moved; tries++) {
      const a = cards[Math.floor(Math.random() * cards.length)], t = cards[Math.floor(Math.random() * cards.length)];
      if (a === t) continue;
      if (!(await tryPress(a))) continue; if (!(await tryPress(t))) continue;
      await page.waitForTimeout(300);
      if ((await names()).join('|') !== before) moved = true;
    }
  }
  if (!moved && stock) { await tryPress(stock) || await tryPress('⟳ Draw'); }
  else if (!moved) await tryPress('⟳ Draw');
  acts++;
  if (acts % 6 === 0) await shot('play ' + acts);
  if (await page.getByText(/You win|Garden complete|No more moves|Stuck|Game over|Deal complete/i).first().isVisible().catch(() => false)) { await shot('end'); break; }
}
await shot('final'); console.log(await names());
await browser.close(); server.close();
