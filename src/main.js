import * as THREE from 'three';
import './style.css';
import { StormAudio, PRIORITY } from './audio.js';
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
import {
  REEF_SPECS,
  LOCK_HYSTERESIS,
  pickSpawn,
  reefClear,
  initialHeading,
  stepShip,
} from './sim.js';

// ─────────────────────────────────────────────────────────────────────────────
// Narrative data
// ─────────────────────────────────────────────────────────────────────────────

// Voiced distress clips, keyed strictly by vessel name. Ships not in this table
// use subtitle-only radio calls that never name another vessel.
const DISTRESS = {
  'Trawler Borealis': 'cap_distress_1',
  'M/V Nordkapp': 'cap_distress_2',
  'R/V Skagerrak': 'cap_distress_3',
  'F/V Skagerrak': 'cap_distress_3',
};

const VESSELS = {
  'S.S. Faroe': {
    mayday: 'Storm Point, this is S.S. Faroe. Gyro is spinning and the plotter is black. We are feeling our way in blind. Show us the channel!',
    thanks: 'Faroe has the buoys abeam. God bless the old light, Storm Point.',
  },
  'F/V Lofoten': {
    mayday: 'Storm Point! Lofoten here, compass needle is dancing in the aurora. Five aboard. Where is the channel?',
    thanks: 'Lofoten inside the breakwater. Five of us, all standing. Thank you.',
  },
  'M/V Bergen': {
    mayday: 'Bergen calling Storm Point Light. Radar is snow and the swell is on our beam. We need your bearing.',
    thanks: 'Bergen in safe water. We followed your beam the whole way in.',
  },
  'Trawler Borealis': {
    stakes: '6 crew · taking water on the West Shoal',
    thanks: 'Borealis made the channel! Six of us, all alive. Thank you, Storm Point!',
  },
  'M/V Nordkapp': {
    stakes: 'Medical transport · drifting onto the East Reef',
    thanks: 'Nordkapp is through. Our patients are safe. Thank you, Storm Point.',
  },
  'Tug Ravn': {
    mayday: 'Tug Ravn, lost in the squall north of the shoal. We hear surf but we see nothing!',
    thanks: 'Ravn tied up at the pier. We heard your horn before we saw your light.',
  },
  'S.S. Varanger': {
    mayday: 'S.S. Varanger, rain so heavy we cannot see our own bow. Storm Point, sound for us!',
    thanks: 'Varanger in the harbor. Never been so glad to hear a foghorn.',
  },
  'R/V Skagerrak': {
    stakes: '42 souls · ferry survivors aboard, steerage failing',
    thanks: 'Skagerrak clear of the headland. Forty-two passengers, all safe. Thank you, Storm Point.',
  },
  'F/V Solveig': {
    mayday: "Henrik? It's Erik. Solveig lost her rudder off the West Shoal. Four of us aboard. Brother, light the way home.",
    stakes: "Henrik's brother Erik · 4 crew, rudder gone",
    thanks: "Ha! Told you the old lamp would outlast the satellites. Put the kettle on, brother.",
  },
  'M/V Kvitøy': {
    mayday: 'Kvitøy to Storm Point. The squall has us. We are steering by sound alone.',
    thanks: 'Kvitøy in the lee of the headland. Thank you, keeper.',
  },
  'F/V Andenes': {
    mayday: 'Andenes, Andenes, Mayday. Something is wrong with the sky and every screen is dead!',
    thanks: 'Andenes inside. We saw your beam break through the rain.',
  },
  'Pilot Cutter Hestur': {
    mayday: 'Pilot cutter Hestur. I know these rocks and still I cannot find them. Storm Point, help!',
    thanks: 'Hestur alongside. Forty years a pilot and that beam just saved my life.',
  },
};

const WEST = -1;
const EAST = 1;

const WATCHES = [
  {
    name: 'Watch I · First Blackout', clockStart: 100, maxActive: 1, shipSpeed: 3.15, stormAmp: 0.85, aurora: 0.45, fuelDrain: 2.6,
    roster: [
      { name: 'S.S. Faroe', side: WEST, guarded: true },
      { name: 'F/V Lofoten', side: EAST },
      { name: 'M/V Bergen', side: WEST },
    ],
  },
  {
    name: 'Watch II · Geomagnetic Surge', clockStart: 170, maxActive: 2, shipSpeed: 3.65, stormAmp: 1.05, aurora: 0.88, fuelDrain: 3.2,
    dilemma: {
      west: { name: 'Trawler Borealis', pos: [-38, -12] },
      east: { name: 'M/V Nordkapp', pos: [38, -13] },
      react: {
        'Trawler Borealis': "Borealis first. Six men in a flooding hull can't wait. Hold on, Nordkapp. I'll swing back for you.",
        'M/V Nordkapp': 'Nordkapp first. Those patients have no one else. Borealis, keep pumping, I am coming.',
      },
    },
    roster: [
      { name: 'Tug Ravn', side: EAST, squall: true },
      { name: 'S.S. Varanger', side: WEST, squall: true },
    ],
  },
  {
    name: "Watch III · The Gale of '26", clockStart: 240, maxActive: 2, shipSpeed: 4.10, stormAmp: 1.25, aurora: 1.15, fuelDrain: 3.7,
    dilemma: {
      west: { name: 'F/V Solveig', pos: [-38, -12] },
      east: { name: 'R/V Skagerrak', pos: [38, -13] },
      react: {
        'F/V Solveig': "Erik. Forgive me, Skagerrak. Blood first. Hold your bow to the light, little brother.",
        'R/V Skagerrak': "Forty-two souls, Erik. You'd have made the same call. Keep her off the rocks till I come back for you.",
      },
    },
    roster: [
      { name: 'M/V Kvitøy', side: WEST, squall: true },
      { name: 'F/V Andenes', side: EAST, squall: true },
      { name: 'Pilot Cutter Hestur', side: WEST, squall: true },
    ],
  },
];

const ENDLESS_POOL = ['S.S. Faroe', 'F/V Lofoten', 'M/V Bergen', 'Tug Ravn', 'S.S. Varanger', 'M/V Kvitøy', 'F/V Andenes', 'Pilot Cutter Hestur', 'Trawler Borealis', 'M/V Nordkapp', 'R/V Skagerrak'];

const INTERLUDES = [
  {
    kicker: 'LEDGER OF STORM POINT LIGHT',
    body: (s) => `Three years since the letter came, one word stamped in red: DECOMMISSIONED. Tonight every satellite is blind from Tromsø to Shetland, and the coast guard is calling this tower by name. ${s}\n\nChannel 16 is crowding. Two Maydays at once, on opposite bearings. One beam.`,
  },
  {
    kicker: 'LEDGER OF STORM POINT LIGHT',
    body: (s) => `${s} The research vessel Skagerrak is inbound with forty-two souls pulled off the stricken coastal ferry. And my brother Erik took the Solveig out of Værøy at dusk. He laughed when I said the old light would outlast the satellites.\n\nNinety steps. One wick. Fire, brass, and glass.`,
  },
];

const HENRIK = 'HENRIK · LANTERN ROOM';
const GUIDE_LINE = 'Hold the lantern steady on her bow. Guide her to the harbor beacon.';
const PLEA_LINE = "Storm Point! You're pulling the light off us. Hold the beam!";
const SQUALL_LINE = (n) => `A squall has swallowed the ${n}. I can't see her. Sound the foghorn (F) and find her hull.`;

const BEST_KEY = 'stormpoint.best.v2';
const QA = new URLSearchParams(location.search).has('qa');

