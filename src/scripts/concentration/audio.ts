/**
 * Moteur audio de concentration : ambiances enregistrées (Web Audio API)
 * avec repli procédural, plus bruits et fréquences synthétisés.
 */
import { url } from '../../utils/url';

export type TrackId =
  | 'rain'
  | 'fire'
  | 'wind'
  | 'waves'
  | 'brown'
  | 'pink'
  | 'white'
  | 'cafe'
  | 'gamma40'
  | 'tone432'
  | 'tone528'
  | 'alpha10'
  | 'theta6';

export type TrackGroup = 'nature' | 'bruit' | 'frequence';

export interface TrackDef {
  id: TrackId;
  label: string;
  hint: string;
  group: TrackGroup;
  /** volume relatif par défaut du moteur (0-1) */
  trim: number;
  /** chemin du fichier audio enregistré (dans public/) */
  sample?: string;
}

export const TRACKS: TrackDef[] = [
  { id: 'rain', label: 'Pluie douce', hint: 'averses fines & gouttes', group: 'nature', trim: 0.9, sample: '/concentration/audio/rain.mp3' },
  { id: 'fire', label: 'Feu de cheminée', hint: 'crépitements & chaleur', group: 'nature', trim: 0.85, sample: '/concentration/audio/fire.mp3' },
  { id: 'wind', label: 'Vent en forêt', hint: 'feuilles & souffle', group: 'nature', trim: 0.8, sample: '/concentration/audio/wind.mp3' },
  { id: 'waves', label: 'Vagues', hint: 'ressac lent', group: 'nature', trim: 0.9, sample: '/concentration/audio/waves.mp3' },
  { id: 'cafe', label: 'Café / bibliothèque', hint: 'rumeur feutrée', group: 'nature', trim: 0.7, sample: '/concentration/audio/cafe.mp3' },
  { id: 'brown', label: 'Bruit brun', hint: 'grave, enveloppant', group: 'bruit', trim: 0.75 },
  { id: 'pink', label: 'Bruit rose', hint: 'équilibré, doux', group: 'bruit', trim: 0.55 },
  { id: 'white', label: 'Bruit blanc', hint: 'masque les distractions', group: 'bruit', trim: 0.4 },
  { id: 'gamma40', label: '40 Hz — Gamma', hint: 'concentration intense', group: 'frequence', trim: 0.55 },
  { id: 'tone432', label: '432 Hz', hint: 'accordage apaisant', group: 'frequence', trim: 0.5 },
  { id: 'tone528', label: '528 Hz', hint: 'clarté (solfège)', group: 'frequence', trim: 0.5 },
  { id: 'alpha10', label: 'Alpha 10 Hz', hint: 'battement binaural — flow', group: 'frequence', trim: 0.55 },
  { id: 'theta6', label: 'Thêta 6 Hz', hint: 'battement binaural — créativité', group: 'frequence', trim: 0.55 },
];

export interface MixPreset {
  id: string;
  label: string;
  volumes: Partial<Record<TrackId, number>>;
}

export const PRESETS: MixPreset[] = [
  {
    id: 'pluie-bureau',
    label: 'Pluie & papier',
    volumes: { rain: 62, brown: 24, tone432: 18 },
  },
  {
    id: 'feu-lecture',
    label: 'Feu & lecture',
    volumes: { fire: 58, wind: 18, brown: 26 },
  },
  {
    id: 'flow-profond',
    label: 'Flow profond',
    volumes: { brown: 42, alpha10: 40, rain: 26 },
  },
  {
    id: 'clarte',
    label: 'Clarté',
    volumes: { pink: 30, tone528: 34, cafe: 22 },
  },
  {
    id: 'nuit-calme',
    label: 'Nuit calme',
    volumes: { rain: 46, theta6: 36, brown: 20 },
  },
];

type StopFn = () => void;

interface LiveTrack {
  gain: GainNode;
  stop: StopFn;
}

