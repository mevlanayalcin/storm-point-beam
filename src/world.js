import * as THREE from 'three';

export const LIGHTHOUSE_POS = new THREE.Vector3(0, 0, 26);
export const HARBOR_GATE = new THREE.Vector3(0, 0, -34);

// Deterministic Gerstner-inspired ocean elevation used identically in CPU ship physics and GPU ocean shader
export function sampleWaveHeight(x, z, t, stormAmp = 1.0) {
  const w1 = Math.sin(x * 0.11 + z * 0.08 + t * 1.45) * 0.65;
  const w2 = Math.cos(x * 0.07 - z * 0.14 + t * 1.15) * 0.48;
  const w3 = Math.sin((x - z) * 0.21 + t * 2.15) * 0.22;
  return (w1 + w2 + w3) * stormAmp;
}

export function createOcean() {
  const geo = new THREE.PlaneGeometry(240, 240, 160, 160);
  geo.rotateX(-Math.PI / 2);

  const uniforms = {
    uTime: { value: 0 },
    uStormAmp: { value: 1.0 },
    uBeamDir: { value: new THREE.Vector2(0, -1) },
    uBeamOrigin: { value: new THREE.Vector2(LIGHTHOUSE_POS.x, LIGHTHOUSE_POS.z) },
    uBeamIntensity: { value: 1.0 },
    uBeamSpread: { value: 0.24 },
    uSonarRadius: { value: -10.0 },
    uSonarAlpha: { value: 0.0 },
    uDawn: { value: 0.0 },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `
      uniform float uTime;
      uniform float uStormAmp;
      varying vec3 vWorldPos;
      varying float vWaveH;

      float wave(vec2 p, float t) {
        float w1 = sin(p.x * 0.11 + p.y * 0.08 + t * 1.45) * 0.65;
        float w2 = cos(p.x * 0.07 - p.y * 0.14 + t * 1.15) * 0.48;
        float w3 = sin((p.x - p.y) * 0.21 + t * 2.15) * 0.22;
        return (w1 + w2 + w3) * uStormAmp;
      }

      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        float h = wave(wp.xz, uTime);
        wp.y += h;
        vWorldPos = wp.xyz;
        vWaveH = h;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uStormAmp;
      uniform vec2 uBeamDir;
      uniform vec2 uBeamOrigin;
      uniform float uBeamIntensity;
      uniform float uBeamSpread;
      uniform float uSonarRadius;
      uniform float uSonarAlpha;
      uniform float uDawn;

      varying vec3 vWorldPos;
      varying float vWaveH;

      float wave(vec2 p, float t) {
        float w1 = sin(p.x * 0.11 + p.y * 0.08 + t * 1.45) * 0.65;
        float w2 = cos(p.x * 0.07 - p.y * 0.14 + t * 1.15) * 0.48;
        float w3 = sin((p.x - p.y) * 0.21 + t * 2.15) * 0.22;
        return (w1 + w2 + w3) * uStormAmp;
      }

      void main() {
        float eps = 0.45;
        float hL = wave(vWorldPos.xz - vec2(eps, 0.0), uTime);
        float hR = wave(vWorldPos.xz + vec2(eps, 0.0), uTime);
        float hD = wave(vWorldPos.xz - vec2(0.0, eps), uTime);
        float hU = wave(vWorldPos.xz + vec2(0.0, eps), uTime);
        vec3 N = normalize(vec3(hL - hR, 2.0 * eps, hD - hU));

        vec3 V = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.4);

        // Deep North Atlantic palette transitioning gently toward silver-gold dawn on victory
        vec3 deepCol = mix(vec3(0.016, 0.042, 0.072), vec3(0.055, 0.095, 0.145), uDawn);
        vec3 crestCol = mix(vec3(0.055, 0.145, 0.195), vec3(0.18, 0.25, 0.30), uDawn);
        vec3 col = mix(deepCol, crestCol, smoothstep(-0.7, 1.0, vWaveH));

        // Moonlight / aurora sky reflection
        vec3 moonDir = normalize(vec3(-0.35, 0.55, -0.75));
        vec3 H = normalize(moonDir + V);
        float spec = pow(max(dot(N, H), 0.0), 48.0);
        vec3 skyReflect = mix(vec3(0.09, 0.26, 0.30), vec3(0.85, 0.68, 0.46), uDawn);
        col += skyReflect * fresnel * 0.55 + vec3(0.55, 0.78, 0.85) * spec * 0.42;

        // Subtle wind-swept crest foam
        float foam = smoothstep(0.78, 1.25, vWaveH + sin(vWorldPos.x * 0.9 + uTime * 2.0) * 0.12);
        col = mix(col, vec3(0.58, 0.68, 0.74), foam * 0.28);

        // Volumetric golden Fresnel beam cast directly across wave facets
        vec2 rel = vWorldPos.xz - uBeamOrigin;
        float dist = length(rel);
        if (dist > 2.5) {
          vec2 dir = rel / dist;
          float ang = acos(clamp(dot(dir, normalize(uBeamDir)), -1.0, 1.0));
          float cone = smoothstep(uBeamSpread * 1.15, uBeamSpread * 0.12, ang);
          float falloff = smoothstep(98.0, 6.0, dist);
          float beamSpec = pow(max(dot(N, normalize(vec3(-dir.x, 0.42, -dir.y) + V)), 0.0), 16.0);
          vec3 gold = vec3(1.0, 0.78, 0.36);
          col += gold * cone * falloff * uBeamIntensity * (0.55 + beamSpec * 0.95);
        }

        // Expanding Foghorn Sonar Acoustic Ring
        if (uSonarAlpha > 0.01) {
          float ring = exp(-pow((dist - uSonarRadius) * 0.55, 2.0));
          col += vec3(0.32, 0.82, 1.0) * ring * uSonarAlpha * 0.95;
        }

        // Subtle emerald safe harbor lane glow near the twin channel buoys
        float harborDist = length(vWorldPos.xz - vec2(0.0, -34.0));
        col += vec3(0.10, 0.62, 0.45) * exp(-harborDist * 0.11) * 0.32;

        // Atmospheric distance fog
        float fogDist = length(vWorldPos - cameraPosition);
        float fogFactor = smoothstep(42.0, 155.0, fogDist);
        vec3 fogCol = mix(vec3(0.020, 0.040, 0.068), vec3(0.18, 0.20, 0.24), uDawn);
        col = mix(col, fogCol, fogFactor);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  return { mesh, uniforms };
}

export function createSkyAurora() {
  const geo = new THREE.SphereGeometry(185, 48, 32);
  const uniforms = {
    uTime: { value: 0 },
    uSurge: { value: 0.35 },
    uDawn: { value: 0.0 },
  };
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uSurge;
      uniform float uDawn;
      varying vec3 vDir;

      void main() {
        float h = clamp(vDir.y, 0.0, 1.0);
        vec3 nightHoriz = vec3(0.025, 0.055, 0.095);
        vec3 nightZenith = vec3(0.008, 0.014, 0.032);
        vec3 dawnHoriz = vec3(0.56, 0.38, 0.24);
        vec3 dawnZenith = vec3(0.09, 0.14, 0.24);

        vec3 col = mix(
          mix(nightHoriz, nightZenith, pow(h, 0.65)),
          mix(dawnHoriz, dawnZenith, pow(h, 0.55)),
          uDawn
        );

        // Geomagnetic solar aurora ribbons shimmering visibly right above the northern horizon
        float band = sin(vDir.x * 5.8 + uTime * 0.42 + sin(vDir.z * 3.4 - uTime * 0.25) * 1.5);
        float band2 = sin(vDir.x * 10.5 - uTime * 0.58 + vDir.z * 2.1);
        float curtain = smoothstep(0.015, 0.14, h) * smoothstep(0.58, 0.15, h);
        float wave = smoothstep(0.08, 0.92, band * 0.5 + 0.5) * (0.6 + 0.4 * (band2 * 0.5 + 0.5));
        float shimmer = 0.72 + 0.28 * sin(vDir.x * 18.0 - uTime * 1.4);
        vec3 auroraCol = mix(vec3(0.08, 0.92, 0.58), vec3(0.58, 0.30, 0.96), smoothstep(0.08, 0.38, h));
        col += auroraCol * curtain * wave * shimmer * uSurge * (1.0 - uDawn * 0.85) * 0.88;

        // Subtle horizon mist glow
        col += mix(vec3(0.04, 0.09, 0.14), vec3(0.52, 0.34, 0.18), uDawn) * exp(-h * 8.0) * 0.65;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  return { mesh, uniforms };
}

export function createLighthouse() {
  const root = new THREE.Group();
  root.position.copy(LIGHTHOUSE_POS);

  // Granite rocky headland cliff base
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x1d232b, roughness: 0.94, metalness: 0.05 });
  const cliff = new THREE.Mesh(new THREE.DodecahedronGeometry(6.8, 1), rockMat);
  cliff.scale.set(1.45, 0.68, 1.15);
  cliff.position.y = 0.6;
  root.add(cliff);

  for (let i = 0; i < 5; i++) {
    const sub = new THREE.Mesh(new THREE.DodecahedronGeometry(2.6 + (i % 2) * 0.9, 0), rockMat);
    const a = (i / 5) * Math.PI * 2 + 0.4;
    sub.position.set(Math.cos(a) * 5.2, -0.3, Math.sin(a) * 4.2);
    sub.scale.set(1.2, 0.65, 1.1);
    root.add(sub);
  }

  // Tapered weathered stone lighthouse tower
  const towerMat = new THREE.MeshStandardMaterial({ color: 0x8e959c, roughness: 0.85, metalness: 0.08 });
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 2.55, 11.2, 24), towerMat);
  tower.position.y = 7.4;
  root.add(tower);

  // Dark slate architectural accent band
  const bandMat = new THREE.MeshStandardMaterial({ color: 0x1c2530, roughness: 0.72, metalness: 0.25 });
  const band = new THREE.Mesh(new THREE.CylinderGeometry(1.88, 2.12, 2.4, 24), bandMat);
  band.position.y = 7.2;
  root.add(band);

  // Iron gallery walkway
  const ironMat = new THREE.MeshStandardMaterial({ color: 0x1e242c, roughness: 0.52, metalness: 0.72 });
  const gallery = new THREE.Mesh(new THREE.CylinderGeometry(2.35, 1.75, 0.55, 24), ironMat);
  gallery.position.y = 13.1;
  root.add(gallery);

  // Gallery railing ring
  const rail = new THREE.Mesh(new THREE.TorusGeometry(2.26, 0.07, 8, 28), ironMat);
  rail.rotation.x = Math.PI / 2;
  rail.position.y = 13.95;
  root.add(rail);

  // Glass lantern room
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xfff3d4,
    emissive: 0xd99b38,
    emissiveIntensity: 0.65,
    transparent: true,
    opacity: 0.42,
    roughness: 0.15,
    metalness: 0.1,
  });
  const lanternGlass = new THREE.Mesh(new THREE.CylinderGeometry(1.42, 1.42, 2.35, 16), glassMat);
  lanternGlass.position.y = 14.55;
  root.add(lanternGlass);

  // Patinated copper dome roof & finial
  const copperMat = new THREE.MeshStandardMaterial({ color: 0x2a5652, roughness: 0.48, metalness: 0.65 });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1.55, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.52), copperMat);
  dome.position.y = 15.65;
  root.add(dome);
  const spire = new THREE.Mesh(new THREE.ConeGeometry(0.14, 1.5, 8), copperMat);
  spire.position.y = 17.6;
  root.add(spire);

  // Rotating Brass Fresnel Lens + Volumetric Light Beam Pivot
  const beamPivot = new THREE.Group();
  beamPivot.position.y = 14.55;
  root.add(beamPivot);

  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xd9aa4c,
    emissive: 0x6b430e,
    emissiveIntensity: 0.5,
    roughness: 0.25,
    metalness: 0.9,
  });
  const lensCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.68, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0xfff4cf })
  );
  beamPivot.add(lensCore);

  // Cut-glass concentric brass prism rings
  for (let r = -1; r <= 1; r++) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.07, 8, 24), brassMat);
    ring.position.y = r * 0.42;
    ring.rotation.x = Math.PI / 2;
    beamPivot.add(ring);
  }
  const bullseye = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.08, 10, 20), brassMat);
  bullseye.position.z = -1.02;
  beamPivot.add(bullseye);

  // Soft feathered GLSL volumetric golden beam cones (zero hard geometric cap edge!)
  function makeVolBeamMat(colorHex, baseOpacity) {
    return new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(colorHex) },
        uOpacity: { value: baseOpacity },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalV;
        varying vec3 vViewDir;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vNormalV = normalize(normalMatrix * normal);
          vViewDir = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec2 vUv;
        varying vec3 vNormalV;
        varying vec3 vViewDir;
        void main() {
          // vUv.y = 1 near apex (lamp), 0 at far open mouth -> smooth natural fog dissipation
          float axial = smoothstep(0.0, 0.58, vUv.y) * smoothstep(1.0, 0.94, vUv.y);
          float edge = pow(abs(dot(normalize(vNormalV), normalize(vViewDir))), 1.55);
          float a = axial * edge * uOpacity;
          gl_FragColor = vec4(uColor, a);
        }
      `,
    });
  }

  const beamLen = 104;
  const outerGeo = new THREE.ConeGeometry(19.0, beamLen, 40, 1, true);
  outerGeo.translate(0, -beamLen / 2, 0);
  outerGeo.rotateX(Math.PI / 2);
  const outerMat = makeVolBeamMat(0xffd27a, 0.36);
  const outerCone = new THREE.Mesh(outerGeo, outerMat);
  outerCone.position.z = -1.0;
  outerCone.rotation.x = -0.145;
  beamPivot.add(outerCone);

  const innerGeo = new THREE.ConeGeometry(8.5, beamLen * 0.92, 32, 1, true);
  innerGeo.translate(0, -(beamLen * 0.92) / 2, 0);
  innerGeo.rotateX(Math.PI / 2);
  const innerMat = makeVolBeamMat(0xfff4c8, 0.52);
  const innerCone = new THREE.Mesh(innerGeo, innerMat);
  innerCone.position.z = -1.0;
  innerCone.rotation.x = -0.145;
  beamPivot.add(innerCone);

  // Real dynamic spotlight & warm lantern point light
  const lampLight = new THREE.PointLight(0xffcb6b, 18, 42, 1.5);
  beamPivot.add(lampLight);

  return { root, beamPivot, outerMat, innerMat, lampLight, glassMat };
}

