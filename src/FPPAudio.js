// FPPAudio.js — Zero-asset Web Audio API procedural sound engine for FPP mode
// Handles footsteps, jump/landing thuds, ambient campus breeze + distant birds,
// hand interactions, rifle/sniper fire, bolt cycles, reloads, and scope clicks.

export class FPPAudio {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.noiseBuffer = null;
    this.muted = false;
    this.active = false;

    // Ambient nodes
    this._windSource = null;
    this._windFilter = null;
    this._windGain = null;
    this._windLfo = null;
    this._windLfoGain = null;
    this._birdTimer = null;
    this._stepParity = 0;

    // Optional real weapon audio samples (served from public/audio/)
    this._samples = new Map();
    this._sampleUrls = {
      scope_in: './audio/scope_in.wav',
      sniper_bolt: './audio/sniper_bolt.wav',
      sniper_reload: './audio/sniper_reload.wav',
      rifle_fire: './audio/rifle_fire.mp3',
      awmp_fire: './audio/awmp_fire.mp3',
      m82a1_fire: './audio/m82a1_fire.mp3',
    };
    this._samplesRequested = false;
    this._boltBus = null;
    this._activeBoltSources = [];
  }

  _preloadSamples() {
    if (this._samplesRequested || !this.ctx) return;
    this._samplesRequested = true;
    for (const [key, url] of Object.entries(this._sampleUrls)) {
      fetch(url)
        .then((res) => (res.ok ? res.arrayBuffer() : null))
        .then((buf) => (buf && this.ctx ? this.ctx.decodeAudioData(buf) : null))
        .then((audioBuf) => {
          if (audioBuf) this._samples.set(key, audioBuf);
        })
        .catch(() => {
          // Silently fall back to procedural SFX if sample is unavailable
        });
    }
  }

  stopBoltCycle() {
    if (this._activeBoltSources.length > 0) {
      for (const src of this._activeBoltSources) {
        try {
          src.stop();
          src.disconnect();
        } catch {
          // Already stopped
        }
      }
      this._activeBoltSources.length = 0;
    }
    if (this._boltBus && this.ctx) {
      const bus = this._boltBus;
      this._boltBus = null;
      const now = this.ctx.currentTime;
      try {
        bus.gain.cancelScheduledValues(now);
        bus.gain.setValueAtTime(bus.gain.value, now);
        bus.gain.linearRampToValueAtTime(0.0001, now + 0.012);
        setTimeout(() => {
          try { bus.disconnect(); } catch {}
        }, 30);
      } catch {
        try { bus.disconnect(); } catch {}
      }
    }
  }

  _playSample(key, delaySec = 0, volume = 0.85, playbackRate = 1.0, destination = null, trackList = null) {
    if (!this.ctx || !this.masterGain) return false;
    const buffer = this._samples.get(key);
    if (!buffer) return false;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = playbackRate;
    const gain = this.ctx.createGain();
    gain.gain.value = volume;
    src.connect(gain);
    gain.connect(destination || this.masterGain);
    if (trackList) {
      trackList.push(src);
      src.onended = () => {
        const idx = trackList.indexOf(src);
        if (idx !== -1) trackList.splice(idx, 1);
      };
    }
    src.start(this.ctx.currentTime + Math.max(0, delaySec));
    return true;
  }

  _ensureContext() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      this._preloadSamples();
      return true;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.7;
    this.masterGain.connect(this.ctx.destination);

    // Pre-generate 2 seconds of white noise buffer for footsteps, wind, and shots
    const sampleRate = this.ctx.sampleRate;
    const length = sampleRate * 2;
    this.noiseBuffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this._preloadSamples();
    return true;
  }

  unlock() {
    this._ensureContext();
    if (this.active && !this._windSource) {
      this._startAmbience();
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.7, this.ctx.currentTime, 0.04);
    }
  }

  startAmbience() {
    this.active = true;
    if (!this._ensureContext()) return;
    this._startAmbience();
  }

  _startAmbience() {
    if (!this.ctx || !this.noiseBuffer || this._windSource) return;

    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 340;
    filter.Q.value = 1.4;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.045, now + 0.8);

    // Slow wind gust modulation
    const lfo = this.ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.14;
    const lfoGain = this.ctx.createGain();
    lfoGain.gain.value = 140;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    src.start(now);
    lfo.start(now);

    this._windSource = src;
    this._windFilter = filter;
    this._windGain = gain;
    this._windLfo = lfo;
    this._windLfoGain = lfoGain;

    this._scheduleBirdChirp();
  }

  _scheduleBirdChirp() {
    if (this._birdTimer) clearTimeout(this._birdTimer);
    if (!this.active) return;
    const delay = 4500 + Math.random() * 7500;
    this._birdTimer = setTimeout(() => {
      if (this.active && !this.muted && this.ctx && this.ctx.state === 'running') {
        this._playDistantBird();
      }
      this._scheduleBirdChirp();
    }, delay);
  }

  _playDistantBird() {
    const now = this.ctx.currentTime;
    const chirps = 2 + Math.floor(Math.random() * 2);
    const baseFreq = 2600 + Math.random() * 1100;

    for (let i = 0; i < chirps; i++) {
      const t = now + i * 0.13;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(baseFreq, t);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.32, t + 0.045);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.92, t + 0.095);

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.014, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.11);
    }
  }

  stopAmbience() {
    this.active = false;
    if (this._birdTimer) {
      clearTimeout(this._birdTimer);
      this._birdTimer = null;
    }
    if (this._windSource) {
      try {
        this._windSource.stop();
        this._windLfo?.stop();
      } catch {
        // Ignore already stopped
      }
      this._windSource.disconnect();
      this._windFilter?.disconnect();
      this._windGain?.disconnect();
      this._windLfo?.disconnect();
      this._windLfoGain?.disconnect();
      this._windSource = null;
      this._windFilter = null;
      this._windGain = null;
      this._windLfo = null;
      this._windLfoGain = null;
    }
  }

  playFootstep(isSprinting = false) {
    if (this.muted || !this._ensureContext() || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    this._stepParity = 1 - this._stepParity;

    // Subtle crisp grit/shoe scuff
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = (this._stepParity ? 620 : 540) + (Math.random() - 0.5) * 90;
    filter.Q.value = 1.6;

    const gain = this.ctx.createGain();
    const vol = isSprinting ? 0.14 : 0.085;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    noise.start(now, Math.random() * 1.4, 0.1);

    // Low heel thud
    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isSprinting ? 115 : 92, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.07);
    oscGain.gain.setValueAtTime(isSprinting ? 0.12 : 0.07, now);
    oscGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);

    osc.connect(oscGain);
    oscGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  playJump() {
    if (this.muted || !this._ensureContext() || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(260, now);
    filter.frequency.exponentialRampToValueAtTime(680, now + 0.11);
    filter.Q.value = 1.2;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.08, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    noise.start(now, Math.random(), 0.15);
  }

  playLand(intensity = 0.6) {
    if (this.muted || !this._ensureContext() || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const clamped = Math.min(1.0, Math.max(0.2, intensity));

    // Low impact thump
    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(110 * (0.85 + clamped * 0.3), now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.13);
    oscGain.gain.setValueAtTime(0.2 * clamped, now);
    oscGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
    osc.connect(oscGain);
    oscGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.15);

    // Scuff burst
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 750;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.14 * clamped, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    noise.start(now, Math.random(), 0.14);
  }

  playHandWhoosh(isRight = true) {
    if (this.muted || !this._ensureContext() || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(isRight ? 380 : 300, now);
    filter.frequency.exponentialRampToValueAtTime(isRight ? 920 : 660, now + 0.08);
    filter.frequency.exponentialRampToValueAtTime(220, now + 0.17);
    filter.Q.value = 1.8;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.045);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    noise.start(now, Math.random(), 0.2);
  }

  playShot(weaponType = 'rifle') {
    if (this.muted || !this._ensureContext()) return;
    if (weaponType === 'm200') {
      this._playM200SuppressedShot();
      return;
    }
    const isM82 = weaponType === 'm82a1';
    const isSniper = weaponType === 'sniper' || isM82;

    // Play imported real fire samples (falls back to procedural synth only if unavailable)
    const sampleKey = isM82 ? 'm82a1_fire' : weaponType === 'sniper' ? 'awmp_fire' : 'rifle_fire';
    const sampleVol = isM82 ? 1.0 : weaponType === 'sniper' ? 0.9 : 0.8;
    const pitchJitter = isSniper
      ? 0.98 + Math.random() * 0.04
      : 0.96 + Math.random() * 0.08;
    if (this._playSample(sampleKey, 0, sampleVol, pitchJitter)) {
      return;
    }

    if (!this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // 1. Sharp supersonic crack transient (high-speed bullet leaving muzzle brake)
    const crack = this.ctx.createBufferSource();
    crack.buffer = this.noiseBuffer;
    const crackBp = this.ctx.createBiquadFilter();
    crackBp.type = 'bandpass';
    crackBp.frequency.setValueAtTime(isM82 ? 2050 : isSniper ? 2400 : 2100, now);
    crackBp.frequency.exponentialRampToValueAtTime(isM82 ? 260 : isSniper ? 380 : 520, now + (isM82 ? 0.22 : isSniper ? 0.14 : 0.09));
    crackBp.Q.value = isM82 ? 0.55 : 0.7;

    const crackGain = this.ctx.createGain();
    crackGain.gain.setValueAtTime(isM82 ? 0.85 : isSniper ? 0.52 : 0.34, now);
    crackGain.gain.exponentialRampToValueAtTime(0.0001, now + (isM82 ? 0.34 : isSniper ? 0.22 : 0.12));
    crack.connect(crackBp);
    crackBp.connect(crackGain);
    crackGain.connect(this.masterGain);
    crack.start(now, Math.random(), isM82 ? 0.36 : isSniper ? 0.24 : 0.14);

    // 2. Chamber pressure blast (thick low-mid roar — massive thunderous .50 BMG boom for M82A1)
    const blast = this.ctx.createBufferSource();
    blast.buffer = this.noiseBuffer;
    const blastLp = this.ctx.createBiquadFilter();
    blastLp.type = 'lowpass';
    blastLp.frequency.setValueAtTime(isM82 ? 1150 : isSniper ? 1100 : 1250, now);
    blastLp.frequency.exponentialRampToValueAtTime(isM82 ? 105 : isSniper ? 160 : 280, now + (isM82 ? 0.68 : isSniper ? 0.42 : 0.18));

    const blastGain = this.ctx.createGain();
    blastGain.gain.setValueAtTime(isM82 ? 0.80 : isSniper ? 0.46 : 0.26, now);
    blastGain.gain.exponentialRampToValueAtTime(0.0001, now + (isM82 ? 0.74 : isSniper ? 0.46 : 0.2));
    blast.connect(blastLp);
    blastLp.connect(blastGain);
    blastGain.connect(this.masterGain);
    blast.start(now, Math.random(), isM82 ? 0.76 : isSniper ? 0.48 : 0.22);

    // 3. Sub-bass chest punch + mechanical receiver knock
    const punch = this.ctx.createOscillator();
    const punchGain = this.ctx.createGain();
    punch.type = 'triangle';
    punch.frequency.setValueAtTime(isM82 ? 135 : isSniper ? 175 : 220, now);
    punch.frequency.exponentialRampToValueAtTime(isM82 ? 20 : isSniper ? 28 : 48, now + (isM82 ? 0.42 : isSniper ? 0.28 : 0.1));
    punchGain.gain.setValueAtTime(isM82 ? 0.88 : isSniper ? 0.56 : 0.30, now);
    punchGain.gain.exponentialRampToValueAtTime(0.0001, now + (isM82 ? 0.46 : isSniper ? 0.3 : 0.12));
    punch.connect(punchGain);
    punchGain.connect(this.masterGain);
    punch.start(now);
    punch.stop(now + (isM82 ? 0.48 : isSniper ? 0.32 : 0.13));

    // Mechanical trigger/firing-pin snap on rifle
    if (!isSniper) {
      this._playMetalClick(now + 0.015, 2400, 0.075, 0.025);
    }

    // 4. Outdoor campus canyon echo tail (long booming reflections for M82A1)
    const echoes = isM82
      ? [
          { d: 0.17, v: 0.30, f: 980, dur: 0.42 },
          { d: 0.40, v: 0.22, f: 740, dur: 0.52 },
          { d: 0.70, v: 0.15, f: 560, dur: 0.62 },
          { d: 1.06, v: 0.10, f: 420, dur: 0.72 },
          { d: 1.48, v: 0.06, f: 320, dur: 0.80 },
        ]
      : isSniper
        ? [
            { d: 0.18, v: 0.16, f: 920, dur: 0.34 },
            { d: 0.39, v: 0.10, f: 680, dur: 0.42 },
            { d: 0.65, v: 0.06, f: 500, dur: 0.52 },
          ]
        : [{ d: 0.14, v: 0.07, f: 860, dur: 0.22 }];

    for (const e of echoes) {
      const es = this.ctx.createBufferSource();
      es.buffer = this.noiseBuffer;
      const ef = this.ctx.createBiquadFilter();
      ef.type = 'bandpass';
      ef.frequency.value = e.f;
      ef.Q.value = 0.9;
      const eg = this.ctx.createGain();
      eg.gain.setValueAtTime(0.0001, now + e.d);
      eg.gain.linearRampToValueAtTime(e.v, now + e.d + 0.025);
      eg.gain.exponentialRampToValueAtTime(0.0001, now + e.d + e.dur);
      es.connect(ef);
      ef.connect(eg);
      eg.connect(this.masterGain);
      es.start(now + e.d, Math.random(), e.dur + 0.04);
    }
  }

  /**
   * Realistic multi-layered procedural suppressed .408 CheyTac M200 shot:
   * 1) Titanium baffle pressure thump  2) Suppressed high-pressure gas vent hiss
   * 3) Dry metallic firing-pin/action click  4) Delayed downrange supersonic crack + soft tail
   */
  _playM200SuppressedShot() {
    if (!this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const jitter = 0.97 + Math.random() * 0.06;

    // 1. Tight suppressed baffle pressure punch (deep, controlled, zero open-muzzle boom)
    const thump = this.ctx.createOscillator();
    const thumpGain = this.ctx.createGain();
    thump.type = 'triangle';
    thump.frequency.setValueAtTime(195 * jitter, now);
    thump.frequency.exponentialRampToValueAtTime(48, now + 0.095);
    thumpGain.gain.setValueAtTime(0.46, now);
    thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
    thump.connect(thumpGain);
    thumpGain.connect(this.masterGain);
    thump.start(now);
    thump.stop(now + 0.12);

    // 2. Compressed suppressor gas vent ("pff-thwip" baffle exhaust)
    const vent = this.ctx.createBufferSource();
    vent.buffer = this.noiseBuffer;
    const ventBp = this.ctx.createBiquadFilter();
    ventBp.type = 'bandpass';
    ventBp.frequency.setValueAtTime(1750 * jitter, now);
    ventBp.frequency.exponentialRampToValueAtTime(520, now + 0.11);
    ventBp.Q.value = 1.35;
    const ventGain = this.ctx.createGain();
    ventGain.gain.setValueAtTime(0.0001, now);
    ventGain.gain.linearRampToValueAtTime(0.32, now + 0.006);
    ventGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);
    vent.connect(ventBp);
    ventBp.connect(ventGain);
    ventGain.connect(this.masterGain);
    vent.start(now, Math.random() * 0.8, 0.15);

    // 2b. High-frequency air-puff transient at silencer exit
    const puff = this.ctx.createBufferSource();
    puff.buffer = this.noiseBuffer;
    const puffHp = this.ctx.createBiquadFilter();
    puffHp.type = 'highpass';
    puffHp.frequency.setValueAtTime(3200, now);
    const puffGain = this.ctx.createGain();
    puffGain.gain.setValueAtTime(0.16, now);
    puffGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.048);
    puff.connect(puffHp);
    puffHp.connect(puffGain);
    puffGain.connect(this.masterGain);
    puff.start(now, Math.random() * 0.8, 0.06);

    // 3. Dry mechanical firing-pin strike & receiver lock vibration (audible due to suppressor)
    this._playMetalClick(now + 0.003, 2750 * jitter, 0.11, 0.022);
    this._playMetalClick(now + 0.012, 1380 * jitter, 0.075, 0.026);

    // 4. Delayed downrange supersonic .408 ballistic crack + subdued campus reflection
    const crackTime = now + 0.052;
    const crack = this.ctx.createBufferSource();
    crack.buffer = this.noiseBuffer;
    const crackBp = this.ctx.createBiquadFilter();
    crackBp.type = 'bandpass';
    crackBp.frequency.setValueAtTime(2450 * jitter, crackTime);
    crackBp.frequency.exponentialRampToValueAtTime(780, crackTime + 0.085);
    crackBp.Q.value = 1.1;
    const crackGain = this.ctx.createGain();
    crackGain.gain.setValueAtTime(0.0001, crackTime);
    crackGain.gain.linearRampToValueAtTime(0.15, crackTime + 0.008);
    crackGain.gain.exponentialRampToValueAtTime(0.0001, crackTime + 0.11);
    crack.connect(crackBp);
    crackBp.connect(crackGain);
    crackGain.connect(this.masterGain);
    crack.start(crackTime, Math.random() * 0.8, 0.13);

    // Soft muted outdoor echo tail (much quieter than unsuppressed rifles)
    const echoTime = now + 0.19;
    const echo = this.ctx.createBufferSource();
    echo.buffer = this.noiseBuffer;
    const echoLp = this.ctx.createBiquadFilter();
    echoLp.type = 'bandpass';
    echoLp.frequency.value = 640;
    echoLp.Q.value = 1.2;
    const echoGain = this.ctx.createGain();
    echoGain.gain.setValueAtTime(0.0001, echoTime);
    echoGain.gain.linearRampToValueAtTime(0.052, echoTime + 0.025);
    echoGain.gain.exponentialRampToValueAtTime(0.0001, echoTime + 0.28);
    echo.connect(echoLp);
    echoLp.connect(echoGain);
    echoGain.connect(this.masterGain);
    echo.start(echoTime, Math.random() * 0.8, 0.30);
  }

  /**
   * 4-stage metallic sniper bolt cycle: unlock -> slide back -> push forward -> lock down
   */
  playBoltCycle(delaySec = 0, weaponType = 'sniper') {
    if (this.muted || !this._ensureContext() || !this.noiseBuffer) return;
    // Always cancel any prior in-flight bolt-crack sound so fast weapon switches never overlap
    this.stopBoltCycle();
    const boltBus = this.ctx.createGain();
    boltBus.gain.value = 1.0;
    boltBus.connect(this.masterGain);
    this._boltBus = boltBus;

    const rate = weaponType === 'm200' ? 0.94 : 1.0;
    if (this._playSample('sniper_bolt', delaySec, 0.9, rate, boltBus, this._activeBoltSources)) return;
    const t0 = this.ctx.currentTime + delaySec;
    const prevMaster = this.masterGain;
    this.masterGain = boltBus;
    try {
      if (weaponType === 'm200') {
        // Heavy precision .408 CheyTac bolt crack & cycling
        // 1. Crisp bolt handle lift & locking-lug crack
        this._playMetalClick(t0 + 0.02, 2320, 0.13, 0.032);
        this._playMetalClick(t0 + 0.045, 1180, 0.11, 0.042);
        // 2. Long steel bolt draw-back + hard stop + brass casing eject ping
        this._playMetalScrape(t0 + 0.14, 1780, 1020, 0.21, 0.095);
        this._playMetalClick(t0 + 0.35, 960, 0.10, 0.036);
        const ping = this.ctx.createOscillator();
        const pingGain = this.ctx.createGain();
        ping.type = 'sine';
        ping.frequency.setValueAtTime(4150, t0 + 0.37);
        ping.frequency.exponentialRampToValueAtTime(3480, t0 + 0.44);
        pingGain.gain.setValueAtTime(0.045, t0 + 0.37);
        pingGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.45);
        ping.connect(pingGain);
        pingGain.connect(boltBus);
        ping.start(t0 + 0.37);
        ping.stop(t0 + 0.46);
        // 3. Push heavy bolt forward to feed next .408 round
        this._playMetalScrape(t0 + 0.47, 1140, 1980, 0.19, 0.095);
        this._playMetalClick(t0 + 0.63, 2550, 0.075, 0.025);
        // 4. Solid bolt-handle lock-down snap + receiver thud
        this._playMetalClick(t0 + 0.69, 1920, 0.135, 0.044);
        this._playLowThud(t0 + 0.69, 145, 0.115, 0.07);
        return;
      }

      // 1. Lift/unlock clack
      this._playMetalClick(t0 + 0.06, 1520, 0.10, 0.04);
      // 2. Pull steel bolt back (metallic slide scrape)
      this._playMetalScrape(t0 + 0.18, 1950, 1280, 0.16, 0.085);
      this._playMetalClick(t0 + 0.34, 1180, 0.08, 0.03);
      // 3. Push bolt forward to chamber fresh round
      this._playMetalScrape(t0 + 0.42, 1340, 2100, 0.15, 0.09);
      // 4. Lock bolt handle down with crisp snap
      this._playMetalClick(t0 + 0.59, 1780, 0.12, 0.042);
      this._playLowThud(t0 + 0.59, 165, 0.09, 0.06);
    } finally {
      this.masterGain = prevMaster;
    }
  }

  playScopeToggle(zoomIn = true) {
    if (this.muted || !this._ensureContext()) return;
    if (this._playSample('scope_in', 0, zoomIn ? 0.65 : 0.45, zoomIn ? 1.0 : 0.86)) return;
    const now = this.ctx.currentTime;
    this._playMetalClick(now, zoomIn ? 1480 : 1080, 0.065, 0.035);
    this._playMetalScrape(now + 0.01, zoomIn ? 620 : 880, zoomIn ? 940 : 520, 0.09, 0.035);
  }

  playEmptyClick() {
    if (this.muted || !this._ensureContext()) return;
    this._playMetalClick(this.ctx.currentTime, 2250, 0.085, 0.03);
  }

  playHitmarker(isHeadshot = false, isKill = false) {
    if (this.muted || !this._ensureContext()) return;
    const now = this.ctx.currentTime;
    // Crisp CODM-style hit tick
    this._playMetalClick(now, isHeadshot ? 2900 : 1950, isHeadshot ? 0.14 : 0.095, 0.028);
    if (isHeadshot) {
      // Bright metallic headshot ding
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1680, now + 0.015);
      osc.frequency.exponentialRampToValueAtTime(1240, now + 0.18);
      gain.gain.setValueAtTime(0.14, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now + 0.015);
      osc.stop(now + 0.21);
    }
    if (isKill) {
      this._playLowThud(now + 0.03, 210, 0.12, 0.09);
    }
  }

  playReload(weaponType = 'rifle') {
    if (this.muted || !this._ensureContext() || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    if (weaponType === 'm200') {
      // Realistic procedural CheyTac M200 reload: mag release -> pull -> seat slap -> bolt rack
      this._playMetalClick(now + 0.22, 1620, 0.12, 0.036);
      this._playMetalScrape(now + 0.32, 1320, 620, 0.22, 0.075);
      this._playLowThud(now + 0.52, 115, 0.07, 0.06);
      // Fresh 7-round .408 box magazine insertion & firm palm slap
      this._playMetalScrape(now + 0.96, 680, 1480, 0.19, 0.085);
      this._playLowThud(now + 1.16, 132, 0.20, 0.095);
      this._playMetalClick(now + 1.17, 1840, 0.13, 0.038);
      this._playMetalClick(now + 1.22, 2120, 0.10, 0.03);
      // Deliberate M200 bolt cycle to chamber round
      this.playBoltCycle(1.56, 'm200');
      return;
    }
    const isSniper = weaponType === 'sniper' || weaponType === 'm82a1';

    if (isSniper) {
      if (this._playSample('sniper_reload', 0, 0.92)) {
        // Use AWMP reload + bolt-crank sample for both AWMP and M82A1
        this.playBoltCycle(1.42);
        return;
      }
      // Fallback procedural AWMP reload timed to FPPViewmodel.js phases
      this._playMetalClick(now + 0.30, 1480, 0.11, 0.04);
      this._playMetalScrape(now + 0.42, 1200, 680, 0.18, 0.065);
      this._playMetalScrape(now + 1.06, 720, 1380, 0.15, 0.075);
      this._playLowThud(now + 1.24, 150, 0.18, 0.085);
      this._playMetalClick(now + 1.26, 1680, 0.13, 0.045);
      this.playBoltCycle(1.42);
    } else {
      this._playMetalClick(now + 0.16, 1360, 0.095, 0.038);
      this._playMetalScrape(now + 0.26, 1100, 680, 0.14, 0.055);
      this._playLowThud(now + 0.88, 165, 0.15, 0.07);
      this._playMetalClick(now + 0.92, 1580, 0.12, 0.04);
      this._playMetalScrape(now + 1.18, 1400, 2150, 0.14, 0.075);
      this._playMetalClick(now + 1.34, 2020, 0.11, 0.038);
    }
  }

  _playMetalScrape(startTime, fStart, fEnd, dur, vol) {
    if (!this.ctx || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(fStart, startTime);
    bp.frequency.exponentialRampToValueAtTime(fEnd, startTime + dur);
    bp.Q.value = 3.2;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(vol, startTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(this.masterGain);
    src.start(startTime, Math.random(), dur + 0.03);
  }

  _playLowThud(startTime, freq, vol, dur = 0.08) {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, startTime);
    osc.frequency.exponentialRampToValueAtTime(42, startTime + dur);
    gain.gain.setValueAtTime(vol, startTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + dur + 0.01);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(startTime);
    osc.stop(startTime + dur + 0.02);
  }

  _playMetalClick(startTime, freq, vol, dur = 0.045) {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(freq, startTime);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.48, startTime + dur * 0.85);

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = freq;
    bp.Q.value = 3.2;

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(vol, startTime + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

    osc.connect(bp);
    bp.connect(gain);
    gain.connect(this.masterGain);
    osc.start(startTime);
    osc.stop(startTime + dur + 0.01);
  }

  playMeleeSwing(heavy = false) {
    if (this.muted || !this._ensureContext() || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const dur = heavy ? 0.22 : 0.14;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(heavy ? 620 : 980, now);
    bp.frequency.exponentialRampToValueAtTime(heavy ? 180 : 320, now + dur);
    bp.Q.value = 1.8;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(heavy ? 0.28 : 0.2, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(this.masterGain);
    src.start(now, Math.random() * 0.5, dur + 0.02);

    // Subtle steel blade shimmer
    this._playMetalClick(now + 0.015, heavy ? 2200 : 2850, 0.045, 0.035);
  }

  playMeleeHit(isNpc = false) {
    if (this.muted || !this._ensureContext()) return;
    const now = this.ctx.currentTime;
    if (isNpc) {
      this._playLowThud(now, 140, 0.24, 0.09);
      this._playMetalClick(now + 0.01, 1650, 0.09, 0.035);
    } else {
      // Spark/scrape on concrete or wall
      this._playMetalClick(now, 2600, 0.12, 0.04);
      this._playMetalScrape(now, 1800, 900, 0.09, 0.07);
    }
  }

  playGrenadePin() {
    if (this.muted || !this._ensureContext()) return;
    const now = this.ctx.currentTime;
    this._playMetalClick(now, 2450, 0.11, 0.035);
    this._playMetalScrape(now + 0.03, 2100, 3200, 0.08, 0.06);
    this._playMetalClick(now + 0.11, 3100, 0.12, 0.03);
  }

  playGrenadeThrow() {
    if (this.muted || !this._ensureContext() || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(520, now);
    bp.frequency.exponentialRampToValueAtTime(190, now + 0.18);
    bp.Q.value = 1.4;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.035);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(this.masterGain);
    src.start(now, Math.random() * 0.4, 0.2);
  }

  playGrenadeBounce(speed = 4) {
    if (this.muted || !this._ensureContext()) return;
    const now = this.ctx.currentTime;
    const vol = Math.min(0.16, Math.max(0.025, speed * 0.018));
    this._playMetalClick(now, 1450 + Math.random() * 350, vol, 0.035);
    this._playLowThud(now, 190, vol * 0.65, 0.05);
  }

  playExplosion(distance = 12) {
    if (this.muted || !this._ensureContext() || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const atten = Math.max(0.22, Math.min(1.0, 1.0 - (distance - 6) / 75));

    // 1) Deep sub-bass concussive thump
    const subOsc = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(115, now);
    subOsc.frequency.exponentialRampToValueAtTime(24, now + 0.55);
    subGain.gain.setValueAtTime(0.68 * atten, now);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.72);
    subOsc.connect(subGain);
    subGain.connect(this.masterGain);
    subOsc.start(now);
    subOsc.stop(now + 0.75);

    // 2) Wideband blast crack + rolling roar
    const blastSrc = this.ctx.createBufferSource();
    blastSrc.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2800 * atten + 600, now);
    lp.frequency.exponentialRampToValueAtTime(160, now + 1.35);
    const blastGain = this.ctx.createGain();
    blastGain.gain.setValueAtTime(0.001, now);
    blastGain.gain.linearRampToValueAtTime(0.75 * atten, now + 0.015);
    blastGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.45);
    blastSrc.connect(lp);
    lp.connect(blastGain);
    blastGain.connect(this.masterGain);
    blastSrc.start(now, 0, 1.5);

    // 3) Campus courtyard delayed echo rumble
    const echoSrc = this.ctx.createBufferSource();
    echoSrc.buffer = this.noiseBuffer;
    const echoLp = this.ctx.createBiquadFilter();
    echoLp.type = 'bandpass';
    echoLp.frequency.setValueAtTime(360, now + 0.24);
    echoLp.Q.value = 0.9;
    const echoGain = this.ctx.createGain();
    echoGain.gain.setValueAtTime(0.0001, now + 0.24);
    echoGain.gain.linearRampToValueAtTime(0.26 * atten, now + 0.34);
    echoGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.75);
    echoSrc.connect(echoLp);
    echoLp.connect(echoGain);
    echoGain.connect(this.masterGain);
    echoSrc.start(now + 0.24, 0.2, 1.55);
  }

  playHolster() {
    if (this.muted || !this._ensureContext() || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(680, now);
    bp.frequency.exponentialRampToValueAtTime(240, now + 0.14);
    bp.Q.value = 1.2;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);
    src.connect(bp);
    bp.connect(gain);
    gain.connect(this.masterGain);
    src.start(now, Math.random() * 0.4, 0.17);
  }

  playEquip(mode = 'rifle') {
    if (this.muted || !this._ensureContext() || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Cloth/gear draw rustle
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(340, now);
    bp.frequency.exponentialRampToValueAtTime(980, now + 0.16);
    bp.Q.value = 1.1;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.12, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);
    src.connect(bp);
    bp.connect(gain);
    gain.connect(this.masterGain);
    src.start(now, Math.random() * 0.4, 0.21);

    if (mode === 'melee') {
      // Crisp metallic blade unsheathe ring
      this._playMetalScrape(now + 0.03, 1850, 3600, 0.15, 0.085);
      this._playMetalClick(now + 0.16, 3100, 0.075, 0.03);
    } else if (mode === 'grenade') {
      // Pouch snap + metallic spoon clink
      this._playMetalClick(now + 0.08, 1720, 0.07, 0.03);
      this._playLowThud(now + 0.12, 165, 0.08, 0.06);
    } else if (mode === 'sniper' || mode === 'm82a1' || mode === 'm200') {
      // Heavy rifle shoulder settle + metallic receiver clack (muted precision click for suppressed M200)
      const isM82 = mode === 'm82a1';
      const isM200 = mode === 'm200';
      this._playLowThud(now + 0.12, isM82 ? 98 : isM200 ? 112 : 120, isM82 ? 0.18 : 0.14, isM82 ? 0.13 : 0.10);
      this._playMetalClick(now + 0.22, isM82 ? 1120 : isM200 ? 1540 : 1320, isM82 ? 0.12 : 0.095, 0.042);
      this._playMetalClick(now + 0.36, isM82 ? 1520 : isM200 ? 2080 : 1780, isM82 ? 0.10 : 0.08, 0.036);
    } else if (mode === 'rifle') {
      // Crisp tactical carbine ready click
      this._playLowThud(now + 0.08, 155, 0.10, 0.07);
      this._playMetalClick(now + 0.16, 1950, 0.095, 0.035);
    }
  }

  playPlayerHurt(intensity = 1.0) {
    if (this.muted || !this._ensureContext() || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const v = Math.min(1.2, Math.max(0.4, intensity));
    // Heavy dull impact thud
    this._playLowThud(now, 105, 0.34 * v, 0.18);
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(520, now);
    lp.frequency.exponentialRampToValueAtTime(140, now + 0.16);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.24 * v, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    src.connect(lp);
    lp.connect(gain);
    gain.connect(this.masterGain);
    src.start(now, Math.random() * 0.4, 0.2);
  }

  playZombieAttack(distance = 2.0) {
    if (this.muted || !this._ensureContext() || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const atten = Math.max(0.2, Math.min(1.0, 1.0 - (distance - 2) / 22));
    // Guttural low sawtooth growl + swipe noise
    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(145 + Math.random() * 25, now);
    osc.frequency.exponentialRampToValueAtTime(72, now + 0.26);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 460;
    oscGain.gain.setValueAtTime(0.001, now);
    oscGain.gain.linearRampToValueAtTime(0.18 * atten, now + 0.04);
    oscGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    osc.connect(lp);
    lp.connect(oscGain);
    oscGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.3);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1100, now);
    bp.frequency.exponentialRampToValueAtTime(340, now + 0.14);
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime(0.16 * atten, now + 0.02);
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    src.connect(bp);
    bp.connect(nGain);
    nGain.connect(this.masterGain);
    src.start(now, Math.random() * 0.4, 0.18);
  }

  playNpcShot(weaponType = 'rifle', distance = 20) {
    if (this.muted || !this._ensureContext() || !this.noiseBuffer) return;
    if (distance > 110) return;
    const now = this.ctx.currentTime;
    const atten = Math.max(0.05, Math.min(0.65, 0.7 / (1 + distance * 0.065)));
    const isSniper = weaponType === 'sniper';
    const isShotgun = weaponType === 'shotgun';

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(isSniper ? 1600 : isShotgun ? 950 : 1850, now);
    bp.frequency.exponentialRampToValueAtTime(isSniper ? 260 : 420, now + (isSniper ? 0.22 : 0.11));
    bp.Q.value = 0.8;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime((isSniper ? 0.55 : isShotgun ? 0.48 : 0.34) * atten, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + (isSniper ? 0.26 : isShotgun ? 0.18 : 0.13));

    src.connect(bp);
    bp.connect(gain);
    gain.connect(this.masterGain);
    src.start(now, Math.random() * 0.5, isSniper ? 0.28 : 0.2);

    if (isSniper || isShotgun) {
      this._playLowThud(now, isSniper ? 130 : 150, 0.28 * atten, isSniper ? 0.2 : 0.14);
    }
  }

  playWaveStart() {
    if (this.muted || !this._ensureContext()) return;
    const now = this.ctx.currentTime;
    const freqs = [220, 277.18, 329.63];
    for (let i = 0; i < freqs.length; i++) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.11;
      osc.frequency.setValueAtTime(freqs[i], t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.11, t + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.4);
    }
  }

  dispose() {
    this.stopAmbience();
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
