import * as THREE from 'three';
import type { PBRTextureSet, TextureSurfaceId } from './contracts';

// Deterministic Mulberry32 PRNG for repeatable artisan textures
function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Fast tileable 2D value noise (periodic over periodX, periodY)
function makeTileNoise(seed: number, gridSize: number): (u: number, v: number) => number {
  const rng = createRng(seed);
  const grid = new Float32Array(gridSize * gridSize);
  for (let i = 0; i < grid.length; i++) grid[i] = rng();

  const at = (ix: number, iy: number): number => {
    const x = ((ix % gridSize) + gridSize) % gridSize;
    const y = ((iy % gridSize) + gridSize) % gridSize;
    return grid[y * gridSize + x];
  };

  return (u: number, v: number): number => {
    const fx = u * gridSize;
    const fy = v * gridSize;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const sx = tx * tx * (3 - 2 * tx);
    const sy = ty * ty * (3 - 2 * ty);
    const n00 = at(x0, y0);
    const n10 = at(x0 + 1, y0);
    const n01 = at(x0, y0 + 1);
    const n11 = at(x0 + 1, y0 + 1);
    const nx0 = n00 + (n10 - n00) * sx;
    const nx1 = n01 + (n11 - n01) * sx;
    return nx0 + (nx1 - nx0) * sy;
  };
}

function makeTileFbm(seed: number, baseFreq: number, octaves = 4): (u: number, v: number) => number {
  const layers = Array.from({ length: octaves }, (_, idx) =>
    makeTileNoise(seed + idx * 1013, baseFreq * (1 << idx))
  );
  return (u: number, v: number): number => {
    let sum = 0;
    let amp = 0.5;
    let norm = 0;
    for (let i = 0; i < layers.length; i++) {
      sum += layers[i](u, v) * amp;
      norm += amp;
      amp *= 0.5;
    }
    return sum / norm;
  };
}

