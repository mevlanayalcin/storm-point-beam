import * as THREE from 'three';
import './style.css';
import { StormAudio } from './audio.js';
import {
  LIGHTHOUSE_POS,
  HARBOR_GATE,
  sampleWaveHeight,
  createOcean,
  createSkyAurora,
  createLighthouse,
  createTrawler,
  createReef,
  createHarborBuoy,
  createRainSystem,
} from './world.js';

const WATCHES = [
  { name: 'Watch I · First Blackout', shipsToSave: 3, maxActive: 1, shipSpeed: 3.15, stormAmp: 0.85, aurora: 0.45, fuelDrain: 2.6, spawnList: ['Trawler Borealis', 'M/V Nordkapp', 'F/V Skagerrak'] },
  { name: 'Watch II · Geomagnetic Surge', shipsToSave: 4, maxActive: 2, shipSpeed: 3.65, stormAmp: 1.05, aurora: 0.88, fuelDrain: 3.2, spawnList: ['M/V Nordkapp', 'R/V Skagerrak', 'S.S. Faroe', 'Trawler Borealis'] },
  { name: "Watch III · The Gale of '26", shipsToSave: 5, maxActive: 2, shipSpeed: 4.10, stormAmp: 1.25, aurora: 1.15, fuelDrain: 3.7, spawnList: ['Trawler Borealis', 'R/V Skagerrak', 'M/V Bergen', 'S.S. Faroe', 'F/V Lofoten'] },
];

const REEF_SPECS = [
  [-21, -8, 4.4],
  [20, -10, 4.6],
  [-11, -22, 3.8],
  [12, -21, 3.8],
  [-29, -24, 4.2],
  [28, -23, 4.3],
];

// DOM refs
const canvas = document.getElementById('game-canvas');
const titleScreen = document.getElementById('title-screen');
const endScreen = document.getElementById('end-screen');
const hud = document.getElementById('hud');
const hudWatchName = document.getElementById('hud-watch-name');
const hudSaved = document.getElementById('hud-saved');
const hudScore = document.getElementById('hud-score');
const hudBearing = document.getElementById('hud-bearing');
const hudStormState = document.getElementById('hud-storm-state');
const hudLives = document.getElementById('hud-lives');
const lockBanner = document.getElementById('lock-banner');
const lockText = document.getElementById('lock-text');
const radioBox = document.getElementById('radio-box');
const radioSpeaker = document.getElementById('radio-speaker');
const radioText = document.getElementById('radio-text');
const barFuel = document.getElementById('bar-fuel');
const barGear = document.getElementById('bar-gear');
const barHorn = document.getElementById('bar-horn');
const valFuel = document.getElementById('val-fuel');
const valGear = document.getElementById('val-gear');
const valHorn = document.getElementById('val-horn');

// Renderer & Scene
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.18;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x060d17, 0.0085);

const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.5, 320);
camera.position.set(0, 23.5, 44.5);
camera.lookAt(0, 5.2, -16);

// Lighting
scene.add(new THREE.HemisphereLight(0x52829e, 0x0b121c, 0.85));
const moonLight = new THREE.DirectionalLight(0x8ec5e8, 1.15);
moonLight.position.set(-28, 48, -32);
scene.add(moonLight);

// World props
const sky = createSkyAurora();
scene.add(sky.mesh);

const ocean = createOcean();
scene.add(ocean.mesh);

const lighthouse = createLighthouse();
scene.add(lighthouse.root);

const reefs = REEF_SPECS.map(([x, z, r]) => {
  const reef = createReef(x, z, r);
  scene.add(reef.group);
  return reef;
});

const buoys = [
  createHarborBuoy(-7.2, HARBOR_GATE.z),
  createHarborBuoy(7.2, HARBOR_GATE.z),
];
buoys.forEach(b => scene.add(b.group));

const rain = createRainSystem();
scene.add(rain.points);

// Audio Manager (17 real ElevenLabs stems)
const audio = new StormAudio((speaker, text, isCaptain) => {
  if (!speaker) {
    radioBox.classList.add('hidden');
    return;
  }
  radioSpeaker.textContent = speaker;
  radioText.textContent = text;
  radioBox.classList.toggle('captain', !!isCaptain);
  radioBox.classList.remove('hidden');
});

