// Pure ship physics shared by the game (main.js) and the Node verification
// simulation (scripts/sim-verify.mjs). No three.js imports: plain numbers only.

export const LIGHTHOUSE = { x: 0, z: 26 };
export const HARBOR = { x: 0, z: -34 };

export const REEF_SPECS = [
  [-21, -8, 4.4],
  [20, -10, 4.6],
  [-11, -22, 3.8],
  [12, -21, 3.8],
  [-29, -24, 4.2],
  [28, -23, 4.3],
];

export const REEFS = REEF_SPECS.map(([x, z, radius]) => ({ x, z, radius }));

export const CRASH_PAD = 1.55;       // hull half-length added to reef radius for collision
export const SPAWN_CLEARANCE = 8;    // min distance from reef edge at spawn
export const AVOID_PAD = 4.6;        // clearance a locked ship keeps from every reef edge
export const LOCK_HYSTERESIS = 0.4;  // seconds a lock survives after the beam slips off
export const RESCUE_RADIUS = 8.6;

const TAU = Math.PI * 2;

function wrapAngle(a) {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
}

export function reefClear(x, z, reefs = REEFS, pad = SPAWN_CLEARANCE) {
  return reefs.every(r => Math.hypot(x - r.x, z - r.z) >= r.radius + pad);
}

// Spawn on the outer Atlantic flank, guaranteed clear of every reef.
export function pickSpawn(side, reefs = REEFS, rng = Math.random) {
  let x, z, tries = 0;
  do {
    x = side * (30 + rng() * 14);
    z = -4 - rng() * 18;
  } while (!reefClear(x, z, reefs) && ++tries < 60);
  if (!reefClear(x, z, reefs)) {
    // Deterministic safe fallback (verified clear of all reefs by >= 8 units)
    x = side * 38;
    z = -12;
  }
  return { x, z, tries };
}

// Lost ships drift toward the flank reef on their side.
export function initialHeading(x, z, side, reefs = REEFS) {
  const hazard = reefs[side < 0 ? 0 : 1];
  return Math.atan2(hazard.x - x, hazard.z - z);
}

// Heading a beam-guided captain steers: straight for the harbor gate unless a
// reef (inflated by AVOID_PAD) blocks the line, in which case steer along the
// tangent that deviates least from the gate bearing.
export function guidedHeading(s, reefs = REEFS) {
  const gx = HARBOR.x - s.x;
  const gz = HARBOR.z - s.z;
  const gDist = Math.hypot(gx, gz) || 1;
  const goal = Math.atan2(gx, gz);
  let heading = goal;
  let nearestT = Infinity;

  for (const r of reefs) {
    const cx = r.x - s.x;
    const cz = r.z - s.z;
    const cDist = Math.hypot(cx, cz);
    const R = r.radius + AVOID_PAD;

    if (cDist < R) {
      // Inside the safety bubble: head out radially, biased toward the gate.
      const away = Math.atan2(-cx, -cz);
      const blend = wrapAngle(goal - away);
      const h = away + Math.max(-1.2, Math.min(1.2, blend));
      if (cDist < nearestT) { nearestT = cDist; heading = h; }
      continue;
    }

    const t = (cx * gx + cz * gz) / gDist;     // projection along gate line
    if (t <= 0 || t > gDist + R) continue;     // behind us or past the gate
    const perp = Math.abs(cx * gz - cz * gx) / gDist;
    if (perp >= R) continue;                    // line already clears this reef

    const toReef = Math.atan2(cx, cz);
    const half = Math.asin(Math.min(1, R / cDist));
    const left = toReef - half;
    const right = toReef + half;
    const h = Math.abs(wrapAngle(left - goal)) < Math.abs(wrapAngle(right - goal)) ? left : right;
    if (t < nearestT) { nearestT = t; heading = h; }
  }
  return heading;
}

// Advance one ship by dt. Returns 'rescued', 'wrecked' or null.
// opts.locked      — ship is in (or within hysteresis of) the beam
// opts.guarded     — guided-tutorial ship that cannot wreck before first lock
// s.driftMul       — multiplier on the unlit drift speed (dilemma ships drift slower)
export function stepShip(s, dt, opts = {}, reefs = REEFS) {
  const { locked = false, guarded = false } = opts;
  let turnRate;
  let target;

  if (locked) {
    target = guidedHeading(s, reefs);
    turnRate = 2.1;
  } else if (guarded) {
    // Tutorial ship holds station: slow circle away from the nearest reef.
    let nearest = reefs[0], minD = Infinity;
    for (const r of reefs) {
      const d = Math.hypot(r.x - s.x, r.z - s.z) - r.radius;
      if (d < minD) { minD = d; nearest = r; }
    }
    target = minD < 7
      ? Math.atan2(s.x - nearest.x, s.z - nearest.z)
      : s.heading + 0.6;
    turnRate = 0.9;
  } else {
    let nearest = reefs[0], minD = Infinity;
    for (const r of reefs) {
      const d = Math.hypot(r.x - s.x, r.z - s.z);
      if (d < minD) { minD = d; nearest = r; }
    }
    target = Math.atan2(nearest.x - s.x, nearest.z - s.z);
    turnRate = 0.42;
  }

  const dH = wrapAngle(target - s.heading);
  s.heading += Math.max(-turnRate * dt, Math.min(turnRate * dt, dH));

  let speed;
  if (locked) {
    // Captains ease off the throttle while they swing the bow round.
    const align = Math.cos(Math.min(Math.abs(dH), Math.PI / 2));
    speed = s.speed * 1.32 * (0.42 + 0.58 * align);
  } else if (guarded) {
    speed = s.speed * 0.32;
  } else {
    speed = s.speed * 0.72 * (s.driftMul ?? 1);
  }
  s.x += Math.sin(s.heading) * speed * dt;
  s.z += Math.cos(s.heading) * speed * dt;

  if (Math.hypot(s.x - HARBOR.x, s.z - HARBOR.z) < RESCUE_RADIUS || s.z < HARBOR.z - 2.5) {
    return 'rescued';
  }
  for (const r of reefs) {
    if (Math.hypot(s.x - r.x, s.z - r.z) < r.radius + CRASH_PAD) {
      if (guarded) {
        // Push the tutorial ship back out to the reef edge instead of wrecking it.
        const ang = Math.atan2(s.x - r.x, s.z - r.z);
        s.x = r.x + Math.sin(ang) * (r.radius + CRASH_PAD + 0.05);
        s.z = r.z + Math.cos(ang) * (r.radius + CRASH_PAD + 0.05);
        s.heading = ang;
        return null;
      }
      return 'wrecked';
    }
  }
  return null;
}

// Angular offset of a ship from the beam axis, as seen from the lighthouse.
export function bearingOf(x, z) {
  return Math.atan2(x - LIGHTHOUSE.x, -(z - LIGHTHOUSE.z));
}
