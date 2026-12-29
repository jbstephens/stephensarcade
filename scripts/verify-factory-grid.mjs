#!/usr/bin/env node
// Stephens Arcade — headless check of the Game Factory grid (factory-grid/).
//
//   node --experimental-websocket scripts/verify-factory-grid.mjs
//
// Serves the repo, opens /factory-grid/ at 1280x720 with a stubbed pad and checks:
// the list is read out of the mirrored book and every tile's game file exists;
// D-pad moves the selection; L1/R1 change shelf; triangle adds a favourite;
// X opens the game in an iframe; a 1.1 s PS hold INSIDE the game closes it back
// to the grid (and the still-held button does not also leave the grid);
// a PS hold on the grid goes to /; zero console errors.
// Screenshots: verify-shots/factory-grid-*.png. Exit non-zero on any failure.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, sleep, serveRepo, launchChrome, openPage, GAMEPAD_STUB } from '../lib/harness.mjs';

const SHOTS = path.join(ROOT, 'verify-shots');
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`   ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

const srv = await serveRepo({ port: 8977 });
const chrome = await launchChrome({ port: 9383 });
let code = 1;
try {
  const page = await openPage(chrome.port, { inject: [GAMEPAD_STUB] });
  await page.nav(`${srv.url}/factory-grid/`);
  await page.waitFor(`document.querySelectorAll('.tile').length > 50`, 'tiles', 15000);
  const n = await page.eval(`document.querySelectorAll('.tile').length`);
  check('list read from the mirrored book', n >= 500, `${n} tiles`);

  const files = await page.eval(`JSON.parse(localStorage.getItem('sesGfList')).map(g => g.f)`);
  const missing = files.filter(f => !fs.existsSync(path.join(ROOT, 'factory', f.split('?')[0])));
  check('every tile points at a mirrored file', missing.length === 0, missing.slice(0, 5).join(' ') || `${files.length} files`);
  await page.screenshot(path.join(SHOTS, 'factory-grid-1-all.png'));

  const selIdx = `[...document.querySelectorAll('.tile')].findIndex(t => t.classList.contains('sel'))`;
  await page.connectPad(0); await sleep(150);
  await page.pressPad('right'); await sleep(80);
  await page.pressPad('down'); await sleep(80);
  const cols = await page.eval(`+getComputedStyle(document.getElementById('grid')).getPropertyValue('--cols')`);
  const at = await page.eval(selIdx);
  check('D-pad right then down moves the selection', at === 1 + cols, `selected #${at}, ${cols} columns`);

  await page.pressPad('r2'); await sleep(80);
  const at2 = await page.eval(selIdx);
  check('R2 jumps a screen', at2 > at + cols, `#${at} -> #${at2}`);
  await page.screenshot(path.join(SHOTS, 'factory-grid-2-scrolled.png'));

  await page.pressPad('north'); await sleep(80);
  const favName = await page.eval(`document.getElementById('fName').textContent`);
  for (let i = 0; i < 2; i++) { await page.pressPad('r1'); await sleep(120); }
  const favTab = await page.eval(`document.querySelector('.tab.on').textContent`);
  const favTiles = await page.eval(`[...document.querySelectorAll('.tile .nm')].map(e => e.textContent)`);
  check('triangle adds a favourite; R1 R1 reaches the FAVORITES shelf', /FAVORITES/.test(favTab) && favTiles.length === 1 && favTiles[0] === favName, `${favTab}: ${favTiles.join(', ')}`);
  await page.screenshot(path.join(SHOTS, 'factory-grid-3-favorites.png'));

  await page.pressPad('south'); await sleep(200);
  await page.waitFor(`!!document.querySelector('#player.open iframe')`, 'game iframe', 5000);
  const src = await page.eval(`document.querySelector('#player iframe').getAttribute('src')`);
  check('X opens the game in an iframe', /^\/factory\/.+\.html\?v=\d+$/.test(src), src);
  await page.waitFor(`(() => { try { const w = document.querySelector('#player iframe').contentWindow; return w.document.readyState === 'complete' && !!w.document.getElementById('__gf_pad_exit'); } catch (e) { return false; } })()`, 'game loaded with console overlays', 20000);
  await sleep(1500);
  await page.screenshot(path.join(SHOTS, 'factory-grid-4-game.png'));

  // PS hold: the overlay inside the game reads the pads (iframes share the top page's pads on a real console)
  await page.eval(`(() => { const w = document.querySelector('#player iframe').contentWindow; w.navigator.getGamepads = () => window.__pads; })()`);
  await page.eval(`__press(0,'home',true)`);
  let closed = false;
  for (let t = 0; t < 40 && !closed; t++) { await sleep(100); closed = await page.eval(`!document.querySelector('#player iframe')`); }
  check('PS held inside the game returns to the grid', closed);
  await sleep(1400);   // keep holding: the same hold must not also leave the grid
  const still = await page.eval(`location.pathname`);
  check('the closing hold does not also leave the grid', still === '/factory-grid/', still);
  await page.eval(`__press(0,'home',false)`); await sleep(200);
  const recentOk = await page.eval(`JSON.parse(localStorage.getItem('sesGfRecent')).length === 1`);
  check('the game is remembered in PLAYED LATELY', recentOk);

  await page.eval(`__press(0,'home',true)`);
  let left = false;
  for (let t = 0; t < 30 && !left; t++) { await sleep(100); left = (await page.eval(`location.pathname`)) === '/'; }
  check('PS held on the grid goes to the arcade (/)', left);

  check('0 console errors', page.errors.length === 0, page.errors.slice(0, 3).join(' | '));
  await page.close();
  const bad = results.filter(r => !r.ok).length;
  console.log(`\n${results.length - bad}/${results.length} passed; screenshots: verify-shots/factory-grid-*.png`);
  code = bad ? 1 : 0;
} catch (e) {
  console.error('verify-factory-grid: ' + (e.stack || e));
} finally {
  chrome.kill(); await srv.close();
}
process.exit(code);
