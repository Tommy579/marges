/**
 * Scènes d'ambiance procédurales (Canvas 2D, 60 fps).
 * Aucune ressource réseau : rendu garanti, aucune erreur 404.
 */

export type SceneId = 'rain' | 'fire' | 'desk' | 'forest' | 'ocean' | 'cosmos';

export interface SceneDef {
  id: SceneId;
  label: string;
  hint: string;
  kind: 'video' | 'image';
  media: string;
  poster: string;
  /** couleur de fond CSS pour le fallback / les transitions */
  bg: string;
}

export const SCENES: SceneDef[] = [
  {
    id: 'rain',
    label: 'Pluie nocturne',
    hint: 'sur la vitre',
    kind: 'video',
    media: '/concentration/scenes/rain.mp4',
    poster: '/concentration/scenes/rain.webp',
    bg: '#0b1220',
  },
  {
    id: 'fire',
    label: 'Feu de cheminée',
    hint: 'flammes vives',
    kind: 'video',
    media: '/concentration/scenes/fire.mp4',
    poster: '/concentration/scenes/fire.webp',
    bg: '#1a0c07',
  },
  {
    id: 'desk',
    label: 'Bibliothèque',
    hint: 'salle de lecture',
    kind: 'image',
    media: '/concentration/scenes/desk.webp',
    poster: '/concentration/scenes/desk.webp',
    bg: '#171310',
  },
  {
    id: 'forest',
    label: 'Forêt brumeuse',
    hint: 'brume matinale',
    kind: 'image',
    media: '/concentration/scenes/forest.webp',
    poster: '/concentration/scenes/forest.webp',
    bg: '#101a16',
  },
  {
    id: 'ocean',
    label: 'Océan',
    hint: 'vagues sur la jetée',
    kind: 'video',
    media: '/concentration/scenes/ocean.mp4',
    poster: '/concentration/scenes/ocean.webp',
    bg: '#0a1a24',
  },
  {
    id: 'cosmos',
    label: 'Cosmos',
    hint: 'voie lactée',
    kind: 'video',
    media: '/concentration/scenes/cosmos.mp4',
    poster: '/concentration/scenes/cosmos.webp',
    bg: '#05060d',
  },
];

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  a: number;
  life?: number;
  maxLife?: number;
  hue?: number;
}

type DrawFn = (ctx: CanvasRenderingContext2D, w: number, h: number, t: number, dt: number, r: SceneRenderer) => void;