// ─────────────────────────────────────────────────────────────────────────────
// DOM
// ─────────────────────────────────────────────────────────────────────────────
const $ = (id) => document.getElementById(id);
const canvas = $('game-canvas');
const titleScreen = $('title-screen');
const endScreen = $('end-screen');
const pauseScreen = $('pause-screen');
const interludeScreen = $('interlude-screen');
const interceptCard = $('intercept-card');
const hud = $('hud');
const hudWatchName = $('hud-watch-name');
const hudSaved = $('hud-saved');
const hudScore = $('hud-score');
const hudClock = $('hud-clock');
const hudBearing = $('hud-bearing');
const hudStormState = $('hud-storm-state');
const hudPumpTag = $('hud-pump-tag');
const hudLives = $('hud-lives');
const lockBanner = $('lock-banner');
const lockText = $('lock-text');
const radioBox = $('radio-box');
const radioSpeaker = $('radio-speaker');
const radioText = $('radio-text');
const barFuel = $('bar-fuel');
const barGear = $('bar-gear');
const barHorn = $('bar-horn');
const valFuel = $('val-fuel');
const valGear = $('val-gear');
const valHorn = $('val-horn');

// ─────────────────────────────────────────────────────────────────────────────
// Renderer & scene
// ─────────────────────────────────────────────────────────────────────────────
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

// Keep the horizontal field of view of a 16:9 frame on narrow / portrait screens.
function fitCamera(baseFov, baseAspect) {
  const aspect = window.innerWidth / window.innerHeight;
  camera.aspect = aspect;
  if (aspect < baseAspect) {
    const halfV = Math.atan(Math.tan(THREE.MathUtils.degToRad(baseFov / 2)) * baseAspect / aspect);
    camera.fov = Math.min(118, THREE.MathUtils.radToDeg(halfV * 2));
  } else {
    camera.fov = baseFov;
  }
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}
fitCamera(50, 1.78);
window.addEventListener('resize', () => fitCamera(50, 1.78));

scene.add(new THREE.HemisphereLight(0x52829e, 0x0b121c, 0.85));
const moonLight = new THREE.DirectionalLight(0x8ec5e8, 1.15);
moonLight.position.set(-28, 48, -32);
scene.add(moonLight);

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
const simReefs = reefs.map(r => ({ x: r.x, z: r.z, radius: r.radius }));

const buoys = [createHarborBuoy(-7.2, HARBOR_GATE.z), createHarborBuoy(7.2, HARBOR_GATE.z)];
buoys.forEach(b => scene.add(b.group));

const rain = createRainSystem();
scene.add(rain.points);

// Two pooled flare lights live in the scene for the whole session. Unused lights sit
// at intensity 0, so the light count (and therefore every shader program) never changes.
const flareLights = [0, 1].map(() => {
  const l = new THREE.PointLight(0xff9436, 0, 18, 1.8);
  l.position.set(0, -50, 0);
  scene.add(l);
  return l;
});

// Pre-compile ship materials once at load so the first spawn does not hitch.
{
  const warm = createTrawler('warmup');
  warm.group.position.set(0, -40, 0);
  scene.add(warm.group);
  renderer.compile(scene, camera);
  scene.remove(warm.group);
}

// ─────────────────────────────────────────────────────────────────────────────
// Audio
// ─────────────────────────────────────────────────────────────────────────────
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

function captainSays(name, text, opts = {}) {
  audio.subtitle(`VHF CH 16 · ${name.toUpperCase()}`, text, { captain: true, priority: PRIORITY.DISTRESS, ...opts });
}
function henrikSays(text, opts = {}) {
  audio.subtitle(HENRIK, text, { captain: false, priority: PRIORITY.DISTRESS, ...opts });
}

// ─────────────────────────────────────────────────────────────────────────────
// State
// ─────────────────────────────────────────────────────────────────────────────
const state = {
  mode: 'title', // title | playing | interlude | paused | ended
  endless: false,
  watchIdx: 0,
  watchTime: 0,
  playTime: 0,
  litTime: 0,
  clockMin: 0,
  queue: [],          // roster entries still to spawn this watch
  resolvedInWatch: 0,
  watchTotal: 0,
  totalSaved: 0,
  totalLost: 0,
  score: 0,
  scoreParts: { rescues: 0, speed: 0, dilemma: 0, squall: 0, wrecks: 0, lamps: 0, discipline: 0 },
  lives: 3,
  fuel: 100,
  gear: 100,
  hornCooldown: 0,
  sonarRadius: -10,
  sonarAlpha: 0,
  beamAngle: 0,
  targetBeamAngle: 0,
  dawnProgress: 0,
  ships: [],
  spawnTimer: 0,
  spawnCursor: 0,
  keys: new Set(),
  pumpingFuel: false,
  pumpPointer: null,
  lockedShipName: null,
  log: [],
  dilemmas: [],       // { watch, west, east, choice, reacted }
  activeDilemma: null,
  interceptTimer: 0,
  pendingAdvance: -1, // seconds until the watch closes (after staging finishes)
  pendingEnd: -1,
  ending: null,
  prevMode: null,
  interludeTimer: 0,
  timeScale: 1,
  guideHintTimer: 0,
};

window.__STORM_STATE__ = state;
window.__STORM_AUDIO__ = audio;

const fmtClock = (m) => {
  const mm = Math.floor(m) % (24 * 60);
  return `${String(Math.floor(mm / 60)).padStart(2, '0')}:${String(mm % 60).padStart(2, '0')}`;
};
const bearingDeg = (x, z) => {
  const a = Math.atan2(x - LIGHTHOUSE_POS.x, -(z - LIGHTHOUSE_POS.z));
  return Math.round(((a * 180 / Math.PI) + 360) % 360);
};

function currentWatch() {
  return WATCHES[Math.min(state.watchIdx, WATCHES.length - 1)];
}
function watchSpeed() {
  const w = currentWatch();
  const ramp = state.endless ? Math.min(1.25, 1 + 0.07 * Math.max(0, state.watchIdx - 2)) : 1;
  return w.shipSpeed * ramp;
}

function addLog(text, kind = 'note', ship = null) {
  state.log.push({ clock: fmtClock(state.clockMin), text, kind, ship, watchIdx: state.watchIdx });
}

function updateLivesUI() {
  hudLives.querySelectorAll('.lamp').forEach((el, idx) => {
    el.classList.toggle('on', idx < state.lives);
    el.classList.toggle('lost', idx >= state.lives);
  });
}

function updateWatchHUD() {
  const w = currentWatch();
  hudWatchName.textContent = state.endless ? `Endless Gale · Wave ${state.watchIdx + 1}` : w.name;
  hudSaved.textContent = state.endless ? `${state.totalSaved} SAVED` : `${state.resolvedInWatch} / ${state.watchTotal}`;
  hudScore.textContent = `${Math.max(0, state.score)}`;
  hudStormState.textContent = state.watchIdx >= 1 ? 'SOLAR AURORA SURGE' : 'GEOMAGNETIC GALE';
  hudStormState.classList.toggle('surge', state.watchIdx >= 1);
}

function disposeShip(s) {
  scene.remove(s.mesh.group);
  s.mesh.group.traverse(o => {
    if (o.isMesh) {
      o.geometry.dispose();
      o.material.dispose();
    }
  });
}