// Game State
const state = {
  mode: 'title', // 'title' | 'playing' | 'victory' | 'gameover'
  endless: false,
  watchIdx: 0,
  savedInWatch: 0,
  totalSaved: 0,
  score: 0,
  lives: 3,
  fuel: 100,
  gear: 100,
  hornCooldown: 0,
  sonarRadius: -10,
  sonarAlpha: 0,
  beamAngle: 0, // 0 = straight North (-Z), negative = West (-X), positive = East (+X)
  targetBeamAngle: 0,
  dawnProgress: 0,
  ships: [],
  spawnTimer: 0,
  spawnCursor: 0,
  keys: new Set(),
  pumpingFuel: false,
  mouseActive: false,
  lockedShipName: null,
};

// Expose clean diagnostic state for automated visual verification & playtesting
window.__STORM_STATE__ = state;

function updateLivesUI() {
  const lamps = hudLives.querySelectorAll('.lamp');
  lamps.forEach((el, idx) => {
    el.classList.toggle('on', idx < state.lives);
    el.classList.toggle('lost', idx >= state.lives);
  });
}

function clearShips() {
  for (const s of state.ships) scene.remove(s.mesh.group);
  state.ships = [];
}

function spawnShip() {
  const w = WATCHES[Math.min(state.watchIdx, WATCHES.length - 1)];
  const name = w.spawnList[state.spawnCursor % w.spawnList.length];
  state.spawnCursor++;

  // Spawn along the dark outer Atlantic arc (west/east flanks) drifting hazardously toward reefs
  const side = (state.spawnCursor % 2 === 0 ? 1 : -1);
  const startX = side * (30 + Math.random() * 14);
  const startZ = -4 - Math.random() * 18;
  const trawler = createTrawler(name);
  trawler.group.position.set(startX, 0, startZ);
  scene.add(trawler.group);

  // Initial lost heading aims roughly inward toward nearest reef hazard so player MUST guide them!
  const hazard = reefs[side < 0 ? 0 : 1];
  const initHeading = Math.atan2(hazard.x - startX, hazard.z - startZ);

  const ship = {
    name,
    mesh: trawler,
    x: startX,
    z: startZ,
    heading: initHeading,
    speed: w.shipSpeed * (0.94 + Math.random() * 0.14),
    locked: false,
    lockCharge: 0,
    announcedLock: false,
    revealedTimer: 4.5,
  };
  state.ships.push(ship);

  audio.playSFX('sfx_foghorn', 0.48, 800);
  const distressKeys = ['cap_distress_1', 'cap_distress_2', 'cap_distress_3'];
  audio.playVoice(distressKeys[(state.spawnCursor - 1) % 3], true, 3200);
}

function updateWatchHUD() {
  const w = WATCHES[Math.min(state.watchIdx, WATCHES.length - 1)];
  hudWatchName.textContent = state.endless ? `Endless Gale · Wave ${state.watchIdx + 1}` : w.name;
  hudSaved.textContent = state.endless ? `${state.totalSaved} SAVED` : `${state.savedInWatch} / ${w.shipsToSave}`;
  hudScore.textContent = `${state.score}`;
  hudStormState.textContent = state.watchIdx >= 1 ? 'SOLAR AURORA SURGE' : 'GEOMAGNETIC GALE';
  hudStormState.classList.toggle('surge', state.watchIdx >= 1);
}

async function startGame(endless = false) {
  await audio.init();
  audio.startStormBed();
  clearShips();

  state.mode = 'playing';
  state.endless = endless;
  state.watchIdx = 0;
  state.savedInWatch = 0;
  state.totalSaved = 0;
  state.score = 0;
  state.lives = 3;
  state.fuel = 100;
  state.gear = 100;
  state.hornCooldown = 0;
  state.sonarRadius = -10;
  state.sonarAlpha = 0;
  state.beamAngle = 0;
  state.targetBeamAngle = 0;
  state.dawnProgress = 0;
  state.spawnCursor = 0;
  state.spawnTimer = 1.4;
  state.lockedShipName = null;

  titleScreen.classList.add('hidden');
  endScreen.classList.add('hidden');
  hud.classList.remove('hidden');
  updateLivesUI();
  updateWatchHUD();

  audio.playSFX('sfx_kerosene', 0.65, 200);
  audio.playVoice('henrik_intro', false, 1000);
}