export class SceneRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private raf = 0;
  private last = 0;
  private t = 0;
  private current: SceneId | null = null;
  private draw: DrawFn | null = null;
  private particles: Particle[] = [];
  private reduced = false;
  private dpr = 1;
  private stars: Particle[] = [];
  private drops: Particle[] = [];
  private splashes: Particle[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D indisponible');
    this.ctx = ctx;
    this.reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  private resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(w * this.dpr);
    this.canvas.height = Math.floor(h * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.particles = [];
    this.stars = [];
    this.drops = [];
    this.splashes = [];
    if (this.current) this.seed(this.current);
  }

  get width(): number {
    return this.canvas.width / this.dpr;
  }
  get height(): number {
    return this.canvas.height / this.dpr;
  }

  setScene(id: SceneId): void {
    if (this.current === id) return;
    this.current = id;
    this.particles = [];
    this.stars = [];
    this.drops = [];
    this.splashes = [];
    this.seed(id);
    this.draw = BUILDERS[id];
    this.start();
  }

  get scene(): SceneId | null {
    return this.current;
  }

  pause(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  start(): void {
    if (this.raf) return;
    this.last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(64, now - this.last) / 1000;
      this.last = now;
      const stepDt = this.reduced ? dt * 0.25 : dt;
      this.t += stepDt;
      if (this.draw) {
        try {
          this.draw(this.ctx, this.width, this.height, this.t, stepDt, this);
        } catch {
          this.pause();
        }
      }
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  destroy(): void {
    this.pause();
  }

  /* ---------- amorçage des particules par scène ---------- */

  private seed(id: SceneId): void {
    const w = this.width;
    const h = this.height;
    const count = this.reduced ? 40 : 140;
    switch (id) {
      case 'rain':
        for (let i = 0; i < (this.reduced ? 120 : 380); i++) {
          this.drops.push({
            x: Math.random() * w,
            y: Math.random() * h,
            vx: 0,
            vy: 620 + Math.random() * 900,
            r: 0.6 + Math.random() * 1.5,
            a: 0.12 + Math.random() * 0.4,
          });
        }
        break;
      case 'cosmos':
        for (let i = 0; i < (this.reduced ? 120 : 420); i++) {
          this.stars.push({
            x: Math.random() * w,
            y: Math.random() * h,
            r: Math.random() * 1.5 + 0.25,
            a: Math.random(),
            vx: 0,
            vy: 0,
          });
        }
        break;
      case 'forest':
        for (let i = 0; i < count; i++) {
          this.particles.push({
            x: Math.random() * w,
            y: Math.random() * h,
            vx: 6 + Math.random() * 22,
            vy: -6 - Math.random() * 18,
            r: 12 + Math.random() * 46,
            a: 0.03 + Math.random() * 0.07,
          });
        }
        break;
      case 'fire':
        for (let i = 0; i < (this.reduced ? 60 : 220); i++) {
          this.particles.push({
            x: w / 2 + (Math.random() - 0.5) * w * 0.42,
            y: h * 0.98,
            vx: (Math.random() - 0.5) * 40,
            vy: -60 - Math.random() * 190,
            r: 3 + Math.random() * 18,
            a: 0.15 + Math.random() * 0.6,
            life: Math.random(),
            maxLife: 1.4 + Math.random() * 2.2,
            hue: 18 + Math.random() * 34,
          });
        }
        break;
      case 'desk':
        for (let i = 0; i < (this.reduced ? 40 : 90); i++) {
          this.particles.push({
            x: Math.random() * w,
            y: Math.random() * h,
            vx: (Math.random() - 0.5) * 12,
            vy: -3 - Math.random() * 10,
            r: 0.6 + Math.random() * 1.8,
            a: 0.05 + Math.random() * 0.25,
          });
        }
        break;
      case 'ocean':
        for (let i = 0; i < count; i++) {
          this.particles.push({
            x: Math.random() * w,
            y: Math.random() * h,
            vx: 0,
            vy: 0,
            r: Math.random(),
            a: Math.random(),
          });
        }
        break;
    }
  }

  getParticles(): Particle[] {
    return this.particles;
  }
  getStars(): Particle[] {
    return this.stars;
  }
  getDrops(): Particle[] {
    return this.drops;
  }
  getSplashes(): Particle[] {
    return this.splashes;
  }
}

/* =====================================================================
   Rendu par scène
   ===================================================================== */

const BUILDERS: Record<SceneId, DrawFn> = {
  rain(ctx, w, h, t, dt, r) {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#070d18');
    g.addColorStop(0.55, '#0d1728');
    g.addColorStop(1, '#132033');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    // halos de ville flous
    for (let i = 0; i < 5; i++) {
      const cx = (0.12 + i * 0.19) * w;
      const cy = h * (0.52 + Math.sin(t * 0.2 + i) * 0.06);
      const rad = Math.min(w, h) * (0.34 + Math.sin(t * 0.35 + i * 2) * 0.05);
      const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
      halo.addColorStop(0, `rgba(255,186,102,${0.12 + (i % 2) * 0.05})`);
      halo.addColorStop(1, 'rgba(255,186,102,0)');
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, w, h);
    }

    // pluie
    const drops = r.getDrops();
    ctx.lineCap = 'round';
    for (const d of drops) {
      d.y += d.vy * dt;
      d.x += d.vy * 0.08 * dt;
      if (d.y > h) {
        d.y = -10;
        d.x = Math.random() * w;
      }
      if (d.x > w) d.x = 0;
      ctx.strokeStyle = `rgba(190,214,240,${d.a})`;
      ctx.lineWidth = d.r * 0.8;
      ctx.beginPath();
      ctx.moveTo(d.x, d.y);
      ctx.lineTo(d.x - d.vy * 0.012, d.y + d.vy * 0.026);
      ctx.stroke();
    }

    // buée / gouttes sur la vitre
    const vign = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.2, w / 2, h / 2, Math.max(w, h) * 0.78);
    vign.addColorStop(0, 'rgba(0,0,0,0)');
    vign.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = vign;
    ctx.fillRect(0, 0, w, h);
  },

  fire(ctx, w, h, t, dt, r) {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#0c0503');
    g.addColorStop(0.5, '#190a05');
    g.addColorStop(1, '#26120a');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    // lueur pulsante
    const pulse = 0.72 + Math.sin(t * 2.1) * 0.08 + Math.sin(t * 5.3) * 0.03;
    const glow = ctx.createRadialGradient(w / 2, h * 0.92, 0, w / 2, h * 0.92, Math.min(w, h) * 0.9);
    glow.addColorStop(0, `rgba(255,148,44,${0.36 * pulse})`);
    glow.addColorStop(0.4, `rgba(214,74,18,${0.16 * pulse})`);
    glow.addColorStop(1, 'rgba(120,20,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    // flammes (bandes de bruit sinusoïdal)
    ctx.globalCompositeOperation = 'lighter';
    const bands = r.getParticles();
    for (const p of bands) {
      p.life = (p.life ?? 0) + dt;
      const max = p.maxLife ?? 2;
      if ((p.life ?? 0) > max) {
        p.life = 0;
        p.x = w / 2 + (Math.random() - 0.5) * w * 0.4;
        p.y = h * 0.99;
        p.vy = -60 - Math.random() * 190;
        p.r = 3 + Math.random() * 18;
        p.hue = 18 + Math.random() * 34;
      }
      const k = (p.life ?? 0) / max;
      const alpha = (1 - k) * 0.32;
      const size = p.r * (1 + k * 1.9);
      p.x += Math.sin(t * 3 + p.y * 0.012) * 26 * dt;
      p.y += p.vy * dt;
      const rg = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, size);
      rg.addColorStop(0, `hsla(${p.hue ?? 28},100%,${62 - k * 22}%,${alpha})`);
      rg.addColorStop(1, 'hsla(20,100%,40%,0)');
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.arc(p.x, p.y, size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  },

  desk(ctx, w, h, t, dt, r) {
    const g = ctx.createLinearGradient(0, 0, w * 0.4, h);
    g.addColorStop(0, '#1d1610');
    g.addColorStop(0.6, '#150f0b');
    g.addColorStop(1, '#0d0906');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    // étagère / livres
    const shelfY = h * 0.42;
    const palette = ['#7a3b2e', '#3f5c4a', '#8a6a3a', '#4a3f63', '#6b5340', '#2f4858', '#8c5a3c'];
    let x = w * 0.06;
    let i = 0;
    while (x < w * 0.94) {
      const bw = 9 + ((i * 37) % 17);
      const bh = 52 + ((i * 53) % 62);
      const c = palette[i % palette.length];
      ctx.fillStyle = c;
      ctx.globalAlpha = 0.5 + (i % 3) * 0.12;
      ctx.fillRect(x, shelfY - bh, bw, bh);
      ctx.fillStyle = 'rgba(255,220,160,0.10)';
      ctx.fillRect(x, shelfY - bh, bw, 3);
      x += bw + 3;
      i++;
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = 'rgba(255,222,170,0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(w * 0.04, shelfY + 1);
    ctx.lineTo(w * 0.96, shelfY + 1);
    ctx.stroke();

    // lampe chaude
    const lx = w * 0.76;
    const ly = h * 0.22;
    const flick = 0.9 + Math.sin(t * 1.4) * 0.05;
    const lamp = ctx.createRadialGradient(lx, ly, 0, lx, ly, Math.min(w, h) * 0.85);
    lamp.addColorStop(0, `rgba(255,196,120,${0.34 * flick})`);
    lamp.addColorStop(0.35, `rgba(220,150,80,${0.12 * flick})`);
    lamp.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = lamp;
    ctx.fillRect(0, 0, w, h);

    // poussière en suspension
    const motes = r.getParticles();
    for (const p of motes) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.y < -10) p.y = h + 10;
      if (p.x < -10) p.x = w + 10;
      if (p.x > w + 10) p.x = -10;
      ctx.fillStyle = `rgba(255,226,178,${p.a * (0.6 + Math.sin(t * 1.6 + p.x) * 0.4)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }

    const vign = ctx.createRadialGradient(w / 2, h * 0.45, Math.min(w, h) * 0.24, w / 2, h * 0.5, Math.max(w, h) * 0.8);
    vign.addColorStop(0, 'rgba(0,0,0,0)');
    vign.addColorStop(1, 'rgba(0,0,0,0.62)');
    ctx.fillStyle = vign;
    ctx.fillRect(0, 0, w, h);
  },

  forest(ctx, w, h, t, dt, r) {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#0d1a15');
    g.addColorStop(0.55, '#16302a');
    g.addColorStop(1, '#0a1512');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    // rais de lumière
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 4; i++) {
      const rx = w * (0.16 + i * 0.22) + Math.sin(t * 0.18 + i) * 30;
      const ray = ctx.createLinearGradient(rx, 0, rx - 120, h);
      ray.addColorStop(0, 'rgba(196,232,205,0.10)');
      ray.addColorStop(1, 'rgba(196,232,205,0)');
      ctx.fillStyle = ray;
      ctx.beginPath();
      ctx.moveTo(rx - 18, 0);
      ctx.lineTo(rx + 26, 0);
      ctx.lineTo(rx + 130, h);
      ctx.lineTo(rx - 96, h);
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';

    // troncs
    for (let i = 0; i < 9; i++) {
      const tx = ((i * 149) % w) + Math.sin(i) * 18;
      const tw = 8 + ((i * 23) % 26);
      const alpha = 0.24 + ((i * 13) % 10) / 40;
      ctx.fillStyle = `rgba(8,20,16,${alpha})`;
      ctx.fillRect(tx, h * (0.1 + (i % 3) * 0.05), tw, h);
    }

    // brume
    const fog = r.getParticles();
    for (const p of fog) {
      p.x += p.vx * dt;
      if (p.x - p.r > w) {
        p.x = -p.r;
        p.y = Math.random() * h;
      }
      const rg = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
      rg.addColorStop(0, `rgba(206,228,214,${p.a})`);
      rg.addColorStop(1, 'rgba(206,228,214,0)');
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }

    const vign = ctx.createRadialGradient(w / 2, h * 0.5, Math.min(w, h) * 0.18, w / 2, h * 0.5, Math.max(w, h) * 0.8);
    vign.addColorStop(0, 'rgba(0,0,0,0)');
    vign.addColorStop(1, 'rgba(0,0,0,0.66)');
    ctx.fillStyle = vign;
    ctx.fillRect(0, 0, w, h);
  },

  ocean(ctx, w, h, t, _dt, _r) {
    const sky = ctx.createLinearGradient(0, 0, 0, h * 0.62);
    sky.addColorStop(0, '#0a1622');
    sky.addColorStop(0.55, '#1d3648');
    sky.addColorStop(1, '#4a5f66');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h * 0.62);

    // soleil bas
    const sx = w * 0.7;
    const sy = h * 0.5;
    const sun = ctx.createRadialGradient(sx, sy, 0, sx, sy, Math.min(w, h) * 0.42);
    sun.addColorStop(0, 'rgba(255,196,138,0.5)');
    sun.addColorStop(0.25, 'rgba(240,150,100,0.16)');
    sun.addColorStop(1, 'rgba(240,150,100,0)');
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, w, h);

    // mer : vagues superposées
    const layers = 7;
    for (let l = 0; l < layers; l++) {
      const baseY = h * (0.55 + l * 0.065);
      const amp = 8 + l * 4.2;
      const speed = 0.6 + l * 0.16;
      const alpha = 0.24 + l * 0.1;
      ctx.fillStyle = `rgba(${14 + l * 6},${34 + l * 9},${48 + l * 11},${Math.min(0.95, alpha)})`;
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let x = 0; x <= w; x += 12) {
        const y =
          baseY +
          Math.sin(x * 0.006 + t * speed + l) * amp +
          Math.sin(x * 0.017 - t * speed * 1.7 + l * 2) * amp * 0.4;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fill();

      // écume
      ctx.strokeStyle = `rgba(226,240,246,${0.03 + l * 0.012})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 12) {
        const y =
          baseY +
          Math.sin(x * 0.006 + t * speed + l) * amp +
          Math.sin(x * 0.017 - t * speed * 1.7 + l * 2) * amp * 0.4;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    const vign = ctx.createRadialGradient(w / 2, h * 0.4, Math.min(w, h) * 0.2, w / 2, h * 0.5, Math.max(w, h) * 0.85);
    vign.addColorStop(0, 'rgba(0,0,0,0)');
    vign.addColorStop(1, 'rgba(0,0,0,0.5)');
    ctx.fillStyle = vign;
    ctx.fillRect(0, 0, w, h);
  },

  cosmos(ctx, w, h, t, dt, r) {
    ctx.fillStyle = '#04050c';
    ctx.fillRect(0, 0, w, h);

    // nébuleuse
    for (let i = 0; i < 3; i++) {
      const nx = w * (0.3 + i * 0.22) + Math.sin(t * 0.05 + i) * 40;
      const ny = h * (0.35 + (i % 2) * 0.28);
      const rad = Math.min(w, h) * (0.5 + i * 0.12);
      const neb = ctx.createRadialGradient(nx, ny, 0, nx, ny, rad);
      neb.addColorStop(0, i === 0 ? 'rgba(90,70,190,0.20)' : i === 1 ? 'rgba(40,120,170,0.16)' : 'rgba(150,60,140,0.12)');
      neb.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = neb;
      ctx.fillRect(0, 0, w, h);
    }

    const stars = r.getStars();
    for (const s of stars) {
      const tw = 0.45 + Math.sin(t * 1.3 + s.x * 0.05) * 0.55;
      ctx.fillStyle = `rgba(255,255,255,${Math.min(1, s.a * tw)})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
      if (s.r > 1.1) {
        ctx.fillStyle = `rgba(200,220,255,${0.10 * tw})`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r * 3.4, 0, Math.PI * 2);
        ctx.fill();
      }
      s.y += 1.2 * dt;
      if (s.y > h) s.y = 0;
    }

    // étoile filante épisodique
    const cycle = t % 9;
    if (cycle < 0.9) {
      const k = cycle / 0.9;
      const x0 = w * 0.78 - k * w * 0.35;
      const y0 = h * 0.16 + k * h * 0.2;
      const grad = ctx.createLinearGradient(x0, y0, x0 + 120, y0 - 70);
      grad.addColorStop(0, `rgba(255,255,255,${(1 - k) * 0.8})`);
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.strokeStyle = grad;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x0 + 120, y0 - 70);
      ctx.stroke();
    }
  },
};