function clearShips() {
  for (const s of state.ships) disposeShip(s);
  state.ships = [];
  for (const l of flareLights) l.intensity = 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// Spawning
// ─────────────────────────────────────────────────────────────────────────────
function spawnShip(entry, posOverride = null) {
  const w = currentWatch();
  const name = entry.name;
  state.spawnCursor++;
  const side = entry.side ?? (state.spawnCursor % 2 === 0 ? EAST : WEST);

  let p = posOverride ? { x: posOverride[0], z: posOverride[1] } : pickSpawn(side, simReefs);
  if (!reefClear(p.x, p.z, simReefs)) p = pickSpawn(side, simReefs);

  const trawler = createTrawler(name);
  trawler.group.position.set(p.x, 0, p.z);
  scene.add(trawler.group);

  const ship = {
    name,
    side,
    mesh: trawler,
    x: p.x,
    z: p.z,
    heading: initialHeading(p.x, p.z, side, simReefs),
    speed: watchSpeed() * (0.94 + Math.random() * 0.14),
    driftMul: entry.dilemma ? 0.5 : 1,
    locked: false,
    grace: 0,
    lockCharge: 0,
    announcedLock: false,
    lockedOnce: false,
    guarded: !!entry.guarded,
    squall: !!entry.squall,
    dilemma: !!entry.dilemma,
    revealedTimer: entry.squall ? 0 : 99,
    pingT: 1,
    vis: entry.squall ? 0.1 : 1,
    born: state.playTime,
    phase: 'active',
    stageT: 0,
    lastPlea: -99,
  };
  state.ships.push(ship);

  audio.playSFX('sfx_foghorn', 0.42, 800);
  const voice = DISTRESS[name];
  if (voice) {
    audio.playVoice(voice, true, 0, PRIORITY.DISTRESS, { keep: true });
  } else {
    captainSays(name, VESSELS[name]?.mayday || `Mayday, Storm Point. ${name}, instruments dead. Request your beam.`, { keep: true });
  }
  if (ship.squall) {
    henrikSays(SQUALL_LINE(name), { id: `squall:${name}`, durationMs: 5000 });
  }
  if (ship.guarded) {
    henrikSays(GUIDE_LINE, { id: 'guide', priority: PRIORITY.STORY, durationMs: 5500 });
    state.guideHintTimer = 0;
  }
  return ship;
}

function beginWatch(idx) {
  state.watchIdx = idx;
  state.watchTime = 0;
  state.resolvedInWatch = 0;
  state.spawnCursor = 0; // reset per watch
  audio.flushBelow(PRIORITY.STORY); // drop chatter about the previous watch's ships
  state.pendingAdvance = -1;
  state.activeDilemma = null;
  const w = currentWatch();

  if (state.endless) {
    const n = 4;
    state.queue = [];
    for (let i = 0; i < n; i++) {
      const name = ENDLESS_POOL[(idx * 3 + i) % ENDLESS_POOL.length];
      state.queue.push({ name, side: i % 2 === 0 ? WEST : EAST, squall: idx >= 1 && i >= 2, guarded: idx === 0 && i === 0 });
    }
    state.watchTotal = n;
    state.clockMin = Math.max(state.clockMin, 100);
  } else {
    state.queue = w.roster.map(r => ({ ...r }));
    state.watchTotal = w.roster.length + (w.dilemma ? 2 : 0);
    state.clockMin = w.clockStart;
  }
  state.spawnTimer = idx === 0 ? 10.0 : 1.6; // intro line is 9.09 s: let it finish
  state.dilemmaPending = !state.endless && !!w.dilemma;
  updateWatchHUD();
  addLog(`${state.endless ? `Wave ${idx + 1}` : w.name.split(' · ')[0]} begins`, 'watch');
}

function launchDilemma() {
  const w = currentWatch();
  const d = w.dilemma;
  state.dilemmaPending = false;
  const west = spawnShip({ name: d.west.name, side: WEST, dilemma: true }, d.west.pos);
  const east = spawnShip({ name: d.east.name, side: EAST, dilemma: true }, d.east.pos);
  const rec = { watch: state.watchIdx, west: west.name, east: east.name, choice: null };
  state.dilemmas.push(rec);
  state.activeDilemma = rec;

  $('ic-west-name').textContent = west.name;
  $('ic-west-stakes').textContent = VESSELS[west.name]?.stakes || '';
  $('ic-west-bearing').textContent = `◀ WEST · ${bearingDeg(west.x, west.z)}°`;
  $('ic-east-name').textContent = east.name;
  $('ic-east-stakes').textContent = VESSELS[east.name]?.stakes || '';
  $('ic-east-bearing').textContent = `EAST · ${bearingDeg(east.x, east.z)}° ▶`;
  interceptCard.classList.remove('hidden', 'resolved');
  state.interceptTimer = 10;
}

// ─────────────────────────────────────────────────────────────────────────────
// Rescue / wreck staging
// ─────────────────────────────────────────────────────────────────────────────
function dropShipChatter(name) {
  audio.dropWhere(q => q.id === `plea:${name}` || q.id === `lock:${name}`);
}

function onRescued(s) {
  dropShipChatter(s.name);
  s.phase = 'rescued';
  s.stageT = 0;
  s.mesh.flareMat.color.set(0x4ade80);
  const danger = state.playTime - s.born;
  const speedBonus = Math.round(350 * THREE.MathUtils.clamp(1 - (danger - 8) / 30, 0, 1));
  state.scoreParts.rescues += 150;
  state.scoreParts.speed += speedBonus;
  if (s.dilemma) state.scoreParts.dilemma += 300;
  if (s.squall) state.scoreParts.squall += 100;
  state.score += 150 + speedBonus + (s.dilemma ? 300 : 0) + (s.squall ? 100 : 0);
  state.totalSaved++;
  state.resolvedInWatch++;
  addLog(`${s.name} made harbor`, 'saved', s.name);
  audio.playSFX('sfx_harbor_bell', 0.8, 300);
  audio.playVoice('henrik_saved', false, 6000, PRIORITY.NAG);
  captainSays(s.name, VESSELS[s.name]?.thanks || `${s.name} in safe water. Thank you, Storm Point.`, { id: `thanks:${s.name}` });
  updateWatchHUD();
}

function onWrecked(s) {
  dropShipChatter(s.name);
  s.phase = 'wrecked';
  s.stageT = 0;
  s.mesh.flareMat.color.set(0xef4444);
  state.lives = Math.max(0, state.lives - 1);
  state.totalLost++;
  state.resolvedInWatch++;
  state.score -= 200;
  state.scoreParts.wrecks -= 200;
  const reef = simReefs.reduce((a, r) => (Math.hypot(r.x - s.x, r.z - s.z) < Math.hypot(a.x - s.x, a.z - s.z) ? r : a));
  const where = reef.x < 0 ? 'the West Shoal' : 'the East Reef';
  addLog(`${s.name} lost on ${where}`, 'lost', s.name);
  updateLivesUI();
  updateWatchHUD();
  audio.playSFX('sfx_foghorn', 0.9, 200);
  captainSays(s.name, `We've struck ${where}! She's heeling over. Abandon ship, abandon ship!`, { id: `wreck:${s.name}` });
  if (state.lives <= 0) {
    state.pendingEnd = 3.2;
  }
}

function updateStaging(s, dt, t, stormAmp) {
  s.stageT += dt;
  const g = s.mesh.group;
  if (s.phase === 'rescued') {
    s.x += Math.sin(s.heading) * s.speed * 0.6 * dt;
    s.z += Math.cos(s.heading) * s.speed * 0.6 * dt;
    const wh = sampleWaveHeight(s.x, s.z, t, stormAmp);
    g.position.set(s.x, wh + 0.15, s.z);
    s.mesh.flareOrb.position.y = 4.9 + Math.min(4, s.stageT * 3);
    s.mesh.flareMat.opacity = 1;
    s.mesh.lockRingMat.opacity = Math.max(0, 0.8 - s.stageT * 0.4);
    s.mesh.haloMat.opacity = 0;
    const fade = THREE.MathUtils.clamp(1 - (s.stageT - 1.4) / 1.6, 0, 1);
    for (const m of s.mesh.fadeMats) m.opacity = m.userData.baseOpacity * fade;
    s.mesh.flareMat.opacity = fade;
    return s.stageT > 3.0;
  }
  // Wreck: red flare climbs, hull heels and goes under, then fades
  const heel = Math.min(1.15, s.stageT * 0.7);
  const wh = sampleWaveHeight(s.x, s.z, t, stormAmp);
  g.position.set(s.x, wh + 0.15 - Math.max(0, s.stageT - 0.4) * 1.1, s.z);
  g.rotation.z = heel * (s.side < 0 ? 1 : -1);
  g.rotation.x = Math.min(0.5, s.stageT * 0.25);
  s.mesh.flareOrb.position.y = 4.9 + Math.min(7, s.stageT * 5);
  s.mesh.lockRingMat.opacity = 0;
  s.mesh.haloMat.opacity = 0;
  const fade = THREE.MathUtils.clamp(1 - (s.stageT - 1.8) / 2.0, 0, 1);
  for (const m of s.mesh.fadeMats) m.opacity = m.userData.baseOpacity * fade;
  s.mesh.flareMat.opacity = THREE.MathUtils.clamp(1.6 - s.stageT * 0.35, 0, 1);
  return s.stageT > 4.2;
}

// ─────────────────────────────────────────────────────────────────────────────
// Game flow
// ─────────────────────────────────────────────────────────────────────────────
function resetRun(endless) {
  clearShips();
  Object.assign(state, {
    mode: 'playing', endless, watchIdx: 0, playTime: 0, litTime: 0, totalSaved: 0, totalLost: 0,
    score: 0, lives: 3, fuel: 100, gear: 100, hornCooldown: 0, sonarRadius: -10, sonarAlpha: 0,
    beamAngle: 0, targetBeamAngle: 0, dawnProgress: 0, spawnCursor: 0, lockedShipName: null,
    log: [], dilemmas: [], activeDilemma: null, interceptTimer: 0, pendingAdvance: -1, pendingEnd: -1,
    ending: null, pumpingFuel: false, clockMin: 100,
  });
  state.scoreParts = { rescues: 0, speed: 0, dilemma: 0, squall: 0, wrecks: 0, lamps: 0, discipline: 0 };
}

async function startGame(endless = false) {
  await audio.init();
  audio.stopAll();
  audio.startStormBed();
  resetRun(endless);

  titleScreen.classList.add('hidden');
  endScreen.classList.add('hidden');
  pauseScreen.classList.add('hidden');
  interludeScreen.classList.add('hidden');
  interceptCard.classList.add('hidden');
  hud.classList.remove('hidden');
  updateLivesUI();
  beginWatch(0);

  audio.playSFX('sfx_kerosene', 0.65, 200);
  audio.playVoice('henrik_intro', false, 0, PRIORITY.STORY);
}

function showInterlude(nextIdx) {
  state.mode = 'interlude';
  state.interludeTimer = 5.5;
  state.nextWatch = nextIdx;
  interceptCard.classList.add('hidden');
  const prev = WATCHES[nextIdx - 1];
  const savedThis = state.log.filter(e => e.watchIdx === nextIdx - 1 && e.kind === 'saved').length;
  const totalThis = state.log.filter(e => e.watchIdx === nextIdx - 1 && (e.kind === 'saved' || e.kind === 'lost')).length;
  const summary = `${prev.name.split(' · ')[0]} closed: ${savedThis} of ${totalThis} vessels made harbor.`;
  const card = INTERLUDES[nextIdx - 1];
  $('il-kicker').textContent = `${card.kicker} · ${fmtClock(WATCHES[nextIdx].clockStart - 4)}`;
  $('il-title').textContent = WATCHES[nextIdx].name;
  $('il-body').textContent = card.body(summary);
  const bar = $('il-progress');
  bar.style.transition = 'none';
  bar.style.width = '0%';
  void bar.offsetWidth;
  bar.style.transition = 'width 5.5s linear';
  bar.style.width = '100%';
  interludeScreen.classList.remove('hidden');
  hud.classList.add('hidden');
}

function endInterlude() {
  if (state.mode !== 'interlude') return;
  interludeScreen.classList.add('hidden');
  hud.classList.remove('hidden');
  state.mode = 'playing';
  state.fuel = Math.min(100, state.fuel + 30);
  state.gear = Math.min(100, state.gear + 30);
  beginWatch(state.nextWatch);
}

function closeWatch() {
  if (state.endless) {
    beginWatch(state.watchIdx + 1);
    return;
  }
  if (state.watchIdx + 1 >= WATCHES.length) {
    finishRun();
  } else {
    showInterlude(state.watchIdx + 1);
  }
}

function fateOf(name) {
  const e = state.log.find(x => (x.kind === 'saved' || x.kind === 'lost') && x.ship === name);
  return e || null;
}

function finishRun() {
  state.mode = 'ended';
  state.keys.clear();
  state.pumpingFuel = false;
  interceptCard.classList.add('hidden');
  hud.classList.add('hidden');

  // Three endings, decided only by what actually happened.
  let ending;
  if (state.lives <= 0) ending = 'C';
  else if (state.totalLost === 0) ending = 'A';
  else ending = 'B';
  state.ending = ending;
  if (ending !== 'C' && !state.endless) state.clockMin = Math.max(state.clockMin, 5 * 60 + 48); // dawn

  state.scoreParts.lamps = state.lives * 400;
  state.scoreParts.discipline = Math.round(800 * (state.playTime > 0 ? state.litTime / state.playTime : 0));
  state.score += state.scoreParts.lamps + state.scoreParts.discipline;
  state.score = Math.max(0, state.score);

  const resolved = state.totalSaved + state.totalLost;
  const ENDINGS = {
    A: {
      kicker: `DAWN OVER STORM POINT · ${fmtClock(state.clockMin)}`,
      title: 'EVERY SOUL MADE HARBOR',
      desc: `Every soul made the harbor. ${state.totalSaved} of ${resolved} vessels cleared the shoals on fire, brass, and glass. Some things aren't kept because they're modern. They're kept for the one night everything else fails.`,
    },
    B: {
      kicker: `A GREY DAWN · ${fmtClock(state.clockMin)}`,
      title: 'THE SEA KEPT ITS TOLL',
      desc: `Some cleared the shoals. The sea kept its toll. ${state.totalSaved} of ${resolved} vessels made harbor; ${state.totalLost} did not. Henrik writes their names in the ledger by hand, and climbs the ninety steps again at dusk.`,
    },
    C: {
      kicker: `THE BEAM WENT DARK · ${fmtClock(state.clockMin)}`,
      title: 'LIGHT EXTINGUISHED',
      desc: `The Fresnel went dark before dawn. Three signals were lost to the shoals, and ${state.totalSaved} vessel${state.totalSaved === 1 ? '' : 's'} made harbor under the beam before it failed.`,
    },
  };
  const E = ENDINGS[ending];
  endScreen.dataset.ending = ending;
  $('end-kicker').textContent = state.endless ? `ENDLESS GALE · WAVE ${state.watchIdx + 1}` : E.kicker;
  $('end-title').textContent = E.title;
  $('end-desc').textContent = E.desc;

  // Dilemma summary
  const dl = $('end-dilemmas');
  dl.innerHTML = '';
  for (const d of state.dilemmas) {
    const li = document.createElement('li');
    const fw = fateOf(d.west);
    const fe = fateOf(d.east);
    const fateTxt = (n, f) => `${n} ${f ? (f.kind === 'saved' ? `made harbor ${f.clock}` : `lost ${f.clock}`) : 'unresolved'}`;
    const choice = d.choice ? `You lit ${d.choice} first.` : 'You lit neither.';
    li.textContent = `${WATCHES[d.watch].name.split(' · ')[0]}: ${choice} ${fateTxt(d.west, fw)}; ${fateTxt(d.east, fe)}.`;
    dl.appendChild(li);
    if (d.west === 'F/V Solveig' || d.east === 'F/V Solveig') {
      const f = fateOf('F/V Solveig');
      const li2 = document.createElement('li');
      li2.className = 'brother';
      li2.textContent = f && f.kind === 'saved' ? 'Erik came home.' : 'The Solveig did not come home.';
      dl.appendChild(li2);
    }
  }
  $('end-dilemma-wrap').classList.toggle('hidden', state.dilemmas.length === 0);

  // Ship's log
  const logEl = $('end-log');
  logEl.innerHTML = '';
  for (const e of state.log) {
    if (e.kind === 'watch') continue;
    const li = document.createElement('li');
    li.className = e.kind;
    li.innerHTML = `<span class="log-time"></span><span class="log-text"></span>`;
    li.children[0].textContent = e.clock;
    li.children[1].textContent = e.text;
    logEl.appendChild(li);
  }

  $('stat-saved').textContent = `${state.totalSaved} / ${resolved}`;
  $('stat-watches').textContent = state.endless ? `${state.watchIdx + 1}` : `${ending === 'C' ? state.watchIdx : WATCHES.length} / ${WATCHES.length}`;
  $('stat-score').textContent = `${state.score}`;
  const p = state.scoreParts;
  $('end-breakdown').textContent = `Rescues ${p.rescues} · Speed ${p.speed} · Dilemma ${p.dilemma} · Squall ${p.squall} · Wrecks ${p.wrecks} · Lamps ${p.lamps} · Lamp discipline ${p.discipline}`;

  // Best record
  const key = `${BEST_KEY}.${state.endless ? 'endless' : 'campaign'}`;
  let best = null;
  try { best = JSON.parse(localStorage.getItem(key) || 'null'); } catch { best = null; }
  const isNew = !best || state.score > best.score;
  if (isNew) {
    best = { score: state.score, ending, saved: state.totalSaved, total: resolved, date: new Date().toISOString().slice(0, 10) };
    try { localStorage.setItem(key, JSON.stringify(best)); } catch {}
  }
  $('end-best').textContent = isNew ? `NEW BEST RECORD · ${best.score}` : `BEST RECORD · ${best.score} (${best.saved}/${best.total} saved, ending ${best.ending})`;

  endScreen.classList.remove('hidden');

  audio.flushBelow(PRIORITY.STORY);
  if (ending === 'A') {
    audio.playSFX('sfx_harbor_bell', 0.85, 200);
    audio.playVoice('henrik_victory', false, 0, PRIORITY.STORY);
  } else if (ending === 'B') {
    audio.playSFX('sfx_harbor_bell', 0.6, 200);
    audio.subtitle(HENRIK, "Dawn. Not all of them. I'll write their names in the ledger myself.", { priority: PRIORITY.STORY, durationMs: 6000 });
  } else {
    audio.playSFX('sfx_foghorn', 0.85, 200);
    audio.playVoice('henrik_gameover', false, 0, PRIORITY.STORY);
  }
}

function goToTitle() {
  state.mode = 'title';
  clearShips();
  audio.stopAll();
  audio.resume();
  state.keys.clear();
  state.pumpingFuel = false;
  endScreen.classList.add('hidden');
  pauseScreen.classList.add('hidden');
  interludeScreen.classList.add('hidden');
  interceptCard.classList.add('hidden');
  hud.classList.add('hidden');
  titleScreen.classList.remove('hidden');
  renderBestOnTitle();
}

function setPaused(p) {
  if (p && (state.mode === 'playing' || state.mode === 'interlude')) {
    state.prevMode = state.mode;
    state.mode = 'paused';
    state.keys.clear();
    state.pumpingFuel = false;
    pauseScreen.classList.remove('hidden');
    audio.pause();
    $('il-progress').style.transition = 'none';
  } else if (!p && state.mode === 'paused') {
    state.mode = state.prevMode || 'playing';
    pauseScreen.classList.add('hidden');
    audio.resume();
    if (state.mode === 'interlude') {
      const bar = $('il-progress');
      bar.style.transition = `width ${Math.max(0.1, state.interludeTimer)}s linear`;
      bar.style.width = '100%';
    }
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
  for (const s of state.ships) {
    if (s.phase !== 'active') continue;
    s.revealedTimer = Math.max(s.revealedTimer, 9.0);
    s.pingT = 0;
  }
}

function startPump() {
  if (state.mode !== 'playing') return;
  if (!state.pumpingFuel) audio.playSFX('sfx_kerosene', 0.55, 450);
  state.pumpingFuel = true;
}

// ─────────────────────────────────────────────────────────────────────────────
// Input
// ─────────────────────────────────────────────────────────────────────────────
const raycaster = new THREE.Raycaster();
const mouseNdc = new THREE.Vector2();
const seaPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const hitPt = new THREE.Vector3();

function aimAt(clientX, clientY) {
  if (state.mode !== 'playing') return;
  mouseNdc.x = (clientX / window.innerWidth) * 2 - 1;
  mouseNdc.y = -(clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(mouseNdc, camera);
  if (raycaster.ray.intersectPlane(seaPlane, hitPt)) {
    const dx = hitPt.x - LIGHTHOUSE_POS.x;
    const dz = hitPt.z - LIGHTHOUSE_POS.z;
    if (dz < -1.5) {
      state.targetBeamAngle = THREE.MathUtils.clamp(Math.atan2(dx, -dz), -1.28, 1.28);
    }
  }
}

canvas.addEventListener('pointerdown', (e) => {
  if (state.mode === 'interlude') { endInterlude(); return; }
  aimAt(e.clientX, e.clientY);
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse' || e.buttons || e.pressure > 0) aimAt(e.clientX, e.clientY);
});
interludeScreen.addEventListener('pointerdown', endInterlude);

window.addEventListener('keydown', (e) => {
  const code = e.code;
  if (code === 'KeyP' || code === 'Escape') {
    if (!e.repeat) setPaused(state.mode !== 'paused');
    return;
  }
  if (state.mode === 'interlude' && (code === 'Space' || code === 'Enter')) {
    e.preventDefault();
    endInterlude();
    return;
  }
  if (state.mode !== 'playing') return;
  state.keys.add(code);
  if (code === 'Space') {
    e.preventDefault();
    startPump();
  }
  if (code === 'KeyW' && !e.repeat) windClockwork();
  if (code === 'KeyF' && !e.repeat) soundFoghorn();
});

window.addEventListener('keyup', (e) => {
  state.keys.delete(e.code);
  if (e.code === 'Space') state.pumpingFuel = false;
});
window.addEventListener('blur', () => { state.keys.clear(); state.pumpingFuel = false; });
document.addEventListener('visibilitychange', () => { if (document.hidden) setPaused(true); });

$('btn-start-campaign').addEventListener('click', () => startGame(false));
$('btn-start-endless').addEventListener('click', () => startGame(true));
$('btn-restart').addEventListener('click', () => startGame(state.endless));
$('btn-menu').addEventListener('click', goToTitle);
$('btn-resume').addEventListener('click', () => setPaused(false));
$('btn-pause-menu').addEventListener('click', goToTitle);
$('btn-pause').addEventListener('click', () => setPaused(true));
$('il-skip').addEventListener('click', endInterlude);

const btnFuel = $('btn-fuel');
btnFuel.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  state.pumpPointer = e.pointerId;
  try { btnFuel.setPointerCapture(e.pointerId); } catch {}
  startPump();
});
const stopPump = (e) => {
  if (state.pumpPointer === null || e.pointerId === state.pumpPointer) {
    state.pumpPointer = null;
    state.pumpingFuel = false;
  }
};
['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => btnFuel.addEventListener(ev, stopPump));
$('btn-gear').addEventListener('click', windClockwork);
$('btn-horn').addEventListener('click', soundFoghorn);

const btnMute = $('btn-mute');
btnMute.addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  btnMute.textContent = audio.muted ? 'MUTED' : 'AUDIO ON';
});
$('btn-help').addEventListener('click', () => {
  audio.subtitle('KEEPER MANUAL', 'Aim the beam (mouse, touch, or A/D) onto a ship to steer her between the green harbor buoys. Hold SPACE to pump kerosene (the beam turns slowly while you pump). Tap W to wind the clockwork. F sounds the foghorn and reveals ships hidden in squalls. P pauses.', { priority: PRIORITY.STORY, durationMs: 7000, id: 'help' });
});

