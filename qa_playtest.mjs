import { chromium } from 'playwright';
import { spawn, execSync } from 'child_process';
import fs from 'fs';

const OUT = '/tmp/storm-point-game/qa';
fs.mkdirSync(OUT, { recursive: true });

// Start vite preview server
const srv = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', '4177', '--strictPort'], {
  cwd: '/tmp/storm-point-game',
  stdio: 'ignore',
});

await new Promise(r => setTimeout(r, 2000));

const errors = [];
const browser = await chromium.launch({
  headless: true,
  args: [
    '--no-sandbox',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--autoplay-policy=no-user-gesture-required',
  ],
});

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  page.on('console', m => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text()); });
  page.on('pageerror', e => errors.push('PAGEERR: ' + e.message));

  await page.goto('http://127.0.0.1:4177/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${OUT}/01_title.png` });

  // Click BEGIN THE WATCH
  await page.click('#btn-start-campaign');
  await page.waitForTimeout(2200);
  await page.screenshot({ path: `${OUT}/02_watch1_spawn.png` });

  // Aim beam directly onto the first spawned ship and trigger foghorn sonar!
  await page.evaluate(() => {
    const st = window.__STORM_STATE__;
    if (st && st.ships.length > 0) {
      const s = st.ships[0];
      const ang = Math.atan2(s.x, -(s.z - 26));
      st.targetBeamAngle = ang;
      st.beamAngle = ang;
    }
  });
  await page.waitForTimeout(1100);
  await page.screenshot({ path: `${OUT}/03_beam_lock.png` });

  // Trigger Foghorn Sonar ring
  await page.keyboard.press('KeyF');
  await page.waitForTimeout(650);
  await page.screenshot({ path: `${OUT}/04_foghorn_sonar.png` });

  // Simulate Watch II Geomagnetic Aurora Surge with 2 active vessels
  await page.evaluate(() => {
    const st = window.__STORM_STATE__;
    if (st) {
      st.watchIdx = 1;
      st.savedInWatch = 2;
      st.totalSaved = 5;
      st.score = 1920;
      st.fuel = 68;
      st.gear = 74;
    }
  });
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${OUT}/05_aurora_surge.png` });

  // Check state metrics & trigger Dawn Victory preview
  const metrics = await page.evaluate(() => {
    const st = window.__STORM_STATE__;
    return {
      mode: st?.mode,
      shipsCount: st?.ships?.length,
      lockedShip: st?.lockedShipName,
      fuel: Math.round(st?.fuel || 0),
      gear: Math.round(st?.gear || 0),
      lives: st?.lives,
    };
  });
  await page.evaluate(() => {
    const st = window.__STORM_STATE__;
    if (st) {
      st.mode = 'victory';
      st.dawnProgress = 0.85;
      document.getElementById('hud')?.classList.add('hidden');
      document.getElementById('end-screen')?.classList.remove('hidden');
      document.getElementById('end-title').textContent = 'ALL SOULS SAFE';
      document.getElementById('stat-saved').textContent = '12';
      document.getElementById('stat-watches').textContent = '3';
      document.getElementById('stat-score').textContent = '4850';
    }
  });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/06_dawn_victory.png` });

  console.log('QA_METRICS:', JSON.stringify(metrics));
  console.log('QA_ERRORS:', JSON.stringify(errors));

  // Build 3x2 contact sheet
  execSync(`ffmpeg -y -i ${OUT}/01_title.png -i ${OUT}/02_watch1_spawn.png -i ${OUT}/03_beam_lock.png -i ${OUT}/04_foghorn_sonar.png -i ${OUT}/05_aurora_surge.png -i ${OUT}/06_dawn_victory.png -filter_complex "[0:v]scale=640:360[a];[1:v]scale=640:360[b];[2:v]scale=640:360[c];[3:v]scale=640:360[d];[4:v]scale=640:360[e];[5:v]scale=640:360[f];[a][b][c][d][e][f]xstack=inputs=6:layout=0_0|640_0|1280_0|0_360|640_360|1280_360" -q:v 3 ${OUT}/game_qa.jpg`, { stdio: 'ignore' });
  console.log('QA_SHEET_OK:', fs.statSync(`${OUT}/game_qa.jpg`).size);
} finally {
  await browser.close();
  srv.kill();
}
