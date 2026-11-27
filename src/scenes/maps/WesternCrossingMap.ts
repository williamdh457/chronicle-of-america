import * as THREE from 'three';
import type { DisposableScope } from '../../core/DisposableScope';
import type {
  AudioCueEvent,
  CameraPresetId,
  CameraTargetPose,
  ColorGradePreset,
  DioramaMapModule,
  EraTransitionPhase,
  LightingState,
  MicroMapDescriptor,
  PlinthMode,
  SceneKits,
  StudioOverrides,
} from '../../core/contracts';
import type {
  DroneConstellationHandle,
  ScaffoldingFootprint,
  ScaffoldingRigHandle,
  TowerCraneHandle,
  WeatherParticleRigHandle,
} from '../../core/ArchitectureKit';
import type {
  BiomeWeights,
  MiniatureWaterHandle,
  ReflectionLightSpec,
  SeamlessTerrainHandle,
} from '../../core/TerrainWaterKit';
import {
  buildRealCityDistrict,
  buildRealRoadNetwork,
  buildRealWaterAndParks,
  createStreetlightRadianceMap,
  type ExcludeZone,
  type RealCityDistrictHandle,
  type RealRoadNetworkHandle,
  type RealRoadSegment,
  type RealWaterAndParksHandle,
  type StreetlightPoint,
  type StreetlightRadianceHandle,
} from '../../core/RealCityKit';
import {
  WESTERN_FOOTPRINTS,
  WESTERN_LANDMARKS,
  WESTERN_POLYGONS,
  WESTERN_ROADS,
} from '../../data/osm/westernRealWorld';
import { buildStandardEraLighting } from '../../core/ResinRenderer';
import { lerp, smootherstep, smoothstep } from '../../core/TimelineDirector';

// ============================================================================
// Constants & Shared Spatial Coordinates (Real Flagstaff OSM + Canyon Diablo)
// ============================================================================

const ANCHOR_X = -8.0;
const ANCHOR_Z = 6.0;
const RAIL_Z = -2.85;
const PLINTH_RADIUS = 41.0;
const OUTER_RADIUS = 88.0;
const CREEK_WATER_LEVEL = -3.20;

// Deterministic PRNG for organic desert rocks, juniper, and scrub placement
function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Smooth Canyon Diablo arroyo centerline carving cleanly along the Eastern edge (x ≈ +20.4 .. +22.8)
// Matches WESTERN_LANDMARKS.canyonArroyoBridge [21.5, -3.2] and clears all 420 Flagstaff OSM footprints (max cx = 14.31)
function canyonCenterX(z: number): number {
  return 21.45 + Math.sin(z * 0.11 + 0.35) * 1.45 - z * 0.018;
}

// Real OSM Historic Route 66 (E/W Santa Fe Ave) centerline running E-W just north of BNSF tracks & Santa Fe Depot
function route66CenterZ(x: number): number {
  return -4.72 + x * 0.032 + Math.sin(x * 0.055 + 0.4) * 0.22;
}

// Historic 1848 Overland Pioneer Trail / Southside Cottage Oasis ribbon winding past the Anchor Cottonwood (-8, +6)
function oasisTrailCenterZ(x: number): number {
  return 6.25 + Math.sin(x * 0.08 + 0.35) * 0.62;
}

// Sweeping Divided 4-Lane Interstate I-40 Concrete Viaduct along Southern Foreground Bypass (Era 4)
// Clears all Southside OSM buildings (max cz = 18.99) and aligns with WESTERN_LANDMARKS.interstate40Exit [-2, 22.8]
function interstateCenterZ(x: number): number {
  return 22.95 - x * 0.042 + Math.cos(x * 0.065) * 0.72;
}

function interstateDeckY(x: number): number {
  const edgeDrop = smoothstep(28.5, 40.5, Math.abs(x)) * 0.95;
  return 3.55 - edgeDrop + Math.sin(x * 0.055) * 0.14;
}

// Stratified flat-topped Navajo/Wingate sandstone terrace curve for red-rock mesa cliffs
function terraceCurve(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  const s1 = smoothstep(0.05, 0.20, clamped) * 0.30;
  const s2 = smoothstep(0.30, 0.47, clamped) * 0.26;
  const s3 = smoothstep(0.57, 0.73, clamped) * 0.24;
  const s4 = smoothstep(0.81, 0.94, clamped) * 0.20;
  return s1 + s2 + s3 + s4;
}

/**
 * Continuous Colorado Plateau & Flagstaff Route 66 topography:
 * - Center/West (x ∈ [-37.5, +16.2], z ∈ [-21.8, +21.5]): Gently sculpted plateau floor (y ≈ 0.44) for all 420 OSM footprints
 * - North Rim (z < -23): Monumental stratified Red-Rock Mesas & Mars Hill / Lowell Observatory Sandstone Bluff (-26.2, -25.8)
 * - Outer Horizon Ring (r ∈ [42, 82]): Towering stepped Monument Valley / Painted Desert buttes framing the distant sky
 * - East (x ≈ +21.4): Deep carved Canyon Diablo Arroyo Gorge (bed y ≈ -3.75) with shimmering oasis creek (ZERO ocean!)
 */
function sampleWesternHeight(x: number, z: number): number {
  // Subtle desert plateau floor undulation
  let h =
    0.44 +
    Math.sin(x * 0.075 + 0.4) * Math.cos(z * 0.082 - 0.3) * 0.18 +
    Math.sin(x * 0.19 - z * 0.16) * 0.06;

  // 1. Hero Northern Stratified Flat-Topped Red-Rock Mesa (behind Downtown Flagstaff Cherry Ave)
  const mx = (x + 10.5) / 13.8;
  const mz = (z + 31.2) / 6.8;
  const mesaShape = Math.hypot(mx, mz) - 0.11 * Math.sin(Math.atan2(mz, mx) * 3.0 + 0.6);
  if (mesaShape < 1.38) {
    const t = 1.0 - smoothstep(0.50, 1.34, mesaShape);
    h = Math.max(h, 0.44 + terraceCurve(t) * 8.1);
  }

  // 2. Mars Hill / Lowell Observatory High Sandstone Bluff (-26.2, -28.8, cleanly north of Cherry Ave z = -22.3!)
  const bx = (x + 26.2) / 5.4;
  const bz = (z + 28.8) / 4.2;
  const bluffDist = Math.hypot(bx, bz) - 0.07 * Math.cos(Math.atan2(bz, bx) * 4.0);
  if (bluffDist < 1.30) {
    const tb = 1.0 - smoothstep(0.44, 1.24, bluffDist);
    h = Math.max(h, 0.44 + terraceCurve(tb) * 5.65);
  }

  // 3. Northeastern Canyon Rim Stratified Mesa (+9.5, -31.8)
  const nex = (x - 9.5) / 9.8;
  const nez = (z + 31.8) / 6.6;
  const neShape = Math.hypot(nex, nez) - 0.09 * Math.sin(Math.atan2(nez, nex) * 4.0 + 1.1);
  if (neShape < 1.35) {
    const tne = 1.0 - smoothstep(0.48, 1.30, neShape);
    h = Math.max(h, 0.44 + terraceCurve(tne) * 7.2);
  }

  // 4. Eastern Canyon Rim Buttes beyond Canyon Diablo (+32.5, -18.5 & +34.5, +11.5)
  const eNorth = Math.hypot((x - 32.5) / 8.8, (z + 18.5) / 9.2);
  if (eNorth < 1.32) {
    h = Math.max(h, 0.46 + terraceCurve(1.0 - smoothstep(0.45, 1.30, eNorth)) * 6.4);
  }
  const eSouth = Math.hypot((x - 35.0) / 8.2, (z - 12.0) / 8.5);
  if (eSouth < 1.28) {
    h = Math.max(h, 0.46 + terraceCurve(1.0 - smoothstep(0.46, 1.26, eSouth)) * 4.1);
  }

  // 5. Distant Painted Desert / Monument Valley Layered Horizon Ring (r ∈ [42..80])
  const farMesas: Array<[number, number, number, number, number]> = [
    [-44.0, -34.0, 15.0, 11.0, 11.4],
    [-22.0, -49.0, 18.0, 11.5, 12.6],
    [8.0, -52.0, 17.5, 11.0, 11.8],
    [39.0, -42.0, 15.5, 12.0, 10.2],
    [54.0, -14.0, 13.0, 13.5, 8.2],
    [-54.0, -6.0, 12.0, 14.0, 7.6],
    [-46.0, 26.0, 13.0, 11.0, 5.4],
    [46.0, 30.0, 12.5, 11.0, 5.8],
  ];
  for (let i = 0; i < farMesas.length; i++) {
    const [fx, fz, rx, rz, peak] = farMesas[i];
    const d = Math.hypot((x - fx) / rx, (z - fz) / rz);
    if (d < 1.3) {
      h = Math.max(h, 0.48 + terraceCurve(1.0 - smoothstep(0.42, 1.28, d)) * peak);
    }
  }

  // 6. Flatten Historic Flagstaff OSM Town Grid & BNSF Railyard Plateau (x ∈ [-37.5, +16.2], z ∈ [-21.4, +21.2])
  const townX = smoothstep(-39.5, -36.0, x) * (1.0 - smoothstep(14.8, 17.4, x));
  const townZ = smoothstep(-23.0, -20.5, z) * (1.0 - smoothstep(20.0, 23.0, z));
  const townWeight = townX * townZ;
  // Subtle natural north-to-south drainage slope across Flagstaff plateau
  const townFloor = 0.44 + Math.max(0, (-z - 6.0) * 0.008);
  h = lerp(h, townFloor, townWeight * 0.94);

  // Flatten eastern highway/rail bank beyond Canyon Diablo (x ∈ [26.2, 38.0], z ∈ [-8.5, +4.5])
  const eastCorridor =
    smoothstep(25.2, 27.6, x) *
    (1.0 - smoothstep(36.0, 41.0, x)) *
    smoothstep(-9.0, -6.5, z) *
    (1.0 - smoothstep(2.5, 5.5, z));
  h = lerp(h, 0.48, eastCorridor * 0.88);

  // 7. Winding Deep Canyon Diablo Arroyo Gorge carving across Eastern flank (x ≈ +20.4 .. +22.8)
  const cx = canyonCenterX(z);
  const dxCanyon = Math.abs(x - cx);
  if (dxCanyon < 5.2) {
    const fordShallow = Math.exp(-Math.pow((z - oasisTrailCenterZ(cx)) / 3.8, 2.0)) * 0.55;
    const canyonWall = 1.0 - smoothstep(1.35, 4.95, dxCanyon);
    const innerChannel = 1.0 - smoothstep(0.0, 1.55, dxCanyon);
    const gorgeDepth = (canyonWall * 3.35 + innerChannel * 0.92) * (1.0 - fordShallow * 0.35);
    h -= gorgeDepth;
  }

  // Guarantee terrain never dips below water outside Canyon Diablo gorge (ZERO ocean!)
  if (dxCanyon >= 3.9) {
    h = Math.max(h, 0.14);
  }

  return h;
}

function sampleWesternBiome(x: number, z: number): BiomeWeights {
  const h = sampleWesternHeight(x, z);
  const cx = canyonCenterX(z);
  const dxCanyon = Math.abs(x - cx);

  // Slope estimation for exposed stratified red sandstone cliffs
  const eps = 0.55;
  const gx = (sampleWesternHeight(x + eps, z) - sampleWesternHeight(x - eps, z)) / (eps * 2);
  const gz = (sampleWesternHeight(x, z + eps) - sampleWesternHeight(x, z - eps)) / (eps * 2);
  const slope = Math.hypot(gx, gz);

  // Historic Route 66 (E/W Santa Fe Ave) + 1848 Oasis Trail roadbed ribbons
  const distR66 = Math.abs(z - route66CenterZ(x));
  const distTrail = Math.abs(z - oasisTrailCenterZ(x));
  const r66Mask = dxCanyon > 3.2 ? 1.0 - smoothstep(0.95, 1.75, distR66) : 0.0;
  const trailMask = dxCanyon > 3.2 ? (1.0 - smoothstep(0.75, 1.45, distTrail)) * 0.65 : 0.0;

  // Multi-track BNSF Railyard crushed-stone ballast strip (z ≈ -3.6 .. -1.4)
  const distRail = Math.abs(z - (RAIL_Z + 0.35));
  const railBed = dxCanyon > 3.8 ? (1.0 - smoothstep(1.15, 1.95, distRail)) * 0.78 : 0.0;

  // Compacted town gravel / urban lot ground base under Flagstaff OSM core
  const townPad =
    smoothstep(-35.5, -31.0, x) *
    (1.0 - smoothstep(12.5, 15.8, x)) *
    smoothstep(-20.0, -16.5, z) *
    (1.0 - smoothstep(17.5, 20.5, z)) *
    0.58;

  // Oasis desert grass patch around Cottonwood spring (-8, +6), parks, and creek banks
  const distAnchor = Math.hypot(x - ANCHOR_X, z - ANCHOR_Z);
  const oasisPatch = (1.0 - smoothstep(1.8, 5.2, distAnchor)) * 0.80;
  const creekVeg = dxCanyon < 2.4 && h < -2.1 ? 0.38 : 0.0;

  // Red-rock sandstone cliffs & mesa plateaus
  const mesaTop = smoothstep(1.85, 4.6, h) * 0.90;
  const rock = Math.min(1.0, smoothstep(0.22, 0.68, slope) * 1.08 + mesaTop + (dxCanyon < 4.5 ? 0.58 : 0.0));

  // Warm sandy ochre Colorado Plateau floor
  const sand = Math.max(0.12, 1.0 - rock * 0.72 - oasisPatch * 0.65 - townPad * 0.35);

  return {
    grass: Math.min(1.0, oasisPatch + creekVeg + 0.10),
    rock,
    sand,
    road: Math.max(r66Mask, trailMask, railBed * 0.45),
    plaza: Math.max(townPad, railBed * 0.65),
  };
}

// ============================================================================
// Procedural High-Resolution CanvasTexture Builders (Tracked in DisposableScope)
// ============================================================================

function createRoute66ShieldTexture(scope: DisposableScope): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  // Weathered ivory enamel background
  ctx.fillStyle = '#efe7d5';
  ctx.fillRect(0, 0, 256, 256);

  // Outer shield border
  ctx.strokeStyle = '#1d1b18';
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.moveTo(28, 30);
  ctx.lineTo(228, 30);
  ctx.lineTo(228, 128);
  ctx.quadraticCurveTo(226, 206, 128, 236);
  ctx.quadraticCurveTo(30, 206, 28, 128);
  ctx.closePath();
  ctx.fillStyle = '#f4ede0';
  ctx.fill();
  ctx.stroke();

  // Top divider bar
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(32, 84);
  ctx.lineTo(224, 84);
  ctx.stroke();

  ctx.fillStyle = '#1a1815';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 28px Georgia, serif';
  ctx.fillText('ARIZONA', 128, 58);

  ctx.font = 'bold 34px sans-serif';
  ctx.fillText('US', 128, 114);

  ctx.font = 'bold 92px Impact, Arial Black, sans-serif';
  ctx.fillText('66', 128, 178);

  // Subtle desert dust speckle
  ctx.fillStyle = 'rgba(138, 92, 54, 0.14)';
  for (let i = 0; i < 60; i++) {
    const px = ((i * 73) % 240) + 8;
    const py = ((i * 137) % 240) + 8;
    ctx.fillRect(px, py, 3, 3);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  scope.trackTexture(tex);
  return tex;
}

function createStarlightMotelTextures(scope: DisposableScope): {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
} {
  const w = 256;
  const h = 512;
  const cAlb = document.createElement('canvas');
  cAlb.width = w;
  cAlb.height = h;
  const cEm = document.createElement('canvas');
  cEm.width = w;
  cEm.height = h;

  const draw = (ctx: CanvasRenderingContext2D, isEmissive: boolean) => {
    // Deep desert teal-navy enameled sign cabinet
    ctx.fillStyle = isEmissive ? '#071019' : '#132834';
    ctx.fillRect(0, 0, w, h);

    // Outer turquoise neon border tube with luminous photographic halo
    ctx.save();
    ctx.shadowColor = '#4cf8ec';
    ctx.shadowBlur = isEmissive ? 18 : 8;
    ctx.strokeStyle = '#56faf0';
    ctx.lineWidth = 11;
    ctx.strokeRect(14, 16, w - 28, h - 32);
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#d8fffc';
    ctx.lineWidth = 3;
    ctx.strokeRect(14, 16, w - 28, h - 32);
    ctx.restore();

    // Inner coral neon accent frame
    ctx.save();
    ctx.shadowColor = '#ff635c';
    ctx.shadowBlur = isEmissive ? 14 : 6;
    ctx.strokeStyle = '#ff6e66';
    ctx.lineWidth = 6;
    ctx.strokeRect(28, 30, w - 56, h - 60);
    ctx.restore();

    // Googie 8-point atomic starburst at top
    ctx.save();
    ctx.translate(w / 2, 92);
    ctx.shadowColor = '#ffd866';
    ctx.shadowBlur = isEmissive ? 16 : 6;
    ctx.strokeStyle = '#ffdc75';
    ctx.lineWidth = 5.5;
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      const len = i % 2 === 0 ? 46 : 27;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(ang) * len, Math.sin(ang) * len);
      ctx.stroke();
    }
    ctx.fillStyle = '#fff8dc';
    ctx.beginPath();
    ctx.arc(0, 0, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // STARLIGHT script headline in glowing coral-pink neon + hot glass filament
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.save();
    ctx.shadowColor = '#ff5e58';
    ctx.shadowBlur = isEmissive ? 16 : 6;
    ctx.fillStyle = '#ff7b72';
    ctx.font = 'bold 42px "Trebuchet MS", sans-serif';
    ctx.fillText('STAR', w / 2, 180);
    ctx.fillText('LIGHT', w / 2, 228);
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#ffd6d0';
    ctx.font = 'bold 40px "Trebuchet MS", sans-serif';
    ctx.fillText('STAR', w / 2, 180);
    ctx.fillText('LIGHT', w / 2, 228);
    ctx.restore();

    // MOTEL bold turquoise block neon letters
    ctx.save();
    ctx.shadowColor = '#44f8eb';
    ctx.shadowBlur = isEmissive ? 16 : 6;
    ctx.fillStyle = '#62fbf0';
    ctx.font = 'bold 50px Impact, Arial Black, sans-serif';
    ctx.fillText('MOTEL', w / 2, 304);
    ctx.restore();

    // Warm golden Route 66 bar
    ctx.fillStyle = isEmissive ? '#2c1c08' : '#322414';
    ctx.fillRect(36, 350, w - 72, 44);
    ctx.strokeStyle = '#ffd268';
    ctx.lineWidth = 4.5;
    ctx.strokeRect(36, 350, w - 72, 44);
    ctx.fillStyle = '#ffea9c';
    ctx.font = 'bold 25px sans-serif';
    ctx.fillText('ROUTE 66', w / 2, 373);

    // Glowing VACANCY neon box at bottom
    ctx.save();
    ctx.shadowColor = '#ff544c';
    ctx.shadowBlur = isEmissive ? 14 : 6;
    ctx.fillStyle = isEmissive ? '#380a0e' : '#401417';
    ctx.fillRect(40, 416, w - 80, 56);
    ctx.strokeStyle = '#ff6259';
    ctx.lineWidth = 4.5;
    ctx.strokeRect(40, 416, w - 80, 56);
    ctx.fillStyle = '#ffb2a4';
    ctx.font = 'bold 30px sans-serif';
    ctx.fillText('VACANCY', w / 2, 445);
    ctx.restore();
  };

  draw(cAlb.getContext('2d')!, false);
  draw(cEm.getContext('2d')!, true);

  const map = new THREE.CanvasTexture(cAlb);
  map.colorSpace = THREE.SRGBColorSpace;
  const emissiveMap = new THREE.CanvasTexture(cEm);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  scope.trackTexture(map);
  scope.trackTexture(emissiveMap);
  return { map, emissiveMap };
}

function createDinerSignTextures(scope: DisposableScope): {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
} {
  const w = 512;
  const h = 160;
  const cAlb = document.createElement('canvas');
  cAlb.width = w;
  cAlb.height = h;
  const cEm = document.createElement('canvas');
  cEm.width = w;
  cEm.height = h;

  const draw = (ctx: CanvasRenderingContext2D, isEmissive: boolean) => {
    ctx.fillStyle = isEmissive ? '#120912' : '#1e232c';
    ctx.fillRect(0, 0, w, h);

    // Chrome + turquoise outer neon trim with crisp white-hot inner glass core
    ctx.save();
    ctx.shadowColor = '#4ef8eb';
    ctx.shadowBlur = isEmissive ? 16 : 6;
    ctx.strokeStyle = '#5efaf0';
    ctx.lineWidth = 9;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#dcfffc';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.restore();

    // Retro golden arrow streak
    ctx.save();
    ctx.shadowColor = '#ffd466';
    ctx.shadowBlur = isEmissive ? 12 : 4;
    ctx.fillStyle = '#ffdc78';
    ctx.beginPath();
    ctx.moveTo(32, 124);
    ctx.lineTo(445, 124);
    ctx.lineTo(445, 112);
    ctx.lineTo(484, 131);
    ctx.lineTo(445, 149);
    ctx.lineTo(445, 137);
    ctx.lineTo(32, 137);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Bold glowing coral-red DINER neon sign with incandescent glass core
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.save();
    ctx.shadowColor = '#ff5a4d';
    ctx.shadowBlur = isEmissive ? 20 : 8;
    ctx.fillStyle = '#ff7262';
    ctx.font = 'bold 92px Impact, Arial Black, sans-serif';
    ctx.fillText('DINER', w / 2, 66);
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#ffe0d4';
    ctx.lineWidth = 2.2;
    ctx.strokeText('DINER', w / 2, 66);
    ctx.restore();
  };

  draw(cAlb.getContext('2d')!, false);
  draw(cEm.getContext('2d')!, true);

  const map = new THREE.CanvasTexture(cAlb);
  map.colorSpace = THREE.SRGBColorSpace;
  const emissiveMap = new THREE.CanvasTexture(cEm);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  scope.trackTexture(map);
  scope.trackTexture(emissiveMap);
  return { map, emissiveMap };
}

function createCheckerboardFloorTexture(scope: DisposableScope): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const cells = 8;
  const cell = size / cells;
  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < cells; x++) {
      ctx.fillStyle = (x + y) % 2 === 0 ? '#f6ebd4' : '#1b1d24';
      ctx.fillRect(x * cell, y * cell, cell, cell);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 1);
  scope.trackTexture(tex);
  return tex;
}

function createFrontierSignTexture(
  title: string,
  subtitle: string,
  scope: DisposableScope
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#4e3522';
  ctx.fillRect(0, 0, 512, 128);
  ctx.strokeStyle = '#c89b5b';
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, 496, 112);

  ctx.fillStyle = '#f5e2b8';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 52px Georgia, serif';
  ctx.fillText(title, 256, 54);
  ctx.fillStyle = '#e5be7b';
  ctx.font = 'bold 24px Georgia, serif';
  ctx.fillText(subtitle, 256, 98);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  scope.trackTexture(tex);
  return tex;
}

function createPorcelainGasSignTexture(scope: DisposableScope): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = '#efe4cc';
  ctx.beginPath();
  ctx.arc(128, 128, 120, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#b83a2c';
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.arc(128, 128, 110, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#b83a2c';
  ctx.fillRect(30, 108, 196, 40);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#1e1b18';
  ctx.font = 'bold 54px Impact, Arial Black, sans-serif';
  ctx.fillText('GAS', 128, 72);

  ctx.fillStyle = '#f6eedc';
  ctx.font = 'bold 24px sans-serif';
  ctx.fillText('ROUTE 66', 128, 128);

  ctx.fillStyle = '#b83a2c';
  ctx.font = 'bold 58px Georgia, serif';
  ctx.fillText('66', 128, 186);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  scope.trackTexture(tex);
  return tex;
}

function createInterstateExitGantryTexture(scope: DisposableScope): {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
} {
  const w = 512;
  const h = 192;
  const cAlb = document.createElement('canvas');
  cAlb.width = w;
  cAlb.height = h;
  const cEm = document.createElement('canvas');
  cEm.width = w;
  cEm.height = h;

  const draw = (ctx: CanvasRenderingContext2D, isEm: boolean) => {
    // Authentic FHWA Highway Green (#006747)
    ctx.fillStyle = isEm ? '#022a1d' : '#006747';
    ctx.fillRect(0, 0, w, h);

    // Crisp reflective white highway border
    ctx.strokeStyle = '#f2f6f4';
    ctx.lineWidth = 7;
    ctx.strokeRect(8, 8, w - 16, h - 16);

    // Top-right EXIT 195 tab
    ctx.fillStyle = isEm ? '#043827' : '#005a3e';
    ctx.fillRect(354, 14, 142, 42);
    ctx.strokeStyle = '#f2f6f4';
    ctx.lineWidth = 3;
    ctx.strokeRect(354, 14, 142, 42);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 24px sans-serif';
    ctx.fillText('EXIT 195', 425, 36);

    // Red-white-blue Interstate I-40 shield (left)
    ctx.save();
    ctx.translate(64, 62);
    ctx.fillStyle = '#1b4f9c';
    ctx.beginPath();
    ctx.moveTo(-34, -22);
    ctx.lineTo(34, -22);
    ctx.lineTo(32, 10);
    ctx.quadraticCurveTo(28, 34, 0, 42);
    ctx.quadraticCurveTo(-28, 34, -32, 10);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#c42e2a';
    ctx.fillRect(-33, -22, 66, 16);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 30px sans-serif';
    ctx.fillText('40', 0, 14);
    ctx.restore();

    // Brown & white Historic Route 66 shield badge
    ctx.save();
    ctx.translate(148, 64);
    ctx.fillStyle = '#5c3c24';
    ctx.fillRect(-28, -28, 56, 56);
    ctx.strokeStyle = '#f5eedc';
    ctx.lineWidth = 3;
    ctx.strokeRect(-28, -28, 56, 56);
    ctx.fillStyle = '#f8f2e4';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText('HISTORIC', 0, -14);
    ctx.font = 'bold 28px Impact, sans-serif';
    ctx.fillText('66', 0, 12);
    ctx.restore();

    // Main FHWA Clearview highway lettering
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.font = 'bold 30px "Helvetica Neue", Arial, sans-serif';
    ctx.fillText('HISTORIC ROUTE 66', 196, 86);
    ctx.font = 'bold 24px "Helvetica Neue", Arial, sans-serif';
    ctx.fillStyle = '#e8f5ee';
    ctx.fillText('FLAGSTAFF · OASIS CROSSING', 44, 144);

    // Downward exit lane arrow
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(436, 120);
    ctx.lineTo(454, 120);
    ctx.lineTo(454, 146);
    ctx.lineTo(468, 146);
    ctx.lineTo(445, 170);
    ctx.lineTo(422, 146);
    ctx.lineTo(436, 146);
    ctx.closePath();
    ctx.fill();
  };

  draw(cAlb.getContext('2d')!, false);
  draw(cEm.getContext('2d')!, true);

  const map = new THREE.CanvasTexture(cAlb);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const emissiveMap = new THREE.CanvasTexture(cEm);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  scope.trackTexture(map);
  scope.trackTexture(emissiveMap);
  return { map, emissiveMap };
}

function createVolumetricBeamShaderMaterial(
  colorHex: string,
  maxOpacity: number,
  scope: DisposableScope
): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uBeamColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: maxOpacity },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uBeamColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        // ConeGeometry uv.y = 1.0 at apex (lamp), 0.0 at wide far base
        float axialFade = smoothstep(0.0, 0.72, vUv.y) * smoothstep(1.0, 0.90, vUv.y);
        // Soft Fresnel edge falloff eliminating hard paper-cone edges
        vec3 nDir = normalize(vNormalView);
        vec3 vDir = normalize(vViewPos);
        float edgeSoft = pow(abs(dot(nDir, vDir)), 1.65);
        float alpha = axialFade * edgeSoft * uOpacity;
        if (alpha < 0.002) discard;
        gl_FragColor = vec4(uBeamColor, alpha);
      }
    `,
  });
  scope.trackMaterial(mat);
  return mat;
}

function createDriveInMovieShaderMaterial(scope: DisposableScope): {
  material: THREE.ShaderMaterial;
  uniforms: Record<string, THREE.IUniform>;
} {
  // Classic 1955 black-and-white Western mesa silhouette painted onto CanvasTexture
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  // Silver-screen moonlight sky gradient
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0.0, '#1e222b');
  grad.addColorStop(0.45, '#7c8492');
  grad.addColorStop(0.72, '#e2e6ec');
  grad.addColorStop(1.0, '#30343c');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);

  // Full moon behind mesa
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(330, 82, 34, 0, Math.PI * 2);
  ctx.fill();

  // Monument Valley twin buttes silhouette
  ctx.fillStyle = '#181a1f';
  ctx.beginPath();
  ctx.moveTo(0, 256);
  ctx.lineTo(0, 178);
  ctx.lineTo(68, 172);
  ctx.lineTo(86, 108);
  ctx.lineTo(175, 108);
  ctx.lineTo(192, 168);
  ctx.lineTo(260, 172);
  ctx.lineTo(276, 124);
  ctx.lineTo(318, 124);
  ctx.lineTo(334, 174);
  ctx.lineTo(410, 176);
  ctx.lineTo(436, 134);
  ctx.lineTo(512, 138);
  ctx.lineTo(512, 256);
  ctx.closePath();
  ctx.fill();

  // Stagecoach + rider silhouette on foreground ridge
  ctx.fillStyle = '#0c0d10';
  ctx.fillRect(214, 152, 32, 18);
  ctx.beginPath();
  ctx.arc(220, 172, 7, 0, Math.PI * 2);
  ctx.arc(240, 172, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(184, 158, 22, 12);

  // Retro title lettering subtle overlay
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.font = 'italic bold 22px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText('STAGECOACH WEST', 155, 58);

  const movieTex = new THREE.CanvasTexture(canvas);
  movieTex.colorSpace = THREE.SRGBColorSpace;
  scope.trackTexture(movieTex);

  const uniforms: Record<string, THREE.IUniform> = {
    tMovie: { value: movieTex },
    uTime: { value: 0 },
    uGlow: { value: 1.0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D tMovie;
      uniform float uTime;
      uniform float uGlow;
      varying vec2 vUv;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      void main() {
        // Gentle pan & 24fps vintage projector frame wobble
        float frame = floor(uTime * 16.0);
        float flicker = 0.88 + 0.12 * sin(frame * 1.73) * cos(frame * 0.61);
        vec2 uv = vUv;
        uv.x = clamp(uv.x + sin(uTime * 0.35) * 0.025, 0.01, 0.99);

        vec3 tex = texture2D(tMovie, uv).rgb;
        float luma = dot(tex, vec3(0.299, 0.587, 0.114));

        // Silver halide grain + subtle scanline + projector vignette
        float grain = (hash21(vUv * 240.0 + frame) - 0.5) * 0.09;
        float scratch = smoothstep(0.992, 1.0, hash21(vec2(floor(vUv.x * 160.0), frame))) * 0.16;
        vec2 vc = (vUv - 0.5) * 1.45;
        float vig = 1.0 - dot(vc, vc) * 0.42;

        // Warm silver-blue CRT/projector glow (HDR > 1.2 for crisp twilight contrast!)
        vec3 col = vec3(0.94, 0.96, 1.04) * max(0.08, (luma + grain + scratch) * vig * flicker * 1.74);
        gl_FragColor = vec4(col * uGlow, 1.0);
      }
    `,
  });
  scope.trackMaterial(material);
  return { material, uniforms };
}

/** Real Monument Valley / Painted Desert Horizontal Navajo Sandstone Sedimentary Strata Texture */
function createNavajoStrataTexture(scope: DisposableScope): THREE.CanvasTexture {
  const w = 256;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const rng = createSeededRng(860266);

  // Authentic Colorado Plateau geological beds: terracotta, iron-oxide crimson, warm ochre & buff Navajo sandstone
  const strataPalette: Array<{ color: string; weight: number }> = [
    { color: '#c95c38', weight: 32 }, // Painted terracotta sandstone
    { color: '#8a2f23', weight: 22 }, // Deep iron-oxide Wingate crimson shale
    { color: '#e6ba7e', weight: 26 }, // Sun-bleached buff Navajo sandstone bench
    { color: '#d47c44', weight: 30 }, // Warm desert canyon ochre-orange
    { color: '#75251d', weight: 16 }, // Dark hematite iron-oxide crevice seam
    { color: '#df9a54', weight: 24 }, // Golden Kayenta amber sandstone
    { color: '#b96954', weight: 18 }, // Pale rose-clay Painted Desert Chinle layer
    { color: '#ecc892', weight: 18 }, // Cream-buff sandstone caprock band
    { color: '#a83c2a', weight: 28 }, // Classic Monument Valley red-rock cliff
    { color: '#cf713d', weight: 26 }, // Sun-baked burnt sienna ledge
  ];

  // Fill seamless horizontal sedimentary bands across full vertical height (wraps cleanly on T)
  let y = 0;
  let bandIdx = 0;
  while (y < h) {
    const spec = strataPalette[bandIdx % strataPalette.length];
    const bandH = Math.min(h - y, Math.max(10, Math.round(spec.weight * (0.72 + rng() * 0.56))));
    const grad = ctx.createLinearGradient(0, y, 0, y + bandH);
    grad.addColorStop(0.0, spec.color);
    grad.addColorStop(0.84, spec.color);
    grad.addColorStop(1.0, '#6a261c'); // subtle recessed bedding shadow line between benches
    ctx.fillStyle = grad;
    ctx.fillRect(0, y, w, bandH);

    // Crisp dark horizontal erosion undercut line at major geological bed transitions
    ctx.fillStyle = bandIdx % 2 === 0 ? 'rgba(38, 14, 10, 0.42)' : 'rgba(54, 22, 15, 0.24)';
    ctx.fillRect(0, y, w, bandIdx % 3 === 0 ? 3 : 2);

    // Subtle sun-bleached sandstone ledge highlight right below undercut
    ctx.fillStyle = 'rgba(255, 224, 178, 0.22)';
    ctx.fillRect(0, Math.min(h - 1, y + 3), w, 2);

    // Fine internal cross-bedding sedimentary micro-striations inside each rock bed
    for (let sy = y + 4; sy < y + bandH - 2; sy += 3) {
      ctx.fillStyle = rng() > 0.5 ? 'rgba(255, 214, 168, 0.09)' : 'rgba(42, 14, 10, 0.10)';
      ctx.fillRect(0, sy, w, 1);
    }

    y += bandH;
    bandIdx++;
  }

  // Subtle vertical desert-varnish mineral rainwater streaks staining the sandstone cliff face
  for (let i = 0; i < 42; i++) {
    const sx = rng() * w;
    const sw = 2 + rng() * 8;
    const streakGrad = ctx.createLinearGradient(0, 0, 0, h);
    streakGrad.addColorStop(0, 'rgba(34, 15, 13, 0.22)');
    streakGrad.addColorStop(0.5, 'rgba(34, 15, 13, 0.08)');
    streakGrad.addColorStop(1, 'rgba(34, 15, 13, 0.20)');
    ctx.fillStyle = streakGrad;
    ctx.fillRect(sx, 0, sw, h);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  scope.trackTexture(tex);
  return tex;
}

/** Authentic 1950 Holbrook Wigwam Motel White Concrete Teepee Painted Zig-Zag Texture */
function createWigwamTexture(scope: DisposableScope): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Warm sun-baked cream-white stucco cone wall
  ctx.fillStyle = '#f3eadb';
  ctx.fillRect(0, 0, w, h);

  // Subtle desert plaster mottle & weathered base dusting
  const baseGrad = ctx.createLinearGradient(0, h * 0.72, 0, h);
  baseGrad.addColorStop(0, 'rgba(165, 108, 72, 0)');
  baseGrad.addColorStop(1, 'rgba(155, 96, 62, 0.26)');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, h * 0.72, w, h * 0.28);

  // Signature Holbrook Wigwam crimson-red upper & lower trim stripes
  ctx.fillStyle = '#c83b2b';
  ctx.fillRect(0, 118, w, 12);
  ctx.fillRect(0, 178, w, 14);

  // Bold Southwest painted red zig-zag / stepped diamond motif between bands
  ctx.strokeStyle = '#c83b2b';
  ctx.lineWidth = 7;
  ctx.beginPath();
  const teeth = 16;
  const step = w / teeth;
  for (let i = 0; i <= teeth; i++) {
    const x = i * step;
    const y = i % 2 === 0 ? 136 : 170;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // Turquoise accent dots tucked inside zig-zag peaks
  ctx.fillStyle = '#2ea9a4';
  for (let i = 0; i < teeth; i += 2) {
    ctx.beginPath();
    ctx.arc(i * step + step, 146, 5, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  scope.trackTexture(tex);
  return tex;
}

/** Retro 1955 Glowing Neon Marquee Header for Mesa Drive-In Cinema */
function createDriveInMarqueeTexture(scope: DisposableScope): {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
} {
  const w = 512;
  const h = 128;
  const cAlb = document.createElement('canvas');
  cAlb.width = w;
  cAlb.height = h;
  const cEm = document.createElement('canvas');
  cEm.width = w;
  cEm.height = h;

  const draw = (ctx: CanvasRenderingContext2D, isEm: boolean) => {
    ctx.fillStyle = isEm ? '#0d0914' : '#1b2230';
    ctx.fillRect(0, 0, w, h);

    // Turquoise outer marquee neon tube
    ctx.save();
    ctx.shadowColor = '#4cf6ea';
    ctx.shadowBlur = isEm ? 14 : 6;
    ctx.strokeStyle = '#56faf0';
    ctx.lineWidth = 7;
    ctx.strokeRect(8, 8, w - 16, h - 16);
    ctx.restore();

    // Warm incandescent marquee chasing bulbs along top & bottom edges
    ctx.fillStyle = '#ffe99c';
    for (let x = 28; x <= w - 28; x += 28) {
      ctx.beginPath();
      ctx.arc(x, 20, 4.2, 0, Math.PI * 2);
      ctx.arc(x, h - 20, 4.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Flanking Googie atomic stars
    for (const sx of [56, w - 56]) {
      ctx.save();
      ctx.translate(sx, h / 2);
      ctx.strokeStyle = '#ffd86e';
      ctx.lineWidth = 3.5;
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a) * 18, Math.sin(a) * 18);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Glowing coral-gold MESA DRIVE-IN lettering
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.save();
    ctx.shadowColor = '#ff6a58';
    ctx.shadowBlur = isEm ? 16 : 6;
    ctx.fillStyle = '#ff8468';
    ctx.font = 'bold 46px Impact, Arial Black, sans-serif';
    ctx.fillText('MESA DRIVE-IN', w / 2, h / 2 + 2);
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#fff0d6';
    ctx.font = 'bold 44px Impact, Arial Black, sans-serif';
    ctx.fillText('MESA DRIVE-IN', w / 2, h / 2 + 2);
    ctx.restore();
  };

  draw(cAlb.getContext('2d')!, false);
  draw(cEm.getContext('2d')!, true);

  const map = new THREE.CanvasTexture(cAlb);
  map.colorSpace = THREE.SRGBColorSpace;
  const emissiveMap = new THREE.CanvasTexture(cEm);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  scope.trackTexture(map);
  scope.trackTexture(emissiveMap);
  return { map, emissiveMap };
}

/**
 * Photo-matched Blue Swallow / Route 66 Motel Neon Sign Texture (from west_1955_neon.jpg):
 * Electric cobalt-cyan script & swallow + vivid magenta-red MOTEL block letters + emerald green AIR badge!
 */
function createBlueSwallowMotelTextures(scope: DisposableScope): {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
} {
  const w = 512;
  const h = 256;
  const cAlb = document.createElement('canvas');
  cAlb.width = w;
  cAlb.height = h;
  const cEm = document.createElement('canvas');
  cEm.width = w;
  cEm.height = h;

  const draw = (ctx: CanvasRenderingContext2D, isEm: boolean) => {
    ctx.fillStyle = isEm ? '#04060d' : '#101521';
    ctx.fillRect(0, 0, w, h);

    // Outer neon border
    ctx.save();
    ctx.shadowColor = '#3a9eff';
    ctx.shadowBlur = isEm ? 16 : 6;
    ctx.strokeStyle = '#62bdff';
    ctx.lineWidth = 6;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.restore();

    // Glowing flying neon swallow silhouette (top right)
    ctx.save();
    ctx.translate(390, 62);
    ctx.shadowColor = '#46b4ff';
    ctx.shadowBlur = isEm ? 18 : 7;
    ctx.strokeStyle = '#9ce0ff';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(-48, 8);
    ctx.quadraticCurveTo(-18, -32, 16, -8);
    ctx.lineTo(54, -22);
    ctx.lineTo(24, 6);
    ctx.lineTo(50, 18);
    ctx.quadraticCurveTo(4, 24, -48, 8);
    ctx.stroke();
    ctx.restore();

    // Cobalt-cyan script "Blue Swallow"
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.save();
    ctx.shadowColor = '#3ea8ff';
    ctx.shadowBlur = isEm ? 18 : 6;
    ctx.fillStyle = '#8ad6ff';
    ctx.font = 'italic bold 48px Georgia, serif';
    ctx.fillText('Blue Swallow', 228, 76);
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#eaf8ff';
    ctx.font = 'italic bold 46px Georgia, serif';
    ctx.fillText('Blue Swallow', 228, 76);
    ctx.restore();

    // Vivid magenta-crimson block "MOTEL"
    ctx.save();
    ctx.shadowColor = '#ff2a62';
    ctx.shadowBlur = isEm ? 22 : 8;
    ctx.fillStyle = '#ff4274';
    ctx.font = 'bold 82px Impact, Arial Black, sans-serif';
    ctx.fillText('MOTEL', 292, 166);
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#ffd6e2';
    ctx.lineWidth = 2.2;
    ctx.strokeText('MOTEL', 292, 166);
    ctx.restore();

    // Emerald-green "100% AIR" left wing badge
    ctx.save();
    ctx.shadowColor = '#28ff78';
    ctx.shadowBlur = isEm ? 16 : 6;
    ctx.fillStyle = '#52ff94';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText('100%', 82, 144);
    ctx.fillText('AIR', 82, 174);
    ctx.restore();

    // Bottom red VACANCY · TV ribbon
    ctx.save();
    ctx.shadowColor = '#ff5238';
    ctx.shadowBlur = isEm ? 14 : 5;
    ctx.fillStyle = '#ff7252';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText('VACANCY  ·  TV  ·  ROUTE 66', w / 2, 224);
    ctx.restore();
  };

  draw(cAlb.getContext('2d')!, false);
  draw(cEm.getContext('2d')!, true);

  const map = new THREE.CanvasTexture(cAlb);
  map.colorSpace = THREE.SRGBColorSpace;
  const emissiveMap = new THREE.CanvasTexture(cEm);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  scope.trackTexture(map);
  scope.trackTexture(emissiveMap);
  return { map, emissiveMap };
}

/** Parameterized Mid-Century Route 66 Storefront Neon Marquee / Blade Sign Texture */
function createRoute66NeonSignTextures(
  opts: {
    line1: string;
    line2?: string;
    primaryHex: string;
    accentHex: string;
    vertical?: boolean;
  },
  scope: DisposableScope
): { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture } {
  const w = opts.vertical ? 160 : 384;
  const h = opts.vertical ? 448 : 144;
  const cAlb = document.createElement('canvas');
  cAlb.width = w;
  cAlb.height = h;
  const cEm = document.createElement('canvas');
  cEm.width = w;
  cEm.height = h;

  const draw = (ctx: CanvasRenderingContext2D, isEm: boolean) => {
    ctx.fillStyle = isEm ? '#080912' : '#181e2c';
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.shadowColor = opts.accentHex;
    ctx.shadowBlur = isEm ? 16 : 6;
    ctx.strokeStyle = opts.accentHex;
    ctx.lineWidth = 8;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.restore();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (opts.vertical) {
      const chars = opts.line1.split('');
      const step = (h - 76) / Math.max(1, chars.length);
      ctx.save();
      ctx.shadowColor = opts.primaryHex;
      ctx.shadowBlur = isEm ? 18 : 7;
      ctx.fillStyle = opts.primaryHex;
      ctx.font = 'bold 48px Impact, Arial Black, sans-serif';
      chars.forEach((ch, idx) => {
        const y = 44 + step * (idx + 0.5);
        ctx.fillText(ch, w / 2, y);
        ctx.fillStyle = '#fff5ea';
        ctx.fillText(ch, w / 2, y);
        ctx.fillStyle = opts.primaryHex;
      });
      ctx.restore();
    } else {
      ctx.save();
      ctx.shadowColor = opts.primaryHex;
      ctx.shadowBlur = isEm ? 20 : 7;
      ctx.fillStyle = opts.primaryHex;
      ctx.font = opts.line2 ? 'bold 54px Impact, Arial Black, sans-serif' : 'bold 66px Impact, Arial Black, sans-serif';
      const y1 = opts.line2 ? 54 : h / 2 + 2;
      ctx.fillText(opts.line1, w / 2, y1);
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#fff6ea';
      ctx.lineWidth = 1.8;
      ctx.strokeText(opts.line1, w / 2, y1);
      ctx.restore();

      if (opts.line2) {
        ctx.save();
        ctx.shadowColor = opts.accentHex;
        ctx.shadowBlur = isEm ? 14 : 5;
        ctx.fillStyle = opts.accentHex;
        ctx.font = 'bold 28px sans-serif';
        ctx.fillText(opts.line2, w / 2, 106);
        ctx.restore();
      }
    }
  };

  draw(cAlb.getContext('2d')!, false);
  draw(cEm.getContext('2d')!, true);

  const map = new THREE.CanvasTexture(cAlb);
  map.colorSpace = THREE.SRGBColorSpace;
  const emissiveMap = new THREE.CanvasTexture(cEm);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  scope.trackTexture(map);
  scope.trackTexture(emissiveMap);
  return { map, emissiveMap };
}

// ============================================================================
// Descriptor: Map 3 — The Great Western Crossing (1848–2026)
// ============================================================================

export const WESTERN_DESCRIPTOR: MicroMapDescriptor = {
  id: 'western',
  name: {
    zh: '西部大通道 · 铁路与66号公路',
    en: 'The Great Western Crossing',
  },
  region: {
    zh: '科罗拉多红岩高原 · 弗拉格斯塔夫',
    en: 'Colorado Plateau · Flagstaff, AZ',
  },
  tagline: {
    zh: '从大篷车篝火、太平洋铁路栈桥、66号公路霓虹到新能源暗夜星海',
    en: 'From Pioneer Campfires & Iron Trestles to Route 66 Neon & Dark-Sky Clean Energy',
  },
  lat: 35.1983,
  lon: -111.6513,
  yearSpan: [1848, 2026],
  anchorName: {
    zh: '绿洲孤杨与红岩拱门',
    en: 'The Lone Oasis Cottonwood & Sandstone Arch',
  },
  anchorDescription: {
    zh: '峡谷溪畔的盘根绿洲棉白杨与天然红砂岩拱门：1848 年先驱篝火在此首次点亮，历经铁路、66 号公路与州际时代，至 2026 年依旧守望老餐厅与暗夜银河。',
    en: 'A gnarled desert cottonwood and carved red-sandstone arch by the arroyo bend—first illuminated by 1848 pioneer embers and still standing faithfully beside the preserved 1955 Diner in 2026.',
  },
  anchorPos: [ANCHOR_X, 0.45, ANCHOR_Z],
  accentColor: '#e87a4a',
  cityId: 'flagstaff',
  orbitBounds: {
    minDistance: 10,
    maxDistance: 96,
    minPolar: THREE.MathUtils.degToRad(18),
    maxPolar: THREE.MathUtils.degToRad(74),
    panRadius: 32,
  },
  eras: [
    // Era 0: 1848
    {
      index: 0,
      year: 1848,
      title: { zh: '西进大篷车与峡谷篝火', en: 'Pioneer Trail & Canyon Campfire' },
      subtitle: { zh: '1848 · 大西南古道与红岩绿洲', en: '1848 · Overland Frontier & Red-Rock Oasis' },
      summary: {
        zh: '车辙深深切入赭红沙谷，白色帆布大篷车围拢在绿洲棉白杨与红岩拱门下的篝火旁，土坯驿站与马厩在钴蓝星夜中亮起暖黄油灯。',
        en: 'White-canvas Conestoga wagons circle around a crackling campfire beneath the Oasis Cottonwood and red-sandstone arch while an adobe trading post glows in the cobalt starlit desert.',
      },
      weather: 'clear',
      weatherIntensity: 0.0,
      soundBed: 'frontier_rail',
      gradePreset: 'colonial_candle',
      defaultNightFactor: 0.20,
      signatureMilestone: {
        zh: '1848 年瓜达卢佩-伊达尔戈条约开辟西进通道，大篷车队沿第 35 纬线穿越红岩高原',
        en: '1848 Treaty of Guadalupe Hidalgo opens the Southwest corridor to overland wagon trains',
      },
      hotspots: [
        {
          id: 'west_anchor_cottonwood',
          mapId: 'western',
          eraIndex: -1,
          worldPos: [-8.8, 2.5, 5.4],
          cameraOffset: [7.6, 5.4, 9.2],
          yearLabel: '1848–2026',
          title: { zh: '绿洲孤杨与红岩拱门（永恒锚点）', en: 'Lone Oasis Cottonwood & Sandstone Arch' },
          story: {
            zh: '沙漠罕见的季节性泉眼孕育出这棵盘根错节的棉白杨，身旁天然风蚀的纳瓦霍红砂岩拱门成为跨越近两百年的路标：无论大篷车、蒸汽铁路、66 号公路还是州际高架更迭，这束温暖灯火从未熄灭。',
            en: 'Fed by a perennial canyon seep, this sprawling cottonwood and natural red-sandstone arch guided generations of travelers—standing unchanged from 1848 pioneer embers through 2026 clean-energy nights.',
          },
          lookCloser: {
            zh: '细看红砂岩拱门内壁被篝火映出的暖橘余烬反光，以及五个时代始终未曾挪动分毫的树冠坐标。',
            en: 'Notice how warm campfire ember light washes the underside of the sandstone arch at the exact same coordinates across every era.',
          },
          source: 'NPS Route 66 Corridor Preservation / Colorado Plateau Geological Survey',
          compareEraIndex: 4,
        },
        {
          id: 'west_1848_wagons',
          mapId: 'western',
          eraIndex: 0,
          worldPos: [-5.2, 1.1, 5.6],
          cameraOffset: [7.2, 5.0, 8.8],
          yearLabel: '1848',
          title: { zh: '康涅斯托加大篷车营地', en: 'Circled Conestoga Wagon Caravan' },
          story: {
            zh: '1848 年前后，数以万计拓荒者驾驭白帆拱顶篷车西越高原与干峡谷，日行仅十余英里，入夜便围成环形营阵守护牲畜并燃起干柴篝火。',
            en: 'In 1848, canvas-hooded Conestoga wagons traversed rugged red-rock passes at twelve miles per day, circling at dusk around a central campfire for warmth and protection.',
          },
          lookCloser: {
            zh: '观察古道上缓慢西行的篷车纵队与峡谷崖畔手提暖灯的孤骑巡夜人。',
            en: 'Watch the slow wagon caravan winding across the ochre trail and the lone lantern rider patrolling the canyon rim.',
          },
          source: 'NPS National Historic Trails (Santa Fe & California Trails)',
        },
        {
          id: 'west_1848_trading_post',
          mapId: 'western',
          eraIndex: 0,
          worldPos: [-1.8, 1.8, 3.6],
          cameraOffset: [7.8, 5.2, 8.5],
          yearLabel: '1848',
          title: { zh: '土坯驿站与木栏马厩', en: 'Adobe Stagecoach Trading Post & Corral' },
          story: {
            zh: '采用晒干红泥砖砌筑、屋檐伸出原木横梁（Vigas）的西南土坯驿站，为横穿荒漠的驿马邮车提供换马、饮水与干粮补给。',
            en: 'Built of sun-dried desert adobe with projecting timber roof vigas, frontier waystations supplied fresh relay horses, water barrels, and provisions along arid canyon crossings.',
          },
          source: 'NPS Santa Fe Trail / Arizona Historical Society',
        },
      ],
    },

    // Era 1: 1869
    {
      index: 1,
      year: 1869,
      title: { zh: '太平洋铁路与金道钉', en: 'Iron Horse & Timber Trestle' },
      subtitle: { zh: '1869 · 跨大陆钢铁动脉飞越峡谷', en: '1869 · Transcontinental Rail & Golden Spike' },
      summary: {
        zh: '巍峨交叉木构铁路栈桥凌空跨越右侧干峡谷，1869 型 4-4-0 蒸汽机车喷吐卷云白烟鸣笛驰过，轨道交汇处闪耀金道钉铜辉，假山墙木站与西部酒馆灯火通明。',
        en: 'A soaring cross-braced timber trestle spans Canyon Diablo as an 1869 4-4-0 steam locomotive billows white smoke past a booming false-front depot, brick rail warehouses, cedar water tower, and glowing Golden Spike junction.',
      },
      weather: 'clear',
      weatherIntensity: 0.0,
      soundBed: 'frontier_rail',
      gradePreset: 'gaslamp_amber',
      defaultNightFactor: 0.08,
      signatureMilestone: {
        zh: '1869 年 5 月 10 日普罗蒙特里峰钉下金道钉，跨大陆旅行由半年骤缩至六天',
        en: 'May 10, 1869 — The Golden Spike unites east and west rails, cutting coast-to-coast travel from 6 months to 6 days',
      },
      hotspots: [
        {
          id: 'west_1869_trestle',
          mapId: 'western',
          eraIndex: 1,
          worldPos: [21.4, 1.5, -2.85],
          cameraOffset: [9.2, 6.4, 10.8],
          yearLabel: '1869',
          title: { zh: '峡谷木构铁路栈桥', en: 'Cross-Braced Timber Canyon Trestle' },
          story: {
            zh: '为了快速征服西部险峻干峡谷，铁路工程师以成排交叉斜撑的花旗松木排架（Timber Bents）凌空架起百尺高桥，让百吨铁马呼啸飞越红岩沟壑。',
            en: 'To bridge Western arroyos rapidly, railroad engineers erected towering multi-bent Douglas-fir timber trestles braced with X-timbers strong enough to carry roaring iron locomotives.',
          },
          lookCloser: {
            zh: '留意桥下峡谷溪流如何倒映 4-4-0 蒸汽机车铜质车灯的温暖光束。',
            en: 'Look down into the narrow arroyo creek shimmering beneath the trestle timbers as the brass headlamp passes overhead.',
          },
          source: 'Union Pacific Historical Collection / Golden Spike NHP',
        },
        {
          id: 'west_1869_golden_spike',
          mapId: 'western',
          eraIndex: 1,
          worldPos: [3.5, 1.2, -2.85],
          cameraOffset: [6.8, 5.2, 9.2],
          yearLabel: '1869',
          title: { zh: '金道钉交汇点与 4-4-0 蒸汽特快', en: 'Golden Spike Junction & 4-4-0 Steam Express' },
          story: {
            zh: '1869 年 5 月 10 日，联合太平洋与中央太平洋铁路接轨并钉入象征性的黄金道钉；高烟囱、大铜灯的 4-4-0“美洲型”机车随即开启横贯美利坚的钢铁纪元。',
            en: 'On May 10, 1869, the ceremonial Golden Spike joined America’s transcontinental rails—unleashing classic American 4-4-0 locomotives across deserts and mountain passes.',
          },
          source: 'Union Pacific / National Park Service Golden Spike NHP',
        },
        {
          id: 'west_1869_depot_saloon',
          mapId: 'western',
          eraIndex: 1,
          worldPos: [-1.95, 2.2, -3.27],
          cameraOffset: [8.0, 5.4, 9.5],
          yearLabel: '1869',
          title: { zh: '铁路水塔、假山墙木站与西部酒馆', en: 'Railroad Water Tower, Depot & Frontier Main Street' },
          story: {
            zh: '蒸汽机车每隔十余英里便需补水，高架木水塔与电报杆由此催生了无数西部铁路镇；沿着木栈廊立起的假山墙木站、货仓与暖光酒馆成为边疆夜晚最热闹的灯塔。',
            en: 'Because steam boilers required water every 10–15 miles, timber water towers and telegraph lines birthed boomtown depots, rail freight sheds, and warm false-front saloons across the West.',
          },
          source: 'Union Pacific / Library of Congress Historic American Buildings Survey',
        },
      ],
    },

    // Era 2: 1926
    {
      index: 2,
      year: 1926,
      title: { zh: '66号公路诞生', en: 'Birth of Route 66 & Tin Lizzies' },
      subtitle: { zh: '1926 · 母亲之路与弗拉格斯塔夫砖砌老街', en: '1926 · The Mother Road, Santa Fe Depot & Brick Town' },
      summary: {
        zh: '双车道 66 号公路贯穿弗拉格斯塔夫砖砌商业街与红砖都铎风圣菲火车站，韦瑟福德旅馆与百货商行灯火绵延，灰泥小屋加油站、玻璃重力油泵与汽车露营木屋迎来滚滚福特 T 型车流。',
        en: 'Two-lane U.S. Route 66 weaves past Flagstaff’s brick-and-Tudor Santa Fe Depot, Weatherford Hotel, bustling brick storefronts, stucco cottage filling station with glowing gravity pumps, and Model T traffic.',
      },
      weather: 'mist',
      weatherIntensity: 0.35,
      soundBed: 'frontier_rail',
      gradePreset: 'gaslamp_amber',
      defaultNightFactor: 0.10,
      signatureMilestone: {
        zh: '1926 年 11 月 11 日美国 66 号公路正式编号定名，全长 2,448 英里连通芝加哥与太平洋',
        en: 'November 11, 1926 — U.S. Route 66 is officially commissioned across 2,448 miles from Chicago to Santa Monica',
      },
      hotspots: [
        {
          id: 'west_1926_shield',
          mapId: 'western',
          eraIndex: 2,
          worldPos: [-5.2, 1.5, 6.2],
          cameraOffset: [6.0, 4.6, 8.0],
          yearLabel: '1926',
          title: { zh: '美国 66 号公路盾形里程碑', en: 'U.S. Route 66 Shield Milepost' },
          story: {
            zh: '1926 年 11 月 11 日，全美首个联邦编号公路网正式启用，66 号公路串联起八个州的农田与红岩荒漠，被作家斯坦贝克誉为承载美国西迁梦想的“母亲之路”。',
            en: 'Commissioned on November 11, 1926, U.S. Highway 66 linked eight states from Illinois to California, immortalized by John Steinbeck as America’s “Mother Road.”',
          },
          source: 'NPS Route 66 Corridor Preservation Program',
        },
        {
          id: 'west_1926_filling_station',
          mapId: 'western',
          eraIndex: 2,
          worldPos: [-2.2, 2.0, 4.4],
          cameraOffset: [7.5, 5.2, 9.0],
          yearLabel: '1926',
          title: { zh: '灰泥小屋加油站与圣菲红砖车站', en: 'Stucco Cottage Filling Station & Santa Fe Depot' },
          story: {
            zh: '1926 年建成的弗拉格斯塔夫红砖都铎风格圣菲铁路客站与 66 号公路旁模仿农舍雨棚的早期加油站相互辉映，玻璃量筒重力油泵在暖黄顶灯下照亮西行车流。',
            en: 'Flagstaff’s 1926 brick-and-half-timber Santa Fe Depot anchored Route 66 downtown while cottage-style filling stations lit up visible glass gravity pumps for transcontinental motorists.',
          },
          source: 'NPS Route 66 / Federal Highway Administration (FHWA)',
        },
        {
          id: 'west_1926_motor_cabins',
          mapId: 'western',
          eraIndex: 2,
          worldPos: [5.0, 1.9, 3.2],
          cameraOffset: [8.2, 5.4, 9.2],
          yearLabel: '1926',
          title: { zh: '汽车露营木屋群与牧场木风车', en: 'Auto-Camp Motor Cabins & Ranch Windmill' },
          story: {
            zh: '随着私家车普及，公路旁兴起庭院式小木屋“汽车营地”（现代汽车旅馆前身），庭院悬挂爱迪生灯泡串，身旁旋转的木塔风车源源不断汲取沙漠地下水。',
            en: 'Before modern motels, travelers pulled into auto-camp cabin courts strung with warm Edison bulbs beside tall timber windmills pumping deep desert groundwater.',
          },
          source: 'NPS Route 66 / Smithsonian National Museum of American History',
        },
      ],
    },

    // Era 3: 1955
    {
      index: 3,
      year: 1955,
      title: { zh: '霓虹66号公路与汽车影院', en: 'Googie Neon Strip & Chrome Dream' },
      subtitle: { zh: '1955 · 繁华霓虹主街、镀铬餐厅与红岩汽车影院', en: '1955 · Full Route 66 Neon Main Street & Super Chief' },
      summary: {
        zh: '繁华的 66 号公路霓虹商业街在靛蓝夜色中全线点亮！蓝燕旅馆、奥菲姆剧院、古奇镀铬餐厅、星光旅馆霓虹巨塔、三座印第安帐篷旅社、红岩崖下汽车影院与飞驰钢桁桥的“超级酋长”流线列车交相辉映。',
        en: 'The entire Route 66 town blazes with neon under deep indigo dusk: Blue Swallow & Starlight motels, Orpheum Theater, Googie chrome diner, Holbrook Wigwam teepees, Mesa Drive-In cinema, bustling residential cottages, and the Super Chief crossing Canyon Diablo.',
      },
      weather: 'clear',
      weatherIntensity: 0.0,
      soundBed: 'midcentury_neon',
      gradePreset: 'kodachrome',
      defaultNightFactor: 0.62,
      signatureMilestone: {
        zh: '1955 年战后公路旅行达到巅峰：全美汽车影院突破 4,000 座，绵延霓虹招牌点亮 66 号公路重镇',
        en: '1955 — Postwar highway culture peaks with glowing Route 66 neon main streets, tailfinned cruisers, and 4,000+ drive-ins',
      },
      hotspots: [
        {
          id: 'west_1955_diner',
          mapId: 'western',
          eraIndex: 3,
          worldPos: [-2.2, 2.5, 4.4],
          cameraOffset: [7.6, 5.2, 9.2],
          yearLabel: '1955',
          title: { zh: '古奇飞镖顶镀铬汽车餐厅', en: 'Googie Boomerang-Roof Chrome Diner' },
          story: {
            zh: '受喷气时代启发的前卫“古奇建筑”以悬挑飞镖屋顶、弧形全景玻璃、黑白格地板与珊瑚红霓虹 DINER 招牌闻名，几十年后仍被作为活态公路遗产悉心保留至今。',
            en: 'Space-age Googie architecture fused upswept cantilevered boomerang roofs, stainless chrome trim, checkerboard tile floors, and blazing coral DINER neon—preserved here into 2026.',
          },
          lookCloser: {
            zh: '透过弧形玻璃窗可以看见内部发亮的黑白棋盘格地板与红凳吧台；切换到 2026 对比视图看看它如何被完整留存！',
            en: 'Peer through the curved glass to spot the illuminated checkerboard floor—then open Split Compare against 2026 to see this exact diner lovingly preserved.',
          },
          source: 'NPS Route 66 Corridor Preservation Program',
          compareEraIndex: 4,
        },
        {
          id: 'west_1955_starlight_motel',
          mapId: 'western',
          eraIndex: 3,
          worldPos: [2.2, 4.3, 6.5],
          cameraOffset: [8.4, 5.5, 9.6],
          yearLabel: '1955',
          title: { zh: '星光汽车旅馆霓虹巨塔与霍尔布鲁克帐篷旅社', en: 'Starlight Motel Neon Pylon, Wigwams & Super Chief' },
          story: {
            zh: '高达数丈的星芒霓虹招牌与红纹白锥帐篷旅社在荒漠夜色中化作 60 英里时速也能一眼望见的灯塔；不远处多股道铁路与钢桁桥上，圣菲铁路银红涂装的“超级酋长”流线型柴油特快呼啸西行。',
            en: 'Towering atomic-starburst neon pylons and Holbrook Wigwam teepees beckoned highway travelers at 60 mph while Santa Fe’s silver-and-crimson Super Chief crossed the steel-truss canyon bridge.',
          },
          source: 'NPS Route 66 / Smithsonian NMAH / Santa Fe Railway Archives',
        },
        {
          id: 'west_1955_drivein',
          mapId: 'western',
          eraIndex: 3,
          worldPos: [-25.8, 3.8, 3.5],
          cameraOffset: [10.6, 6.2, 10.8],
          yearLabel: '1955',
          title: { zh: '红岩崖下露天汽车影院', en: 'Mesa Open-Air Drive-In Cinema' },
          story: {
            zh: '1950 年代中期全美矗立着四千余座露天汽车影院：粉彩尾鳍轿车扇形排开，将铁盒喇叭挂在车窗上，伴随闪烁的黑白西部片光影与头顶红岩星夜度过夏夜。',
            en: 'At the 1950s peak of America’s 4,000+ drive-ins, pastel tailfinned cruisers fanned out beneath towering red mesas as flickering monochrome Western reels lit up the desert twilight.',
          },
          source: 'Smithsonian National Museum of American History / NPS Route 66',
        },
      ],
    },

    // Era 4: 2026
    {
      index: 4,
      year: 2026,
      title: { zh: '州际高架与新能源绿洲', en: 'Solar Oasis, I-40 Bypass & Dark-Sky Horizon' },
      subtitle: { zh: '2026 · 历史留存、清洁能源与星辉篷车轮', en: '2026 · Divided I-40 Viaduct, Renewables & Dark-Sky Tribute' },
      summary: {
        zh: '双向四车道 I-40 州际混凝土高架桥挂着 EXIT 195 绿色龙门牌优雅掠过城南，绕行完整留存的 66 号公路霓虹老街、圣菲老站与 1955 镀铬餐厅；BNSF 双层集装箱列车呼啸穿过闪红灯道口，蓝光光伏超充站、红岩台地风电、洛厄尔木桶穹顶天文台与天际银河大篷车轮星座遥相致敬 1848。',
        en: 'A sweeping divided 4-lane I-40 concrete viaduct with EXIT 195 gantry glides south of the preserved Historic Route 66 neon strip, Santa Fe Depot, and 1955 Diner—joined by BNSF double-stack freight, a cyan solar EV Supercharger, spinning mesa wind turbines, Lowell Clark Observatory dome, and the Milky Way wagon-wheel constellation.',
      },
      weather: 'clear',
      weatherIntensity: 0.0,
      soundBed: 'modern_skyline',
      gradePreset: 'modern_sapphire',
      defaultNightFactor: 0.14,
      signatureMilestone: {
        zh: '2026 年 66 号公路百年与建国 250 周年交汇：老霓虹、光伏超充、高原风电与暗夜保护区共生',
        en: '2026 marks both America’s 250th and Route 66’s Centennial — uniting heritage neon, clean-grid solar/wind, and dark-sky stewardship',
      },
      hotspots: [
        {
          id: 'west_2026_interstate',
          mapId: 'western',
          eraIndex: 4,
          worldPos: [-2.0, 5.2, 23.1],
          cameraOffset: [11.0, 7.2, 13.5],
          yearLabel: '2026',
          title: { zh: 'I-40 州际高架桥与 EXIT 195 龙门架', en: 'Divided I-40 Viaduct & Preserved Route 66' },
          story: {
            zh: '源于 1956 年联邦州际公路法案的 I-40 州际干线在 1985 年绕行旧 66 号公路；而在此地，高速高架优雅掠过南侧社区边缘，让老城霓虹商业街、绿洲棉白杨与 1955 老餐厅在百年之际完整共生。',
            en: 'Authorized by the 1956 Federal-Aid Highway Act, divided Interstate 40 bypassed old Route 66—here gliding gracefully south so downtown’s historic neon strip, 1955 Diner, and Oasis Cottonwood endure.',
          },
          source: 'Federal Highway Administration (FHWA) / NPS Route 66 Centennial',
          compareEraIndex: 3,
        },
        {
          id: 'west_2026_clean_energy',
          mapId: 'western',
          eraIndex: 4,
          worldPos: [5.0, 2.4, 3.6],
          cameraOffset: [8.8, 5.8, 9.8],
          yearLabel: '2026',
          title: { zh: '光伏顶棚超充绿洲与红岩台地风电', en: 'Solar-Canopy EV Supercharger & Mesa Wind Ridge' },
          story: {
            zh: '西部充沛的日照与高原季风令红岩走廊转型为清洁能源枢纽：斜向光伏玻璃雨棚既为电动车辆遮阳又直供超充青光桩，后方红岩台地三座白色风机在夜风中平稳旋转。',
            en: 'Abundant Southwestern sun and plateau winds power a clean-energy highway oasis—angled photovoltaic canopies shade cyan-lit EV Superchargers while ridge-top wind turbines turn steadily above.',
          },
          source: 'U.S. Energy Information Administration (EIA)',
        },
        {
          id: 'west_2026_darksky',
          mapId: 'western',
          eraIndex: 4,
          worldPos: [-26.2, 8.4, -28.8],
          cameraOffset: [12.0, 7.8, 14.5],
          yearLabel: '2026',
          title: { zh: '洛厄尔暗夜天文台与天际篷车轮星座', en: 'Lowell Dark-Sky Observatory & Wagon-Wheel Constellation' },
          story: {
            zh: '致敬 2001 年成为全球首个“国际暗夜天空城市”的弗拉格斯塔夫与发现冥王星的火星山洛厄尔天文台：向下遮光钠灯守护澄澈银河，夜空中闪耀的星光大篷车轮遥望 1848 年最初的篝火。',
            en: 'Honoring Flagstaff—the world’s first International Dark Sky City (2001) and Mars Hill’s Lowell Observatory—shielded amber lighting reveals the Milky Way and a starlight covered-wagon-wheel callback to 1848.',
          },
          source: 'DarkSky International / Lowell Observatory / NPS',
          compareEraIndex: 0,
        },
      ],
    },
  ],
};

// ============================================================================
// Era Architectural Group Entry Helper for Radial Wave Transitions
// ============================================================================

interface EraPropEntry {
  object: THREE.Object3D;
  minEra: number;
  maxEra: number;
  baseY: number;
  distFromAnchor: number;
  /** Keep intact without shrinking when transitioning within [minEra..maxEra] */
  smoothScale: boolean;
}

interface MovingCarSpec {
  group: THREE.Group;
  lane: -1 | 1;
  speed: number;
  phase: number;
  kind: 'road' | 'interstate';
  dustTrail?: THREE.Mesh[];
}

interface CampfireEmberState {
  mesh: THREE.Points;
  seeds: Float32Array;
  count: number;
}

interface SteamPuffPool {
  points: THREE.Points;
  seeds: Float32Array;
  count: number;
}

// ============================================================================
// Map 3 Module Factory: createWesternCrossingMap()
// ============================================================================

export function createWesternCrossingMap(): DioramaMapModule {
  const root = new THREE.Group();
  root.name = 'WesternCrossingDiorama';

  let terrainHandle: SeamlessTerrainHandle | null = null;
  let westernStrataTex: THREE.CanvasTexture | null = null;
  let waterHandle: MiniatureWaterHandle | null = null;
  let weatherRig: WeatherParticleRigHandle | null = null;
  let constellationHandle: DroneConstellationHandle | null = null;
  let craneHandle: TowerCraneHandle | null = null;
  let audioCueCb: ((event: AudioCueEvent) => void) | null = null;

  // High-density real Flagstaff OSM district, road/rail network, parks & per-era baked radiance maps
  let cityDistrict: RealCityDistrictHandle | null = null;
  let roadNetwork: RealRoadNetworkHandle | null = null;
  let waterAndParks: RealWaterAndParksHandle | null = null;
  let kitsRef: SceneKits | null = null;
  const eraRadiance: Array<StreetlightRadianceHandle | null> = [null, null, null, null, null];
  const gradeCrossingFlashers: Array<{
    leftMat: THREE.MeshStandardMaterial;
    rightMat: THREE.MeshStandardMaterial;
    phase: number;
  }> = [];
  const neonStripSignMats: THREE.MeshStandardMaterial[] = [];

  // Per-era scaffolding rigs (built when transitioning INTO era 1, 2, 3, or 4)
  const scaffoldRigs: Record<number, ScaffoldingRigHandle> = {};
  const eraProps: EraPropEntry[] = [];

  // Dynamic hero groups toggled by evaluatePose and animated by evaluateMicroLife
  let anchorGroup: THREE.Group | null = null;
  let campfireCoreMesh: THREE.Mesh | null = null;
  let campfireFlameOuter: THREE.Mesh | null = null;
  let campfireFlameInner: THREE.Mesh | null = null;
  let campfireLightPool: THREE.Mesh | null = null;
  let campfirePointLight: THREE.PointLight | null = null;
  let campfireEmbers: CampfireEmberState | null = null;

  // Era 0 dynamic actors
  let era0MicroGroup: THREE.Group | null = null;
  const wagonCaravan: Array<{ group: THREE.Group; phase: number; speed: number }> = [];
  let loneRiderGroup: THREE.Group | null = null;

  // Era 1 dynamic actors (1869 4-4-0 Steam Express + Golden Spike flash)
  let era1MicroGroup: THREE.Group | null = null;
  let steam1869Train: THREE.Group | null = null;
  let steam1869Puffs: SteamPuffPool | null = null;
  let goldenSpikeFlashMesh: THREE.Mesh | null = null;
  let goldenSpikeRingMesh: THREE.Mesh | null = null;
  let goldenSpikeLight: THREE.PointLight | null = null;
  let era1TownWagon: THREE.Group | null = null;

  // Era 2 dynamic actors (1926 Route 66 Model Ts + Windmill + Freight Train)
  let era2MicroGroup: THREE.Group | null = null;
  const era2Cars: MovingCarSpec[] = [];
  let freight1926Train: THREE.Group | null = null;
  let freight1926Puffs: SteamPuffPool | null = null;
  let windmillWheel: THREE.Group | null = null;

  // Era 3 dynamic actors (1955 Cruisers + Super Chief + Drive-In Movie + Starlight Neon)
  let era3MicroGroup: THREE.Group | null = null;
  const era3Cars: MovingCarSpec[] = [];
  let superChiefTrain: THREE.Group | null = null;
  let driveInUniforms: Record<string, THREE.IUniform> | null = null;
  let driveInBeamMesh: THREE.Mesh | null = null;
  let starlightSignMat: THREE.MeshStandardMaterial | null = null;

  // Era 4 dynamic actors (2026 EVs + Interstate Trucks + Wind Turbines + Container Train + Observatory)
  let era4MicroGroup: THREE.Group | null = null;
  const era4Vehicles: MovingCarSpec[] = [];
  let containerTrain: THREE.Group | null = null;
  const windTurbineRotors: THREE.Group[] = [];
  const windTurbineBeacons: THREE.MeshStandardMaterial[] = [];
  let observatoryDome: THREE.Group | null = null;
  let evChargeRingMat: THREE.MeshStandardMaterial | null = null;

  // Track last state for micro-life & water synchronization
  let lastLightUp = 1.0;
  let lastPlinthMode: PlinthMode = 'horizon';
  let mesaBounceLight: THREE.PointLight | null = null;
  let moonMesaFillLight: THREE.PointLight | null = null;
  let moonCanyonFillLight: THREE.PointLight | null = null;
  const lightPoolRecords: Array<{ mat: THREE.MeshBasicMaterial; baseOpacity: number }> = [];
  const volumetricBeamRecords: Array<{ mat: THREE.ShaderMaterial; baseOpacity: number }> = [];
  const localNightPointLights: Array<{ light: THREE.PointLight; baseIntensity: number }> = [];
  let lastHorizonColor = new THREE.Color('#c4d8ea');
  let lastSunDir = new THREE.Vector3(0.4, 0.5, 0.5).normalize();
  let lastSunCol = new THREE.Color('#fff0d6');
  let lastNightFactor = 0.20;
  let lastWeatherIntensity = 0;

  // Scratch vectors to ensure ZERO per-frame allocations in evaluateMicroLife
  const tmpColorA = new THREE.Color();
  const tmpPosA = new THREE.Vector3();
  const reflectionLights: ReflectionLightSpec[] = Array.from({ length: 8 }, () => ({
    position: new THREE.Vector3(),
    color: new THREE.Color(),
    intensity: 0,
  }));

  // --------------------------------------------------------------------------
  // Helper: Register an architectural prop with radial distance from Anchor
  // --------------------------------------------------------------------------
  const registerEraProp = (
    object: THREE.Object3D,
    minEra: number,
    maxEra: number,
    smoothScale = true
  ) => {
    const distFromAnchor = Math.hypot(object.position.x - ANCHOR_X, object.position.z - ANCHOR_Z);
    eraProps.push({
      object,
      minEra,
      maxEra,
      baseY: object.position.y,
      distFromAnchor,
      smoothScale,
    });
    root.add(object);
  };

  // --------------------------------------------------------------------------
  // Procedural Miniature Desert Sculptors (ZERO Plain Boxes!)
  // --------------------------------------------------------------------------

  function buildSandstoneArch(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const group = new THREE.Group();
    const rockMat = kits.materials.createSurfaceMaterial(
      'red_sandstone',
      {
        color: '#f2dcc6',
        roughness: 0.88,
        creviceStrength: 0.36,
        dryBrushStrength: 0.14,
        rimStrength: 0.18,
      },
      scope
    );
    if (westernStrataTex) {
      rockMat.map = westernStrataTex;
      rockMat.needsUpdate = true;
    }
    const strataDarkMat = kits.materials.createSurfaceMaterial(
      'red_sandstone',
      {
        color: '#c48668',
        roughness: 0.90,
        creviceStrength: 0.42,
        dryBrushStrength: 0.12,
        rimStrength: 0.14,
      },
      scope
    );
    if (westernStrataTex) {
      strataDarkMat.map = westernStrataTex;
      strataDarkMat.needsUpdate = true;
    }

    // Sculpted natural wind-carved sandstone arch ribbon via CatmullRomCurve3
    const archCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-2.6, -0.25, 0.2),
      new THREE.Vector3(-2.15, 2.2, 0.12),
      new THREE.Vector3(-0.95, 3.95, 0.0),
      new THREE.Vector3(0.35, 4.35, -0.05),
      new THREE.Vector3(1.65, 3.65, -0.08),
      new THREE.Vector3(2.45, 1.85, -0.15),
      new THREE.Vector3(2.75, -0.25, -0.22),
    ]);

    const archGeo = new THREE.TubeGeometry(archCurve, 34, 0.72, 10, false);
    const pos = archGeo.attributes.position;
    const uvAttr = archGeo.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      // Craggy stratified sandstone ribs & thinner sculpted keystone span
      const crownThin = 1.0 - smoothstep(2.4, 4.4, vy) * 0.34;
      const strataLedge = 1.0 + Math.sin(vy * 6.5) * 0.11 + Math.cos(vx * 3.8 + vz * 4.2) * 0.08;
      const baseFlare = 1.0 + (1.0 - smoothstep(0.0, 1.4, vy)) * 0.55;
      const sx = vx;
      const sy = vy + Math.sin(vx * 1.9) * 0.08;
      const sz = vz * 1.22 * crownThin * strataLedge * baseFlare;
      pos.setXYZ(i, sx, sy, sz);
      // Align sedimentary Navajo sandstone strata bands strictly horizontally in elevation Y
      uvAttr.setXY(i, (sx + sz) * 0.18, sy * 0.32);
    }
    archGeo.computeVertexNormals();
    const archMesh = new THREE.Mesh(archGeo, rockMat);
    archMesh.castShadow = true;
    archMesh.receiveShadow = true;
    group.add(archMesh);

    // Layered stepped red-rock buttress ledges anchoring both legs of the arch
    const ledges: Array<[number, number, number, number, number, number]> = [
      [-2.55, 0.45, 0.15, 1.75, 0.95, 1.85],
      [-2.35, 1.15, 0.05, 1.35, 0.65, 1.45],
      [2.65, 0.42, -0.18, 1.85, 0.9, 1.75],
      [2.45, 1.08, -0.12, 1.38, 0.6, 1.35],
      [-0.3, 4.35, 0.0, 2.2, 0.45, 1.08],
    ];
    for (let i = 0; i < ledges.length; i++) {
      const [lx, ly, lz, w, h, d] = ledges[i];
      const geo = new THREE.DodecahedronGeometry(0.5, 1);
      geo.scale(w, h, d);
      const mesh = new THREE.Mesh(geo, i % 2 === 0 ? strataDarkMat : rockMat);
      mesh.position.set(lx, ly, lz);
      mesh.rotation.y = i * 0.7;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }

    group.add(kits.arch.createContactShadow(6.2, 2.8, 0.66, scope));
    scope.trackObject(group, { trackMaterials: true });
    return group;
  }

  function buildDesertFloraAndRocks(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const group = new THREE.Group();
    const rng = createSeededRng(184866);

    const juniperBarkMat = kits.materials.createSurfaceMaterial(
      'timber_plank',
      { color: '#4e3d2f', roughness: 0.92 },
      scope
    );
    const juniperDarkMat = kits.materials.createResinMaterial(
      { color: '#3b4e35', roughness: 0.90, rimStrength: 0.10, dryBrushStrength: 0.05 },
      scope
    );
    const juniperLightMat = kits.materials.createResinMaterial(
      { color: '#4d6040', roughness: 0.88, rimStrength: 0.12, dryBrushStrength: 0.06 },
      scope
    );
    const yuccaLeafMat = kits.materials.createResinMaterial(
      { color: '#4f6642', roughness: 0.86, rimStrength: 0.12 },
      scope
    );
    const yuccaBloomMat = kits.materials.createResinMaterial(
      { color: '#ded2b0', roughness: 0.82, rimStrength: 0.16 },
      scope
    );
    const pricklyMat = kits.materials.createResinMaterial(
      { color: '#486039', roughness: 0.88, rimStrength: 0.12 },
      scope
    );
    const sageMat = kits.materials.createResinMaterial(
      { color: '#5c6b4d', roughness: 0.92, rimStrength: 0.10, dryBrushStrength: 0.04 },
      scope
    );
    const rockMat = kits.materials.createSurfaceMaterial(
      'red_sandstone',
      { color: '#d48d6c', roughness: 0.90, creviceStrength: 0.36, dryBrushStrength: 0.13, rimStrength: 0.12 },
      scope
    );
    const talusDarkMat = kits.materials.createSurfaceMaterial(
      'red_sandstone',
      { color: '#b46d52', roughness: 0.92, creviceStrength: 0.42, dryBrushStrength: 0.11, rimStrength: 0.10 },
      scope
    );
    const ochreRockMat = kits.materials.createSurfaceMaterial(
      'red_sandstone',
      { color: '#e6b07c', roughness: 0.88, creviceStrength: 0.32, dryBrushStrength: 0.14, rimStrength: 0.12 },
      scope
    );
    if (westernStrataTex) {
      rockMat.map = westernStrataTex;
      talusDarkMat.map = westernStrataTex;
      ochreRockMat.map = westernStrataTex;
      rockMat.needsUpdate = true;
      talusDarkMat.needsUpdate = true;
      ochreRockMat.needsUpdate = true;
    }

    // Helper: exclude Flagstaff OSM town core, road/rail corridors, canyon center, and mesa hero pads
    const isClearForWildDesert = (x: number, z: number): boolean => {
      const r = Math.hypot(x, z);
      if (r > PLINTH_RADIUS - 1.5) return false;
      // Keep the entire real OSM Flagstaff downtown + southside residential grid free of wild boulders/yucca
      if (x > -37.2 && x < 15.8 && z > -21.4 && z < 20.8) return false;
      if (Math.abs(z - route66CenterZ(x)) < 2.6) return false;
      if (Math.abs(z - interstateCenterZ(x)) < 2.8) return false;
      if (Math.abs(z - RAIL_Z) < 2.6) return false;
      if (Math.abs(x - canyonCenterX(z)) < 2.6) return false;
      // Keep Mars Hill Observatory & Mesa Wind Turbine footprints clean
      if (Math.hypot(x + 26.2, z + 28.8) < 4.4) return false;
      if (Math.hypot(x + 15.5, z + 30.5) < 2.8) return false;
      if (Math.hypot(x + 10.5, z + 28.8) < 2.8) return false;
      if (Math.hypot(x + 5.5, z + 30.8) < 2.8) return false;
      return true;
    };

    // 1. Authentic Colorado Plateau Piñon-Juniper Scrub Trees (ZERO Sonoran Saguaros!)
    const juniperCoords: Array<[number, number, number]> = [
      [-38.2, -8.5, 1.08],
      [-37.8, 8.2, 1.02],
      [-34.0, -24.5, 1.16],
      [-19.5, -24.0, 1.12],
      [-12.0, -23.4, 1.05],
      [-3.5, -23.8, 1.08],
      [4.2, -23.5, 1.12],
      [13.5, -23.8, 1.04],
      [16.8, -14.2, 1.06],
      [17.2, 4.8, 1.10],
      [17.0, 14.5, 1.02],
      [26.8, -12.4, 1.14],
      [29.5, -6.5, 1.08],
      [27.8, 3.6, 1.12],
      [31.5, 8.4, 1.06],
      [28.0, 16.5, 1.08],
      [14.0, 27.5, 1.04],
      [3.5, 29.2, 1.12],
      [-8.5, 29.8, 1.06],
      [-21.0, 28.2, 1.10],
      [-32.5, 21.8, 1.05],
      [24.5, -24.5, 1.12],
    ];

    const jTrunkGeo = new THREE.CylinderGeometry(0.07, 0.14, 0.95, 6);
    const jBranchGeo = new THREE.CylinderGeometry(0.04, 0.08, 0.72, 5);
    const jTuftGeo = new THREE.IcosahedronGeometry(0.46, 1);
    jTuftGeo.scale(1.28, 0.72, 1.22);
    scope.trackGeometry(jTrunkGeo);
    scope.trackGeometry(jBranchGeo);
    scope.trackGeometry(jTuftGeo);

    for (let i = 0; i < juniperCoords.length; i++) {
      const [jx, jz, sc] = juniperCoords[i];
      if (!isClearForWildDesert(jx, jz)) continue;
      const jy = sampleWesternHeight(jx, jz);
      if (jy < -0.5) continue;

      const tree = new THREE.Group();
      tree.position.set(jx, jy - 0.06, jz);
      tree.rotation.y = rng() * Math.PI * 2;
      tree.scale.setScalar(sc * (0.95 + rng() * 0.28));

      // Gnarled twisted multi-stem juniper trunk
      const trunk = new THREE.Mesh(jTrunkGeo, juniperBarkMat);
      trunk.position.y = 0.46;
      trunk.rotation.z = (rng() - 0.5) * 0.26;
      trunk.castShadow = true;
      tree.add(trunk);

      const branchCount = 3;
      for (let b = 0; b < branchCount; b++) {
        const ang = (b / branchCount) * Math.PI * 2 + rng() * 0.6;
        const br = new THREE.Mesh(jBranchGeo, juniperBarkMat);
        br.position.set(Math.cos(ang) * 0.22, 0.85 + b * 0.08, Math.sin(ang) * 0.22);
        br.rotation.z = -Math.cos(ang) * 0.55;
        br.rotation.x = Math.sin(ang) * 0.55;
        tree.add(br);

        const tuft = new THREE.Mesh(jTuftGeo, b % 2 === 0 ? juniperDarkMat : juniperLightMat);
        tuft.position.set(
          Math.cos(ang) * (0.36 + rng() * 0.16),
          1.15 + b * 0.18 + rng() * 0.12,
          Math.sin(ang) * (0.36 + rng() * 0.16)
        );
        tuft.scale.setScalar(0.82 + rng() * 0.34);
        tuft.castShadow = true;
        tuft.receiveShadow = true;
        tree.add(tuft);
      }

      const crown = new THREE.Mesh(jTuftGeo, juniperLightMat);
      crown.position.set(0, 1.62, 0);
      crown.scale.set(1.12, 0.92, 1.05);
      crown.castShadow = true;
      tree.add(crown);

      group.add(tree);
    }

    // 2. Riparian Fremont Cottonwoods strictly tracing the Canyon Diablo Arroyo Creek inner banks!
    const riparianZs = [-21.5, -13.2, 2.8, 12.6, 28.4];
    for (let i = 0; i < riparianZs.length; i++) {
      const rz = riparianZs[i];
      const side = i % 2 === 0 ? -1 : 1;
      const rx = canyonCenterX(rz) + side * 2.18;
      const ry = sampleWesternHeight(rx, rz);
      const cotton = kits.arch.createFlockedResinTree(
        {
          height: 2.55 + (i % 2) * 0.48,
          canopyRadius: 1.30 + (i % 2) * 0.24,
          trunkColor: '#5c4330',
          foliageColor: '#6d8442',
          tipColor: '#c8aa52',
          clusters: 6,
          seed: 18490 + i * 31,
          hasLantern: false,
        },
        scope
      );
      cotton.position.set(rx, ry - 0.08, rz);
      group.add(cotton);
    }

    // 3. Monument Valley / Rain God Mesa Stratified Red-Sandstone Cliff Spires (matched to west_canyon_mesa.jpg!)
    const monolithSpecs: Array<{ x: number; z: number; rx: number; rz: number; h: number; ry: number; matIdx: number }> = [
      { x: -16.8, z: -32.2, rx: 3.2, rz: 2.4, h: 4.8, ry: 0.25, matIdx: 0 },
      { x: -7.5, z: -33.4, rx: 3.8, rz: 2.6, h: 5.4, ry: -0.18, matIdx: 1 },
      { x: 1.8, z: -34.2, rx: 2.2, rz: 1.8, h: 6.2, ry: 0.42, matIdx: 0 },
      { x: 10.2, z: -32.8, rx: 3.4, rz: 2.5, h: 5.1, ry: -0.35, matIdx: 1 },
      { x: 15.8, z: -30.5, rx: 1.9, rz: 1.6, h: 4.9, ry: 0.65, matIdx: 2 },
      { x: 33.4, z: -19.2, rx: 3.1, rz: 2.6, h: 4.6, ry: 0.15, matIdx: 0 },
      { x: -34.5, z: -27.5, rx: 2.9, rz: 2.2, h: 5.2, ry: -0.45, matIdx: 1 },
    ];
    const monolithMats = [rockMat, talusDarkMat, ochreRockMat];
    for (const ms of monolithSpecs) {
      const baseY = sampleWesternHeight(ms.x, ms.z) - 0.85;
      const crag = new THREE.Group();
      crag.position.set(ms.x, baseY, ms.z);
      crag.rotation.y = ms.ry;
      const mat = monolithMats[ms.matIdx];
      // Lower wide terraced plinth
      const lowTier = new THREE.Mesh(new THREE.CylinderGeometry(ms.rx * 0.88, ms.rx * 1.18, ms.h * 0.42, 7), mat);
      lowTier.position.y = ms.h * 0.21;
      lowTier.scale.set(1.0, 1.0, ms.rz / ms.rx);
      lowTier.castShadow = true;
      lowTier.receiveShadow = true;
      crag.add(lowTier);
      // Vertical fluted sandstone spire shaft
      const midShaft = new THREE.Mesh(new THREE.CylinderGeometry(ms.rx * 0.64, ms.rx * 0.82, ms.h * 0.58, 7), mat);
      midShaft.position.set(ms.rx * 0.08, ms.h * 0.62, -ms.rz * 0.06);
      midShaft.scale.set(1.0, 1.0, ms.rz / ms.rx);
      midShaft.castShadow = true;
      midShaft.receiveShadow = true;
      crag.add(midShaft);
      // Companion vertical pinnacle finger (classic Monument Valley mitten/spire silhouette!)
      const spire = new THREE.Mesh(new THREE.CylinderGeometry(ms.rx * 0.22, ms.rx * 0.34, ms.h * 0.72, 6), ochreRockMat);
      spire.position.set(-ms.rx * 0.62, ms.h * 0.52, ms.rz * 0.28);
      spire.castShadow = true;
      crag.add(spire);
      group.add(crag);
    }

    // 4. Soaptree Yucca Rosettes with ivory bloom stalks & Prickly Pear paddle clusters
    const yuccaLeafGeo = new THREE.ConeGeometry(0.06, 0.62, 4);
    const yuccaStalkGeo = new THREE.CylinderGeometry(0.025, 0.032, 1.25, 5);
    const yuccaBloomGeo = new THREE.ConeGeometry(0.11, 0.36, 6);
    const paddleGeo = new THREE.SphereGeometry(0.16, 7, 6);
    paddleGeo.scale(1.0, 1.25, 0.36);
    scope.trackGeometry(yuccaLeafGeo);
    scope.trackGeometry(yuccaStalkGeo);
    scope.trackGeometry(yuccaBloomGeo);
    scope.trackGeometry(paddleGeo);

    for (let i = 0; i < 36; i++) {
      const ang = rng() * Math.PI * 2;
      const rad = 16.0 + rng() * (PLINTH_RADIUS - 18.0);
      const yx = Math.cos(ang) * rad;
      const yz = Math.sin(ang) * rad;
      if (!isClearForWildDesert(yx, yz)) continue;
      const yy = sampleWesternHeight(yx, yz);
      if (yy < -0.3 || yy > 2.4) continue;

      const yucca = new THREE.Group();
      yucca.position.set(yx, yy - 0.02, yz);
      yucca.rotation.y = rng() * Math.PI * 2;
      for (let b = 0; b < 7; b++) {
        const ba = (b / 7) * Math.PI * 2;
        const leaf = new THREE.Mesh(yuccaLeafGeo, yuccaLeafMat);
        leaf.position.set(Math.cos(ba) * 0.14, 0.22, Math.sin(ba) * 0.14);
        leaf.rotation.z = -Math.cos(ba) * 0.68;
        leaf.rotation.x = Math.sin(ba) * 0.68;
        yucca.add(leaf);
      }
      if (i % 2 === 0) {
        const stalk = new THREE.Mesh(yuccaStalkGeo, yuccaLeafMat);
        stalk.position.y = 0.68;
        yucca.add(stalk);
        const bloom = new THREE.Mesh(yuccaBloomGeo, yuccaBloomMat);
        bloom.position.y = 1.22;
        yucca.add(bloom);
      }
      group.add(yucca);
    }

    for (let i = 0; i < 24; i++) {
      const ang = rng() * Math.PI * 2;
      const rad = 16.0 + rng() * (PLINTH_RADIUS - 18.0);
      const px = Math.cos(ang) * rad;
      const pz = Math.sin(ang) * rad;
      if (!isClearForWildDesert(px, pz)) continue;
      const py = sampleWesternHeight(px, pz);
      if (py < -0.3 || py > 2.2) continue;

      const padCluster = new THREE.Group();
      padCluster.position.set(px, py, pz);
      padCluster.rotation.y = rng() * Math.PI * 2;
      for (let p = 0; p < 4; p++) {
        const pad = new THREE.Mesh(paddleGeo, pricklyMat);
        pad.position.set((p - 1.5) * 0.16, 0.14 + (p % 2) * 0.15, (rng() - 0.5) * 0.18);
        pad.rotation.y = rng() * 1.4;
        pad.rotation.z = (rng() - 0.5) * 0.45;
        padCluster.add(pad);
      }
      group.add(padCluster);
    }

    // 5. Stratified Red-Rock Boulders & Navajo/Wingate Sandstone Talus Aprons (matched to west_canyon_mesa.jpg!)
    const boulderPositions: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; ry: number; tier: number }> = [];
    for (let i = 0; i < 88; i++) {
      const ang = rng() * Math.PI * 2;
      const rad = 16.0 + rng() * (PLINTH_RADIUS - 17.5);
      const bx = Math.cos(ang) * rad;
      const bz = Math.sin(ang) * rad;
      if (!isClearForWildDesert(bx, bz)) continue;
      const by = sampleWesternHeight(bx, bz);
      boulderPositions.push({
        x: bx,
        y: by - 0.1,
        z: bz,
        sx: 0.48 + rng() * 1.15,
        sy: 0.30 + rng() * 0.62,
        sz: 0.45 + rng() * 1.05,
        ry: rng() * Math.PI * 2,
        tier: rng() > 0.5 ? 2 : 0,
      });
    }

    // Broad angled Navajo/Wingate Sandstone Talus Scree Aprons spilling down Northern Mesa, Mars Hill & East Rim!
    const talusRings: Array<{ cx: number; cz: number; rx: number; rz: number; count: number }> = [
      { cx: -10.5, cz: -31.2, rx: 13.4, rz: 7.4, count: 44 },
      { cx: 9.5, cz: -31.8, rx: 9.8, rz: 6.8, count: 32 },
      { cx: -26.2, cz: -28.8, rx: 5.5, rz: 4.3, count: 22 },
      { cx: 32.5, cz: -18.5, rx: 8.4, rz: 8.6, count: 24 },
    ];
    for (const ring of talusRings) {
      for (let i = 0; i < ring.count; i++) {
        const ang = (i / ring.count) * Math.PI * 2 + (rng() - 0.5) * 0.16;
        const tx = ring.cx + Math.cos(ang) * (ring.rx + (rng() - 0.5) * 1.4);
        const tz = ring.cz + Math.sin(ang) * (ring.rz + (rng() - 0.5) * 1.2);
        if (Math.hypot(tx, tz) > PLINTH_RADIUS - 1.2) continue;
        // Never intrude south of Cherry Ave (z > -21.8) into Flagstaff downtown buildings
        if (tx > -36.5 && tx < 15.8 && tz > -21.8 && tz < 20.5) continue;
        if (Math.abs(tz - RAIL_Z) < 2.2) continue;
        const ty = sampleWesternHeight(tx, tz);
        boulderPositions.push({
          x: tx,
          y: ty - 0.18,
          z: tz,
          sx: 0.85 + rng() * 1.45,
          sy: 0.44 + rng() * 0.78,
          sz: 0.75 + rng() * 1.25,
          ry: ang + (rng() - 0.5) * 0.5,
          tier: i % 3 === 0 ? 1 : 0,
        });
      }
    }

    const rockGeo = new THREE.DodecahedronGeometry(0.65, 1);
    scope.trackGeometry(rockGeo);
    const dummy = new THREE.Object3D();

    const redRocks = boulderPositions.filter((b) => b.tier === 0);
    const darkTalus = boulderPositions.filter((b) => b.tier === 1);
    const ochreRocks = boulderPositions.filter((b) => b.tier === 2);

    const mountRockBatch = (batch: typeof boulderPositions, mat: THREE.Material) => {
      if (batch.length === 0) return;
      const inst = new THREE.InstancedMesh(rockGeo, mat, batch.length);
      inst.castShadow = true;
      inst.receiveShadow = true;
      batch.forEach((b, idx) => {
        dummy.position.set(b.x, b.y, b.z);
        dummy.rotation.set((rng() - 0.5) * 0.22, b.ry, (rng() - 0.5) * 0.22);
        dummy.scale.set(b.sx, b.sy, b.sz);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);
      });
      inst.instanceMatrix.needsUpdate = true;
      group.add(inst);
    };
    mountRockBatch(redRocks, rockMat);
    mountRockBatch(darkTalus, talusDarkMat);
    mountRockBatch(ochreRocks, ochreRockMat);

    // 6. Instanced Desert Sagebrush & Scrub Tufts
    const scrubGeo = new THREE.IcosahedronGeometry(0.32, 1);
    scrubGeo.scale(1.25, 0.65, 1.25);
    scope.trackGeometry(scrubGeo);
    const scrubCoords: Array<[number, number, number, number]> = [];
    for (let i = 0; i < 150; i++) {
      const ang = rng() * Math.PI * 2;
      const rad = 16.0 + rng() * (PLINTH_RADIUS - 17.5);
      const sx = Math.cos(ang) * rad;
      const sz = Math.sin(ang) * rad;
      if (!isClearForWildDesert(sx, sz)) continue;
      const sy = sampleWesternHeight(sx, sz);
      if (sy < -2.6) continue;
      scrubCoords.push([sx, sy + 0.08, sz, 0.6 + rng() * 0.85]);
    }

    if (scrubCoords.length > 0) {
      const instScrub = new THREE.InstancedMesh(scrubGeo, sageMat, scrubCoords.length);
      scrubCoords.forEach(([x, y, z, sc], idx) => {
        dummy.position.set(x, y, z);
        dummy.rotation.set(0, idx * 1.1, 0);
        dummy.scale.setScalar(sc);
        dummy.updateMatrix();
        instScrub.setMatrixAt(idx, dummy.matrix);
      });
      instScrub.instanceMatrix.needsUpdate = true;
      group.add(instScrub);
    }

    scope.trackObject(group, { trackMaterials: true });
    return group;
  }

  function buildPermanentAnchor(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const group = new THREE.Group();
    const ay = sampleWesternHeight(ANCHOR_X, ANCHOR_Z);

    // 1. Gnarled Sprawling Oasis Cottonwood Tree with hanging oil lantern
    const cottonwood = kits.arch.createFlockedResinTree(
      {
        height: 4.55,
        canopyRadius: 2.35,
        trunkColor: '#5c4330',
        foliageColor: '#697e42',
        tipColor: '#c9aa55',
        clusters: 9,
        seed: 184801,
        hasLantern: true,
      },
      scope
    );
    cottonwood.position.set(ANCHOR_X, ay, ANCHOR_Z);
    group.add(cottonwood);

    // 2. Sculpted Red Sandstone Natural Arch framing the Cottonwood immediately behind-left
    const arch = buildSandstoneArch(scope, kits);
    const archY = sampleWesternHeight(-10.8, 3.6);
    arch.position.set(-10.8, archY - 0.05, 3.6);
    arch.rotation.y = 0.62; // angled so front-right camera sees clean open daylight/starlight under the arch!
    group.add(arch);

    // 3. Stone-Ringed Frontier Campfire & Glowing Ember Hearth beside the Cottonwood
    const fireX = ANCHOR_X + 1.35;
    const fireZ = ANCHOR_Z + 0.55;
    const fireY = sampleWesternHeight(fireX, fireZ);

    const fireGroup = new THREE.Group();
    fireGroup.position.set(fireX, fireY, fireZ);

    const stoneMat = kits.materials.createSurfaceMaterial('red_sandstone', { color: '#7a5240' }, scope);
    const charLogMat = kits.materials.createResinMaterial({ color: '#2b1e16', roughness: 0.94 }, scope);
    const emberMat = kits.materials.createEmissiveMaterial('#ff621c', 3.4, scope, false);
    const flameOuterMat = kits.materials.createEmissiveMaterial('#ff8426', 3.6, scope, false);
    const flameInnerMat = kits.materials.createEmissiveMaterial('#ffe888', 4.2, scope, false);

    // Ring of 9 river cobbles
    for (let i = 0; i < 9; i++) {
      const ang = (i / 9) * Math.PI * 2;
      const st = new THREE.Mesh(new THREE.DodecahedronGeometry(0.11, 0), stoneMat);
      st.position.set(Math.cos(ang) * 0.42, 0.06, Math.sin(ang) * 0.42);
      st.scale.set(1.2, 0.72, 1.0);
      fireGroup.add(st);
    }

    // Crossed charred campfire logs
    for (let i = 0; i < 4; i++) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.68, 6), charLogMat);
      log.position.y = 0.12;
      log.rotation.z = Math.PI / 2 - 0.25;
      log.rotation.y = (i / 4) * Math.PI;
      fireGroup.add(log);
    }

    // Glowing ember bed + dual flickering flame cones
    campfireCoreMesh = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), emberMat);
    campfireCoreMesh.scale.set(1.25, 0.35, 1.25);
    campfireCoreMesh.position.y = 0.07;
    fireGroup.add(campfireCoreMesh);

    campfireFlameOuter = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.72, 7), flameOuterMat);
    campfireFlameOuter.position.y = 0.38;
    fireGroup.add(campfireFlameOuter);

    campfireFlameInner = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.48, 6), flameInnerMat);
    campfireFlameInner.position.y = 0.30;
    fireGroup.add(campfireFlameInner);

    // Warm ember ground light pool bathing the Cottonwood roots & Sandstone Arch!
    campfireLightPool = kits.arch.createLightPool(5.6, '#ff9844', 0.72, scope);
    campfireLightPool.position.y = 0.05;
    fireGroup.add(campfireLightPool);

    // Local warm ember PointLight so the Sandstone Arch inner wall catches genuine flickering glow
    campfirePointLight = new THREE.PointLight('#ff8f3a', 3.4, 16.0, 1.7);
    campfirePointLight.position.set(0, 1.35, 0);
    fireGroup.add(campfirePointLight);

    // Rising glowing ember sparks & wispy campfire smoke
    const emberCount = 46;
    const emberPos = new Float32Array(emberCount * 3);
    const emberSeeds = new Float32Array(emberCount * 3);
    const emberColors = new Float32Array(emberCount * 3);
    const rng = createSeededRng(184899);
    const ec = new THREE.Color();
    for (let i = 0; i < emberCount; i++) {
      emberSeeds[i * 3] = rng(); // cycle phase
      emberSeeds[i * 3 + 1] = 0.65 + rng() * 0.9; // rise speed
      emberSeeds[i * 3 + 2] = rng() * Math.PI * 2; // spiral phase
      const isSpark = i < 24;
      ec.set(isSpark ? '#ff9d3b' : '#b8a898');
      const mult = isSpark ? 2.4 : 0.42;
      emberColors[i * 3] = ec.r * mult;
      emberColors[i * 3 + 1] = ec.g * mult;
      emberColors[i * 3 + 2] = ec.b * mult;
    }
    const emberGeo = new THREE.BufferGeometry();
    emberGeo.setAttribute('position', new THREE.BufferAttribute(emberPos, 3));
    emberGeo.setAttribute('color', new THREE.BufferAttribute(emberColors, 3));
    scope.trackGeometry(emberGeo);

    const emberPtMat = new THREE.PointsMaterial({
      map: kits.textures.getSparkleTexture(),
      size: 0.32,
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    scope.trackMaterial(emberPtMat);

    const emberPts = new THREE.Points(emberGeo, emberPtMat);
    emberPts.frustumCulled = false;
    fireGroup.add(emberPts);
    campfireEmbers = { mesh: emberPts, seeds: emberSeeds, count: emberCount };

    group.add(fireGroup);

    // Small perennial spring stone basin right at the Cottonwood roots
    const springMat = kits.materials.createResinMaterial(
      { color: '#2b7379', roughness: 0.14, metalness: 0.12, rimStrength: 0.25 },
      scope
    );
    const springPool = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 1.02, 0.08, 16), springMat);
    springPool.position.set(ANCHOR_X - 0.9, ay + 0.03, ANCHOR_Z + 1.05);
    group.add(springPool);

    scope.trackObject(group, { trackMaterials: true });
    return group;
  }

  // --------------------------------------------------------------------------
  // Era 0 (1848): Pioneer Trail, Adobe Trading Post, Corral & Wagon Caravan
  // --------------------------------------------------------------------------

  function buildAdobeTradingPost(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const group = new THREE.Group();
    const adobeMat = kits.materials.createSurfaceMaterial(
      'red_sandstone',
      { color: '#cc956c', roughness: 0.9, repeat: [2, 1], dryBrushStrength: 0.15 },
      scope
    );
    const timberMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#6b4a30' }, scope);
    const winMat = kits.materials.createWindowMaterial('colonial', '#ffe3aa', 2.4, scope);
    const lanternMat = kits.materials.createEmissiveMaterial('#ffb050', 3.4, scope);

    // Thick adobe stepped massing (main hall + side bunkhouse)
    const main = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.85, 2.5), adobeMat);
    main.position.set(0, 0.92, 0);
    main.castShadow = true;
    main.receiveShadow = true;
    group.add(main);

    const side = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.35, 2.0), adobeMat);
    side.position.set(-2.3, 0.68, -0.1);
    side.castShadow = true;
    side.receiveShadow = true;
    group.add(side);

    // Parapet mud-brick rim + projecting timber vigas (Southwestern roof beams!)
    const parapet = new THREE.Mesh(new THREE.BoxGeometry(3.54, 0.22, 2.64), adobeMat);
    parapet.position.set(0, 1.92, 0);
    group.add(parapet);

    for (let i = -3; i <= 3; i++) {
      const viga = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 2.95, 6), timberMat);
      viga.rotation.x = Math.PI / 2;
      viga.position.set(i * 0.45, 1.66, 0);
      group.add(viga);
    }

    // Peeled-pine projecting roof vigas on the side adobe bunkhouse too!
    const sideParapet = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.16, 2.12), adobeMat);
    sideParapet.position.set(-2.3, 1.41, -0.1);
    group.add(sideParapet);
    for (let i = -1; i <= 1; i++) {
      const sv = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 2.38, 6), timberMat);
      sv.rotation.x = Math.PI / 2;
      sv.position.set(-2.3 + i * 0.48, 1.24, -0.1);
      group.add(sv);
    }

    // Sculpted Southwestern earthen Horno Beehive Oven beside the adobe bunkhouse
    const hornoMat = kits.materials.createSurfaceMaterial('red_sandstone', { color: '#c48a62', roughness: 0.92 }, scope);
    const charMat = kits.materials.createResinMaterial({ color: '#211812', roughness: 0.95 }, scope);
    const hornoPlinth = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.62, 0.18, 12), hornoMat);
    hornoPlinth.position.set(-3.45, 0.09, 0.65);
    group.add(hornoPlinth);
    const hornoDome = new THREE.Mesh(
      new THREE.SphereGeometry(0.45, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.58),
      hornoMat
    );
    hornoDome.scale.set(1.0, 1.25, 1.0);
    hornoDome.position.set(-3.45, 0.18, 0.65);
    hornoDome.castShadow = true;
    group.add(hornoDome);
    const hornoMouth = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.28, 0.18), charMat);
    hornoMouth.position.set(-3.45, 0.30, 1.04);
    group.add(hornoMouth);

    // Timber porch awning + hitching posts
    const porchRoof = new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.09, 1.15), timberMat);
    porchRoof.position.set(0, 1.32, 1.72);
    porchRoof.rotation.x = 0.16;
    porchRoof.castShadow = true;
    group.add(porchRoof);

    for (const px of [-1.45, -0.45, 0.45, 1.45]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 1.32, 6), timberMat);
      post.position.set(px, 0.66, 2.18);
      group.add(post);
    }

    // Glowing recessed windows & paneled timber door
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.55, 1.05, 0.12), timberMat);
    door.position.set(0, 0.54, 1.24);
    group.add(door);

    for (const wx of [-1.02, 1.02]) {
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.58, 0.1), timberMat);
      frame.position.set(wx, 0.94, 1.24);
      group.add(frame);
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.44), winMat);
      pane.position.set(wx, 0.94, 1.30);
      group.add(pane);
    }

    // Hanging amber oil lantern & warm porch pool
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.06, 0.18, 6), lanternMat);
    lamp.position.set(0.55, 1.08, 2.02);
    group.add(lamp);
    const pool = kits.arch.createLightPool(3.4, '#ffb258', 0.55, scope);
    pool.position.set(0, 0.04, 1.85);
    group.add(pool);

    // Split-rail horse corral + 2 sculpted miniature frontier horses to the East
    const corralX = 3.35;
    const corralW = 3.0;
    const corralD = 2.4;
    for (const sz of [-corralD * 0.5, corralD * 0.5]) {
      for (const ry of [0.35, 0.68]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(corralW, 0.06, 0.06), timberMat);
        rail.position.set(corralX, ry, sz);
        group.add(rail);
      }
    }
    for (const sx of [-corralW * 0.5, corralW * 0.5]) {
      for (const ry of [0.35, 0.68]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, corralD), timberMat);
        rail.position.set(corralX + sx, ry, 0);
        group.add(rail);
      }
      for (const pz of [-corralD * 0.5, 0, corralD * 0.5]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.85, 6), timberMat);
        post.position.set(corralX + sx, 0.42, pz);
        group.add(post);
      }
    }

    // Sculpted miniature horses inside corral
    const horseCols = ['#6e4429', '#9c6e46'];
    for (let i = 0; i < 2; i++) {
      const hMat = kits.materials.createResinMaterial({ color: horseCols[i], roughness: 0.78 }, scope);
      const horse = new THREE.Group();
      horse.position.set(corralX + (i === 0 ? -0.55 : 0.62), 0, i === 0 ? 0.25 : -0.32);
      horse.rotation.y = i === 0 ? 0.5 : -1.2;
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.14, 0.34, 4, 6), hMat);
      body.rotation.z = Math.PI / 2;
      body.position.y = 0.42;
      horse.add(body);
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.28, 6), hMat);
      neck.position.set(0.24, 0.58, 0);
      neck.rotation.z = -0.35;
      horse.add(neck);
      for (const lx of [-0.16, 0.16]) {
        for (const lz of [-0.07, 0.07]) {
          const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.34, 5), hMat);
          leg.position.set(lx, 0.17, lz);
          horse.add(leg);
        }
      }
      group.add(horse);
    }

    // Weathered wooden livestock water trough beside the split-rail horse corral
    const troughWood = kits.materials.createSurfaceMaterial('timber_plank', { color: '#5e432c' }, scope);
    const troughWater = kits.materials.createResinMaterial(
      { color: '#244c54', roughness: 0.16, metalness: 0.14 },
      scope
    );
    const troughX = 2.05;
    const troughZ = 1.48;
    const troughBody = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.36, 0.42), troughWood);
    troughBody.position.set(troughX, 0.18, troughZ);
    troughBody.castShadow = true;
    group.add(troughBody);
    const troughSurface = new THREE.Mesh(new THREE.PlaneGeometry(1.03, 0.31), troughWater);
    troughSurface.rotation.x = -Math.PI / 2;
    troughSurface.position.set(troughX, 0.368, troughZ);
    group.add(troughSurface);

    // Stacked supply crates & water barrel
    const crate = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.36, 0.42), timberMat);
    crate.position.set(-1.3, 0.18, 1.55);
    group.add(crate);

    group.add(kits.arch.createContactShadow(6.8, 3.6, 0.58, scope));
    scope.trackObject(group, { trackMaterials: true });
    return group;
  }

  function enhancePrairieSchooner(
    wagon: THREE.Group,
    scope: DisposableScope,
    kits: SceneKits
  ): THREE.Group {
    const woodMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#6b4b30' }, scope);
    const ironMat = kits.materials.createResinMaterial({ color: '#33363b', metalness: 0.7, roughness: 0.45 }, scope);

    // Arched wooden canvas bow ribs accentuating authentic Prairie Schooner silhouette
    for (let r = -2; r <= 2; r++) {
      const rib = new THREE.Mesh(new THREE.TorusGeometry(0.352, 0.015, 5, 14, Math.PI), woodMat);
      rib.position.set(0, 0.46, r * 0.24);
      wagon.add(rib);
    }

    // Thin iron wheel rims & radial wooden spokes on all 4 wheels
    for (const sx of [-0.305, 0.305]) {
      for (const sz of [-0.36, 0.36]) {
        const rim = new THREE.Mesh(new THREE.TorusGeometry(0.205, 0.016, 5, 14), ironMat);
        rim.rotation.y = Math.PI / 2;
        rim.position.set(sx, 0.20, sz);
        wagon.add(rim);
        for (let sp = 0; sp < 4; sp++) {
          const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.38, 0.02), woodMat);
          spoke.position.set(sx + (sx > 0 ? 0.025 : -0.025), 0.20, sz);
          spoke.rotation.x = (sp / 4) * Math.PI;
          wagon.add(spoke);
        }
      }
    }

    // Front wooden draft tongue + doubletree yoke
    const tongue = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.92, 5), woodMat);
    tongue.rotation.x = Math.PI / 2;
    tongue.position.set(0, 0.26, 0.92);
    wagon.add(tongue);
    const yoke = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.035, 0.045), woodMat);
    yoke.position.set(0, 0.28, 0.62);
    wagon.add(yoke);

    scope.trackObject(wagon, { trackMaterials: true });
    return wagon;
  }

  function buildTrailRuts1848(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const group = new THREE.Group();
    const rutMat = kits.materials.createResinMaterial(
      { color: '#69462d', roughness: 0.95, creviceStrength: 0.42 },
      scope
    );
    const rutGeo = new THREE.BoxGeometry(1.15, 0.022, 0.14);
    scope.trackGeometry(rutGeo);

    const xs: number[] = [];
    for (let x = -35.5; x <= 35.5; x += 1.05) {
      const z = oasisTrailCenterZ(x);
      if (Math.abs(x - canyonCenterX(z)) < 4.0) continue;
      xs.push(x);
    }

    const inst = new THREE.InstancedMesh(rutGeo, rutMat, xs.length * 2);
    const dummy = new THREE.Object3D();
    let idx = 0;
    for (const x of xs) {
      const z = oasisTrailCenterZ(x);
      const zN = oasisTrailCenterZ(x + 0.5);
      const yaw = Math.atan2(-(zN - z), 0.5);
      for (const off of [-0.45, 0.45]) {
        const y = sampleWesternHeight(x, z + off) + 0.015;
        dummy.position.set(x, y, z + off);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(idx++, dummy.matrix);
      }
    }
    inst.instanceMatrix.needsUpdate = true;
    group.add(inst);
    scope.trackObject(group, { trackMaterials: true });
    return group;
  }

  function buildLoneLanternRider(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const group = new THREE.Group();
    const horseMat = kits.materials.createResinMaterial({ color: '#4d3221', roughness: 0.8 }, scope);
    const cloakMat = kits.materials.createResinMaterial({ color: '#8f6b47', roughness: 0.86 }, scope);
    const lampMat = kits.materials.createEmissiveMaterial('#ffbd56', 3.6, scope, false);

    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.36, 4, 6), horseMat);
    body.rotation.x = Math.PI / 2;
    body.position.y = 0.42;
    group.add(body);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.28, 6), horseMat);
    neck.position.set(0, 0.58, 0.24);
    neck.rotation.x = 0.4;
    group.add(neck);

    const rider = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.22, 4, 6), cloakMat);
    rider.position.set(0, 0.72, -0.02);
    group.add(rider);

    const hat = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.16, 0.06, 8), cloakMat);
    hat.position.set(0, 0.94, -0.02);
    group.add(hat);

    const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.075, 8, 8), lampMat);
    lantern.position.set(0.18, 0.72, 0.14);
    group.add(lantern);

    const pool = kits.arch.createLightPool(1.65, '#ffba58', 0.48, scope);
    group.add(pool);

    scope.trackObject(group, { trackMaterials: true });
    return group;
  }

  // --------------------------------------------------------------------------
  // Era 1 (1869) & Shared Rail Infrastructure: Multi-Track Yard, Trestle, Steel Truss, Trains
  // --------------------------------------------------------------------------

  function buildRailroadCorridor(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const group = new THREE.Group();
    const tieMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#4d3726' }, scope);
    const ballastMat = kits.materials.createSurfaceMaterial(
      'red_sandstone',
      { color: '#6e5a4a', roughness: 0.94, repeat: [18, 1] },
      scope
    );
    const steelMat = kits.materials.createResinMaterial(
      { color: '#6b737c', metalness: 0.82, roughness: 0.32 },
      scope
    );
    const insulatorMat = kits.materials.createResinMaterial(
      { color: '#6bd0c4', roughness: 0.18, metalness: 0.12, rimStrength: 0.36 },
      scope
    );

    const railY = 0.58;
    const totalLen = 78.0;
    const canyonX = canyonCenterX(RAIL_Z);
    const westEdge = canyonX - 5.1;
    const eastEdge = canyonX + 5.1;

    // Raised trapezoidal crushed-stone railroad ballast berms (west & east embankments of Canyon Diablo bridge)
    const ballastShape = new THREE.Shape();
    ballastShape.moveTo(-1.08, 0);
    ballastShape.lineTo(-0.78, 0.18);
    ballastShape.lineTo(0.78, 0.18);
    ballastShape.lineTo(1.08, 0);
    ballastShape.closePath();

    const addBallastSpan = (x0: number, x1: number) => {
      const len = x1 - x0;
      const geo = new THREE.ExtrudeGeometry(ballastShape, { depth: len, bevelEnabled: false });
      geo.rotateY(Math.PI / 2);
      geo.translate(x0, 0.40, RAIL_Z);
      const mesh = new THREE.Mesh(geo, ballastMat);
      mesh.receiveShadow = true;
      group.add(mesh);
    };
    addBallastSpan(-39.0, westEdge);
    addBallastSpan(eastEdge, 39.0);

    // Continuous twin steel rails spanning the entire diorama along z = RAIL_Z
    for (const rz of [-0.34, 0.34]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(totalLen, 0.075, 0.075), steelMat);
      rail.position.set(0, railY + 0.06, RAIL_Z + rz);
      group.add(rail);
    }

    // Instanced wooden crossties along west & east embankments (gap over canyon handled by bridge deck)
    const tieXs: number[] = [];
    for (let x = -38.5; x <= 38.5; x += 0.55) {
      if (x > westEdge - 0.15 && x < eastEdge + 0.15) continue;
      tieXs.push(x);
    }
    const tieGeo = new THREE.BoxGeometry(0.18, 0.06, 1.05);
    scope.trackGeometry(tieGeo);
    const instTies = new THREE.InstancedMesh(tieGeo, tieMat, tieXs.length);
    const dummy = new THREE.Object3D();
    tieXs.forEach((tx, idx) => {
      dummy.position.set(tx, railY, RAIL_Z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      instTies.setMatrixAt(idx, dummy.matrix);
    });
    instTies.instanceMatrix.needsUpdate = true;
    group.add(instTies);

    // Telegraph poles + aqua-green glass insulators + sagging copper lines parallel to track
    const poleMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#5d4532' }, scope);
    const wireMat = new THREE.LineBasicMaterial({ color: '#453b32', transparent: true, opacity: 0.65 });
    scope.trackMaterial(wireMat);
    const insGeo = new THREE.CylinderGeometry(0.024, 0.032, 0.07, 6);
    scope.trackGeometry(insGeo);

    const poleXs = [-34, -27, -20, -13, -6.8, 3.2, 10.5, 16.0, 27.2, 34.0];
    const poleTops: THREE.Vector3[] = [];
    for (const px of poleXs) {
      const pz = RAIL_Z + 1.55;
      const py = sampleWesternHeight(px, pz);
      const poleH = 2.65;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.065, poleH, 6), poleMat);
      pole.position.set(px, py + poleH * 0.5, pz);
      pole.castShadow = true;
      group.add(pole);

      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.66), poleMat);
      arm.position.set(px, py + poleH - 0.18, pz);
      group.add(arm);

      for (const iz of [-0.24, 0.24]) {
        const ins = new THREE.Mesh(insGeo, insulatorMat);
        ins.position.set(px, py + poleH - 0.115, pz + iz);
        group.add(ins);
      }

      poleTops.push(new THREE.Vector3(px, py + poleH - 0.10, pz));
    }

    for (const wireOff of [-0.24, 0.24]) {
      const wirePts: THREE.Vector3[] = [];
      for (let i = 0; i < poleTops.length - 1; i++) {
        const a = poleTops[i];
        const b = poleTops[i + 1];
        for (let s = 0; s <= 4; s++) {
          const u = s / 4;
          const sag = Math.sin(u * Math.PI) * 0.22;
          wirePts.push(new THREE.Vector3(lerp(a.x, b.x, u), lerp(a.y, b.y, u) - sag, a.z + wireOff));
        }
      }
      const wGeo = new THREE.BufferGeometry().setFromPoints(wirePts);
      scope.trackGeometry(wGeo);
      group.add(new THREE.Line(wGeo, wireMat));
    }

    scope.trackObject(group, { trackMaterials: true });
    return group;
  }

  /**
   * Multi-track BNSF / Santa Fe Railyard Details (Photo-matched to west_1926_route66.jpg & west_2026_town_aerial.jpg!):
   * - Parked freight boxcars, riveted oil tank cars & red caboose on parallel OSM railyard sidings
   * - Corrugated steel grain silo & freight shed right behind the Santa Fe Depot tracks
   * - Animated flashing red railroad grade-crossing cantilevers + silver signal bungalow at San Francisco St & Beaver St!
   */
  function buildBnsfRailyardProps(scope: DisposableScope, kits: SceneKits): {
    yardGroup: THREE.Group;
    siloGroup: THREE.Group;
    crossingsGroup: THREE.Group;
  } {
    const yardGroup = new THREE.Group();
    const darkChassisMat = kits.materials.createResinMaterial({ color: '#24282e', roughness: 0.62, metalness: 0.5 }, scope);
    const boxRedMat = kits.materials.createResinMaterial({ color: '#8f3928', roughness: 0.72 }, scope);
    const boxOchreMat = kits.materials.createResinMaterial({ color: '#b57b3c', roughness: 0.70 }, scope);
    const boxSlateMat = kits.materials.createResinMaterial({ color: '#4c5b69', roughness: 0.68 }, scope);
    const tankBlackMat = kits.materials.createResinMaterial({ color: '#1d2126', roughness: 0.42, metalness: 0.55 }, scope);
    const steelMat = kits.materials.createResinMaterial({ color: '#b8c0c8', metalness: 0.72, roughness: 0.34 }, scope);
    const galvRoofMat = kits.materials.createResinMaterial({ color: '#9aa4ae', metalness: 0.65, roughness: 0.40 }, scope);
    const cabWinMat = kits.materials.createEmissiveMaterial('#ffdc88', 2.2, scope);

    // Helper: parked freight boxcar or tank car resting on OSM parallel siding tracks
    const addParkedBoxcar = (x: number, z: number, rotY: number, mat: THREE.Material, isCaboose = false) => {
      const car = new THREE.Group();
      const y = sampleWesternHeight(x, z) + 0.08;
      car.position.set(x, y, z);
      car.rotation.y = rotY;
      const frame = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.14, 0.76), darkChassisMat);
      frame.position.y = 0.20;
      car.add(frame);
      const body = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.76, 0.74), mat);
      body.position.y = 0.64;
      body.castShadow = true;
      body.receiveShadow = true;
      car.add(body);
      const roof = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.10, 0.80), darkChassisMat);
      roof.position.y = 1.06;
      car.add(roof);
      if (isCaboose) {
        const cupola = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.30, 0.62), mat);
        cupola.position.y = 1.24;
        car.add(cupola);
        const win = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.22, 0.77), cabWinMat);
        win.position.y = 0.68;
        car.add(win);
      } else {
        const door = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.62, 0.77), darkChassisMat);
        door.position.y = 0.62;
        car.add(door);
      }
      yardGroup.add(car);
    };

    const addParkedTankCar = (x: number, z: number, rotY: number) => {
      const car = new THREE.Group();
      const y = sampleWesternHeight(x, z) + 0.08;
      car.position.set(x, y, z);
      car.rotation.y = rotY;
      const frame = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.14, 0.74), darkChassisMat);
      frame.position.y = 0.20;
      car.add(frame);
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 1.98, 12), tankBlackMat);
      cyl.rotation.z = Math.PI / 2;
      cyl.position.y = 0.62;
      cyl.castShadow = true;
      car.add(cyl);
      const dome = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.22, 10), tankBlackMat);
      dome.position.y = 1.02;
      car.add(dome);
      yardGroup.add(car);
    };

    // East BNSF yard siding string (z ≈ -1.78, matching OSM Seligman Subdivision siding)
    addParkedBoxcar(7.2, -1.75, -0.02, boxRedMat, false);
    addParkedBoxcar(9.6, -1.73, -0.02, boxOchreMat, false);
    addParkedTankCar(12.0, -1.70, -0.02);
    addParkedBoxcar(14.3, -1.68, -0.02, boxRedMat, true);

    // West Freight Siding beside Lumberyard & Depot warehouses (z ≈ -1.95)
    addParkedBoxcar(-13.6, -2.02, 0.03, boxSlateMat, false);
    addParkedTankCar(-11.2, -2.06, 0.03);
    addParkedBoxcar(-8.8, -2.10, 0.03, boxOchreMat, false);
    scope.trackObject(yardGroup, { trackMaterials: true });

    // Photo-matched Corrugated Metal Grain Silo & Freight Shed (background right of west_1926_route66.jpg!)
    const siloGroup = new THREE.Group();
    const sx = 3.2;
    const sz = -0.55;
    siloGroup.position.set(sx, sampleWesternHeight(sx, sz), sz);
    const shed = new THREE.Mesh(new THREE.BoxGeometry(2.55, 1.35, 1.45), boxRedMat);
    shed.position.set(-0.55, 0.68, 0);
    shed.castShadow = true;
    shed.receiveShadow = true;
    siloGroup.add(shed);
    const shedRoof = new THREE.Mesh(new THREE.ConeGeometry(1.85, 0.55, 4), galvRoofMat);
    shedRoof.rotation.y = Math.PI / 4;
    shedRoof.scale.set(1.18, 1.0, 0.72);
    shedRoof.position.set(-0.55, 1.62, 0);
    shedRoof.castShadow = true;
    siloGroup.add(shedRoof);

    // Twin gleaming galvanized corrugated cylindrical grain silos + auger headhouse
    for (const ox of [0.95, 1.85]) {
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 2.35, 14), steelMat);
      cyl.position.set(ox, 1.18, -0.08);
      cyl.castShadow = true;
      cyl.receiveShadow = true;
      siloGroup.add(cyl);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.46, 0.42, 14), galvRoofMat);
      cap.position.set(ox, 2.55, -0.08);
      siloGroup.add(cap);
    }
    const bridgeBar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.14, 0.22), steelMat);
    bridgeBar.position.set(1.4, 2.74, -0.08);
    siloGroup.add(bridgeBar);
    siloGroup.add(kits.arch.createContactShadow(4.2, 2.2, 0.54, scope));
    scope.trackObject(siloGroup, { trackMaterials: true });

    // Photo-matched Railroad Grade-Crossing Cantilevers + Flashing Red Crossbucks + Silver Relay Bungalow
    // (Directly inspired by west_2026_town_aerial.jpg Flagstaff BNSF crossing at San Francisco St & Beaver St!)
    const crossingsGroup = new THREE.Group();
    const whiteCrossMat = kits.materials.createResinMaterial({ color: '#f2f0e8', roughness: 0.45 }, scope);
    const relayDoorMat = kits.materials.createResinMaterial({ color: '#d0d7de', metalness: 0.62, roughness: 0.36 }, scope);
    const crossingCoords: Array<[number, number]> = [
      [-4.46, RAIL_Z],
      [-15.16, RAIL_Z - 0.1],
    ];
    crossingCoords.forEach(([cx, cz], idx) => {
      const cy = sampleWesternHeight(cx, cz);
      const leftMat = kits.materials.createEmissiveMaterial('#ff261b', 3.6, scope, false);
      const rightMat = kits.materials.createEmissiveMaterial('#ff261b', 0.4, scope, false);
      gradeCrossingFlashers.push({ leftMat, rightMat, phase: idx * Math.PI * 0.7 });

      for (const side of [-1, 1]) {
        const postX = cx + side * 0.72;
        const postZ = cz + side * 1.12;
        const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.048, 2.15, 6), steelMat);
        mast.position.set(postX, cy + 1.07, postZ);
        mast.castShadow = true;
        crossingsGroup.add(mast);

        // X-shaped white railroad crossbuck blades
        for (const ang of [0.68, -0.68]) {
          const blade = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.09, 0.03), whiteCrossMat);
          blade.position.set(postX, cy + 1.82, postZ + 0.04);
          blade.rotation.z = ang;
          crossingsGroup.add(blade);
        }
        // Horizontal flasher bar + twin alternating ruby-red LED hoods
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.05, 0.05), darkChassisMat);
        bar.position.set(postX, cy + 1.46, postZ);
        crossingsGroup.add(bar);

        const lampL = new THREE.Mesh(new THREE.SphereGeometry(0.078, 8, 8), leftMat);
        lampL.position.set(postX - 0.22, cy + 1.46, postZ + 0.05);
        crossingsGroup.add(lampL);
        const lampR = new THREE.Mesh(new THREE.SphereGeometry(0.078, 8, 8), rightMat);
        lampR.position.set(postX + 0.22, cy + 1.46, postZ + 0.05);
        crossingsGroup.add(lampR);
      }

      // Iconic aluminum BNSF trackside signal relay bungalow box (right from west_2026_town_aerial.jpg!)
      const bungalow = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.84, 0.56), relayDoorMat);
      bungalow.position.set(cx + 1.48, cy + 0.42, cz + 1.32);
      bungalow.castShadow = true;
      crossingsGroup.add(bungalow);
    });
    scope.trackObject(crossingsGroup, { trackMaterials: true });

    return { yardGroup, siloGroup, crossingsGroup };
  }

  function buildTimberTrestleBridge(scope: DisposableScope, kits: SceneKits): THREE.Group {
    // Anchor on canyon bed (-3.5) rising cleanly up to rail deck (+0.52) -> deckHeight = 4.02
    const bridge = kits.arch.createBridgeSpan(
      {
        style: 'timber_trestle',
        length: 10.6,
        width: 1.55,
        deckHeight: 4.02,
        color: '#805737',
      },
      scope
    );

    // Extra lower story diagonal X-bracing & stone abutments for museum-grade realism
    const woodMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#704b30' }, scope);
    const stoneMat = kits.materials.createSurfaceMaterial('red_sandstone', { color: '#9c5c40' }, scope);

    for (const endX of [-5.25, 5.25]) {
      const abut = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.2, 2.2), stoneMat);
      abut.position.set(endX, 3.05, 0);
      abut.castShadow = true;
      bridge.add(abut);
    }

    const bents = 5;
    for (let i = 0; i < bents; i++) {
      const xMid = ((i + 0.5) / bents - 0.5) * 9.5;
      for (const sz of [-0.66, 0.66]) {
        const diagA = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.1, 0.1), woodMat);
        diagA.position.set(xMid, 2.1, sz);
        diagA.rotation.z = 0.72;
        bridge.add(diagA);
        const diagB = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.1, 0.1), woodMat);
        diagB.position.set(xMid, 2.1, sz);
        diagB.rotation.z = -0.72;
        bridge.add(diagB);
      }
    }

    bridge.position.set(canyonCenterX(RAIL_Z), -3.55, RAIL_Z);
    scope.trackObject(bridge, { trackMaterials: true });
    return bridge;
  }

  function buildSteelTrussRailBridge(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const group = new THREE.Group();
    const steelMat = kits.materials.createResinMaterial(
      { color: '#47505a', metalness: 0.72, roughness: 0.38, dryBrushStrength: 0.14 },
      scope
    );
    const concMat = kits.materials.createSurfaceMaterial('limestone', { color: '#9c968b' }, scope);
    const deckH = 4.02;
    const len = 10.8;
    const w = 1.85;
    const trussH = 1.65;

    // Deck girder
    const deck = new THREE.Mesh(new THREE.BoxGeometry(len, 0.34, w), steelMat);
    deck.position.y = deckH;
    deck.castShadow = true;
    group.add(deck);

    // Concrete canyon piers & abutments
    for (const px of [-4.9, -2.1, 2.1, 4.9]) {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(0.62, deckH + 0.3, w * 1.12), concMat);
      pier.position.set(px, deckH * 0.5 - 0.15, 0);
      pier.castShadow = true;
      group.add(pier);
    }

    // Riveted Pratt overhead steel truss lattice
    const bays = 6;
    const bayLen = len / bays;
    for (const sz of [-w * 0.48, w * 0.48]) {
      // Top chord
      const topChord = new THREE.Mesh(new THREE.BoxGeometry(len - bayLen * 0.8, 0.14, 0.14), steelMat);
      topChord.position.set(0, deckH + trussH, sz);
      group.add(topChord);

      for (let i = 0; i <= bays; i++) {
        const x = (i / bays - 0.5) * len;
        if (i > 0 && i < bays) {
          const vert = new THREE.Mesh(new THREE.BoxGeometry(0.12, trussH, 0.12), steelMat);
          vert.position.set(x, deckH + trussH * 0.5, sz);
          group.add(vert);
        }
        if (i < bays) {
          const midX = x + bayLen * 0.5;
          const diagLen = Math.hypot(bayLen, trussH);
          const diagAng = Math.atan2(trussH, bayLen);
          const diag = new THREE.Mesh(new THREE.BoxGeometry(diagLen, 0.09, 0.09), steelMat);
          diag.position.set(midX, deckH + trussH * 0.5, sz);
          diag.rotation.z = i < bays / 2 ? diagAng : -diagAng;
          group.add(diag);
        }
      }
    }

    // Overhead portal tie struts
    for (let i = 1; i < bays; i++) {
      const x = (i / bays - 0.5) * len;
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, w), steelMat);
      strut.position.set(x, deckH + trussH, 0);
      group.add(strut);
    }

    group.position.set(canyonCenterX(RAIL_Z), -3.55, RAIL_Z);
    scope.trackObject(group, { trackMaterials: true });
    return group;
  }

  function buildRailroadWaterTowerWithSpout(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const group = new THREE.Group();
    const cedarMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#8a5a3a' }, scope);
    const darkWoodMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#5c412c' }, scope);
    const ironMat = kits.materials.createResinMaterial({ color: '#2f3338', metalness: 0.72, roughness: 0.42 }, scope);
    const roofMat = kits.materials.createResinMaterial({ color: '#3e3936', roughness: 0.86 }, scope);
    const winMat = kits.materials.createWindowMaterial('colonial', '#ffe3a8', 2.0, scope);

    // Banded cedar railroad water tank on heavy timber trestle legs + frost-box riser
    const legH = 1.45;
    for (const sx of [-0.52, 0.52]) {
      for (const sz of [-0.52, 0.52]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.11, legH, 0.11), darkWoodMat);
        leg.position.set(sx, legH * 0.5, sz);
        leg.castShadow = true;
        group.add(leg);
      }
    }
    // Central enclosed wooden frost-box riser protecting vertical water pipe
    const frostBox = new THREE.Mesh(new THREE.BoxGeometry(0.42, legH, 0.42), darkWoodMat);
    frostBox.position.y = legH * 0.5;
    group.add(frostBox);

    // Cedar stave cylindrical tank wrapped in 4 dark iron tension hoops!
    const tankH = 1.42;
    const tankR = 0.78;
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(tankR, tankR, tankH, 16), cedarMat);
    tank.position.y = legH + tankH * 0.5;
    tank.castShadow = true;
    group.add(tank);

    for (const frac of [0.14, 0.36, 0.60, 0.84]) {
      const hoop = new THREE.Mesh(new THREE.TorusGeometry(tankR + 0.015, 0.025, 6, 20), ironMat);
      hoop.rotation.x = Math.PI / 2;
      hoop.position.y = legH + tankH * frac;
      group.add(hoop);
    }

    const roof = new THREE.Mesh(new THREE.ConeGeometry(tankR + 0.16, 0.65, 16), roofMat);
    roof.position.y = legH + tankH + 0.32;
    roof.castShadow = true;
    group.add(roof);

    // Iconic hinged iron railroad water spout + counterweight chain extending toward track (+Z)
    const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 1.38, 8), ironMat);
    spout.position.set(0, legH + 0.28, 0.96);
    spout.rotation.x = 1.05;
    group.add(spout);

    // Adjacent Timber Steam Pump House + stovepipe + stacked cordwood pile
    const pumpX = 1.48;
    const pumpZ = -0.32;
    const pumpBody = new THREE.Mesh(new THREE.BoxGeometry(1.38, 1.08, 1.12), cedarMat);
    pumpBody.position.set(pumpX, 0.54, pumpZ);
    pumpBody.castShadow = true;
    group.add(pumpBody);

    const pRoofShape = new THREE.Shape();
    pRoofShape.moveTo(-0.78, 0);
    pRoofShape.lineTo(0, 0.45);
    pRoofShape.lineTo(0.78, 0);
    pRoofShape.closePath();
    const pRoofGeo = new THREE.ExtrudeGeometry(pRoofShape, { depth: 1.24, bevelEnabled: false });
    pRoofGeo.translate(pumpX, 1.08, pumpZ - 0.62);
    const pRoof = new THREE.Mesh(pRoofGeo, roofMat);
    pRoof.castShadow = true;
    group.add(pRoof);

    const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.85, 8), ironMat);
    stack.position.set(pumpX + 0.32, 1.62, pumpZ);
    group.add(stack);

    const pWin = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.38), winMat);
    pWin.position.set(pumpX, 0.58, pumpZ + 0.57);
    group.add(pWin);

    // Stacked cordwood fuel logs beside pump house
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 3; c++) {
        const log = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.55, 6), darkWoodMat);
        log.rotation.x = Math.PI / 2;
        log.position.set(pumpX + 0.88 + c * 0.13, 0.07 + r * 0.11, pumpZ + 0.15);
        group.add(log);
      }
    }

    group.add(kits.arch.createContactShadow(3.6, 2.4, 0.56, scope));
    scope.trackObject(group, { trackMaterials: true });
    return group;
  }

  function buildFalseFrontFrontierBuilding(
    opts: {
      width: number;
      depth: number;
      height: number;
      wallColor: string;
      signTitle: string;
      signSub: string;
      isDepot?: boolean;
    },
    scope: DisposableScope,
    kits: SceneKits
  ): THREE.Group {
    const group = new THREE.Group();
    const { width: w, depth: d, height: h } = opts;

    const wallMat = kits.materials.createSurfaceMaterial(
      'timber_plank',
      { color: opts.wallColor, repeat: [2, 2] },
      scope
    );
    const roofMat = kits.materials.createResinMaterial({ color: '#4a3a2f', roughness: 0.9 }, scope);
    const trimMat = kits.materials.createResinMaterial({ color: '#c8b08a', roughness: 0.82 }, scope);
    const winMat = kits.materials.createWindowMaterial('colonial', '#ffe4ad', 2.45, scope);
    const lampMat = kits.materials.createEmissiveMaterial('#ffba58', 3.4, scope);

    // Timber boardwalk deck
    const board = new THREE.Mesh(new THREE.BoxGeometry(w + 0.5, 0.18, d + 1.45), roofMat);
    board.position.set(0, 0.09, 0.45);
    board.receiveShadow = true;
    group.add(board);

    // Main cabin volume
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
    body.position.set(0, 0.18 + h * 0.5, 0);
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);

    // Pitched rear gable roof behind false front
    const roofShape = new THREE.Shape();
    roofShape.moveTo(-w * 0.52, 0);
    roofShape.lineTo(0, h * 0.42);
    roofShape.lineTo(w * 0.52, 0);
    roofShape.closePath();
    const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: d + 0.35, bevelEnabled: false });
    roofGeo.translate(0, 0.18 + h, -(d + 0.35) * 0.5);
    const roofMesh = new THREE.Mesh(roofGeo, roofMat);
    roofMesh.castShadow = true;
    group.add(roofMesh);

    // Iconic Western Stepped False-Front Parapet Facade!
    const falseH = h * 0.55;
    const parapet = new THREE.Mesh(new THREE.BoxGeometry(w + 0.12, falseH, 0.18), wallMat);
    parapet.position.set(0, 0.18 + h + falseH * 0.45, d * 0.5 + 0.02);
    parapet.castShadow = true;
    group.add(parapet);

    const crown = new THREE.Mesh(new THREE.BoxGeometry(w + 0.28, 0.16, 0.26), trimMat);
    crown.position.set(0, 0.18 + h + falseH * 0.94, d * 0.5 + 0.04);
    group.add(crown);

    // Hand-painted frontier fascia sign
    const signTex = createFrontierSignTexture(opts.signTitle, opts.signSub, scope);
    const signMat = new THREE.MeshStandardMaterial({
      map: signTex,
      emissive: new THREE.Color('#ffcf86'),
      emissiveMap: signTex,
      emissiveIntensity: 0.55,
      roughness: 0.72,
    });
    scope.trackMaterial(signMat);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.88, falseH * 0.62), signMat);
    sign.position.set(0, 0.18 + h + falseH * 0.46, d * 0.5 + 0.13);
    group.add(sign);

    // Covered wooden porch veranda + railings + warm lantern sconces
    const veranda = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, 0.1, 1.15), roofMat);
    veranda.position.set(0, 0.18 + h * 0.62, d * 0.5 + 0.58);
    veranda.rotation.x = 0.18;
    veranda.castShadow = true;
    group.add(veranda);

    for (let i = 0; i < 4; i++) {
      const px = (i / 3 - 0.5) * (w - 0.2);
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.09, h * 0.62, 0.09), trimMat);
      post.position.set(px, 0.18 + h * 0.31, d * 0.5 + 1.05);
      group.add(post);
    }

    // Glowing saloon/depot front windows & batwing/freight door
    const winPositions = [-w * 0.3, w * 0.3];
    for (const wx of winPositions) {
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(0.68, 0.72), winMat);
      pane.position.set(wx, 0.18 + h * 0.42, d * 0.5 + 0.02);
      group.add(pane);
    }
    const doorGlow = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.92), winMat);
    doorGlow.position.set(0, 0.18 + 0.48, d * 0.5 + 0.02);
    group.add(doorGlow);

    for (const lx of [-w * 0.34, w * 0.34]) {
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.085, 8, 8), lampMat);
      bulb.position.set(lx, 0.18 + h * 0.52, d * 0.5 + 0.95);
      group.add(bulb);
    }

    if (opts.isDepot) {
      // Extended depot trackside freight canopy + luggage crates
      const trackCanopy = new THREE.Mesh(new THREE.BoxGeometry(w + 0.6, 0.1, 1.15), roofMat);
      trackCanopy.position.set(0, 0.18 + h * 0.68, -d * 0.5 - 0.55);
      trackCanopy.rotation.x = -0.15;
      group.add(trackCanopy);
    }

    const pool = kits.arch.createLightPool(w * 0.95, '#ffbb62', 0.56, scope);
    pool.position.set(0, 0.04, d * 0.5 + 0.85);
    group.add(pool);

    group.add(kits.arch.createContactShadow(w + 0.7, d + 1.5, 0.6, scope));
    scope.trackObject(group, { trackMaterials: true });
    return group;
  }

  function build1869SteamTrain(
    isFreight: boolean,
    scope: DisposableScope,
    kits: SceneKits
  ): { train: THREE.Group; puffs: SteamPuffPool } {
    const train = new THREE.Group();

    // Lead 1869 American 4-4-0 steam locomotive (+X heading! CP Jupiter #60 / UP #119 fidelity)
    const loco = kits.arch.createMiniatureVehicle('steam_locomotive', '#212428', scope);
    loco.rotation.y = Math.PI / 2; // ArchitectureKit vehicles face +Z; rotate to face +X!
    loco.scale.setScalar(1.22);

    const ironMat = kits.materials.createResinMaterial({ color: '#1f2226', metalness: 0.62, roughness: 0.42 }, scope);
    const redMat = kits.materials.createResinMaterial({ color: '#9c2d24', roughness: 0.54 }, scope);
    const brassMat = kits.materials.createBrassMaterial(scope);

    // Authentic flared black Radley-Hunter wood-burning balloon smokestack!
    const balloonFlare = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.09, 0.34, 12), ironMat);
    balloonFlare.position.set(0, 1.08, 0.64);
    loco.add(balloonFlare);
    const stackCrown = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.12, 12), ironMat);
    stackCrown.position.set(0, 1.28, 0.64);
    loco.add(stackCrown);

    // Polished brass steam dome + miniature brass locomotive bell ahead of dome
    const brassBell = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.12, 8), brassMat);
    brassBell.position.set(0, 0.78, 0.38);
    loco.add(brassBell);

    // Crimson wooden cab cladding & roof overhang + spoked red 4-4-0 driving wheels + side rods
    const crimsonCab = new THREE.Mesh(new THREE.BoxGeometry(0.71, 0.66, 0.66), redMat);
    crimsonCab.position.set(0, 0.58, -0.78);
    loco.add(crimsonCab);
    const cabRoof = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.06, 0.82), ironMat);
    cabRoof.position.set(0, 0.94, -0.78);
    loco.add(cabRoof);

    for (const sx of [-0.35, 0.35]) {
      for (const wz of [-0.22, 0.24]) {
        const driver = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.05, 12), redMat);
        driver.rotation.z = Math.PI / 2;
        driver.position.set(sx, 0.22, wz);
        loco.add(driver);
        const tire = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.018, 6, 14), brassMat);
        tire.rotation.y = Math.PI / 2;
        tire.position.set(sx, 0.22, wz);
        loco.add(tire);
      }
      const rod = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.04, 0.56), brassMat);
      rod.position.set(sx + (sx > 0 ? 0.035 : -0.035), 0.20, 0.01);
      loco.add(rod);
    }

    // Slatted wooden cowcatcher pilot
    const pilot = new THREE.Mesh(new THREE.ConeGeometry(0.36, 0.48, 3), redMat);
    pilot.rotation.x = Math.PI / 2;
    pilot.position.set(0, 0.2, 1.06);
    loco.add(pilot);

    // Soft Fresnel & axial distance-faded volumetric warm brass headlamp shader (ZERO solid cone lip!)
    const beamMat = createVolumetricBeamShaderMaterial('#ffdf96', 0.13, scope);
    const beamGeo = new THREE.ConeGeometry(0.78, 3.8, 18, 1, true);
    beamGeo.translate(0, -1.9, 0);
    beamGeo.rotateX(-Math.PI / 2);
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.set(0, 0.64, 0.96);
    loco.add(beam);

    train.add(loco);

    // Coal tender right behind locomotive
    const darkMat = kits.materials.createResinMaterial({ color: '#2a2c30', roughness: 0.65 }, scope);
    const tender = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.62, 0.72), darkMat);
    tender.position.set(-2.05, 0.54, 0);
    tender.castShadow = true;
    train.add(tender);

    // Coaches (1869 passenger) or Boxcars + Red Caboose (1926 freight)
    const winMat = kits.materials.createEmissiveMaterial('#ffd784', 2.4, scope);
    const carCount = isFreight ? 3 : 2;
    for (let c = 0; c < carCount; c++) {
      const carX = -4.15 - c * 2.55;
      const isCaboose = isFreight && c === carCount - 1;
      const carColor = isCaboose ? '#9e3028' : isFreight ? '#755038' : '#7b3c28';
      const carMat = kits.materials.createSurfaceMaterial('timber_plank', { color: carColor }, scope);

      const car = new THREE.Group();
      car.position.set(carX, 0, 0);
      const body = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.78, 0.78), carMat);
      body.position.y = 0.64;
      body.castShadow = true;
      car.add(body);

      const roof = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.14, 0.86), darkMat);
      roof.position.y = 1.08;
      car.add(roof);

      if (!isFreight || isCaboose) {
        const winStrip = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.24, 0.81), winMat);
        winStrip.position.y = 0.72;
        car.add(winStrip);
      }
      if (isCaboose) {
        const cupola = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.34, 0.68), carMat);
        cupola.position.y = 1.28;
        car.add(cupola);
      }
      train.add(car);
    }

    // Billowing curl-noise white steam puffs rising from smokestack
    const count = 26;
    const positions = new Float32Array(count * 3);
    const seeds = new Float32Array(count * 3);
    const rng = createSeededRng(isFreight ? 192601 : 186901);
    for (let i = 0; i < count; i++) {
      seeds[i * 3] = i / count;
      seeds[i * 3 + 1] = 0.75 + rng() * 0.55;
      seeds[i * 3 + 2] = rng() * Math.PI * 2;
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    scope.trackGeometry(pGeo);

    const pMat = new THREE.PointsMaterial({
      color: '#efeae0',
      map: kits.textures.getSmokePuffTexture(),
      size: 0.92,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });
    scope.trackMaterial(pMat);
    const puffsPts = new THREE.Points(pGeo, pMat);
    puffsPts.frustumCulled = false;
    train.add(puffsPts);

    scope.trackObject(train, { trackMaterials: true });
    return { train, puffs: { points: puffsPts, seeds, count } };
  }

  // --------------------------------------------------------------------------
  // Era 2 (1926): Filling Station, Route 66 Shield, Motor Cabins, Ranch Windmill
  // --------------------------------------------------------------------------

  function build1926FillingStation(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const group = new THREE.Group();
    const stuccoMat = kits.materials.createSurfaceMaterial(
      'limestone',
      { color: '#e6d8be', roughness: 0.86 },
      scope
    );
    const tileRoofMat = kits.materials.createResinMaterial(
      { color: '#a84732', roughness: 0.82, rimStrength: 0.28 },
      scope
    );
    const trimMat = kits.materials.createResinMaterial({ color: '#396254', roughness: 0.72 }, scope);
    const winMat = kits.materials.createWindowMaterial('colonial', '#fff0c8', 2.4, scope);
    const pumpRedMat = kits.materials.createResinMaterial({ color: '#b5392c', roughness: 0.48 }, scope);
    const globeMat = kits.materials.createEmissiveMaterial('#ffd57e', 3.4, scope);

    // Concrete island apron
    const apron = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.14, 3.8), stuccoMat);
    apron.position.set(0, 0.07, 0.65);
    apron.receiveShadow = true;
    group.add(apron);

    // Cottage station house
    const house = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.85, 2.0), stuccoMat);
    house.position.set(0, 0.14 + 0.92, -0.35);
    house.castShadow = true;
    group.add(house);

    // Hipped Spanish-tile cottage roof
    const roof = new THREE.Mesh(new THREE.ConeGeometry(2.35, 1.05, 4), tileRoofMat);
    roof.rotation.y = Math.PI / 4;
    roof.position.set(0, 0.14 + 1.85 + 0.48, -0.35);
    roof.castShadow = true;
    group.add(roof);

    // Signature Phillips 66 / 1920s Cottage Station tall tapered stucco chimney
    const chimney = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.28, 2.85, 4), stuccoMat);
    chimney.rotation.y = Math.PI / 4;
    chimney.position.set(-1.38, 1.56, -0.58);
    chimney.castShadow = true;
    group.add(chimney);
    const chimCap = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.12, 0.32), tileRoofMat);
    chimCap.position.set(-1.38, 3.02, -0.58);
    group.add(chimCap);

    // Roadside round porcelain enamel `GAS · 66` sign on bent iron pole
    const ironPoleMat = kits.materials.createResinMaterial({ color: '#2b3036', metalness: 0.72, roughness: 0.4 }, scope);
    const gasPole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 2.35, 6), ironPoleMat);
    gasPole.position.set(2.35, 1.18, 2.15);
    gasPole.castShadow = true;
    group.add(gasPole);
    const gasArm = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.04, 0.04), ironPoleMat);
    gasArm.position.set(2.08, 2.32, 2.15);
    group.add(gasArm);

    const gasSignTex = createPorcelainGasSignTexture(scope);
    const gasSignMat = new THREE.MeshStandardMaterial({
      map: gasSignTex,
      emissive: new THREE.Color('#ffebd0'),
      emissiveMap: gasSignTex,
      emissiveIntensity: 0.55,
      roughness: 0.32,
      transparent: true,
    });
    scope.trackMaterial(gasSignMat);
    const gasDiscF = new THREE.Mesh(new THREE.CircleGeometry(0.42, 20), gasSignMat);
    gasDiscF.position.set(1.92, 1.92, 2.18);
    group.add(gasDiscF);
    const gasDiscB = new THREE.Mesh(new THREE.CircleGeometry(0.42, 20), gasSignMat);
    gasDiscB.position.set(1.92, 1.92, 2.12);
    gasDiscB.rotation.y = Math.PI;
    group.add(gasDiscB);

    // Motor-oil bottle rack & vintage air/water hose stand on the pump island
    const oilRack = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.52, 0.18), trimMat);
    oilRack.position.set(0, 0.40, 1.45);
    group.add(oilRack);
    const airStand = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.05, 0.92, 6), pumpRedMat);
    airStand.position.set(-1.38, 0.60, 1.15);
    group.add(airStand);
    const airHoop = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.02, 5, 12), ironPoleMat);
    airHoop.position.set(-1.38, 0.86, 1.21);
    group.add(airHoop);

    // Drive-through cantilevered canopy extending toward Route 66
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.24, 2.05), stuccoMat);
    canopy.position.set(0, 1.65, 1.38);
    canopy.castShadow = true;
    group.add(canopy);

    const canopyTile = new THREE.Mesh(new THREE.BoxGeometry(3.56, 0.16, 2.18), tileRoofMat);
    canopyTile.position.set(0, 1.84, 1.38);
    group.add(canopyTile);

    const fasciaBand = new THREE.Mesh(new THREE.BoxGeometry(3.46, 0.09, 2.1), trimMat);
    fasciaBand.position.set(0, 1.56, 1.38);
    group.add(fasciaBand);

    // Canopy support piers
    for (const px of [-1.45, 1.45]) {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(0.28, 1.52, 0.28), stuccoMat);
      pier.position.set(px, 0.88, 2.18);
      pier.castShadow = true;
      group.add(pier);
    }

    // Twin Glass-Cylinder Visible Gravity Gas Pumps with glowing amber globes!
    for (const gx of [-0.58, 0.58]) {
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.62, 10), pumpRedMat);
      base.position.set(gx, 0.45, 1.45);
      group.add(base);

      const glassCyl = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.34, 10), globeMat);
      glassCyl.position.set(gx, 0.92, 1.45);
      group.add(glassCyl);

      const globe = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 10), globeMat);
      globe.position.set(gx, 1.2, 1.45);
      group.add(globe);
    }

    // Hanging canopy Edison lights & glowing office windows
    for (const lx of [-0.9, 0, 0.9]) {
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.075, 8, 8), globeMat);
      bulb.position.set(lx, 1.48, 1.45);
      group.add(bulb);
    }

    const frontWin = new THREE.Mesh(new THREE.PlaneGeometry(1.65, 0.85), winMat);
    frontWin.position.set(0, 1.02, 0.67);
    group.add(frontWin);

    const pool = kits.arch.createLightPool(4.2, '#ffd07d', 0.62, scope);
    pool.position.set(0, 0.05, 1.4);
    group.add(pool);

    group.add(kits.arch.createContactShadow(4.5, 4.2, 0.6, scope));
    scope.trackObject(group, { trackMaterials: true });
    return group;
  }

  function build1926SantaFeDepot(scope: DisposableScope, kits: SceneKits): THREE.Group {
    // Photo-matched 1926 Flagstaff Santa Fe Railway Brick & Tudor Half-Timbered Depot (from west_1926_route66.jpg!)
    const group = new THREE.Group();
    const brickMat = kits.materials.createSurfaceMaterial('colonial_brick', { color: '#7d3428', roughness: 0.86 }, scope);
    const tudorStuccoMat = kits.materials.createSurfaceMaterial('limestone', { color: '#dcd4c4', roughness: 0.86 }, scope);
    const forestTrimMat = kits.materials.createResinMaterial({ color: '#2b4d3b', roughness: 0.72 }, scope);
    const shingleRoofMat = kits.materials.createResinMaterial({ color: '#4c433b', roughness: 0.84, rimStrength: 0.22 }, scope);
    const terracottaPotMat = kits.materials.createResinMaterial({ color: '#d87842', roughness: 0.72 }, scope);
    const platformMat = kits.materials.createSurfaceMaterial('red_sandstone', { color: '#9c6a58', roughness: 0.88 }, scope);
    const ironMat = kits.materials.createResinMaterial({ color: '#2b3036', metalness: 0.68, roughness: 0.4 }, scope);
    const winMat = kits.materials.createWindowMaterial('colonial', '#ffe8ba', 2.45, scope);
    const greenLampMat = kits.materials.createEmissiveMaterial('#46f088', 3.0, scope);
    const redBladeMat = kits.materials.createResinMaterial({ color: '#c43228', roughness: 0.48 }, scope);

    // Red-brick & concrete passenger platform apron along BNSF tracks (sits cleanly beside RAIL_Z = -2.85!)
    const plat = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.16, 1.82), platformMat);
    plat.position.set(0, 0.08, 0.08);
    plat.receiveShadow = true;
    group.add(plat);

    // Tapestry-brick lower depot hall (matching Flagstaff Visitor Center / Amtrak Depot!)
    const body = new THREE.Mesh(new THREE.BoxGeometry(3.55, 1.28, 1.24), brickMat);
    body.position.set(-0.22, 0.16 + 0.64, -0.04);
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);

    // Cream Tudor half-timbered upper gable story with forest-green structural beams
    const upperStucco = new THREE.Mesh(new THREE.BoxGeometry(3.38, 0.58, 1.14), tudorStuccoMat);
    upperStucco.position.set(-0.22, 0.16 + 1.28 + 0.29, -0.04);
    upperStucco.castShadow = true;
    group.add(upperStucco);

    for (const tx of [-1.78, -1.08, -0.22, 0.65, 1.32]) {
      const stud = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.62, 1.20), forestTrimMat);
      stud.position.set(tx, 0.16 + 1.57, -0.04);
      group.add(stud);
    }
    const beltBeam = new THREE.Mesh(new THREE.BoxGeometry(3.65, 0.10, 1.32), forestTrimMat);
    beltBeam.position.set(-0.22, 0.16 + 1.28, -0.04);
    group.add(beltBeam);

    // Steep multi-gabled dark cedar-shingle roof + cross-gable dormers (straight from west_1926_route66.jpg!)
    const mainRoofShape = new THREE.Shape();
    mainRoofShape.moveTo(-0.84, 0);
    mainRoofShape.lineTo(0, 0.92);
    mainRoofShape.lineTo(0.84, 0);
    mainRoofShape.closePath();
    const mainRoofGeo = new THREE.ExtrudeGeometry(mainRoofShape, { depth: 3.82, bevelEnabled: false });
    mainRoofGeo.rotateY(Math.PI / 2);
    mainRoofGeo.translate(-2.13, 0.16 + 1.80, -0.04);
    const mainRoof = new THREE.Mesh(mainRoofGeo, shingleRoofMat);
    mainRoof.castShadow = true;
    group.add(mainRoof);

    // Signature East Octagonal Brick Bay-Window Ticket Room with Conical Shingle Roof!
    const bayBody = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.60, 1.18, 8), brickMat);
    bayBody.position.set(1.78, 0.16 + 0.59, -0.04);
    bayBody.castShadow = true;
    group.add(bayBody);
    const bayRoof = new THREE.Mesh(new THREE.ConeGeometry(0.76, 0.78, 8), shingleRoofMat);
    bayRoof.position.set(1.78, 0.16 + 1.18 + 0.38, -0.04);
    bayRoof.castShadow = true;
    group.add(bayRoof);

    // Tall tapestry-brick chimney + bright orange terracotta flue pot!
    const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.38, 1.75, 0.38), brickMat);
    chimney.position.set(0.92, 2.28, -0.22);
    chimney.castShadow = true;
    group.add(chimney);
    const fluePot = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.10, 0.34, 8), terracottaPotMat);
    fluePot.position.set(0.92, 3.28, -0.22);
    group.add(fluePot);

    // Deep forest-green bracketed trackside awning overlooking the BNSF mainline (+Z)
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(3.85, 0.09, 0.54), forestTrimMat);
    canopy.position.set(-0.15, 1.42, 0.76);
    canopy.rotation.x = 0.18;
    canopy.castShadow = true;
    group.add(canopy);

    // Warm glowing depot windows on Route 66 (-Z), Track (+Z), and Octagonal Bay!
    for (const sz of [-1, 1]) {
      for (const wx of [-1.28, -0.22, 0.82]) {
        const pane = new THREE.Mesh(new THREE.PlaneGeometry(0.54, 0.64), winMat);
        pane.position.set(wx, 0.86, -0.04 + sz * 0.635);
        if (sz < 0) pane.rotation.y = Math.PI;
        group.add(pane);
        const frame = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.08, 0.09), forestTrimMat);
        frame.position.set(wx, 0.52, -0.04 + sz * 0.635);
        group.add(frame);
      }
    }
    for (const ang of [-0.55, 0.0, 0.55]) {
      const bayPane = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.48), winMat);
      bayPane.position.set(1.78 + Math.cos(ang) * 0.59, 0.82, -0.04 + Math.sin(ang) * 0.59);
      bayPane.rotation.y = Math.PI / 2 - ang;
      group.add(bayPane);
    }

    // Classic Santa Fe station sign boards facing Route 66 & tracks
    const depotSignTex = createFrontierSignTexture('SANTA FE DEPOT', 'FLAGSTAFF · ROUTE 66', scope);
    const depotSignMat = new THREE.MeshStandardMaterial({
      map: depotSignTex,
      emissive: new THREE.Color('#ffe0a2'),
      emissiveMap: depotSignTex,
      emissiveIntensity: 0.72,
      roughness: 0.62,
    });
    scope.trackMaterial(depotSignMat);
    const signNorth = new THREE.Mesh(new THREE.PlaneGeometry(2.35, 0.44), depotSignMat);
    signNorth.position.set(-0.22, 1.58, -0.62);
    signNorth.rotation.y = Math.PI;
    group.add(signNorth);
    const signSouth = new THREE.Mesh(new THREE.PlaneGeometry(2.35, 0.44), depotSignMat);
    signSouth.position.set(-0.22, 1.58, 0.55);
    group.add(signSouth);

    // Trackside Train-Order Semaphore Signal Mast
    const mastX = 2.48;
    const mastZ = 0.62;
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.06, 3.0, 6), ironMat);
    mast.position.set(mastX, 1.50, mastZ);
    mast.castShadow = true;
    group.add(mast);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.14, 0.04), redBladeMat);
    blade.position.set(mastX + 0.32, 2.78, mastZ);
    blade.rotation.z = 0.42;
    group.add(blade);
    const sigLamp = new THREE.Mesh(new THREE.SphereGeometry(0.085, 8, 8), greenLampMat);
    sigLamp.position.set(mastX, 2.88, mastZ + 0.09);
    group.add(sigLamp);

    const pool = kits.arch.createLightPool(4.2, '#ffcf7d', 0.52, scope);
    pool.position.set(0, 0.04, 0.25);
    group.add(pool);

    group.add(kits.arch.createContactShadow(5.4, 2.3, 0.58, scope));
    scope.trackObject(group, { trackMaterials: true });
    return group;
  }

  /**
   * Full Route 66 Neon Main Street Strip, Weatherford Hotel Victorian Crown,
   * Steel Lattice MOTEL $5.00 Tower (west_1926_route66.jpg), Blue Swallow Motel Sign (west_1955_neon.jpg),
   * Wooden Creosote Utility Poles & Sagging Power Lines + Parked 1950s Tow Truck (west_1955_wigwam.jpg)!
   */
  function buildRoute66NeonStripAndTownDetails(scope: DisposableScope, kits: SceneKits): {
    weatherfordCrown: THREE.Group;
    neonStrip: THREE.Group;
    utilityLines: THREE.Group;
    towTruck: THREE.Group;
  } {
    const steelMat = kits.materials.createResinMaterial({ color: '#9aa4b0', metalness: 0.72, roughness: 0.34 }, scope);
    const darkPoleMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#4d3929' }, scope);
    const warmVerandaMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#a87d56' }, scope);
    const copperTurretMat = kits.materials.createSurfaceMaterial('verdigris_copper', { color: '#4d7c6e' }, scope);

    // 1. Historic Weatherford Hotel Crown (Eras 2..4) at real OSM coord (-10.92, -9.96)
    const weatherfordCrown = new THREE.Group();
    const [wx, wz] = WESTERN_LANDMARKS.weatherfordHotel;
    const wy = sampleWesternHeight(wx, wz);
    weatherfordCrown.position.set(wx, wy, wz);

    // Illuminated wooden wrap-around second-story Victorian veranda balcony
    const balcDeck = new THREE.Mesh(new THREE.BoxGeometry(2.45, 0.12, 1.55), warmVerandaMat);
    balcDeck.position.set(0, 1.52, 0.16);
    weatherfordCrown.add(balcDeck);
    const balcRoof = new THREE.Mesh(new THREE.BoxGeometry(2.52, 0.10, 1.58), warmVerandaMat);
    balcRoof.position.set(0, 2.38, 0.16);
    weatherfordCrown.add(balcRoof);
    const verandaGlowMat = kits.materials.createEmissiveMaterial('#ffd68a', 2.4, scope);
    for (const bx of [-0.9, 0, 0.9]) {
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.06, 6, 6), verandaGlowMat);
      lamp.position.set(bx, 2.26, 0.88);
      weatherfordCrown.add(lamp);
    }
    // Signature corner Victorian cupola turret crowning the 3-story brick hotel
    const turret = new THREE.Mesh(new THREE.ConeGeometry(0.56, 1.15, 8), copperTurretMat);
    turret.position.set(0.68, 3.85, 0.34);
    turret.castShadow = true;
    weatherfordCrown.add(turret);
    const wfTex = createRoute66NeonSignTextures(
      { line1: 'HOTEL WEATHERFORD', line2: 'EST. 1897 · FLAGSTAFF', primaryHex: '#ffcf6a', accentHex: '#ff6e54' },
      scope
    );
    const wfSignMat = new THREE.MeshStandardMaterial({
      map: wfTex.map,
      emissive: new THREE.Color('#ffffff'),
      emissiveMap: wfTex.emissiveMap,
      emissiveIntensity: 2.35,
      roughness: 0.3,
    });
    scope.trackMaterial(wfSignMat);
    neonStripSignMats.push(wfSignMat);
    const wfSign = new THREE.Mesh(new THREE.PlaneGeometry(2.15, 0.64), wfSignMat);
    wfSign.position.set(0, 3.55, 0.65);
    weatherfordCrown.add(wfSign);
    scope.trackObject(weatherfordCrown, { trackMaterials: true });

    // 2. Full 1955–2026 Route 66 Neon Main Street Strip (8 Glowing Mid-Century Neon Signs & Marquees!)
    const neonStrip = new THREE.Group();

    const mountNeonPylon = (
      x: number,
      z: number,
      rotY: number,
      w: number,
      h: number,
      elev: number,
      tex: { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture },
      trimHex: string,
      latticeTower = false
    ) => {
      const y = sampleWesternHeight(x, z);
      const pylon = new THREE.Group();
      pylon.position.set(x, y, z);
      pylon.rotation.y = rotY;

      if (latticeTower) {
        // Tall open-steel lattice neon tower (straight from west_1926_route66.jpg MOTEL $5.00 tower!)
        const twH = elev;
        for (const sx of [-0.36, 0.36]) {
          for (const sz of [-0.24, 0.24]) {
            const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.048, twH, 6), steelMat);
            leg.position.set(sx, twH * 0.5, sz);
            leg.castShadow = true;
            pylon.add(leg);
          }
        }
        for (let tier = 0; tier < 4; tier++) {
          const ty = 0.55 + tier * (twH / 4.4);
          const brace = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.04, 0.50), steelMat);
          brace.position.set(0, ty, 0);
          pylon.add(brace);
        }
      } else {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.075, elev + h * 0.4, 8), steelMat);
        pole.position.y = (elev + h * 0.4) * 0.5;
        pole.castShadow = true;
        pylon.add(pole);
      }

      const mat = new THREE.MeshStandardMaterial({
        map: tex.map,
        emissive: new THREE.Color('#ffffff'),
        emissiveMap: tex.emissiveMap,
        emissiveIntensity: 3.1,
        roughness: 0.26,
      });
      scope.trackMaterial(mat);
      neonStripSignMats.push(mat);

      const cab = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, h + 0.08, 0.20), steelMat);
      cab.position.set(0, elev, 0);
      cab.castShadow = true;
      pylon.add(cab);

      const fA = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
      fA.position.set(0, elev, 0.11);
      pylon.add(fA);
      const fB = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
      fB.position.set(0, elev, -0.11);
      fB.rotation.y = Math.PI;
      pylon.add(fB);

      const tubeMat = kits.materials.createEmissiveMaterial(trimHex, 3.4, scope);
      const topBar = new THREE.Mesh(new THREE.BoxGeometry(w + 0.14, 0.065, 0.24), tubeMat);
      topBar.position.set(0, elev + h * 0.5 + 0.06, 0);
      pylon.add(topBar);

      neonStrip.add(pylon);
    };

    // (A) Blue Swallow / Route 66 Motel glowing neon sign (from west_1955_neon.jpg!)
    mountNeonPylon(-17.8, -5.65, 0.18, 2.45, 1.24, 3.15, createBlueSwallowMotelTextures(scope), '#4cf8ec', false);

    // (B) Tall Steel Lattice `MOTEL $5.00` Neon Tower across tracks from Depot (from west_1926_route66.jpg!)
    mountNeonPylon(
      6.4,
      -5.75,
      -0.24,
      2.15,
      0.86,
      4.45,
      createRoute66NeonSignTextures(
        { line1: 'MOTEL $5.00', line2: 'DOWNTOWNER · 66', primaryHex: '#ff6e54', accentHex: '#ffe072' },
        scope
      ),
      '#ff6e54',
      true
    );

    // (C) Historic Orpheum Theater glowing vertical blade + marquee at real OSM Orpheum Theater (-12.78, -9.17)
    mountNeonPylon(
      -12.15,
      -8.35,
      0.08,
      0.86,
      2.45,
      3.05,
      createRoute66NeonSignTextures(
        { line1: 'ORPHEUM', primaryHex: '#ff5278', accentHex: '#ffd86a', vertical: true },
        scope
      ),
      '#ffd86a',
      false
    );

    // (D) Route 66 `CAFE · 24 HRS` neon sign along E Santa Fe Ave
    mountNeonPylon(
      -7.2,
      -5.72,
      0.12,
      1.85,
      0.72,
      2.65,
      createRoute66NeonSignTextures(
        { line1: 'CAFE', line2: 'OPEN 24 HOURS', primaryHex: '#4ef8eb', accentHex: '#ff6a5e' },
        scope
      ),
      '#4ef8eb',
      false
    );

    // (E) Route 66 `CURIOS · TRADING POST` neon arrow sign near Depot Plaza
    mountNeonPylon(
      -1.15,
      -5.68,
      -0.08,
      1.95,
      0.74,
      2.75,
      createRoute66NeonSignTextures(
        { line1: 'CURIOS', line2: 'INDIAN TRADING POST', primaryHex: '#ffd866', accentHex: '#ff5c54' },
        scope
      ),
      '#ffd866',
      false
    );

    // (F) East Route 66 `GAS · GARAGE` glowing neon service station sign
    mountNeonPylon(
      10.6,
      -4.55,
      -0.28,
      1.75,
      0.68,
      2.68,
      createRoute66NeonSignTextures(
        { line1: 'GAS · 66', line2: '24 HR SERVICE', primaryHex: '#52ff94', accentHex: '#ff6e54' },
        scope
      ),
      '#52ff94',
      false
    );

    // (G) Downtown `ROUTE 66 LOUNGE` vertical blade
    mountNeonPylon(
      -13.5,
      -5.62,
      0.22,
      0.78,
      2.15,
      2.95,
      createRoute66NeonSignTextures(
        { line1: 'LOUNGE', primaryHex: '#ff4488', accentHex: '#4ef8eb', vertical: true },
        scope
      ),
      '#ff4488',
      false
    );

    // (H) West Strip `MOTEL · VACANCY` glowing gateway pylon
    mountNeonPylon(
      -24.8,
      -6.15,
      0.34,
      1.92,
      0.76,
      3.10,
      createRoute66NeonSignTextures(
        { line1: 'MOTEL 66', line2: 'TV · VACANCY', primaryHex: '#50f5ff', accentHex: '#ff5a66' },
        scope
      ),
      '#50f5ff',
      false
    );

    // Parked rows of 1950s pastel cruisers along the north curb of Historic Route 66 (E/W Santa Fe Ave)
    const parkedDowntown: Array<[number, number, number, string]> = [
      [-16.2, -5.95, 1.54, '#56c6cc'],
      [-11.8, -5.82, 1.54, '#ee706c'],
      [-6.1, -5.62, 1.54, '#f2dc8e'],
      [-0.4, -5.42, -1.58, '#80cca8'],
      [4.2, -5.18, 1.52, '#e882a8'],
      [8.6, -4.98, -1.56, '#7ba4d8'],
    ];
    for (const [px, pz, pry, col] of parkedDowntown) {
      const car = buildEnhancedCruiser(col, false, false, scope, kits);
      car.position.set(px, sampleWesternHeight(px, pz) + 0.04, pz);
      car.rotation.y = pry;
      car.scale.setScalar(0.95);
      neonStrip.add(car);
    }
    scope.trackObject(neonStrip, { trackMaterials: true });

    // 3. Creosote Wooden Utility Poles with Cross-Arms & Sagging Power Lines along Route 66 & Southside
    // (Directly matched to west_1955_wigwam.jpg!)
    const utilityLines = new THREE.Group();
    const wireMat = new THREE.LineBasicMaterial({ color: '#3a342e', transparent: true, opacity: 0.55 });
    scope.trackMaterial(wireMat);
    const poleRuns: Array<Array<[number, number]>> = [
      [
        [-32, -6.4],
        [-25, -6.1],
        [-18, -5.9],
        [-11, -5.6],
        [-4, -5.4],
        [3, -5.1],
        [10, -4.8],
        [16.2, -4.6],
      ],
      [
        [-22, 6.8],
        [-15.5, 6.5],
        [-5.2, 6.2],
        [1.5, 6.4],
        [8.5, 6.6],
        [15.2, 6.8],
      ],
    ];
    for (const run of poleRuns) {
      const tops: THREE.Vector3[] = [];
      for (const [px, pz] of run) {
        const py = sampleWesternHeight(px, pz);
        const h = 2.85;
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.062, h, 6), darkPoleMat);
        pole.position.set(px, py + h * 0.5, pz);
        pole.castShadow = true;
        utilityLines.add(pole);
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.72), darkPoleMat);
        arm.position.set(px, py + h - 0.18, pz);
        utilityLines.add(arm);
        tops.push(new THREE.Vector3(px, py + h - 0.14, pz));
      }
      for (const zOff of [-0.26, 0.26]) {
        const pts: THREE.Vector3[] = [];
        for (let i = 0; i < tops.length - 1; i++) {
          const a = tops[i];
          const b = tops[i + 1];
          for (let s = 0; s <= 4; s++) {
            const u = s / 4;
            pts.push(
              new THREE.Vector3(
                lerp(a.x, b.x, u),
                lerp(a.y, b.y, u) - Math.sin(u * Math.PI) * 0.20,
                lerp(a.z, b.z, u) + zOff
              )
            );
          }
        }
        const g = new THREE.BufferGeometry().setFromPoints(pts);
        scope.trackGeometry(g);
        utilityLines.add(new THREE.Line(g, wireMat));
      }
    }
    scope.trackObject(utilityLines, { trackMaterials: true });

    // 4. Parked 1950s Orange Chevy 4100 Tow Truck right beside the Holbrook Wigwam Teepees (west_1955_wigwam.jpg!)
    const towTruck = new THREE.Group();
    const orangeMat = kits.materials.createResinMaterial({ color: '#d8542a', roughness: 0.44, metalness: 0.22 }, scope);
    const creamMat = kits.materials.createResinMaterial({ color: '#ece6d8', roughness: 0.42 }, scope);
    const tireMat = kits.materials.createResinMaterial({ color: '#1b1d22', roughness: 0.85 }, scope);
    const amberBeaconMat = kits.materials.createEmissiveMaterial('#ffaa28', 3.0, scope);

    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.42, 0.56), orangeMat);
    cab.position.set(0, 0.36, 0.18);
    cab.castShadow = true;
    towTruck.add(cab);
    const hood = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.26, 0.46), orangeMat);
    hood.position.set(0, 0.26, 0.62);
    towTruck.add(hood);
    const bed = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.20, 0.68), orangeMat);
    bed.position.set(0, 0.22, -0.42);
    towTruck.add(bed);
    const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.032, 0.72, 6), creamMat);
    boom.position.set(0, 0.54, -0.58);
    boom.rotation.x = -0.78;
    towTruck.add(boom);
    const lightBar = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.08, 0.10), amberBeaconMat);
    lightBar.position.set(0, 0.60, 0.18);
    towTruck.add(lightBar);
    for (const sx of [-0.29, 0.29]) {
      for (const sz of [-0.46, 0.54]) {
        const w = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.08, 10), tireMat);
        w.rotation.z = Math.PI / 2;
        w.position.set(sx, 0.15, sz);
        towTruck.add(w);
      }
    }
    const ttx = 4.6;
    const ttz = 1.65;
    towTruck.position.set(ttx, sampleWesternHeight(ttx, ttz) + 0.02, ttz);
    towTruck.rotation.y = 0.72;
    scope.trackObject(towTruck, { trackMaterials: true });

    return { weatherfordCrown, neonStrip, utilityLines, towTruck };
  }

  function buildRoute66RoadDetails(scope: DisposableScope, kits: SceneKits): {
    markings: THREE.Group;
    fences: THREE.Group;
  } {
    // 1. Crisp Weathered Double-Yellow Centerlines along Historic Route 66 (E/W Santa Fe Ave, Eras 2..4)
    const markings = new THREE.Group();
    const yellowMat = kits.materials.createResinMaterial(
      { color: '#ddb658', emissive: '#6e5218', emissiveIntensity: 0.35, roughness: 0.72 },
      scope
    );
    const segGeo = new THREE.BoxGeometry(1.02, 0.018, 0.055);
    scope.trackGeometry(segGeo);

    const xs: number[] = [];
    for (let x = -36.5; x <= 36.5; x += 1.05) {
      xs.push(x);
    }
    const inst = new THREE.InstancedMesh(segGeo, yellowMat, xs.length * 2);
    const dummy = new THREE.Object3D();
    let idx = 0;
    for (const x of xs) {
      const z = route66CenterZ(x);
      const zNext = route66CenterZ(x + 0.5);
      const yaw = Math.atan2(-(zNext - z), 0.5);
      const dxCanyon = Math.abs(x - canyonCenterX(z));
      const y = dxCanyon < 4.5 ? 0.58 : sampleWesternHeight(x, z) + 0.085;
      for (const off of [-0.075, 0.075]) {
        dummy.position.set(x, y, z + off);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(idx++, dummy.matrix);
      }
    }
    inst.instanceMatrix.needsUpdate = true;
    markings.add(inst);
    scope.trackObject(markings, { trackMaterials: true });

    // 2. Weathered Timber Ranch Fence Lines along the Eastern Canyon Approach Shoulder (Eras 2..3)
    const fences = new THREE.Group();
    const fenceMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#6b5139' }, scope);
    const postGeo = new THREE.CylinderGeometry(0.035, 0.042, 0.55, 5);
    const railGeo = new THREE.BoxGeometry(1.85, 0.045, 0.045);
    scope.trackGeometry(postGeo);
    scope.trackGeometry(railGeo);

    const fenceRuns: Array<[number, number]> = [
      [26.5, 36.0],
    ];
    for (const [x0, x1] of fenceRuns) {
      for (let x = x0; x <= x1; x += 1.8) {
        const z = route66CenterZ(x) - 1.55;
        const y = sampleWesternHeight(x, z);
        const post = new THREE.Mesh(postGeo, fenceMat);
        post.position.set(x, y + 0.25, z);
        fences.add(post);

        if (x + 1.8 <= x1) {
          const z2 = route66CenterZ(x + 1.8) - 1.55;
          const y2 = sampleWesternHeight(x + 1.8, z2);
          const yaw = Math.atan2(-(z2 - z), 1.8);
          for (const ry of [0.22, 0.42]) {
            const rail = new THREE.Mesh(railGeo, fenceMat);
            rail.position.set(x + 0.9, (y + y2) * 0.5 + ry, (z + z2) * 0.5);
            rail.rotation.y = yaw;
            fences.add(rail);
          }
        }
      }
    }
    scope.trackObject(fences, { trackMaterials: true });
    return { markings, fences };
  }

  function buildRoute66Milepost(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const group = new THREE.Group();
    const postMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#6b533b' }, scope);
    const shieldTex = createRoute66ShieldTexture(scope);
    const shieldMat = new THREE.MeshStandardMaterial({
      map: shieldTex,
      emissive: new THREE.Color('#ffeed0'),
      emissiveMap: shieldTex,
      emissiveIntensity: 0.42,
      roughness: 0.48,
    });
    scope.trackMaterial(shieldMat);

    const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.75, 0.14), postMat);
    post.position.y = 0.88;
    post.castShadow = true;
    group.add(post);

    const board = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.84, 0.08), postMat);
    board.position.set(0, 1.38, 0.06);
    board.castShadow = true;
    group.add(board);

    const front = new THREE.Mesh(new THREE.PlaneGeometry(0.78, 0.78), shieldMat);
    front.position.set(0, 1.38, 0.11);
    group.add(front);

    const back = new THREE.Mesh(new THREE.PlaneGeometry(0.78, 0.78), shieldMat);
    back.position.set(0, 1.38, 0.01);
    back.rotation.y = Math.PI;
    group.add(back);

    scope.trackObject(group, { trackMaterials: true });
    return group;
  }

  function buildAutoCampCabins(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const group = new THREE.Group();
    const cabinOffsets: Array<[number, number, number]> = [
      [-2.1, 0, 0.2],
      [0.0, 0, -0.15],
      [2.1, 0, 0.1],
      [0.8, -2.55, 0.0],
    ];
    const bulbMat = kits.materials.createEmissiveMaterial('#ffcf76', 3.4, scope);
    const wireMat = new THREE.LineBasicMaterial({ color: '#3b332c', transparent: true, opacity: 0.6 });
    scope.trackMaterial(wireMat);

    cabinOffsets.forEach(([cx, cz, ry], idx) => {
      const cab = kits.arch.createColonialHouse(
        {
          width: 1.55,
          depth: 1.65,
          height: 1.15,
          roofStyle: 'gable',
          wallSurface: 'clapboard',
          wallColor: idx % 2 === 0 ? '#dfd2bc' : '#d8c5a8',
          roofColor: '#7a4536',
          awningColor: '#4c7563',
          hasChimney: idx % 2 === 0,
          hasDormers: false,
          seed: 1926 + idx * 17,
        },
        scope
      );
      cab.position.set(cx, 0, cz);
      cab.rotation.y = ry;
      group.add(cab);
    });

    // Strung Courtyard Edison Bulbs catenary spanning the auto-camp court!
    const stringPts = [
      new THREE.Vector3(-2.6, 1.95, 1.1),
      new THREE.Vector3(-1.0, 1.72, 1.25),
      new THREE.Vector3(0.6, 1.88, 1.15),
      new THREE.Vector3(2.4, 1.74, 1.2),
    ];
    const curve = new THREE.CatmullRomCurve3(stringPts);
    const wGeo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(20));
    scope.trackGeometry(wGeo);
    group.add(new THREE.Line(wGeo, wireMat));

    for (let i = 0; i <= 10; i++) {
      const p = curve.getPoint(i / 10);
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.06, 6, 6), bulbMat);
      b.position.copy(p);
      group.add(b);
    }

    const courtPool = kits.arch.createLightPool(4.4, '#ffc66e', 0.45, scope);
    courtPool.position.set(0, 0.04, 1.15);
    group.add(courtPool);

    scope.trackObject(group, { trackMaterials: true });
    return group;
  }

  function buildRanchWindmill(scope: DisposableScope, kits: SceneKits): {
    group: THREE.Group;
    wheel: THREE.Group;
  } {
    const group = new THREE.Group();
    const woodMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#7a5a3c' }, scope);
    const metalMat = kits.materials.createResinMaterial(
      { color: '#9ca4aa', metalness: 0.6, roughness: 0.42 },
      scope
    );

    const h = 4.6;
    // 4 tapered wooden lattice legs
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.09, h, 0.09), woodMat);
        leg.position.set(sx * 0.42, h * 0.5, sz * 0.42);
        leg.rotation.z = sx * 0.12;
        leg.rotation.x = -sz * 0.12;
        leg.castShadow = true;
        group.add(leg);
      }
    }
    // Cross collars
    for (const frac of [0.28, 0.56, 0.82]) {
      const w = lerp(1.15, 0.36, frac);
      const ring = new THREE.Mesh(new THREE.BoxGeometry(w, 0.07, w), woodMat);
      ring.position.y = h * frac;
      group.add(ring);
    }

    // Tail vane + spinning 10-blade galvanized ranch turbine wheel
    const vane = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.58, 1.05), metalMat);
    vane.position.set(0, h + 0.15, -0.78);
    group.add(vane);

    const wheel = new THREE.Group();
    wheel.position.set(0, h + 0.15, 0.36);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.18, 8), metalMat);
    hub.rotation.x = Math.PI / 2;
    wheel.add(hub);

    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.86, 0.035, 6, 20), metalMat);
    wheel.add(rim);

    const bladeCount = 10;
    for (let i = 0; i < bladeCount; i++) {
      const ang = (i / bladeCount) * Math.PI * 2;
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.72, 0.03), metalMat);
      blade.position.set(Math.cos(ang) * 0.46, Math.sin(ang) * 0.46, 0);
      blade.rotation.z = ang - Math.PI / 2;
      blade.rotation.y = 0.38;
      wheel.add(blade);
    }
    group.add(wheel);

    // Corrugated desert stock water tank beside windmill
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.78, 0.52, 14), metalMat);
    tank.position.set(1.25, 0.26, 0.4);
    tank.castShadow = true;
    group.add(tank);

    group.add(kits.arch.createContactShadow(2.8, 2.2, 0.52, scope));
    scope.trackObject(group, { trackMaterials: true });
    return { group, wheel };
  }

  // --------------------------------------------------------------------------
  // Era 3 (1955) & Preserved Era 4: Googie Chrome Diner, Starlight Motel, Drive-In, Super Chief
  // --------------------------------------------------------------------------

  function buildGoogieChromeDiner(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const group = new THREE.Group();

    const chromeMat = kits.materials.createResinMaterial(
      { color: '#d7e0e8', metalness: 0.82, roughness: 0.22, dryBrushStrength: 0.14 },
      scope
    );
    const turqRoofMat = kits.materials.createResinMaterial(
      { color: '#39b6b0', roughness: 0.42, metalness: 0.18, rimStrength: 0.32 },
      scope
    );
    const coralNeonMat = kits.materials.createEmissiveMaterial('#ff5c54', 3.6, scope);
    const turqNeonMat = kits.materials.createEmissiveMaterial('#45f8ea', 3.4, scope);
    const amberInteriorMat = kits.materials.createEmissiveMaterial('#ffe4a8', 2.85, scope);
    const redStoolMat = kits.materials.createResinMaterial({ color: '#cc3530', roughness: 0.4 }, scope);

    // Base plinth
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.18, 3.0), chromeMat);
    plinth.position.y = 0.09;
    plinth.receiveShadow = true;
    group.add(plinth);

    // Glowing Black-and-White Checkerboard Interior Floor (clearly visible through panoramic glass!)
    const checkTex = createCheckerboardFloorTexture(scope);
    const checkMat = new THREE.MeshStandardMaterial({
      map: checkTex,
      emissive: new THREE.Color('#ffe2a8'),
      emissiveMap: checkTex,
      emissiveIntensity: 1.38,
      roughness: 0.28,
    });
    scope.trackMaterial(checkMat);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(4.1, 2.45), checkMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0.20, 0);
    group.add(floor);

    // Interior Diner Counter + Red Chrome Stools + Warm Backlit Kitchen Wall & Ceiling Glow
    const counter = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.54, 0.56), chromeMat);
    counter.position.set(0, 0.46, -0.35);
    group.add(counter);

    const backWall = new THREE.Mesh(new THREE.BoxGeometry(4.15, 1.58, 0.22), amberInteriorMat);
    backWall.position.set(0, 0.96, -1.16);
    group.add(backWall);

    // Warm interior ceiling soffit & Diner warm PointLight casting Edward-Hopper glow onto Route 66!
    const ceilingGlow = new THREE.Mesh(new THREE.PlaneGeometry(4.0, 2.2), amberInteriorMat);
    ceilingGlow.rotation.x = Math.PI / 2;
    ceilingGlow.position.set(0, 1.72, 0.0);
    group.add(ceilingGlow);

    const dinerLight = new THREE.PointLight('#ffd284', 1.65, 8.5, 1.8);
    dinerLight.position.set(0.35, 1.45, 0.95);
    group.add(dinerLight);

    for (let s = -2; s <= 2; s++) {
      const stool = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.08, 10), redStoolMat);
      stool.position.set(s * 0.58, 0.42, 0.16);
      group.add(stool);
    }

    // Polished stainless chrome lower wainscoting wrapping panoramic glass bays
    const frontSkirt = new THREE.Mesh(new THREE.BoxGeometry(4.25, 0.54, 0.14), chromeMat);
    frontSkirt.position.set(0, 0.45, 1.24);
    group.add(frontSkirt);
    for (const sx of [-2.12, 2.12]) {
      const sideSkirt = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.54, 2.54), chromeMat);
      sideSkirt.position.set(sx, 0.45, 0);
      group.add(sideSkirt);
    }

    // Semi-transparent panoramic angled Googie window glass + slanted chrome mullions (front + BOTH sides!)
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: '#bfe8f2',
      transparent: true,
      opacity: 0.26,
      roughness: 0.12,
      metalness: 0.14,
      side: THREE.DoubleSide,
    });
    scope.trackMaterial(glassMat);

    const frontGlass = new THREE.Mesh(new THREE.PlaneGeometry(4.15, 1.05), glassMat);
    frontGlass.position.set(0, 1.24, 1.32);
    frontGlass.rotation.x = -0.14;
    group.add(frontGlass);

    for (let m = -2; m <= 2; m++) {
      const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.15, 0.07), chromeMat);
      mullion.position.set(m * 1.02, 1.24, 1.32);
      mullion.rotation.x = -0.14;
      group.add(mullion);
    }

    // Side panoramic wrap-around windows + chrome mullions facing east & west
    for (const side of [-1, 1]) {
      const sideGlass = new THREE.Mesh(new THREE.PlaneGeometry(2.42, 1.04), glassMat);
      sideGlass.position.set(side * 2.18, 1.24, 0.04);
      sideGlass.rotation.y = side * (Math.PI / 2);
      group.add(sideGlass);
      for (const mz of [-0.82, 0.05, 0.92]) {
        const sMul = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.12, 0.06), chromeMat);
        sMul.position.set(side * 2.18, 1.24, mz);
        group.add(sMul);
      }
      // Side coral chrome beltline neon accent strip
      const sideNeon = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.065, 2.52), coralNeonMat);
      sideNeon.position.set(side * 2.22, 0.72, 0.04);
      group.add(sideNeon);
    }

    // Dramatic Cantilevered Upswept Googie Boomerang Roof!
    const roofShape = new THREE.Shape();
    roofShape.moveTo(-2.75, 0.0);
    roofShape.lineTo(0.0, 0.62);
    roofShape.lineTo(2.75, 0.0);
    roofShape.lineTo(2.4, -0.32);
    roofShape.lineTo(0.0, 0.18);
    roofShape.lineTo(-2.4, -0.32);
    roofShape.closePath();

    const roofGeo = new THREE.ExtrudeGeometry(roofShape, {
      depth: 3.65,
      bevelEnabled: true,
      bevelSize: 0.05,
      bevelThickness: 0.05,
      bevelSegments: 2,
    });
    roofGeo.translate(0, 1.76, -1.55);
    const roofMesh = new THREE.Mesh(roofGeo, turqRoofMat);
    roofMesh.rotation.x = -0.09; // dramatic jet-age upward tilt toward Route 66!
    roofMesh.castShadow = true;
    group.add(roofMesh);

    // Glowing Turquoise & Coral Neon Roofline Tubes (front + east/west boomerang edges)
    const neonFront = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.085, 0.085), turqNeonMat);
    neonFront.position.set(0, 2.02, 2.16);
    group.add(neonFront);

    for (const side of [-1, 1]) {
      const roofSideNeon = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.075, 3.65), turqNeonMat);
      roofSideNeon.position.set(side * 2.74, 1.76, 0.26);
      roofSideNeon.rotation.x = -0.09;
      group.add(roofSideNeon);
    }

    const neonMid = new THREE.Mesh(new THREE.BoxGeometry(4.35, 0.07, 0.07), coralNeonMat);
    neonMid.position.set(0, 0.72, 1.33);
    group.add(neonMid);

    // Rooftop Glowing `DINER` Retro Neon Sign (CanvasTexture + Crisp HDR Emissive — legible without bloom wash!)
    const { map: dinerMap, emissiveMap: dinerEm } = createDinerSignTextures(scope);
    const signMat = new THREE.MeshStandardMaterial({
      map: dinerMap,
      emissive: new THREE.Color('#ffffff'),
      emissiveMap: dinerEm,
      emissiveIntensity: 1.95,
      roughness: 0.28,
    });
    scope.trackMaterial(signMat);

    const signBox = new THREE.Mesh(new THREE.BoxGeometry(3.35, 1.08, 0.26), chromeMat);
    signBox.position.set(0, 2.94, 0.62);
    signBox.castShadow = true;
    group.add(signBox);

    const signFront = new THREE.Mesh(new THREE.PlaneGeometry(3.25, 0.98), signMat);
    signFront.position.set(0, 2.94, 0.76);
    group.add(signFront);

    const signBack = new THREE.Mesh(new THREE.PlaneGeometry(3.25, 0.98), signMat);
    signBack.position.set(0, 2.94, 0.48);
    signBack.rotation.y = Math.PI;
    group.add(signBack);

    // Twin Googie steel V-struts supporting rooftop sign
    for (const sx of [-1.05, 1.05]) {
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.96, 6), chromeMat);
      strut.position.set(sx, 2.28, 0.62);
      strut.rotation.z = sx > 0 ? -0.2 : 0.2;
      group.add(strut);
    }

    // Restrained diner neon ground spill pools (crisp color bounce without cyan/coral puddle blowout)
    const coralPool = kits.arch.createLightPool(2.8, '#ff7d6b', 0.26, scope);
    coralPool.position.set(-0.6, 0.05, 1.8);
    group.add(coralPool);

    const turqPool = kits.arch.createLightPool(2.5, '#46e8dc', 0.22, scope);
    turqPool.position.set(1.15, 0.05, 1.75);
    group.add(turqPool);

    group.add(kits.arch.createContactShadow(5.2, 3.8, 0.64, scope));
    scope.trackObject(group, { trackMaterials: true });
    return group;
  }

  function buildStarlightMotelComplex(scope: DisposableScope, kits: SceneKits): {
    marquee: THREE.Group;
    motel: THREE.Group;
    signMat: THREE.MeshStandardMaterial;
  } {
    // 1. Towering Retro Googie `STARLIGHT MOTEL` Neon Pylon Marquee
    const marquee = new THREE.Group();
    const steelMat = kits.materials.createResinMaterial(
      { color: '#c4cdd6', metalness: 0.76, roughness: 0.28 },
      scope
    );
    const turqNeon = kits.materials.createEmissiveMaterial('#46faec', 3.55, scope);
    const coralNeon = kits.materials.createEmissiveMaterial('#ff645c', 3.6, scope);
    const goldNeon = kits.materials.createEmissiveMaterial('#ffdc72', 3.7, scope);

    // Swept boomerang pylon legs
    const mainPole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.14, 5.4, 8), steelMat);
    mainPole.position.y = 2.7;
    mainPole.castShadow = true;
    marquee.add(mainPole);

    const finPole = new THREE.Mesh(new THREE.BoxGeometry(0.14, 4.5, 0.48), steelMat);
    finPole.position.set(-0.72, 2.25, 0);
    finPole.rotation.z = -0.11;
    marquee.add(finPole);

    const { map, emissiveMap } = createStarlightMotelTextures(scope);
    const signMat = new THREE.MeshStandardMaterial({
      map,
      emissive: new THREE.Color('#ffffff'),
      emissiveMap,
      emissiveIntensity: 1.95,
      roughness: 0.28,
    });
    scope.trackMaterial(signMat);

    const cabinet = new THREE.Mesh(new THREE.BoxGeometry(1.92, 3.48, 0.30), steelMat);
    cabinet.position.set(0.16, 3.32, 0);
    cabinet.castShadow = true;
    marquee.add(cabinet);

    const faceF = new THREE.Mesh(new THREE.PlaneGeometry(1.82, 3.36), signMat);
    faceF.position.set(0.16, 3.32, 0.16);
    marquee.add(faceF);

    const faceB = new THREE.Mesh(new THREE.PlaneGeometry(1.82, 3.36), signMat);
    faceB.position.set(0.16, 3.32, -0.16);
    faceB.rotation.y = Math.PI;
    marquee.add(faceB);

    // 3D extruded turquoise & coral edge neon bars framing marquee cabinet sides
    for (const sx of [-0.82, 1.14]) {
      const sideBar = new THREE.Mesh(new THREE.BoxGeometry(0.06, 3.44, 0.08), turqNeon);
      sideBar.position.set(sx, 3.32, 0);
      marquee.add(sideBar);
    }
    const topCoralBar = new THREE.Mesh(new THREE.BoxGeometry(2.02, 0.07, 0.34), coralNeon);
    topCoralBar.position.set(0.16, 5.08, 0);
    marquee.add(topCoralBar);

    // 3D Sputnik Starburst pinnacle atop marquee
    for (let i = 0; i < 6; i++) {
      const spike = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.02, 5), goldNeon);
      spike.position.set(0.16, 5.52, 0);
      spike.rotation.z = (i / 6) * Math.PI;
      spike.rotation.y = (i % 2) * 0.6;
      marquee.add(spike);
    }

    // Restrained turquoise twilight neon bounce around the Starlight Motel pylon
    const pylonLight = new THREE.PointLight('#52f2e8', 1.45, 8.2, 1.85);
    pylonLight.position.set(0.25, 3.5, 0.85);
    marquee.add(pylonLight);

    const pylonPool = kits.arch.createLightPool(2.6, '#54f0e6', 0.24, scope);
    marquee.add(pylonPool);
    scope.trackObject(marquee, { trackMaterials: true });

    // 2. Neon-Trimmed L-Shaped 1955 Motor Court
    const motel = new THREE.Group();
    const stuccoMat = kits.materials.createSurfaceMaterial('limestone', { color: '#f0dec8' }, scope);
    const roofMat = kits.materials.createResinMaterial({ color: '#395a66', roughness: 0.72 }, scope);
    const winMat = kits.materials.createWindowMaterial('deco', '#ffe9c0', 2.75, scope);

    // Main wing (5 motor rooms)
    const wingA = new THREE.Mesh(new THREE.BoxGeometry(5.8, 1.65, 2.0), stuccoMat);
    wingA.position.set(0, 0.82, -0.8);
    wingA.castShadow = true;
    wingA.receiveShadow = true;
    motel.add(wingA);

    const overhangA = new THREE.Mesh(new THREE.BoxGeometry(6.1, 0.18, 2.85), roofMat);
    overhangA.position.set(0, 1.72, -0.45);
    overhangA.castShadow = true;
    motel.add(overhangA);

    const neonTubeA = new THREE.Mesh(new THREE.BoxGeometry(6.18, 0.08, 0.08), turqNeon);
    neonTubeA.position.set(0, 1.72, 0.99);
    motel.add(neonTubeA);

    // Glowing motel room bays + turquoise doors + warm golden doorway sconces
    const sconceMat = kits.materials.createEmissiveMaterial('#ffdd96', 3.3, scope);
    for (let r = 0; r < 4; r++) {
      const rx = (r / 3 - 0.5) * 4.4;
      const win = new THREE.Mesh(new THREE.PlaneGeometry(0.76, 0.65), winMat);
      win.position.set(rx - 0.18, 0.92, 0.21);
      motel.add(win);

      const door = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.05, 0.08), roofMat);
      door.position.set(rx + 0.42, 0.54, 0.20);
      motel.add(door);

      const sconce = new THREE.Mesh(new THREE.SphereGeometry(0.065, 6, 6), sconceMat);
      sconce.position.set(rx + 0.42, 1.22, 0.28);
      motel.add(sconce);

      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.65, 6), steelMat);
      post.position.set(rx - 0.52, 0.82, 0.88);
      motel.add(post);
    }

    // L-Return Office Wing on the right + coral rooftop neon bar
    const wingB = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.65, 3.2), stuccoMat);
    wingB.position.set(2.15, 0.82, 1.5);
    wingB.castShadow = true;
    motel.add(wingB);

    const officeWin = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.72), winMat);
    officeWin.position.set(2.15, 0.94, 3.12);
    motel.add(officeWin);

    const overhangB = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.18, 3.45), roofMat);
    overhangB.position.set(1.95, 1.72, 1.5);
    motel.add(overhangB);

    const neonTubeB = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 3.52), coralNeon);
    neonTubeB.position.set(0.76, 1.72, 1.5);
    motel.add(neonTubeB);

    const neonTubeBFront = new THREE.Mesh(new THREE.BoxGeometry(2.38, 0.08, 0.08), coralNeon);
    neonTubeBFront.position.set(1.95, 1.72, 3.24);
    motel.add(neonTubeBFront);

    // Two parked 1955 pastel cruisers in the motel court
    const parkedColors = ['#e87b88', '#f2da8d'];
    parkedColors.forEach((col, i) => {
      const car = kits.arch.createMiniatureVehicle('streamliner_car', col, scope);
      car.position.set(-1.35 + i * 1.45, 0.02, 1.75);
      car.rotation.y = Math.PI + (i === 0 ? 0.08 : -0.05);
      motel.add(car);
    });

    // Underwater-lit Turquoise Courtyard Swimming Pool + White Concrete Coping (restrained nocturnal glow!)
    const copingMat = kits.materials.createResinMaterial({ color: '#d8d4cc', roughness: 0.72 }, scope);
    const poolWaterMat = kits.materials.createEmissiveMaterial('#26c6c4', 1.45, scope);
    const poolX = -0.65;
    const poolZ = 3.15;
    const coping = new THREE.Mesh(new THREE.BoxGeometry(2.92, 0.10, 1.82), copingMat);
    coping.position.set(poolX, 0.05, poolZ);
    coping.receiveShadow = true;
    motel.add(coping);

    const poolWater = new THREE.Mesh(new THREE.PlaneGeometry(2.58, 1.48), poolWaterMat);
    poolWater.rotation.x = -Math.PI / 2;
    poolWater.position.set(poolX, 0.112, poolZ);
    motel.add(poolWater);

    const swimGlow = kits.arch.createLightPool(2.4, '#38ded8', 0.22, scope);
    swimGlow.position.set(poolX, 0.04, poolZ);
    motel.add(swimGlow);

    // Warm lit carport bay soffit lamps along motel overhang
    const carportLampMat = kits.materials.createEmissiveMaterial('#ffe2a4', 3.1, scope);
    for (let c = 0; c < 4; c++) {
      const lx = (c / 3 - 0.5) * 4.4;
      const soffitBulb = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.04, 0.14), carportLampMat);
      soffitBulb.position.set(lx, 1.61, 0.62);
      motel.add(soffitBulb);
    }

    // 3 Iconic 1950 Holbrook Wigwam Motel White Concrete Teepees with Painted Red Zig-Zag Band & Warm Doorway Lanterns!
    const wigwamTex = createWigwamTexture(scope);
    const teepeeWhite = kits.materials.createResinMaterial(
      { color: '#ffffff', roughness: 0.80, rimStrength: 0.12, dryBrushStrength: 0.06 },
      scope
    );
    teepeeWhite.map = wigwamTex;
    const poleMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#78593c' }, scope);
    const brassBracketMat = kits.materials.createBrassMaterial(scope);
    const teepeeDoorGlow = kits.materials.createEmissiveMaterial('#ffdf96', 3.15, scope);
    const lanternGlobeMat = kits.materials.createEmissiveMaterial('#ffc866', 4.0, scope);

    const wigwamCoords: Array<[number, number, number]> = [
      [-1.95, -2.80, 0.36],
      [0.18, -2.95, 0.18],
      [2.20, -2.55, -0.08],
    ];
    for (const [tx, tz, tryaw] of wigwamCoords) {
      const teepee = new THREE.Group();
      teepee.position.set(tx, 0, tz);
      teepee.rotation.y = tryaw;

      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.90, 2.22, 16), teepeeWhite);
      cone.position.y = 1.11;
      cone.castShadow = true;
      cone.receiveShadow = true;
      teepee.add(cone);

      // Warm illuminated arched teepee entrance frame facing courtyard + twilight road
      const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.64, 0.14), poleMat);
      doorFrame.position.set(0, 0.32, 0.75);
      teepee.add(doorFrame);

      const door = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.56, 0.16), teepeeDoorGlow);
      door.position.set(0, 0.31, 0.77);
      teepee.add(door);

      // Warm hanging Southwest brass doorway lantern right beside each Wigwam entrance!
      const lanternArm = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 0.16), brassBracketMat);
      lanternArm.position.set(0.24, 0.66, 0.78);
      teepee.add(lanternArm);
      const lanternCap = new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.05, 8), brassBracketMat);
      lanternCap.position.set(0.24, 0.64, 0.85);
      teepee.add(lanternCap);
      const lanternGlobe = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), lanternGlobeMat);
      lanternGlobe.position.set(0.24, 0.57, 0.85);
      teepee.add(lanternGlobe);

      // Crossed lodgepole tips protruding from cone apex
      for (let p = 0; p < 3; p++) {
        const ang = (p / 3) * Math.PI * 2;
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.44, 5), poleMat);
        pole.position.set(Math.cos(ang) * 0.05, 2.28, Math.sin(ang) * 0.05);
        pole.rotation.z = Math.cos(ang) * 0.24;
        pole.rotation.x = Math.sin(ang) * 0.24;
        teepee.add(pole);
      }

      const tPool = kits.arch.createLightPool(2.25, '#ffca72', 0.64, scope);
      tPool.position.set(0.06, 0.04, 0.94);
      teepee.add(tPool);
      motel.add(teepee);
    }

    // Shared warm amber doorway lantern glow illuminating the 3 Holbrook Wigwam teepees against the twilight mesa!
    const wigwamLight = new THREE.PointLight('#ffc46e', 1.85, 8.2, 1.75);
    wigwamLight.position.set(0.25, 1.35, -1.65);
    motel.add(wigwamLight);

    const courtPool = kits.arch.createLightPool(3.2, '#ff9878', 0.24, scope);
    courtPool.position.set(-0.2, 0.04, 1.55);
    motel.add(courtPool);

    motel.add(kits.arch.createContactShadow(7.6, 7.4, 0.58, scope));
    scope.trackObject(motel, { trackMaterials: true });
    return { marquee, motel, signMat };
  }

  function buildMesaDriveInCinema(scope: DisposableScope, kits: SceneKits): {
    group: THREE.Group;
    movieUniforms: Record<string, THREE.IUniform>;
    beam: THREE.Mesh;
  } {
    const group = new THREE.Group();
    const towerMat = kits.materials.createSurfaceMaterial('clapboard', { color: '#d8c9b0' }, scope);
    const trussWoodMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#6b4d34' }, scope);
    const frameMat = kits.materials.createResinMaterial({ color: '#394652', roughness: 0.65 }, scope);
    const neonTrimMat = kits.materials.createEmissiveMaterial('#ff6d64', 3.45, scope);
    const turqNeonMat = kits.materials.createEmissiveMaterial('#48faf0', 3.25, scope);
    const marqueeBulbMat = kits.materials.createEmissiveMaterial('#ffe594', 3.6, scope);
    const steelMat = kits.materials.createResinMaterial({ color: '#a5aeb6', metalness: 0.72, roughness: 0.34 }, scope);
    const gravelMat = kits.materials.createResinMaterial({ color: '#8f6c50', roughness: 0.94 }, scope);

    // Monumental Mid-Century Drive-In Screen Face + Glowing Marquee Crown + Rear A-Frame Trusses!
    const screenGroup = new THREE.Group();
    // Slender screen panel baffle (facing +X)
    const screenPanel = new THREE.Mesh(new THREE.BoxGeometry(0.26, 3.65, 6.2), towerMat);
    screenPanel.position.set(0.42, 3.22, 0);
    screenPanel.castShadow = true;
    screenPanel.receiveShadow = true;
    screenGroup.add(screenPanel);

    // Lower skirt housing & decorative neon marquee cap
    const lowerApron = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.45, 6.0), frameMat);
    lowerApron.position.set(0.32, 0.72, 0);
    screenGroup.add(lowerApron);

    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.24, 6.55), frameMat);
    cap.position.set(0.36, 5.14, 0);
    screenGroup.add(cap);

    // Glowing Mid-Century `MESA DRIVE-IN` Neon Marquee Header crowning the silver screen!
    const { map: mqMap, emissiveMap: mqEm } = createDriveInMarqueeTexture(scope);
    const mqMat = new THREE.MeshStandardMaterial({
      map: mqMap,
      emissive: new THREE.Color('#ffffff'),
      emissiveMap: mqEm,
      emissiveIntensity: 3.1,
      roughness: 0.3,
    });
    scope.trackMaterial(mqMat);

    const marqueeHeaderBox = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.92, 4.75), frameMat);
    marqueeHeaderBox.position.set(0.44, 5.70, 0);
    screenGroup.add(marqueeHeaderBox);

    const marqueeHeaderFace = new THREE.Mesh(new THREE.PlaneGeometry(4.62, 0.84), mqMat);
    marqueeHeaderFace.rotation.y = Math.PI / 2;
    marqueeHeaderFace.position.set(0.62, 5.70, 0);
    screenGroup.add(marqueeHeaderFace);

    // Coral & turquoise neon border frame outlining the glowing silver screen
    const neonBar = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.09, 6.45), neonTrimMat);
    neonBar.position.set(0.62, 5.12, 0);
    screenGroup.add(neonBar);

    const neonBottom = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.08, 6.18), turqNeonMat);
    neonBottom.position.set(0.60, 1.54, 0);
    screenGroup.add(neonBottom);

    for (const sz of [-3.12, 3.12]) {
      const vNeon = new THREE.Mesh(new THREE.BoxGeometry(0.09, 3.62, 0.09), turqNeonMat);
      vNeon.position.set(0.60, 3.33, sz);
      screenGroup.add(vNeon);
    }

    // Incandescent golden marquee bulb studs crowning the upper bezel
    for (let bz = -2.85; bz <= 2.86; bz += 0.57) {
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.055, 6, 6), marqueeBulbMat);
      bulb.position.set(0.66, 5.24, bz);
      screenGroup.add(bulb);
    }

    // Soft silver-blue moonlight projector glow bathing parked pastel cruisers & speaker posts
    const screenBounceLight = new THREE.PointLight('#bfd8ff', 3.4, 13.5, 1.6);
    screenBounceLight.position.set(2.4, 2.8, 0);
    screenGroup.add(screenBounceLight);

    // Exposed Rear A-Frame Timber/Steel Wind-Bracing Trusses behind the screen (5 bays!)
    for (let b = 0; b < 5; b++) {
      const bz = (b / 4 - 0.5) * 5.4;
      // Vertical steel/timber rear mast
      const vPost = new THREE.Mesh(new THREE.BoxGeometry(0.14, 5.05, 0.14), trussWoodMat);
      vPost.position.set(0.20, 2.52, bz);
      vPost.castShadow = true;
      screenGroup.add(vPost);

      // Sloped rear raker A-frame buttress leg extending back to concrete footing
      const raker = new THREE.Mesh(new THREE.BoxGeometry(0.13, 5.38, 0.13), trussWoodMat);
      raker.position.set(-0.78, 2.48, bz);
      raker.rotation.z = -0.36;
      raker.castShadow = true;
      screenGroup.add(raker);

      // Horizontal tie-braces & diagonal web struts inside the A-frame
      for (const ty of [1.55, 3.05, 4.35]) {
        const tieLen = lerp(1.75, 0.35, ty / 5.0);
        const tie = new THREE.Mesh(new THREE.BoxGeometry(tieLen, 0.09, 0.09), trussWoodMat);
        tie.position.set(0.20 - tieLen * 0.5, ty, bz);
        screenGroup.add(tie);
      }
    }
    // Longitudinal rear wind girts tying the 5 A-frames together
    for (const gy of [1.55, 3.05, 4.35]) {
      const gx = 0.20 - lerp(1.45, 0.35, gy / 5.0);
      const girt = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.10, 5.55), trussWoodMat);
      girt.position.set(gx, gy, 0);
      screenGroup.add(girt);
    }

    // Live Flickering Black-and-White Movie Screen Shader
    const { material: movieMat, uniforms: movieUniforms } = createDriveInMovieShaderMaterial(scope);
    const screenMesh = new THREE.Mesh(new THREE.PlaneGeometry(5.65, 3.05), movieMat);
    screenMesh.rotation.y = Math.PI / 2;
    screenMesh.position.set(0.57, 3.22, 0);
    screenGroup.add(screenMesh);

    // Screen light wash on the ground in front of the cinema
    const screenWash = kits.arch.createLightPool(6.4, '#c4dcff', 0.56, scope);
    screenWash.position.set(3.2, 0.05, 0);
    screenGroup.add(screenWash);

    group.add(screenGroup);

    // Miniature Snack Bar / Projection Booth behind parked cars + Soft Fresnel Projector Beam!
    const booth = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.3, 2.0), towerMat);
    booth.position.set(6.2, 0.65, 0);
    booth.castShadow = true;
    group.add(booth);

    const beamMat = createVolumetricBeamShaderMaterial('#cfe2ff', 0.12, scope);
    const beamGeo = new THREE.ConeGeometry(2.15, 5.4, 16, 1, true);
    beamGeo.translate(0, -2.7, 0);
    beamGeo.rotateZ(-Math.PI / 2);
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.set(5.5, 1.25, 0);
    beam.rotation.z = -0.34;
    group.add(beam);

    // Neon-Trimmed Wooden Drive-In Ticket Booth at the Entry Apron!
    const ticketGroup = new THREE.Group();
    ticketGroup.position.set(5.6, 0, 3.4);
    const tBody = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.25, 1.05), towerMat);
    tBody.position.y = 0.62;
    tBody.castShadow = true;
    ticketGroup.add(tBody);
    const tCanopy = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.14, 2.15), frameMat);
    tCanopy.position.set(0, 1.32, 0.28);
    tCanopy.rotation.x = -0.10;
    ticketGroup.add(tCanopy);
    const tNeon = new THREE.Mesh(new THREE.BoxGeometry(1.80, 0.07, 0.07), turqNeonMat);
    tNeon.position.set(0, 1.32, 1.36);
    ticketGroup.add(tNeon);
    const tCoral = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 2.16), neonTrimMat);
    tCoral.position.set(0.88, 1.32, 0.28);
    ticketGroup.add(tCoral);
    const tWinMat = kits.materials.createEmissiveMaterial('#ffe8ad', 2.85, scope);
    const tWin = new THREE.Mesh(new THREE.PlaneGeometry(0.68, 0.48), tWinMat);
    tWin.position.set(0, 0.82, 0.54);
    ticketGroup.add(tWin);
    const tPool = kits.arch.createLightPool(2.2, '#4ceee2', 0.42, scope);
    tPool.position.set(0, 0.04, 0.55);
    ticketGroup.add(tPool);
    group.add(ticketGroup);

    // Gently Banked Semicircular Gravel Parking Ramps + 7 Parked Cruisers + Twin Silver Speaker Posts!
    const carPalette = ['#56c4c8', '#ef7670', '#f4df96', '#7bc9a6', '#e688a8', '#80a8df', '#f2a46b'];
    const rows: Array<{ r: number; angles: number[] }> = [
      { r: 3.15, angles: [-0.46, 0.0, 0.46] },
      { r: 4.55, angles: [-0.52, -0.17, 0.17, 0.52] },
    ];
    let cIdx = 0;
    for (const row of rows) {
      // Gently banked gravel tire-mound arc tilting car windshields up toward screen
      const ramp = new THREE.Mesh(
        new THREE.TorusGeometry(row.r, 0.18, 6, 20, 1.25),
        gravelMat
      );
      ramp.rotation.x = Math.PI / 2;
      ramp.rotation.z = -0.625;
      ramp.scale.set(1.0, 1.0, 0.35);
      ramp.position.set(0.5, 0.04, 0);
      group.add(ramp);

      for (const ang of row.angles) {
        const cx = Math.cos(ang) * row.r + 0.5;
        const cz = Math.sin(ang) * row.r;
        const car = kits.arch.createMiniatureVehicle(
          'streamliner_car',
          carPalette[cIdx % carPalette.length],
          scope
        );
        car.position.set(cx, 0.06, cz);
        // Face screen at (0, 0, 0) in local drive-in coordinates (vehicles face local +Z)
        car.lookAt(0, 0.24, 0);
        group.add(car);

        // Speaker post with twin silver drive-in speaker heads hanging off crossbar!
        const spkX = cx;
        const spkZ = cz + 0.38;
        const spk = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.56, 5), steelMat);
        spk.position.set(spkX, 0.28, spkZ);
        group.add(spk);
        const cross = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.18), steelMat);
        cross.position.set(spkX, 0.54, spkZ);
        group.add(cross);
        for (const sz of [-0.08, 0.08]) {
          const head = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.10, 0.055), steelMat);
          head.position.set(spkX, 0.54, spkZ + sz);
          group.add(head);
        }
        cIdx++;
      }
    }

    group.add(kits.arch.createContactShadow(7.8, 7.2, 0.52, scope));
    scope.trackObject(group, { trackMaterials: true });
    return { group, movieUniforms, beam };
  }

  function buildSuperChiefStreamliner(scope: DisposableScope, kits: SceneKits): THREE.Group {
    // Iconic Santa Fe EMD F7A + F7B Warbonnet Silver & Crimson Diesel Streamliner + Pleasure-Dome!
    const train = new THREE.Group();
    const silverMat = kits.materials.createResinMaterial(
      { color: '#dde5ec', metalness: 0.85, roughness: 0.2 },
      scope
    );
    const crimsonMat = kits.materials.createResinMaterial(
      { color: '#c42e28', roughness: 0.34, metalness: 0.28 },
      scope
    );
    const darkFrameMat = kits.materials.createResinMaterial(
      { color: '#272c33', metalness: 0.65, roughness: 0.4 },
      scope
    );
    const goldMat = kits.materials.createBrassMaterial(scope);
    const winMat = kits.materials.createEmissiveMaterial('#ffe4a0', 2.2, scope);
    const domeGlassMat = kits.materials.createEmissiveMaterial('#ffdfa6', 1.45, scope);
    const headMat = kits.materials.createEmissiveMaterial('#fff4d0', 3.4, scope);

    // Lead EMD F7A Warbonnet Bulldog Nose Locomotive (+X heading)
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.25, 0.78, 0.80), silverMat);
    body.position.set(0, 0.58, 0);
    body.castShadow = true;
    train.add(body);

    const warbonnet = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.79, 0.82), crimsonMat);
    warbonnet.position.set(0.72, 0.58, 0);
    train.add(warbonnet);

    // Sculpted curved EMD bulldog nose + swept cab windshield + Mars dual headlamps
    const noseLower = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.42, 0.56, 12), crimsonMat);
    noseLower.position.set(1.26, 0.44, 0);
    noseLower.scale.set(0.85, 1.0, 0.96);
    train.add(noseLower);

    const noseDome = new THREE.Mesh(
      new THREE.SphereGeometry(0.39, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5),
      crimsonMat
    );
    noseDome.position.set(1.16, 0.72, 0);
    noseDome.scale.set(0.95, 0.72, 0.96);
    train.add(noseDome);

    const cabGlass = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.22, 0.66), darkFrameMat);
    cabGlass.position.set(1.16, 0.76, 0);
    cabGlass.rotation.z = -0.32;
    train.add(cabGlass);

    const yellowStripe = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.075, 0.84), goldMat);
    yellowStripe.position.set(0.76, 0.42, 0);
    train.add(yellowStripe);

    const lampTop = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8), headMat);
    lampTop.position.set(1.52, 0.80, 0);
    train.add(lampTop);
    const lampLow = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), headMat);
    lampLow.position.set(1.58, 0.54, 0);
    train.add(lampLow);

    // Matching cabless F7B Booster Unit directly behind F7A
    const bUnit = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.78, 0.80), silverMat);
    bUnit.position.set(-2.35, 0.58, 0);
    bUnit.castShadow = true;
    train.add(bUnit);
    const bStripe = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.14, 0.82), crimsonMat);
    bStripe.position.set(-2.35, 0.42, 0);
    train.add(bStripe);

    // 3 Fluted Stainless Budd Pullman & Framed Glass Pleasure-Dome Passenger Cars!
    for (let c = 0; c < 3; c++) {
      const cx = -4.75 - c * 2.52;
      const car = new THREE.Mesh(new THREE.BoxGeometry(2.32, 0.78, 0.80), silverMat);
      car.position.set(cx, 0.58, 0);
      car.castShadow = true;
      train.add(car);

      // Horizontal stainless steel fluting rib along lower body skirt
      const flute = new THREE.Mesh(new THREE.BoxGeometry(2.34, 0.09, 0.83), darkFrameMat);
      flute.position.set(cx, 0.34, 0);
      train.add(flute);

      const winStrip = new THREE.Mesh(new THREE.BoxGeometry(2.02, 0.20, 0.82), winMat);
      winStrip.position.set(cx, 0.68, 0);
      train.add(winStrip);

      // Middle car features authentic Framed Glass Santa Fe Pleasure-Dome roof!
      if (c === 1) {
        const domeCore = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.26, 0.62), domeGlassMat);
        domeCore.position.set(cx, 1.07, 0);
        train.add(domeCore);
        const domeCap = new THREE.Mesh(new THREE.BoxGeometry(1.22, 0.05, 0.48), silverMat);
        domeCap.position.set(cx, 1.21, 0);
        train.add(domeCap);
        // Dark aluminum dome mullion ribs framing glass bays
        for (let r = -2; r <= 2; r++) {
          const rib = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.28, 0.66), darkFrameMat);
          rib.position.set(cx + r * 0.26, 1.08, 0);
          train.add(rib);
        }
      }
    }

    scope.trackObject(train, { trackMaterials: true });
    return train;
  }

  // --------------------------------------------------------------------------
  // Era 4 (2026): Elevated Interstate Viaduct, Solar EV Supercharger,
  //               Mesa Wind Turbines, Dark-Sky Observatory & Container Train
  // --------------------------------------------------------------------------

  function buildElevatedInterstateViaduct(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const group = new THREE.Group();
    const concMat = kits.materials.createSurfaceMaterial('limestone', { color: '#6c6e72', roughness: 0.86 }, scope);
    const asphaltMat = kits.materials.createSurfaceMaterial(
      'asphalt',
      { color: '#1b1f26', roughness: 0.78, repeat: [16, 1] },
      scope
    );
    const railMat = kits.materials.createResinMaterial(
      { color: '#78828c', metalness: 0.72, roughness: 0.38 },
      scope
    );
    const whiteDashMat = kits.materials.createEmissiveMaterial('#dce6f2', 0.72, scope);
    const floodMat = kits.materials.createEmissiveMaterial('#fff2d0', 2.0, scope);

    // Sweeping 4-lane divided I-40 concrete box-girder ribbon across South foreground (stays inside plinth rim!)
    const segs = 48;
    const xStart = -36.5;
    const xEnd = 36.5;
    const deckW = 3.55;

    const spinePts: THREE.Vector3[] = [];
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const x = lerp(xStart, xEnd, u);
      spinePts.push(new THREE.Vector3(x, interstateDeckY(x), interstateCenterZ(x)));
    }

    // Build curved 4-lane divided deck, central Jersey median & outer steel W-beam guardrails
    for (let i = 0; i < segs; i++) {
      const p0 = spinePts[i];
      const p1 = spinePts[i + 1];
      const mid = p0.clone().add(p1).multiplyScalar(0.5);
      const len = p0.distanceTo(p1) + 0.08;
      const yaw = Math.atan2(-(p1.z - p0.z), p1.x - p0.x);
      const pitch = Math.atan2(p1.y - p0.y, Math.hypot(p1.x - p0.x, p1.z - p0.z));

      const segGroup = new THREE.Group();
      segGroup.position.copy(mid);
      segGroup.rotation.order = 'YXZ';
      segGroup.rotation.y = yaw;
      segGroup.rotation.z = pitch;

      const girder = new THREE.Mesh(new THREE.BoxGeometry(len, 0.46, deckW), concMat);
      girder.castShadow = true;
      girder.receiveShadow = true;
      segGroup.add(girder);

      const road = new THREE.Mesh(new THREE.BoxGeometry(len, 0.07, deckW * 0.90), asphaltMat);
      road.position.y = 0.24;
      road.receiveShadow = true;
      segGroup.add(road);

      // Raised Central Concrete Jersey Median dividing EB & WB carriageways!
      const median = new THREE.Mesh(new THREE.BoxGeometry(len, 0.28, 0.22), concMat);
      median.position.set(0, 0.36, 0);
      segGroup.add(median);

      // Outer low parapet curbs + galvanized steel W-beam guardrails along both outer edges
      for (const sz of [-deckW * 0.47, deckW * 0.47]) {
        const curb = new THREE.Mesh(new THREE.BoxGeometry(len, 0.18, 0.14), concMat);
        curb.position.set(0, 0.30, sz);
        segGroup.add(curb);

        const wBeam = new THREE.Mesh(new THREE.BoxGeometry(len, 0.11, 0.06), railMat);
        wBeam.position.set(0, 0.46, sz);
        segGroup.add(wBeam);
      }

      // Dashed white lane dividers in both eastbound & westbound carriageways
      if (i % 2 === 0) {
        for (const lz of [-0.92, 0.92]) {
          const dash = new THREE.Mesh(new THREE.BoxGeometry(len * 0.52, 0.02, 0.055), whiteDashMat);
          dash.position.set(0, 0.285, lz);
          segGroup.add(dash);
        }
      }

      group.add(segGroup);
    }

    // Galvanized Steel Overhead I-40 Highway Exit Sign Gantry (`EXIT 195 · HISTORIC ROUTE 66`)!
    const gantryX = -2.0;
    const gantryZ = interstateCenterZ(gantryX);
    const gantryY = interstateDeckY(gantryX) + 0.24;
    const gantryYaw = Math.atan2(-(interstateCenterZ(gantryX + 0.5) - gantryZ), 0.5);

    const exitGantry = new THREE.Group();
    exitGantry.position.set(gantryX, gantryY, gantryZ);
    exitGantry.rotation.y = gantryYaw;

    const gH = 2.65;
    for (const sz of [-deckW * 0.52, deckW * 0.52]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.10, gH, 8), railMat);
      leg.position.set(0, gH * 0.5, sz);
      leg.castShadow = true;
      exitGantry.add(leg);
    }
    // Overhead open truss beam spanning all 4 lanes
    for (const by of [gH - 0.18, gH + 0.12]) {
      const chord = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.08, deckW * 1.08), railMat);
      chord.position.set(0, by, 0);
      exitGantry.add(chord);
    }

    // Crisp FHWA Highway-Green Exit Sign Panel facing eastbound & westbound views!
    const { map: exitMap, emissiveMap: exitEm } = createInterstateExitGantryTexture(scope);
    const exitSignMat = new THREE.MeshStandardMaterial({
      map: exitMap,
      emissive: new THREE.Color('#ffffff'),
      emissiveMap: exitEm,
      emissiveIntensity: 1.45,
      roughness: 0.36,
    });
    scope.trackMaterial(exitSignMat);

    const signBack = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.08, 2.85), railMat);
    signBack.position.set(0, gH + 0.04, 0);
    signBack.castShadow = true;
    exitGantry.add(signBack);

    const signFaceA = new THREE.Mesh(new THREE.PlaneGeometry(2.78, 1.02), exitSignMat);
    signFaceA.rotation.y = Math.PI / 2;
    signFaceA.position.set(0.075, gH + 0.04, 0);
    exitGantry.add(signFaceA);

    const signFaceB = new THREE.Mesh(new THREE.PlaneGeometry(2.78, 1.02), exitSignMat);
    signFaceB.rotation.y = -Math.PI / 2;
    signFaceB.position.set(-0.075, gH + 0.04, 0);
    exitGantry.add(signFaceB);

    // Top gantry sign floodlight hoods
    for (const fz of [-0.85, 0.85]) {
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.06, 0.14), floodMat);
      lamp.position.set(0.22, gH + 0.62, fz);
      exitGantry.add(lamp);
    }
    group.add(exitGantry);

    // Sculpted Concrete Y-Piers & Highway Cobra Streetlamps reaching cleanly to terrain/canyon bed
    for (let x = -33.5; x <= 34.0; x += 6.8) {
      const z = interstateCenterZ(x);
      const topY = interstateDeckY(x);
      const groundY = sampleWesternHeight(x, z);
      const pierH = Math.max(0.8, topY - groundY + 0.35);

      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.48, pierH, 10), concMat);
      col.position.set(x, groundY + pierH * 0.5 - 0.2, z);
      col.castShadow = true;
      group.add(col);

      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.46, deckW * 0.86), concMat);
      cap.position.set(x, topY - 0.32, z);
      group.add(cap);

      // Sleek modern dark-sky-shielded highway cobra lamp every second pier
      if (Math.abs(Math.round(x)) % 2 === 1 && Math.abs(x) < 28) {
        const lamp = kits.arch.createStreetLamp('highway_cobra', scope);
        lamp.position.set(x, topY + 0.22, z - deckW * 0.44);
        lamp.rotation.y = -Math.PI / 2;
        lamp.scale.setScalar(0.82);
        group.add(lamp);
      }
    }

    // Integrate ArchitectureKit overpass structural piers & canyon span cleanly cradling the curved ribbon
    const canyonX = canyonCenterX(interstateCenterZ(21.4));
    const canyonDeck = kits.arch.createBridgeSpan(
      {
        style: 'overpass',
        length: 9.8,
        width: 3.15,
        deckHeight: 7.05,
        color: '#b4afa4',
      },
      scope
    );
    canyonDeck.position.set(canyonX, -3.55, interstateCenterZ(canyonX));
    canyonDeck.rotation.y = 0.042;
    canyonDeck.scale.set(1.0, 0.98, 0.92);
    group.add(canyonDeck);

    scope.trackObject(group, { trackMaterials: true });
    return group;
  }

  function buildSolarEVSupercharger(scope: DisposableScope, kits: SceneKits): {
    group: THREE.Group;
    chargeRingMat: THREE.MeshStandardMaterial;
  } {
    const group = new THREE.Group();
    const concreteMat = kits.materials.createSurfaceMaterial('limestone', { color: '#6e7278', roughness: 0.88 }, scope);
    const whiteMat = kits.materials.createResinMaterial({ color: '#dce4ec', roughness: 0.36, metalness: 0.16 }, scope);
    const steelMat = kits.materials.createResinMaterial({ color: '#3b444f', metalness: 0.72, roughness: 0.36 }, scope);
    const solarPanelMat = kits.materials.createResinMaterial(
      { color: '#17365e', metalness: 0.52, roughness: 0.22, rimStrength: 0.34 },
      scope
    );
    const cyanLedMat = kits.materials.createEmissiveMaterial('#34cde8', 2.0, scope);
    const chargeRingMat = kits.materials.createEmissiveMaterial('#3ed6ee', 1.85, scope);

    // Clean concrete EV oasis pad
    const pad = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.14, 3.6), concreteMat);
    pad.position.y = 0.07;
    pad.receiveShadow = true;
    group.add(pad);

    // Cantilevered angled Photovoltaic Solar Canopy Roof
    const canopyPivot = new THREE.Group();
    canopyPivot.position.set(0, 2.05, 0);
    canopyPivot.rotation.x = 0.14; // tilted south toward Arizona sun!

    const roofFrame = new THREE.Mesh(new THREE.BoxGeometry(5.4, 0.14, 3.15), steelMat);
    roofFrame.castShadow = true;
    canopyPivot.add(roofFrame);

    // Crisp dark-blue photovoltaic glass cell array with silver grid lines
    const pvCols = 5;
    for (let i = 0; i < pvCols; i++) {
      const px = (i / (pvCols - 1) - 0.5) * 4.2;
      const cell = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.06, 2.85), solarPanelMat);
      cell.position.set(px, 0.08, 0);
      canopyPivot.add(cell);
    }

    // Glowing Cyan-Blue LED Underside Canopy Light Strips!
    for (const sz of [-0.95, 0.95]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(4.95, 0.06, 0.12), cyanLedMat);
      strip.position.set(0, -0.09, sz);
      canopyPivot.add(strip);
    }
    group.add(canopyPivot);

    // Twin sculpted Y-pillars supporting the solar canopy
    for (const px of [-1.75, 1.75]) {
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.24, 1.98, 0.32), whiteMat);
      col.position.set(px, 1.05, -0.55);
      col.castShadow = true;
      group.add(col);
    }

    // 4 Sleek White EV Supercharger Stalls with glowing cyan status halos
    for (let s = 0; s < 4; s++) {
      const sx = (s / 3 - 0.5) * 3.85;
      const stall = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.92, 0.16), whiteMat);
      stall.position.set(sx, 0.54, -0.95);
      stall.castShadow = true;
      group.add(stall);

      const halo = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.42, 0.18), cyanLedMat);
      halo.position.set(sx, 0.62, -0.95);
      group.add(halo);
    }

    // Two modern parked Electric Sedans charging beneath the cyan solar canopy
    const evColors = ['#eef2f6', '#4a7fa8'];
    evColors.forEach((col, i) => {
      const ev = kits.arch.createMiniatureVehicle('streamliner_car', col, scope);
      ev.position.set(-1.1 + i * 2.25, 0.14, 0.45);
      ev.rotation.y = Math.PI;
      group.add(ev);
    });

    // Subtle pulsing cyan charge indicator ring around EV #1
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.03, 6, 20), chargeRingMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(-1.1, 0.17, 0.45);
    group.add(ring);

    const cyanPool = kits.arch.createLightPool(2.5, '#34cde8', 0.18, scope);
    cyanPool.position.set(0, 0.05, 0.2);
    group.add(cyanPool);

    group.add(kits.arch.createContactShadow(6.0, 4.0, 0.58, scope));
    scope.trackObject(group, { trackMaterials: true });
    return { group, chargeRingMat };
  }

  function buildMesaWindTurbine(scope: DisposableScope, kits: SceneKits): {
    group: THREE.Group;
    rotor: THREE.Group;
    beaconMat: THREE.MeshStandardMaterial;
  } {
    const group = new THREE.Group();
    const whiteMat = kits.materials.createResinMaterial(
      { color: '#eaf1f8', emissive: '#223656', emissiveIntensity: 0.42, roughness: 0.34, metalness: 0.18, rimStrength: 0.52 },
      scope
    );
    const beaconMat = kits.materials.createEmissiveMaterial('#ff453a', 3.4, scope, false);

    const towerH = 6.2;
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.24, towerH, 12), whiteMat);
    tower.position.y = towerH * 0.5;
    tower.castShadow = true;
    group.add(tower);

    const nacelle = new THREE.Mesh(new THREE.CapsuleGeometry(0.18, 0.58, 5, 8), whiteMat);
    nacelle.rotation.x = Math.PI / 2;
    nacelle.position.set(0, towerH, 0);
    nacelle.castShadow = true;
    group.add(nacelle);

    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), beaconMat);
    beacon.position.set(0, towerH + 0.26, -0.2);
    group.add(beacon);

    // 3-Blade aerodynamic wind rotor
    const rotor = new THREE.Group();
    rotor.position.set(0, towerH, 0.44);
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.42, 10), whiteMat);
    nose.rotation.x = Math.PI / 2;
    nose.position.z = 0.15;
    rotor.add(nose);

    for (let i = 0; i < 3; i++) {
      const holder = new THREE.Group();
      holder.rotation.z = (i / 3) * Math.PI * 2;
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.65, 0.045), whiteMat);
      blade.position.y = 1.38;
      blade.rotation.y = 0.24;
      blade.castShadow = true;
      holder.add(blade);
      rotor.add(holder);
    }
    group.add(rotor);

    group.add(kits.arch.createContactShadow(1.6, 1.6, 0.48, scope));
    scope.trackObject(group, { trackMaterials: true });
    return { group, rotor, beaconMat };
  }

  function buildDarkSkyObservatory(scope: DisposableScope, kits: SceneKits): {
    group: THREE.Group;
    dome: THREE.Group;
  } {
    // Authentic Flagstaff Lowell Observatory Clark Dome architecture!
    const group = new THREE.Group();
    const staveMat = kits.materials.createSurfaceMaterial('clapboard', { color: '#ece7de' }, scope);
    const domeMat = kits.materials.createResinMaterial(
      { color: '#eff4f8', roughness: 0.30, metalness: 0.28, rimStrength: 0.42 },
      scope
    );
    const steelMat = kits.materials.createResinMaterial({ color: '#5c6670', metalness: 0.7, roughness: 0.4 }, scope);
    const slitMat = kits.materials.createResinMaterial({ color: '#172230', roughness: 0.5 }, scope);
    const redDarkSkyMat = kits.materials.createEmissiveMaterial('#d83028', 2.6, scope, false);
    const amberGlowMat = kits.materials.createEmissiveMaterial('#ffbe6b', 1.9, scope);

    // Stone foundation drum + white vertical wood-stave rotunda
    const base = new THREE.Mesh(new THREE.CylinderGeometry(1.78, 1.95, 0.45, 20), staveMat);
    base.position.y = 0.22;
    group.add(base);

    const rotunda = new THREE.Mesh(new THREE.CylinderGeometry(1.58, 1.62, 1.52, 20), staveMat);
    rotunda.position.y = 0.45 + 0.76;
    rotunda.castShadow = true;
    rotunda.receiveShadow = true;
    group.add(rotunda);

    // Signature vertical white wood-stave drum ribs encircling the Clark Dome rotunda
    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2;
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.52, 0.08), staveMat);
      rib.position.set(Math.cos(ang) * 1.62, 1.21, Math.sin(ang) * 1.62);
      rib.rotation.y = -ang;
      group.add(rib);
    }

    // Exterior circular steel observation catwalk deck + handrail wrapping the cornice
    const catwalk = new THREE.Mesh(new THREE.TorusGeometry(1.82, 0.08, 6, 28), steelMat);
    catwalk.rotation.x = Math.PI / 2;
    catwalk.position.y = 1.92;
    group.add(catwalk);
    const handrail = new THREE.Mesh(new THREE.TorusGeometry(1.88, 0.025, 5, 28), steelMat);
    handrail.rotation.x = Math.PI / 2;
    handrail.position.y = 2.24;
    group.add(handrail);
    for (let i = 0; i < 10; i++) {
      const ang = (i / 10) * Math.PI * 2;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.34, 5), steelMat);
      post.position.set(Math.cos(ang) * 1.88, 2.08, Math.sin(ang) * 1.88);
      group.add(post);
    }

    // Shielded dark-sky amber research slit window + subtle red dark-sky safety beacons
    const slitWin = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.24, 0.1), amberGlowMat);
    slitWin.position.set(0, 1.05, 1.62);
    group.add(slitWin);

    for (const ang of [0.35, 2.1, 4.4]) {
      const rLight = new THREE.Mesh(new THREE.SphereGeometry(0.055, 6, 6), redDarkSkyMat);
      rLight.position.set(Math.cos(ang) * 1.86, 2.26, Math.sin(ang) * 1.86);
      group.add(rLight);
    }

    // Rotating hemispherical metallic-ribbed Clark Dome + open telescope shutter aperture
    const dome = new THREE.Group();
    dome.position.y = 1.94;
    const hemi = new THREE.Mesh(
      new THREE.SphereGeometry(1.62, 22, 14, 0, Math.PI * 2, 0, Math.PI * 0.54),
      domeMat
    );
    hemi.castShadow = true;
    dome.add(hemi);

    // Metallic meridian seam ribs arching over the dome
    for (let i = 0; i < 6; i++) {
      const seam = new THREE.Mesh(new THREE.TorusGeometry(1.635, 0.022, 5, 20, Math.PI), steelMat);
      seam.rotation.y = (i / 6) * Math.PI;
      dome.add(seam);
    }

    const shutterArch = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.38, 1.56), slitMat);
    shutterArch.position.set(0, 0.85, 0.35);
    shutterArch.rotation.x = -0.35;
    dome.add(shutterArch);

    // Subtle refractor telescope optical barrel peeking skyward
    const scopeTube = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 1.28, 10), slitMat);
    scopeTube.position.set(0, 1.15, 0.65);
    scopeTube.rotation.x = 0.58;
    dome.add(scopeTube);

    group.add(dome);

    // Adjacent small low-profile research annex with red dark-sky porch beacon
    const annex = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.92, 1.25), staveMat);
    annex.position.set(-1.95, 0.46, 0.35);
    annex.castShadow = true;
    group.add(annex);
    const doorBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.055, 6, 6), redDarkSkyMat);
    doorBeacon.position.set(-1.95, 0.72, 1.00);
    group.add(doorBeacon);

    group.add(kits.arch.createContactShadow(4.8, 4.4, 0.58, scope));
    scope.trackObject(group, { trackMaterials: true });
    return { group, dome };
  }

  function buildDoubleStackContainerTrain(scope: DisposableScope, kits: SceneKits): THREE.Group {
    // Authentic BNSF Heritage III GE ES44C4 Wide-Cab Diesel + Recessed Well-Car Double-Stack Freight!
    const train = new THREE.Group();
    const orangeMat = kits.materials.createResinMaterial({ color: '#d86628', roughness: 0.44 }, scope);
    const yellowMat = kits.materials.createResinMaterial({ color: '#f0c438', roughness: 0.42 }, scope);
    const darkMat = kits.materials.createResinMaterial({ color: '#1d2024', roughness: 0.52 }, scope);
    const wellCarMat = kits.materials.createResinMaterial({ color: '#b88c2e', roughness: 0.56 }, scope);
    const headMat = kits.materials.createEmissiveMaterial('#ffffff', 3.4, scope);

    // Stepped Low-Hood GE ES44C4 Wide-Cab Locomotive (+X heading)
    const frame = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.22, 0.86), darkMat);
    frame.position.set(0, 0.26, 0);
    train.add(frame);

    // Rear long engine hood + radiator wings
    const longHood = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.68, 0.72), orangeMat);
    longHood.position.set(-0.42, 0.68, 0);
    longHood.castShadow = true;
    train.add(longHood);
    const radWing = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.22, 0.84), darkMat);
    radWing.position.set(-0.88, 0.92, 0);
    train.add(radWing);

    // Wide-cab crew compartment + sloped windshield + stepped short low nose!
    const wideCab = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.72, 0.84), orangeMat);
    wideCab.position.set(0.66, 0.70, 0);
    wideCab.castShadow = true;
    train.add(wideCab);
    const lowNose = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.44, 0.82), orangeMat);
    lowNose.position.set(1.12, 0.56, 0);
    train.add(lowNose);
    const windshield = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.22, 0.74), darkMat);
    windshield.position.set(0.95, 0.86, 0);
    windshield.rotation.z = -0.28;
    train.add(windshield);

    // BNSF Heritage III black & yellow swoop stripes along locomotive sides
    const blackBand = new THREE.Mesh(new THREE.BoxGeometry(2.58, 0.14, 0.85), darkMat);
    blackBand.position.set(0.02, 0.40, 0);
    train.add(blackBand);
    const yellowSwoop = new THREE.Mesh(new THREE.BoxGeometry(2.60, 0.075, 0.86), yellowMat);
    yellowSwoop.position.set(0.02, 0.50, 0);
    train.add(yellowSwoop);

    // Twin ditch lights + cab headlight
    const hl = new THREE.Mesh(new THREE.SphereGeometry(0.085, 8, 8), headMat);
    hl.position.set(1.36, 0.64, 0);
    train.add(hl);
    for (const dz of [-0.26, 0.26]) {
      const ditch = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 6), headMat);
      ditch.position.set(1.34, 0.34, dz);
      train.add(ditch);
    }

    // 4 Recessed Well-Cars cradling colorful double-stacked intermodal shipping containers!
    const palette = ['#2a6592', '#b83c32', '#2d7a5e', '#d69736', '#4c5978', '#c85838'];
    for (let c = 0; c < 4; c++) {
      const cx = -2.85 - c * 2.58;
      // Recessed well-car belly + raised end bulkheads + side steel sill girders
      const belly = new THREE.Mesh(new THREE.BoxGeometry(2.22, 0.10, 0.78), darkMat);
      belly.position.set(cx, 0.18, 0);
      train.add(belly);
      for (const sz of [-0.41, 0.41]) {
        const sill = new THREE.Mesh(new THREE.BoxGeometry(2.38, 0.24, 0.05), wellCarMat);
        sill.position.set(cx, 0.28, sz);
        train.add(sill);
      }
      for (const ex of [-1.18, 1.18]) {
        const endDeck = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.32, 0.84), wellCarMat);
        endDeck.position.set(cx + ex, 0.32, 0);
        train.add(endDeck);
      }

      const botMat = kits.materials.createResinMaterial({ color: palette[(c * 2) % palette.length], roughness: 0.64 }, scope);
      const topMat = kits.materials.createResinMaterial({ color: palette[(c * 2 + 1) % palette.length], roughness: 0.64 }, scope);

      const botBox = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.50, 0.74), botMat);
      botBox.position.set(cx, 0.49, 0);
      botBox.castShadow = true;
      train.add(botBox);

      const topBox = new THREE.Mesh(new THREE.BoxGeometry(2.16, 0.52, 0.76), topMat);
      topBox.position.set(cx, 1.02, 0);
      topBox.castShadow = true;
      train.add(topBox);
    }

    scope.trackObject(train, { trackMaterials: true });
    return train;
  }

  function buildEnhancedCruiser(
    color: string,
    hasLightTrails: boolean,
    isTruck: boolean,
    scope: DisposableScope,
    kits: SceneKits
  ): THREE.Group {
    const car = isTruck
      ? kits.arch.createMiniatureVehicle('bus', color, scope)
      : kits.arch.createMiniatureVehicle('streamliner_car', color, scope);

    if (!hasLightTrails && !isTruck) {
      // Iconic 1955 chrome rear tailfins!
      const chromeMat = kits.materials.createResinMaterial(
        { color: '#e0e6ec', metalness: 0.84, roughness: 0.22 },
        scope
      );
      for (const sx of [-0.18, 0.18]) {
        const fin = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.14, 0.34), chromeMat);
        fin.position.set(sx, 0.36, -0.32);
        fin.rotation.x = 0.24;
        car.add(fin);
      }
    }

    if (hasLightTrails) {
      // Crisp white/cyan headlamp & ruby taillight Interstate light trails (Era 4!)
      const headTrailMat = new THREE.MeshBasicMaterial({
        color: isTruck ? '#9eeeff' : '#e8f7ff',
        transparent: true,
        opacity: 0.65,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const tailTrailMat = new THREE.MeshBasicMaterial({
        color: '#ff4842',
        transparent: true,
        opacity: 0.62,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      scope.trackMaterial(headTrailMat);
      scope.trackMaterial(tailTrailMat);

      const zFront = isTruck ? 0.8 : 0.45;
      const zBack = isTruck ? -0.8 : -0.45;
      const trailLen = isTruck ? 2.4 : 1.75;
      for (const sx of [-0.14, 0.14]) {
        const ht = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.035, trailLen * 0.72), headTrailMat);
        ht.position.set(sx, 0.18, zFront + trailLen * 0.36);
        car.add(ht);

        const tt = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.035, trailLen), tailTrailMat);
        tt.position.set(sx, 0.18, zBack - trailLen * 0.5);
        car.add(tt);
      }
    }

    scope.trackObject(car, { trackMaterials: true });
    return car;
  }

  function buildMilkyWayWagonWheelConstellation(
    scope: DisposableScope,
    kits: SceneKits
  ): DroneConstellationHandle {
    const pts: Array<{ x: number; y: number; z: number; colorHex?: string }> = [];
    const rng = createSeededRng(202666);

    // 1. Starlight Conestoga Covered-Wagon Wheel callback to 1848 (hovering majestically over the Northern Red-Rock Mesas!)
    const cx = -13.0;
    const cy = 20.4;
    const cz = -26.5;
    const wheelR = 4.6;

    // Outer wooden-wagon rim (28 glowing golden-amber stars)
    for (let i = 0; i < 28; i++) {
      const ang = (i / 28) * Math.PI * 2;
      pts.push({
        x: cx + Math.cos(ang) * wheelR,
        y: cy + Math.sin(ang) * wheelR * 0.88,
        z: cz + Math.cos(ang) * 0.9,
        colorHex: i % 4 === 0 ? '#fff2c8' : '#ffd178',
      });
    }
    // Inner wheel hub (6 bright champagne stars)
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      pts.push({
        x: cx + Math.cos(ang) * 0.65,
        y: cy + Math.sin(ang) * 0.65,
        z: cz,
        colorHex: '#fff5d8',
      });
    }
    // 8 Radiant wagon spokes
    for (let s = 0; s < 8; s++) {
      const ang = (s / 8) * Math.PI * 2;
      for (let k = 1; k <= 3; k++) {
        const r = (k / 4) * wheelR;
        pts.push({
          x: cx + Math.cos(ang) * r,
          y: cy + Math.sin(ang) * r * 0.88,
          z: cz + Math.cos(ang) * (r / wheelR) * 0.9,
          colorHex: '#ffbe66',
        });
      }
    }

    // 2. Sweeping Diagonal Milky Way Dark-Sky Starband framing the Wagon Wheel!
    for (let i = 0; i < 96; i++) {
      const u = i / 95 - 0.5;
      const spread = (rng() - 0.5) * 4.8;
      const sx = -9.0 + u * 42.0 + (rng() - 0.5) * 1.8;
      const sy = 18.2 + u * 8.6 + spread * 0.65;
      const sz = -28.5 - u * 5.2 + (rng() - 0.5) * 3.8;
      const roll = rng();
      const colorHex = roll > 0.62 ? '#98cfff' : roll > 0.28 ? '#e8f0ff' : '#ffe1a6';
      pts.push({ x: sx, y: sy, z: sz, colorHex });
    }

    return kits.arch.createDroneConstellation(pts, scope);
  }

  // --------------------------------------------------------------------------
  // Helper: Build Small Stone-Arch Highway Bridge for Historic Route 66 over Canyon Diablo
  // --------------------------------------------------------------------------

  function buildRoute66ArroyoBridge(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const group = new THREE.Group();
    const stoneMat = kits.materials.createSurfaceMaterial('red_sandstone', { color: '#b87654' }, scope);
    const roadMat = kits.materials.createSurfaceMaterial('asphalt', { color: '#45484e' }, scope);

    const zBridge = route66CenterZ(canyonCenterX(-4.0));
    const xBridge = canyonCenterX(zBridge);
    const span = 10.4;
    const deckY = 0.44;

    const deck = new THREE.Mesh(new THREE.BoxGeometry(span, 0.28, 2.2), roadMat);
    deck.position.y = deckY;
    deck.castShadow = true;
    deck.receiveShadow = true;
    group.add(deck);

    // Twin stone parapet walls + arched masonry piers
    for (const sz of [-1.04, 1.04]) {
      const parapet = new THREE.Mesh(new THREE.BoxGeometry(span, 0.44, 0.18), stoneMat);
      parapet.position.set(0, deckY + 0.24, sz);
      parapet.castShadow = true;
      group.add(parapet);
    }

    for (const px of [-3.9, 0, 3.9]) {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(0.88, 3.4, 2.1), stoneMat);
      pier.position.set(px, deckY - 1.7, 0);
      pier.castShadow = true;
      group.add(pier);
    }

    // Weathered timber highway guardposts framing both bridge approaches
    const postMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#efe5d2' }, scope);
    for (const ex of [-5.5, -6.1, 5.5, 6.1]) {
      for (const sz of [-1.14, 1.14]) {
        const gp = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.52, 0.11), postMat);
        gp.position.set(ex, deckY + 0.18, sz);
        group.add(gp);
      }
    }

    group.position.set(xBridge, 0, zBridge);
    group.rotation.y = -0.032;
    scope.trackObject(group, { trackMaterials: true });
    return group;
  }

  // --------------------------------------------------------------------------
  // Helper: Animate Pooled Steam Puffs on a Moving Train
  // --------------------------------------------------------------------------

  function updateSteamPuffs(
    puffs: SteamPuffPool,
    wallTime: number,
    stackOffsetX: number,
    stackY: number
  ): void {
    const posAttr = puffs.points.geometry.attributes.position as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    for (let i = 0; i < puffs.count; i++) {
      const phase = (wallTime * 0.52 * puffs.seeds[i * 3 + 1] + puffs.seeds[i * 3]) % 1.0;
      const swirl = puffs.seeds[i * 3 + 2];
      // Trails backward (-X) and curls upward in buoyant desert breeze
      arr[i * 3] = stackOffsetX - phase * 4.8 + Math.sin(phase * 7.0 + swirl) * 0.22;
      arr[i * 3 + 1] = stackY + Math.pow(phase, 0.78) * 2.6 + Math.cos(phase * 5.0 + swirl) * 0.12;
      arr[i * 3 + 2] = Math.sin(phase * 6.0 + swirl) * 0.34 * phase;
    }
    posAttr.needsUpdate = true;
  }

  // --------------------------------------------------------------------------
  // Helper: Split OSM Road & Rail Polylines Cleanly Around Canyon Diablo Chasm
  // --------------------------------------------------------------------------

  function clipRoadsForCanyonAndBypass(roads: RealRoadSegment[]): RealRoadSegment[] {
    const out: RealRoadSegment[] = [];
    for (let i = 0; i < roads.length; i++) {
      const seg = roads[i];
      if (seg.pts.length < 2) continue;
      // Omit far-south OSM I-40 highway stubs (z > 26.5) — replaced by our sculpted 4-lane Elevated I-40 Viaduct at z ≈ 23.0
      if (seg.kind === 'highway') {
        const avgZ = seg.pts.reduce((acc, p) => acc + p[1], 0) / seg.pts.length;
        if (avgZ > 26.0) continue;
      }

      // Split each polyline cleanly whenever it crosses the Canyon Diablo gorge (|x - canyonCenterX(z)| < 4.55)
      let currentRun: Array<[number, number]> = [];
      const flushRun = () => {
        if (currentRun.length >= 2) {
          out.push({ ...seg, pts: currentRun });
        }
        currentRun = [];
      };

      const isInGorge = (x: number, z: number) => Math.abs(x - canyonCenterX(z)) < 4.55;

      for (let k = 0; k < seg.pts.length - 1; k++) {
        const p0 = seg.pts[k];
        const p1 = seg.pts[k + 1];
        const in0 = isInGorge(p0[0], p0[1]);
        const in1 = isInGorge(p1[0], p1[1]);

        if (!in0 && !in1) {
          // Check if a long segment jumps completely across Canyon Diablo (e.g. East Santa Fe Ave or BNSF mainline)
          const midX = (p0[0] + p1[0]) * 0.5;
          const midZ = (p0[1] + p1[1]) * 0.5;
          const cMid = canyonCenterX(midZ);
          const minX = Math.min(p0[0], p1[0]);
          const maxX = Math.max(p0[0], p1[0]);
          if (minX < cMid - 4.55 && maxX > cMid + 4.55) {
            const dx = p1[0] - p0[0];
            const dz = p1[1] - p0[1];
            const leftX = cMid - 4.65;
            const rightX = cMid + 4.65;
            const tL = (leftX - p0[0]) / dx;
            const tR = (rightX - p0[0]) / dx;
            const pL: [number, number] = [leftX, p0[1] + dz * tL];
            const pR: [number, number] = [rightX, p0[1] + dz * tR];
            if (dx > 0) {
              if (currentRun.length === 0) currentRun.push(p0);
              currentRun.push(pL);
              flushRun();
              currentRun.push(pR, p1);
            } else {
              if (currentRun.length === 0) currentRun.push(p0);
              currentRun.push(pR);
              flushRun();
              currentRun.push(pL, p1);
            }
          } else {
            if (currentRun.length === 0) currentRun.push(p0);
            currentRun.push(p1);
          }
        } else if (!in0 && in1) {
          const cZ = canyonCenterX(p0[1]);
          const rimX = p0[0] < cZ ? cZ - 4.65 : cZ + 4.65;
          const t = Math.max(0, Math.min(1, (rimX - p0[0]) / (p1[0] - p0[0] || 1e-6)));
          const rimPt: [number, number] = [rimX, lerp(p0[1], p1[1], t)];
          if (currentRun.length === 0) currentRun.push(p0);
          currentRun.push(rimPt);
          flushRun();
        } else if (in0 && !in1) {
          const cZ = canyonCenterX(p1[1]);
          const rimX = p1[0] < cZ ? cZ - 4.65 : cZ + 4.65;
          const t = Math.max(0, Math.min(1, (rimX - p0[0]) / (p1[0] - p0[0] || 1e-6)));
          const rimPt: [number, number] = [rimX, lerp(p0[1], p1[1], t)];
          flushRun();
          currentRun.push(rimPt, p1);
        } else {
          flushRun();
        }
      }
      flushRun();
    }
    return out;
  }

  // --------------------------------------------------------------------------
  // Scene Initialization (Called Once per Mount inside DisposableScope)
  // --------------------------------------------------------------------------

  function init(scope: DisposableScope, kits: SceneKits): void {
    kitsRef = kits;
    gradeCrossingFlashers.length = 0;
    neonStripSignMats.length = 0;

    // 0. Procedural Painted Desert / Monument Valley Navajo Sandstone Sedimentary Strata Texture
    westernStrataTex = createNavajoStrataTexture(scope);

    // 1. Seamless Desert Red-Rock Continuous Terrain Disc (ZERO Ocean!)
    terrainHandle = kits.terrain.createSeamlessTerrain(
      {
        outerRadius: OUTER_RADIUS,
        plinthRadius: PLINTH_RADIUS,
        radialRings: 96,
        angularSegments: 144,
        heightFn: sampleWesternHeight,
        biomeFn: sampleWesternBiome,
        palette: {
          grass: '#586c40', // Colorado Plateau ponderosa/oasis grass
          rock: '#cc6440', // vibrant terracotta Colorado Plateau red sandstone
          sand: '#cf9360', // warm ochre desert valley floor
          roadEarly: '#8a6244', // rutted pioneer wagon dirt
          roadModern: '#343840', // oiled Route 66 / Flagstaff asphalt
          plaza: '#8f755d', // compacted desert gravel & town apron
          soilStrata: '#733d29', // stratified terracotta museum plinth cutaway
        },
      },
      scope
    );

    // Wrap SeamlessTerrain shader strictly for WesternCrossingMap to paint crisp horizontal
    // Monument Valley / Painted Desert sedimentary strata bands across Mesa, Bluff & Canyon Walls!
    const terrMat = terrainHandle.terrainMesh.material as THREE.MeshStandardMaterial;
    const baseTerrainCompile = terrMat.onBeforeCompile;
    const strataUniformTex = westernStrataTex;
    terrMat.customProgramCacheKey = () => 'seamless_resin_terrain_western_strata_v2';
    terrMat.onBeforeCompile = (shader, renderer) => {
      baseTerrainCompile.call(terrMat, shader, renderer);
      shader.uniforms.tWesternStrata = { value: strataUniformTex };
      shader.fragmentShader = shader.fragmentShader
        .replace(
          'uniform vec3 uCreviceColor;',
          `uniform vec3 uCreviceColor;
          uniform sampler2D tWesternStrata;`
        )
        .replace(
          'diffuseColor.rgb = col;',
          `// Real Monument Valley / Painted Desert horizontal Navajo sandstone sedimentary strata!
          float wCliffSlope = smoothstep(0.12, 0.50, 1.0 - clamp(vTerrWorldNorm.y, 0.0, 1.0));
          float wMesaElev = smoothstep(0.68, 1.50, vTerrWorldPos.y);
          float wCanyonWall = smoothstep(-0.15, -0.90, vTerrWorldPos.y) * smoothstep(-3.45, -2.45, vTerrWorldPos.y);
          float wStrataMask = clamp(
            (wMesaElev * (0.48 + 0.52 * wCliffSlope) + wCanyonWall * (0.35 + 0.65 * wCliffSlope)) *
            (1.0 - max(wRoad, wPlaza)),
            0.0,
            1.0
          );
          float strataWarp = (tFbm(wp * 0.072) - 0.5) * 0.44;
          vec2 strataUv = vec2(
            (wp.x * 0.65 + wp.y * 0.76) * 0.048,
            (vTerrWorldPos.y + strataWarp) * 0.25
          );
          vec3 strataCol = texture2D(tWesternStrata, strataUv).rgb;
          float terraceLip = smoothstep(0.28, 0.72, wCliffSlope) * (0.5 + 0.5 * sin((vTerrWorldPos.y + strataWarp) * 7.4));
          strataCol *= (0.90 + nMacro * 0.22 + (nMicro - 0.5) * 0.08);
          strataCol = mix(strataCol, strataCol * vec3(1.18, 1.10, 0.96), terraceLip * 0.30);
          col = mix(col, strataCol, wStrataMask * 0.92);

          diffuseColor.rgb = col;`
        );
    };
    root.add(terrainHandle.group);

    // 2. Thin Seasonal Oasis Creek Glimmer strictly along the Canyon Diablo Arroyo floor (y = -3.20)
    // Deep reflective nocturnal canyon-creek teal-indigo (never flat matte bright cyan!)
    waterHandle = kits.terrain.createMiniatureWater(
      {
        outerRadius: OUTER_RADIUS,
        plinthRadius: PLINTH_RADIUS,
        waterLevel: CREEK_WATER_LEVEL,
        heightFn: sampleWesternHeight,
        shallowColor: '#122c38',
        deepColor: '#071420',
        foamColor: '#3a5562',
      },
      scope
    );
    root.add(waterHandle.mesh);

    // 3. REAL OPENSTREETMAP FLAGSTAFF HISTORIC ROUTE 66 TOWN, RAILYARD & STREET GRID (~380+ Real Buildings!)
    const heroExcludeZones: ExcludeZone[] = [
      { x: ANCHOR_X, z: ANCHOR_Z, radius: 3.15 }, // Permanent Oasis Cottonwood + Sandstone Arch + Campfire
      { x: -1.95, z: -3.27, radius: 2.35 }, // Hero 1869/1926 Flagstaff Santa Fe Depot
      { x: -2.2, z: 4.4, radius: 2.55 }, // Hero 1848 Trading Post / 1926 Filling Station / 1955–2026 Googie Chrome Diner
      { x: 5.2, z: 3.0, radius: 3.65 }, // Hero 1926 Auto-Camp / 1955 Starlight Motel + Wigwams / 2026 Solar EV Oasis
      { x: 2.2, z: 6.5, radius: 1.35 }, // Hero Starlight Motel Neon Pylon
      { x: -25.8, z: 3.5, radius: 4.35 }, // Hero 1955 Mesa Open-Air Drive-In Cinema
      { x: 3.2, z: -0.55, radius: 1.45 }, // Photo-matched BNSF Grain Silo & Freight Shed
      { x: 6.2, z: -1.25, radius: 1.25 }, // Railroad Cedar Water Tower & Pump House (trackside south of BNSF yard!)
    ];

    // Lighten Southwest Flagstaff residential OSM footprints (originally tagged NYC dark 'brownstone')
    // into warm sunlit Southwest adobe, sandstone, cream stucco & weathered terracotta blocks!
    const swResidentialPalette: ReadonlyArray<{
      kind: 'beaux_arts' | 'art_deco' | 'historic_brick';
      tintHex: string;
    }> = [
      { kind: 'beaux_arts', tintHex: '#ecd5b5' }, // Warm sunlit adobe cream
      { kind: 'art_deco', tintHex: '#e3c39b' }, // Golden Colorado Plateau sandstone
      { kind: 'historic_brick', tintHex: '#d99372' }, // Weathered Southwest terracotta
      { kind: 'beaux_arts', tintHex: '#e4d3bc' }, // Pale desert stucco
      { kind: 'art_deco', tintHex: '#dcb68e' }, // Warm ochre adobe plaster
      { kind: 'historic_brick', tintHex: '#cf8566' }, // Sun-baked Flagstaff brick
      { kind: 'beaux_arts', tintHex: '#e8c7a4' }, // Apricot-sandstone stucco
      { kind: 'art_deco', tintHex: '#d5b798' }, // Warm desert limestone cottage
    ];
    const westernDistrictFootprints = WESTERN_FOOTPRINTS.map((fp, idx) => {
      if (fp.kind === 'brownstone') {
        const hash = Math.abs(Math.round(fp.cx * 31 + fp.cz * 47) + idx * 7) % swResidentialPalette.length;
        const pick = swResidentialPalette[hash];
        return { ...fp, kind: pick.kind, tintHex: pick.tintHex };
      }
      if (fp.kind === 'warehouse') {
        return { ...fp, kind: 'art_deco' as const, tintHex: '#cbb396' };
      }
      return fp;
    });

    cityDistrict = buildRealCityDistrict(scope, kits, westernDistrictFootprints, {
      heightFn: sampleWesternHeight,
      excludeZones: heroExcludeZones,
      heightScale: 1.68,
      minHeight: 0.72,
      maxHeight: 4.5,
      baseSink: 0.55,
      storefrontGlow: true,
      rooftopDetails: true,
      waterTowerChance: 0.14,
      windowEmissiveIntensity: 1.85,
      castShadow: true,
      seed: 184866,
    });
    root.add(cityDistrict.group);

    // Clipped OSM road, sidewalk, curb, streetlamp & multi-track BNSF rail network (clean across Canyon Diablo!)
    const clippedRoads = clipRoadsForCanyonAndBypass(WESTERN_ROADS);
    roadNetwork = buildRealRoadNetwork(scope, kits, clippedRoads, {
      heightFn: sampleWesternHeight,
      excludeZones: [
        { x: ANCHOR_X, z: ANCHOR_Z, radius: 2.3 },
        { x: -25.8, z: 3.5, radius: 3.6 },
      ],
      widthScale: 1.05,
      sidewalkExtra: 0.30,
      lampSpacing: 5.2,
      lampColor: '#ffe0b2',
      lampRadius: 2.35,
      lampIntensity: 0.45,
      trafficCount: 85,
      minTrafficEra: 1.6,
      vehiclePalette: [
        '#4ec4c8',
        '#ef6e6b',
        '#f2dd92',
        '#82c8a4',
        '#d8e0e8',
        '#4e7ea6',
        '#c85838',
        '#e6b858',
        '#eef2f6',
      ],
      yOffset: 0.055,
      seed: 192666,
    });
    root.add(roadNetwork.group);

    // Real OSM Flagstaff Parks (Wheeler, Colton, Gandy Dancer, Cleo Murdoch), Plazas & Residential Ponderosa/Cottonwood Trees!
    // Stage outer parks to minEra 2/3 so 1869 frontier boomtown has ZERO isolated park lamp rings out in the wilderness!
    const nonWaterPolys = WESTERN_POLYGONS.filter((p) => p.kind !== 'water').map((p) => {
      if (p.name === 'Cleo Murdoch Park') return { ...p, minEra: 3 };
      if (p.name === 'Wheeler Park' || p.name === 'Colton Park') return { ...p, minEra: 2 };
      return p;
    });
    const townYardTrees: Array<{ x: number; z: number; scale?: number; colorHex?: string }> = [];
    const treeRng = createSeededRng(195566);
    const yardTreeCols = ['#2f4a2e', '#3c5836', '#4a653d', '#2b422a', '#6b7d3f', '#8e7c3e'];
    for (let i = 0; i < 120; i++) {
      const tx = lerp(-34.5, 14.5, treeRng());
      const tz = lerp(-19.5, 19.5, treeRng());
      // Keep roads, rail corridor, and hero pads clear of yard trees
      if (Math.abs(tz - RAIL_Z) < 2.2) continue;
      if (Math.abs(tz - route66CenterZ(tx)) < 1.85) continue;
      let blocked = false;
      for (const ez of heroExcludeZones) {
        if (Math.hypot(tx - ez.x, tz - ez.z) < ez.radius + 0.5) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
      // Avoid spawning inside OSM building footprints
      for (let f = 0; f < WESTERN_FOOTPRINTS.length; f++) {
        const fp = WESTERN_FOOTPRINTS[f];
        if (Math.hypot(tx - fp.cx, tz - fp.cz) < Math.max(fp.w, fp.d) * 0.62 + 0.35) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
      townYardTrees.push({
        x: tx,
        z: tz,
        scale: 0.72 + treeRng() * 0.56,
        colorHex: yardTreeCols[i % yardTreeCols.length],
      });
    }

    waterAndParks = buildRealWaterAndParks(scope, kits, nonWaterPolys, {
      heightFn: sampleWesternHeight,
      excludeZones: [{ x: ANCHOR_X, z: ANCHOR_Z, radius: 2.6 }],
      parkTreeDensity: 1.35,
      maxParkTrees: 260,
      treePalette: ['#2e482d', '#3a5635', '#4c6840', '#273f28', '#68793c'],
      parkColor: '#283d24',
      plazaColor: '#72655a',
      buildBulkheads: false,
      parkLampSpacing: 7.4,
      extraTrees: townYardTrees,
      seed: 192688,
    });
    root.add(waterAndParks.group);

    // 4. Bake 5 Per-Era 512x512 Streetlight & Colored Route 66 Neon Radiance Maps (Restrained, Tight Pools — ZERO Orange Butter!)
    const radBounds = { minX: -44, minZ: -44, maxX: 44, maxZ: 44 };
    const baseOsmLamps: StreetlightPoint[] = [
      ...roadNetwork.lampPositions,
      ...waterAndParks.lampPositions,
      ...cityDistrict.lampHintPositions,
    ];

    const anchorCampLamps: StreetlightPoint[] = [
      { x: ANCHOR_X + 1.35, z: ANCHOR_Z + 0.55, radius: 3.1, intensity: 0.68, color: '#ffa858', minEra: 0 },
    ];
    const era0Lamps: StreetlightPoint[] = [
      ...anchorCampLamps,
      { x: -1.8, z: 5.2, radius: 2.5, intensity: 0.52, color: '#ffc478', minEra: 0 },
    ];
    const era1HeroLamps: StreetlightPoint[] = [
      ...anchorCampLamps,
      { x: -1.95, z: -3.95, radius: 2.8, intensity: 0.56, color: '#ffd494', minEra: 1 },
      { x: 3.2, z: 3.6, radius: 2.7, intensity: 0.55, color: '#ffd08e', minEra: 1 },
      { x: -2.2, z: 4.3, radius: 2.5, intensity: 0.52, color: '#ffd292', minEra: 1 },
      { x: -6.2, z: -5.9, radius: 2.5, intensity: 0.50, color: '#ffd08e', minEra: 1 },
      { x: 3.5, z: RAIL_Z, radius: 2.3, intensity: 0.62, color: '#ffde8a', minEra: 1 },
    ];
    const era2HeroLamps: StreetlightPoint[] = [
      ...anchorCampLamps,
      { x: -1.95, z: -3.95, radius: 3.0, intensity: 0.58, color: '#ffda9c', minEra: 2 },
      { x: -2.2, z: 4.9, radius: 2.8, intensity: 0.60, color: '#ffdc9e', minEra: 2 },
      { x: 5.0, z: 3.2, radius: 2.8, intensity: 0.54, color: '#ffd494', minEra: 2 },
      { x: -10.92, z: -9.96, radius: 2.7, intensity: 0.55, color: '#ffd898', minEra: 2 },
    ];
    const neonStripRadianceLamps: StreetlightPoint[] = [
      // Googie Chrome Diner coral + turquoise tight neon spill
      { x: -2.6, z: 5.1, radius: 2.7, intensity: 0.62, color: '#ff6e62', minEra: 3 },
      { x: -1.2, z: 5.1, radius: 2.4, intensity: 0.54, color: '#46ebe0', minEra: 3 },
      // Blue Swallow Motel cobalt-cyan + vivid magenta tight neon spill
      { x: -17.8, z: -5.65, radius: 2.9, intensity: 0.66, color: '#4ebaff', minEra: 3 },
      { x: -16.6, z: -5.65, radius: 2.5, intensity: 0.58, color: '#ff467a', minEra: 3 },
      // MOTEL $5.00 tower coral-amber spill
      { x: 6.4, z: -5.75, radius: 2.8, intensity: 0.60, color: '#ff785c', minEra: 3 },
      // Orpheum Theater + Downtown Route 66 Cafe / Curios / Gas / Lounge / Motel 66 neon strip
      { x: -12.15, z: -8.35, radius: 2.8, intensity: 0.62, color: '#ff5c82', minEra: 3 },
      { x: -7.2, z: -5.72, radius: 2.5, intensity: 0.56, color: '#4eeddf', minEra: 3 },
      { x: -1.15, z: -5.68, radius: 2.5, intensity: 0.56, color: '#ffdc78', minEra: 3 },
      { x: 10.6, z: -4.55, radius: 2.4, intensity: 0.52, color: '#54ee92', minEra: 3 },
      { x: -13.5, z: -5.62, radius: 2.4, intensity: 0.52, color: '#ff508e', minEra: 3 },
      { x: -24.8, z: -6.15, radius: 2.6, intensity: 0.55, color: '#56e8f5', minEra: 3 },
      // Santa Fe Depot warm platform glow
      { x: -1.95, z: -3.95, radius: 2.8, intensity: 0.56, color: '#ffda9c', minEra: 2 },
    ];
    const era3HeroLamps: StreetlightPoint[] = [
      ...anchorCampLamps,
      ...neonStripRadianceLamps,
      // Starlight Motel Pylon + Turquoise Pool + Holbrook Wigwam tight amber lanterns
      { x: 2.2, z: 6.5, radius: 3.0, intensity: 0.64, color: '#46e6dc', minEra: 3 },
      { x: 4.6, z: 5.8, radius: 2.2, intensity: 0.48, color: '#38d6d0', minEra: 3 },
      { x: 5.2, z: 0.4, radius: 2.6, intensity: 0.56, color: '#ffd088', minEra: 3 },
      // Mesa Drive-In silver-blue screen moonlight wash
      { x: -23.0, z: 3.5, radius: 3.6, intensity: 0.58, color: '#a8ccff', minEra: 3 },
    ];
    const era4HeroLamps: StreetlightPoint[] = [
      ...anchorCampLamps,
      ...neonStripRadianceLamps,
      // Restrained Solar EV Supercharger cyan canopy glow (no cyan puddle blowout!)
      { x: 5.0, z: 3.6, radius: 2.6, intensity: 0.42, color: '#38cce6', minEra: 4 },
      // BNSF flashing grade crossing red wash
      { x: -4.46, z: RAIL_Z, radius: 2.2, intensity: 0.48, color: '#ff5040', minEra: 3 },
      { x: -15.16, z: RAIL_Z, radius: 2.1, intensity: 0.44, color: '#ff5040', minEra: 3 },
      // Restrained Elevated I-40 Viaduct dark-sky highway pools
      { x: -24.0, z: interstateCenterZ(-24.0), radius: 2.6, intensity: 0.34, color: '#ffe0b4', minEra: 4 },
      { x: -12.0, z: interstateCenterZ(-12.0), radius: 2.6, intensity: 0.35, color: '#ffe0b4', minEra: 4 },
      { x: -2.0, z: interstateCenterZ(-2.0), radius: 2.8, intensity: 0.40, color: '#dceeff', minEra: 4 },
      { x: 10.0, z: interstateCenterZ(10.0), radius: 2.6, intensity: 0.35, color: '#ffe0b4', minEra: 4 },
      { x: 21.4, z: interstateCenterZ(21.4), radius: 2.6, intensity: 0.34, color: '#ffe0b4', minEra: 4 },
    ];

    eraRadiance[0] = createStreetlightRadianceMap(scope, era0Lamps, radBounds, { resolution: 512, maxEra: 0 });
    eraRadiance[1] = createStreetlightRadianceMap(scope, [...baseOsmLamps, ...era1HeroLamps], radBounds, {
      resolution: 512,
      maxEra: 1,
    });
    eraRadiance[2] = createStreetlightRadianceMap(scope, [...baseOsmLamps, ...era2HeroLamps], radBounds, {
      resolution: 512,
      maxEra: 2,
    });
    eraRadiance[3] = createStreetlightRadianceMap(scope, [...baseOsmLamps, ...era3HeroLamps], radBounds, {
      resolution: 512,
      maxEra: 3,
    });
    eraRadiance[4] = createStreetlightRadianceMap(scope, [...baseOsmLamps, ...era4HeroLamps], radBounds, {
      resolution: 512,
      maxEra: 4,
    });
    eraRadiance[3].apply(kits, 0.32);

    // 5. Colorado Plateau Flora, Monument Valley Sandstone Monoliths, Talus Aprons & Canyon Cottonwoods (ZERO Saguaros!)
    root.add(buildDesertFloraAndRocks(scope, kits));

    // 6. PERMANENT PHYSICAL ANCHOR (Lone Oasis Cottonwood + Sandstone Arch + Campfire)
    anchorGroup = buildPermanentAnchor(scope, kits);
    root.add(anchorGroup);

    // 7. ERA 0 (1848): Circled Prairie Schooners, Adobe Trading Post, Corral, Trail Ruts & Caravan
    const tradingPost = buildAdobeTradingPost(scope, kits);
    tradingPost.position.set(-1.8, sampleWesternHeight(-1.8, 3.6), 3.6);
    registerEraProp(tradingPost, 0, 0);

    const trailRuts = buildTrailRuts1848(scope, kits);
    registerEraProp(trailRuts, 0, 0, false);

    // 3 Circled parked Conestoga / Prairie Schooner covered wagons around the Cottonwood campfire
    const parkedWagons: Array<[number, number, number]> = [
      [-4.9, 5.7, -0.85],
      [-5.6, 3.4, -2.1],
      [-9.8, 7.6, 0.72],
    ];
    for (const [wx, wz, wry] of parkedWagons) {
      const w = enhancePrairieSchooner(kits.arch.createMiniatureVehicle('wagon', undefined, scope), scope, kits);
      w.position.set(wx, sampleWesternHeight(wx, wz), wz);
      w.rotation.y = wry;
      w.scale.setScalar(1.22);
      registerEraProp(w, 0, 0);
    }

    // Pioneer settlers figurines gathered around the 1848 campfire
    const campfireFigs = kits.arch.createMiniatureFigurineInstanced(
      [
        { x: ANCHOR_X + 0.65, y: sampleWesternHeight(ANCHOR_X + 0.65, ANCHOR_Z + 1.05), z: ANCHOR_Z + 1.05, colorHex: '#c89b6a' },
        { x: ANCHOR_X + 1.95, y: sampleWesternHeight(ANCHOR_X + 1.95, ANCHOR_Z + 0.95), z: ANCHOR_Z + 0.95, colorHex: '#9c5b44' },
        { x: ANCHOR_X + 1.45, y: sampleWesternHeight(ANCHOR_X + 1.45, ANCHOR_Z - 0.15), z: ANCHOR_Z - 0.15, colorHex: '#738594' },
        { x: -1.4, y: sampleWesternHeight(-1.4, 5.4), z: 5.4, colorHex: '#d4c3a4' },
      ],
      scope
    );
    registerEraProp(campfireFigs, 0, 0, false);

    // Moving Era 0 micro-life group (Caravan + Lone Lantern Rider)
    era0MicroGroup = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const cw = kits.arch.createMiniatureVehicle('wagon', undefined, scope);
      cw.scale.setScalar(1.15);
      era0MicroGroup.add(cw);
      wagonCaravan.push({ group: cw, phase: i * 0.11 + 0.15, speed: 0.015 });
    }
    loneRiderGroup = buildLoneLanternRider(scope, kits);
    era0MicroGroup.add(loneRiderGroup);
    root.add(era0MicroGroup);

    // 8. SHARED RAIL CORRIDOR (Eras 1..4) + Multi-Track BNSF Yard + Timber Trestle (1..2) + Steel Truss (3..4)
    const railCorridor = buildRailroadCorridor(scope, kits);
    registerEraProp(railCorridor, 1, 4, false);

    const { yardGroup, siloGroup, crossingsGroup } = buildBnsfRailyardProps(scope, kits);
    registerEraProp(yardGroup, 2, 4, false);
    registerEraProp(siloGroup, 2, 4, true);
    registerEraProp(crossingsGroup, 3, 4, false);

    const timberTrestle = buildTimberTrestleBridge(scope, kits);
    registerEraProp(timberTrestle, 1, 2, true);

    const steelTruss = buildSteelTrussRailBridge(scope, kits);
    registerEraProp(steelTruss, 3, 4, true);

    // 9. ERA 1 (1869): Boomtown Depot, Frontier Boardwalk Main Street, Water Tower & Golden Spike
    const depot = buildFalseFrontFrontierBuilding(
      {
        width: 3.5,
        depth: 1.45,
        height: 1.65,
        wallColor: '#a67d54',
        signTitle: 'CROSSING DEPOT',
        signSub: 'PACIFIC RAIL · 1869',
        isDepot: true,
      },
      scope,
      kits
    );
    depot.position.set(-1.95, sampleWesternHeight(-1.95, -4.15), -4.15);
    registerEraProp(depot, 1, 1);

    const saloon = buildFalseFrontFrontierBuilding(
      {
        width: 3.4,
        depth: 2.4,
        height: 2.05,
        wallColor: '#8f5d3c',
        signTitle: 'OASIS SALOON',
        signSub: 'FRONTIER HOTEL',
      },
      scope,
      kits
    );
    saloon.position.set(3.2, sampleWesternHeight(3.2, 3.6), 3.6);
    registerEraProp(saloon, 1, 1);

    const generalStore = buildFalseFrontFrontierBuilding(
      {
        width: 2.8,
        depth: 2.2,
        height: 1.75,
        wallColor: '#b89468',
        signTitle: 'GENERAL STORE',
        signSub: 'PROVISIONS',
      },
      scope,
      kits
    );
    generalStore.position.set(-2.2, sampleWesternHeight(-2.2, 4.3), 4.3);
    registerEraProp(generalStore, 1, 1);

    const assayOffice = buildFalseFrontFrontierBuilding(
      {
        width: 2.8,
        depth: 2.1,
        height: 1.85,
        wallColor: '#9c734e',
        signTitle: 'WELLS FARGO',
        signSub: 'ASSAY & EXPRESS',
      },
      scope,
      kits
    );
    assayOffice.position.set(-6.2, sampleWesternHeight(-6.2, -5.9), -5.9);
    registerEraProp(assayOffice, 1, 1);

    const waterTower = buildRailroadWaterTowerWithSpout(scope, kits);
    waterTower.position.set(6.2, sampleWesternHeight(6.2, -1.25), -1.25);
    waterTower.rotation.y = Math.PI; // Aim hinged iron water spout cleanly north toward the BNSF tracks!
    registerEraProp(waterTower, 1, 2);

    // Golden Spike Ceremonial Tie Monument + Promontory Rail-Crew Crowd (inspired by west_1869_rail.jpg!)
    era1MicroGroup = new THREE.Group();
    const laurelTieMat = kits.materials.createSurfaceMaterial('walnut_wood', { color: '#6b4228' }, scope);
    const brassSolidMat = kits.materials.createBrassMaterial(scope);
    const brassGlowMat = kits.materials.createEmissiveMaterial('#ffd466', 2.4, scope, false);

    const laurelTie = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.09, 1.18), laurelTieMat);
    laurelTie.position.set(3.5, 0.60, RAIL_Z);
    era1MicroGroup.add(laurelTie);

    goldenSpikeFlashMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.055, 0.24, 6), brassGlowMat);
    goldenSpikeFlashMesh.position.set(3.5, 0.74, RAIL_Z + 0.34);
    era1MicroGroup.add(goldenSpikeFlashMesh);

    const markerPost = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.76, 0.12), laurelTieMat);
    markerPost.position.set(3.5, 0.88, RAIL_Z + 0.92);
    era1MicroGroup.add(markerPost);
    const markerPlaque = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.22, 0.05), brassSolidMat);
    markerPlaque.position.set(3.5, 1.18, RAIL_Z + 0.98);
    era1MicroGroup.add(markerPlaque);

    const ringMat = kits.materials.createEmissiveMaterial('#ffe498', 1.8, scope, false);
    goldenSpikeRingMesh = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.02, 6, 20), ringMat);
    goldenSpikeRingMesh.rotation.x = Math.PI / 2;
    goldenSpikeRingMesh.position.set(3.5, 0.68, RAIL_Z + 0.34);
    era1MicroGroup.add(goldenSpikeRingMesh);

    goldenSpikeLight = new THREE.PointLight('#ffd268', 1.6, 6.5, 1.9);
    goldenSpikeLight.position.set(3.5, 1.35, RAIL_Z + 0.34);
    era1MicroGroup.add(goldenSpikeLight);

    // Rail workers cheering at Golden Spike ceremony (homage to west_1869_rail.jpg!)
    const spikeCrew = kits.arch.createMiniatureFigurineInstanced(
      [
        { x: 2.85, y: sampleWesternHeight(2.85, RAIL_Z + 1.05), z: RAIL_Z + 1.05, colorHex: '#5e5042' },
        { x: 3.25, y: sampleWesternHeight(3.25, RAIL_Z + 1.15), z: RAIL_Z + 1.15, colorHex: '#3f4b5c' },
        { x: 3.85, y: sampleWesternHeight(3.85, RAIL_Z + 1.10), z: RAIL_Z + 1.10, colorHex: '#7d5a3c' },
        { x: 4.25, y: sampleWesternHeight(4.25, RAIL_Z + 1.00), z: RAIL_Z + 1.00, colorHex: '#4f463c' },
        { x: 3.15, y: sampleWesternHeight(3.15, RAIL_Z - 1.12), z: RAIL_Z - 1.12, colorHex: '#8d6c4c' },
        { x: 3.75, y: sampleWesternHeight(3.75, RAIL_Z - 1.15), z: RAIL_Z - 1.15, colorHex: '#4b5563' },
      ],
      scope
    );
    era1MicroGroup.add(spikeCrew);

    const train1869 = build1869SteamTrain(false, scope, kits);
    steam1869Train = train1869.train;
    steam1869Puffs = train1869.puffs;
    era1MicroGroup.add(steam1869Train);

    era1TownWagon = kits.arch.createMiniatureVehicle('wagon', undefined, scope);
    era1TownWagon.scale.setScalar(1.12);
    era1MicroGroup.add(era1TownWagon);
    root.add(era1MicroGroup);

    // 10. ERA 2 (1926): Route 66 Arroyo Bridge, Photo-Matched Flagstaff Santa Fe Depot, Weatherford Hotel Crown,
    //     Utility Lines, Phillips 66 Filling Station, Shield Milepost, Auto-Camp Cabins & Ranch Windmill
    const r66Bridge = buildRoute66ArroyoBridge(scope, kits);
    registerEraProp(r66Bridge, 2, 4, true);

    const { markings: r66Markings, fences: r66Fences } = buildRoute66RoadDetails(scope, kits);
    registerEraProp(r66Markings, 2, 4, false);
    registerEraProp(r66Fences, 2, 3, false);

    // Historic 1926 Flagstaff Santa Fe Brick & Tudor Depot sits cleanly inside Santa Fe Depot Plaza beside RAIL_Z!
    const santaFeDepot = build1926SantaFeDepot(scope, kits);
    santaFeDepot.position.set(-1.95, sampleWesternHeight(-1.95, -3.95), -3.95);
    registerEraProp(santaFeDepot, 2, 4);

    // Weatherford Hotel Crown + Route 66 Neon Main Street Strip + Utility Pole Power Lines + 1950s Tow Truck!
    const { weatherfordCrown, neonStrip, utilityLines, towTruck } = buildRoute66NeonStripAndTownDetails(scope, kits);
    registerEraProp(weatherfordCrown, 2, 4, true);
    registerEraProp(utilityLines, 2, 4, false);
    registerEraProp(neonStrip, 3, 4, true); // Full Route 66 Neon Strip blooms in 1955 & preserved into 2026!
    registerEraProp(towTruck, 3, 3, false); // Vintage orange tow truck beside Wigwams (west_1955_wigwam.jpg!)

    const fillingStation = build1926FillingStation(scope, kits);
    fillingStation.position.set(-2.2, sampleWesternHeight(-2.2, 4.4), 4.4);
    registerEraProp(fillingStation, 2, 2);

    const route66Milepost = buildRoute66Milepost(scope, kits);
    route66Milepost.position.set(-5.2, sampleWesternHeight(-5.2, 6.2), 6.2);
    route66Milepost.rotation.y = 0.28;
    registerEraProp(route66Milepost, 2, 4);

    const motorCabins = buildAutoCampCabins(scope, kits);
    motorCabins.position.set(5.0, sampleWesternHeight(5.0, 3.2), 3.2);
    registerEraProp(motorCabins, 2, 2);

    const windmillObj = buildRanchWindmill(scope, kits);
    windmillObj.group.position.set(8.2, sampleWesternHeight(8.2, 1.8), 1.8);
    windmillWheel = windmillObj.wheel;
    registerEraProp(windmillObj.group, 2, 2);

    // Era 2 Moving Micro-Life (Model Ts + Flatbed Truck along Historic Route 66 + 1926 Steam Freight Train)
    era2MicroGroup = new THREE.Group();
    const dustPuffMat = new THREE.MeshBasicMaterial({
      color: '#e5b884',
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    scope.trackMaterial(dustPuffMat);
    const dustGeo = new THREE.SphereGeometry(0.16, 6, 6);
    scope.trackGeometry(dustGeo);

    const era2CarSpecs: Array<{ kind: 'model_t' | 'bus'; col: string; lane: -1 | 1; phase: number; speed: number }> = [
      { kind: 'model_t', col: '#1f2226', lane: 1, phase: 0.12, speed: 0.055 },
      { kind: 'model_t', col: '#282c32', lane: -1, phase: 0.44, speed: 0.052 },
      { kind: 'model_t', col: '#352620', lane: 1, phase: 0.72, speed: 0.058 },
      { kind: 'bus', col: '#7d563c', lane: -1, phase: 0.88, speed: 0.044 },
    ];
    for (const sp of era2CarSpecs) {
      const v = kits.arch.createMiniatureVehicle(sp.kind, sp.col, scope);
      v.scale.setScalar(sp.kind === 'bus' ? 0.82 : 1.05);
      const trail: THREE.Mesh[] = [];
      for (let p = 0; p < 3; p++) {
        const puff = new THREE.Mesh(dustGeo, dustPuffMat);
        puff.position.set(0, 0.16 + p * 0.08, -0.62 - p * 0.35);
        puff.scale.setScalar(0.8 + p * 0.45);
        v.add(puff);
        trail.push(puff);
      }
      era2MicroGroup.add(v);
      era2Cars.push({ group: v, lane: sp.lane, speed: sp.speed, phase: sp.phase, kind: 'road', dustTrail: trail });
    }

    const freight1926 = build1869SteamTrain(true, scope, kits);
    freight1926Train = freight1926.train;
    freight1926Puffs = freight1926.puffs;
    era2MicroGroup.add(freight1926Train);
    root.add(era2MicroGroup);

    // 11. ERA 3 (1955): Googie Chrome Diner (PRESERVED in Era 4!), Starlight Motel + Wigwams, Mesa Drive-In
    const googieDiner = buildGoogieChromeDiner(scope, kits);
    googieDiner.position.set(-2.2, sampleWesternHeight(-2.2, 4.4), 4.4);
    registerEraProp(googieDiner, 3, 4); // Preserved across 1955 -> 2026!

    const { marquee, motel, signMat } = buildStarlightMotelComplex(scope, kits);
    marquee.position.set(2.2, sampleWesternHeight(2.2, 6.5), 6.5);
    marquee.rotation.y = 0.42;
    starlightSignMat = signMat;
    registerEraProp(marquee, 3, 3);

    motel.position.set(5.2, sampleWesternHeight(5.2, 3.0), 3.0);
    registerEraProp(motel, 3, 3);

    const driveIn = buildMesaDriveInCinema(scope, kits);
    driveIn.group.position.set(-25.8, sampleWesternHeight(-25.8, 3.5), 3.5);
    driveIn.group.rotation.y = -0.32;
    driveInUniforms = driveIn.movieUniforms;
    driveInBeamMesh = driveIn.beam;
    registerEraProp(driveIn.group, 3, 3);

    // Era 3 Moving Micro-Life (Pastel 1950s Cruisers along Historic Route 66 + Super Chief Streamliner)
    era3MicroGroup = new THREE.Group();
    const cruiserConfigs: Array<{ col: string; lane: -1 | 1; phase: number; speed: number }> = [
      { col: '#4ec4c8', lane: 1, phase: 0.08, speed: 0.068 },
      { col: '#ef6e6b', lane: -1, phase: 0.28, speed: 0.072 },
      { col: '#f2dd92', lane: 1, phase: 0.50, speed: 0.065 },
      { col: '#ea85a8', lane: -1, phase: 0.72, speed: 0.070 },
      { col: '#7fd0ab', lane: 1, phase: 0.89, speed: 0.066 },
    ];
    for (const cc of cruiserConfigs) {
      const car = buildEnhancedCruiser(cc.col, false, false, scope, kits);
      car.scale.setScalar(1.06);
      era3MicroGroup.add(car);
      era3Cars.push({ group: car, lane: cc.lane, speed: cc.speed, phase: cc.phase, kind: 'road' });
    }

    superChiefTrain = buildSuperChiefStreamliner(scope, kits);
    era3MicroGroup.add(superChiefTrain);
    root.add(era3MicroGroup);

    // 12. ERA 4 (2026): Divided 4-Lane I-40 Viaduct + EXIT 195 Gantry, Solar EV Supercharger,
    //     Mesa Wind Turbines, Lowell Observatory on Mars Hill Bluff, Heritage Classic Car, BNSF Intermodal & Constellation
    const interstateViaduct = buildElevatedInterstateViaduct(scope, kits);
    registerEraProp(interstateViaduct, 4, 4, true);

    const { group: evStation, chargeRingMat } = buildSolarEVSupercharger(scope, kits);
    evStation.position.set(5.0, sampleWesternHeight(5.0, 3.6), 3.6);
    evChargeRingMat = chargeRingMat;
    registerEraProp(evStation, 4, 4);

    // Heritage 1955 Classic Turquoise Cruiser proudly parked outside the Preserved Diner in 2026!
    const heritageCar = buildEnhancedCruiser('#4ec8cb', false, false, scope, kits);
    heritageCar.position.set(-2.6, sampleWesternHeight(-2.6, 6.7), 6.7);
    heritageCar.rotation.y = 0.52;
    heritageCar.scale.setScalar(1.08);
    registerEraProp(heritageCar, 4, 4, false);

    // 3 Crisp White Wind Turbines spinning atop the Monumental Northern Red-Rock Mesa Ridge!
    const turbineCoords: Array<[number, number]> = [
      [-15.5, -30.5],
      [-10.5, -28.8],
      [-5.5, -30.8],
    ];
    for (const [tx, tz] of turbineCoords) {
      const wt = buildMesaWindTurbine(scope, kits);
      wt.group.position.set(tx, sampleWesternHeight(tx, tz) - 0.12, tz);
      wt.group.rotation.y = 0.52;
      windTurbineRotors.push(wt.rotor);
      windTurbineBeacons.push(wt.beaconMat);
      registerEraProp(wt.group, 4, 4, true);
    }

    // Authentic Lowell Observatory Clark Wooden-Stave Rotating Dome on Mars Hill Bluff (-26.2, -28.8)
    const obs = buildDarkSkyObservatory(scope, kits);
    obs.group.position.set(-26.2, sampleWesternHeight(-26.2, -28.8) - 0.12, -28.8);
    observatoryDome = obs.dome;
    registerEraProp(obs.group, 4, 4, true);

    // Modern railroad LED signal gantry beside Canyon Diablo steel truss bridge
    const gantry = new THREE.Group();
    const gSteel = kits.materials.createResinMaterial({ color: '#6b7580', metalness: 0.7, roughness: 0.36 }, scope);
    const greenSig = kits.materials.createEmissiveMaterial('#3ef58a', 3.4, scope);
    for (const sz of [-1.05, 1.05]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.3, 0.12), gSteel);
      leg.position.set(0, 1.15, sz);
      gantry.add(leg);
    }
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, 2.25), gSteel);
    bar.position.set(0, 2.25, 0);
    gantry.add(bar);
    const sigLed = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), greenSig);
    sigLed.position.set(0.1, 2.25, 0);
    gantry.add(sigLed);
    gantry.position.set(15.6, sampleWesternHeight(15.6, RAIL_Z), RAIL_Z);
    registerEraProp(gantry, 4, 4, true);

    // Era 4 Moving Micro-Life (Interstate EVs & Autonomous Semis on I-40 + BNSF Double-Stack Container Train)
    era4MicroGroup = new THREE.Group();
    const i40Configs: Array<{ col: string; isTruck: boolean; lane: -1 | 1; phase: number; speed: number }> = [
      { col: '#f2f6fa', isTruck: false, lane: 1, phase: 0.04, speed: 0.115 },
      { col: '#6999c6', isTruck: false, lane: -1, phase: 0.17, speed: 0.122 },
      { col: '#d8e0e8', isTruck: true, lane: 1, phase: 0.31, speed: 0.092 },
      { col: '#c7d2dc', isTruck: false, lane: -1, phase: 0.45, speed: 0.118 },
      { col: '#4e7ea6', isTruck: false, lane: 1, phase: 0.59, speed: 0.125 },
      { col: '#e5ebf0', isTruck: true, lane: -1, phase: 0.74, speed: 0.090 },
      { col: '#95b2cc', isTruck: false, lane: 1, phase: 0.87, speed: 0.116 },
      { col: '#eef4fa', isTruck: false, lane: -1, phase: 0.94, speed: 0.120 },
    ];
    for (const ic of i40Configs) {
      const v = buildEnhancedCruiser(ic.col, true, ic.isTruck, scope, kits);
      v.scale.setScalar(ic.isTruck ? 0.92 : 1.02);
      era4MicroGroup.add(v);
      era4Vehicles.push({ group: v, lane: ic.lane, speed: ic.speed, phase: ic.phase, kind: 'interstate' });
    }

    containerTrain = buildDoubleStackContainerTrain(scope, kits);
    era4MicroGroup.add(containerTrain);
    root.add(era4MicroGroup);

    // 13. 2026 Milky Way & Starlight Covered-Wagon-Wheel Constellation
    constellationHandle = buildMilkyWayWagonWheelConstellation(scope, kits);
    root.add(constellationHandle.group);

    // 14. 3D Golden Scaffolding Rigs per Transition Target Era (1, 2, 3, 4)
    const footprintsByEra: Record<number, ScaffoldingFootprint[]> = {
      1: [
        { x: -1.95, y: 0.44, z: -3.75, width: 3.8, depth: 2.4, height: 2.9 },
        { x: 3.2, y: 0.44, z: 3.6, width: 3.6, depth: 2.6, height: 3.2 },
        { x: -2.2, y: 0.44, z: 4.3, width: 3.0, depth: 2.4, height: 2.8 },
        { x: 6.2, y: 0.45, z: -4.35, width: 1.8, depth: 1.8, height: 3.4 },
        { x: canyonCenterX(RAIL_Z), y: -3.2, z: RAIL_Z, width: 10.6, depth: 2.0, height: 4.2 },
      ],
      2: [
        { x: -1.95, y: 0.44, z: -3.27, width: 4.4, depth: 2.6, height: 3.1 },
        { x: -2.2, y: 0.44, z: 4.4, width: 3.8, depth: 3.6, height: 2.8 },
        { x: 5.0, y: 0.44, z: 3.2, width: 5.6, depth: 3.2, height: 2.2 },
        { x: -10.92, y: 0.46, z: -9.96, width: 2.6, depth: 2.0, height: 3.8 },
      ],
      3: [
        { x: -2.2, y: 0.44, z: 4.4, width: 5.0, depth: 3.6, height: 3.5 },
        { x: 2.2, y: 0.44, z: 6.5, width: 1.8, depth: 1.4, height: 5.4 },
        { x: 5.2, y: 0.44, z: 3.0, width: 6.2, depth: 4.4, height: 2.4 },
        { x: -25.8, y: 0.48, z: 3.5, width: 2.4, depth: 6.5, height: 5.2 },
        { x: canyonCenterX(RAIL_Z), y: -3.2, z: RAIL_Z, width: 10.6, depth: 2.2, height: 5.4 },
      ],
      4: [
        { x: 5.0, y: 0.44, z: 3.6, width: 5.6, depth: 3.4, height: 2.6 },
        { x: -26.2, y: 5.6, z: -28.8, width: 3.8, depth: 3.6, height: 3.5 },
        { x: -10.5, y: 7.8, z: -28.8, width: 1.4, depth: 1.4, height: 6.0 },
        { x: -2.0, y: 0.44, z: 23.0, width: 9.2, depth: 3.4, height: 3.8 },
        { x: canyonCenterX(22.0), y: -2.8, z: 22.0, width: 9.8, depth: 3.4, height: 6.8 },
      ],
    };
    for (const eraKey of [1, 2, 3, 4]) {
      const rig = kits.arch.createInstancedScaffoldingRig(footprintsByEra[eraKey], scope);
      scaffoldRigs[eraKey] = rig;
      root.add(rig.group);
    }

    // 15. Animated Slewing Construction Crane (rises during 1926->1955 & 1955->2026 beats)
    craneHandle = kits.arch.createTowerCrane(7.8, 5.4, scope);
    craneHandle.group.position.set(1.2, sampleWesternHeight(1.2, 6.4), 6.4);
    craneHandle.group.visible = false;
    root.add(craneHandle.group);

    // 16. Pooled Weather Particle Rig (golden desert dust haze in 1926 + studio weather overrides)
    weatherRig = kits.arch.createWeatherParticleRig(scope);
    root.add(weatherRig.group);

    // 17. Sculptural Red-Rock Mesa Twilight Bounce Light + Cool Midnight-Indigo Moonlight Rim on Mesas & Canyon Diablo!
    mesaBounceLight = new THREE.PointLight('#f08d58', 3.4, 68.0, 1.25);
    mesaBounceLight.position.set(-4.0, 12.5, -14.0);
    root.add(mesaBounceLight);

    moonMesaFillLight = new THREE.PointLight('#4c70b4', 3.6, 88.0, 1.12);
    moonMesaFillLight.position.set(-18.0, 18.5, -18.0);
    root.add(moonMesaFillLight);
    moonCanyonFillLight = new THREE.PointLight('#3c5c96', 2.6, 62.0, 1.20);
    moonCanyonFillLight.position.set(22.0, 13.5, 4.0);
    root.add(moonCanyonFillLight);

    // 18. Collect additive ground light pools, volumetric headlamp cones & local neon PointLights once
    //     so bright sunny desert eras stay razor-crisp with ZERO yellow/cyan ground puddles!
    lightPoolRecords.length = 0;
    volumetricBeamRecords.length = 0;
    localNightPointLights.length = 0;
    const poolTex = kits.textures.getLightPoolTexture();
    const seenPoolMats = new Set<THREE.MeshBasicMaterial>();
    const seenBeamMats = new Set<THREE.ShaderMaterial>();
    const campfirePoolMat = campfireLightPool?.material as THREE.MeshBasicMaterial | undefined;
    const driveInBeamMat = driveInBeamMesh?.material as THREE.ShaderMaterial | undefined;
    const excludedLights = new Set<THREE.PointLight>(
      [campfirePointLight, goldenSpikeLight, mesaBounceLight, moonMesaFillLight, moonCanyonFillLight].filter(
        (l): l is THREE.PointLight => l !== null
      )
    );
    root.traverse((obj) => {
      if (obj instanceof THREE.PointLight && !excludedLights.has(obj)) {
        localNightPointLights.push({ light: obj, baseIntensity: obj.intensity });
      } else if (obj instanceof THREE.Mesh) {
        if (
          obj.material instanceof THREE.MeshBasicMaterial &&
          obj.material.blending === THREE.AdditiveBlending &&
          obj.material.map === poolTex &&
          obj.material !== campfirePoolMat &&
          !seenPoolMats.has(obj.material)
        ) {
          seenPoolMats.add(obj.material);
          lightPoolRecords.push({ mat: obj.material, baseOpacity: obj.material.opacity });
        } else if (
          obj.material instanceof THREE.ShaderMaterial &&
          obj.material.uniforms?.uBeamColor &&
          obj.material.uniforms?.uOpacity &&
          obj.material !== driveInBeamMat &&
          !seenBeamMats.has(obj.material)
        ) {
          seenBeamMats.add(obj.material);
          volumetricBeamRecords.push({
            mat: obj.material,
            baseOpacity: Number(obj.material.uniforms.uOpacity.value ?? 0.12),
          });
        }
      }
    });
  }

  // --------------------------------------------------------------------------
  // Pure Deterministic Pose Evaluator (Safe for Scrubbing & Split-Screen Compare!)
  // --------------------------------------------------------------------------

  function evaluatePose(
    eraFloat: number,
    transitionPhase: EraTransitionPhase,
    overrides: StudioOverrides,
    _revealRadius: number
  ): void {
    const clampedEra = Math.max(0, Math.min(4, eraFloat));
    lastLightUp = transitionPhase.lightUpProgress;
    lastPlinthMode = overrides.plinthMode;

    // 0. Evaluate deterministic era lighting FIRST so all radiance maps, ground pools & neon stay 100% synced!
    const light = getEraLightProfile(clampedEra, transitionPhase, overrides);

    // 1. Update Seamless Terrain paving progression & Plinth Cutaway Mode
    if (terrainHandle) {
      const pavingStops = [0.0, 0.22, 0.68, 0.94, 1.0];
      const i0 = Math.floor(clampedEra);
      const i1 = Math.min(4, i0 + 1);
      const paving = lerp(pavingStops[i0], pavingStops[i1], smootherstep(0, 1, clampedEra - i0));
      terrainHandle.setEraPaving(paving);
      terrainHandle.setPlinthMode(overrides.plinthMode);
      terrainHandle.setHorizonColor(light.skyHorizonColor);
    }
    if (waterHandle) {
      waterHandle.setPlinthMix(overrides.plinthMode === 'plinth' ? 1.0 : 0.0);
      waterHandle.setHorizonColor(light.skyHorizonColor);
      waterHandle.setSun(light.sunDirection, light.sunColor, light.nightFactor);
    }

    // 2. Drive High-Density Real Flagstaff OSM Town District, Road/Rail Network & Parks!
    cityDistrict?.evaluate(clampedEra, transitionPhase, [ANCHOR_X, ANCHOR_Z]);
    roadNetwork?.evaluate(clampedEra);
    waterAndParks?.evaluate(clampedEra);

    // Bind active era's baked 512x512 Streetlight & Route 66 Neon Radiance Map strictly scaled by nightFactor
    // (ZERO daytime yellow/cyan ground puddles in sunny 1848/1869/1926/2026; full blazing neon in 1955 blue-hour!)
    const nightLampWeight = smoothstep(0.22, 0.60, light.nightFactor);
    const nightPoolScale = nightLampWeight * transitionPhase.lightUpProgress;
    if (kitsRef) {
      const radIdx = Math.max(0, Math.min(4, Math.round(clampedEra)));
      const activeRad = eraRadiance[radIdx];
      if (activeRad) {
        const eraStrengths = [0.22, 0.24, 0.28, 0.36, 0.30];
        const strength = eraStrengths[radIdx] * (0.28 + 0.72 * transitionPhase.lightUpProgress) * nightLampWeight;
        activeRad.apply(kitsRef, strength);
      }
    }

    // Scale EVERY additive streetlamp/neon/EV ground pool cleanly off in sunny daylight!
    for (let i = 0; i < lightPoolRecords.length; i++) {
      const rec = lightPoolRecords[i];
      rec.mat.opacity = rec.baseOpacity * nightPoolScale;
      rec.mat.visible = nightPoolScale > 0.005;
    }
    if (campfireLightPool) {
      const cpMat = campfireLightPool.material as THREE.MeshBasicMaterial;
      const pioneerWarmth = (1.0 - smoothstep(0.0, 0.85, clampedEra)) * 0.24;
      const cpScale = Math.max(pioneerWarmth, nightPoolScale);
      cpMat.opacity = 0.72 * cpScale;
      cpMat.visible = cpScale > 0.005;
    }

    // Scale volumetric headlamp cones & local neon/interior PointLights cleanly by nightFactor
    for (let i = 0; i < volumetricBeamRecords.length; i++) {
      const rec = volumetricBeamRecords[i];
      rec.mat.uniforms.uOpacity.value = rec.baseOpacity * nightPoolScale;
    }
    const localLightScale = 0.06 + 0.94 * nightPoolScale;
    for (let i = 0; i < localNightPointLights.length; i++) {
      const rec = localNightPointLights[i];
      rec.light.intensity = rec.baseIntensity * localLightScale;
    }

    // Keep cool nocturnal moonlight mesa fills strictly off in sunny desert daylight!
    const moonFillScale = smoothstep(0.34, 0.72, light.nightFactor);
    if (moonMesaFillLight) {
      moonMesaFillLight.intensity = 3.6 * moonFillScale;
      moonMesaFillLight.visible = moonFillScale > 0.005;
    }
    if (moonCanyonFillLight) {
      moonCanyonFillLight.intensity = 2.6 * moonFillScale;
      moonCanyonFillLight.visible = moonFillScale > 0.005;
    }

    // 3. Permanent Anchor is ALWAYS standing at 100% scale across all 5 eras!
    if (anchorGroup) {
      anchorGroup.visible = true;
    }

    // 4. Evaluate Radial Anchor-Outward Demolition & Floor-by-Floor Extrusion Wave for Hero Props
    const inTrans = transitionPhase.inTransition;
    const fromEra = transitionPhase.fromEra;
    const toEra = transitionPhase.toEra;

    for (let i = 0; i < eraProps.length; i++) {
      const entry = eraProps[i];
      if (!inTrans) {
        const active = fromEra >= entry.minEra && fromEra <= entry.maxEra;
        entry.object.visible = active;
        if (active) {
          entry.object.scale.set(1, 1, 1);
          entry.object.position.y = entry.baseY;
        }
        continue;
      }

      const inFrom = fromEra >= entry.minEra && fromEra <= entry.maxEra;
      const inTo = toEra >= entry.minEra && toEra <= entry.maxEra;

      if (inFrom && inTo) {
        entry.object.visible = true;
        entry.object.scale.set(1, 1, 1);
        entry.object.position.y = entry.baseY;
      } else if (inFrom && !inTo) {
        const normDist = Math.min(1.0, entry.distFromAnchor / 34.0);
        const delay = normDist * 0.36;
        const localDem = smootherstep(delay, delay + 0.56, transitionPhase.demolishProgress);
        const remain = 1.0 - localDem;
        entry.object.visible = remain > 0.015;
        if (entry.object.visible) {
          if (entry.smoothScale) {
            entry.object.scale.set(1, Math.max(0.01, remain), 1);
            entry.object.position.y = entry.baseY - localDem * 0.18;
          } else {
            entry.object.scale.set(1, 1, 1);
            entry.object.position.y = entry.baseY - localDem * 0.65;
          }
        }
      } else if (!inFrom && inTo) {
        const normDist = Math.min(1.0, entry.distFromAnchor / 34.0);
        const delay = normDist * 0.28;
        const localBuild = smootherstep(delay, delay + 0.64, transitionPhase.buildProgress);
        entry.object.visible = localBuild > 0.015;
        if (entry.object.visible) {
          if (entry.smoothScale) {
            entry.object.scale.set(1, Math.max(0.01, localBuild), 1);
            entry.object.position.y = entry.baseY - (1.0 - localBuild) * 0.14;
          } else {
            entry.object.scale.set(1, 1, 1);
            entry.object.position.y = entry.baseY - (1.0 - localBuild) * 0.5;
          }
        }
      } else {
        entry.object.visible = false;
      }
    }

    // 5. Drive Per-Era 3D Golden Scaffolding Rigs
    for (const eraKey of [1, 2, 3, 4]) {
      const rig = scaffoldRigs[eraKey];
      if (!rig) continue;
      const isTarget = inTrans && toEra === eraKey;
      rig.update(
        isTarget ? transitionPhase.scaffoldProgress : 0,
        isTarget ? transitionPhase.buildProgress : 0,
        isTarget ? 1.0 : 0.0
      );
    }

    // 6. Era-Specific Micro-Life Visibility (Deterministic for Split-Screen Compare!)
    const nearestEra = Math.round(clampedEra);
    const activeEraForTraffic = inTrans
      ? transitionPhase.progress < 0.35
        ? fromEra
        : transitionPhase.progress > 0.65
          ? toEra
          : -1
      : nearestEra;

    if (era0MicroGroup) era0MicroGroup.visible = activeEraForTraffic === 0;
    if (era1MicroGroup) era1MicroGroup.visible = activeEraForTraffic === 1;
    if (era2MicroGroup) era2MicroGroup.visible = activeEraForTraffic === 2;
    if (era3MicroGroup) era3MicroGroup.visible = activeEraForTraffic === 3;
    if (era4MicroGroup) era4MicroGroup.visible = activeEraForTraffic === 4;

    // 7. Constellation visibility (shimmers at dark-sky twilight/night; cleanly hidden in bright sunny afternoon!)
    const starNightVis = smoothstep(0.32, 0.62, light.nightFactor);
    if (constellationHandle) {
      const constVis =
        !inTrans && nearestEra === 4
          ? starNightVis
          : inTrans && toEra === 4
            ? smootherstep(0.68, 0.98, transitionPhase.progress) * starNightVis
            : 0.0;
      constellationHandle.group.visible = constVis > 0.01;
    }

    // 8. Crane visibility during major mid-century / modern construction beats
    if (craneHandle) {
      const showCrane = inTrans && (toEra === 3 || toEra === 4) && transitionPhase.scaffoldProgress > 0.02;
      craneHandle.group.visible = showCrane;
    }

    // 9. Drive-In movie glow & projector beam scale cleanly with nightFactor + dusk lightUpProgress
    const driveInNight = smoothstep(0.24, 0.60, light.nightFactor);
    if (driveInUniforms) {
      driveInUniforms.uGlow.value = (0.18 + 1.02 * driveInNight) * (0.35 + 0.65 * transitionPhase.lightUpProgress);
    }
    if (driveInBeamMesh) {
      driveInBeamMesh.visible = driveInNight > 0.12 && transitionPhase.lightUpProgress > 0.35;
    }
  }

  // --------------------------------------------------------------------------
  // Continuous Closed-Form Micro-Life Animation (Zero Per-Frame GC Allocations)
  // --------------------------------------------------------------------------

  function evaluateMicroLife(
    wallTime: number,
    dt: number,
    eraFloat: number,
    overrides: StudioOverrides
  ): void {
    const clampedEra = Math.max(0, Math.min(4, eraFloat));

    // Smooth plinth transition if toggled interactively
    terrainHandle?.setPlinthMode(overrides.plinthMode, dt);

    // Continuous instanced OSM Flagstaff town traffic across avenues & streets
    roadNetwork?.updateTraffic(wallTime, clampedEra);

    // Alternating ruby-red BNSF railroad grade-crossing flashers (west_2026_town_aerial.jpg!)
    for (let i = 0; i < gradeCrossingFlashers.length; i++) {
      const fl = gradeCrossingFlashers[i];
      const pulse = Math.sin(wallTime * 5.2 + fl.phase) >= 0;
      fl.leftMat.emissiveIntensity = pulse ? 3.8 : 0.25;
      fl.rightMat.emissiveIntensity = pulse ? 0.25 : 3.8;
    }

    // Subtle electrical neon hum across all Route 66 neon strip signs (subtle glass in daylight, blazing HDR in 1955 blue-hour!)
    const neonHum = 0.95 + 0.05 * Math.sin(wallTime * 27.0);
    const neonNight = smoothstep(0.22, 0.60, lastNightFactor);
    const neonGain = (0.16 + 0.84 * neonNight) * (0.42 + 0.58 * lastLightUp);
    for (let i = 0; i < neonStripSignMats.length; i++) {
      neonStripSignMats[i].emissiveIntensity = 2.15 * neonHum * neonGain;
    }

    // 1. Anchor Campfire Flames, PointLight & Rising Embers (strongest in 1848, gentle warm hearth in 1869–2026!)
    const isPioneer = clampedEra < 0.75;
    const fireScale = isPioneer ? 1.0 : 0.62;
    const flicker =
      0.86 +
      0.11 * Math.sin(wallTime * 11.4) +
      0.06 * Math.sin(wallTime * 23.7 + 1.1);

    if (campfireCoreMesh) {
      const cMat = campfireCoreMesh.material as THREE.MeshStandardMaterial;
      cMat.emissiveIntensity = (isPioneer ? 3.4 : 2.2) * (0.9 + 0.14 * flicker);
    }
    if (campfireFlameOuter) {
      campfireFlameOuter.scale.set(
        fireScale * (0.94 + 0.08 * Math.sin(wallTime * 13.0)),
        fireScale * flicker * 1.08,
        fireScale * (0.94 + 0.08 * Math.cos(wallTime * 15.0))
      );
      campfireFlameOuter.rotation.y = wallTime * 1.4;
    }
    if (campfireFlameInner) {
      campfireFlameInner.scale.set(
        fireScale * 0.92,
        fireScale * (0.85 + 0.25 * Math.sin(wallTime * 18.2)),
        fireScale * 0.92
      );
    }
    if (campfireLightPool) {
      const pScale = fireScale * (0.96 + 0.06 * flicker);
      campfireLightPool.scale.set(pScale, 1, pScale);
    }
    if (campfirePointLight) {
      campfirePointLight.intensity = (isPioneer ? 3.8 : 2.1) * flicker * (0.35 + 0.65 * lastNightFactor);
    }
    if (campfireEmbers) {
      const posAttr = campfireEmbers.mesh.geometry.attributes.position as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      for (let i = 0; i < campfireEmbers.count; i++) {
        const phase = (wallTime * 0.34 * campfireEmbers.seeds[i * 3 + 1] + campfireEmbers.seeds[i * 3]) % 1.0;
        const swirl = campfireEmbers.seeds[i * 3 + 2];
        const isSpark = i < 24;
        const maxH = isSpark ? 3.6 * fireScale : 4.6 * fireScale;
        const spread = (isSpark ? 0.55 : 0.85) * phase;
        arr[i * 3] = Math.sin(phase * 6.5 + swirl + wallTime * 0.8) * spread;
        arr[i * 3 + 1] = 0.22 + phase * maxH;
        arr[i * 3 + 2] = Math.cos(phase * 5.8 + swirl) * spread;
      }
      posAttr.needsUpdate = true;
    }

    // Helper: position a road vehicle cleanly along Historic Route 66 (E/W Santa Fe Ave) + Canyon Arch Bridge
    const moveRoadVehicle = (spec: MovingCarSpec) => {
      const u = ((wallTime * spec.speed + spec.phase) % 1.0 + 1.0) % 1.0;
      const dir = spec.lane;
      const x = dir > 0 ? lerp(-36.0, 36.0, u) : lerp(36.0, -36.0, u);
      const laneOff = dir * 0.42;
      const z = route66CenterZ(x) + laneOff;
      const xNext = x + dir * 0.45;
      const zNext = route66CenterZ(xNext) + laneOff;
      const dxCanyon = Math.abs(x - canyonCenterX(z));
      const y = dxCanyon < 5.1 ? 0.58 : sampleWesternHeight(x, z) + 0.085;

      spec.group.position.set(x, y, z);
      spec.group.rotation.y = Math.atan2(xNext - x, zNext - z);

      if (spec.dustTrail) {
        spec.dustTrail.forEach((puff, idx) => {
          const pulse = 0.72 + 0.35 * Math.sin(wallTime * 8.0 + idx * 1.9 + spec.phase * 20.0);
          puff.scale.setScalar((0.7 + idx * 0.42) * pulse);
        });
      }
    };

    // Helper: position a high-speed vehicle on the Era 4 Divided 4-Lane Interstate I-40 Viaduct
    const moveInterstateVehicle = (spec: MovingCarSpec) => {
      const u = ((wallTime * spec.speed + spec.phase) % 1.0 + 1.0) % 1.0;
      const dir = spec.lane;
      const x = dir > 0 ? lerp(-35.2, 35.2, u) : lerp(35.2, -35.2, u);
      const laneOff = dir * 0.92;
      const z = interstateCenterZ(x) + laneOff;
      const y = interstateDeckY(x) + 0.28;
      const xNext = x + dir * 0.6;
      const zNext = interstateCenterZ(xNext) + laneOff;
      const yNext = interstateDeckY(xNext) + 0.28;

      spec.group.position.set(x, y, z);
      spec.group.lookAt(xNext, yNext, zNext);
    };

    // 2. Era 0: Slowly moving Covered Wagon Caravan past Oasis Cottonwood + Canyon Rim Lone Lantern Rider
    for (const cw of wagonCaravan) {
      const u = ((wallTime * cw.speed + cw.phase) % 1.0 + 1.0) % 1.0;
      const x = lerp(33.5, -33.5, u);
      const z = oasisTrailCenterZ(x) + Math.sin(x * 0.25) * 0.22;
      const xNext = x - 0.6;
      const zNext = oasisTrailCenterZ(xNext);
      const y = sampleWesternHeight(x, z) + 0.02;
      cw.group.position.set(x, y, z);
      cw.group.rotation.y = Math.atan2(xNext - x, zNext - z);
      cw.group.rotation.z = Math.sin(wallTime * 4.2 + cw.phase * 15.0) * 0.03;
    }

    if (loneRiderGroup) {
      const rPhase = (wallTime * 0.042) % 1.0;
      const rz = lerp(-16.5, 11.5, Math.sin(rPhase * Math.PI));
      const rx = canyonCenterX(rz) - 5.2;
      const ry = sampleWesternHeight(rx, rz);
      loneRiderGroup.position.set(rx, ry, rz);
      const dirZ = Math.cos(rPhase * Math.PI) >= 0 ? 1 : -1;
      loneRiderGroup.rotation.y = dirZ > 0 ? 0 : Math.PI;
      loneRiderGroup.position.y += Math.abs(Math.sin(wallTime * 7.5)) * 0.05;
    }

    // 3. Era 1: 1869 4-4-0 Steam Express + Curl-Noise Steam + Golden Spike Flash
    const railY = 0.64;
    if (steam1869Train) {
      const u = ((wallTime * 0.062) % 1.0 + 1.0) % 1.0;
      const tx = lerp(-32.0, 38.0, u);
      steam1869Train.position.set(tx, railY, RAIL_Z);
      if (steam1869Puffs) {
        updateSteamPuffs(steam1869Puffs, wallTime, 0.78, 1.38);
      }
    }
    if (goldenSpikeFlashMesh && goldenSpikeRingMesh && goldenSpikeLight) {
      const cycle = (wallTime * 0.38) % 1.0;
      const burst = Math.exp(-Math.pow((cycle - 0.24) * 7.5, 2.0));
      goldenSpikeFlashMesh.scale.setScalar(0.92 + burst * 0.24);
      goldenSpikeRingMesh.scale.setScalar(0.75 + cycle * 1.15);
      const rMat = goldenSpikeRingMesh.material as THREE.MeshStandardMaterial;
      rMat.emissiveIntensity = (1.0 - cycle) * (0.75 + burst * 1.4);
      goldenSpikeLight.intensity = 1.0 + burst * 1.9;
    }
    if (era1TownWagon) {
      const u = ((wallTime * 0.024 + 0.3) % 1.0 + 1.0) % 1.0;
      const x = lerp(-24.0, 14.0, u);
      const z = oasisTrailCenterZ(x);
      era1TownWagon.position.set(x, sampleWesternHeight(x, z) + 0.02, z);
      era1TownWagon.rotation.y = Math.atan2(0.5, oasisTrailCenterZ(x + 0.5) - z);
    }

    // 4. Era 2: 1926 Ford Model Ts + Ranch Windmill + Freight Train
    for (const c of era2Cars) moveRoadVehicle(c);
    if (windmillWheel) {
      windmillWheel.rotation.z = -wallTime * 1.65;
    }
    if (freight1926Train) {
      const u = ((wallTime * 0.050 + 0.25) % 1.0 + 1.0) % 1.0;
      freight1926Train.position.set(lerp(-30.0, 38.0, u), railY, RAIL_Z);
      if (freight1926Puffs) {
        updateSteamPuffs(freight1926Puffs, wallTime, 0.78, 1.38);
      }
    }

    // 5. Era 3: 1955 Pastel Cruisers + Super Chief Streamliner + Drive-In Flicker + Starlight Neon
    for (const c of era3Cars) moveRoadVehicle(c);
    if (superChiefTrain) {
      const u = ((wallTime * 0.082 + 0.15) % 1.0 + 1.0) % 1.0;
      superChiefTrain.position.set(lerp(-30.0, 38.0, u), railY, RAIL_Z);
    }
    if (driveInUniforms) {
      driveInUniforms.uTime.value = wallTime;
    }
    if (driveInBeamMesh) {
      const bMat = driveInBeamMesh.material as THREE.ShaderMaterial;
      const beamNight = smoothstep(0.24, 0.60, lastNightFactor);
      bMat.uniforms.uOpacity.value =
        (0.09 + 0.04 * Math.sin(wallTime * 14.5) * Math.cos(wallTime * 5.2)) * beamNight;
    }
    if (starlightSignMat) {
      const hum = 0.95 + 0.05 * Math.sin(wallTime * 29.0);
      const starNeonNight = smoothstep(0.22, 0.60, lastNightFactor);
      starlightSignMat.emissiveIntensity =
        2.10 * hum * (0.18 + 0.82 * starNeonNight) * (0.42 + 0.58 * lastLightUp);
    }

    // 6. Era 4: Interstate EVs/Semis + Wind Turbines + BNSF Container Train + Observatory + Constellation
    for (const v of era4Vehicles) moveInterstateVehicle(v);
    if (containerTrain) {
      const u = ((wallTime * 0.060 + 0.45) % 1.0 + 1.0) % 1.0;
      containerTrain.position.set(lerp(-28.0, 38.0, u), railY, RAIL_Z);
    }
    for (let i = 0; i < windTurbineRotors.length; i++) {
      windTurbineRotors[i].rotation.z = -wallTime * (1.28 + i * 0.08) - i * 1.1;
      const blink = 0.35 + 0.65 * Math.pow(Math.sin(wallTime * 2.1 + i * 0.4) * 0.5 + 0.5, 4.0);
      windTurbineBeacons[i].emissiveIntensity = (0.8 + blink * 2.8) * (0.45 + 0.55 * smoothstep(0.20, 0.62, lastNightFactor));
    }
    if (observatoryDome) {
      observatoryDome.rotation.y = Math.sin(wallTime * 0.18) * 0.85 - 0.35;
    }
    if (evChargeRingMat) {
      const evNight = smoothstep(0.22, 0.60, lastNightFactor);
      evChargeRingMat.emissiveIntensity = (0.65 + 1.35 * evNight) + (0.6 + 1.0 * evNight) * (Math.sin(wallTime * 3.2) * 0.5 + 0.5);
    }
    if (constellationHandle) {
      const starNight = smoothstep(0.32, 0.62, lastNightFactor);
      const vis =
        clampedEra >= 3.65 ? smootherstep(3.65, 3.96, clampedEra) * lastLightUp * starNight : 0.0;
      constellationHandle.update(wallTime, vis);
    }

    // 7. Crane animation when visible during transitions
    if (craneHandle && craneHandle.group.visible) {
      craneHandle.update(wallTime, 1.0);
    }

    // 8. Weather Particles (Golden desert dust in 1926 or Studio Weather Override!)
    if (weatherRig) {
      let mode: 'none' | 'rain' | 'snow' | 'blossom' | 'dust' = 'none';
      let intensity = lastWeatherIntensity;

      if (overrides.weather === 'rain') {
        mode = 'rain';
        intensity = 0.85;
      } else if (overrides.weather === 'snow') {
        mode = 'snow';
        intensity = 0.8;
      } else if (overrides.weather === 'mist') {
        mode = 'dust';
        intensity = 0.65;
      } else if (overrides.weather === 'auto') {
        const era2Dist = Math.abs(clampedEra - 2.0);
        if (era2Dist < 0.72) {
          mode = 'dust';
          intensity = (1.0 - era2Dist / 0.72) * 0.52;
        }
      }
      tmpPosA.set(0, 0, 0);
      weatherRig.update(wallTime, dt, mode, intensity, tmpPosA);
    }

    // 9. Canyon Diablo Creek Water Shader & Era-Synced Reflections (night-gated so sunny canyon water stays natural!)
    if (waterHandle) {
      waterHandle.update(wallTime);
      waterHandle.setHorizonColor(lastHorizonColor);
      waterHandle.setSun(lastSunDir, lastSunCol, lastNightFactor);

      const cRailX = canyonCenterX(RAIL_Z);
      const cRoadX = canyonCenterX(route66CenterZ(21.4));
      const eIdx = Math.round(clampedEra);
      const waterReflNight = smoothstep(0.22, 0.60, lastNightFactor);

      reflectionLights[0].position.set(ANCHOR_X + 1.4, 2.2, ANCHOR_Z + 0.6);
      reflectionLights[0].color.set('#ff9946');
      reflectionLights[0].intensity = 0.35 * waterReflNight;

      let activeTrainX = cRailX;
      if (eIdx === 1 && steam1869Train) activeTrainX = steam1869Train.position.x + 1.4;
      else if (eIdx === 2 && freight1926Train) activeTrainX = freight1926Train.position.x + 1.4;
      else if (eIdx === 3 && superChiefTrain) activeTrainX = superChiefTrain.position.x + 1.5;
      else if (eIdx === 4 && containerTrain) activeTrainX = containerTrain.position.x + 1.3;

      reflectionLights[1].position.set(activeTrainX, 1.6, RAIL_Z);
      reflectionLights[1].color.set(eIdx === 4 ? '#cfe4ff' : '#ffd27a');
      reflectionLights[1].intensity = eIdx >= 1 ? 0.55 * lastLightUp * waterReflNight : 0.0;

      reflectionLights[2].position.set(cRoadX, 2.0, route66CenterZ(cRoadX));
      reflectionLights[2].color.set(eIdx === 3 ? '#38ccc6' : eIdx === 4 ? '#38b2d8' : '#e6b468');
      reflectionLights[2].intensity = (eIdx >= 2 ? 0.42 : 0.15) * lastLightUp * waterReflNight;

      reflectionLights[3].position.set(canyonCenterX(22.0), 3.8, 22.0);
      reflectionLights[3].color.set(eIdx === 4 ? '#80c8e8' : '#d88856');
      reflectionLights[3].intensity = (eIdx === 4 ? 0.42 : 0.10) * lastLightUp * waterReflNight;

      waterHandle.setReflectionLights(reflectionLights.slice(0, 4));
    }

    // 10. Sync Mesa Twilight Bounce Light color & intensity smoothly across eraFloat & nightFactor
    if (mesaBounceLight) {
      const mesaHexes = ['#e88246', '#f49250', '#e69a5c', '#eb826a', '#8eb2de'];
      const m0 = Math.min(4, Math.floor(clampedEra));
      const m1 = Math.min(4, Math.ceil(clampedEra));
      const mT = smootherstep(0, 1, clampedEra - m0);
      mesaBounceLight.color.set(mesaHexes[m0]).lerp(tmpColorA.set(mesaHexes[m1]), mT);
      const mesaNight = smoothstep(0.22, 0.64, lastNightFactor);
      mesaBounceLight.intensity = (0.55 + 3.45 * mesaNight) * (0.58 + 0.42 * lastLightUp);
    }

    void audioCueCb;
  }

  // --------------------------------------------------------------------------
  // Era Lighting & Atmospheric Mood Synthesizer (Daylight-Majority Southwest + 1955 Cobalt Blue-Hour!)
  // --------------------------------------------------------------------------

  function getEraLightProfile(
    eraFloat: number,
    transitionPhase: EraTransitionPhase,
    overrides: StudioOverrides
  ): LightingState {
    const clamped = Math.max(0, Math.min(4, eraFloat));
    const i0 = Math.min(4, Math.floor(clamped));
    const i1 = Math.min(4, Math.ceil(clamped));
    const mixT = smootherstep(0, 1, clamped - i0);

    const eraA = WESTERN_DESCRIPTOR.eras[i0];
    const eraB = WESTERN_DESCRIPTOR.eras[i1];
    const domEra = mixT < 0.5 ? eraA : eraB;

    const bloomByEra = [0.46, 0.42, 0.44, 0.64, 0.46];
    const baseNight = lerp(eraA.defaultNightFactor, eraB.defaultNightFactor, mixT);
    const baseWeatherInt = lerp(eraA.weatherIntensity, eraB.weatherIntensity, mixT);
    const bloomBase = lerp(bloomByEra[i0], bloomByEra[i1], mixT);

    // Smoothly interpolate baseNightFactor FIRST so transitions sweep organically through golden desert sunset!
    const result = buildStandardEraLighting({
      gradePreset: eraA.gradePreset as ColorGradePreset,
      baseNightFactor: baseNight,
      baseWeather: eraA.weather,
      baseWeatherIntensity: baseWeatherInt,
      transitionPhase,
      overrides,
      bloomBase,
    });

    // Smoothly blend discrete grade/weather fields when between two eras (ZERO step at mixT = 0.5!)
    if (i0 !== i1 && mixT > 0.001) {
      const other = buildStandardEraLighting({
        gradePreset: eraB.gradePreset as ColorGradePreset,
        baseNightFactor: baseNight,
        baseWeather: eraB.weather,
        baseWeatherIntensity: baseWeatherInt,
        transitionPhase,
        overrides,
        bloomBase,
      });
      result.skyTopColor.lerp(other.skyTopColor, mixT);
      result.skyHorizonColor.lerp(other.skyHorizonColor, mixT);
      result.fogColor.lerp(other.fogColor, mixT);
      result.fogDensity = lerp(result.fogDensity, other.fogDensity, mixT);
      result.wetness = lerp(result.wetness, other.wetness, mixT);
      result.gradeShadows.lerp(other.gradeShadows, mixT);
      result.gradeHighlights.lerp(other.gradeHighlights, mixT);
      result.saturation = lerp(result.saturation, other.saturation, mixT);
      result.contrast = lerp(result.contrast, other.contrast, mixT);
      result.gradePreset = domEra.gradePreset as ColorGradePreset;
      result.weather = domEra.weather;
      result.weatherIntensity = baseWeatherInt;
    }

    // Smooth continuous era bell weights & solar-phase weights (100% C2 continuous across eraFloat!)
    const e0W = 1.0 - smoothstep(0.0, 0.85, Math.abs(clamped - 0.0));
    const e1W = 1.0 - smoothstep(0.0, 0.85, Math.abs(clamped - 1.0));
    const e2W = 1.0 - smoothstep(0.0, 0.85, Math.abs(clamped - 2.0));
    const e3W = 1.0 - smoothstep(0.0, 0.85, Math.abs(clamped - 3.0));
    const e4W = 1.0 - smoothstep(0.0, 0.85, Math.abs(clamped - 4.0));

    const dayAmt = 1.0 - smoothstep(0.22, 0.58, result.nightFactor);
    const blueHourAmt =
      smoothstep(0.34, 0.62, result.nightFactor) * (1.0 - smoothstep(0.74, 0.92, result.nightFactor));
    const deepNightAmt = smoothstep(0.68, 0.90, result.nightFactor);

    // Warm stratified red-rock terracotta ground bounce in sunlit desert; deep sandstone bounce at dusk/night
    if (dayAmt > 0.01) {
      result.hemiGroundColor.lerp(tmpColorA.set('#8b5336'), dayAmt * 0.46);
    }

    if (overrides.timeOfDay === null) {
      // Era 0 (1848): Warm golden-hour desert afternoon (0.20) — sunlit Navajo mesas, white wagons, emerald oasis!
      if (e0W > 0.01 && dayAmt > 0.01) {
        const w = e0W * dayAmt;
        result.sunColor.lerp(tmpColorA.set('#ffcf8e'), w * 0.28);
        result.skyTopColor.lerp(tmpColorA.set('#2c6ab4'), w * 0.16);
        result.skyHorizonColor.lerp(tmpColorA.set('#e8c49a'), w * 0.24);
        result.fogDensity = lerp(result.fogDensity, 0.0030, w * 0.80);
      }

      // Era 1 (1869): Bright high-noon Arizona canyon sunlight (0.08, west_1869_rail.jpg!)
      if (e1W > 0.01 && dayAmt > 0.01) {
        const w = e1W * dayAmt;
        result.sunColor.lerp(tmpColorA.set('#fff5e2'), w * 0.18);
        result.skyTopColor.lerp(tmpColorA.set('#2268c2'), w * 0.26);
        result.skyHorizonColor.lerp(tmpColorA.set('#c2ddf5'), w * 0.22);
        result.fogDensity = lerp(result.fogDensity, 0.0028, w * 0.85);
      }

      // Era 2 (1926): Crisp sunny Southwest desert daylight (0.10, west_1926_route66.jpg — clear desert sky, no heavy fog!)
      if (e2W > 0.01 && dayAmt > 0.01) {
        const w = e2W * dayAmt;
        result.skyTopColor.lerp(tmpColorA.set('#266bc0'), w * 0.22);
        result.skyHorizonColor.lerp(tmpColorA.set('#d4e0ec'), w * 0.22);
        if (overrides.weather === 'auto') {
          result.fogDensity = lerp(result.fogDensity, 0.0036, w * 0.88);
        }
      }

      // Era 3 (1955): Vibrant deep-sunset cobalt blue-hour (0.62) — neon blazes while mesas & 393 OSM buildings shine!
      if (e3W > 0.01 && blueHourAmt > 0.01) {
        const w = e3W * blueHourAmt;
        result.skyTopColor.lerp(tmpColorA.set('#0c1b46'), w * 0.72);
        result.skyHorizonColor.lerp(tmpColorA.set('#443466'), w * 0.54);
        result.skyHorizonColor.lerp(tmpColorA.set('#6e4868'), w * 0.24);
        result.sunColor.lerp(tmpColorA.set('#f4aa78'), w * 0.36);
        result.sunIntensity += 0.24 * w;
        result.hemiSkyColor.lerp(tmpColorA.set('#4f72b4'), w * 0.58);
        result.hemiGroundColor.lerp(tmpColorA.set('#683834'), w * 0.55);
        result.hemiIntensity += 0.26 * w;
        result.ambientIntensity += 0.10 * w;
        result.fogDensity = lerp(result.fogDensity, 0.0040, w * 0.80);
        result.saturation = lerp(result.saturation, 1.15, w);
      }

      // Era 4 (2026): Bright crisp Southwest afternoon (0.14, west_2026_town_aerial.jpg!)
      if (e4W > 0.01 && dayAmt > 0.01) {
        const w = e4W * dayAmt;
        result.sunColor.lerp(tmpColorA.set('#fff0d6'), w * 0.18);
        result.skyTopColor.lerp(tmpColorA.set('#2468be'), w * 0.24);
        result.skyHorizonColor.lerp(tmpColorA.set('#c4ddf4'), w * 0.20);
        result.fogDensity = lerp(result.fogDensity, 0.0029, w * 0.85);
      }
    }

    // Crisp Flagstaff Dark-Sky midnight moonlight polish if manual 24h Solar Dial is dragged to deep night
    if (deepNightAmt > 0.01) {
      result.hemiIntensity += 0.30 * deepNightAmt;
      result.ambientIntensity += 0.12 * deepNightAmt;
      result.sunIntensity += 0.32 * deepNightAmt;
      result.skyTopColor.lerp(tmpColorA.set('#04081a'), deepNightAmt * 0.85);
      result.skyHorizonColor.lerp(tmpColorA.set('#0f1936'), deepNightAmt * 0.85);
      result.hemiSkyColor.lerp(tmpColorA.set('#3c5a94'), deepNightAmt * 0.72);
      result.hemiGroundColor.lerp(tmpColorA.set('#543026'), deepNightAmt * 0.65);
    }

    result.fogColor.copy(result.skyHorizonColor);

    lastHorizonColor.copy(result.skyHorizonColor);
    lastSunDir.copy(result.sunDirection);
    lastSunCol.copy(result.sunColor);
    lastNightFactor = result.nightFactor;
    lastWeatherIntensity = result.weatherIntensity;
    terrainHandle?.setHorizonColor(result.skyHorizonColor);

    return result;
  }

  // --------------------------------------------------------------------------
  // 4 Cinematic Camera Presets (overview, anchor, street, landmark) — 100% C2 Continuous!
  // --------------------------------------------------------------------------

  function getCameraTarget(preset: CameraPresetId, eraFloat: number): CameraTargetPose {
    const e = Math.max(0, Math.min(4, eraFloat));
    switch (preset) {
      case 'anchor':
        // Intimate macro close-up of the Oasis Cottonwood, glowing campfire & Red Sandstone Arch
        return {
          position: new THREE.Vector3(-0.6, 6.2, 14.4),
          target: new THREE.Vector3(-8.4, 1.8, 5.4),
          fov: 35,
          tiltFocusY: 0.50,
          tiltBlur: 1.02,
        };
      case 'street':
        // Full Route 66 Neon Main Street Strip, Santa Fe Depot, Googie Diner & Starlight Motel vista!
        return {
          position: new THREE.Vector3(10.5, 7.6, 13.8),
          target: new THREE.Vector3(-5.2, 1.8, -3.2),
          fov: 38,
          tiltFocusY: 0.49,
          tiltBlur: 0.94,
        };
      case 'landmark': {
        // C2-smooth transition across Canyon Diablo Trestle (0..2) -> 1955 Neon & Drive-In (3) -> 2026 I-40 & Mesas (4)
        const pEarly = new THREE.Vector3(31.5, 9.6, 11.8);
        const tEarly = new THREE.Vector3(18.5, 0.9, -2.8);
        const pMid = new THREE.Vector3(-6.2, 10.5, 19.5);
        const tMid = new THREE.Vector3(-12.5, 2.2, -2.5);
        const pMod = new THREE.Vector3(16.5, 14.2, 33.5);
        const tMod = new THREE.Vector3(-10.5, 5.5, -14.0);

        if (e <= 3.0) {
          const u = smootherstep(2.0, 3.0, e);
          return {
            position: pEarly.lerp(pMid, u),
            target: tEarly.lerp(tMid, u),
            fov: lerp(37, 40, u),
            tiltFocusY: 0.48,
            tiltBlur: 0.92,
          };
        }
        const u = smootherstep(3.0, 4.0, e);
        return {
          position: pMid.lerp(pMod, u),
          target: tMid.lerp(tMod, u),
          fov: lerp(40, 41, u),
          tiltFocusY: lerp(0.48, 0.46, u),
          tiltBlur: lerp(0.92, 0.82, u),
        };
      }
      case 'overview':
      default:
        // In Sculpted Walnut Plinth mode, frame the entire r=41 circular museum cutaway base cleanly!
        if (lastPlinthMode === 'plinth') {
          return {
            position: new THREE.Vector3(44.0, 35.0, 52.0),
            target: new THREE.Vector3(-2.5, -1.0, -1.0),
            fov: 44,
            tiltFocusY: 0.48,
            tiltBlur: 0.78,
          };
        }
        // Commanding full-world aerial overview framing dense Flagstaff OSM Route 66 town, multi-track railyard,
        // Googie Diner & Starlight Motel, Canyon Diablo bridges, southern I-40 bypass & towering Northern Red-Rock Mesas!
        return {
          position: new THREE.Vector3(23.5, 22.8, 35.5),
          target: new THREE.Vector3(-4.2, 1.3, -2.2),
          fov: 40,
          tiltFocusY: 0.48,
          tiltBlur: 0.88,
        };
    }
  }

  return {
    descriptor: WESTERN_DESCRIPTOR,
    group: root,
    init,
    evaluatePose,
    evaluateMicroLife,
    getCameraTarget,
    getWaterUniforms() {
      return waterHandle?.uniforms ?? {};
    },
    getEraLightProfile,
    setAudioCueCallback(cb) {
      audioCueCb = cb;
    },
  };
}