function renderBestOnTitle() {
  let best = null;
  try { best = JSON.parse(localStorage.getItem(`${BEST_KEY}.campaign`) || 'null'); } catch {}
  const el = $('title-best');
  if (best) {
    el.textContent = `BEST WATCH · ${best.score} pts · ${best.saved}/${best.total} saved · ending ${best.ending}`;
    el.classList.remove('hidden');
  } else {
    el.classList.add('hidden');
  }
}
renderBestOnTitle();

// ─────────────────────────────────────────────────────────────────────────────
// Simulation step (fixed sub-steps so slow devices and QA time-scaling stay stable)
// ─────────────────────────────────────────────────────────────────────────────
let beamStrength = 1;
let bDirX = 0;
let bDirZ = -1;

function lockShip(s, inBeam, dt) {
  const wasLocked = s.locked;
  s.grace = inBeam ? LOCK_HYSTERESIS : Math.max(0, s.grace - dt);
  s.locked = s.grace > 0;
  if (inBeam) s.lockCharge = Math.min(1, s.lockCharge + dt * 1.4);
  else if (!s.locked) s.lockCharge = Math.max(0, s.lockCharge - dt * 0.6);

  if (s.locked && !s.lockedOnce) {
    s.lockedOnce = true;
    if (s.dilemma && state.activeDilemma && !state.activeDilemma.choice) {
      const d = state.activeDilemma;
      d.choice = s.name;
      const react = currentWatch().dilemma?.react?.[s.name];
      addLog(`Dilemma: the beam went to ${s.name} first`, 'choice');
      if (react) henrikSays(react, { priority: PRIORITY.DISTRESS, id: `react:${s.name}`, durationMs: 6000 });
      interceptCard.classList.add('resolved');
      $('ic-choice').textContent = `BEAM COMMITTED · ${s.name.toUpperCase()}`;
      state.interceptTimer = Math.min(state.interceptTimer, 3.5);
    }
  }
  if (s.locked && !s.announcedLock && s.lockCharge > 0.45) {
    s.announcedLock = true;
    audio.playSFX('sfx_beam_lock', 0.65, 500);
    if (state.totalSaved % 2 === 0) {
      audio.playVoice('cap_thanks', true, 4000, PRIORITY.NAG, { speaker: `VHF CH 16 · ${s.name.toUpperCase()}`, id: `lock:${s.name}` });
    } else {
      audio.playVoice('henrik_locked', false, 4000, PRIORITY.NAG);
    }
  }
  // Captains react when the light is pulled off them
  if (wasLocked && !s.locked && s.announcedLock) {
    const nearHarbor = Math.hypot(s.x - HARBOR_GATE.x, s.z - HARBOR_GATE.z) < 15;
    if (!nearHarbor && state.playTime - s.lastPlea > 7) {
      s.lastPlea = state.playTime;
      captainSays(s.name, PLEA_LINE, { id: `plea:${s.name}`, durationMs: 3800 });
    }
  }
}

