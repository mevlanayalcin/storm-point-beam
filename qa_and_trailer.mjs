import { createRequire } from 'module';
import { spawn, execSync } from 'child_process';
import fs from 'fs';

const require = createRequire(import.meta.url);
const { chromium } = require('/tmp/pw_deps/node_modules/playwright-core');

const OUT = '/tmp/storm-point-game/qa';
const VID_DIR = '/tmp/storm-point-game/vid_raw';
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(VID_DIR, { recursive: true });

const srv = spawn('/root/.local/node/bin/npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', '4177', '--strictPort'], {
  cwd: '/tmp/storm-point-game',
  stdio: 'ignore',
});

await new Promise(r => setTimeout(r, 2000));

const errors = [];
const failedUrls = [];
const browser = await chromium.launch({
  executablePath: '/root/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome',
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
  // Capture crisp 1280x720 video (upscaled cleanly to 1920x1080 Lanczos in trailer master) + 6 QA stills
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    recordVideo: { dir: VID_DIR, size: { width: 1280, height: 720 } },
  });
  const page = await ctx.newPage();
  page.on('console', m => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text()); });
  page.on('pageerror', e => errors.push('PAGEERR: ' + e.message));
  page.on('response', r => { if (r.status() >= 400) failedUrls.push(`${r.status()} ${r.url()}`); });

  await page.goto('http://127.0.0.1:4177/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(3200);
  await page.screenshot({ path: `${OUT}/01_title.png` });

  // Start campaign
  await page.click('#btn-start-campaign');
  await page.waitForTimeout(2600);
  await page.screenshot({ path: `${OUT}/02_watch1_spawn.png` });

  // Smoothly sweep beam onto spawned ship and hold lock for ~6.5s so trailer shows live ship steering!
  for (let step = 0; step < 34; step++) {
    await page.evaluate(() => {
      const st = window.__STORM_STATE__;
      if (st && st.ships.length > 0) {
        const s = st.ships[0];
        st.targetBeamAngle = Math.atan2(s.x, -(s.z - 26));
      }
    });
    if (step === 12) await page.screenshot({ path: `${OUT}/03_beam_lock.png` });
    if (step === 18) await page.keyboard.press('KeyF'); // Foghorn sonar ring!
    if (step === 22) await page.screenshot({ path: `${OUT}/04_foghorn_sonar.png` });
    if (step === 25) await page.keyboard.press('KeyW'); // Wind brass clockwork!
    await page.waitForTimeout(200);
  }

  // Transition to dramatic Watch II Aurora Surge with dual vessels + beam tracking
  await page.evaluate(() => {
    const st = window.__STORM_STATE__;
    if (st) {
      st.watchIdx = 1;
      st.savedInWatch = 2;
      st.totalSaved = 5;
      st.score = 1920;
      st.fuel = 72;
      st.gear = 82;
      st.spawnTimer = 0.05;
    }
  });
  for (let step = 0; step < 30; step++) {
    await page.evaluate(() => {
      const st = window.__STORM_STATE__;
      if (st && st.ships.length > 0) {
        const s = st.ships[st.ships.length - 1];
        st.targetBeamAngle = Math.atan2(s.x, -(s.z - 26));
      }
    });
    if (step === 12) await page.keyboard.press('KeyF');
    if (step === 15) await page.screenshot({ path: `${OUT}/05_aurora_surge.png` });
    await page.waitForTimeout(200);
  }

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

  // Dawn victory moment
  await page.evaluate(() => {
    const st = window.__STORM_STATE__;
    if (st) {
      st.mode = 'victory';
      st.dawnProgress = 0.88;
      document.getElementById('hud')?.classList.add('hidden');
      document.getElementById('end-screen')?.classList.remove('hidden');
      document.getElementById('end-title').textContent = 'ALL SOULS SAFE';
      document.getElementById('stat-saved').textContent = '12';
      document.getElementById('stat-watches').textContent = '3';
      document.getElementById('stat-score').textContent = '4850';
    }
  });
  await page.waitForTimeout(2800);
  await page.screenshot({ path: `${OUT}/06_dawn_victory.png` });

  const vidPath = await page.video().path();
  await ctx.close();

  console.log('QA_METRICS:', JSON.stringify(metrics));
  console.log('QA_ERRORS:', JSON.stringify(errors));
  console.log('QA_FAILED_URLS:', JSON.stringify(failedUrls));
  console.log('RAW_VIDEO:', vidPath, fs.statSync(vidPath).size);
  fs.copyFileSync(vidPath, '/tmp/storm-point-game/raw_gameplay.webm');

  execSync(`ffmpeg -y -i ${OUT}/01_title.png -i ${OUT}/02_watch1_spawn.png -i ${OUT}/03_beam_lock.png -i ${OUT}/04_foghorn_sonar.png -i ${OUT}/05_aurora_surge.png -i ${OUT}/06_dawn_victory.png -filter_complex "[0:v]scale=640:360[a];[1:v]scale=640:360[b];[2:v]scale=640:360[c];[3:v]scale=640:360[d];[4:v]scale=640:360[e];[5:v]scale=640:360[f];[a][b][c][d][e][f]xstack=inputs=6:layout=0_0|640_0|1280_0|0_360|640_360|1280_360" -q:v 3 ${OUT}/game_qa_v2.jpg`, { stdio: 'ignore' });
  // Create crisp 1920x1080 hero thumbnail from live beam-lock + aurora frame
  execSync(`ffmpeg -y -i ${OUT}/05_aurora_surge.png -vf "scale=1920:1080:flags=lanczos" -q:v 2 ${OUT}/thumb_storm_game.jpg`, { stdio: 'ignore' });
  console.log('QA_V2_OK:', fs.statSync(`${OUT}/game_qa_v2.jpg`).size);
} finally {
  await browser.close();
  srv.kill();
}