function triggerEnd(victory) {
  state.mode = victory ? 'victory' : 'gameover';
  hud.classList.add('hidden');
  endScreen.classList.remove('hidden');
  document.getElementById('end-kicker').textContent = victory ? 'DAWN OVER STORM POINT' : 'THE BEAM WENT DARK';
  document.getElementById('end-title').textContent = victory ? 'ALL SOULS SAFE' : 'WATCH LOST';
  document.getElementById('end-desc').textContent = victory
    ? 'Silver dawn breaks across the North Atlantic. Every vessel cleared the granite shoals on your analog Fresnel beam.'
    : 'Three signals were lost to the storm shoals. Relight the kerosene burner and steady the brass clockwork.';
  document.getElementById('stat-saved').textContent = `${state.totalSaved}`;
  document.getElementById('stat-watches').textContent = `${victory ? WATCHES.length : state.watchIdx + 1}`;
  document.getElementById('stat-score').textContent = `${state.score}`;

  if (victory) {
    audio.playSFX('sfx_harbor_bell', 0.85, 200);
    audio.playVoice('henrik_victory', false, 500);
  } else {
    audio.playSFX('sfx_foghorn', 0.85, 200);
    audio.playVoice('henrik_gameover', false, 500);
  }
}

function windClockwork() {
  if (state.mode !== 'playing') return;
  state.gear = Math.min(100, state.gear + 24);
  audio.playSFX('sfx_clockwork', 0.72, 220);
}

function soundFoghorn() {
  if (state.mode !== 'playing' || state.hornCooldown > 0) return;
  state.hornCooldown = 6.0;
  state.sonarRadius = 3.0;
  state.sonarAlpha = 1.0;
  audio.playSFX('sfx_foghorn', 0.85, 300);
  for (const s of state.ships) s.revealedTimer = 6.0;
}

// Mouse aiming raycast onto sea plane y = 0
const raycaster = new THREE.Raycaster();
const mouseNdc = new THREE.Vector2();
const seaPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const hitPt = new THREE.Vector3();