function simStep(dt) {
  const w = currentWatch();
  state.playTime += dt;
  state.watchTime += dt;
  state.clockMin += dt * 0.5;
  const pumping = state.pumpingFuel;

  // Keyboard steering
  const pumpSlow = pumping ? 0.25 : 1;
  const keySpeed = 1.55 * (0.45 + 0.55 * (state.gear / 100)) * pumpSlow;
  if (state.keys.has('KeyA') || state.keys.has('ArrowLeft')) state.targetBeamAngle = Math.max(-1.28, state.targetBeamAngle - keySpeed * dt);
  if (state.keys.has('KeyD') || state.keys.has('ArrowRight')) state.targetBeamAngle = Math.min(1.28, state.targetBeamAngle + keySpeed * dt);

  // Beam slew: clockwork tension sets the rate; at the pump the keeper can only nudge it (25%).
  const maxSlew = (1.1 + 3.4 * (state.gear / 100)) * pumpSlow * dt;
  const step = THREE.MathUtils.clamp(state.targetBeamAngle - state.beamAngle, -maxSlew, maxSlew);
  state.beamAngle += step;

  state.gear = Math.max(0, state.gear - (Math.abs(step) * 5.2 + 1.55 * dt));
  if (state.gear < 22) audio.playVoice('henrik_gear_low', false, 9000, PRIORITY.NAG);

  if (pumping) state.fuel = Math.min(100, state.fuel + 34 * dt);
  else state.fuel = Math.max(0, state.fuel - w.fuelDrain * dt);
  if (state.fuel < 24) audio.playVoice('henrik_fuel_low', false, 9000, PRIORITY.NAG);
  if (state.fuel >= 25) state.litTime += dt;

  beamStrength = THREE.MathUtils.clamp(state.fuel / 40, 0.08, 1.15);
  if (state.fuel <= 0.5) beamStrength = 0.03;
  bDirX = Math.sin(state.beamAngle);
  bDirZ = -Math.cos(state.beamAngle);

  if (state.hornCooldown > 0) state.hornCooldown = Math.max(0, state.hornCooldown - dt);
  if (state.sonarAlpha > 0) {
    state.sonarRadius += 34 * dt;
    state.sonarAlpha = Math.max(0, 1.0 - state.sonarRadius / 88);
  }

  if (state.interceptTimer > 0) {
    state.interceptTimer -= dt;
    if (state.interceptTimer <= 0) interceptCard.classList.add('hidden');
  }

  // Spawning
  const active = state.ships.filter(s => s.phase === 'active').length;
  if (state.pendingEnd < 0) {
    if (state.dilemmaPending) {
      state.spawnTimer -= dt;
      if (state.spawnTimer <= 0) {
        launchDilemma();
        state.spawnTimer = 9.0;
      }
    } else if (state.queue.length && active < w.maxActive) {
      state.spawnTimer -= dt;
      if (state.spawnTimer <= 0) {
        spawnShip(state.queue.shift());
        state.spawnTimer = 4.2;
      }
    }
  }

  // Ships
  const t = state.playTime;
  for (let i = state.ships.length - 1; i >= 0; i--) {
    const s = state.ships[i];
    if (s.phase !== 'active') continue;

    const dx = s.x - LIGHTHOUSE_POS.x;
    const dz = s.z - LIGHTHOUSE_POS.z;
    const dist = Math.hypot(dx, dz);
    const angleDiff = Math.acos(THREE.MathUtils.clamp((dx * bDirX + dz * bDirZ) / Math.max(0.01, dist), -1, 1));
    const hidden = s.squall && s.revealedTimer <= 0 && !s.locked;
    const inBeam = angleDiff < 0.24 && beamStrength > 0.22 && !hidden;
    lockShip(s, inBeam, dt);
    if (s.locked && s.squall) s.revealedTimer = Math.max(s.revealedTimer, 1.5);
    if (s.squall) s.revealedTimer = Math.max(0, s.revealedTimer - dt);

    const res = stepShip(s, dt, { locked: s.locked, guarded: s.guarded && !s.lockedOnce }, simReefs);
    if (res === 'rescued') onRescued(s);
    else if (res === 'wrecked') onWrecked(s);
  }

  // Guided-first-rescue reminder
  const guard = state.ships.find(s => s.phase === 'active' && s.guarded && !s.lockedOnce);
  if (guard) {
    state.guideHintTimer += dt;
    if (state.guideHintTimer > 9) {
      state.guideHintTimer = 0;
      henrikSays(GUIDE_LINE, { id: 'guide', cooldownMs: 8000, durationMs: 5000 });
    }
  }

  // Watch completion: everything spawned, resolved, and staged
  if (state.pendingEnd > 0) {
    state.pendingEnd -= dt;
    if (state.pendingEnd <= 0) finishRun();
    return;
  }
  const allResolved = state.queue.length === 0 && !state.dilemmaPending && state.ships.length === 0;
  if (allResolved && state.resolvedInWatch > 0) {
    if (state.pendingAdvance < 0) state.pendingAdvance = 1.4;
    state.pendingAdvance -= dt;
    if (state.pendingAdvance <= 0) {
      state.pendingAdvance = -1;
      closeWatch();
    }
  }
}

