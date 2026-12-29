import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';

export const SKY_PRESETS = {
  Dawn: 6.0,
  Noon: 12.0,
  Afternoon: 15.5,
  'Golden Hour': 17.583,
  Twilight: 18.333,
  Night: 22.0,
};

function smoothstep(edge0, edge1, x) {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function lerpColor(out, c1, c2, t) {
  out.copy(c1).lerp(c2, THREE.MathUtils.clamp(t, 0, 1));
  return out;
}

const CLOUD_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const CLOUD_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uCloudCover;
  uniform float uOpacity;
  uniform vec3 uSunDir;
  uniform vec3 uLitColor;
  uniform vec3 uShadowColor;
  uniform vec3 uSunTint;

  varying vec3 vWorldDir;

  float hash(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm3(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
    for (int i = 0; i < 3; i++) {
      v += amp * noise(p);
      p = rot * p * 2.04 + vec2(1.7, 9.2);
      amp *= 0.5;
    }
    return v * 1.142857;
  }

  float fbm2(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
    for (int i = 0; i < 2; i++) {
      v += amp * noise(p);
      p = rot * p * 2.04 + vec2(1.7, 9.2);
      amp *= 0.5;
    }
    return v * 1.333333;
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    if (dir.y <= 0.02) discard;

    // Project dome direction onto curved sky plane
    vec2 uv = dir.xz / (dir.y + 0.22);
    vec2 wind = vec2(uTime * 0.022, uTime * 0.009);

    float n1 = fbm3(uv * 1.15 + wind);
    float n2 = fbm2(uv * 2.35 - wind * 0.6 + vec2(4.2, 1.8));
    float density = n1 * 0.72 + n2 * 0.28;

    float threshold = mix(0.86, 0.28, clamp(uCloudCover, 0.0, 1.0));
    float softness = 0.20;
    float cloud = smoothstep(threshold, threshold + softness, density);

    // Subtle self-shadowing along sun vector
    vec2 sunStep = normalize(uSunDir.xz + vec2(0.0001)) * 0.14;
    float lightSample = fbm2((uv + sunStep) * 1.15 + wind);
    float lit = clamp((density - lightSample) * 2.6 + 0.62, 0.0, 1.0);

    // Forward scattering silver-lining near the sun
    float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
    float silverLining = pow(sunDot, 6.0) * (1.0 - cloud * 0.45) * 0.45;

    vec3 col = mix(uShadowColor, uLitColor, lit) + uSunTint * silverLining;

    // Fade smoothly near the horizon so dome edge is invisible
    float horizonFade = smoothstep(0.02, 0.22, dir.y);
    float alpha = cloud * horizonFade * uOpacity * smoothstep(0.0, 0.08, uCloudCover);

    if (alpha < 0.004) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

const STAR_VERTEX_SHADER = /* glsl */ `
  attribute float aSize;
  attribute float aPhase;
  uniform float uTime;
  uniform float uOpacity;
  varying vec3 vColor;
  varying float vTwinkle;

  void main() {
    vColor = color;
    vTwinkle = 0.72 + 0.28 * sin(uTime * 1.6 + aPhase);
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * (1.0 + 0.15 * vTwinkle);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const STAR_FRAGMENT_SHADER = /* glsl */ `
  uniform float uOpacity;
  varying vec3 vColor;
  varying float vTwinkle;

  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    if (d > 0.5) discard;
    float glow = smoothstep(0.5, 0.05, d);
    gl_FragColor = vec4(vColor, glow * vTwinkle * uOpacity);
  }
`;

export class SkySystem {
  constructor(
    scene,
    renderer,
    { target = new THREE.Vector3(35, 0, 85), initialTime = 12.0 } = {}
  ) {
    this.scene = scene;
    this.renderer = renderer;
    this.target = target.clone();
    this.presets = SKY_PRESETS;

    // State — fixed at clear Noon (12:00)
    this._timeOfDay = 12.0;
    this._playing = false;
    this._cycleSpeed = 0.0;
    this._cloudCover = 0.25;
    this._windSpeed = 1.0;
    this._fogDensityBase = 0.00028;
    this._fogBoost = 1.0;
    this._haze = 2.0; // crisp blue noon sky, minimal haze
    this._exposure = 1.0;
    this._exposureScale = 0.52; // maps UI 1.0 -> ideal ACES exposure for Three.js HDR Sky
    this._cloudTime = 0;
    this._ambientTint = 1.0;

    this._sunDir = new THREE.Vector3(0.5, 0.6, 0.5).normalize();
    this._moonDir = new THREE.Vector3(-0.4, 0.65, -0.5).normalize();
    this._sunAzimuthDeg = 0;
    this._sunElevationDeg = 72;
    this._windowMaterials = new Map();

    // Reusable palette colors (no per-frame allocations)
    this._tmpColor = new THREE.Color();
    this._cDaySun = new THREE.Color(0xfff5e4);
    this._cGoldenSun = new THREE.Color(0xff9c4a);
    this._cDawnSun = new THREE.Color(0xffb47c);
    this._cMoon = new THREE.Color(0x9fb8ff);

    this._cDaySky = new THREE.Color(0x6fa8dc);
    this._cGoldenSky = new THREE.Color(0xf4a261);
    this._cTwilightSky = new THREE.Color(0x3a4a7a);
    this._cNightSky = new THREE.Color(0x14203b);

    this._cDayGround = new THREE.Color(0x524c40);
    this._cTwilightGround = new THREE.Color(0x232536);
    this._cNightGround = new THREE.Color(0x0b101d);

    this._cDayFog = new THREE.Color(0x8fb4d9);
    this._cGoldenFog = new THREE.Color(0xd99259);
    this._cTwilightFog = new THREE.Color(0x263452);
    this._cNightFog = new THREE.Color(0x0d1526);

    this._cCloudDayLit = new THREE.Color(0xffffff);
    this._cCloudGoldenLit = new THREE.Color(0xffc994);
    this._cCloudNightLit = new THREE.Color(0x3a4c70);

    this._cCloudDayShadow = new THREE.Color(0x99adc2);
    this._cCloudGoldenShadow = new THREE.Color(0x7c5c6b);
    this._cCloudNightShadow = new THREE.Color(0x131b2e);

    this._cWindowGlow = new THREE.Color(0xffbe66);

    // 1. Atmospheric Sky dome
    this.sky = new Sky();
    this.sky.name = 'SkyDome';
    this.sky.scale.setScalar(1800);
    this.sky.material.depthWrite = false;
    // Render sky after opaque campus geometry so Early-Z skips hidden sky pixels behind walls
    this.sky.renderOrder = 1;
    this.scene.add(this.sky);

    // 2. Primary Directional Light (sun by day, moonlight by night)
    // Centered at (-20, 0, 10) with ±185m ortho frustum to cover full REMODEL2 campus X:[-193..124], Z:[-143..166]
    this._shadowCenter = new THREE.Vector3(-20, 0, 10);
    this.sunLight = new THREE.DirectionalLight(0xfff5e4, 2.8);
    this.sunLight.name = 'SunMoonLight';
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.normalBias = 0.05;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.camera.left = -185;
    this.sunLight.shadow.camera.right = 185;
    this.sunLight.shadow.camera.top = 185;
    this.sunLight.shadow.camera.bottom = -185;
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 500;
    this.sunLight.shadow.camera.updateProjectionMatrix();
    this.sunLight.target.position.copy(this._shadowCenter);
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // 3. Hemisphere bounce light
    this.hemiLight = new THREE.HemisphereLight(0x8ec5ff, 0x5c5344, 0.9);
    this.hemiLight.name = 'SkyHemiLight';
    this.scene.add(this.hemiLight);

    // 4. Atmospheric exponential fog matching horizon
    this.fog = new THREE.FogExp2(0xc9dcef, this._fogDensityBase);
    this.scene.fog = this.fog;

    // 5. Starfield dome
    this._createStarfield();

    // 6. Procedural FBM cloud dome
    this._createCloudDome();

    // 7. Offscreen PMREM environment baker (zero interference with main scene)
    this._pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this._pmremGenerator.compileEquirectangularShader();
    this._pmremRT = null;
    this._bakePending = false;
    this._bakeCountdown = 0;

    this._pmremScene = new THREE.Scene();
    this._pmremSky = new Sky();
    this._pmremSky.scale.setScalar(100);
    this._pmremScene.add(this._pmremSky);

    // Subtle ground hemisphere inside bake scene so lower reflections stay realistic
    const bounceGeo = new THREE.SphereGeometry(
      80,
      16,
      8,
      0,
      Math.PI * 2,
      Math.PI * 0.5,
      Math.PI * 0.5
    );
    this._pmremGroundMat = new THREE.MeshBasicMaterial({
      color: 0x3b352c,
      side: THREE.BackSide,
    });
    this._pmremGround = new THREE.Mesh(bounceGeo, this._pmremGroundMat);
    this._pmremScene.add(this._pmremGround);

    // Apply initial lighting + immediate environment bake
    this.renderer.toneMappingExposure = this._exposure * this._exposureScale;
    this.scene.environmentIntensity = 0.42;
    this._applyTimeState(false);
    this._bakeEnvironmentNow();
  }

  _createStarfield() {
    const count = 2200;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const phases = new Float32Array(count);

    // Deterministic seeded PRNG for consistent skies
    let seed = 13379;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const starPalette = [
      new THREE.Color(0xffffff),
      new THREE.Color(0xcde2ff),
      new THREE.Color(0xfff0d6),
      new THREE.Color(0xb6ccff),
    ];

    const radius = 1500;
    for (let i = 0; i < count; i++) {
      const theta = rand() * Math.PI * 2;
      // Bias slightly toward upper sky hemisphere
      const u = rand();
      const phi = Math.acos(Math.pow(u, 0.85));
      const sinPhi = Math.sin(phi);

      positions[i * 3] = Math.cos(theta) * sinPhi * radius;
      positions[i * 3 + 1] = Math.cos(phi) * radius;
      positions[i * 3 + 2] = Math.sin(theta) * sinPhi * radius;

      const c = starPalette[Math.floor(rand() * starPalette.length)];
      const brightness = 0.65 + rand() * 0.35;
      colors[i * 3] = c.r * brightness;
      colors[i * 3 + 1] = c.g * brightness;
      colors[i * 3 + 2] = c.b * brightness;

      sizes[i] = 1.2 + Math.pow(rand(), 3.0) * 3.0;
      phases[i] = rand() * Math.PI * 2;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

    this._starMat = new THREE.ShaderMaterial({
      vertexShader: STAR_VERTEX_SHADER,
      fragmentShader: STAR_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
      },
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.stars = new THREE.Points(geo, this._starMat);
    this.stars.name = 'StarfieldDome';
    this.stars.frustumCulled = false;
    this.stars.renderOrder = 2;
    this.scene.add(this.stars);
  }

  _createCloudDome() {
    const geo = new THREE.SphereGeometry(
      1200,
      48,
      24,
      0,
      Math.PI * 2,
      0,
      Math.PI * 0.52
    );

    this._cloudMat = new THREE.ShaderMaterial({
      vertexShader: CLOUD_VERTEX_SHADER,
      fragmentShader: CLOUD_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: 0 },
        uCloudCover: { value: this._cloudCover },
        uOpacity: { value: 0.85 },
        uSunDir: { value: this._sunDir.clone() },
        uLitColor: { value: this._cCloudDayLit.clone() },
        uShadowColor: { value: this._cCloudDayShadow.clone() },
        uSunTint: { value: this._cDaySun.clone() },
      },
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
    });

    this.clouds = new THREE.Mesh(geo, this._cloudMat);
    this.clouds.name = 'CloudDome';
    this.clouds.renderOrder = 3;
    this.clouds.frustumCulled = false;
    this.clouds.visible = this._cloudCover > 0.005;
    this.scene.add(this.clouds);
  }

  _computeSunDirection(_hours) {
    const elevation = THREE.MathUtils.degToRad(this._sunElevationDeg);
    const azimuth = THREE.MathUtils.degToRad(this._sunAzimuthDeg);

    const cosEl = Math.cos(elevation);
    this._sunDir
      .set(
        Math.sin(azimuth) * cosEl,
        Math.sin(elevation),
        Math.cos(azimuth) * cosEl
      )
      .normalize();

    // Moon sits opposite and slightly offset so night lighting reads cleanly
    this._moonDir
      .set(-this._sunDir.x * 0.75 + 0.15, Math.max(0.45, -this._sunDir.y * 0.75 + 0.3), -this._sunDir.z * 0.75)
      .normalize();

    return elevation;
  }

  _applyTimeState(scheduleBake = true) {
    const hours = this._timeOfDay;
    const elevation = this._computeSunDirection(hours);

    // Smooth atmospheric blend factors
    const dayFactor = smoothstep(-0.08, 0.25, elevation); // 0 night -> 1 day
    const goldenFactor =
      smoothstep(-0.06, 0.12, elevation) * (1 - smoothstep(0.18, 0.55, elevation));
    const twilightFactor =
      smoothstep(-0.22, -0.02, elevation) * (1 - smoothstep(0.0, 0.16, elevation));
    const nightFactor = 1 - smoothstep(-0.14, 0.04, elevation);

    // Sky shader uniforms
    const uniforms = this.sky.material.uniforms;
    uniforms.sunPosition.value.copy(this._sunDir);
    uniforms.turbidity.value = this._haze + goldenFactor * 5.0 + twilightFactor * 2.4;
    uniforms.rayleigh.value = THREE.MathUtils.lerp(
      0.55,
      2.1 + goldenFactor * 1.3,
      dayFactor
    );
    uniforms.mieCoefficient.value = 0.0028 + goldenFactor * 0.006;
    uniforms.mieDirectionalG.value = 0.78 + goldenFactor * 0.08;

    // Directional light: sun by day, cool moonlight at night
    const sunActive = smoothstep(-0.06, 0.06, elevation);
    const activeDir = sunActive > 0.02 ? this._sunDir : this._moonDir;

    this.sunLight.position
      .copy(this._shadowCenter)
      .addScaledVector(activeDir, 240);
    this.sunLight.target.position.copy(this._shadowCenter);
    this.sunLight.target.updateMatrixWorld();

    if (sunActive > 0.02) {
      lerpColor(this._tmpColor, this._cDaySun, this._cGoldenSun, goldenFactor * 0.92);
      if (hours < 9.0) {
        lerpColor(this._tmpColor, this._tmpColor, this._cDawnSun, goldenFactor * 0.45);
      }
      this.sunLight.color.copy(this._tmpColor);
      this.sunLight.intensity = THREE.MathUtils.lerp(0.4, 3.1, sunActive);
    } else {
      this.sunLight.color.copy(this._cMoon);
      this.sunLight.intensity = THREE.MathUtils.lerp(0.22, 0.58, nightFactor);
    }

    // Hemisphere bounce light
    lerpColor(this.hemiLight.color, this._cNightSky, this._cDaySky, dayFactor);
    if (twilightFactor > 0.01) {
      this.hemiLight.color.lerp(this._cTwilightSky, twilightFactor * 0.7);
    }
    if (goldenFactor > 0.01) {
      this.hemiLight.color.lerp(this._cGoldenSky, goldenFactor * 0.45);
    }

    lerpColor(this.hemiLight.groundColor, this._cNightGround, this._cDayGround, dayFactor);
    if (twilightFactor > 0.01) {
      this.hemiLight.groundColor.lerp(this._cTwilightGround, twilightFactor * 0.5);
    }
    this.hemiLight.intensity = THREE.MathUtils.lerp(0.28, 0.72, dayFactor);

    // Keep HDR PMREM reflections balanced so roofs/ground never blow out
    this.scene.environmentIntensity = THREE.MathUtils.lerp(0.28, 0.42, dayFactor);

    // Fog color & density matched to horizon
    lerpColor(this.fog.color, this._cNightFog, this._cDayFog, dayFactor);
    if (twilightFactor > 0.01) {
      this.fog.color.lerp(this._cTwilightFog, twilightFactor * 0.75);
    }
    if (goldenFactor > 0.01) {
      this.fog.color.lerp(this._cGoldenFog, goldenFactor * 0.65);
    }
    this.fog.density =
      this._fogDensityBase * this._fogBoost * (1.0 + goldenFactor * 0.25 + twilightFactor * 0.15);

    // Ambient tint exposed for NarraForest foliage translucency (~0.25 night to ~1.22 golden/day)
    this._ambientTint =
      THREE.MathUtils.lerp(0.25, 1.0, dayFactor) + goldenFactor * 0.22;

    // Starfield fade & gentle sidereal drift
    this._starMat.uniforms.uOpacity.value = nightFactor * 0.95;
    this.stars.visible = nightFactor > 0.005;
    this.stars.rotation.y = (hours / 24.0) * Math.PI * 2 * 0.25;

    // Cloud dome shading
    const cu = this._cloudMat.uniforms;
    cu.uCloudCover.value = this._cloudCover;
    this.clouds.visible = this._cloudCover > 0.005;
    cu.uSunDir.value.copy(this._sunDir);
    cu.uOpacity.value = THREE.MathUtils.lerp(0.32, 0.88, dayFactor + twilightFactor * 0.4);

    lerpColor(cu.uLitColor.value, this._cCloudNightLit, this._cCloudDayLit, dayFactor);
    cu.uLitColor.value.lerp(this._cCloudGoldenLit, goldenFactor * 0.85);

    lerpColor(
      cu.uShadowColor.value,
      this._cCloudNightShadow,
      this._cCloudDayShadow,
      dayFactor
    );
    cu.uShadowColor.value.lerp(this._cCloudGoldenShadow, goldenFactor * 0.7);
    cu.uSunTint.value.copy(this.sunLight.color);

    // Window emissive illumination ramps on at dusk / night
    const windowGlow = smoothstep(0.14, -0.09, elevation);
    this._updateWindowMaterials(windowGlow);

    // Sync offscreen PMREM sky uniforms
    const pu = this._pmremSky.material.uniforms;
    pu.sunPosition.value.copy(uniforms.sunPosition.value);
    pu.turbidity.value = uniforms.turbidity.value;
    pu.rayleigh.value = uniforms.rayleigh.value;
    pu.mieCoefficient.value = uniforms.mieCoefficient.value;
    pu.mieDirectionalG.value = uniforms.mieDirectionalG.value;
    this._pmremGroundMat.color.copy(this.hemiLight.groundColor);

    if (scheduleBake) {
      this._scheduleEnvironmentBake();
    }
  }

  _updateWindowMaterials(glowFactor) {
    for (const [mat, original] of this._windowMaterials.entries()) {
      if (!mat.emissive) continue;
      if (glowFactor > 0.005) {
        mat.emissive.copy(this._cWindowGlow);
        mat.emissiveIntensity = THREE.MathUtils.lerp(
          original.emissiveIntensity,
          1.2,
          glowFactor
        );
      } else {
        mat.emissive.copy(original.emissive);
        mat.emissiveIntensity = original.emissiveIntensity;
      }
    }
  }

  _scheduleEnvironmentBake() {
    this._bakePending = true;
    this._bakeCountdown = 0.15;
  }

  _bakeEnvironmentNow() {
    if (!this._pmremGenerator || !this._pmremScene) return;
    // Save & restore renderer.info.render counters so PMREM baking never clobbers HUD telemetry
    const prevAutoReset = this.renderer.info.autoReset;
    const prevCalls = this.renderer.info.render.calls;
    const prevTriangles = this.renderer.info.render.triangles;
    const prevPoints = this.renderer.info.render.points;
    const prevLines = this.renderer.info.render.lines;

    this.renderer.info.autoReset = false;
    const prevRT = this._pmremRT;
    const nextRT = this._pmremGenerator.fromScene(this._pmremScene, 0.03);
    this._pmremRT = nextRT;
    this.scene.environment = nextRT.texture;
    if (prevRT) {
      prevRT.dispose();
    }

    this.renderer.info.render.calls = prevCalls;
    this.renderer.info.render.triangles = prevTriangles;
    this.renderer.info.render.points = prevPoints;
    this.renderer.info.render.lines = prevLines;
    this.renderer.info.autoReset = prevAutoReset;
  }

  bindWindowMaterials(materials) {
    if (!materials) return;
    const list = Array.isArray(materials) || materials instanceof Set
      ? materials
      : [materials];

    for (const mat of list) {
      if (!mat || !mat.emissive || this._windowMaterials.has(mat)) continue;
      this._windowMaterials.set(mat, {
        emissive: mat.emissive.clone(),
        emissiveIntensity:
          typeof mat.emissiveIntensity === 'number' ? mat.emissiveIntensity : 0,
      });
    }
    const elev = this._computeSunDirection(this._timeOfDay);
    this._updateWindowMaterials(smoothstep(0.14, -0.09, elev));
  }

  setTimeOfDay(_hours) {
    // Sky is fixed at Noon (12:00)
    this._timeOfDay = 12.0;
    this._applyTimeState(true);
  }

  getTimeOfDay() {
    return this._timeOfDay;
  }

  setPreset(_name) {
    // Sky is fixed at Noon (12:00)
    this._timeOfDay = 12.0;
    this._applyTimeState(true);
  }

  setPlaying(_playing) {
    this._playing = false;
  }

  isPlaying() {
    return this._playing;
  }

  setCycleSpeed(hoursPerSec) {
    this._cycleSpeed = Math.max(0.01, Number(hoursPerSec) || 0.45);
  }

  setCloudCover(v) {
    this._cloudCover = THREE.MathUtils.clamp(Number(v), 0, 1);
    this._cloudMat.uniforms.uCloudCover.value = this._cloudCover;
    if (this.clouds) {
      this.clouds.visible = this._cloudCover > 0.005;
    }
  }

  setWindSpeed(v) {
    this._windSpeed = Math.max(0, Number(v));
  }

  setFogDensity(v) {
    this._fogDensityBase = THREE.MathUtils.clamp(Number(v), 0, 0.02);
    this._applyTimeState(false);
  }

  setFogBoost(multiplier) {
    this._fogBoost = THREE.MathUtils.clamp(Number(multiplier) || 1.0, 0.5, 4.0);
    this._applyTimeState(false);
  }

  setHaze(v) {
    this._haze = THREE.MathUtils.clamp(Number(v), 0.5, 20);
    this._applyTimeState(true);
  }

  setExposure(v) {
    this._exposure = THREE.MathUtils.clamp(Number(v), 0.1, 3.0);
    this.renderer.toneMappingExposure = this._exposure * this._exposureScale;
  }

  setSunAzimuth(deg) {
    this._sunAzimuthDeg = THREE.MathUtils.clamp(Number(deg), -180, 180);
    this._applyTimeState(true);
    if (this.renderer?.shadowMap) {
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  getSunAzimuth() {
    return this._sunAzimuthDeg;
  }

  setSunElevation(deg) {
    this._sunElevationDeg = THREE.MathUtils.clamp(Number(deg), 5, 88);
    this._applyTimeState(true);
    if (this.renderer?.shadowMap) {
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  getSunElevation() {
    return this._sunElevationDeg;
  }

  getAmbientTint() {
    return this._ambientTint;
  }

  update(dt, elapsed = 0) {
    const safeDt = Math.min(Math.max(dt || 0, 0), 0.1);

    // Advance visible clouds continuously based on wind speed (skip when hidden)
    if (this.clouds && this.clouds.visible) {
      this._cloudTime += safeDt * (0.35 + this._windSpeed * 0.9);
      this._cloudMat.uniforms.uTime.value = this._cloudTime;
    }

    // Star twinkle only when stars are visible at night
    if (this.stars && this.stars.visible) {
      this._starMat.uniforms.uTime.value = elapsed;
    }

    // Continuous day-night cycle playback (no per-frame _applyTimeState work when idle/fixed noon)
    if (this._playing) {
      this._timeOfDay = (this._timeOfDay + safeDt * this._cycleSpeed) % 24;
      this._applyTimeState(true);
    }

    // Run debounced PMREM bake synchronously inside update() before postFX.render()
    if (this._bakePending) {
      this._bakeCountdown -= safeDt;
      if (this._bakeCountdown <= 0) {
        this._bakePending = false;
        this._bakeEnvironmentNow();
      }
    }
  }

  dispose() {
    this._bakePending = false;
    this._bakeCountdown = 0;

    if (this._pmremRT) {
      this._pmremRT.dispose();
      this._pmremRT = null;
    }
    this._pmremGenerator?.dispose();
    this._pmremSky?.geometry?.dispose();
    this._pmremSky?.material?.dispose();
    this._pmremGround?.geometry?.dispose();
    this._pmremGroundMat?.dispose();

    this.scene.remove(this.sky);
    this.sky.geometry.dispose();
    this.sky.material.dispose();

    this.scene.remove(this.stars);
    this.stars.geometry.dispose();
    this._starMat.dispose();

    this.scene.remove(this.clouds);
    this.clouds.geometry.dispose();
    this._cloudMat.dispose();

    this.scene.remove(this.sunLight);
    this.scene.remove(this.sunLight.target);
    this.sunLight.dispose();

    this.scene.remove(this.hemiLight);
    this.hemiLight.dispose();

    // Restore original window materials cleanly
    for (const [mat, original] of this._windowMaterials.entries()) {
      if (mat.emissive) {
        mat.emissive.copy(original.emissive);
        mat.emissiveIntensity = original.emissiveIntensity;
      }
    }
    this._windowMaterials.clear();
  }
}