window.addEventListener('pointermove', (e) => {
  if (state.mode !== 'playing') return;
  state.mouseActive = true;
  mouseNdc.x = (e.clientX / window.innerWidth) * 2 - 1;
  mouseNdc.y = -(e.clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(mouseNdc, camera);
  if (raycaster.ray.intersectPlane(seaPlane, hitPt)) {
    const dx = hitPt.x - LIGHTHOUSE_POS.x;
    const dz = hitPt.z - LIGHTHOUSE_POS.z;
    if (dz < -1.5) {
      const ang = Math.atan2(dx, -dz);
      state.targetBeamAngle = THREE.MathUtils.clamp(ang, -1.28, 1.28);
    }
  }
});

window.addEventListener('keydown', (e) => {
  const code = e.code;
  state.keys.add(code);
  if (code === 'Space' && state.mode === 'playing') {
    e.preventDefault();
    if (!state.pumpingFuel) {
      state.pumpingFuel = true;
      audio.playSFX('sfx_kerosene', 0.55, 500);
    }
  }
  if (code === 'KeyW' && !e.repeat) windClockwork();
  if (code === 'KeyF' && !e.repeat) soundFoghorn();
  if ((code === 'KeyA' || code === 'KeyD' || code === 'ArrowLeft' || code === 'ArrowRight')) {
    state.mouseActive = false;
  }
});

window.addEventListener('keyup', (e) => {
  state.keys.delete(e.code);
  if (e.code === 'Space') state.pumpingFuel = false;
});

// UI Button bindings
document.getElementById('btn-start-campaign').addEventListener('click', () => startGame(false));
document.getElementById('btn-start-endless').addEventListener('click', () => startGame(true));
document.getElementById('btn-restart').addEventListener('click', () => startGame(state.endless));
document.getElementById('btn-menu').addEventListener('click', () => {
  state.mode = 'title';
  endScreen.classList.add('hidden');
  hud.classList.add('hidden');
  titleScreen.classList.remove('hidden');
});

const btnFuel = document.getElementById('btn-fuel');
btnFuel.addEventListener('pointerdown', () => { state.pumpingFuel = true; audio.playSFX('sfx_kerosene', 0.55, 450); });
window.addEventListener('pointerup', () => { state.pumpingFuel = false; });
document.getElementById('btn-gear').addEventListener('click', windClockwork);
document.getElementById('btn-horn').addEventListener('click', soundFoghorn);

const btnMute = document.getElementById('btn-mute');
btnMute.addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  btnMute.textContent = audio.muted ? 'MUTED' : 'AUDIO ON';
});
document.getElementById('btn-help').addEventListener('click', () => {
  audio.onSubtitle('KEEPER MANUAL', 'Sweep beam with MOUSE or A/D onto ships to steer them between the emerald harbor buoys. Hold SPACE for kerosene, tap W for clockwork, F for foghorn.', false);
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// Main 60fps Loop
let prevTime = performance.now();

function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, (now - prevTime) / 1000);
  prevTime = now;
  const t = now * 0.001;

  const wCfg = WATCHES[Math.min(state.watchIdx, WATCHES.length - 1)];
  const stormAmp = state.mode === 'victory' ? 0.45 : (state.mode === 'title' ? 0.9 : wCfg.stormAmp);

  // Smooth dawn shift on victory
  if (state.mode === 'victory') {
    state.dawnProgress = Math.min(1, state.dawnProgress + dt * 0.25);
  } else {
    state.dawnProgress = Math.max(0, state.dawnProgress - dt * 0.4);
  }

  // Update ocean & sky uniforms
  ocean.uniforms.uTime.value = t;
  ocean.uniforms.uStormAmp.value = stormAmp;
  ocean.uniforms.uDawn.value = state.dawnProgress;
  sky.uniforms.uTime.value = t;
  sky.uniforms.uSurge.value = state.mode === 'playing' ? wCfg.aurora : 0.55;
  sky.uniforms.uDawn.value = state.dawnProgress;

  // Idle sweeping beam on title/victory screens
  if (state.mode !== 'playing') {
    state.beamAngle = Math.sin(t * 0.42) * 0.85;
    lighthouse.beamPivot.rotation.y = -state.beamAngle;
    lighthouse.outerMat.uniforms.uOpacity.value = 0.36;
    lighthouse.innerMat.uniforms.uOpacity.value = 0.52;
    ocean.uniforms.uBeamDir.value.set(Math.sin(state.beamAngle), -Math.cos(state.beamAngle));
    ocean.uniforms.uBeamIntensity.value = 1.05;
  } else {
    // Keyboard steering
    const keySpeed = 1.55 * (0.45 + 0.55 * (state.gear / 100));
    if (state.keys.has('KeyA') || state.keys.has('ArrowLeft')) state.targetBeamAngle = Math.max(-1.28, state.targetBeamAngle - keySpeed * dt);
    if (state.keys.has('KeyD') || state.keys.has('ArrowRight')) state.targetBeamAngle = Math.min(1.28, state.targetBeamAngle + keySpeed * dt);

    // Slew beam respecting brass clockwork tension
    const maxSlew = (1.1 + 3.4 * (state.gear / 100)) * dt;
    const diff = state.targetBeamAngle - state.beamAngle;
    const step = THREE.MathUtils.clamp(diff, -maxSlew, maxSlew);
    state.beamAngle += step;

    // Drain clockwork slightly on movement + ambient tension loss
    state.gear = Math.max(0, state.gear - (Math.abs(step) * 5.2 + 1.55 * dt));
    if (state.gear < 22) audio.playVoice('henrik_gear_low', false, 9000);

    // Kerosene burn & pumping
    if (state.pumpingFuel) {
      state.fuel = Math.min(100, state.fuel + 34 * dt);
    } else {
      state.fuel = Math.max(0, state.fuel - wCfg.fuelDrain * dt);
    }
    if (state.fuel < 24) audio.playVoice('henrik_fuel_low', false, 9000);

    // Beam intensity flickers below 25% kerosene
    let beamStrength = THREE.MathUtils.clamp(state.fuel / 40, 0.08, 1.15);
    if (state.fuel < 25 && state.fuel > 0) {
      beamStrength *= 0.65 + 0.35 * Math.sin(t * 28.0);
    }
    if (state.fuel <= 0.5) beamStrength = 0.03;

    lighthouse.beamPivot.rotation.y = -state.beamAngle;
    lighthouse.outerMat.uniforms.uOpacity.value = 0.36 * beamStrength;
    lighthouse.innerMat.uniforms.uOpacity.value = 0.52 * beamStrength;
    lighthouse.lampLight.intensity = 18 * beamStrength;
    lighthouse.glassMat.emissiveIntensity = 0.75 * beamStrength;

    const bDirX = Math.sin(state.beamAngle);
    const bDirZ = -Math.cos(state.beamAngle);
    ocean.uniforms.uBeamDir.value.set(bDirX, bDirZ);
    ocean.uniforms.uBeamIntensity.value = beamStrength;

    // Sonar ring expansion
    if (state.hornCooldown > 0) state.hornCooldown = Math.max(0, state.hornCooldown - dt);
    if (state.sonarAlpha > 0) {
      state.sonarRadius += 34 * dt;
      state.sonarAlpha = Math.max(0, 1.0 - state.sonarRadius / 88);
    }
    ocean.uniforms.uSonarRadius.value = state.sonarRadius;
    ocean.uniforms.uSonarAlpha.value = state.sonarAlpha;

    // Spawn logic
    const remainingToSpawn = state.endless ? 99 : (wCfg.shipsToSave - state.savedInWatch - state.ships.length);
    if (state.ships.length < wCfg.maxActive && remainingToSpawn > 0) {
      state.spawnTimer -= dt;
      if (state.spawnTimer <= 0) {
        spawnShip();
        state.spawnTimer = 4.2;
      }
    }

    // Update reefs hazard glint when illuminated by beam or sonar
    for (const r of reefs) {
      const rx = r.x - LIGHTHOUSE_POS.x;
      const rz = r.z - LIGHTHOUSE_POS.z;
      const rDist = Math.hypot(rx, rz);
      const rDot = (rx * bDirX + rz * bDirZ) / Math.max(0.01, rDist);
      const lit = Math.acos(THREE.MathUtils.clamp(rDot, -1, 1)) < 0.27 && beamStrength > 0.25;
      const pinged = state.sonarAlpha > 0.05 && Math.abs(rDist - state.sonarRadius) < 7;
      r.warnMat.opacity = THREE.MathUtils.lerp(r.warnMat.opacity, (lit || pinged) ? 0.58 : 0.08, dt * 6);
    }

    // Update ships physics, beam-lock steering & reef collisions
    let activeLocked = null;
    for (let i = state.ships.length - 1; i >= 0; i--) {
      const s = state.ships[i];
      const dx = s.x - LIGHTHOUSE_POS.x;
      const dz = s.z - LIGHTHOUSE_POS.z;
      const dist = Math.hypot(dx, dz);
      const dot = (dx * bDirX + dz * bDirZ) / Math.max(0.01, dist);
      const angleDiff = Math.acos(THREE.MathUtils.clamp(dot, -1, 1));
      const inBeam = angleDiff < 0.24 && beamStrength > 0.22;

      if (inBeam) {
        s.locked = true;
        s.lockCharge = Math.min(1, s.lockCharge + dt * 1.4);
        s.revealedTimer = Math.max(s.revealedTimer, 2.5);
        activeLocked = s;
        if (!s.announcedLock && s.lockCharge > 0.45) {
          s.announcedLock = true;
          audio.playSFX('sfx_beam_lock', 0.65, 500);
          audio.playVoice(state.totalSaved % 2 === 0 ? 'cap_thanks' : 'henrik_locked', state.totalSaved % 2 === 0, 3500);
        }
      } else {
        s.locked = false;
        s.lockCharge = Math.max(0, s.lockCharge - dt * 0.6);
      }

      // Compute desired heading:
      // When illuminated by Fresnel beam -> steers cleanly around reefs toward emerald Harbor Gate!
      // When blind in fog -> drifts dangerously toward nearest reef hazard!
      let targetX = HARBOR_GATE.x;
      let targetZ = HARBOR_GATE.z;
      if (s.locked) {
        // Gentle reef-avoidance repulsion vector so beam guidance feels heroic and responsive
        let steerX = targetX - s.x;
        let steerZ = targetZ - s.z;
        const mag = Math.hypot(steerX, steerZ) || 1;
        steerX /= mag;
        steerZ /= mag;
        for (const r of reefs) {
          const rx = s.x - r.x;
          const rz = s.z - r.z;
          const rd = Math.hypot(rx, rz);
          if (rd < r.radius + 9.0) {
            const push = (r.radius + 9.0 - rd) / 9.0;
            steerX += (rx / Math.max(0.1, rd)) * push * 1.9;
            steerZ += (rz / Math.max(0.1, rd)) * push * 1.9;
          }
        }
        const desiredHeading = Math.atan2(steerX, steerZ);
        let dH = desiredHeading - s.heading;
        while (dH > Math.PI) dH -= Math.PI * 2;
        while (dH < -Math.PI) dH += Math.PI * 2;
        s.heading += THREE.MathUtils.clamp(dH, -1.75 * dt, 1.75 * dt);
      } else {
        // Drift slowly toward nearest reef when left in the dark
        let nearest = reefs[0];
        let minD = 999;
        for (const r of reefs) {
          const rd = Math.hypot(r.x - s.x, r.z - s.z);
          if (rd < minD) { minD = rd; nearest = r; }
        }
        const driftHeading = Math.atan2(nearest.x - s.x, nearest.z - s.z);
        let dH = driftHeading - s.heading;
        while (dH > Math.PI) dH -= Math.PI * 2;
        while (dH < -Math.PI) dH += Math.PI * 2;
        s.heading += THREE.MathUtils.clamp(dH, -0.42 * dt, 0.42 * dt);
      }

      const curSpeed = s.locked ? s.speed * 1.32 : s.speed * 0.72;
      s.x += Math.sin(s.heading) * curSpeed * dt;
      s.z += Math.cos(s.heading) * curSpeed * dt;

      // Sync 3D trawler wave pitch, roll, and visual feedback
      const wh = sampleWaveHeight(s.x, s.z, t, stormAmp);
      const whF = sampleWaveHeight(s.x + Math.sin(s.heading) * 2.5, s.z + Math.cos(s.heading) * 2.5, t, stormAmp);
      const whR = sampleWaveHeight(s.x + Math.cos(s.heading) * 1.5, s.z - Math.sin(s.heading) * 1.5, t, stormAmp);
      s.mesh.group.position.set(s.x, wh + 0.15, s.z);
      s.mesh.group.rotation.y = s.heading;
      s.mesh.group.rotation.x = THREE.MathUtils.clamp((wh - whF) * 0.16, -0.26, 0.26);
      s.mesh.group.rotation.z = THREE.MathUtils.clamp((whR - wh) * 0.22, -0.32, 0.32);

      // Distress flare strobe vs golden lock ring
      s.revealedTimer = Math.max(0, s.revealedTimer - dt);
      const pulse = 0.55 + 0.45 * Math.sin(t * 7.5 + i);
      s.mesh.flareMat.opacity = s.locked ? 0.25 : (0.55 + 0.45 * pulse);
      s.mesh.flareLight.intensity = s.locked ? 2.0 : (5.0 + 4.5 * pulse);
      s.mesh.lockRingMat.opacity = s.lockCharge * 0.85;
      s.mesh.lockRing.rotation.z = t * 1.2;

      // Check safe Harbor Channel rescue!
      if (Math.hypot(s.x - HARBOR_GATE.x, s.z - HARBOR_GATE.z) < 8.6 || s.z < HARBOR_GATE.z - 2.5) {
        scene.remove(s.mesh.group);
        state.ships.splice(i, 1);
        state.savedInWatch++;
        state.totalSaved++;
        state.score += Math.round(250 + state.fuel * 2);
        audio.playSFX('sfx_harbor_bell', 0.8, 300);
        audio.playVoice('henrik_saved', false, 2400);

        if (!state.endless && state.savedInWatch >= wCfg.shipsToSave) {
          if (state.watchIdx + 1 >= WATCHES.length) {
            triggerEnd(true);
            break;
          } else {
            state.watchIdx++;
            state.savedInWatch = 0;
            state.fuel = Math.min(100, state.fuel + 30);
            state.gear = Math.min(100, state.gear + 30);
            state.spawnTimer = 2.0;
          }
        } else if (state.endless && state.totalSaved % 4 === 0) {
          state.watchIdx++;
        }
        updateWatchHUD();
        continue;
      }

      // Check basalt reef collision
      let crashed = false;
      for (const r of reefs) {
        if (Math.hypot(s.x - r.x, s.z - r.z) < r.radius + 1.55) {
          crashed = true;
          break;
        }
      }
      if (crashed) {
        scene.remove(s.mesh.group);
        state.ships.splice(i, 1);
        state.lives--;
        updateLivesUI();
        audio.playSFX('sfx_foghorn', 0.9, 200);
        if (state.lives <= 0) {
          triggerEnd(false);
          break;
        } else {
          audio.onSubtitle('COASTAL ALERT', `${s.name} struck the basalt shoals! Hold the beam steady on incoming vessels.`, true);
        }
      }
    }

    // Update HUD telemetry
    const deg = Math.round(((state.beamAngle * 180 / Math.PI) + 360) % 360);
    const compassStr = deg > 315 || deg < 45 ? 'N' : (deg < 180 ? 'NE' : 'NW');
    hudBearing.textContent = `${String(deg).padStart(3, '0')}° ${compassStr}`;

    valFuel.textContent = `${Math.round(state.fuel)}%`;
    barFuel.style.width = `${state.fuel}%`;
    barFuel.classList.toggle('low', state.fuel < 25);

    valGear.textContent = `${Math.round(state.gear)}%`;
    barGear.style.width = `${state.gear}%`;
    barGear.classList.toggle('low', state.gear < 25);

    const hornReadyPct = Math.max(0, Math.min(100, (1 - state.hornCooldown / 6.0) * 100));
    valHorn.textContent = state.hornCooldown <= 0 ? 'READY' : `${state.hornCooldown.toFixed(1)}s`;
    barHorn.style.width = `${hornReadyPct}%`;

    state.lockedShipName = activeLocked ? activeLocked.name : null;
    if (activeLocked) {
      lockText.textContent = `LOCKED · ${activeLocked.name.toUpperCase()} — STEERING TO HARBOR`;
      lockBanner.classList.remove('hidden');
    } else {
      lockBanner.classList.add('hidden');
    }
  }

  // Bob harbor channel buoys gently on real waves
  for (const b of buoys) {
    const bh = sampleWaveHeight(b.x, b.z, t, stormAmp);
    b.group.position.y = bh;
    b.group.rotation.z = Math.sin(t * 2.0 + b.x) * 0.14;
    b.light.intensity = 10 + 5 * Math.sin(t * 3.5 + b.x);
  }

  // Animate slanted driving North Atlantic rain
  const posAttr = rain.points.geometry.attributes.position;
  for (let i = 0; i < rain.count; i++) {
    let y = posAttr.getY(i) - 34 * dt;
    let x = posAttr.getX(i) + 6.5 * dt;
    if (y < 0) {
      y = 42 + Math.random() * 4;
      x = (Math.random() - 0.5) * 120;
    }
    posAttr.setXYZ(i, x, y, posAttr.getZ(i));
  }
  posAttr.needsUpdate = true;

  // Subtle camera ocean breathing
  camera.position.x = Math.sin(t * 0.25) * 1.1;
  camera.position.y = 23.5 + Math.cos(t * 0.32) * 0.4;
  camera.lookAt(0, 5.2, -16);

  renderer.render(scene, camera);
}

requestAnimationFrame(animate);