function createCanvas(size: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function heightToNormalCanvas(height: Float32Array, size: number, strength: number): HTMLCanvasElement {
  const canvas = createCanvas(size);
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const hAt = (x: number, y: number): number => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return height[wy * size + wx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // 3x3 Sobel kernel for crisp tileable normals
      const tl = hAt(x - 1, y - 1);
      const t = hAt(x, y - 1);
      const tr = hAt(x + 1, y - 1);
      const l = hAt(x - 1, y);
      const r = hAt(x + 1, y);
      const bl = hAt(x - 1, y + 1);
      const b = hAt(x, y + 1);
      const br = hAt(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1.0 / Math.hypot(dx, dy, dz);

      const idx = (y * size + x) * 4;
      data[idx] = clamp255((-dx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = clamp255((-dy * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = clamp255((dz * invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function configureTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  repeat = 1,
  maxAnisotropy = 8
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.anisotropy = maxAnisotropy;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.userData.sharedAsset = true;
  tex.needsUpdate = true;
  return tex;
}

export type CityFacadeArchetype =
  | 'historic_brick'
  | 'beaux_arts'
  | 'art_deco'
  | 'modern_glass'
  | 'brownstone'
  | 'warehouse'
  | 'civic'
  | 'pier_shed';

/**
 * Boot-cached procedural PBR Texture Atlas.
 * Generates 14 tactile historical surface sets (Albedo + Sobel Normal + Roughness + optional HDR Emissive),
 * 8 rich real-world city district architectural facade PBR sheets (with pilasters, cornices, bronze spandrels,
 * recessed glass mullions, brownstone stoops & glowing ground-floor shopfronts), road/sidewalk/roof sheets,
 * plus shared contact-AO decals, light pools, smoke puffs, and era window sheets once on startup.
 */
export class TextureAtlas {
  private readonly sets = new Map<TextureSurfaceId, PBRTextureSet>();
  private readonly districtFacades = new Map<CityFacadeArchetype, PBRTextureSet>();
  private readonly extras = new Map<string, THREE.CanvasTexture>();
  private readonly maxAnisotropy: number;

  constructor(maxAnisotropy = 8) {
    this.maxAnisotropy = Math.min(maxAnisotropy, 8);
  }

  public getSurface(id: TextureSurfaceId): PBRTextureSet {
    let set = this.sets.get(id);
    if (!set) {
      set = this.generateSurface(id);
      this.sets.set(id, set);
    }
    return set;
  }

  public prewarmCoreSurfaces(): void {
    const ids: TextureSurfaceId[] = [
      'colonial_brick',
      'clapboard',
      'limestone',
      'marble',
      'deco_terracotta',
      'verdigris_copper',
      'timber_plank',
      'red_sandstone',
      'cobblestone',
      'asphalt',
      'glass_curtain',
      'resin_grain',
      'walnut_wood',
      'brushed_brass',
    ];
    for (const id of ids) {
      this.getSurface(id);
    }
    this.getContactAOTexture();
    this.getLightPoolTexture();
    this.getSmokePuffTexture();
    this.getSparkleTexture();
  }

  public getContactAOTexture(): THREE.CanvasTexture {
    const key = '__contact_ao';
    const cached = this.extras.get(key);
    if (cached) return cached;

    const size = 256;
    const canvas = createCanvas(size);
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, size, size);
    const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.08, size / 2, size / 2, size * 0.49);
    grad.addColorStop(0.0, 'rgba(18, 12, 8, 0.72)');
    grad.addColorStop(0.55, 'rgba(20, 14, 10, 0.42)');
    grad.addColorStop(0.82, 'rgba(22, 16, 12, 0.14)');
    grad.addColorStop(1.0, 'rgba(22, 16, 12, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.userData.sharedAsset = true;
    this.extras.set(key, tex);
    return tex;
  }

  public getLightPoolTexture(): THREE.CanvasTexture {
    const key = '__light_pool';
    const cached = this.extras.get(key);
    if (cached) return cached;

    const size = 256;
    const canvas = createCanvas(size);
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, size, size);
    const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size * 0.5);
    grad.addColorStop(0.0, 'rgba(255, 232, 185, 0.72)');
    grad.addColorStop(0.26, 'rgba(255, 206, 134, 0.34)');
    grad.addColorStop(0.58, 'rgba(235, 162, 82, 0.09)');
    grad.addColorStop(1.0, 'rgba(215, 136, 58, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.userData.sharedAsset = true;
    this.extras.set(key, tex);
    return tex;
  }

  public getSmokePuffTexture(): THREE.CanvasTexture {
    const key = '__smoke_puff';
    const cached = this.extras.get(key);
    if (cached) return cached;

    const size = 128;
    const canvas = createCanvas(size);
    const ctx = canvas.getContext('2d')!;
    const fbm = makeTileFbm(9181, 4, 3);
    const img = ctx.createImageData(size, size);
    const d = img.data;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dx = (x / size - 0.5) * 2;
        const dy = (y / size - 0.5) * 2;
        const dist = Math.hypot(dx, dy);
        const n = fbm(x / size, y / size);
        const alpha = Math.max(0, 1 - dist * (0.95 + n * 0.35));
        const soft = alpha * alpha * (3 - 2 * alpha);
        const shade = clamp255(225 + n * 30);
        const i = (y * size + x) * 4;
        d[i] = shade;
        d[i + 1] = clamp255(shade * 0.98);
        d[i + 2] = clamp255(shade * 0.94);
        d[i + 3] = clamp255(soft * 235);
      }
    }
    ctx.putImageData(img, 0, 0);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.userData.sharedAsset = true;
    this.extras.set(key, tex);
    return tex;
  }

  public getSparkleTexture(): THREE.CanvasTexture {
    const key = '__sparkle';
    const cached = this.extras.get(key);
    if (cached) return cached;

    const size = 128;
    const canvas = createCanvas(size);
    const ctx = canvas.getContext('2d')!;
    const c = size / 2;
    const grad = ctx.createRadialGradient(c, c, 0, c, c, c);
    grad.addColorStop(0.0, 'rgba(255,255,255,1.0)');
    grad.addColorStop(0.18, 'rgba(255,244,210,0.88)');
    grad.addColorStop(0.45, 'rgba(255,205,120,0.22)');
    grad.addColorStop(1.0, 'rgba(255,180,90,0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.userData.sharedAsset = true;
    this.extras.set(key, tex);
    return tex;
  }

  public getWindowMaps(style: 'colonial' | 'deco' | 'modern'): {
    map: THREE.CanvasTexture;
    emissiveMap: THREE.CanvasTexture;
    roughnessMap: THREE.CanvasTexture;
  } {
    const keyMap = `__win_${style}_map`;
    const keyEm = `__win_${style}_em`;
    const keyR = `__win_${style}_r`;
    if (this.extras.has(keyMap)) {
      return {
        map: this.extras.get(keyMap)!,
        emissiveMap: this.extras.get(keyEm)!,
        roughnessMap: this.extras.get(keyR)!,
      };
    }

    const size = 512;
    const cAlb = createCanvas(size);
    const cEm = createCanvas(size);
    const cR = createCanvas(size);
    const ctxA = cAlb.getContext('2d')!;
    const ctxE = cEm.getContext('2d')!;
    const ctxR = cR.getContext('2d')!;
    const rng = createRng(style === 'colonial' ? 1776 : style === 'deco' ? 1931 : 2026);

    const cols = style === 'colonial' ? 4 : style === 'deco' ? 6 : 8;
    const rows = style === 'colonial' ? 4 : style === 'deco' ? 8 : 10;
    const cellW = size / cols;
    const cellH = size / rows;

    // Deep architectural frame & spandrel backdrop
    ctxA.fillStyle = style === 'colonial' ? '#241c16' : style === 'deco' ? '#2c241d' : '#141d28';
    ctxA.fillRect(0, 0, size, size);
    ctxE.fillStyle = '#000000';
    ctxE.fillRect(0, 0, size, size);
    ctxR.fillStyle = '#d4d4d4';
    ctxR.fillRect(0, 0, size, size);

    // Pre-generate clustered horizontal office/apartment runs (~30-38% lit occupancy!)
    const litGrid = new Uint8Array(rows * cols);
    const floorWarmth = new Float32Array(rows);
    const floorLuminance = new Float32Array(rows);
    for (let r = 0; r < rows; r++) {
      floorWarmth[r] = rng();
      floorLuminance[r] = rng();
      // Occasional dark mechanical / unoccupied floor for skyscraper realism
      if (style !== 'colonial' && rng() < 0.18) continue;

      let c = 0;
      const targetOcc = style === 'colonial' ? 0.42 : style === 'deco' ? 0.34 : 0.33;
      while (c < cols) {
        if (rng() < targetOcc * 0.72) {
          // Light a contiguous office suite / parlor cluster of 1-3 adjacent bays
          const runLen = 1 + Math.floor(rng() * (style === 'modern' ? 3 : 2));
          for (let k = 0; k < runLen && c + k < cols; k++) {
            litGrid[r * cols + (c + k)] = 1;
          }
          c += runLen + 1; // leave at least 1 dark bay gap between suites
        } else {
          c += 1;
        }
      }
    }

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const padX = cellW * (style === 'modern' ? 0.09 : 0.15);
        const padY = cellH * (style === 'modern' ? 0.14 : 0.17);
        const x = c * cellW + padX;
        const y = r * cellH + padY;
        const w = cellW - padX * 2;
        const h = cellH - padY * 2;

        const isLit = litGrid[r * cols + c] === 1;
        const warmth = Math.min(1, Math.max(0, floorWarmth[r] * 0.65 + rng() * 0.35));

        // Recessed interior glass base (rich dark slate/indigo when unlit, nuanced warm depth when lit)
        const baseGrad = ctxA.createLinearGradient(x, y, x, y + h);
        if (isLit) {
          baseGrad.addColorStop(0, style === 'modern' ? '#2a3c4e' : '#403121');
          baseGrad.addColorStop(0.55, style === 'modern' ? '#637b90' : '#8f6939');
          baseGrad.addColorStop(1, style === 'modern' ? '#a69c86' : '#ba8c4b');
        } else {
          const darkShift = rng() * 14;
          baseGrad.addColorStop(0, `rgb(${clamp255(12 + darkShift * 0.5)},${clamp255(18 + darkShift * 0.6)},${clamp255(28 + darkShift)})`);
          baseGrad.addColorStop(0.65, `rgb(${clamp255(22 + darkShift * 0.6)},${clamp255(32 + darkShift * 0.8)},${clamp255(46 + darkShift)})`);
          baseGrad.addColorStop(1, `rgb(${clamp255(16 + darkShift * 0.4)},${clamp255(24 + darkShift * 0.6)},${clamp255(36 + darkShift * 0.8)})`);
        }
        ctxA.fillStyle = baseGrad;
        ctxA.fillRect(x, y, w, h);

        // Subtle recessed reveal shadow along top & left jamb of every window bay
        ctxA.fillStyle = 'rgba(0,0,0,0.34)';
        ctxA.fillRect(x, y, w, Math.max(2, h * 0.14));
        ctxA.fillRect(x, y, Math.max(1.5, w * 0.08), h);

        // Glass roughness with per-pane variation (smooth glass vs matte frames)
        const paneR = clamp255((style === 'modern' ? 46 : 68) + (rng() - 0.5) * 24);
        ctxR.fillStyle = `rgb(${paneR},${paneR},${paneR})`;
        ctxR.fillRect(x, y, w, h);

        // Clustered Emissive depth gradient with squared brightness variance (0.15 + 0.85 * r^2)
        if (isLit) {
          const emGrad = ctxE.createLinearGradient(x, y, x, y + h);
          const rr = 0.35 * floorLuminance[r] + 0.65 * rng();
          const lum = 0.15 + 0.85 * rr * rr;
          let rCol: number;
          let gCol: number;
          let bCol: number;
          if (style === 'colonial') {
            // Warm hearth & beeswax candlelight amber
            rCol = clamp255(255 * lum);
            gCol = clamp255(lerp(148, 192, warmth) * lum);
            bCol = clamp255(lerp(52, 88, warmth) * lum);
          } else if (style === 'deco') {
            // Warm tungsten & muted amber-gold office lamps
            rCol = clamp255(255 * lum);
            gCol = clamp255(lerp(178, 218, warmth) * lum);
            bCol = clamp255(lerp(92, 138, warmth) * lum);
          } else {
            // Modern nuanced spectrum: warm desk lamps + soft neutral champagne + cool monitor suites
            if (warmth > 0.36) {
              rCol = clamp255(255 * lum);
              gCol = clamp255(lerp(202, 232, warmth) * lum);
              bCol = clamp255(lerp(138, 188, warmth) * lum);
            } else {
              rCol = clamp255(168 * lum);
              gCol = clamp255(208 * lum);
              bCol = clamp255(248 * lum);
            }
          }
          emGrad.addColorStop(0, `rgb(${clamp255(rCol * 0.30)},${clamp255(gCol * 0.28)},${clamp255(bCol * 0.26)})`);
          emGrad.addColorStop(0.52, `rgb(${rCol},${gCol},${bCol})`);
          emGrad.addColorStop(1, `rgb(${clamp255(rCol * 0.72)},${clamp255(gCol * 0.68)},${clamp255(bCol * 0.64)})`);
          ctxE.fillStyle = emGrad;
          ctxE.fillRect(x, y, w, h);

          // Interior blind, curtain, or desk/partition silhouette for room depth
          if (rng() > 0.38) {
            const blindH = h * (0.18 + rng() * 0.32);
            ctxE.fillStyle = 'rgba(0,0,0,0.48)';
            ctxE.fillRect(x, y, w, blindH);
          }
          if (rng() > 0.55) {
            const silW = w * (0.18 + rng() * 0.22);
            const silH = h * (0.25 + rng() * 0.22);
            ctxE.fillStyle = 'rgba(0,0,0,0.36)';
            ctxE.fillRect(x + rng() * (w - silW), y + h - silH, silW, silH);
          }
        }

        // Crisp dark recessed mullions / muntin bars
        ctxA.fillStyle = style === 'colonial' ? '#cfc2aa' : style === 'deco' ? '#524432' : '#121a24';
        ctxE.fillStyle = '#000000';
        const bar = Math.max(1.8, size * 0.0045);
        if (style === 'colonial') {
          ctxA.fillRect(x + w * 0.5 - bar * 0.5, y, bar, h);
          ctxA.fillRect(x, y + h * 0.35, w, bar);
          ctxA.fillRect(x, y + h * 0.68, w, bar);
          ctxE.fillRect(x + w * 0.5 - bar * 0.5, y, bar, h);
          ctxE.fillRect(x, y + h * 0.35, w, bar);
          ctxE.fillRect(x, y + h * 0.68, w, bar);
        } else if (style === 'deco') {
          ctxA.fillRect(x + w * 0.5 - bar * 0.5, y, bar, h);
          ctxA.fillRect(x, y + h * 0.5, w, bar);
          ctxE.fillRect(x + w * 0.5 - bar * 0.5, y, bar, h);
          ctxE.fillRect(x, y + h * 0.5, w, bar);
        } else {
          ctxA.fillRect(x + w * 0.5 - bar * 0.4, y, bar * 0.8, h);
          ctxE.fillRect(x + w * 0.5 - bar * 0.4, y, bar * 0.8, h);
        }
      }
    }

    const map = configureTexture(cAlb, true, 1, this.maxAnisotropy);
    const emissiveMap = configureTexture(cEm, true, 1, this.maxAnisotropy);
    const roughnessMap = configureTexture(cR, false, 1, this.maxAnisotropy);
    this.extras.set(keyMap, map);
    this.extras.set(keyEm, emissiveMap);
    this.extras.set(keyR, roughnessMap);
    return { map, emissiveMap, roughnessMap };
  }

  public getDistrictFacadeMaps(archetype: CityFacadeArchetype): PBRTextureSet {
    let set = this.districtFacades.get(archetype);
    if (!set) {
      set = this.buildDistrictFacadeSet(archetype);
      this.districtFacades.set(archetype, set);
    }
    return set;
  }

  public getRoadSurfaceTextures(): {
    asphaltRoad: PBRTextureSet;
    sidewalk: PBRTextureSet;
    railBed: PBRTextureSet;
  } {
    const kAsphA = '__road_asph_a';
    if (!this.extras.has(kAsphA)) {
      this.buildRoadSurfaceExtras();
    }
    return {
      asphaltRoad: {
        map: this.extras.get('__road_asph_a')!,
        normalMap: this.extras.get('__road_asph_n')!,
        roughnessMap: this.extras.get('__road_asph_r')!,
      },
      sidewalk: {
        map: this.extras.get('__road_walk_a')!,
        normalMap: this.extras.get('__road_walk_n')!,
        roughnessMap: this.extras.get('__road_walk_r')!,
      },
      railBed: {
        map: this.extras.get('__road_rail_a')!,
        normalMap: this.extras.get('__road_rail_n')!,
        roughnessMap: this.extras.get('__road_rail_r')!,
      },
    };
  }

  public getRoofTexture(): PBRTextureSet {
    if (!this.extras.has('__roof_a')) {
      const size = 256;
      const cA = createCanvas(size);
      const cR = createCanvas(size);
      const ctxA = cA.getContext('2d')!;
      const ctxR = cR.getContext('2d')!;
      const imgA = ctxA.createImageData(size, size);
      const imgR = ctxR.createImageData(size, size);
      const height = new Float32Array(size * size);
      const fbm = makeTileFbm(4507, 8, 4);
      const grit = makeTileNoise(4519, 128);

      for (let y = 0; y < size; y++) {
        const v = y / size;
        const seamY = ((v * 6) % 1) < 0.035;
        for (let x = 0; x < size; x++) {
          const u = x / size;
          const seamX = ((u * 6) % 1) < 0.025;
          const n = fbm(u, v);
          const g = grit(u, v);
          const edgeBorder = u < 0.05 || u > 0.95 || v < 0.05 || v > 0.95;
          const lum = (edgeBorder ? 42 : 52 + n * 24 + (g - 0.5) * 16) * (seamY || seamX ? 0.84 : 1.0);
          const idx = (y * size + x) * 4;
          imgA.data[idx] = clamp255(lum * 0.98);
          imgA.data[idx + 1] = clamp255(lum * 1.0);
          imgA.data[idx + 2] = clamp255(lum * 1.07);
          imgA.data[idx + 3] = 255;
          height[y * size + x] = (edgeBorder ? 0.85 : 0.45) + g * 0.25 - (seamY ? 0.14 : 0);
          const rv = clamp255(214 + g * 28);
          imgR.data[idx] = imgR.data[idx + 1] = imgR.data[idx + 2] = rv;
          imgR.data[idx + 3] = 255;
        }
      }
      ctxA.putImageData(imgA, 0, 0);
      ctxR.putImageData(imgR, 0, 0);
      const set = this.finalizeSet(size, cA, height, cR, 1.2);
      this.extras.set('__roof_a', set.map);
      this.extras.set('__roof_n', set.normalMap);
      this.extras.set('__roof_r', set.roughnessMap);
    }
    return {
      map: this.extras.get('__roof_a')!,
      normalMap: this.extras.get('__roof_n')!,
      roughnessMap: this.extras.get('__roof_r')!,
    };
  }

  public dispose(): void {
    for (const set of this.sets.values()) {
      set.map.dispose();
      set.normalMap.dispose();
      set.roughnessMap.dispose();
      set.emissiveMap?.dispose();
    }
    this.sets.clear();
    for (const set of this.districtFacades.values()) {
      set.map.dispose();
      set.normalMap.dispose();
      set.roughnessMap.dispose();
      set.emissiveMap?.dispose();
    }
    this.districtFacades.clear();
    for (const tex of this.extras.values()) {
      tex.dispose();
    }
    this.extras.clear();
  }

  private generateSurface(id: TextureSurfaceId): PBRTextureSet {
    switch (id) {
      case 'colonial_brick':
        return this.buildColonialBrick();
      case 'clapboard':
        return this.buildClapboard();
      case 'limestone':
        return this.buildLimestone();
      case 'marble':
        return this.buildMarble();
      case 'deco_terracotta':
        return this.buildDecoTerracotta();
      case 'verdigris_copper':
        return this.buildVerdigrisCopper();
      case 'timber_plank':
        return this.buildTimberPlank();
      case 'red_sandstone':
        return this.buildRedSandstone();
      case 'cobblestone':
        return this.buildCobblestone();
      case 'asphalt':
        return this.buildAsphalt();
      case 'glass_curtain':
        return this.buildGlassCurtain();
      case 'resin_grain':
        return this.buildResinGrain();
      case 'walnut_wood':
        return this.buildWalnutWood();
      case 'brushed_brass':
        return this.buildBrushedBrass();
    }
  }

  private finalizeSet(
    size: number,
    albedoCanvas: HTMLCanvasElement,
    height: Float32Array,
    roughCanvas: HTMLCanvasElement,
    normalStrength: number,
    emissiveCanvas?: HTMLCanvasElement
  ): PBRTextureSet {
    const normalCanvas = heightToNormalCanvas(height, size, normalStrength);
    return {
      map: configureTexture(albedoCanvas, true, 1, this.maxAnisotropy),
      normalMap: configureTexture(normalCanvas, false, 1, this.maxAnisotropy),
      roughnessMap: configureTexture(roughCanvas, false, 1, this.maxAnisotropy),
      emissiveMap: emissiveCanvas
        ? configureTexture(emissiveCanvas, true, 1, this.maxAnisotropy)
        : undefined,
    };
  }

  private buildColonialBrick(): PBRTextureSet {
    const size = 256;
    const cA = createCanvas(size);
    const cR = createCanvas(size);
    const ctxA = cA.getContext('2d')!;
    const ctxR = cR.getContext('2d')!;
    const imgA = ctxA.createImageData(size, size);
    const imgR = ctxR.createImageData(size, size);
    const height = new Float32Array(size * size);
    const fbm = makeTileFbm(101, 8, 4);
    const fine = makeTileNoise(107, 64);

    const rows = 16;
    const cols = 8;
    const brickTones = new Float32Array(rows * cols);
    const rng = createRng(177601);
    for (let i = 0; i < brickTones.length; i++) brickTones[i] = rng();

    for (let y = 0; y < size; y++) {
      const v = y / size;
      const row = Math.floor(v * rows);
      const localY = (v * rows) - row;
      const offset = (row % 2) * 0.5;

      for (let x = 0; x < size; x++) {
        const u = x / size;
        const colF = (u * cols + offset) % cols;
        const col = Math.floor(colF);
        const localX = colF - col;

        const isMortar = localY < 0.13 || localY > 0.94 || localX < 0.055 || localX > 0.965;
        const n = fbm(u, v);
        const grain = fine(u, v);
        const tone = brickTones[row * cols + col];
        const idx = (y * size + x) * 4;

        if (isMortar) {
          const m = 175 + (n - 0.5) * 34 + (grain - 0.5) * 14;
          imgA.data[idx] = clamp255(m);
          imgA.data[idx + 1] = clamp255(m * 0.94);
          imgA.data[idx + 2] = clamp255(m * 0.84);
          imgA.data[idx + 3] = 255;
          height[y * size + x] = 0.22 + grain * 0.08;
          const rv = clamp255(232 + grain * 18);
          imgR.data[idx] = imgR.data[idx + 1] = imgR.data[idx + 2] = rv;
          imgR.data[idx + 3] = 255;
        } else {
          // Hand-molded brick palette: warm terracotta, burnt sienna, occasional clinker brick
          const isClinker = tone > 0.88;
          const baseR = isClinker ? 98 : lerp(138, 178, tone);
          const baseG = isClinker ? 64 : lerp(68, 94, tone);
          const baseB = isClinker ? 52 : lerp(52, 70, tone);
          const wash = 0.84 + n * 0.30;
          imgA.data[idx] = clamp255(baseR * wash + (grain - 0.5) * 14);
          imgA.data[idx + 1] = clamp255(baseG * wash + (grain - 0.5) * 10);
          imgA.data[idx + 2] = clamp255(baseB * wash + (grain - 0.5) * 9);
          imgA.data[idx + 3] = 255;

          // Subtle bevel near mortar edge
          const edgeX = Math.min(localX - 0.055, 0.965 - localX);
          const edgeY = Math.min(localY - 0.13, 0.94 - localY);
          const bevel = Math.min(1, Math.min(edgeX * 14, edgeY * 10));
          height[y * size + x] = 0.65 + bevel * 0.25 + (n - 0.5) * 0.12 + grain * 0.06;

          const rv = clamp255(lerp(188, 226, 1 - tone * 0.3 + grain * 0.2));
          imgR.data[idx] = imgR.data[idx + 1] = imgR.data[idx + 2] = rv;
          imgR.data[idx + 3] = 255;
        }
      }
    }

    ctxA.putImageData(imgA, 0, 0);
    ctxR.putImageData(imgR, 0, 0);
    return this.finalizeSet(size, cA, height, cR, 2.2);
  }

  private buildClapboard(): PBRTextureSet {
    const size = 256;
    const cA = createCanvas(size);
    const cR = createCanvas(size);
    const ctxA = cA.getContext('2d')!;
    const ctxR = cR.getContext('2d')!;
    const imgA = ctxA.createImageData(size, size);
    const imgR = ctxR.createImageData(size, size);
    const height = new Float32Array(size * size);
    const fbm = makeTileFbm(211, 8, 4);
    const grain = makeTileNoise(223, 64);

    const planks = 14;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      const pIdx = Math.floor(v * planks);
      const localY = v * planks - pIdx;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const streak = fbm(u * 0.35 + pIdx * 0.17, v * 3.0);
        const micro = grain(u, v);
        // Overlapping beveled clapboard profile
        const shadowLip = localY < 0.14 ? lerp(0.62, 1.0, localY / 0.14) : 1.0;
        const plankTone = 0.94 + Math.sin(pIdx * 2.7) * 0.04;
        const base = (212 + (streak - 0.5) * 26 + (micro - 0.5) * 10) * shadowLip * plankTone;
        const idx = (y * size + x) * 4;
        imgA.data[idx] = clamp255(base);
        imgA.data[idx + 1] = clamp255(base * 0.97);
        imgA.data[idx + 2] = clamp255(base * 0.91);
        imgA.data[idx + 3] = 255;

        height[y * size + x] = 0.25 + localY * 0.65 + (streak - 0.5) * 0.08;
        const rv = clamp255(198 + (1 - shadowLip) * 38 + micro * 16);
        imgR.data[idx] = imgR.data[idx + 1] = imgR.data[idx + 2] = rv;
        imgR.data[idx + 3] = 255;
      }
    }
    ctxA.putImageData(imgA, 0, 0);
    ctxR.putImageData(imgR, 0, 0);
    return this.finalizeSet(size, cA, height, cR, 1.8);
  }

  private buildLimestone(): PBRTextureSet {
    const size = 256;
    const cA = createCanvas(size);
    const cR = createCanvas(size);
    const ctxA = cA.getContext('2d')!;
    const ctxR = cR.getContext('2d')!;
    const imgA = ctxA.createImageData(size, size);
    const imgR = ctxR.createImageData(size, size);
    const height = new Float32Array(size * size);
    const fbm = makeTileFbm(307, 6, 4);
    const pore = makeTileNoise(313, 64);

    const rows = 8;
    const cols = 4;
    const rng = createRng(3071);
    const blockTint = new Float32Array(rows * cols);
    for (let i = 0; i < blockTint.length; i++) blockTint[i] = 0.92 + rng() * 0.14;

    for (let y = 0; y < size; y++) {
      const v = y / size;
      const r = Math.floor(v * rows);
      const ly = v * rows - r;
      const off = (r % 2) * 0.5;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const cf = (u * cols + off) % cols;
        const c = Math.floor(cf);
        const lx = cf - c;
        const seam = ly < 0.045 || lx < 0.035;
        const n = fbm(u, v);
        const p = pore(u, v);
        const bt = blockTint[r * cols + c];
        const shade = (seam ? 0.78 : 1.0) * bt * (0.9 + n * 0.18);
        const idx = (y * size + x) * 4;
        imgA.data[idx] = clamp255(218 * shade + (p - 0.5) * 10);
        imgA.data[idx + 1] = clamp255(208 * shade + (p - 0.5) * 9);
        imgA.data[idx + 2] = clamp255(188 * shade + (p - 0.5) * 8);
        imgA.data[idx + 3] = 255;

        height[y * size + x] = (seam ? 0.25 : 0.76) + (n - 0.5) * 0.12 + p * 0.05;
        const rv = clamp255(186 + p * 28 + (seam ? 35 : 0));
        imgR.data[idx] = imgR.data[idx + 1] = imgR.data[idx + 2] = rv;
        imgR.data[idx + 3] = 255;
      }
    }
    ctxA.putImageData(imgA, 0, 0);
    ctxR.putImageData(imgR, 0, 0);
    return this.finalizeSet(size, cA, height, cR, 1.4);
  }

  private buildMarble(): PBRTextureSet {
    const size = 256;
    const cA = createCanvas(size);
    const cR = createCanvas(size);
    const ctxA = cA.getContext('2d')!;
    const ctxR = cR.getContext('2d')!;
    const imgA = ctxA.createImageData(size, size);
    const imgR = ctxR.createImageData(size, size);
    const height = new Float32Array(size * size);
    const fbm1 = makeTileFbm(401, 4, 4);
    const fbm2 = makeTileFbm(409, 8, 3);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const warp = fbm1(u, v) * 2.2;
        const veinRaw = Math.abs(Math.sin((u * 3.0 + v * 1.5 + warp) * Math.PI));
        const vein = Math.pow(1 - veinRaw, 6.0);
        const softCloud = fbm2(u, v);
        const seam = ((v * 6) % 1) < 0.025 || (((u * 3 + Math.floor(v * 6) * 0.5) % 1) < 0.018);

        const baseR = lerp(242, 188, vein * 0.55) * (0.94 + softCloud * 0.08) * (seam ? 0.85 : 1);
        const baseG = lerp(238, 184, vein * 0.55) * (0.94 + softCloud * 0.08) * (seam ? 0.85 : 1);
        const baseB = lerp(228, 178, vein * 0.5) * (0.94 + softCloud * 0.08) * (seam ? 0.85 : 1);

        const idx = (y * size + x) * 4;
        imgA.data[idx] = clamp255(baseR);
        imgA.data[idx + 1] = clamp255(baseG);
        imgA.data[idx + 2] = clamp255(baseB);
        imgA.data[idx + 3] = 255;

        height[y * size + x] = (seam ? 0.35 : 0.82) - vein * 0.06 + softCloud * 0.04;
        const rv = clamp255(132 + vein * 28 + (seam ? 60 : 0) + softCloud * 18);
        imgR.data[idx] = imgR.data[idx + 1] = imgR.data[idx + 2] = rv;
        imgR.data[idx + 3] = 255;
      }
    }
    ctxA.putImageData(imgA, 0, 0);
    ctxR.putImageData(imgR, 0, 0);
    return this.finalizeSet(size, cA, height, cR, 0.9);
  }

  private buildDecoTerracotta(): PBRTextureSet {
    const size = 256;
    const cA = createCanvas(size);
    const cR = createCanvas(size);
    const ctxA = cA.getContext('2d')!;
    const ctxR = cR.getContext('2d')!;
    const imgA = ctxA.createImageData(size, size);
    const imgR = ctxR.createImageData(size, size);
    const height = new Float32Array(size * size);
    const fbm = makeTileFbm(503, 8, 3);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      const band = (v * 4) % 1;
      const isSpandrel = band > 0.78;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const flute = Math.sin(u * Math.PI * 32) * 0.5 + 0.5;
        const chevron = Math.abs(((u * 8) % 1) - 0.5) * 2;
        const isBrassTrim = isSpandrel && Math.abs(band - 0.89 - chevron * 0.05) < 0.025;
        const n = fbm(u, v);

        const idx = (y * size + x) * 4;
        if (isBrassTrim) {
          imgA.data[idx] = clamp255(212 + n * 24);
          imgA.data[idx + 1] = clamp255(168 + n * 20);
          imgA.data[idx + 2] = clamp255(94 + n * 14);
          imgA.data[idx + 3] = 255;
          height[y * size + x] = 0.92;
          imgR.data[idx] = imgR.data[idx + 1] = imgR.data[idx + 2] = 78;
          imgR.data[idx + 3] = 255;
        } else {
          const shade = (isSpandrel ? 0.76 : 0.92 + flute * 0.14) * (0.9 + n * 0.16);
          imgA.data[idx] = clamp255(210 * shade);
          imgA.data[idx + 1] = clamp255(192 * shade);
          imgA.data[idx + 2] = clamp255(164 * shade);
          imgA.data[idx + 3] = 255;
          height[y * size + x] = isSpandrel ? 0.45 + chevron * 0.25 : 0.62 + flute * 0.25;
          const rv = clamp255(172 + n * 30);
          imgR.data[idx] = imgR.data[idx + 1] = imgR.data[idx + 2] = rv;
          imgR.data[idx + 3] = 255;
        }
      }
    }
    ctxA.putImageData(imgA, 0, 0);
    ctxR.putImageData(imgR, 0, 0);
    return this.finalizeSet(size, cA, height, cR, 1.9);
  }

  private buildVerdigrisCopper(): PBRTextureSet {
    const size = 256;
    const cA = createCanvas(size);
    const cR = createCanvas(size);
    const ctxA = cA.getContext('2d')!;
    const ctxR = cR.getContext('2d')!;
    const imgA = ctxA.createImageData(size, size);
    const imgR = ctxR.createImageData(size, size);
    const height = new Float32Array(size * size);
    const fbm = makeTileFbm(601, 6, 4);
    const streak = makeTileFbm(613, 12, 3);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const mottle = fbm(u, v);
        const drip = streak(u * 2.0, v * 0.5);
        const seam = ((u * 8) % 1) < 0.04;
        const patina = Math.min(1, Math.max(0, mottle * 0.75 + drip * 0.35));

        const r = lerp(74, 114, patina) * (seam ? 0.65 : 1);
        const g = lerp(112, 178, patina) * (seam ? 0.72 : 1);
        const b = lerp(100, 154, patina) * (seam ? 0.72 : 1);

        const idx = (y * size + x) * 4;
        imgA.data[idx] = clamp255(r);
        imgA.data[idx + 1] = clamp255(g);
        imgA.data[idx + 2] = clamp255(b);
        imgA.data[idx + 3] = 255;

        height[y * size + x] = (seam ? 0.92 : 0.55) + patina * 0.14;
        const rv = clamp255(lerp(135, 218, patina));
        imgR.data[idx] = imgR.data[idx + 1] = imgR.data[idx + 2] = rv;
        imgR.data[idx + 3] = 255;
      }
    }
    ctxA.putImageData(imgA, 0, 0);
    ctxR.putImageData(imgR, 0, 0);
    return this.finalizeSet(size, cA, height, cR, 1.5);
  }

  private buildTimberPlank(): PBRTextureSet {
    const size = 256;
    const cA = createCanvas(size);
    const cR = createCanvas(size);
    const ctxA = cA.getContext('2d')!;
    const ctxR = cR.getContext('2d')!;
    const imgA = ctxA.createImageData(size, size);
    const imgR = ctxR.createImageData(size, size);
    const height = new Float32Array(size * size);
    const fbm = makeTileFbm(701, 8, 4);

    const planks = 10;
    const rng = createRng(7019);
    const plankShift = Array.from({ length: planks }, () => rng() * 0.3);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      const p = Math.floor(v * planks);
      const ly = v * planks - p;
      const gap = ly < 0.06 || ly > 0.96;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const grain = fbm(u * 0.5 + plankShift[p], v * 4.5);
        const crossJoint = Math.abs(((u + plankShift[p] * 2) % 1) - 0.5) < 0.008;
        const isGap = gap || crossJoint;
        const tone = 0.85 + (p % 3) * 0.07 + grain * 0.22;

        const idx = (y * size + x) * 4;
        if (isGap) {
          imgA.data[idx] = 42;
          imgA.data[idx + 1] = 32;
          imgA.data[idx + 2] = 24;
          imgA.data[idx + 3] = 255;
          height[y * size + x] = 0.12;
          imgR.data[idx] = imgR.data[idx + 1] = imgR.data[idx + 2] = 242;
          imgR.data[idx + 3] = 255;
        } else {
          imgA.data[idx] = clamp255(126 * tone);
          imgA.data[idx + 1] = clamp255(94 * tone);
          imgA.data[idx + 2] = clamp255(68 * tone);
          imgA.data[idx + 3] = 255;
          height[y * size + x] = 0.58 + grain * 0.30;
          const rv = clamp255(196 + grain * 36);
          imgR.data[idx] = imgR.data[idx + 1] = imgR.data[idx + 2] = rv;
          imgR.data[idx + 3] = 255;
        }
      }
    }
    ctxA.putImageData(imgA, 0, 0);
    ctxR.putImageData(imgR, 0, 0);
    return this.finalizeSet(size, cA, height, cR, 2.0);
  }

  private buildRedSandstone(): PBRTextureSet {
    const size = 256;
    const cA = createCanvas(size);
    const cR = createCanvas(size);
    const ctxA = cA.getContext('2d')!;
    const ctxR = cR.getContext('2d')!;
    const imgA = ctxA.createImageData(size, size);
    const imgR = ctxR.createImageData(size, size);
    const height = new Float32Array(size * size);
    const fbm = makeTileFbm(809, 6, 4);
    const cracks = makeTileNoise(821, 32);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const warp = (fbm(u, v) - 0.5) * 0.14;
        const strataCoord = v * 12.0 + warp * 8.0;
        const band1 = Math.sin(strataCoord * Math.PI) * 0.5 + 0.5;
        const band2 = Math.sin(strataCoord * Math.PI * 2.7 + 1.3) * 0.5 + 0.5;
        const cr = cracks(u * 2.0, v * 0.5);

        // Navajo red-rock strata: iron terracotta, burnt ochre, dusty buff
        const r = lerp(142, 206, band1 * 0.7 + band2 * 0.3) * (0.88 + cr * 0.22);
        const g = lerp(66, 122, band1 * 0.6 + band2 * 0.4) * (0.88 + cr * 0.22);
        const b = lerp(42, 82, band2 * 0.7 + band1 * 0.3) * (0.88 + cr * 0.22);

        const idx = (y * size + x) * 4;
        imgA.data[idx] = clamp255(r);
        imgA.data[idx + 1] = clamp255(g);
        imgA.data[idx + 2] = clamp255(b);
        imgA.data[idx + 3] = 255;

        height[y * size + x] = 0.4 + band1 * 0.35 + band2 * 0.15 + (cr - 0.5) * 0.15;
        const rv = clamp255(204 + cr * 32);
        imgR.data[idx] = imgR.data[idx + 1] = imgR.data[idx + 2] = rv;
        imgR.data[idx + 3] = 255;
      }
    }
    ctxA.putImageData(imgA, 0, 0);
    ctxR.putImageData(imgR, 0, 0);
    return this.finalizeSet(size, cA, height, cR, 2.3);
  }

  private buildCobblestone(): PBRTextureSet {
    const size = 256;
    const cA = createCanvas(size);
    const cR = createCanvas(size);
    const ctxA = cA.getContext('2d')!;
    const ctxR = cR.getContext('2d')!;
    const imgA = ctxA.createImageData(size, size);
    const imgR = ctxR.createImageData(size, size);
    const height = new Float32Array(size * size);
    const fbm = makeTileFbm(907, 8, 3);

    const rows = 14;
    const cols = 10;
    const rng = createRng(9073);
    const stoneTone = new Float32Array(rows * cols);
    for (let i = 0; i < stoneTone.length; i++) stoneTone[i] = 0.78 + rng() * 0.34;

    for (let y = 0; y < size; y++) {
      const v = y / size;
      const r = Math.floor(v * rows);
      const ly = v * rows - r;
      const off = (r % 2) * 0.5;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const cf = (u * cols + off) % cols;
        const c = Math.floor(cf);
        const lx = cf - c;

        // Rounded cobble pillow height
        const dx = (lx - 0.5) * 2;
        const dy = (ly - 0.5) * 2;
        const pillow = Math.max(0, 1 - (dx * dx * 0.85 + dy * dy * 0.92));
        const n = fbm(u, v);
        const st = stoneTone[r * cols + c];
        const idx = (y * size + x) * 4;

        if (pillow < 0.12) {
          imgA.data[idx] = 52;
          imgA.data[idx + 1] = 48;
          imgA.data[idx + 2] = 44;
          imgA.data[idx + 3] = 255;
          height[y * size + x] = 0.1;
          imgR.data[idx] = imgR.data[idx + 1] = imgR.data[idx + 2] = 238;
          imgR.data[idx + 3] = 255;
        } else {
          const dom = Math.pow(pillow, 0.45);
          const lum = (104 + dom * 34 + (n - 0.5) * 20) * st;
          imgA.data[idx] = clamp255(lum * 1.03);
          imgA.data[idx + 1] = clamp255(lum * 0.99);
          imgA.data[idx + 2] = clamp255(lum * 0.94);
          imgA.data[idx + 3] = 255;
          height[y * size + x] = 0.25 + dom * 0.65 + (n - 0.5) * 0.08;
          const rv = clamp255(178 + (1 - dom) * 45);
          imgR.data[idx] = imgR.data[idx + 1] = imgR.data[idx + 2] = rv;
          imgR.data[idx + 3] = 255;
        }
      }
    }
    ctxA.putImageData(imgA, 0, 0);
    ctxR.putImageData(imgR, 0, 0);
    return this.finalizeSet(size, cA, height, cR, 2.5);
  }

  private buildAsphalt(): PBRTextureSet {
    const size = 256;
    const cA = createCanvas(size);
    const cR = createCanvas(size);
    const ctxA = cA.getContext('2d')!;
    const ctxR = cR.getContext('2d')!;
    const imgA = ctxA.createImageData(size, size);
    const imgR = ctxR.createImageData(size, size);
    const height = new Float32Array(size * size);
    const fbm = makeTileFbm(1009, 8, 4);
    const grit = makeTileNoise(1019, 128);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const n = fbm(u, v);
        const g = grit(u, v);
        const lum = 54 + n * 24 + (g - 0.5) * 18;
        const idx = (y * size + x) * 4;
        imgA.data[idx] = clamp255(lum * 0.98);
        imgA.data[idx + 1] = clamp255(lum);
        imgA.data[idx + 2] = clamp255(lum * 1.05);
        imgA.data[idx + 3] = 255;
        height[y * size + x] = 0.45 + g * 0.35 + (n - 0.5) * 0.15;
        const rv = clamp255(202 + g * 34);
        imgR.data[idx] = imgR.data[idx + 1] = imgR.data[idx + 2] = rv;
        imgR.data[idx + 3] = 255;
      }
    }
    ctxA.putImageData(imgA, 0, 0);
    ctxR.putImageData(imgR, 0, 0);
    return this.finalizeSet(size, cA, height, cR, 1.3);
  }

  private buildGlassCurtain(): PBRTextureSet {
    const { map, emissiveMap, roughnessMap } = this.getWindowMaps('modern');
    const size = 256;
    const height = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      const fy = (y / size) * 10;
      const ly = fy - Math.floor(fy);
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * 8;
        const lx = fx - Math.floor(fx);
        const isMullion = lx < 0.08 || lx > 0.92 || ly < 0.12 || ly > 0.88;
        height[y * size + x] = isMullion ? 0.9 : 0.35;
      }
    }
    const normalCanvas = heightToNormalCanvas(height, size, 1.6);
    return {
      map,
      normalMap: configureTexture(normalCanvas, false, 1, this.maxAnisotropy),
      roughnessMap,
      emissiveMap,
    };
  }

  private buildResinGrain(): PBRTextureSet {
    const size = 256;
    const cA = createCanvas(size);
    const cR = createCanvas(size);
    const ctxA = cA.getContext('2d')!;
    const ctxR = cR.getContext('2d')!;
    const imgA = ctxA.createImageData(size, size);
    const imgR = ctxR.createImageData(size, size);
    const height = new Float32Array(size * size);
    const fbm = makeTileFbm(1201, 16, 4);
    const tooth = makeTileNoise(1213, 128);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const n = fbm(u, v);
        const t = tooth(u, v);
        const val = 232 + (n - 0.5) * 18 + (t - 0.5) * 12;
        const idx = (y * size + x) * 4;
        imgA.data[idx] = clamp255(val);
        imgA.data[idx + 1] = clamp255(val * 0.99);
        imgA.data[idx + 2] = clamp255(val * 0.97);
        imgA.data[idx + 3] = 255;
        height[y * size + x] = 0.5 + (n - 0.5) * 0.28 + (t - 0.5) * 0.25;
        const rv = clamp255(198 + (t - 0.5) * 26);
        imgR.data[idx] = imgR.data[idx + 1] = imgR.data[idx + 2] = rv;
        imgR.data[idx + 3] = 255;
      }
    }
    ctxA.putImageData(imgA, 0, 0);
    ctxR.putImageData(imgR, 0, 0);
    return this.finalizeSet(size, cA, height, cR, 1.1);
  }

  private buildWalnutWood(): PBRTextureSet {
    const size = 256;
    const cA = createCanvas(size);
    const cR = createCanvas(size);
    const ctxA = cA.getContext('2d')!;
    const ctxR = cR.getContext('2d')!;
    const imgA = ctxA.createImageData(size, size);
    const imgR = ctxR.createImageData(size, size);
    const height = new Float32Array(size * size);
    const fbm = makeTileFbm(1301, 4, 4);
    const fiber = makeTileNoise(1319, 64);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const warp = fbm(u * 0.4, v * 1.8) * 3.0;
        const ring = Math.sin((v * 14.0 + warp) * Math.PI) * 0.5 + 0.5;
        const fib = fiber(u * 0.35, v * 4.0);
        const dark = ring * 0.72 + fib * 0.28;

        // Smithsonian deep espresso walnut
        const idx = (y * size + x) * 4;
        imgA.data[idx] = clamp255(lerp(36, 78, dark));
        imgA.data[idx + 1] = clamp255(lerp(22, 50, dark));
        imgA.data[idx + 2] = clamp255(lerp(15, 34, dark));
        imgA.data[idx + 3] = 255;

        height[y * size + x] = 0.45 + dark * 0.28;
        const rv = clamp255(lerp(96, 142, 1 - dark));
        imgR.data[idx] = imgR.data[idx + 1] = imgR.data[idx + 2] = rv;
        imgR.data[idx + 3] = 255;
      }
    }
    ctxA.putImageData(imgA, 0, 0);
    ctxR.putImageData(imgR, 0, 0);
    return this.finalizeSet(size, cA, height, cR, 0.9);
  }

  private buildBrushedBrass(): PBRTextureSet {
    const size = 256;
    const cA = createCanvas(size);
    const cR = createCanvas(size);
    const ctxA = cA.getContext('2d')!;
    const ctxR = cR.getContext('2d')!;
    const imgA = ctxA.createImageData(size, size);
    const imgR = ctxR.createImageData(size, size);
    const height = new Float32Array(size * size);
    const brush = makeTileNoise(1409, 64);
    const patina = makeTileFbm(1423, 6, 3);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const b = brush(u * 0.15, v * 4.0);
        const p = patina(u, v);
        const sheen = 0.88 + b * 0.16 + (p - 0.5) * 0.1;

        const idx = (y * size + x) * 4;
        imgA.data[idx] = clamp255(214 * sheen);
        imgA.data[idx + 1] = clamp255(168 * sheen);
        imgA.data[idx + 2] = clamp255(92 * sheen);
        imgA.data[idx + 3] = 255;

        height[y * size + x] = 0.5 + (b - 0.5) * 0.18;
        const rv = clamp255(lerp(58, 102, 1 - b * 0.5 + (1 - p) * 0.35));
        imgR.data[idx] = imgR.data[idx + 1] = imgR.data[idx + 2] = rv;
        imgR.data[idx + 3] = 255;
      }
    }
    ctxA.putImageData(imgA, 0, 0);
    ctxR.putImageData(imgR, 0, 0);
    return this.finalizeSet(size, cA, height, cR, 0.7);
  }

  // --------------------------------------------------------------------------
  // Real-World City District Architectural Facade Sheets (512x512 PBR + Emissive)
  // Row 7 (bottom 1/8th) = Ground-Floor Shopfront / Rusticated Lobby / Stoop
  // Rows 0..6 (upper 7/8ths) = Architectural Upper Stories + Cornice Band
  // --------------------------------------------------------------------------

  private buildDistrictFacadeSet(archetype: CityFacadeArchetype): PBRTextureSet {
    const size = 512;
    const cA = createCanvas(size);
    const cE = createCanvas(size);
    const cR = createCanvas(size);
    const ctxA = cA.getContext('2d')!;
    const ctxE = cE.getContext('2d')!;
    const ctxR = cR.getContext('2d')!;
    const height = new Float32Array(size * size);

    const seedMap: Record<CityFacadeArchetype, number> = {
      historic_brick: 17761,
      brownstone: 18482,
      beaux_arts: 18983,
      art_deco: 19314,
      modern_glass: 20265,
      warehouse: 18896,
      civic: 19227,
      pier_shed: 19058,
    };
    const rng = createRng(seedMap[archetype]);
    const fbm = makeTileFbm(seedMap[archetype] + 97, 8, 3);

    const cols =
      archetype === 'modern_glass'
        ? 8
        : archetype === 'art_deco' || archetype === 'civic'
          ? 6
          : archetype === 'pier_shed'
            ? 5
            : 4;
    const rows = 8; // Bottom row (r === 7) = ground floor storefront/lobby; rows 0..6 = upper stories
    const cellW = size / cols;
    const cellH = size / rows;

    // 1. Base Masonry / Curtain-Wall Wall Tone + Subtle Weathering
    const baseWallMap: Record<CityFacadeArchetype, [number, number, number]> = {
      historic_brick: [152, 78, 58],
      brownstone: [112, 76, 58],
      beaux_arts: [198, 186, 164],
      art_deco: [184, 170, 146],
      modern_glass: [32, 46, 66],
      warehouse: [132, 74, 54],
      civic: [204, 198, 186],
      pier_shed: [108, 114, 118],
    };
    const [bR, bG, bB] = baseWallMap[archetype];

    // Paint textured masonry/panel backdrop directly into ImageData for crisp stone/brick tooth
    const imgA = ctxA.createImageData(size, size);
    const imgR = ctxR.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      const v = y / size;
      const brickRow = Math.floor(v * 64);
      const brickLy = v * 64 - brickRow;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const n = fbm(u, v);
        let shade = 0.88 + n * 0.22;
        let hVal = 0.68 + (n - 0.5) * 0.10;
        let rough = archetype === 'modern_glass' ? 112 : 204;

        if (archetype === 'historic_brick' || archetype === 'warehouse') {
          const brickColF = (u * 32 + (brickRow % 2) * 0.5) % 32;
          const brickLx = brickColF - Math.floor(brickColF);
          const mortar = brickLy < 0.14 || brickLx < 0.06;
          if (mortar) {
            shade *= 0.78;
            hVal = 0.34;
            rough = 232;
          }
        } else if (archetype === 'brownstone' || archetype === 'beaux_arts' || archetype === 'civic') {
          const stoneLy = (v * 32) % 1;
          const stoneLx = ((u * 16 + (Math.floor(v * 32) % 2) * 0.5) % 1);
          if (stoneLy < 0.06 || stoneLx < 0.03) {
            shade *= 0.80;
            hVal = 0.38;
            rough = 224;
          }
        } else if (archetype === 'art_deco') {
          const flute = Math.sin(u * Math.PI * 48) * 0.5 + 0.5;
          shade *= 0.90 + flute * 0.16;
          hVal = 0.62 + flute * 0.18;
          rough = 176;
        } else if (archetype === 'pier_shed') {
          const corr = Math.sin(u * Math.PI * 96) * 0.5 + 0.5;
          shade *= 0.86 + corr * 0.22;
          hVal = 0.55 + corr * 0.26;
          rough = 178;
        } else if (archetype === 'modern_glass') {
          rough = 92;
          hVal = 0.78;
        }

        const idx = (y * size + x) * 4;
        imgA.data[idx] = clamp255(bR * shade);
        imgA.data[idx + 1] = clamp255(bG * shade);
        imgA.data[idx + 2] = clamp255(bB * shade);
        imgA.data[idx + 3] = 255;

        imgR.data[idx] = imgR.data[idx + 1] = imgR.data[idx + 2] = clamp255(rough + (n - 0.5) * 26);
        imgR.data[idx + 3] = 255;
        height[y * size + x] = hVal;
      }
    }
    ctxA.putImageData(imgA, 0, 0);
    ctxR.putImageData(imgR, 0, 0);

    ctxE.fillStyle = '#000000';
    ctxE.fillRect(0, 0, size, size);

    // Helper to stamp a recessed height patch
    const setHeightRect = (rx: number, ry: number, rw: number, rh: number, val: number) => {
      const x0 = Math.max(0, Math.floor(rx));
      const y0 = Math.max(0, Math.floor(ry));
      const x1 = Math.min(size, Math.ceil(rx + rw));
      const y1 = Math.min(size, Math.ceil(ry + rh));
      for (let yy = y0; yy < y1; yy++) {
        const off = yy * size;
        for (let xx = x0; xx < x1; xx++) {
          height[off + xx] = val;
        }
      }
    };

    // 2. Architectural Pilasters, Stringcourses, Bronze Spandrels & Top Cornice
    const corniceH = Math.round(cellH * 0.22);
    ctxA.fillStyle =
      archetype === 'modern_glass'
        ? '#1a2534'
        : archetype === 'historic_brick' || archetype === 'brownstone'
          ? '#3b2b22'
          : archetype === 'art_deco'
            ? '#7d6948'
            : '#c6bca8';
    ctxA.fillRect(0, 0, size, corniceH);
    setHeightRect(0, 0, size, corniceH, 0.94);

    // Vertical pilasters / structural piers
    if (archetype === 'beaux_arts' || archetype === 'civic' || archetype === 'art_deco' || archetype === 'warehouse') {
      const pierCol =
        archetype === 'warehouse'
          ? '#5e3628'
          : archetype === 'art_deco'
            ? '#c9ba9e'
            : '#dfd7c5';
      const pierW = archetype === 'art_deco' ? cellW * 0.20 : cellW * 0.16;
      ctxA.fillStyle = pierCol;
      for (let c = 0; c <= cols; c++) {
        const px = c * cellW - pierW * 0.5;
        ctxA.fillRect(px, corniceH, pierW, size - corniceH);
        setHeightRect(px, corniceH, pierW, size - corniceH, 0.88);
      }
    }

    // 3. Clustered Window Occupancy (~28-38% lit suites, occasional dark mechanical floor)
    const litGrid = new Uint8Array(rows * cols);
    const floorWarmth = new Float32Array(rows);
    const floorLum = new Float32Array(rows);
    for (let r = 0; r < rows; r++) {
      floorWarmth[r] = rng();
      floorLum[r] = rng();
      if (r === rows - 1) {
        // Ground-floor storefronts / lobbies warmly lit ~70% of bays!
        for (let c = 0; c < cols; c++) {
          litGrid[r * cols + c] = rng() < 0.72 ? 1 : 0;
        }
        continue;
      }
      if ((archetype === 'modern_glass' || archetype === 'art_deco') && r === 2 && rng() < 0.65) {
        // Dark mechanical louvre floor
        continue;
      }
      let c = 0;
      const targetOcc =
        archetype === 'civic' || archetype === 'pier_shed'
          ? 0.28
          : archetype === 'modern_glass' || archetype === 'art_deco'
            ? 0.34
            : 0.38;
      while (c < cols) {
        if (rng() < targetOcc * 0.74) {
          const runLen = 1 + Math.floor(rng() * (cols >= 6 ? 3 : 2));
          for (let k = 0; k < runLen && c + k < cols; k++) {
            litGrid[r * cols + (c + k)] = 1;
          }
          c += runLen + 1;
        } else {
          c += 1;
        }
      }
    }

    // 4. Draw Every Story & Bay (Windows, Lintels, Sills, Spandrels, Awnings & Interiors)
    for (let r = 0; r < rows; r++) {
      const isGround = r === rows - 1;
      const rowY = r * cellH;

      // Floor-slab horizontal belt course / Art Deco bronze spandrel
      if (archetype === 'art_deco' && !isGround) {
        ctxA.fillStyle = '#4e412e';
        ctxA.fillRect(0, rowY + cellH * 0.80, size, cellH * 0.20);
        ctxA.fillStyle = '#a88446';
        ctxA.fillRect(0, rowY + cellH * 0.86, size, cellH * 0.05);
        setHeightRect(0, rowY + cellH * 0.80, size, cellH * 0.20, 0.56);
      } else if (archetype === 'modern_glass' && !isGround) {
        ctxA.fillStyle = '#182230';
        ctxA.fillRect(0, rowY + cellH * 0.78, size, cellH * 0.22);
        setHeightRect(0, rowY + cellH * 0.78, size, cellH * 0.22, 0.76);
      } else if (isGround) {
        // Distinct rusticated ground-floor plinth / shopfront fascia band
        ctxA.fillStyle =
          archetype === 'modern_glass'
            ? '#1d2734'
            : archetype === 'brownstone'
              ? '#5a3d2f'
              : '#322923';
        ctxA.fillRect(0, rowY, size, cellH);
        // Shopfront cornice molding separating ground floor from upper stories
        ctxA.fillStyle = archetype === 'modern_glass' ? '#7a8a9c' : '#cbbca2';
        ctxA.fillRect(0, rowY, size, Math.max(4, cellH * 0.11));
        setHeightRect(0, rowY, size, Math.max(4, cellH * 0.11), 0.94);
      }

      for (let c = 0; c < cols; c++) {
        const padX = isGround
          ? cellW * 0.10
          : archetype === 'modern_glass'
            ? cellW * 0.07
            : archetype === 'warehouse'
              ? cellW * 0.12
              : cellW * 0.20;
        const padY = isGround
          ? cellH * 0.18
          : archetype === 'modern_glass'
            ? cellH * 0.12
            : cellH * 0.19;
        const wx = c * cellW + padX;
        const wy = rowY + padY + (r === 0 ? corniceH * 0.45 : 0);
        const ww = cellW - padX * 2;
        const wh = cellH - padY * 1.85 - (r === 0 ? corniceH * 0.45 : 0);

        const isLit = litGrid[r * cols + c] === 1;
        const warmth = Math.min(1, Math.max(0, floorWarmth[r] * 0.6 + rng() * 0.4));

        // Stone lintel / window hood + projecting sill on masonry archetypes
        if (!isGround && archetype !== 'modern_glass' && archetype !== 'pier_shed') {
          ctxA.fillStyle =
            archetype === 'brownstone'
              ? '#8a6048'
              : archetype === 'historic_brick'
                ? '#ddd2be'
                : '#e2dac9';
          ctxA.fillRect(wx - 4, wy - 6, ww + 8, 6);
          ctxA.fillRect(wx - 5, wy + wh, ww + 10, 5);
          setHeightRect(wx - 4, wy - 6, ww + 8, 6, 0.92);
          setHeightRect(wx - 5, wy + wh, ww + 10, 5, 0.90);
        }

        // Recessed window pane base albedo
        const paneGrad = ctxA.createLinearGradient(wx, wy, wx, wy + wh);
        if (isLit) {
          paneGrad.addColorStop(0, archetype === 'modern_glass' ? '#2c4157' : '#4a3520');
          paneGrad.addColorStop(0.55, archetype === 'modern_glass' ? '#708aa4' : '#9c723c');
          paneGrad.addColorStop(1, archetype === 'modern_glass' ? '#b0a68e' : '#c99852');
        } else {
          const shift = rng() * 14;
          paneGrad.addColorStop(0, `rgb(${clamp255(11 + shift * 0.5)},${clamp255(17 + shift * 0.6)},${clamp255(28 + shift)})`);
          paneGrad.addColorStop(0.65, `rgb(${clamp255(20 + shift * 0.6)},${clamp255(30 + shift * 0.8)},${clamp255(46 + shift)})`);
          paneGrad.addColorStop(1, `rgb(${clamp255(15 + shift * 0.4)},${clamp255(22 + shift * 0.6)},${clamp255(35 + shift * 0.8)})`);
        }
        ctxA.fillStyle = paneGrad;
        ctxA.fillRect(wx, wy, ww, wh);
        setHeightRect(wx, wy, ww, wh, 0.22);

        // Deep top & left reveal shadow inside window jamb
        ctxA.fillStyle = 'rgba(0,0,0,0.40)';
        ctxA.fillRect(wx, wy, ww, Math.max(2, wh * 0.15));
        ctxA.fillRect(wx, wy, Math.max(2, ww * 0.08), wh);

        // Smooth glass roughness with per-pane jitter
        const paneR = clamp255((archetype === 'modern_glass' ? 38 : 62) + (rng() - 0.5) * 24);
        ctxR.fillStyle = `rgb(${paneR},${paneR},${paneR})`;
        ctxR.fillRect(wx, wy, ww, wh);

        // Emissive clustered interior room depth
        if (isLit) {
          const rr = isGround ? 0.62 + rng() * 0.38 : 0.32 * floorLum[r] + 0.68 * rng();
          const lum = isGround ? 0.55 + 0.45 * rr : 0.18 + 0.82 * rr * rr;
          let er: number;
          let eg: number;
          let eb: number;
          if (isGround) {
            // Warm inviting golden shopfront / lobby glow
            er = clamp255(255 * lum);
            eg = clamp255(lerp(178, 214, warmth) * lum);
            eb = clamp255(lerp(88, 134, warmth) * lum);
          } else if (archetype === 'modern_glass') {
            if (warmth > 0.38) {
              er = clamp255(255 * lum);
              eg = clamp255(lerp(204, 234, warmth) * lum);
              eb = clamp255(lerp(144, 194, warmth) * lum);
            } else {
              er = clamp255(174 * lum);
              eg = clamp255(214 * lum);
              eb = clamp255(252 * lum);
            }
          } else if (archetype === 'historic_brick' || archetype === 'brownstone') {
            er = clamp255(255 * lum);
            eg = clamp255(lerp(158, 198, warmth) * lum);
            eb = clamp255(lerp(64, 102, warmth) * lum);
          } else {
            er = clamp255(255 * lum);
            eg = clamp255(lerp(182, 222, warmth) * lum);
            eb = clamp255(lerp(96, 146, warmth) * lum);
          }

          const emGrad = ctxE.createLinearGradient(wx, wy, wx, wy + wh);
          emGrad.addColorStop(0, `rgb(${clamp255(er * 0.34)},${clamp255(eg * 0.32)},${clamp255(eb * 0.30)})`);
          emGrad.addColorStop(0.50, `rgb(${er},${eg},${eb})`);
          emGrad.addColorStop(1, `rgb(${clamp255(er * 0.74)},${clamp255(eg * 0.70)},${clamp255(eb * 0.66)})`);
          ctxE.fillStyle = emGrad;
          ctxE.fillRect(wx, wy, ww, wh);

          // Interior blinds / room furniture silhouette for 3D parallax feel
          if (!isGround && rng() > 0.42) {
            ctxE.fillStyle = 'rgba(0,0,0,0.46)';
            ctxE.fillRect(wx, wy, ww, wh * (0.16 + rng() * 0.30));
          }
          if (rng() > 0.56) {
            const sw = ww * (0.18 + rng() * 0.24);
            const sh = wh * (0.24 + rng() * 0.22);
            ctxE.fillStyle = 'rgba(0,0,0,0.36)';
            ctxE.fillRect(wx + rng() * (ww - sw), wy + wh - sh, sw, sh);
          }
        }

        // Ground-floor striped awning overhang for brick / brownstone / warehouse / deco shops
        if (
          isGround &&
          (archetype === 'historic_brick' ||
            archetype === 'brownstone' ||
            archetype === 'warehouse' ||
            archetype === 'art_deco')
        ) {
          const awningH = Math.max(5, cellH * 0.16);
          const awCol =
            archetype === 'historic_brick'
              ? c % 2 === 0
                ? '#7e2a24'
                : '#234a36'
              : archetype === 'brownstone'
                ? '#2d4739'
                : '#5a3a28';
          ctxA.fillStyle = awCol;
          ctxA.fillRect(wx - 2, wy - 2, ww + 4, awningH);
          ctxE.fillStyle = '#000000';
          ctxE.fillRect(wx - 2, wy - 2, ww + 4, awningH);
          setHeightRect(wx - 2, wy - 2, ww + 4, awningH, 0.96);
        }

        // Crisp muntins / steel mullions
        ctxA.fillStyle =
          archetype === 'historic_brick'
            ? '#d8ccb6'
            : archetype === 'modern_glass'
              ? '#111923'
              : '#3b332b';
        ctxE.fillStyle = '#000000';
        const bar = Math.max(1.8, size * 0.004);
        ctxA.fillRect(wx + ww * 0.5 - bar * 0.5, wy, bar, wh);
        ctxE.fillRect(wx + ww * 0.5 - bar * 0.5, wy, bar, wh);
        if (!isGround && archetype !== 'modern_glass') {
          ctxA.fillRect(wx, wy + wh * 0.48, ww, bar);
          ctxE.fillRect(wx, wy + wh * 0.48, ww, bar);
        }
        if (archetype === 'warehouse' && !isGround) {
          ctxA.fillRect(wx + ww * 0.25, wy, bar * 0.8, wh);
          ctxA.fillRect(wx + ww * 0.75, wy, bar * 0.8, wh);
          ctxE.fillRect(wx + ww * 0.25, wy, bar * 0.8, wh);
          ctxE.fillRect(wx + ww * 0.75, wy, bar * 0.8, wh);
        }
      }
    }

    return this.finalizeSet(size, cA, height, cR, 1.85, cE);
  }

  private buildRoadSurfaceExtras(): void {
    // 1. Crisp Dark Aggregate Asphalt Road with Double-Yellow Centerline & White Lane Dashes
    const size = 512;
    const cA = createCanvas(size);
    const cR = createCanvas(size);
    const ctxA = cA.getContext('2d')!;
    const ctxR = cR.getContext('2d')!;
    const imgA = ctxA.createImageData(size, size);
    const imgR = ctxR.createImageData(size, size);
    const height = new Float32Array(size * size);
    const fbm = makeTileFbm(5101, 8, 4);
    const grit = makeTileNoise(5113, 128);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      const dashWhite = ((v * 4.0) % 1.0) < 0.44;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const n = fbm(u, v);
        const g = grit(u, v);
        // Subtle darker tire wheel tracks in left & right lanes
        const tireL = Math.exp(-Math.pow((u - 0.28) * 10.0, 2.0));
        const tireR = Math.exp(-Math.pow((u - 0.72) * 10.0, 2.0));
        const wear = (tireL + tireR) * 0.14;

        let r = (46 + n * 20 + (g - 0.5) * 14) * (1 - wear) * 0.97;
        let gr = (48 + n * 20 + (g - 0.5) * 14) * (1 - wear);
        let b = (53 + n * 21 + (g - 0.5) * 14) * (1 - wear) * 1.04;
        let rv = 208 + g * 28 - wear * 34;

        // Crisp double-yellow center divider
        const isYellowLine =
          (u > 0.474 && u < 0.491) || (u > 0.509 && u < 0.526);
        // Crisp dashed white lane dividers & subtle curb edge lines
        const isWhiteDash =
          dashWhite && ((u > 0.244 && u < 0.256) || (u > 0.744 && u < 0.756));
        const isEdgeLine = (u > 0.042 && u < 0.056) || (u > 0.944 && u < 0.958);

        if (isYellowLine) {
          r = lerp(r, 224, 0.86);
          gr = lerp(gr, 176, 0.86);
          b = lerp(b, 58, 0.86);
          rv = 178;
        } else if (isWhiteDash || isEdgeLine) {
          const a = isWhiteDash ? 0.78 : 0.62;
          r = lerp(r, 218, a);
          gr = lerp(gr, 216, a);
          b = lerp(b, 206, a);
          rv = 182;
        }

        const idx = (y * size + x) * 4;
        imgA.data[idx] = clamp255(r);
        imgA.data[idx + 1] = clamp255(gr);
        imgA.data[idx + 2] = clamp255(b);
        imgA.data[idx + 3] = 255;

        imgR.data[idx] = imgR.data[idx + 1] = imgR.data[idx + 2] = clamp255(rv);
        imgR.data[idx + 3] = 255;
        height[y * size + x] = 0.45 + g * 0.30 + (n - 0.5) * 0.12;
      }
    }
    ctxA.putImageData(imgA, 0, 0);
    ctxR.putImageData(imgR, 0, 0);
    const asph = this.finalizeSet(size, cA, height, cR, 1.15);
    this.extras.set('__road_asph_a', asph.map);
    this.extras.set('__road_asph_n', asph.normalMap);
    this.extras.set('__road_asph_r', asph.roughnessMap);

    // 2. Concrete Sidewalk Flagstone Slabs
    const swSize = 256;
    const swA = createCanvas(swSize);
    const swR = createCanvas(swSize);
    const swCtxA = swA.getContext('2d')!;
    const swCtxR = swR.getContext('2d')!;
    const swImgA = swCtxA.createImageData(swSize, swSize);
    const swImgR = swCtxR.createImageData(swSize, swSize);
    const swH = new Float32Array(swSize * swSize);
    const swFbm = makeTileFbm(5209, 6, 3);
    const swGrit = makeTileNoise(5227, 96);

    for (let y = 0; y < swSize; y++) {
      const v = y / swSize;
      const jointY = ((v * 4) % 1) < 0.032;
      for (let x = 0; x < swSize; x++) {
        const u = x / swSize;
        const jointX = ((u * 4) % 1) < 0.032;
        const curbEdge = u < 0.08 || u > 0.92;
        const n = swFbm(u, v);
        const g = swGrit(u, v);
        const lum = (curbEdge ? 156 : 168 + (n - 0.5) * 26 + (g - 0.5) * 14) * (jointX || jointY ? 0.72 : 1.0);
        const idx = (y * swSize + x) * 4;
        swImgA.data[idx] = clamp255(lum * 1.01);
        swImgA.data[idx + 1] = clamp255(lum * 0.99);
        swImgA.data[idx + 2] = clamp255(lum * 0.94);
        swImgA.data[idx + 3] = 255;
        const rv = clamp255(210 + g * 28 + (jointX || jointY ? 22 : 0));
        swImgR.data[idx] = swImgR.data[idx + 1] = swImgR.data[idx + 2] = rv;
        swImgR.data[idx + 3] = 255;
        swH[y * swSize + x] = (jointX || jointY ? 0.22 : 0.72) + g * 0.14;
      }
    }
    swCtxA.putImageData(swImgA, 0, 0);
    swCtxR.putImageData(swImgR, 0, 0);
    const walk = this.finalizeSet(swSize, swA, swH, swR, 1.35);
    this.extras.set('__road_walk_a', walk.map);
    this.extras.set('__road_walk_n', walk.normalMap);
    this.extras.set('__road_walk_r', walk.roughnessMap);

    // 3. Ballasted Timber-Sleeper Twin-Steel Railroad Track Bed
    const rlSize = 256;
    const rlA = createCanvas(rlSize);
    const rlR = createCanvas(rlSize);
    const rlCtxA = rlA.getContext('2d')!;
    const rlCtxR = rlR.getContext('2d')!;
    const rlImgA = rlCtxA.createImageData(rlSize, rlSize);
    const rlImgR = rlCtxR.createImageData(rlSize, rlSize);
    const rlH = new Float32Array(rlSize * rlSize);
    const rlGrit = makeTileNoise(5303, 96);

    for (let y = 0; y < rlSize; y++) {
      const v = y / rlSize;
      const isTie = ((v * 14) % 1) < 0.42;
      for (let x = 0; x < rlSize; x++) {
        const u = x / rlSize;
        const g = rlGrit(u, v);
        const isRail = (u > 0.27 && u < 0.32) || (u > 0.68 && u < 0.73);
        const inTieX = u > 0.14 && u < 0.86;
        const idx = (y * rlSize + x) * 4;

        if (isRail) {
          rlImgA.data[idx] = 178;
          rlImgA.data[idx + 1] = 182;
          rlImgA.data[idx + 2] = 188;
          rlImgA.data[idx + 3] = 255;
          rlImgR.data[idx] = rlImgR.data[idx + 1] = rlImgR.data[idx + 2] = 74;
          rlImgR.data[idx + 3] = 255;
          rlH[y * rlSize + x] = 0.96;
        } else if (isTie && inTieX) {
          const lum = 68 + g * 24;
          rlImgA.data[idx] = clamp255(lum * 1.12);
          rlImgA.data[idx + 1] = clamp255(lum * 0.88);
          rlImgA.data[idx + 2] = clamp255(lum * 0.68);
          rlImgA.data[idx + 3] = 255;
          rlImgR.data[idx] = rlImgR.data[idx + 1] = rlImgR.data[idx + 2] = 224;
          rlImgR.data[idx + 3] = 255;
          rlH[y * rlSize + x] = 0.64 + g * 0.12;
        } else {
          const lum = 88 + g * 44;
          rlImgA.data[idx] = clamp255(lum * 1.04);
          rlImgA.data[idx + 1] = clamp255(lum * 0.98);
          rlImgA.data[idx + 2] = clamp255(lum * 0.92);
          rlImgA.data[idx + 3] = 255;
          rlImgR.data[idx] = rlImgR.data[idx + 1] = rlImgR.data[idx + 2] = 238;
          rlImgR.data[idx + 3] = 255;
          rlH[y * rlSize + x] = 0.26 + g * 0.28;
        }
      }
    }
    rlCtxA.putImageData(rlImgA, 0, 0);
    rlCtxR.putImageData(rlImgR, 0, 0);
    const rail = this.finalizeSet(rlSize, rlA, rlH, rlR, 2.0);
    this.extras.set('__road_rail_a', rail.map);
    this.extras.set('__road_rail_n', rail.normalMap);
    this.extras.set('__road_rail_r', rail.roughnessMap);
  }
}
