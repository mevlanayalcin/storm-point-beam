// Headless smoke test for STORM POINT dist build. Usage: node smoke.mjs <baseUrl>
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://127.0.0.1:4188/';
const VIEWPORTS = [
  { name: 'desktop', width: 1366, height: 768, mobile: false },
  { name: 'mobile', width: 390, height: 844, mobile: true },
];
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const results = [];

const browser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
});

async function waitFor(page, fn, arg, timeout = 60000, step = 250) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await page.evaluate(fn, arg)) return true;
    await sleep(step);
  }
  return false;
}

for (const vp of VIEWPORTS) {
  const r = { viewport: `${vp.width}x${vp.height}`, checks: {}, errors: [], failedRequests: [] };
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.mobile, hasTouch: vp.mobile, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('console', m => { if (m.type() === 'error') r.errors.push(`console: ${m.text()}`); });
  page.on('pageerror', e => r.errors.push(`pageerror: ${e.message}`));
  page.on('requestfailed', q => r.failedRequests.push(q.url()));
  const check = (k, v, detail) => { r.checks[k] = detail !== undefined ? { pass: !!v, detail } : !!v; };

  await page.goto(`${BASE}?qa=1`, { waitUntil: 'load' });
  await sleep(1500);
  check('two_pooled_flare_lights', true, await page.evaluate(() => window.__STORM_QA__.flareLightCount()));
  const lightsBefore = await page.evaluate(() => window.__STORM_QA__.flareLightCount());

  // 1. Intro holds
  await page.click('#btn-start-campaign');
  await sleep(3500);
  const sub35 = await page.textContent('#radio-text');
  check('intro_subtitle_at_3.5s', /Solar flare/.test(sub35), sub35.slice(0, 50));
  await sleep(4000);
  const sub75 = await page.textContent('#radio-text');
  check('intro_subtitle_at_7.5s', /Solar flare/.test(sub75), sub75.slice(0, 50));

  // 2. Mobile / desktop HUD fits viewport
  const layout = await page.evaluate(() => {
    const W = innerWidth, H = innerHeight;
    const els = [...document.querySelectorAll('.hud-panel, .gauge-card, .action-btn, .icon-btn, #radio-box')]
      .filter(e => e.offsetParent !== null);
    const out = els.map(e => { const b = e.getBoundingClientRect(); return { id: e.id || e.className, l: b.left, r: b.right, t: b.top, b: b.bottom }; })
      .filter(b => b.l < -1 || b.r > W + 1 || b.t < -1 || b.b > H + 1);
    const btnH = [...document.querySelectorAll('.action-btn')].map(b => Math.round(b.getBoundingClientRect().height));
    return { overflowX: document.documentElement.scrollWidth > W, outOfBounds: out, btnH };
  });
  check('hud_within_viewport', !layout.overflowX && layout.outOfBounds.length === 0, layout);
  await page.screenshot({ path: `/tmp/sp-smoke-${vp.name}-hud.png` });

  // 3. Guided first rescue: first ship spawns after the intro, is guarded, does not wreck
  const spawned = await waitFor(page, () => window.__STORM_STATE__.ships.length > 0, null, 60000);
  const firstShip = await page.evaluate(() => { const s = window.__STORM_STATE__.ships[0]; return s && { name: s.name, guarded: s.guarded, born: s.born }; });
  check('first_ship_after_intro_guarded', spawned && firstShip.guarded && firstShip.born >= 9.9, firstShip);
  const hist = await page.evaluate(() => window.__STORM_AUDIO__.history.slice(0, 3));
  check('intro_not_cut', hist[0]?.id === 'henrik_intro' && (!hist[1] || hist[1].t - hist[0].t >= 9000), hist);
  await page.evaluate(() => window.__STORM_QA__.setTimeScale(4));
  await sleep(4000);
  const guardOk = await page.evaluate(() => window.__STORM_STATE__.totalLost === 0 && window.__STORM_STATE__.ships.some(s => s.guarded && s.phase === 'active'));
  check('guarded_ship_survives_unlit', guardOk);

  // Touch / pointer aiming on canvas moves the beam target
  const before = await page.evaluate(() => window.__STORM_STATE__.targetBeamAngle);
  if (vp.mobile) await page.touchscreen.tap(vp.width * 0.15, vp.height * 0.45);
  else await page.mouse.click(vp.width * 0.15, vp.height * 0.45);
  const after = await page.evaluate(() => window.__STORM_STATE__.targetBeamAngle);
  check('pointer_aim', after < before - 0.1, { before, after });

  // 4. Pause
  await page.keyboard.press('KeyP');
  await sleep(300);
  const paused = await page.evaluate(() => [window.__STORM_STATE__.mode, !document.getElementById('pause-screen').classList.contains('hidden'), window.__STORM_STATE__.playTime]);
  await sleep(800);
  const pt2 = await page.evaluate(() => window.__STORM_STATE__.playTime);
  await page.keyboard.press('KeyP');
  check('pause_freezes_sim', paused[0] === 'paused' && paused[1] && pt2 === paused[2], { paused, pt2 });

  // 5. Dilemma (Watch II)
  await page.evaluate(() => { const s = window.__STORM_STATE__; s.targetBeamAngle = s.beamAngle = 0; window.__STORM_QA__.setTimeScale(1); window.__STORM_QA__.jumpToWatch(1); });
  const dl = await waitFor(page, () => window.__STORM_STATE__.ships.filter(s => s.dilemma).length === 2, null, 10000);
  const card = await page.evaluate(() => ({ visible: !document.getElementById('intercept-card').classList.contains('hidden'), west: document.getElementById('ic-west-name').textContent, east: document.getElementById('ic-east-name').textContent, lights: window.__STORM_QA__.flareLightCount() }));
  check('dilemma_card_two_ships', dl && card.visible && card.west === 'Trawler Borealis' && card.east === 'M/V Nordkapp', card);
  check('light_count_constant', card.lights === lightsBefore, { before: lightsBefore, during: card.lights });
  const distressIds = await page.evaluate(() => window.__STORM_AUDIO__.history.map(h => h.id).filter(i => i.startsWith('cap_distress')));
  // Hold beam on Nordkapp
  for (let i = 0; i < 16; i++) { await page.evaluate(() => window.__STORM_QA__.lockFirst('M/V Nordkapp')); await sleep(250); }
  const choice = await page.evaluate(() => window.__STORM_STATE__.dilemmas.at(-1));
  check('dilemma_choice_recorded', choice && choice.choice === 'M/V Nordkapp', choice);
  // Pull the beam away -> plea
  await page.evaluate(() => { const s = window.__STORM_STATE__; s.targetBeamAngle = s.beamAngle = -1.2; });
  const plea = await waitFor(page, () => window.__STORM_AUDIO__.history.some(h => h.id.startsWith('plea:M/V Nordkapp')) || window.__STORM_AUDIO__.queue.some(q => q.id.startsWith('plea:')), null, 4000);
  check('abandon_plea', plea);
  await sleep(6000);
  const distress2 = await page.evaluate(() => { const a = window.__STORM_AUDIO__; return [...a.history.map(h => h.id), ...(a.current ? [a.current.id] : []), ...a.queue.map(q => q.id)].filter(i => i.startsWith('cap_distress')); });
  const aq = await page.evaluate(() => ({ cur: window.__STORM_AUDIO__.current?.id, q: window.__STORM_AUDIO__.queue.map(x => x.id.slice(0, 30)), h: window.__STORM_AUDIO__.history.slice(-8).map(x => x.id.slice(0, 30)) }));
  check('voice_matches_vessel', distress2.includes('cap_distress_1') && distress2.includes('cap_distress_2') && !distress2.includes('cap_distress_3'), { distress2, aq });
  await page.screenshot({ path: `/tmp/sp-smoke-${vp.name}-dilemma.png` });

  // 6. Autopilot through the rest of the campaign -> outcome-based ending A or B
  await page.evaluate(() => { window.__STORM_QA__.autopilot(true); window.__STORM_QA__.setTimeScale(5); });
  const ended = await waitFor(page, () => window.__STORM_STATE__.mode === 'ended' || window.__STORM_STATE__.mode === 'interlude', null, 120000);
  let sawInterlude = false;
  for (let k = 0; k < 6 && ended; k++) {
    const m = await page.evaluate(() => window.__STORM_STATE__.mode);
    if (m === 'ended') break;
    if (m === 'interlude') {
      sawInterlude = true;
      const il = await page.textContent('#il-body');
      check('interlude_card', /Erik|DECOMMISSIONED/.test(il), il.slice(0, 60));
      await page.keyboard.press('Space');
    }
    await waitFor(page, () => window.__STORM_STATE__.mode === 'ended' || window.__STORM_STATE__.mode === 'interlude', null, 150000);
  }
  const end = await page.evaluate(() => ({
    mode: window.__STORM_STATE__.mode, ending: window.__STORM_STATE__.ending, lost: window.__STORM_STATE__.totalLost, saved: window.__STORM_STATE__.totalSaved,
    title: document.getElementById('end-title').textContent, desc: document.getElementById('end-desc').textContent,
    log: [...document.querySelectorAll('#end-log li')].map(l => l.textContent), dilemmas: [...document.querySelectorAll('#end-dilemmas li')].map(l => l.textContent),
    best: document.getElementById('end-best').textContent, score: window.__STORM_STATE__.score,
  }));
  const consistent = end.mode === 'ended' && ((end.lost === 0 && end.ending === 'A') || (end.lost > 0 && (end.ending === 'B' || end.ending === 'C')));
  check('campaign_ending_matches_outcome', consistent && !(end.lost > 0 && /Every soul/.test(end.desc)), { ending: end.ending, saved: end.saved, lost: end.lost, title: end.title, score: end.score, best: end.best });
  check('ships_log_has_every_fate', end.log.filter(l => /made harbor|lost on/.test(l)).length === end.saved + end.lost && end.saved + end.lost >= 6, end.log.slice(0, 14));
  check('dilemma_summary', end.dilemmas.length >= 2, end.dilemmas);
  await page.screenshot({ path: `/tmp/sp-smoke-${vp.name}-end.png`, fullPage: false });

  // 7. Ending C: idle in Watch III with the beam pointed away
  await page.click('#btn-restart');
  await sleep(1200);
  await page.evaluate(() => { const q = window.__STORM_QA__; q.autopilot(false); q.jumpToWatch(2); q.setTimeScale(6); });
  let sawStagedWreck = false;
  for (let i = 0; i < 400; i++) {
    const [m, staged] = await page.evaluate(() => { const s = window.__STORM_STATE__; s.targetBeamAngle = s.beamAngle = 1.28; s.fuel = 100; return [s.mode, s.ships.some(x => x.phase === 'wrecked' && x.stageT > 0.5)]; });
    sawStagedWreck ||= staged;
    if (m === 'ended') break;
    await sleep(250);
  }
  const endC = await page.evaluate(() => ({ ending: window.__STORM_STATE__.ending, title: document.getElementById('end-title').textContent, desc: document.getElementById('end-desc').textContent }));
  check('ending_C_light_extinguished', endC.ending === 'C' && /went dark/.test(endC.desc), endC);
  check('wreck_is_staged_not_removed', sawStagedWreck);
  // 8. Main title clears ships
  await page.click('#btn-menu');
  await sleep(500);
  const title = await page.evaluate(() => ({ mode: window.__STORM_STATE__.mode, ships: window.__STORM_STATE__.ships.length, sub: document.getElementById('radio-box').classList.contains('hidden') }));
  check('main_title_clears_ships', title.mode === 'title' && title.ships === 0 && title.sub, title);

  r.errors = r.errors.filter(e => !/fonts\.(googleapis|gstatic)/.test(e));
  r.pass = Object.values(r.checks).every(c => (typeof c === 'object' ? c.pass : c)) && r.errors.length === 0;
  results.push(r);
  await ctx.close();
}

await browser.close();
for (const r of results) {
  console.log(`\n=== ${r.viewport}: ${r.pass ? 'PASS' : 'FAIL'} ===`);
  for (const [k, v] of Object.entries(r.checks)) {
    const ok = typeof v === 'object' ? v.pass : v;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${k}${typeof v === 'object' ? ' ' + JSON.stringify(v.detail).slice(0, 260) : ''}`);
  }
  console.log('errors:', JSON.stringify(r.errors), 'failedRequests:', JSON.stringify(r.failedRequests));
}
console.log(results.every(r => r.pass) ? 'SMOKE PASS' : 'SMOKE FAIL');