// QA autopilot (only with ?qa): greedy keeper that lights whichever visible ship would
// wreck soonest if left dark, sounds the horn for squall ships and feeds the lamp.
function ttcUnlit(s) {
  const p = { x: s.x, z: s.z, heading: s.heading, speed: s.speed, driftMul: s.driftMul };
  for (let tt = 0; tt < 20; tt += 0.05) {
    const r = stepShip(p, 0.05, { locked: false }, simReefs);
    if (r === 'wrecked') return tt;
    if (r === 'rescued') return 99;
  }
  return 99;
}
function qaAutopilot(dt) {
  if (!state.qaAuto || state.mode !== 'playing') return;
  const act = state.ships.filter(s => s.phase === 'active');
  if (act.some(s => s.squall && s.revealedTimer <= 0)) soundFoghorn();
  state.qaHold = (state.qaHold || 0) - dt;
  if (state.qaHold <= 0 || !act.includes(state.qaTarget)) {
    const vis = act.filter(s => !(s.squall && s.revealedTimer <= 0));
    vis.sort((a, b) => ttcUnlit(a) - ttcUnlit(b));
    state.qaTarget = vis[0] || null;
    state.qaHold = 0.8;
  }
  const target = state.qaTarget;
  if (target) state.targetBeamAngle = THREE.MathUtils.clamp(Math.atan2(target.x - LIGHTHOUSE_POS.x, -(target.z - LIGHTHOUSE_POS.z)), -1.28, 1.28);
  const aligned = !target || Math.abs(state.targetBeamAngle - state.beamAngle) < 0.05;
  if (state.fuel < 28 || (aligned && state.fuel < 60) || (!act.length && state.fuel < 95)) state.pumpingFuel = true;
  if (state.fuel > 92 || (!aligned && state.fuel > 28)) state.pumpingFuel = false;
  if (state.gear < 55) windClockwork();
}

