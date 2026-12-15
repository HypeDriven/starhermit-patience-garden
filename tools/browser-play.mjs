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
const shots = opt('--shots', null);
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

const views = [
  { name: 'desktop', viewport: { width: 1280, height: 800 } },
  { name: 'phone', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 },
  { name: 'landscape', viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 },
];
if (view && !views.some((entry) => entry.name === view)) throw new Error(`Unknown browser view ${view}`);

// --software-gl: plain SwiftShader WebGL 2 (no WebGPU), for hosts without a GPU where the software WebGPU adapter stalls the table.
let browser, gpu, close;
let softwareGl = args.includes('--software-gl');
if (!softwareGl && !args.includes('--gpu')) {
  // Without a GPU the shared launcher's software WebGPU stalls the 3D table: use the SwiftShader WebGL 2 route instead.
  const probe = await (await import('/home/albert/games/tools/gpu-chrome.mjs')).launchChrome(chromium);
  const isSoftware = probe.gpu === 'software';
  if (isSoftware) await probe.close(); else ({ browser, gpu, close } = probe);
  softwareGl = isSoftware;
}
if (softwareGl) {
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
  gpu = 'software-gl'; close = () => browser.close();
} else if (!browser) {
  const { launchChrome } = await import('/home/albert/games/tools/gpu-chrome.mjs');
  ({ browser, gpu, close } = await launchChrome(chromium));
}
console.log(`# chrome on ${gpu}`);
let failed = false;
for (const v of views.filter((entry) => !view || entry.name === view)) {
  const ctx = await browser.newContext({ viewport: v.viewport, isMobile: v.isMobile, hasTouch: v.hasTouch, deviceScaleFactor: v.deviceScaleFactor });
  const page = await ctx.newPage();
  const cdp = v.hasTouch ? await ctx.newCDPSession(page) : null;
  const problems = [];
  let step = 'start';
  const environment = /^No available adapters\.$|GL Driver Message/;
  page.on('console', (m) => {
    if ((m.type() === 'info' || m.type() === 'log') && /WebGPU|WebGL 2/.test(m.text())) console.log(`# ${v.name}: ${m.text()}`);
    const platformRoute = /\/api\//.test(m.location()?.url ?? '');
    if ((m.type() === 'error' || m.type() === 'warning') && !environment.test(m.text()) && !platformRoute) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 400 && !/\/api\//.test(r.url())) problems.push(`http ${r.status()}: ${r.url()}`); });
  await page.goto(url.href, { waitUntil: 'load', timeout: 120000 });
  const started = await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 }).then(() => true, () => false);
  await page.waitForTimeout(4000);
  const shot = async (name) => {
    if (!shots) return;
    mkdirSync(shots, { recursive: true });
    await page.screenshot({ path: join(shots, `${v.name}-${name}.png`), timeout: 10000 })
      .catch((e) => console.log(`# ${v.name}-${name}: ${String(e.message).split('\n')[0]}`));
  };
  const find = (name) => page.getByRole('button', { name, exact: true }).or(page.getByRole('checkbox', { name, exact: true })).or(page.getByText(name, { exact: true })).first();
  /** A press on a widget (or a table target): the mouse on the desktop, a finger on the phones. */
  const tapPoint = async (x, y) => {
    if (cdp) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
      await page.waitForTimeout(150);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else await page.mouse.click(x, y);
    await page.waitForTimeout(250);
  };
  const press = async (name) => {
    step = `tap ${name}`;
    const el = find(name);
    await el.waitFor({ timeout: 15000 });
    const b = await el.boundingBox();
    if (!b) throw new Error(`No visible bounds for ${name}`);
    await tapPoint(b.x + b.width / 2, b.y + b.height / 2);
  };
  // Set up the landscape replay through the accessibility mirror. The card
  // moves and stock draws below still enter through the browser's touch input.
  const activate = async (name, next, role = 'button') => {
    step = `activate ${name}`;
    const target = page.getByRole(role, { name, exact: true }).first();
    await target.waitFor({ timeout: 15000 });
    for (let attempt = 0; attempt < 3; attempt++) {
      await page.waitForTimeout(400);
      if (attempt && next && await next.isVisible()) return;
      if (await target.isVisible()) await target.evaluate((el) => el.click());
      if (!next || await next.waitFor({ timeout: 2000 }).then(() => true, () => false)) return;
    }
    await next.waitFor({ timeout: 15000 });
  };
  /** A drag from one named target to another: the mouse, or a finger (CDP touch). */
  const dragTo = async (from, to) => {
    const a = await find(from).boundingBox(), b = await find(to).boundingBox();
    const x1 = a.x + a.width / 2, y1 = softwareGl ? a.y + 4 : a.y + a.height / 2, x2 = b.x + b.width / 2, y2 = b.y + b.height / 2;
    if (softwareGl) { await tapPoint(x1, y1); await tapPoint(x2, y2); await page.waitForTimeout(300); return; }
    if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x1, y: y1, id: 1 }] });
    else { await page.mouse.move(x1, y1); await page.mouse.down(); }
    for (let i = 1; i <= 12; i++) {
      const x = x1 + ((x2 - x1) * i) / 12, y = y1 + ((y2 - y1) * i) / 12;
      if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y, id: 1 }] });
      else await page.mouse.move(x, y);
      await page.waitForTimeout(40);
    }
    if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    else await page.mouse.up();
    await page.waitForTimeout(300);
  };
  /** Two quick presses on one target: the double tap that banks a card. */
  const double = async (name) => {
    const b = await find(name).boundingBox();
    const x = b.x + b.width / 2, y = b.y + b.height / 2;
    for (let i = 0; i < 2; i++) {
      if (cdp) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
        await page.waitForTimeout(40);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else await page.mouse.click(x, y);
      await page.waitForTimeout(90);
    }
    await page.waitForTimeout(400);
  };
  const lessonStart = async (title, first) => {
    await press('Learn');
    await press(title);
    await find(first).waitFor({ timeout: 30000 });
    await page.waitForTimeout(2500);
  };
  const lessonDone = async (n) => {
    await page.getByText('Lesson complete').first().waitFor({ timeout: 30000 });
    await page.waitForTimeout(800);
    await shot(`lesson-${n}-results`);
    await press('Home');
  };
  let reached = false;
  try {
    await shot('title');
    if (softwareGl && v.name !== 'landscape') {
      // The 3D glasshouse is too heavy for a software renderer: play the same routes on the 2D table.
      const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
      await page.mouse.move(v.viewport.width / 2, v.viewport.height / 2);
      await activate('Settings', settings);
      await page.mouse.wheel(0, 480);
      await page.waitForTimeout(1400);
      await activate('Interface', page.getByRole('option', { name: '2D cards', exact: true }), 'combobox');
      await activate('2D cards', null, 'option');
      await activate('Done', find('Play'));
    }
    if (v.name === 'desktop') {
      // Lesson 1 by the mouse: the stock, a card onto a row, the stock again, a double click to bank.
      await lessonStart('Drawing from the Stock', 'Stock, 2 cards. Activate to draw.');
      await shot('lesson-1');
      await press('Stock, 2 cards. Activate to draw.');
      await page.waitForTimeout(600);
      await press('Eight of Hearts');
      await shot('lesson-1-selected');
      await press('Nine of Spades');
      await page.waitForTimeout(800);
      await press('Stock, 1 cards. Activate to draw.');
      await page.waitForTimeout(800);
      await double('Ace of Spades');
      await lessonDone(1);
      // A Practice deal by the keyboard: the pile focus, Enter, a hint, pause.
      await press('Play');
      await press('Practice');
      await press('Begin');
      await find('Pause (Esc)').waitFor({ timeout: 30000 });
      await page.waitForTimeout(4000);
      for (const k of ['ArrowDown', 'ArrowRight', 'Enter']) { await page.keyboard.press(k); await page.waitForTimeout(250); }
      await shot('cursor-selected');
      for (const k of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'Enter']) { await page.keyboard.press(k); await page.waitForTimeout(250); }
      await page.waitForTimeout(800);
      await shot('cursor-placed');
      await page.keyboard.press('KeyH');
      await page.waitForTimeout(500);
      await shot('hint');
      await page.keyboard.press('Escape');
      await find('Resume').waitFor({ timeout: 15000 });
      await shot('pause');
      await press('Resume');
    } else if (v.name === 'phone') {
      // Lesson 3 by a finger: a run dragged onto the ten, then a double tap banks the revealed ace.
      await lessonStart('Moving Runs & Reveals', 'Nine of Spades');
      await shot('lesson-3');
      await dragTo('Nine of Spades', 'Ten of Diamonds');
      await page.waitForTimeout(900);
      await shot('lesson-3-dragged');
      await double('Ace of Clubs');
      await lessonDone(3);
    } else {
      const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
      const cards = page.getByRole('option', { name: '2D cards', exact: true });
      await page.mouse.move(450, 285);
      await page.mouse.wheel(0, 480);
      await page.waitForTimeout(1400);
      await activate('Settings', settings);
      await activate('Interface', cards, 'combobox');
      await activate('2D cards', null, 'option');
      await activate('Done', find('Play'));
      await activate('Play', page.getByRole('dialog', { name: 'Choose your table' }));
      await activate('Practice', page.getByRole('dialog', { name: 'Practice — pick a difficulty' }));
      step = 'tap One Pass';
      // The scroll area's checkbox mirror has offset bounds in the web runtime.
      // Tap the drawn checkbox in this route's fixed 844 × 390 viewport.
      await tapPoint(638, 170);
      await page.getByRole('checkbox', { name: 'One Pass', checked: true }).waitFor();
      await activate('Begin', find('Pause (Esc)'));
      await page.waitForTimeout(4000);
      await shot('table');
      await press('Three of Diamonds');
      await press('Four of Spades');
      await find('↦ 1').waitFor();
      await page.getByText(/20 hidden/).first().waitFor();
      await shot('moved');
      await press('⟳ Draw');
      await find('↦ 2').waitFor();
      await find('Stock, 10 cards. Activate to draw.').waitFor();
      await activate('Pause (Esc)', find('Resume'));
      await shot('pause');
      step = 'reload the saved round';
      await page.reload({ waitUntil: 'load', timeout: 120000 });
      await find('Resume garden').waitFor({ timeout: 90000 });
      await activate('Resume garden', find('Pause (Esc)'));
      await find('↦ 2').waitFor();
      await page.getByText(/20 hidden/).first().waitFor();
      await find('Stock, 10 cards. Activate to draw.').waitFor();
      await shot('resumed');
      for (let stock = 10; stock > 0; stock--) {
        await press('⟳ Draw');
        await find(stock === 1 ? 'Stock empty.' : `Stock, ${stock - 1} cards. Activate to draw.`).waitFor();
      }
      await find('↦ 12').waitFor();
      if (await page.getByRole('button', { name: '⟳ Draw', exact: true }).isEnabled()) throw new Error('One Pass allowed recycling after reloading the save');
      await shot('stock-exhausted');
      console.log('# landscape: touch move and draw survived reload, last stock draw disabled recycling');
    }
    reached = true;
  } catch (e) { problems.push(`play (${step}): ${String(e.message || e).split('\n')[0]}`); await shot('failed'); }
  const state = await page.evaluate(() => document.documentElement.dataset.starhermit ?? '');
  const ok = started && state === 'running' && problems.length === 0 && reached;
  failed ||= !ok;
  console.log(`${ok ? 'ok' : 'not ok'} - ${v.name} played: started=${started} state=${state || '-'} played=${reached}`);
  for (const p of problems) console.log(`  ${p}`);
  await ctx.close();
}
await close();
server.close();
process.exit(failed ? 1 : 0);
