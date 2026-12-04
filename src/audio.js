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

// Voice priorities: 3 = intro / victory / game over / story, 2 = distress / dilemma / rescue,
// 1 = fuel and clockwork nags. A line is never stopped by another line: higher priority
// only jumps the queue. Queued lines expire if they would arrive too late to make sense.
export const PRIORITY = { NAG: 1, DISTRESS: 2, STORY: 3 };
const MAX_WAIT_MS = { 1: 3500, 2: 14000, 3: 20000 };
const QUEUE_LIMIT = 6;
const LINE_GAP_MS = 220;
const SUBTITLE_TAIL_MS = 1100;

export class StormAudio {
  constructor(onSubtitle) {
    this.ctx = null;
    this.master = null;
    this.radioFilter = null;
    this.buffers = new Map();
    this.muted = false;
    this.stormNodes = [];
    this.lastPlayed = new Map();
    this.onSubtitle = onSubtitle;
    this.subtitleTimer = null;
    this.loadingPromise = null;
    this.current = null;      // { id, priority, source?, timer?, startedAt }
    this.queue = [];
    this.gapTimer = null;
    this.history = [];        // diagnostics for automated QA
  }

  async init() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.92;
      this.master.connect(this.ctx.destination);

      // Maritime VHF radio band-pass chain for captain calls (420-2700 Hz)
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
        // Graceful fallback if offline or audio is unavailable: subtitles still run on timers
      }
    }));
  }

  setMuted(m) {
    this.muted = m;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(m ? 0 : 0.92, this.ctx.currentTime, 0.05);
    }
  }

  pause() { if (this.ctx && this.ctx.state === 'running') this.ctx.suspend(); }
  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); }

  // Storm bed: the 6 s ElevenLabs stem layered with a detuned copy (7.6 s period) and a
  // 32 s procedural gust bed, so the combined texture does not audibly repeat for minutes.
  startStormBed() {
    if (!this.ctx || this.stormNodes.length) return;
    const buf = this.buffers.get('sfx_storm_loop');
    const bus = this.ctx.createGain();
    bus.gain.value = 1;
    bus.connect(this.master);

    if (buf) {
      [[1.0, 0.2, 0], [0.79, 0.12, 2.7]].forEach(([rate, vol, offset]) => {
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        src.playbackRate.value = rate;
        const g = this.ctx.createGain();
        g.gain.value = vol;
        src.connect(g);
        g.connect(bus);
        src.start(0, offset % buf.duration);
        this.stormNodes.push(src);
      });
    }

    const sr = this.ctx.sampleRate;
    const len = Math.floor(sr * 32);
    const gust = this.ctx.createBuffer(1, len, sr);
    const d = gust.getChannelData(0);
    let b = 0;
    for (let i = 0; i < len; i++) {
      b = (b + 0.02 * (Math.random() * 2 - 1)) / 1.02; // brown noise
      const tt = i / sr;
      // Slow gust envelope; integer cycles over 32 s so the loop seam is continuous
      const env = 0.55 + 0.25 * Math.sin(tt * Math.PI * 2 / 32 * 3)
        + 0.2 * Math.sin(tt * Math.PI * 2 / 32 * 7 + 1.3);
      d[i] = b * 3.2 * env;
    }
    const fadeN = Math.floor(sr * 0.5);
    for (let i = 0; i < fadeN; i++) {
      const k = i / fadeN;
      d[len - fadeN + i] = d[len - fadeN + i] * (1 - k) + d[i] * k;
    }
    const gsrc = this.ctx.createBufferSource();
    gsrc.buffer = gust;
    gsrc.loop = true;
    gsrc.loopStart = fadeN / sr;
    gsrc.loopEnd = len / sr;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    const gg = this.ctx.createGain();
    gg.gain.value = 0.16;
    gsrc.connect(lp);
    lp.connect(gg);
    gg.connect(bus);
    gsrc.start(0);
    this.stormNodes.push(gsrc);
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

  // Backwards-compatible voiced line using the transcript table.
  playVoice(key, isCaptain = false, cooldownMs = 2800, priority = PRIORITY.NAG, opts = {}) {
    const sub = TRANSCRIPTS[key] || ['', ''];
    return this.say({
      id: opts.id || key,
      key,
      speaker: opts.speaker || sub[0],
      text: opts.text || sub[1],
      captain: isCaptain,
      priority,
      cooldownMs,
      keep: !!opts.keep,
    });
  }

  // Subtitle-only radio line that shares the same queue as voiced lines.
  // Used for every ad-hoc message so nothing writes to the subtitle strip directly.
  subtitle(speaker, text, { captain = false, priority = PRIORITY.DISTRESS, id = null, cooldownMs = 0, durationMs = 5000, keep = false } = {}) {
    return this.say({ id: id || `sub:${speaker}:${text}`, key: null, speaker, text, captain, priority, cooldownMs, durationMs, keep });
  }

  say(line) {
    const now = performance.now();
    if (line.cooldownMs && now - (this.lastPlayed.get(line.id) || -1e9) < line.cooldownMs) return false;
    this.lastPlayed.set(line.id, now);
    line.queuedAt = now;
    if (this.queue.some(q => q.id === line.id) || (this.current && this.current.id === line.id)) return false;

    if (!this.current && !this.gapTimer) {
      this._start(line);
      return true;
    }
    // Drop lines that are already too stale to play, then enforce the queue limit by
    // evicting the lowest-priority, oldest entry (fresh distress calls must survive).
    this.queue = this.queue.filter(q => now - q.queuedAt <= (MAX_WAIT_MS[q.priority] || 6000));
    this.queue.push(line);
    while (this.queue.length > QUEUE_LIMIT) {
      let victim = 0;
      for (let i = 1; i < this.queue.length; i++) {
        const q = this.queue[i], v = this.queue[victim];
        // Evict lowest priority first; within a priority, chatter before Maydays, then oldest.
        const rank = (x) => x.priority * 2 + (x.keep ? 1 : 0);
        if (rank(q) < rank(v) || (rank(q) === rank(v) && q.queuedAt < v.queuedAt)) victim = i;
      }
      this.queue.splice(victim, 1);
    }
    // Highest priority first, FIFO within a priority
    this.queue.sort((a, b) => (b.priority - a.priority) || (a.queuedAt - b.queuedAt));
    return this.queue.includes(line);
  }

  // Drop queued lines matching a predicate (e.g. a plea from a ship that has since sunk).
  dropWhere(fn) {
    this.queue = this.queue.filter(q => !fn(q));
  }

  // Drop queued lines below a priority (e.g. nags once the ending starts). Never stops the current line.
  flushBelow(priority) {
    this.queue = this.queue.filter(q => q.priority >= priority);
  }

  // Hard stop, only used when the player leaves the game for the title screen.
  stopAll() {
    this.queue = [];
    clearTimeout(this.gapTimer);
    this.gapTimer = null;
    if (this.current) {
      const c = this.current;
      this.current = null;
      clearTimeout(c.timer);
      if (c.source) {
        c.source.onended = null;
        try { c.source.stop(); } catch {}
      }
    }
    clearTimeout(this.subtitleTimer);
    if (this.onSubtitle) this.onSubtitle(null);
  }

  get busy() { return !!this.current || this.queue.length > 0; }

  _start(line) {
    const buf = line.key && this.ctx ? this.buffers.get(line.key) : null;
    const current = { id: line.id, priority: line.priority, startedAt: performance.now(), speaker: line.speaker, text: line.text };
    this.current = current;
    this.history.push({ id: line.id, priority: line.priority, t: Math.round(current.startedAt) });
    if (this.history.length > 80) this.history.shift();

    clearTimeout(this.subtitleTimer);
    if (this.onSubtitle) this.onSubtitle(line.speaker, line.text, line.captain);

    const done = () => {
      if (this.current !== current) return;
      this.current = null;
      clearTimeout(this.subtitleTimer);
      this.subtitleTimer = setTimeout(() => { if (!this.current && this.onSubtitle) this.onSubtitle(null); }, SUBTITLE_TAIL_MS);
      this.gapTimer = setTimeout(() => { this.gapTimer = null; this._next(); }, LINE_GAP_MS);
    };

    if (buf) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const g = this.ctx.createGain();
      g.gain.value = line.captain ? 0.92 : 0.98;
      src.connect(g);
      g.connect(line.captain ? this.radioFilter : this.master);
      src.onended = done;
      current.source = src;
      src.start(0);
    } else {
      // Subtitle-only line (or audio unavailable): hold for a reading-time estimate.
      const ms = line.durationMs || Math.max(3000, Math.min(7000, line.text.length * 60));
      current.timer = setTimeout(done, ms);
    }
  }

  _next() {
    const now = performance.now();
    while (this.queue.length) {
      const line = this.queue.shift();
      if (now - line.queuedAt <= (MAX_WAIT_MS[line.priority] || 6000)) {
        this._start(line);
        return;
      }
    }
  }
}