export function createTrawler(name) {
  const group = new THREE.Group();

  // Steel lower rust-red hull + navy upper freeboard
  const lowerMat = new THREE.MeshStandardMaterial({ color: 0x7c2d23, roughness: 0.72, metalness: 0.35 });
  const upperMat = new THREE.MeshStandardMaterial({ color: 0x1c2b3d, roughness: 0.62, metalness: 0.42 });
  const cabinMat = new THREE.MeshStandardMaterial({ color: 0xd8dce0, roughness: 0.55, metalness: 0.18 });
  const winMat = new THREE.MeshBasicMaterial({ color: 0xffcf73 });

  const hullLower = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.85, 5.4), lowerMat);
  hullLower.position.y = 0.25;
  group.add(hullLower);

  const hullUpper = new THREE.Mesh(new THREE.BoxGeometry(2.25, 0.75, 5.6), upperMat);
  hullUpper.position.y = 0.95;
  group.add(hullUpper);

  // Flared bow prow (+Z forward)
  const bow = new THREE.Mesh(new THREE.ConeGeometry(1.55, 2.2, 4), upperMat);
  bow.rotation.x = Math.PI / 2;
  bow.rotation.z = Math.PI / 4;
  bow.scale.set(0.76, 1.0, 0.62);
  bow.position.set(0, 0.92, 3.6);
  group.add(bow);

  // White bridge wheelhouse
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.75, 1.45, 2.15), cabinMat);
  cabin.position.set(0, 1.95, -0.55);
  group.add(cabin);

  // Glowing bridge windows
  const win = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.42, 0.95), winMat);
  win.position.set(0, 2.22, 0.15);
  group.add(win);

  // Funnel & steel mast
  const funnel = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.32, 1.3, 10), lowerMat);
  funnel.position.set(0, 2.95, -1.25);
  group.add(funnel);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.10, 3.2, 8), upperMat);
  mast.position.set(0, 3.4, 0.3);
  group.add(mast);

  // Port (red) & Starboard (green) navigation beacons + distress amber strobe
  const redDot = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 8), new THREE.MeshBasicMaterial({ color: 0xff4b4b }));
  redDot.position.set(-1.15, 2.0, 0.5);
  group.add(redDot);
  const greenDot = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 8), new THREE.MeshBasicMaterial({ color: 0x34d399 }));
  greenDot.position.set(1.15, 2.0, 0.5);
  group.add(greenDot);

  const flareMat = new THREE.MeshBasicMaterial({ color: 0xff9436, transparent: true, opacity: 0.95 });
  const flareOrb = new THREE.Mesh(new THREE.SphereGeometry(0.42, 12, 12), flareMat);
  flareOrb.position.set(0, 4.9, 0.3);
  group.add(flareOrb);

  // No per-ship PointLight: main.js drives two pooled flare lights that live in the
  // scene permanently, so the light count never changes and shaders never recompile.

  // Golden lock-on guidance ring hovering around hull on water
  const lockRingMat = new THREE.MeshBasicMaterial({
    color: 0xf5d388,
    transparent: true,
    opacity: 0.0,
    side: THREE.DoubleSide,
  });
  const lockRing = new THREE.Mesh(new THREE.RingGeometry(3.4, 3.95, 32), lockRingMat);
  lockRing.rotation.x = -Math.PI / 2;
  lockRing.position.y = 0.35;
  group.add(lockRing);

  // Luminous stern wake V-foam ribbon behind vessel (-Z)
  const wakeMat = new THREE.MeshBasicMaterial({
    color: 0x9ec5dc,
    transparent: true,
    opacity: 0.34,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const wake = new THREE.Mesh(new THREE.ConeGeometry(2.6, 8.5, 3, 1, true), wakeMat);
  wake.rotation.x = Math.PI / 2;
  wake.scale.set(1, 1, 0.05);
  wake.position.set(0, 0.2, -6.5);
  group.add(wake);

  // Cyan acoustic-reveal halo shown while the foghorn sonar has the ship painted
  const haloMat = new THREE.MeshBasicMaterial({
    color: 0x7dd3fc,
    transparent: true,
    opacity: 0.0,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const halo = new THREE.Mesh(new THREE.RingGeometry(4.3, 4.75, 40), haloMat);
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = 0.4;
  group.add(halo);

  // Every hull material is transparent from birth so squall fading and sinking
  // never flip material flags (and never trigger a program rebuild) mid-game.
  const fadeMats = [];
  group.traverse(o => {
    if (!o.isMesh || o.material === lockRingMat || o.material === haloMat || o.material === flareMat) return;
    if (!fadeMats.includes(o.material)) {
      o.material.transparent = true;
      o.material.userData.baseOpacity = o.material.opacity;
      fadeMats.push(o.material);
    }
  });

  group.scale.setScalar(1.32);

  return { group, flareOrb, flareMat, lockRing, lockRingMat, halo, haloMat, fadeMats, name };
}

export function createReef(x, z, radius) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);

  const rockMat = new THREE.MeshStandardMaterial({ color: 0x171d26, roughness: 0.92, metalness: 0.12 });
  const count = 4 + Math.floor(radius);
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + (x * 0.13);
    const d = i === 0 ? 0 : radius * (0.42 + (i % 2) * 0.25);
    const spire = new THREE.Mesh(new THREE.ConeGeometry(radius * (i === 0 ? 0.58 : 0.34), radius * (i === 0 ? 1.55 : 0.95), 6), rockMat);
    spire.position.set(Math.cos(a) * d, radius * 0.28, Math.sin(a) * d);
    spire.rotation.set((i % 3 - 1) * 0.14, a, (i % 2 - 0.5) * 0.16);
    group.add(spire);
  }

  // Surging white breaker collar + subtle red hazard ring
  const foamMat = new THREE.MeshBasicMaterial({
    color: 0x8fa8ba,
    transparent: true,
    opacity: 0.26,
    side: THREE.DoubleSide,
  });
  const collar = new THREE.Mesh(new THREE.RingGeometry(radius * 0.85, radius * 1.15, 28), foamMat);
  collar.rotation.x = -Math.PI / 2;
  collar.position.y = 0.25;
  group.add(collar);

  const warnMat = new THREE.MeshBasicMaterial({
    color: 0xf87171,
    transparent: true,
    opacity: 0.0,
    side: THREE.DoubleSide,
  });
  const warnRing = new THREE.Mesh(new THREE.RingGeometry(radius * 1.15, radius * 1.38, 28), warnMat);
  warnRing.rotation.x = -Math.PI / 2;
  warnRing.position.y = 0.32;
  group.add(warnRing);

  return { group, x, z, radius, collar, warnMat };
}

