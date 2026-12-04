// Node verification of the shared ship physics in src/sim.js.
//   node scripts/sim-verify.mjs [count]
// 1) Spawn-in-reef: every spawn checked for reef clearance and for a wreck on its first unlit frame.
// 2) Perfect lock from frame 1: ship must reach the harbor (no wreck, no circling > 60 s).
// 3) Same under a jittery lock (beam slips off for 0.3 s every ~2 s) to exercise the 0.4 s hysteresis.
import {
  REEFS, SPAWN_CLEARANCE, LOCK_HYSTERESIS, pickSpawn, initialHeading, stepShip,
} from '../src/sim.js';

const N = Number(process.argv[2] || 5000);
const SPEEDS = [3.15, 3.65, 4.10, 4.10 * 1.25]; // Watch I, II, III, endless cap
const DT = 1 / 60;

function run(mode) {
  const out = { spawned: 0, spawnInReef: 0, firstFrameWreck: 0, rescued: 0, wrecked: 0, stuck: 0, times: [] };
  for (let i = 0; i < N; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const base = SPEEDS[i % SPEEDS.length];
    const p = pickSpawn(side);
    out.spawned++;
    if (REEFS.some(r => Math.hypot(p.x - r.x, p.z - r.z) < r.radius + SPAWN_CLEARANCE)) out.spawnInReef++;
    const s = { x: p.x, z: p.z, heading: initialHeading(p.x, p.z, side), speed: base * (0.94 + Math.random() * 0.14) };

    // First frame in the dark (the frame the old build killed ships on)
    const probe = { ...s };
    if (stepShip(probe, DT, { locked: false }) === 'wrecked') out.firstFrameWreck++;

    let t = 0, result = null, grace = 0;
    while (t < 60 && !result) {
      let inBeam = true;
      if (mode === 'jitter') inBeam = (t % 2.0) > 0.3; // 0.3 s slip every 2 s
      grace = inBeam ? LOCK_HYSTERESIS : Math.max(0, grace - DT);
      result = stepShip(s, DT, { locked: grace > 0 });
      t += DT;
    }
    if (result === 'rescued') { out.rescued++; out.times.push(t); }
    else if (result === 'wrecked') out.wrecked++;
    else out.stuck++;
  }
  out.times.sort((a, b) => a - b);
  out.medianRescue = out.times.length ? +out.times[Math.floor(out.times.length / 2)].toFixed(2) : null;
  out.maxRescue = out.times.length ? +out.times[out.times.length - 1].toFixed(2) : null;
  out.lockedRescueRate = +(100 * out.rescued / N).toFixed(3);
  delete out.times;
  return out;
}

// Scripted dilemma spawn points must also be clear and rescuable under lock.
const DILEMMA_POS = [[-38, -12, -1], [38, -13, 1]];
const dilemma = DILEMMA_POS.map(([x, z, side]) => {
  const s = { x, z, heading: initialHeading(x, z, side), speed: 4.1 };
  let t = 0, r = null;
  while (t < 60 && !r) { r = stepShip(s, DT, { locked: true }); t += DT; }
  return { x, z, clear: !REEFS.some(rf => Math.hypot(x - rf.x, z - rf.z) < rf.radius + SPAWN_CLEARANCE), result: r, t: +t.toFixed(2) };
});

const perfect = run('perfect');
const jitter = run('jitter');
console.log(JSON.stringify({ N, perfect, jitter, dilemma }, null, 2));

const pass = perfect.spawnInReef === 0 && perfect.firstFrameWreck === 0
  && perfect.lockedRescueRate >= 99.5 && jitter.lockedRescueRate >= 99.5
  && dilemma.every(d => d.clear && d.result === 'rescued');
console.log(pass ? 'SIM PASS' : 'SIM FAIL');
process.exit(pass ? 0 : 1);