// ─────────────────────────────────────────────────────────────────────────────
// Render loop
// ─────────────────────────────────────────────────────────────────────────────
let prevTime = performance.now();
let acc = 0;
const STEP = 1 / 60;
const flareEmitters = [];

function animate(now) {
  requestAnimationFrame(animate);
  const realDt = Math.min(0.1, (now - prevTime) / 1000);
  prevTime = now;
  const t = now * 0.001;
  const wCfg = currentWatch();

  if (state.mode === 'playing') {
    acc += realDt * state.timeScale;
    let n = 0;
    while (acc >= STEP && n < 40 && state.mode === 'playing') {
      qaAutopilot(STEP);
      simStep(STEP);
      acc -= STEP;
      n++;
    }
    if (n >= 40) acc = 0;
  } else {
    acc = 0;
  }
  if (state.mode === 'interlude') {
    state.interludeTimer -= realDt * state.timeScale;
    if (state.interludeTimer <= 0) endInterlude();
  }

  const frameDt = state.mode === 'paused' ? 0 : realDt;
  const ended = state.mode === 'ended';
  const stormAmp = ended && state.ending === 'A' ? 0.45 : (state.mode === 'title' ? 0.9 : wCfg.stormAmp);

  if (ended && state.ending === 'A') state.dawnProgress = Math.min(1, state.dawnProgress + frameDt * 0.25);
  else if (ended && state.ending === 'B') state.dawnProgress = Math.min(0.45, state.dawnProgress + frameDt * 0.15);
  else state.dawnProgress = Math.max(0, state.dawnProgress - frameDt * 0.4);

  ocean.uniforms.uTime.value = t;
  ocean.uniforms.uStormAmp.value = stormAmp;
  ocean.uniforms.uDawn.value = state.dawnProgress;
  sky.uniforms.uTime.value = t;
  sky.uniforms.uSurge.value = (state.mode === 'playing' || state.mode === 'paused') ? wCfg.aurora : 0.55;
  sky.uniforms.uDawn.value = state.dawnProgress;

  const inGame = state.mode === 'playing' || state.mode === 'paused';
  if (!inGame) {
    if (state.mode === 'ended' && state.ending === 'C') {
      lighthouse.outerMat.uniforms.uOpacity.value = 0.02;
      lighthouse.innerMat.uniforms.uOpacity.value = 0.03;
      lighthouse.lampLight.intensity = 0.6;
      ocean.uniforms.uBeamIntensity.value = 0.03;
    } else {
      state.beamAngle = Math.sin(t * 0.42) * 0.85;
      lighthouse.beamPivot.rotation.y = -state.beamAngle;
      lighthouse.outerMat.uniforms.uOpacity.value = 0.36;
      lighthouse.innerMat.uniforms.uOpacity.value = 0.52;
      lighthouse.lampLight.intensity = 18;
      ocean.uniforms.uBeamDir.value.set(Math.sin(state.beamAngle), -Math.cos(state.beamAngle));
      ocean.uniforms.uBeamIntensity.value = 1.05;
    }
  } else {
    let flicker = beamStrength;
    if (state.fuel < 25 && state.fuel > 0.5) flicker *= 0.65 + 0.35 * Math.sin(t * 28.0);
    lighthouse.beamPivot.rotation.y = -state.beamAngle;
    lighthouse.outerMat.uniforms.uOpacity.value = 0.36 * flicker;
    lighthouse.innerMat.uniforms.uOpacity.value = 0.52 * flicker;
    lighthouse.lampLight.intensity = 18 * flicker;
    lighthouse.glassMat.emissiveIntensity = 0.75 * flicker;
    ocean.uniforms.uBeamDir.value.set(bDirX, bDirZ);
    ocean.uniforms.uBeamIntensity.value = flicker;
    ocean.uniforms.uSonarRadius.value = state.sonarRadius;
    ocean.uniforms.uSonarAlpha.value = state.sonarAlpha;

    for (const r of reefs) {
      const rx = r.x - LIGHTHOUSE_POS.x;
      const rz = r.z - LIGHTHOUSE_POS.z;
      const rDist = Math.hypot(rx, rz);
      const rDot = (rx * bDirX + rz * bDirZ) / Math.max(0.01, rDist);
      const lit = Math.acos(THREE.MathUtils.clamp(rDot, -1, 1)) < 0.27 && beamStrength > 0.25;
      const pinged = state.sonarAlpha > 0.05 && Math.abs(rDist - state.sonarRadius) < 7;
      r.warnMat.opacity = THREE.MathUtils.lerp(r.warnMat.opacity, (lit || pinged) ? 0.58 : 0.08, Math.min(1, frameDt * 6));
    }
  }

  // Ship visuals (active + staged), and pooled flare light assignment
  flareEmitters.length = 0;
  let activeLocked = null;
  for (let i = state.ships.length - 1; i >= 0; i--) {
    const s = state.ships[i];
    if (s.phase !== 'active') {
      if (state.mode !== 'paused' && updateStaging(s, frameDt, t, stormAmp)) {
        disposeShip(s);
        state.ships.splice(i, 1);
        continue;
      }
      flareEmitters.push({ s, prio: 3, color: s.phase === 'rescued' ? 0x4ade80 : 0xef4444, intensity: 9 * s.mesh.flareMat.opacity });
      continue;
    }
    const g = s.mesh.group;
    const wh = sampleWaveHeight(s.x, s.z, t, stormAmp);
    const whF = sampleWaveHeight(s.x + Math.sin(s.heading) * 2.5, s.z + Math.cos(s.heading) * 2.5, t, stormAmp);
    const whR = sampleWaveHeight(s.x + Math.cos(s.heading) * 1.5, s.z - Math.sin(s.heading) * 1.5, t, stormAmp);
    g.position.set(s.x, wh + 0.15, s.z);
    g.rotation.y = s.heading;
    g.rotation.x = THREE.MathUtils.clamp((wh - whF) * 0.16, -0.26, 0.26);
    g.rotation.z = THREE.MathUtils.clamp((whR - wh) * 0.22, -0.32, 0.32);

    // Squall fade: hidden ships are a faint shape in the rain until the foghorn paints them
    const hidden = s.squall && s.revealedTimer <= 0 && !s.locked;
    s.vis = THREE.MathUtils.lerp(s.vis, hidden ? 0.1 : 1, Math.min(1, frameDt * 3));
    for (const m of s.mesh.fadeMats) m.opacity = m.userData.baseOpacity * s.vis;

    const pulse = 0.55 + 0.45 * Math.sin(t * 7.5 + i);
    const flareVis = Math.max(0, (s.vis - 0.2) / 0.8);
    s.mesh.flareMat.opacity = (s.locked ? 0.25 : (0.55 + 0.45 * pulse)) * flareVis;
    s.mesh.lockRingMat.opacity = s.lockCharge * 0.85 * flareVis;
    s.mesh.lockRing.rotation.z = t * 1.2;

    // Foghorn acoustic reveal halo + expanding radar ping
    if (state.mode !== 'paused') s.pingT = Math.min(1, s.pingT + frameDt * 1.25);
    const revealed = s.squall && s.revealedTimer > 0;
    const pingScale = 0.25 + 0.75 * s.pingT;
    s.mesh.halo.scale.setScalar(s.pingT < 1 ? pingScale * 1.6 : 1);
    s.mesh.haloMat.opacity = s.pingT < 1
      ? (1 - s.pingT) * 0.9 + (revealed ? 0.3 : 0)
      : (revealed ? 0.35 + 0.25 * Math.sin(t * 5) : 0);

    if (!hidden) {
      flareEmitters.push({ s, prio: s.locked ? 1 : 2, color: 0xff9436, intensity: (s.locked ? 2.0 : 5.0 + 4.5 * pulse) * flareVis });
    }
    if (s.locked && (!activeLocked || s.lockCharge > activeLocked.lockCharge)) activeLocked = s;
  }
  flareEmitters.sort((a, b) => b.prio - a.prio);
  for (let k = 0; k < flareLights.length; k++) {
    const L = flareLights[k];
    const em = flareEmitters[k];
    if (em) {
      em.s.mesh.flareOrb.getWorldPosition(L.position);
      L.color.setHex(em.color);
      L.intensity = em.intensity;
    } else {
      L.intensity = 0;
    }
  }

  if (inGame) {
    const deg = Math.round(((state.beamAngle * 180 / Math.PI) + 360) % 360);
    const compassStr = deg > 315 || deg < 45 ? 'N' : (deg < 180 ? 'NE' : 'NW');
    hudBearing.textContent = `${String(deg).padStart(3, '0')}° ${compassStr}`;
    hudPumpTag.classList.toggle('hidden', !state.pumpingFuel);
    hudClock.textContent = fmtClock(state.clockMin);

    valFuel.textContent = `${Math.round(state.fuel)}%`;
    barFuel.style.width = `${state.fuel}%`;
    barFuel.classList.toggle('low', state.fuel < 25);
    valGear.textContent = `${Math.round(state.gear)}%`;
    barGear.style.width = `${state.gear}%`;
    barGear.classList.toggle('low', state.gear < 25);
    valHorn.textContent = state.hornCooldown <= 0 ? 'READY' : `${state.hornCooldown.toFixed(1)}s`;
    barHorn.style.width = `${Math.max(0, Math.min(100, (1 - state.hornCooldown / 6.0) * 100))}%`;
    hudScore.textContent = `${Math.max(0, state.score)}`;

    state.lockedShipName = activeLocked ? activeLocked.name : null;
    const guard = state.ships.find(s => s.phase === 'active' && s.guarded && !s.lockedOnce);
    const hiddenShip = state.ships.find(s => s.phase === 'active' && s.squall && s.revealedTimer <= 0);
    if (activeLocked) {
      lockText.textContent = `LOCKED · ${activeLocked.name.toUpperCase()} — STEERING TO HARBOR`;
      lockBanner.classList.remove('hidden', 'hint');
    } else if (guard) {
      lockText.textContent = `${guard.side < 0 ? '◀ ' : ''}PUT THE BEAM ON THE AMBER FLARE${guard.side > 0 ? ' ▶' : ''}`;
      lockBanner.classList.remove('hidden');
      lockBanner.classList.add('hint');
    } else if (hiddenShip) {
      lockText.textContent = 'VESSEL LOST IN SQUALL — SOUND THE FOGHORN [F]';
      lockBanner.classList.remove('hidden');
      lockBanner.classList.add('hint');
    } else {
      lockBanner.classList.add('hidden');
    }
  }

  for (const b of buoys) {
    const bh = sampleWaveHeight(b.x, b.z, t, stormAmp);
    b.group.position.y = bh;
    b.group.rotation.z = Math.sin(t * 2.0 + b.x) * 0.14;
    b.light.intensity = 10 + 5 * Math.sin(t * 3.5 + b.x);
  }

  if (frameDt > 0) {
    const posAttr = rain.points.geometry.attributes.position;
    for (let i = 0; i < rain.count; i++) {
      let y = posAttr.getY(i) - 34 * frameDt;
      let x = posAttr.getX(i) + 6.5 * frameDt;
      if (y < 0) {
        y = 42 + Math.random() * 4;
        x = (Math.random() - 0.5) * 120;
      }
      posAttr.setXYZ(i, x, y, posAttr.getZ(i));
    }
    posAttr.needsUpdate = true;
  }

  camera.position.x = Math.sin(t * 0.25) * 1.1;
  camera.position.y = 23.5 + Math.cos(t * 0.32) * 0.4;
  camera.lookAt(0, 5.2, -16);

  renderer.render(scene, camera);
}

requestAnimationFrame(animate);

// Automated QA hooks (only with ?qa in the URL)
if (QA) {
  window.__STORM_QA__ = {
    setTimeScale: (k) => { state.timeScale = k; },
    autopilot: (on) => { state.qaAuto = !!on; },
    jumpToWatch: (idx) => {
      clearShips();
      interludeScreen.classList.add('hidden');
      hud.classList.remove('hidden');
      state.mode = 'playing';
      beginWatch(idx);
      state.spawnTimer = 0.2;
    },
    lockFirst: (name) => {
      const s = state.ships.find(x => x.name === name && x.phase === 'active');
      if (s) state.targetBeamAngle = state.beamAngle = Math.atan2(s.x - LIGHTHOUSE_POS.x, -(s.z - LIGHTHOUSE_POS.z));
      return !!s;
    },
    forceFinish: () => finishRun(),
    flareLightCount: () => { let n = 0; scene.traverse(o => { if (o.isPointLight) n++; }); return n; },
    programs: () => renderer.info.programs.length,
  };
}