export function createHarborBuoy(x, z) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);

  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x1f6b54, roughness: 0.5, metalness: 0.55 });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.35, 1.2, 12), bodyMat);
  base.position.y = 0.4;
  group.add(base);

  const lattice = new THREE.Mesh(new THREE.ConeGeometry(0.85, 2.8, 4, 1, true), new THREE.MeshStandardMaterial({
    color: 0x2b8569, wireframe: true, roughness: 0.4, metalness: 0.7
  }));
  lattice.position.y = 2.3;
  group.add(lattice);

  const beacon = new THREE.Mesh(
    new THREE.SphereGeometry(0.45, 12, 12),
    new THREE.MeshBasicMaterial({ color: 0x34d399 })
  );
  beacon.position.y = 3.9;
  group.add(beacon);

  const light = new THREE.PointLight(0x34d399, 12, 26, 1.5);
  light.position.y = 4.1;
  group.add(light);

  return { group, beacon, light, x, z };
}

export function createRainSystem() {
  const count = 1400;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (Math.random() - 0.5) * 120;
    positions[i * 3 + 1] = Math.random() * 44;
    positions[i * 3 + 2] = (Math.random() - 0.5) * 110;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({
    color: 0xa6c4d8,
    size: 0.22,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  const points = new THREE.Points(geo, mat);
  return { points, positions, count };
}