const VOLUME_KEY = 'marges.concentration.audio.v1';

class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private noiseCache = new Map<string, AudioBuffer>();
  private sampleCache = new Map<TrackId, AudioBuffer>();
  private trackGen = new Map<TrackId, number>();
  private live = new Map<TrackId, LiveTrack>();

  volumes: Record<TrackId, number> = {} as Record<TrackId, number>;
  masterVolume = 72;
  muted = false;

  constructor() {
    for (const t of TRACKS) this.volumes[t.id] = 0;
    this.restore();
  }

  /* ---------- persistance ---------- */

  private restore(): void {
    try {
      const raw = localStorage.getItem(VOLUME_KEY);
      if (!raw) return;
      const data = JSON.parse(raw) as { volumes?: Record<string, number>; master?: number; muted?: boolean };
      if (data.volumes) {
        for (const t of TRACKS) {
          const v = data.volumes[t.id];
          if (typeof v === 'number') this.volumes[t.id] = Math.max(0, Math.min(100, v));
        }
      }
      if (typeof data.master === 'number') this.masterVolume = Math.max(0, Math.min(100, data.master));
      if (typeof data.muted === 'boolean') this.muted = data.muted;
    } catch {
      /* noop */
    }
  }

  private persist(): void {
    try {
      localStorage.setItem(
        VOLUME_KEY,
        JSON.stringify({ volumes: this.volumes, master: this.masterVolume, muted: this.muted }),
      );
    } catch {
      /* noop */
    }
  }

  /* ---------- cycle de vie ---------- */

  /** À appeler sur un geste utilisateur (pointerdown / keydown). */
  async ensureContext(): Promise<AudioContext | null> {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!this.ctx) {
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 512;
      this.analyser.smoothingTimeConstant = 0.85;
      this.master.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
      this.applyMasterGain();
    }
    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        /* noop */
      }
    }
    return this.ctx;
  }

  getAnalyser(): AnalyserNode | null {
    return this.analyser;
  }

  private applyMasterGain(): void {
    if (!this.ctx || !this.master) return;
    const level = this.muted ? 0 : Math.pow(this.masterVolume / 100, 1.6);
    this.master.gain.cancelScheduledValues(this.ctx.currentTime);
    this.master.gain.setTargetAtTime(level, this.ctx.currentTime, 0.08);
  }

  setMasterVolume(v: number): void {
    this.masterVolume = Math.max(0, Math.min(100, Math.round(v)));
    this.applyMasterGain();
    this.persist();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    this.applyMasterGain();
    this.persist();
  }

  toggleMuted(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  /* ---------- buffers de bruit ---------- */

  private noiseBuffer(kind: 'white' | 'pink' | 'brown'): AudioBuffer {
    const cached = this.noiseCache.get(kind);
    if (cached) return cached;
    const ctx = this.ctx as AudioContext;
    const seconds = 3;
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      if (kind === 'white') {
        for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
      } else if (kind === 'pink') {
        let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
        for (let i = 0; i < length; i++) {
          const w = Math.random() * 2 - 1;
          b0 = 0.99886 * b0 + w * 0.0555179;
          b1 = 0.99332 * b1 + w * 0.0750759;
          b2 = 0.969 * b2 + w * 0.153852;
          b3 = 0.8665 * b3 + w * 0.3104856;
          b4 = 0.55 * b4 + w * 0.5329522;
          b5 = -0.7616 * b5 - w * 0.016898;
          data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
          b6 = w * 0.115926;
        }
      } else {
        let last = 0;
        for (let i = 0; i < length; i++) {
          const w = Math.random() * 2 - 1;
          last = (last + 0.02 * w) / 1.02;
          data[i] = last * 3.2;
        }
      }
    }
    this.noiseCache.set(kind, buffer);
    return buffer;
  }

  private loopNoise(kind: 'white' | 'pink' | 'brown'): AudioBufferSourceNode {
    const ctx = this.ctx as AudioContext;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer(kind);
    src.loop = true;
    return src;
  }

  private randomLoop(minMs: number, maxMs: number, fn: () => void): StopFn {
    let stopped = false;
    let handle: number | undefined;
    const schedule = () => {
      if (stopped) return;
      const delay = minMs + Math.random() * Math.max(1, maxMs - minMs);
      handle = window.setTimeout(() => {
        if (stopped) return;
        try {
          fn();
        } catch {
          /* noop */
        }
        schedule();
      }, delay);
    };
    schedule();
    return () => {
      stopped = true;
      if (handle) window.clearTimeout(handle);
    };
  }

  /* ---------- briques sonores ---------- */

  private burst(target: AudioNode, opts: {
    duration: number;
    filter: 'bandpass' | 'highpass' | 'lowpass';
    frequency: number;
    q?: number;
    peak: number;
  }): void {
    const ctx = this.ctx as AudioContext;
    if (!ctx || !this.master) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer('white');
    const filt = ctx.createBiquadFilter();
    filt.type = opts.filter;
    filt.frequency.value = opts.frequency;
    filt.Q.value = opts.q ?? 1;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(Math.max(0.002, opts.peak), now + opts.duration * 0.15);
    env.gain.exponentialRampToValueAtTime(0.0001, now + opts.duration);
    // routage vers le GainNode de la piste : le curseur de volume contrôle 100 % du son
    src.connect(filt).connect(env).connect(target);
    src.start(now, Math.random() * 1.5, opts.duration + 0.05);
    src.stop(now + opts.duration + 0.08);
  }

  private ping(target: AudioNode, freq: number, duration: number, peak: number, pan = 0): void {
    const ctx = this.ctx as AudioContext;
    if (!ctx || !this.master) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.72, now + duration);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(peak, now + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;
    // routage vers le GainNode de la piste (et non le master)
    osc.connect(env).connect(panner).connect(target);
    osc.start(now);
    osc.stop(now + duration + 0.03);
  }

  /* ---------- construction des pistes ---------- */

  private build(id: TrackId, out: GainNode): StopFn {
    const ctx = this.ctx as AudioContext;
    const stops: StopFn[] = [];

    switch (id) {
      case 'rain': {
        const src = this.loopNoise('white');
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 1100;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 7800;
        const body = ctx.createGain();
        body.gain.value = 0.42;
        const lfo = ctx.createOscillator();
        lfo.frequency.value = 0.08;
        const lfoGain = ctx.createGain();
        lfoGain.gain.value = 0.12;
        lfo.connect(lfoGain).connect(body.gain);
        src.connect(hp).connect(lp).connect(body).connect(out);
        src.start();
        lfo.start();
        stops.push(() => { src.stop(); lfo.stop(); });
        stops.push(
          this.randomLoop(45, 240, () => {
            this.burst(out, {
              duration: 0.035 + Math.random() * 0.05,
              filter: 'bandpass',
              frequency: 1800 + Math.random() * 4200,
              q: 6,
              peak: 0.05 + Math.random() * 0.07,
            });
          }),
        );
        break;
      }
      case 'fire': {
        const src = this.loopNoise('brown');
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 480;
        const warmth = ctx.createGain();
        warmth.gain.value = 0.85;
        const lfo = ctx.createOscillator();
        lfo.frequency.value = 0.19;
        const lfoGain = ctx.createGain();
        lfoGain.gain.value = 0.18;
        lfo.connect(lfoGain).connect(warmth.gain);
        src.connect(lp).connect(warmth).connect(out);
        src.start();
        lfo.start();
        stops.push(() => { src.stop(); lfo.stop(); });
        const wood = this.loopNoise('pink');
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 620;
        bp.Q.value = 1.2;
        const woodGain = ctx.createGain();
        woodGain.gain.value = 0.16;
        wood.connect(bp).connect(woodGain).connect(out);
        wood.start();
        stops.push(() => wood.stop());
        stops.push(
          this.randomLoop(90, 620, () => {
            this.burst(out, {
              duration: 0.02 + Math.random() * 0.07,
              filter: 'bandpass',
              frequency: 1100 + Math.random() * 2800,
              q: 9,
              peak: 0.07 + Math.random() * 0.13,
            });
          }),
        );
        break;
      }
      case 'wind': {
        const src = this.loopNoise('pink');
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 620;
        bp.Q.value = 0.6;
        const lfo = ctx.createOscillator();
        lfo.frequency.value = 0.055;
        const lfoGain = ctx.createGain();
        lfoGain.gain.value = 380;
        lfo.connect(lfoGain).connect(bp.frequency);
        const amp = ctx.createGain();
        amp.gain.value = 0.62;
        const ampLfo = ctx.createOscillator();
        ampLfo.frequency.value = 0.09;
        const ampLfoGain = ctx.createGain();
        ampLfoGain.gain.value = 0.22;
        ampLfo.connect(ampLfoGain).connect(amp.gain);
        src.connect(bp).connect(amp).connect(out);
        src.start();
        lfo.start();
        ampLfo.start();
        stops.push(() => { src.stop(); lfo.stop(); ampLfo.stop(); });
        stops.push(
          this.randomLoop(420, 2600, () => {
            this.burst(out, { duration: 0.22, filter: 'bandpass', frequency: 2400 + Math.random() * 2200, q: 2, peak: 0.03 });
          }),
        );
        break;
      }
      case 'waves': {
        const src = this.loopNoise('brown');
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 760;
        const swell = ctx.createGain();
        swell.gain.value = 0.55;
        const lfo = ctx.createOscillator();
        lfo.frequency.value = 0.075;
        const lfoGain = ctx.createGain();
        lfoGain.gain.value = 0.42;
        lfo.connect(lfoGain).connect(swell.gain);
        src.connect(lp).connect(swell).connect(out);
        src.start();
        lfo.start();
        stops.push(() => { src.stop(); lfo.stop(); });
        const foam = this.loopNoise('white');
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 2200;
        const foamGain = ctx.createGain();
        foamGain.gain.value = 0.02;
        const foamLfo = ctx.createOscillator();
        foamLfo.frequency.value = 0.075;
        const foamLfoGain = ctx.createGain();
        foamLfoGain.gain.value = 0.07;
        foamLfo.connect(foamLfoGain).connect(foamGain.gain);
        foam.connect(hp).connect(foamGain).connect(out);
        foam.start();
        foamLfo.start();
        stops.push(() => { foam.stop(); foamLfo.stop(); });
        break;
      }
      case 'cafe': {
        const src = this.loopNoise('pink');
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 480;
        bp.Q.value = 0.9;
        const g = ctx.createGain();
        g.gain.value = 0.5;
        const lfo = ctx.createOscillator();
        lfo.frequency.value = 0.13;
        const lfoGain = ctx.createGain();
        lfoGain.gain.value = 0.16;
        lfo.connect(lfoGain).connect(g.gain);
        src.connect(bp).connect(g).connect(out);
        src.start();
        lfo.start();
        stops.push(() => { src.stop(); lfo.stop(); });
        stops.push(
          this.randomLoop(700, 3400, () => {
            this.ping(out, 900 + Math.random() * 1400, 0.16 + Math.random() * 0.2, 0.012, Math.random() * 2 - 1);
          }),
        );
        stops.push(
          this.randomLoop(260, 1500, () => {
            this.burst(out, { duration: 0.1, filter: 'bandpass', frequency: 300 + Math.random() * 420, q: 1.6, peak: 0.035 });
          }),
        );
        break;
      }
      case 'brown':
      case 'pink':
      case 'white': {
        const src = this.loopNoise(id);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = id === 'white' ? 12000 : id === 'pink' ? 9000 : 2400;
        const g = ctx.createGain();
        g.gain.value = id === 'white' ? 0.5 : id === 'pink' ? 0.8 : 1.1;
        src.connect(lp).connect(g).connect(out);
        src.start();
        stops.push(() => src.stop());
        break;
      }
      case 'gamma40':
      case 'tone432':
      case 'tone528': {
        const freq = id === 'gamma40' ? 40 : id === 'tone432' ? 432 : 528;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = freq;
        const shaper = ctx.createGain();
        shaper.gain.value = id === 'gamma40' ? 0.85 : 0.4;
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, ctx.currentTime);
        env.gain.exponentialRampToValueAtTime(1, ctx.currentTime + 0.8);
        osc.connect(shaper).connect(env).connect(out);
        osc.start();
        // léger vibrato de respiration pour éviter la fatigue d'écoute
        const vib = ctx.createOscillator();
        vib.frequency.value = 0.14;
        const vibGain = ctx.createGain();
        vibGain.gain.value = freq * 0.0016;
        vib.connect(vibGain).connect(osc.frequency);
        vib.start();
        stops.push(() => { osc.stop(); vib.stop(); });
        break;
      }
      case 'alpha10':
      case 'theta6': {
        const beat = id === 'alpha10' ? 10 : 6;
        const base = 190;
        const left = ctx.createOscillator();
        left.type = 'sine';
        left.frequency.value = base;
        const right = ctx.createOscillator();
        right.type = 'sine';
        right.frequency.value = base + beat;
        const pl = ctx.createStereoPanner();
        pl.pan.value = -1;
        const pr = ctx.createStereoPanner();
        pr.pan.value = 1;
        const gl = ctx.createGain();
        gl.gain.value = 0.34;
        const gr = ctx.createGain();
        gr.gain.value = 0.34;
        left.connect(gl).connect(pl).connect(out);
        right.connect(gr).connect(pr).connect(out);
        left.start();
        right.start();
        stops.push(() => { left.stop(); right.stop(); });
        break;
      }
    }

    return () => {
      for (const s of stops) {
        try {
          s();
        } catch {
          /* noop */
        }
      }
    };
  }

  /* ---------- API publique ---------- */

  isActive(id: TrackId): boolean {
    return this.live.has(id);
  }

  async toggle(id: TrackId): Promise<boolean> {
    if (this.live.has(id)) {
      this.stopTrack(id);
      return false;
    }
    await this.startTrack(id);
    return this.live.has(id);
  }

  private async loadSample(id: TrackId, path: string, ctx: AudioContext): Promise<AudioBuffer> {
    const cached = this.sampleCache.get(id);
    if (cached) return cached;
    const res = await fetch(url(path));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const arr = await res.arrayBuffer();
    const buf = await ctx.decodeAudioData(arr);
    this.sampleCache.set(id, buf);
    return buf;
  }

  async startTrack(id: TrackId): Promise<void> {
    const ctx = await this.ensureContext();
    if (!ctx || !this.master || this.live.has(id)) return;
    const def = TRACKS.find((t) => t.id === id);
    if (!def) return;
    if (this.volumes[id] <= 0) this.volumes[id] = Math.round(def.trim > 0.8 ? 55 : 38);
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.setTargetAtTime(this.gainFor(id), now, 0.05);
    gain.connect(this.master);

    const gen = (this.trackGen.get(id) ?? 0) + 1;
    this.trackGen.set(id, gen);

    if (def.sample) {
      let innerStop: StopFn = () => {};
      this.live.set(id, {
        gain,
        stop: () => {
          this.trackGen.set(id, (this.trackGen.get(id) ?? 0) + 1);
          innerStop();
        },
      });
      this.persist();

      void (async () => {
        try {
          const buf = await this.loadSample(id, def.sample as string, ctx);
          if (!this.live.has(id) || this.trackGen.get(id) !== gen) return;
          const src = ctx.createBufferSource();
          src.buffer = buf;
          src.loop = true;
          src.connect(gain);
          src.start(0);
          innerStop = () => {
            try {
              src.stop();
              src.disconnect();
            } catch {
              /* noop */
            }
          };
        } catch {
          if (!this.live.has(id) || this.trackGen.get(id) !== gen) return;
          innerStop = this.build(id, gain);
        }
      })();
      return;
    }

    const stop = this.build(id, gain);
    this.live.set(id, { gain, stop });
    this.persist();
  }

  stopTrack(id: TrackId): void {
    const entry = this.live.get(id);
    if (!entry) return;
    this.trackGen.set(id, (this.trackGen.get(id) ?? 0) + 1);
    this.live.delete(id);
    const ctx = this.ctx;
    if (ctx) {
      try {
        const now = ctx.currentTime;
        entry.gain.gain.cancelScheduledValues(now);
        entry.gain.gain.setTargetAtTime(0.0001, now, 0.025);
      } catch {
        /* noop */
      }
      window.setTimeout(() => {
        entry.stop();
        try {
          entry.gain.disconnect();
        } catch {
          /* noop */
        }
      }, 80);
    } else {
      entry.stop();
      try {
        entry.gain.disconnect();
      } catch {
        /* noop */
      }
    }
    this.persist();
  }

  private gainFor(id: TrackId): number {
    const def = TRACKS.find((t) => t.id === id);
    const v = Math.max(0, Math.min(100, this.volumes[id] ?? 0)) / 100;
    return Math.pow(v, 1.7) * (def?.trim ?? 0.8) * 0.9;
  }

  setVolume(id: TrackId, v: number): void {
    this.volumes[id] = Math.max(0, Math.min(100, Math.round(v)));
    const entry = this.live.get(id);
    if (entry && this.ctx) {
      entry.gain.gain.setTargetAtTime(this.gainFor(id), this.ctx.currentTime, 0.05);
    }
    this.persist();
  }

  async applyPreset(volumes: Partial<Record<TrackId, number>>): Promise<void> {
    const starts: Promise<void>[] = [];
    for (const t of TRACKS) {
      const target = volumes[t.id] ?? 0;
      this.volumes[t.id] = target;
      if (target > 0) {
        if (!this.live.has(t.id)) starts.push(this.startTrack(t.id));
        else this.setVolume(t.id, target);
      } else if (this.live.has(t.id)) {
        this.stopTrack(t.id);
      }
    }
    if (starts.length) await Promise.all(starts);
    this.persist();
  }

  stopAll(zeroVolumes = false): void {
    for (const id of Array.from(this.live.keys())) this.stopTrack(id);
    if (zeroVolumes) {
      for (const t of TRACKS) this.volumes[t.id] = 0;
      this.persist();
    }
  }

  /** Signal doux de fin de session (accord en sinus, sans agressivité). */
  async chime(kind: 'focus-end' | 'break-end' = 'focus-end'): Promise<void> {
    const ctx = await this.ensureContext();
    if (!ctx || !this.master) return;
    const notes = kind === 'focus-end' ? [528, 660, 792] : [396, 528, 660];
    notes.forEach((freq, i) => {
      window.setTimeout(() => this.ping(this.master as AudioNode, freq, 1.4, 0.08, i === 1 ? 0.2 : -0.2), i * 170);
    });
  }

  /** Petit clic d'interface. */
  async tick(): Promise<void> {
    const ctx = await this.ensureContext();
    if (!ctx || !this.master) return;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = 880;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, ctx.currentTime);
    env.gain.exponentialRampToValueAtTime(0.035, ctx.currentTime + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.09);
    osc.connect(env).connect(this.master);
    osc.start();
    osc.stop(ctx.currentTime + 0.12);
  }
}

export const audio = new AudioEngine();
