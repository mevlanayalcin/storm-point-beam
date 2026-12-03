// ElevenLabs Interactive Voice & SFX Audio Manager
// Uses 17 genuine ElevenLabs TTS & Sound Generation v2 MP3 stems with WebAudio radio bandpass filtering

const AUDIO_FILES = {
  henrik_intro: './audio/henrik_intro.mp3',
  henrik_locked: './audio/henrik_locked.mp3',
  henrik_saved: './audio/henrik_saved.mp3',
  henrik_fuel_low: './audio/henrik_fuel_low.mp3',
  henrik_gear_low: './audio/henrik_gear_low.mp3',
  henrik_victory: './audio/henrik_victory.mp3',
  henrik_gameover: './audio/henrik_gameover.mp3',
  cap_distress_1: './audio/cap_distress_1.mp3',
  cap_distress_2: './audio/cap_distress_2.mp3',
  cap_distress_3: './audio/cap_distress_3.mp3',
  cap_thanks: './audio/cap_thanks.mp3',
  sfx_foghorn: './audio/sfx_foghorn.mp3',
  sfx_clockwork: './audio/sfx_clockwork.mp3',
  sfx_kerosene: './audio/sfx_kerosene.mp3',
  sfx_harbor_bell: './audio/sfx_harbor_bell.mp3',
  sfx_storm_loop: './audio/sfx_storm_loop.mp3',
  sfx_beam_lock: './audio/sfx_beam_lock.mp3',
};

export const TRANSCRIPTS = {
  henrik_intro: ['HENRIK · LANTERN ROOM', 'Solar flare killed every GPS on the coast. Keep the kerosene burning, wind the clockwork, and hold the beam on every ship until they clear the shoals.'],
  henrik_locked: ['HENRIK · LANTERN ROOM', 'Got them in the beam. Steady now — bring her starboard toward the channel buoys.'],
  henrik_saved: ['HENRIK · LANTERN ROOM', 'She cleared the headland. Safe water ahead.'],
  henrik_fuel_low: ['HENRIK · LANTERN ROOM', "Flame's guttering! Pump the kerosene before we go dark!"],
  henrik_gear_low: ['HENRIK · LANTERN ROOM', "Clockwork's stalling — wind the brass weights!"],
  henrik_victory: ['HENRIK · LANTERN ROOM', 'Dawn over Storm Point. Every soul made harbor. Fire, brass, and glass held the night.'],
  henrik_gameover: ['HENRIK · LANTERN ROOM', 'The beam went dark on the shoals. Relight the lamp and take the watch again.'],
  cap_distress_1: ['VHF CH 16 · TRAWLER BOREALIS', 'Mayday, Storm Point! Trawler Borealis — radar and compass are dead! Give us your beam!'],
  cap_distress_2: ['VHF CH 16 · M/V NORDKAPP', "Storm Point Light, Nordkapp off the black reef! Blind in thirty-foot swells — light the channel!"],
  cap_distress_3: ['VHF CH 16 · R/V SKAGERRAK', 'Mayday! Vessel Skagerrak losing steerage in the solar surge! Hold your light on our bow!'],
  cap_thanks: ['VHF CH 16 · BRIDGE RESPONSE', 'We see the golden beam! Coming hard to starboard — thank you, Storm Point!'],
};

export class StormAudio {
  constructor(onSubtitle) {
    this.ctx = null;
    this.master = null;
    this.radioFilter = null;
    this.buffers = new Map();
    this.muted = false;
    this.stormSource = null;
    this.voiceSource = null;
    this.lastPlayed = new Map();
    this.onSubtitle = onSubtitle;
    this.subtitleTimer = null;
    this.loadingPromise = null;
  }

  async init() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.92;
      this.master.connect(this.ctx.destination);

      // Authentic maritime VHF radio bandpass chain for captain distress calls
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 420;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 2700;
      const gain = this.ctx.createGain();
      gain.gain.value = 1.15;
      hp.connect(lp);
      lp.connect(gain);
      gain.connect(this.master);
      this.radioFilter = hp;
    }
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    if (!this.loadingPromise) {
      this.loadingPromise = this._preloadAll();
    }
    await this.loadingPromise;
  }

  async _preloadAll() {
    const entries = Object.entries(AUDIO_FILES);
    await Promise.all(entries.map(async ([key, url]) => {
      try {
        const res = await fetch(url);
        if (!res.ok) return;
        const arr = await res.arrayBuffer();
        const buf = await this.ctx.decodeAudioData(arr);
        this.buffers.set(key, buf);
      } catch {
        // Silent graceful fallback if offline or headless audio disabled
      }
    }));
  }

  setMuted(m) {
    this.muted = m;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(m ? 0 : 0.92, this.ctx.currentTime, 0.05);
    }
  }

  startStormBed() {
    if (!this.ctx || this.stormSource) return;
    const buf = this.buffers.get('sfx_storm_loop');
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const g = this.ctx.createGain();
    g.gain.value = 0.24;
    src.connect(g);
    g.connect(this.master);
    src.start(0);
    this.stormSource = src;
  }

  playSFX(key, volume = 0.7, cooldownMs = 250) {
    const now = performance.now();
    if (now - (this.lastPlayed.get(key) || 0) < cooldownMs) return;
    this.lastPlayed.set(key, now);
    if (!this.ctx) return;
    const buf = this.buffers.get(key);
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const g = this.ctx.createGain();
    g.gain.value = volume;
    src.connect(g);
    g.connect(this.master);
    src.start(0);
  }

  playVoice(key, isCaptain = false, cooldownMs = 2800) {
    const now = performance.now();
    if (now - (this.lastPlayed.get(key) || 0) < cooldownMs) return;
    this.lastPlayed.set(key, now);

    // Always display accessible English subtitle even if muted
    const sub = TRANSCRIPTS[key];
    if (sub && this.onSubtitle) {
      this.onSubtitle(sub[0], sub[1], isCaptain);
      clearTimeout(this.subtitleTimer);
      this.subtitleTimer = setTimeout(() => this.onSubtitle(null), 5800);
    }

    if (!this.ctx) return;
    const buf = this.buffers.get(key);
    if (!buf) return;
    if (this.voiceSource) {
      try { this.voiceSource.stop(); } catch {}
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const g = this.ctx.createGain();
    g.gain.value = isCaptain ? 0.92 : 0.98;
    src.connect(g);
    g.connect(isCaptain ? this.radioFilter : this.master);
    src.start(0);
    this.voiceSource = src;
  }
}
