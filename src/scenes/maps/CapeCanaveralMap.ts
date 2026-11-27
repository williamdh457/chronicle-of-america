import * as THREE from 'three';
import type {
  AudioCueEvent,
  CameraPresetId,
  CameraTargetPose,
  DioramaMapModule,
  EraTransitionPhase,
  LightingState,
  MicroMapDescriptor,
  SceneKits,
  StudioOverrides,
} from '../../core/contracts';
import type { DisposableScope } from '../../core/DisposableScope';
import { buildStandardEraLighting } from '../../core/ResinRenderer';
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
  type RealWaterAndParksHandle,
  type StreetlightPoint,
  type StreetlightRadianceHandle,
} from '../../core/RealCityKit';
import {
  CANAVERAL_FOOTPRINTS,
  CANAVERAL_LANDMARKS,
  CANAVERAL_POLYGONS,
  CANAVERAL_ROADS,
} from '../../data/osm/canaveralRealWorld';

// ============================================================================
// 1. Constants, Deterministic PRNG & Real-OSM Florida Space Coast Geography
// ============================================================================

const ANCHOR_X = CANAVERAL_LANDMARKS.lighthouse1868[0]; // -13.01
const ANCHOR_Z = CANAVERAL_LANDMARKS.lighthouse1868[1]; // +11.50
const VAB_POS: readonly [number, number] = [CANAVERAL_LANDMARKS.vab[0], CANAVERAL_LANDMARKS.vab[1]]; // [-6.04, -10.78]
const LCC_POS: readonly [number, number] = [-2.25, -8.35]; // Brutalist LCC SE of VAB facing Crawlerway & parking lots
const PRESS_SITE_POS: readonly [number, number] = [CANAVERAL_LANDMARKS.pressSite[0], CANAVERAL_LANDMARKS.pressSite[1]]; // [2.28, -2.47]
const CLOCK_POS: readonly [number, number] = [4.34, -4.12];
const LC39A_POS: readonly [number, number] = [CANAVERAL_LANDMARKS.lc39aPad[0], CANAVERAL_LANDMARKS.lc39aPad[1]]; // [16.46, -10.42]
const HIF_POS: readonly [number, number] = [CANAVERAL_LANDMARKS.lc39aHif[0], CANAVERAL_LANDMARKS.lc39aHif[1]]; // [16.38, -1.89]
const ARTEMIS_POS: readonly [number, number] = [6.4, -18.2];
const LZ1_POS: readonly [number, number] = [CANAVERAL_LANDMARKS.lz1Pad[0], CANAVERAL_LANDMARKS.lz1Pad[1]]; // [15.0, 13.01]
const LZ2_POS: readonly [number, number] = [CANAVERAL_LANDMARKS.lz2Pad[0], CANAVERAL_LANDMARKS.lz2Pad[1]]; // [10.48, 8.17]
const SLF_START: readonly [number, number] = [-35.4, -33.2];
const SLF_END: readonly [number, number] = [-26.2, -9.8];
const SLF_CENTER: readonly [number, number] = [
  (SLF_START[0] + SLF_END[0]) * 0.5,
  (SLF_START[1] + SLF_END[1]) * 0.5,
];
const SLF_YAW = Math.atan2(SLF_END[0] - SLF_START[0], SLF_END[1] - SLF_START[1]);
const PLINTH_RADIUS = 42.0;
const OUTER_RADIUS = 88.0;

function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function smootherstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** Center X of the curving Banana River Barge Canal linking VAB Turn Basin south to Banana River Lagoon */
function bargeCanalCenterX(z: number): number {
  return -1.45 + Math.sin((z - 2.0) * 0.14) * 0.52;
}

/** Half-width of the Banana River Barge Canal (wide enough for crisp deep sapphire water!) */
function bargeCanalHalfWidth(z: number): number {
  return 1.82 + Math.max(0, (z - 17.5) * 0.26);
}

/** Authentic curving Cape Canaveral Atlantic barrier headland coastline X at world Z */
function atlanticCoastX(z: number): number {
  const capeBulge = Math.exp(-Math.pow((z - 4.0) * 0.058, 2.0)) * 2.6;
  return (
    24.4 +
    capeBulge +
    Math.sin(z * 0.115 + 0.55) * 1.45 +
    Math.cos(z * 0.055 - 0.35) * 1.05 +
    Math.sin(z * 0.24) * 0.38
  );
}

/** Signed distance to axis-aligned box in XZ (negative inside, positive outside) */
function signedBoxDist2D(
  x: number,
  z: number,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number
): number {
  const dx = Math.max(minX - x, 0, x - maxX);
  const dz = Math.max(minZ - z, 0, z - maxZ);
  if (dx > 0 || dz > 0) return Math.hypot(dx, dz);
  return -Math.min(x - minX, maxX - x, z - minZ, maxZ - z);
}

/** Distance from point (x, z) to line segment (ax, az)-(bx, bz) */
function distToSegment2D(
  x: number,
  z: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): { dist: number; t: number } {
  const vx = bx - ax;
  const vz = bz - az;
  const lenSq = vx * vx + vz * vz;
  const t = lenSq > 1e-6 ? clamp(((x - ax) * vx + (z - az) * vz) / lenSq, 0, 1) : 0;
  const px = ax + vx * t;
  const pz = az + vz * t;
  return { dist: Math.hypot(x - px, z - pz), t };
}

/**
 * Pure deterministic Real-OSM Florida Barrier Coast & KSC Spaceport elevation heightfield (water = 0.0).
 * Sculpted to match real NASA aerials & canaveralRealWorld.ts:
 * - Deep Atlantic Ocean along East coast (x > 26.2)
 * - Sweeping Banana River Lagoon along West/SW coast (x < -25, z > 6 & south shore z > 26.2)
 * - Crisp rectangular VAB Turn Basin barge slip (x ∈ [-4.05, -0.35], z ∈ [-3.2, +2.0]) + Barge Canal south to Lagoon
 * - Northern coastal marshland lagoons (z < -25.5) & LC-39A perimeter drainage ponds
 * - Elevated 1868 Lighthouse headland (-13.01, +11.5), flat VAB/LCC/OPF/Parking campus,
 *   elevated octagonal LC-39A flame-trench mound (+16.46, -10.42) + 5° Dual-Lane Crawlerway ramp,
 *   flat SpaceX HIF & LZ-1/LZ-2 pads, and angled SLF Runway 15/33!
 */
function canaveralTerrainHeight(x: number, z: number): number {
  // Rolling gentle coastal barrier dune undulation
  const duneWave =
    Math.sin(x * 0.14 + z * 0.1) * 0.12 +
    Math.cos(x * 0.24 - z * 0.17) * 0.08 +
    Math.sin((x + z) * 0.07) * 0.08;

  let y = 0.58 + duneWave;

  // Elevated dune headland around the Permanent 1868 Lighthouse Anchor (-13.01, +11.5)
  const anchorDist = Math.hypot(x - ANCHOR_X, z - ANCHOR_Z);
  y += (1.0 - smoothstep(1.8, 7.6, anchorDist)) * 0.56;

  // Atlantic beach foredune berm running parallel to shoreline
  const coastX = atlanticCoastX(z);
  const beachBerm = Math.exp(-Math.pow((x - (coastX - 1.9)) * 0.48, 2.0)) * 0.22;
  y += beachBerm;

  // 1. Carve Sweeping SW/West Banana River Lagoon (matches real OSM polygon!)
  const swLagoonX = z > 5.0 ? -24.6 + Math.sin(z * 0.12) * 1.1 : -37.0 - (5.0 - z) * 0.25;
  const westLagoonT =
    smoothstep(4.5, 8.0, z) * (1.0 - smoothstep(swLagoonX - 1.2, swLagoonX + 2.2, x));
  const farWestLagoonT = 1.0 - smoothstep(-39.5, -35.8, x);
  const southCoastZ =
    x < 4.5
      ? 26.2 + Math.sin(x * 0.12) * 0.9
      : 26.2 + smoothstep(4.5, 22.0, x) * 5.8;
  const southLagoonT = smoothstep(southCoastZ - 1.6, southCoastZ + 2.4, z);
  const bananaRiverT = Math.max(westLagoonT, farWestLagoonT * 0.92, southLagoonT);
  if (bananaRiverT > 0.005) {
    const deepLagoon = -1.65 * bananaRiverT - 0.18;
    y = lerp(y, deepLagoon, bananaRiverT);
  }

  // 2. Carve Sculpted Straight-Edged VAB Turn Basin Barge Slip (deep -2.35 so water renders crisp sapphire-navy!)
  const basinSd = signedBoxDist2D(x, z, -4.05, -0.35, -3.2, 2.0);
  const basinT = 1.0 - smoothstep(-0.15, 0.42, basinSd);
  if (basinT > 0.005) {
    y = lerp(y, -2.35, basinT);
  }

  // 3. Carve Deep Sapphire Banana River Barge Canal linking Turn Basin (z=2.0) straight south to Banana River Lagoon!
  if (z > 1.2 && z < 34.0) {
    const cCx = bargeCanalCenterX(z);
    const cHw = bargeCanalHalfWidth(z);
    const cDist = Math.abs(x - cCx);
    const cEnds = smoothstep(1.2, 2.0, z);
    const canalT = (1.0 - smoothstep(cHw - 0.18, cHw + 0.52, cDist)) * cEnds;
    if (canalT > 0.005) {
      y = lerp(y, -2.32, canalT);
    }
  }

  // 4. Carve Northern Coastal Marshland Lagoons (z < -25.5, clear of SLF Runway & VAB!)
  const slfSeg = distToSegment2D(x, z, SLF_START[0], SLF_START[1], SLF_END[0], SLF_END[1]);
  if (z < -23.5 && slfSeg.dist > 4.6) {
    const northMarshT =
      smoothstep(-23.8, -28.0, z) *
      (0.55 + 0.45 * Math.sin(x * 0.19 + 0.8) * Math.cos(z * 0.15));
    if (northMarshT > 0.32) {
      const poolT = smoothstep(0.32, 0.72, northMarshT);
      y = lerp(y, -0.95, poolT * 0.88);
    }
  }

  // 5. Carve LC-39A Perimeter Drainage / Retention Ponds (real OSM water polygons around LC-39A)
  for (const [px, pz, pr] of [
    [14.2, -16.1, 1.35],
    [16.9, -15.9, 1.05],
    [10.7, -11.4, 1.15],
  ] as const) {
    const pd = Math.hypot(x - px, z - pz);
    if (pd < pr + 0.9) {
      const pT = 1.0 - smoothstep(pr - 0.35, pr + 0.65, pd);
      y = lerp(y, -0.68, pT);
    }
  }

  // 6. Carve Atlantic Ocean Beach & Deep Continental Shelf on East Edge (x > 26.2)
  const oceanT = smoothstep(coastX - 1.5, coastX + 2.4, x);
  if (oceanT > 0.005) {
    const deepShelf = -0.38 - smoothstep(coastX + 0.6, coastX + 12.5, x) * 2.25;
    y = lerp(y, deepShelf, oceanT);
  }

  // ==========================================================================
  // Smoothly Level Real-OSM Engineered Aerospace Pads & Campuses (Zero box cuts!)
  // ==========================================================================

  // A. Flat headland crown directly under 1868 Lighthouse (-13.01, +11.5)
  const lhCrown = 1.0 - smoothstep(1.5, 3.2, anchorDist);
  y = lerp(y, 1.14, lhCrown);

  // B. Flat VAB / LCC / OPF / NASA Parking Campus (dry apron around Turn Basin)
  const vabCampusSd = signedBoxDist2D(x, z, -16.8, 4.4, -20.5, 1.8);
  const vabCampusMask = (1.0 - smoothstep(0.0, 2.8, vabCampusSd)) * (1.0 - basinT);
  if (vabCampusMask > 0.005 && y > -0.1) {
    y = lerp(y, 0.56, vabCampusMask * 0.92);
  }

  // C. Elevated Octagonal LC-39A Pad Mound (+16.46, -10.42) + 5° Crawlerway Ramp
  const padDist = Math.hypot(x - LC39A_POS[0], z - LC39A_POS[1]);
  const padMound = 1.0 - smoothstep(3.3, 6.2, padDist);
  y = lerp(y, 1.56, padMound);

  // Straight Dual-Lane Crawlerway climbing smoothly from VAB East doors (-3.2, -10.78) to LC-39A (+14.0, -10.42)
  const crawlerSeg = distToSegment2D(x, z, VAB_POS[0] + 2.5, VAB_POS[1], LC39A_POS[0] - 2.3, LC39A_POS[1]);
  const crawlerMask = 1.0 - smoothstep(1.15, 2.25, crawlerSeg.dist);
  const crawlerElev = lerp(0.56, 1.5, smootherstep(0.66, 1.0, crawlerSeg.t));
  if (crawlerMask > 0.01 && padMound < 0.95) {
    y = lerp(y, Math.max(y, crawlerElev), crawlerMask * 0.94);
  }

  // D. Flat SpaceX HIF & LC-39A South Approach Apron (+16.38, -1.89)
  const hifMask = 1.0 - smoothstep(2.6, 5.2, Math.hypot((x - HIF_POS[0]) * 0.78, z - HIF_POS[1]));
  if (hifMask > 0.005) y = lerp(y, 0.58, hifMask);

  // E. Flat Artemis SLS LC-39B Pad (+6.4, -18.2)
  const artMask = 1.0 - smoothstep(2.8, 5.0, Math.hypot(x - ARTEMIS_POS[0], z - ARTEMIS_POS[1]));
  if (artMask > 0.005) y = lerp(y, 0.62, artMask);

  // F. Flat Circular LZ-1 (+15.0, +13.01) & LZ-2 (+10.48, +8.17) Complex
  const lz1Mask = 1.0 - smoothstep(3.6, 5.8, Math.hypot(x - LZ1_POS[0], z - LZ1_POS[1]));
  const lz2Mask = 1.0 - smoothstep(2.5, 4.4, Math.hypot(x - LZ2_POS[0], z - LZ2_POS[1]));
  const lzMask = Math.max(lz1Mask, lz2Mask);
  if (lzMask > 0.005) y = lerp(y, 0.58, lzMask);

  // G. Flat Angled Shuttle Landing Facility Runway 15/33 Corridor
  const rwyMask = 1.0 - smoothstep(1.9, 3.8, slfSeg.dist);
  if (rwyMask > 0.005) y = lerp(y, 0.64, rwyMask);

  return y;
}

/** Organic coastal Florida biome distribution weights for TerrainWaterKit */
function canaveralBiomeWeights(x: number, z: number): BiomeWeights {
  const coastX = atlanticCoastX(z);
  const h = canaveralTerrainHeight(x, z);

  // Sandy Atlantic beach, lagoon shoreline & Lighthouse headland dunes
  const beachSand = smoothstep(coastX - 4.4, coastX - 0.8, x);
  const shoreSand = (1.0 - smoothstep(0.05, 0.42, h)) * smoothstep(-0.2, 0.15, h) * 0.52;
  const duneSand = 1.0 - smoothstep(2.4, 8.0, Math.hypot(x - ANCHOR_X, z - ANCHOR_Z));
  const sand = clamp(beachSand * 0.96 + shoreSand + duneSand * 0.46 + 0.08, 0, 1);

  // Crushed-limestone Crawlerway & NASA Causeway
  const crawlerSeg = distToSegment2D(x, z, VAB_POS[0] + 2.2, VAB_POS[1], LC39A_POS[0] - 1.5, LC39A_POS[1]);
  const causewaySeg = distToSegment2D(x, z, -22.0, 2.6, 16.5, 2.6);
  const towSeg = distToSegment2D(x, z, -24.2, -10.0, -11.5, -10.5);
  const road = clamp(
    Math.max(
      1.0 - smoothstep(1.0, 1.75, crawlerSeg.dist),
      (1.0 - smoothstep(0.65, 1.35, causewaySeg.dist)) * 0.85,
      (1.0 - smoothstep(0.65, 1.35, towSeg.dist)) * 0.82
    ),
    0,
    1
  );

  // Aerospace concrete aprons: VAB/LCC/OPF campus, LC-39A, HIF, LZ-1/LZ-2, SLF Runway
  const vabPlaza = 1.0 - smoothstep(3.8, 6.2, Math.hypot(x - VAB_POS[0], z - VAB_POS[1]));
  const lccPlaza = 1.0 - smoothstep(2.8, 5.4, Math.hypot(x - LCC_POS[0], z - LCC_POS[1]));
  const lc39Plaza = 1.0 - smoothstep(3.2, 5.2, Math.hypot(x - LC39A_POS[0], z - LC39A_POS[1]));
  const lz1Plaza = 1.0 - smoothstep(3.2, 4.9, Math.hypot(x - LZ1_POS[0], z - LZ1_POS[1]));
  const lz2Plaza = 1.0 - smoothstep(2.2, 3.6, Math.hypot(x - LZ2_POS[0], z - LZ2_POS[1]));
  const slfSeg = distToSegment2D(x, z, SLF_START[0], SLF_START[1], SLF_END[0], SLF_END[1]);
  const rwyPlaza = (1.0 - smoothstep(1.4, 2.4, slfSeg.dist)) * 0.88;
  const plaza = clamp(Math.max(vabPlaza, lccPlaza, lc39Plaza, lz1Plaza, lz2Plaza, rwyPlaza), 0, 1);

  // Coquina limestone embankment slopes around LC-39A berm
  const padD = Math.hypot(x - LC39A_POS[0], z - LC39A_POS[1]);
  const lc39Berm = smoothstep(3.1, 4.2, padD) * (1.0 - smoothstep(4.8, 6.6, padD));
  const rock = clamp(lc39Berm * 0.85, 0, 1);

  const grass = clamp(1.0 - sand * 0.72 - rock * 0.55 - plaza * 0.55, 0.14, 1.0);
  return { grass, rock, sand, road, plaza };
}

const ANCHOR_GROUND_Y = canaveralTerrainHeight(ANCHOR_X, ANCHOR_Z);

// ============================================================================
// 2. MicroMapDescriptor & 15 Verified Bilingual Historical Hotspots (3 × 5)
// ============================================================================

export const CANAVERAL_DESCRIPTOR: MicroMapDescriptor = {
  id: 'canaveral',
  name: {
    zh: '卡纳维拉尔角 · 航天海岸',
    en: 'Cape Canaveral · Space Coast',
  },
  region: {
    zh: '佛罗里达大西洋航天海岸',
    en: 'Florida Atlantic Space Coast',
  },
  tagline: {
    zh: '从 1868 百年灯塔沙丘到登月巨箭与星舰垂直回收',
    en: 'From 1868 Barrier-Dune Beacon to Apollo Moonshot & Reusable Boosters',
  },
  lat: 28.524,
  lon: -80.651,
  yearSpan: [1868, 2026],
  anchorName: {
    zh: '1868 卡纳维拉尔角黑白条纹铸铁灯塔',
    en: '1868 Cape Canaveral Striped Cast-Iron Lighthouse',
  },
  anchorDescription: {
    zh: '1868 年竣工、高 151 英尺的黑白横纹铸铁灯塔至今仍巍然屹立于沙丘岬角。158 年来，它的金色旋转光束先后照亮帆船暗礁、Bumper 8 首飞、土星五号登月、哥伦比亚号航天飞机与现代可回收助推器着陆。',
    en: 'Completed in 1868, this 151-foot black-and-white banded cast-iron lighthouse still stands on the barrier headland—its golden beam guiding wooden schooners, Apollo 11, Space Shuttle Columbia, and 2026 propulsive booster landings alike.',
  },
  anchorPos: [ANCHOR_X, ANCHOR_GROUND_Y, ANCHOR_Z],
  accentColor: '#e8a855',
  cityId: 'canaveral',
  orbitBounds: {
    minDistance: 10.0,
    maxDistance: 74.0,
    minPolar: 0.24,
    maxPolar: 1.38,
    panRadius: 32.0,
  },
  eras: [
    // ------------------------------------------------------------------------
    // Era 0: 1868 Barrier Dunes & Cast-Iron Beacon
    // ------------------------------------------------------------------------
    {
      index: 0,
      year: 1868,
      title: { zh: '海岸沙丘与百年灯塔', en: 'Barrier Dunes & Cast-Iron Beacon' },
      subtitle: {
        zh: '1868 · 佛罗里达荒野沙丘、香蕉河潟湖与 151 英尺铸铁灯塔初亮',
        en: '1868 · Wild Sea-Oat Dunes, Banana River Lagoon & New Cast-Iron Beacon',
      },
      summary: {
        zh: '在火箭轰鸣的一百年前，卡纳维拉尔角是一片由海燕麦沙丘、棕榈林、柑橘果园与危险大西洋暗礁构成的静谧半岛。1868 年，高耸的黑白横纹铸铁灯塔取代旧砖塔点亮金色菲涅耳光束。',
        en: 'A century before rockets shook the sand, Cape Canaveral was a tranquil Florida barrier peninsula of sea-oat dunes, lagoon citrus groves, and perilous offshore shoals—newly guarded by its 151-foot striped cast-iron lighthouse.',
      },
      weather: 'clear',
      weatherIntensity: 0.0,
      soundBed: 'colonial_harbor',
      gradePreset: 'colonial_candle',
      defaultNightFactor: 0.12,
      signatureMilestone: {
        zh: '1868 年 5 月 10 日：151 英尺黑白条纹铸铁灯塔启用，一等菲涅耳透镜照耀大西洋暗礁',
        en: 'May 10, 1868: 151-ft striped cast-iron lighthouse illuminates Atlantic shoals with a first-order Fresnel lens',
      },
      hotspots: [
        {
          id: 'cape_1868_lighthouse',
          mapId: 'canaveral',
          eraIndex: 0,
          worldPos: [ANCHOR_X, ANCHOR_GROUND_Y + 6.4, ANCHOR_Z],
          cameraOffset: [-8.5, 4.5, 9.5],
          yearLabel: '1868',
          title: { zh: '1868 黑白条纹铸铁灯塔（永恒锚点）', en: '1868 Cast-Iron Lighthouse (Permanent Anchor)' },
          story: {
            zh: '为警示致命的卡纳维拉尔大西洋浅滩，美国灯塔局于 1868 年建成这座高 151 英尺的铸铁板拼接灯塔，并在 1873 年粉刷醒目黑白横纹。后因海岸侵蚀于 1893–94 年整体拆迁内移 1 英里，至今仍是唯一屹立于活跃航天发射基地内的现役灯塔。',
            en: 'Built by the U.S. Lighthouse Board in 1868 to warn ships off Cape Canaveral’s treacherous shoals, this 151-foot cast-iron tower gained its iconic black-and-white daymark bands in 1873 and was relocated 1 mile inland in 1893–94—still standing inside an active spaceport today.',
          },
          lookCloser: {
            zh: '观察塔顶铜制灯室内的金色旋转光束：它将在后续 158 年全部五个时代中永不熄灭。',
            en: 'Watch the golden Fresnel beam sweeping from the brass lantern room—it never goes dark across all 158 years.',
          },
          source: 'USCG Lighthouse Archive & National Park Service (NPS Canaveral)',
          compareEraIndex: 4,
        },
        {
          id: 'cape_1868_lagoon_cottage',
          mapId: 'canaveral',
          eraIndex: 0,
          worldPos: [-17.2, 2.4, 10.6],
          cameraOffset: [-7.5, 4.8, 8.2],
          yearLabel: '1868',
          title: { zh: '守塔人木屋与香蕉河柑橘海岸', en: 'Keeper’s Cottage & Banana River Citrus Groves' },
          story: {
            zh: '1870 年布里瓦德县全境人口仅 1,216 人。守塔人家属与拓荒者在香蕉河潟湖西岸搭建鱼鳞板木屋，在温润沙壤上种植著名的印度河柑橘，并依靠木船在平静潟湖中运送补给。',
            en: 'In 1870, all of Brevard County held just 1,216 residents. Lighthouse keepers and pioneers lived in clapboard cottages beside the Banana River Lagoon, tending Indian River citrus groves and rowing supply skiffs across tranquil turquoise waters.',
          },
          lookCloser: {
            zh: '留意温暖烛光映照的鱼鳞板木屋、潟湖木船坞以及水面漂浮的小木舟。',
            en: 'Spot the warm lamp-lit clapboard keeper cottages, timber lagoon boathouse, and glowing rowing skiff.',
          },
          source: 'U.S. Census Bureau 1870 Brevard County; NPS Canaveral National Seashore',
        },
        {
          id: 'cape_1868_schooners',
          mapId: 'canaveral',
          eraIndex: 0,
          worldPos: [26.8, 1.8, 11.5],
          cameraOffset: [7.5, 5.5, 9.5],
          yearLabel: '1868',
          title: { zh: '大西洋木栈桥与暗礁纵帆船', en: 'Atlantic Timber Pier & Reef Schooners' },
          story: {
            zh: '卡纳维拉尔角突入墨西哥湾暖流西缘，19 世纪沿岸商船与纵帆渔船须借助灯塔闪光绕行水下沙洲，并在海况平缓时停靠简陋木栈桥装卸鲸油、柑橘与木材。',
            en: 'Jutting into the edge of the Gulf Stream, Cape Canaveral’s shifting sandbars claimed dozens of 19th-century vessels. Coastal schooners tracked the lighthouse beam to clear the shoals and offload cargo at weathered ocean piers.',
          },
          lookCloser: {
            zh: '看右侧大西洋浪沫间起伏的双桅帆船与栈桥尽头摇曳的航标煤油灯。',
            en: 'Observe the twin-masted schooners riding Atlantic swells past the lantern-lit wooden ocean pier.',
          },
          source: 'USCG Lighthouse Archive & Florida Maritime Heritage',
        },
      ],
    },

    // ------------------------------------------------------------------------
    // Era 1: 1950 Dawn of Rocketry & Bumper 8
    // ------------------------------------------------------------------------
    {
      index: 1,
      year: 1950,
      title: { zh: '火箭黎明 · 首次点火', en: 'Dawn of Rocketry & Bumper 8' },
      subtitle: {
        zh: '1950 · 3 号发射台 Bumper 8 升空、混凝土堡垒与大西洋遥测雷达',
        en: '1950 · Bumper 8 on Pad 3, Concrete Launch Blockhouse & Atlantic Telemetry Radar',
      },
      summary: {
        zh: '1949 年联邦政府选定人烟稀少、面向辽阔大西洋的卡纳维拉尔角作为远程试验场。1950 年 7 月 24 日，黑白棋盘涂装的两级液体火箭 Bumper 8 从 3 号发射台点火升空，拉开美国东方航天港序幕。',
        en: 'Chosen in 1949 for its sparse population and open Atlantic downrange corridor, Cape Canaveral launched its first rocket—two-stage Bumper 8—from Pad 3 on July 24, 1950, waking the dunes with Cold War telemetry and tungsten floodlights.',
      },
      weather: 'mist',
      weatherIntensity: 0.25,
      soundBed: 'space_coast',
      gradePreset: 'gaslamp_amber',
      defaultNightFactor: 0.10,
      signatureMilestone: {
        zh: '1950 年 7 月 24 日：Bumper 8（V-2 + WAC Corporal）从 3 号台升空，成为卡纳维拉尔角首枚发射火箭',
        en: 'July 24, 1950: Checkered Bumper 8 lifts off from Pad 3 as Cape Canaveral’s very first rocket launch',
      },
      hotspots: [
        {
          id: 'cape_1950_bumper8',
          mapId: 'canaveral',
          eraIndex: 1,
          worldPos: [LC39A_POS[0], 5.6, LC39A_POS[1]],
          cameraOffset: [7.8, 5.2, 8.8],
          yearLabel: '1950',
          title: { zh: '3 号发射台与 Bumper 8 首飞', en: 'Pad 3 & Bumper 8 First Cape Launch' },
          story: {
            zh: '1950 年 7 月 24 日上午 9:29，由 V-2 一级与细长 WAC Corporal 二级组合而成的 Bumper 8 在简陋钢架旁轰然点火，创造了当时低空高速飞行纪录，正式奠定卡纳维拉尔角作为美国航天发射摇篮的地位。',
            en: 'On July 24, 1950, Bumper 8—a modified V-2 topped with a slender WAC Corporal upper stage—blasted off from Pad 3’s steel painter’s-scaffold gantry, inaugurating America’s eastern space launch range.',
          },
          lookCloser: {
            zh: '放大查看箭身黑白光学滚转棋盘格涂装、四片尾翼与 3 号台早期钢结构勤务塔。',
            en: 'Inspect the black-and-white optical roll-tracking checkerboard paint, swept tail fins, and early steel Pad 3 gantry.',
          },
          source: 'NASA History & U.S. Space Force Museum (CCAFS)',
        },
        {
          id: 'cape_1950_blockhouse',
          mapId: 'canaveral',
          eraIndex: 1,
          worldPos: [10.4, 2.2, -5.2],
          cameraOffset: [-6.5, 4.8, 7.6],
          yearLabel: '1950',
          title: { zh: '钢筋混凝土发射指挥掩体', en: 'Reinforced Concrete Launch Blockhouse' },
          story: {
            zh: '早期火箭可靠度极低，工程师必须在距发射台仅数百英尺的厚重圆顶混凝土掩体内工作，透过数英寸厚的防爆斜玻璃与潜望镜实时监控推进剂加注与点火按钮。',
            en: 'Because early liquid rockets frequently exploded on the pad, engineers directed countdowns from domed reinforced-concrete blockhouses mere hundreds of feet away, peering through thick armored blast slits and periscopes.',
          },
          lookCloser: {
            zh: '观察倾斜装甲观测窗内透出的绿琥珀色仪表微光，以及周围半圆波纹铁皮昆赛特营房。',
            en: 'Notice the warm instrument glow behind the armored observation slits alongside the curved corrugated Quonset huts.',
          },
          source: 'NPS Historic American Engineering Record (HAER) & NASA History',
        },
        {
          id: 'cape_1950_radar',
          mapId: 'canaveral',
          eraIndex: 1,
          worldPos: [LZ1_POS[0], 4.4, LZ1_POS[1]],
          cameraOffset: [7.5, 4.5, 8.2],
          yearLabel: '1950',
          title: { zh: '大西洋靶场旋转遥测雷达', en: 'Atlantic Range Telemetry Radar' },
          story: {
            zh: '随着火箭飞向百里外大西洋上空，海岸沙丘上架起旋转桁架抛物面雷达与光学经纬仪网络，沿着巴哈马群岛延伸数千英里，实时捕捉高空速度、姿态与遥测无线电信号。',
            en: 'Open-lattice parabolic radar towers rose along the dunes to anchor the Eastern Test Range—tracking rocket velocity, attitude, and radio telemetry thousands of miles downrange across the Atlantic.',
          },
          lookCloser: {
            zh: '观察持续匀速旋转的抛物面雷达天线与穿梭在碎石堤道上的军用卡车车灯。',
            en: 'Watch the lattice radar dishes sweeping the coastal horizon while military support trucks roll down the causeway.',
          },
          source: 'NASA History & Eastern Range Heritage Archive',
        },
      ],
    },

    // ------------------------------------------------------------------------
    // Era 2: 1969 Apollo 11 & Moonshot Cathedral
    // ------------------------------------------------------------------------
    {
      index: 2,
      year: 1969,
      title: { zh: '阿波罗11号 · 土星五号登月', en: 'Apollo 11 & Moonshot Cathedral' },
      subtitle: {
        zh: '1969 · 巨型 VAB 装配大楼、履带车堤道与 LC-39A 土星五号炽金尾焰',
        en: '1969 · Colossal VAB, Crawlerway & Saturn V Molten Ignition at LC-39A',
      },
      summary: {
        zh: '为实现十年内登月誓言，人类在沼泽与沙丘上建起全球单体容积最大的航天器装配大楼（VAB）与 LC-39A 发射场。1969 年 7 月 16 日，高 363 英尺的土星五号点燃五台 F-1 发动机，炽金火光映亮整片香蕉河潟湖。',
        en: 'To reach the Moon before decade’s end, engineers raised the monumental Vehicle Assembly Building and Launch Complex 39A. On July 16, 1969, Apollo 11’s 363-foot Saturn V ignited five F-1 engines—turning the entire Banana River Lagoon to molten gold.',
      },
      weather: 'launch_glow',
      weatherIntensity: 0.92,
      soundBed: 'space_coast',
      gradePreset: 'space_amber',
      defaultNightFactor: 0.08,
      signatureMilestone: {
        zh: '1969 年 7 月 16 日：阿波罗 11 号土星五号从 LC-39A 轰鸣升空，四天后人类首次踏上月球',
        en: 'July 16, 1969: Apollo 11’s 363-ft Saturn V thunders off LC-39A, carrying humanity to the Sea of Tranquility',
      },
      hotspots: [
        {
          id: 'cape_1969_saturn5',
          mapId: 'canaveral',
          eraIndex: 2,
          worldPos: [LC39A_POS[0], 9.2, LC39A_POS[1]],
          cameraOffset: [10.5, 6.5, 11.5],
          yearLabel: '1969',
          title: { zh: 'LC-39A 与阿波罗 11 号土星五号', en: 'LC-39A & Apollo 11 Saturn V (July 16, 1969)' },
          story: {
            zh: '高 363 英尺、起飞推力达 750 万磅的土星五号矗立在八边形混凝土导流槽与标志性朱红发射脐带塔旁。点火瞬间五台 F-1 发动机每秒吞噬 15 吨推进剂，翻涌的冷却蒸汽与耀眼火浪照亮百里夜空。',
            en: 'Towering 363 feet beside its iconic crimson Launch Umbilical Tower on LC-39A’s octagonal concrete pad, Saturn V unleashed 7.5 million pounds of thrust—filling the twin flame trench with roaring white-gold fire and billowing steam clouds.',
          },
          lookCloser: {
            zh: '等待循环点火时刻：感受 HDR 炽白尾焰、双侧导流槽喷涌蒸汽与映亮整个香蕉河面的金色火光。',
            en: 'Watch the cyclical ignition burst: blazing HDR engine fire, expanding flame-trench steam, and molten gold light dancing across the lagoon.',
          },
          source: 'NASA History (Apollo 11 Flight Journal & KSC Archive)',
          compareEraIndex: 4,
        },
        {
          id: 'cape_1969_vab',
          mapId: 'canaveral',
          eraIndex: 2,
          worldPos: [VAB_POS[0], 6.4, VAB_POS[1]],
          cameraOffset: [-8.5, 6.2, 12.2],
          yearLabel: '1969',
          title: { zh: '航天器装配大楼（VAB）与巨幅星条旗', en: 'The Colossal Vehicle Assembly Building (VAB)' },
          story: {
            zh: '1966 年建成的 VAB 高 525 英尺，东立面矗立着 456 英尺高的倒 T 形垂直总装巨门，是当年全球单体容积最大的建筑，四座高舱室可同时垂直总装土星五号；紧邻其旁的倾斜玻璃发射控制中心（LCC）则负责指挥倒计时（巨幅星条旗壁画将于 1976 年建国两百周年绘上南立面）。',
            en: 'Completed in 1966 at 525 feet tall, the VAB was the largest single-story building by volume on Earth—featuring 456-foot inverted-T high-bay doors facing the Crawlerway and the slanted-glass Launch Control Center beside it (the iconic 209-foot U.S. Flag was later painted on the south wall for the 1976 Bicentennial).',
          },
          lookCloser: {
            zh: '查看 1969 年原貌的竖纹银白 VAB 外立面、东侧倒 T 形巨门、倾斜玻璃发射控制中心以及双车道碎石履带堤道。',
            en: 'Observe the historically unpainted 1969 ribbed VAB facade, 456-ft East high-bay doors, slanted-glass LCC, and twin-lane Crawlerway.',
          },
          source: 'NASA Kennedy Space Center History & National Register of Historic Places',
        },
        {
          id: 'cape_1969_press_crawler',
          mapId: 'canaveral',
          eraIndex: 2,
          worldPos: [PRESS_SITE_POS[0], 2.4, PRESS_SITE_POS[1]],
          cameraOffset: [-6.8, 4.8, 9.2],
          yearLabel: '1969',
          title: { zh: '香蕉河记者看台与巨型履带运输车', en: 'Lagoon Press Grandstand & Crawler-Transporter' },
          story: {
            zh: '发射前数周，重达 600 万磅的履带运输车以每小时 1 英里速度沿白石灰岩碎石堤道，将直立的土星五号与发射塔平稳送往 LC-39A；而 3 英里外潟湖畔的记者看台上，全球数千名摄影师屏息等待倒计时归零。',
            en: 'Crawling at 1 mph over crushed Alabama river-rock along the Crawlerway, NASA’s 6-million-pound Crawler-Transporter carried Saturn V upright to the pad while thousands of journalists lined the Banana River Press Site across the water.',
          },
          lookCloser: {
            zh: '留意碎石堤道上缓慢蠕动的履带运输车，以及潟湖看台不断闪烁的记者闪光灯。',
            en: 'Spot the tracked Crawler-Transporter creeping along the limestone Crawlerway and press camera strobes flashing by the lagoon.',
          },
          source: 'NASA History (Moonport: A History of Apollo Launch Facilities)',
        },
      ],
    },

    // ------------------------------------------------------------------------
    // Era 3: 1981 Space Shuttle Cathedral of Light
    // ------------------------------------------------------------------------
    {
      index: 3,
      year: 1981,
      title: { zh: '航天飞机 · 光之大教堂', en: 'Space Shuttle Cathedral of Light' },
      subtitle: {
        zh: '1981 · 哥伦比亚号 STS-1、潟湖倒计时牌与探照灯之夜',
        en: '1981 · STS-1 Columbia, Lagoon Countdown Clock & Xenon Searchlight Cathedral',
      },
      summary: {
        zh: '1981 年 4 月 12 日，人类首架可重复使用的三角翼轨道航天飞机“哥伦比亚号”（STS-1）在交叉氙气探照灯构成的“光之大教堂”中迎来黎明首飞，并在任务后如滑翔机般降落于左岸 15,000 英尺航天飞机跑道。',
        en: 'On April 12, 1981, Space Shuttle Columbia (STS-1) stood bathed in crossed xenon beams—an iconic “Cathedral of Light”—ready to launch like a rocket and glide back onto the illuminated 15,000-foot Shuttle Landing Facility runway.',
      },
      weather: 'mist',
      weatherIntensity: 0.34,
      soundBed: 'space_coast',
      gradePreset: 'deco_noir',
      defaultNightFactor: 0.56,
      signatureMilestone: {
        zh: '1981 年 4 月 12 日：哥伦比亚号（STS-1）从 LC-39A 首飞，开启长达三十年的可重复使用航天飞机时代',
        en: 'April 12, 1981: Space Shuttle Columbia lifts off from LC-39A, inaugurating 30 years of winged reusable spaceflight',
      },
      hotspots: [
        {
          id: 'cape_1981_shuttle',
          mapId: 'canaveral',
          eraIndex: 3,
          worldPos: [LC39A_POS[0], 8.2, LC39A_POS[1]],
          cameraOffset: [10.0, 6.0, 10.8],
          yearLabel: '1981',
          title: { zh: 'STS-1 哥伦比亚号与“光之大教堂”', en: 'STS-1 Columbia & “Cathedral of Light”' },
          story: {
            zh: '改造后的 LC-39A 钢桁架旋转勤务塔（RSS）沿弧形轨道徐徐开启，露出洁白三角翼轨道器、双白色固体助推器与 STS-1 独有的“纯白隔热涂装外储箱”（仅 STS-1 与 STS-2 喷涂白漆，自 STS-3 起 NASA 为减重 600 磅改用未涂装橘褐色泡沫）。发射前夜，强力氙气探照灯在夜空交叉成“光之大教堂”，白色防雷塔与“小帽”液氧排气臂在白雾中清晰可见。',
            en: 'As LC-39A’s truss Rotating Service Structure rolled back on curved rails, STS-1 Columbia stood revealed with its historically unique white-painted External Tank (only STS-1 and STS-2 flew white before NASA dropped 600 lb of paint on STS-3!), flanked by twin white SRBs, the FSS “Beanie Cap” vent arm, and crossed xenon “Cathedral of Light” beams.',
          },
          lookCloser: {
            zh: '留意 STS-1 哥伦比亚号真实历史上的白色外储箱、290 英尺消音水塔、钢桁架旋转勤务塔与交错探照灯光柱。',
            en: 'Spot Columbia’s authentic white STS-1 External Tank, the 290-ft sound-suppression water tower, open-truss RSS, and crossed xenon beams.',
          },
          source: 'NASA History (Space Shuttle Program & STS-1 Press Kit)',
        },
        {
          id: 'cape_1981_clock',
          mapId: 'canaveral',
          eraIndex: 3,
          worldPos: [CLOCK_POS[0], 2.6, CLOCK_POS[1]],
          cameraOffset: [-5.8, 3.8, 7.6],
          yearLabel: '1981',
          title: { zh: '新闻中心红色数字倒计时牌', en: 'Press-Site Digital Countdown Clock' },
          story: {
            zh: '矗立在香蕉河新闻中心水畔的倒计时牌（T-00:00:10）是全球电视转播航天发射最经典的画面符号。深夜里，跳动的猩红数字倒映在平静的香蕉河面，与三英里外的发射台遥相呼应。',
            en: 'Standing on the edge of the Banana River turning basin, the iconic Press-Site Countdown Clock beamed ruby-red T-minus digits across global television broadcasts, casting glowing crimson ripples over the lagoon.',
          },
          lookCloser: {
            zh: '观察红色 LED 倒计时数字屏与香蕉河水面上拉长的猩红倒影光带，以及驶向发射台的银色航天员转运车队。',
            en: 'Notice the glowing red T-00:00:10 clock mirrored in the lagoon and the silver crew Astrovan convoy heading to LC-39A.',
          },
          source: 'NASA KSC Press Site Heritage Archive',
        },
        {
          id: 'cape_1981_runway',
          mapId: 'canaveral',
          eraIndex: 3,
          worldPos: [SLF_CENTER[0], 2.2, SLF_CENTER[1]],
          cameraOffset: [-8.5, 7.2, 12.2],
          yearLabel: '1981',
          title: { zh: '航天飞机着陆跑道（SLF）', en: 'Shuttle Landing Facility Runway' },
          story: {
            zh: '位于 VAB 西北侧的航天飞机着陆设施（SLF）拥有长 15,000 英尺、宽 300 英尺的刻槽混凝土跑道，是全球最长的航天跑道之一，配有高强度逐灯追逐进近频闪引导无动力滑翔归来的轨道器精准接地。',
            en: 'Built northwest of the VAB, the Shuttle Landing Facility boasts a grooved 15,000-by-300-foot concrete runway—one of the longest on Earth—fitted with chasing approach strobes to guide unpowered orbiters home from space.',
          },
          lookCloser: {
            zh: '观察左岸跑道中线与不断向接地区奔跑的白色频闪进近引导灯。',
            en: 'Follow the chasing white HDR approach strobes racing down the left-bank runway threshold.',
          },
          source: 'NASA Kennedy Space Center SLF Engineering Monograph',
        },
      ],
    },

    // ------------------------------------------------------------------------
    // Era 4: 2026 Reusable Rockets, Vertical Landings & Artemis Horizon
    // ------------------------------------------------------------------------
    {
      index: 4,
      year: 2026,
      title: { zh: '可回收火箭垂直着陆与深空新纪元', en: 'Reusable Rockets & Artemis Horizon' },
      subtitle: {
        zh: '2026 · 不锈钢星舰捕塔、LZ-1 垂直反推回收、无人回收船与登月星轨',
        en: '2026 · Stainless Catch Tower, LZ-1 Propulsive Landing, Drone Ship & Lunar Arc',
      },
      summary: {
        zh: '2026 年的航天海岸步入高频商业可回收与阿尔忒弥斯重返月球的新纪元：不锈钢超重型火箭矗立于机械筷子捕塔之间，前右方 LZ-1 停机坪上助推器踏着蓝金超音速尾焰丝滑垂直着陆，海面无人驳船随浪起伏，百年灯塔光束与奔月星阵在夜空交汇。',
        en: 'In 2026, Cape Canaveral pulses with rapid reusability and Artemis lunar missions: a stainless super-heavy rocket stands in its mechanical catch tower, an orbital booster lands vertically on LZ-1 amid cyan-amber supersonic flame, an autonomous drone ship bobs offshore, and a luminous orbital arc links the 1868 Lighthouse beam to the Moon.',
      },
      weather: 'clear',
      weatherIntensity: 0.0,
      soundBed: 'space_coast',
      gradePreset: 'modern_sapphire',
      defaultNightFactor: 0.54,
      signatureMilestone: {
        zh: '2026 · 建国 250 周年太空海岸：高频可回收助推器垂直着陆与阿尔忒弥斯深空门户并肩运转',
        en: '2026 · Semiquincentennial Spaceport: Propulsive booster landings, stainless catch towers & Artemis lunar voyages',
      },
      hotspots: [
        {
          id: 'cape_2026_lz1',
          mapId: 'canaveral',
          eraIndex: 4,
          worldPos: [LZ1_POS[0], 3.8, LZ1_POS[1]],
          cameraOffset: [8.8, 5.4, 9.8],
          yearLabel: '2026',
          title: { zh: 'LZ-1 可回收助推器垂直着陆区', en: 'Landing Zone LZ-1 · Propulsive Booster Recovery' },
          story: {
            zh: '自 2015 年 12 月首枚轨道级助推器在卡纳维拉尔角 LZ-1 垂直反推着陆以来，昔日一次性坠海的火箭一级蜕变为常态化返航复用的航空器——在大西洋浪涛旁精准展开四条着陆腿，稳稳落入发光圆形停机坪，海面另有无人回收驳船接应深空任务。',
            en: 'Since the first orbital booster touched down vertically at LZ-1 in December 2015, rocket first stages have transformed from expendable ocean debris into reusable precision flyers—deploying four carbon legs atop blue-amber supersonic flame beside the Atlantic surf and offshore drone ships.',
          },
          lookCloser: {
            zh: '驻足欣赏 LZ-1 连续丝滑的垂直反推着陆循环：超音速尾焰减速、四腿同步展开、接地气浪扩散与大西洋无人驳船！',
            en: 'Watch the continuous LZ-1 vertical landing cycle—blue-amber retro-plume, 4 smoothly deploying landing legs, glowing steam ring, and offshore drone ship.',
          },
          source: 'FAA Commercial Space Transportation & NASA Spaceport History',
        },
        {
          id: 'cape_2026_catch_artemis',
          mapId: 'canaveral',
          eraIndex: 4,
          worldPos: [LC39A_POS[0], 9.8, LC39A_POS[1]],
          cameraOffset: [10.2, 6.2, 11.4],
          yearLabel: '2026',
          title: { zh: '超重型机械筷子捕塔与阿尔忒弥斯深空塔', en: 'Stainless Catch Tower & Artemis Lunar Pad' },
          story: {
            zh: '历史性的 LC-39A 再度进化：巨型不锈钢超重型火箭与配备机械捕捉臂的钢结构捕塔，与北侧阿尔忒弥斯登月发射塔及光伏屋顶总装机库遥相呼应，支撑人类重返月球与迈向火星的新百年。',
            en: 'Historic LC-39A evolves once more: a gleaming stainless-steel super-heavy launch system and mechanical chopstick catch tower stand alongside a floodlit Artemis lunar pad and solar-roofed commercial integration hangars.',
          },
          lookCloser: {
            zh: '对比拉丝不锈钢超重型箭体、机械捕捉臂、北侧橙芯阿尔忒弥斯登月箭与太阳能屋顶机库。',
            en: 'Compare the brushed-stainless super-heavy stack & catch chopsticks, the orange-core Artemis lunar rocket, and solar-roofed hangars.',
          },
          source: 'NASA Artemis Program & FAA Office of Commercial Space Transportation',
        },
        {
          id: 'cape_2026_lighthouse_arc',
          mapId: 'canaveral',
          eraIndex: 4,
          worldPos: [ANCHOR_X, ANCHOR_GROUND_Y + 6.8, ANCHOR_Z],
          cameraOffset: [-9.2, 5.2, 11.2],
          yearLabel: '1868–2026',
          title: { zh: '仍在闪耀的 1868 灯塔与奔月轨道星阵', en: 'The 1868 Lighthouse Still Shining (158 Years)' },
          story: {
            zh: '从 1868 年指引木质纵帆船避开暗礁，到 2026 年见证不锈钢星舰与反推着陆助推器归航，151 英尺黑白条纹铸铁灯塔已在同一座沙丘岬角坚守 158 年。夜空中，由灯塔光束延伸至明月的发光轨道星阵致敬美国建国 250 年的探索精神。',
            en: 'For 158 unbroken years—from 1868 reef schooners to 2026 starships—the striped cast-iron lighthouse has never abandoned its dune headland. Overhead, a luminous orbital trajectory constellation arcs from its golden beacon straight toward the Moon.',
          },
          lookCloser: {
            zh: '点击对比 1868 与 2026：同一座黑白条纹灯塔，同一片香蕉河水，从荒野帆船到星辰大海。',
            en: 'Split-compare 1868 vs. 2026: the exact same striped lighthouse and dunes, spanning schooners to starships.',
          },
          source: 'USCG Lighthouse Archive; NPS Canaveral; NASA History',
          compareEraIndex: 0,
        },
      ],
    },
  ],
};

// ============================================================================
// 3. Bespoke Procedural CanvasTextures (Tracked in DisposableScope)
// ============================================================================

function drawVabBasePanels(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  // Base vertically ribbed aerospace aluminum/white panels with real-photo tonal variation
  ctx.fillStyle = '#dadfe6';
  ctx.fillRect(0, 0, w, h);

  for (let x = 0; x < w; x += 8) {
    const isMajor = x % 32 === 0;
    ctx.fillStyle = isMajor
      ? 'rgba(48,58,72,0.20)'
      : x % 16 === 0
        ? 'rgba(62,72,86,0.13)'
        : 'rgba(255,255,255,0.22)';
    ctx.fillRect(x, 0, isMajor ? 2 : 3, h);
  }

  // Subtle horizontal structural truss-girt shadow seams across 525-ft insulated siding
  for (let y = 52; y < h - 24; y += 64) {
    ctx.fillStyle = 'rgba(42,50,62,0.12)';
    ctx.fillRect(0, y, w, 2);
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(0, y + 2, w, 2);
  }

  // Top dark fascia & tall vertical slate structural tracks with recessed louvered vents
  ctx.fillStyle = '#29313c';
  ctx.fillRect(0, 0, w, 26);
  ctx.fillStyle = '#363f4b';
  ctx.fillRect(36, 20, 62, h - 20);
  ctx.fillStyle = 'rgba(18,22,28,0.34)';
  for (let y = 38; y < h - 16; y += 14) {
    ctx.fillRect(44, y, 46, 4);
  }
  ctx.fillStyle = '#47505d';
  ctx.fillRect(w - 58, 24, 28, h - 24);
  ctx.fillStyle = 'rgba(20,25,32,0.28)';
  for (let y = 42; y < h - 18; y += 18) {
    ctx.fillRect(w - 53, y, 18, 4);
  }
}

function drawVabBaseWeathering(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const baseGrad = ctx.createLinearGradient(0, h - 78, 0, h);
  baseGrad.addColorStop(0, 'rgba(38,32,26,0)');
  baseGrad.addColorStop(1, 'rgba(38,32,26,0.36)');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, h - 78, w, 78);
}

/** Authentic VAB East (+X) Facade facing Crawlerway: twin 456-ft inverted-T vertical high-bay doors! */
function createVabEastDoorsTexture(scope: DisposableScope): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#dce1e7';
  ctx.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x += 8) {
    ctx.fillStyle = x % 16 === 0 ? 'rgba(58,68,82,0.14)' : 'rgba(255,255,255,0.2)';
    ctx.fillRect(x, 0, 3, h);
  }
  ctx.fillStyle = '#2a323d';
  ctx.fillRect(0, 0, w, 26);

  // Two iconic 456-ft inverted-T vertical high-bay roller doors (High Bay 1 & High Bay 3)
  for (const cx of [146, 366]) {
    // Upper vertical slot (tall rocket clearance)
    ctx.fillStyle = '#222933';
    ctx.fillRect(cx - 34, 34, 68, h - 34);
    // Lower wide inverted-T Crawler-Transporter base opening
    ctx.fillRect(cx - 72, h - 148, 144, 148);

    // Metallic door panel leaf seams (7 vertical lifting leaves)
    ctx.strokeStyle = 'rgba(182,194,208,0.32)';
    ctx.lineWidth = 2;
    for (let y = 56; y < h - 148; y += 44) {
      ctx.beginPath();
      ctx.moveTo(cx - 34, y);
      ctx.lineTo(cx + 34, y);
      ctx.stroke();
    }
    // Lower horizontal sliding doors seam
    ctx.beginPath();
    ctx.moveTo(cx, h - 148);
    ctx.lineTo(cx, h);
    ctx.stroke();

    // Slate door frame border tracks
    ctx.strokeStyle = '#4f5966';
    ctx.lineWidth = 4;
    ctx.strokeRect(cx - 34, 34, 68, h - 182);
    ctx.strokeRect(cx - 72, h - 148, 144, 148);
  }

  drawVabBaseWeathering(ctx, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  scope.trackTexture(tex);
  return tex;
}

/** Era-Accurate VAB South (+Z) Facade: 1969 (Clean Ribbed), 1981 (Flag + Bicentennial Star), 2026 (Flag + NASA Meatball) */
function createVabSouthTexture(
  eraVariant: '1969' | '1981' | '2026',
  scope: DisposableScope
): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  drawVabBasePanels(ctx, w, h);

  // Center transfer aisle vertical slate rib in all eras
  ctx.fillStyle = '#333b46';
  ctx.fillRect(108, 24, 24, h - 24);
  ctx.fillStyle = 'rgba(180,192,208,0.22)';
  for (let y = 44; y < h; y += 26) {
    ctx.fillRect(42, y, 50, 2);
  }

  if (eraVariant === '1969') {
    // 1969 Apollo 11: Historically authentic clean ribbed aluminum cladding (Flag wasn't painted until 1976!)
    ctx.fillStyle = '#48525e';
    ctx.fillRect(280, 24, 18, h - 24);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    for (let y = 60; y < h - 40; y += 72) {
      ctx.fillRect(140, y, 310, 3);
    }
  } else {
    // 1976–2026: Iconic 209-ft Painted U.S. Flag (right-center upper quadrant)
    const fx = 164;
    const fy = 56;
    const fw = 248;
    const fh = 150;
    ctx.fillStyle = '#f6f3eb';
    ctx.fillRect(fx, fy, fw, fh);

    const stripeH = fh / 13;
    ctx.fillStyle = '#b42b2b';
    for (let s = 0; s < 13; s += 2) {
      ctx.fillRect(fx, fy + s * stripeH, fw, stripeH + 0.5);
    }

    const cw = fw * 0.42;
    const ch = stripeH * 7;
    ctx.fillStyle = '#1b3668';
    ctx.fillRect(fx, fy, cw, ch);

    ctx.fillStyle = '#f7f4ec';
    for (let row = 0; row < 5; row++) {
      for (let col = 0; col < 6; col++) {
        const sx = fx + (col + 0.5) * (cw / 6);
        const sy = fy + (row + 0.5) * (ch / 5);
        ctx.beginPath();
        ctx.arc(sx, sy, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const mx = 288;
    const my = 312;

    if (eraVariant === '1981') {
      // 1976–1998: Iconic U.S. Bicentennial 5-Pointed Double Star Emblem!
      ctx.save();
      ctx.translate(mx, my);
      const drawStar = (outerR: number, innerR: number, fill: string) => {
        ctx.beginPath();
        for (let i = 0; i < 10; i++) {
          const r = i % 2 === 0 ? outerR : innerR;
          const a = (i * Math.PI) / 5 - Math.PI / 2;
          if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
          else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
      };
      drawStar(66, 30, '#183c82');
      drawStar(54, 24, '#f6f3eb');
      drawStar(40, 18, '#c63228');
      drawStar(22, 10, '#f6f3eb');
      ctx.restore();
    } else {
      // 1998–2026: Crisp NASA Blue Meatball Emblem below the Flag!
      const mr = 64;
      ctx.beginPath();
      ctx.arc(mx, my, mr, 0, Math.PI * 2);
      ctx.fillStyle = '#144496';
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#e7edf5';
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(mx - 44, my + 24);
      ctx.lineTo(mx + 6, my - 38);
      ctx.lineTo(mx + 48, my + 12);
      ctx.lineTo(mx + 14, my - 10);
      ctx.closePath();
      ctx.fillStyle = '#d93626';
      ctx.fill();

      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(-0.34);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.ellipse(0, 0, 56, 20, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 34px "Helvetica Neue", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('NASA', mx, my + 4);
    }
  }

  drawVabBaseWeathering(ctx, w, h);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  scope.trackTexture(tex);
  return tex;
}

function createBumperCheckerTexture(scope: DisposableScope): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Matches real July 24, 1950 NASA photo GPN-2000-000613: bright white V-2 body + bold black V-roll triangles & checkerboard
  ctx.fillStyle = '#f0ece2';
  ctx.fillRect(0, 0, size, size);

  // Upper roll-tracking black horizontal ring + bold V-pattern black roll chevrons
  ctx.fillStyle = '#181b20';
  ctx.fillRect(0, 14, size, 12);
  for (let i = 0; i < 4; i++) {
    const x0 = i * 64;
    ctx.beginPath();
    ctx.moveTo(x0 + 6, 26);
    ctx.lineTo(x0 + 32, 134);
    ctx.lineTo(x0 + 58, 26);
    ctx.lineTo(x0 + 46, 26);
    ctx.lineTo(x0 + 32, 102);
    ctx.lineTo(x0 + 18, 26);
    ctx.closePath();
    ctx.fill();
  }

  // Lower classic optical checkerboard band
  const cols = 4;
  const cw = size / cols;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < cols; c++) {
      if ((r + c) % 2 === 0) {
        ctx.fillRect(c * cw, 148 + r * 32, cw, 32);
      }
    }
  }
  ctx.fillStyle = '#c83b28';
  ctx.fillRect(0, 138, size, 8);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  scope.trackTexture(tex);
  return tex;
}

function createParkingLotTexture(scope: DisposableScope): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Weathered Florida NASA concrete/asphalt parking surface
  ctx.fillStyle = '#4e545c';
  ctx.fillRect(0, 0, w, h);

  // Subtle aggregate & oil-drip mottling
  for (let y = 0; y < h; y += 8) {
    ctx.fillStyle = y % 16 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.045)';
    ctx.fillRect(0, y, w, 4);
  }

  // Driving aisles + crisp white parking-stall striping rows (matches cape_1969_apollo11_aerial.jpg!)
  ctx.strokeStyle = 'rgba(236, 234, 224, 0.72)';
  ctx.lineWidth = 3;
  const rowStep = 128;
  for (let r = 0; r < 4; r++) {
    const yMid = r * rowStep + 64;
    // Double center bumper line
    ctx.beginPath();
    ctx.moveTo(16, yMid);
    ctx.lineTo(w - 16, yMid);
    ctx.stroke();

    // Perpendicular parking stall dividers on both sides of row
    for (let x = 24; x <= w - 24; x += 28) {
      ctx.beginPath();
      ctx.moveTo(x, yMid - 34);
      ctx.lineTo(x, yMid + 34);
      ctx.stroke();
    }
  }

  // Yellow perimeter safety curb border
  ctx.strokeStyle = 'rgba(232, 192, 62, 0.65)';
  ctx.lineWidth = 6;
  ctx.strokeRect(6, 6, w - 12, h - 12);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  scope.trackTexture(tex);
  return tex;
}

function createCountdownClockTexture(scope: DisposableScope): THREE.CanvasTexture {
  const w = 512;
  const h = 224;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#10141c';
  ctx.fillRect(0, 0, w, h);

  // Crisp metal bezel
  ctx.strokeStyle = '#5c6674';
  ctx.lineWidth = 10;
  ctx.strokeRect(8, 8, w - 16, h - 16);

  // Top header bar
  ctx.fillStyle = '#1e2c44';
  ctx.fillRect(18, 18, w - 36, 44);
  ctx.fillStyle = '#d7e6f8';
  ctx.font = 'bold 24px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('KENNEDY SPACE CENTER · LC-39A', w * 0.5, 40);

  // Glowing crimson 7-segment-style digital countdown numerals
  ctx.shadowColor = '#ff2a1a';
  ctx.shadowBlur = 18;
  ctx.fillStyle = '#ff4b36';
  ctx.font = 'bold 82px "Courier New", monospace';
  ctx.fillText('T-00:00:10', w * 0.5, 130);

  ctx.shadowBlur = 6;
  ctx.fillStyle = '#ffb060';
  ctx.font = 'bold 20px monospace';
  ctx.fillText('PRESS SITE · LAUNCH STATUS: GO', w * 0.5, 188);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  scope.trackTexture(tex);
  return tex;
}

function createLandingPadTexture(
  variant: 'lz1' | 'lz2' | 'droneship',
  scope: DisposableScope
): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size * 0.5;

  if (variant === 'lz1' || variant === 'lz2') {
    // Matches real SpaceX LZ-1 / LZ-2 photo (cape_2026_lc39a_lz1.jpg):
    // Dark asphalt-concrete target circle + crisp white outer ring + high-contrast yellow inner ring + bold X!
    ctx.fillStyle = '#626870';
    ctx.fillRect(0, 0, size, size);

    // Inner darker asphalt landing circle
    ctx.fillStyle = '#474c54';
    ctx.beginPath();
    ctx.arc(c, c, 212, 0, Math.PI * 2);
    ctx.fill();

    // Subtle concrete expansion joint radial & concentric seams
    ctx.strokeStyle = 'rgba(22,26,32,0.38)';
    ctx.lineWidth = 2;
    for (let r = 64; r < 245; r += 58) {
      ctx.beginPath();
      ctx.arc(c, c, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (let a = 0; a < 12; a++) {
      const ang = (a / 12) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(c, c);
      ctx.lineTo(c + Math.cos(ang) * 250, c + Math.sin(ang) * 250);
      ctx.stroke();
    }

    // Authentic RP-1 rocket exhaust scorch bloom at center
    const scorch = ctx.createRadialGradient(c, c, 12, c, c, 152);
    scorch.addColorStop(0, 'rgba(16,18,22,0.78)');
    scorch.addColorStop(0.55, 'rgba(26,28,32,0.40)');
    scorch.addColorStop(1, 'rgba(26,28,32,0)');
    ctx.fillStyle = scorch;
    ctx.fillRect(0, 0, size, size);

    // Crisp painted white outer perimeter ring
    ctx.strokeStyle = '#eef4fa';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.arc(c, c, 206, 0, Math.PI * 2);
    ctx.stroke();

    // High-contrast SpaceX safety-yellow inner target ring (visible in cape_2026_lc39a_lz1.jpg!)
    ctx.strokeStyle = '#f2c12e';
    ctx.lineWidth = 12;
    ctx.beginPath();
    ctx.arc(c, c, 134, 0, Math.PI * 2);
    ctx.stroke();

    // Bold stylized center 'X'
    ctx.strokeStyle = '#eef4fa';
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.moveTo(c - 72, c - 72);
    ctx.lineTo(c + 72, c + 72);
    ctx.moveTo(c + 72, c - 72);
    ctx.lineTo(c - 72, c + 72);
    ctx.stroke();

    ctx.fillStyle = '#eef4fa';
    ctx.font = 'bold 34px "Helvetica Neue", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(variant === 'lz1' ? 'LZ-1' : 'LZ-2', c, c + 178);
  } else {
    // Offshore Autonomous Spaceport Drone Ship (OCISLY / ASOG steel deck)
    ctx.fillStyle = '#2d343e';
    ctx.fillRect(0, 0, size, size);

    // Steel deck weld plates
    ctx.strokeStyle = 'rgba(18,22,28,0.45)';
    ctx.lineWidth = 2;
    for (let x = 0; x < size; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, size);
      ctx.stroke();
    }
    for (let y = 0; y < size; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
    }

    // Scorch center
    const scorch = ctx.createRadialGradient(c, c, 14, c, c, 165);
    scorch.addColorStop(0, 'rgba(12,14,18,0.75)');
    scorch.addColorStop(1, 'rgba(12,14,18,0)');
    ctx.fillStyle = scorch;
    ctx.fillRect(0, 0, size, size);

    // High-contrast bright safety-gold bullseye ring + bold yellow stylized X
    ctx.strokeStyle = '#f5c738';
    ctx.lineWidth = 22;
    ctx.beginPath();
    ctx.arc(c, c, 160, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#ffe066';
    ctx.lineWidth = 24;
    ctx.beginPath();
    ctx.moveTo(c - 84, c - 84);
    ctx.lineTo(c + 84, c + 84);
    ctx.moveTo(c + 84, c - 84);
    ctx.lineTo(c - 84, c + 84);
    ctx.stroke();

    // High-visibility yellow safety perimeter stripes
    ctx.strokeStyle = '#f2c12e';
    ctx.lineWidth = 14;
    ctx.strokeRect(18, 18, size - 36, size - 36);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  scope.trackTexture(tex);
  return tex;
}

// ============================================================================
// 4. Custom Soft Volumetric Cone Shader (Lighthouse Beam & Shuttle Searchlights)
// ============================================================================

function createVolumetricBeamMaterial(
  colorHex: string,
  baseOpacity: number,
  scope: DisposableScope
): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: baseOpacity },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vec3 rawN = normalMatrix * normal;
        vec3 rawV = -mvPos.xyz;
        vNormalV = rawN / max(length(rawN), 1e-5);
        vViewDir = rawV / max(length(rawV), 1e-5);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      void main() {
        // vUv.y = 1 at tip (source), 0 at far open mouth of cone
        float alongBase = smoothstep(0.05, 0.92, vUv.y);
        float along = pow(max(alongBase, 0.0001), 1.90) * smoothstep(1.0, 0.90, vUv.y);
        // Deep Gaussian-like Fresnel feathering: hits 0 well inside silhouette so zero straight cone edges ever appear!
        vec3 nSafe = vNormalV / max(length(vNormalV), 1e-5);
        vec3 vSafe = vViewDir / max(length(vViewDir), 1e-5);
        float ndv = abs(dot(nSafe, vSafe));
        float edgeBase = smoothstep(0.26, 0.98, ndv);
        float edge = pow(max(edgeBase, 0.0001), 3.05);
        float alpha = along * edge * uOpacity;
        if (alpha < 0.0015) discard;
        gl_FragColor = vec4(uColor * (1.05 + 0.45 * vUv.y), alpha);
      }
    `,
  });
  scope.trackMaterial(mat);
  return mat;
}

// ============================================================================
// 5. Internal Structure Registry & Micro-Life Handle Types
// ============================================================================

interface EraStructureEntry {
  obj: THREE.Object3D;
  /** First era this structure exists (0..4) */
  startEra: number;
  /** Last era this structure persists through (inclusive, default === startEra) */
  endEra: number;
  /** World base Y for grounded extrusion */
  baseY: number;
  /** Normalized radial distance from the Permanent 1868 Lighthouse Anchor (0..1) */
  radialNorm: number;
}

interface PuffParticle {
  mesh: THREE.Object3D;
  mat: THREE.MeshBasicMaterial | THREE.SpriteMaterial;
  dirX: number;
  dirZ: number;
  speed: number;
  phase: number;
  baseScale: number;
}

interface BoosterLegRig {
  pivot: THREE.Group;
  angle: number;
}

// ============================================================================
// 6. Cape Canaveral Space Coast 3D Diorama Factory
// ============================================================================

export function createCapeCanaveralMap(): DioramaMapModule {
  const rootGroup = new THREE.Group();
  rootGroup.name = 'CapeCanaveralMap';

  // Core scene handles populated in init()
  let terrainHandle: SeamlessTerrainHandle | null = null;
  let waterHandle: MiniatureWaterHandle | null = null;
  let scaffoldingRig: ScaffoldingRigHandle | null = null;
  let cranes: TowerCraneHandle[] = [];
  let weatherRig: WeatherParticleRigHandle | null = null;
  let orbitalConstellation: DroneConstellationHandle | null = null;
  let audioCueCb: ((event: AudioCueEvent) => void) | null = null;
  let kitsRef: SceneKits | null = null;

  // Real-OSM Full-World Spaceport Campus Handles (RealCityKit)
  let cityDistrict: RealCityDistrictHandle | null = null;
  let roadNetwork: RealRoadNetworkHandle | null = null;
  let waterAndParks: RealWaterAndParksHandle | null = null;
  let radianceEarly: StreetlightRadianceHandle | null = null;
  let radianceSpaceport: StreetlightRadianceHandle | null = null;
  let turnBasinBarge: THREE.Group | null = null;

  // Permanent 1868 Lighthouse anchor animation refs
  let lighthouseBeamPivot: THREE.Group | null = null;
  let lighthouseBeamMats: THREE.ShaderMaterial[] = [];
  let lighthouseSpotPool: THREE.Mesh | null = null;
  let lighthousePointLight: THREE.PointLight | null = null;
  let permanentPalms: THREE.Group[] = [];

  // Era containers & deterministic structure animation registry
  const structures: EraStructureEntry[] = [];
  const eraGroups: THREE.Group[] = [];
  let eraTransitionWeights = [1, 0, 0, 0, 0];

  // Era 0 micro-life refs
  const schooners: Array<{ obj: THREE.Group; baseX: number; baseZ: number; phase: number; speed: number }> = [];
  let lagoonSkiff: THREE.Group | null = null;

  // Era 1 micro-life refs
  const radarDishes: THREE.Object3D[] = [];
  const milTrucks: Array<{ obj: THREE.Group; offset: number; speed: number }> = [];
  const era1WarningMats: THREE.MeshStandardMaterial[] = [];

  // Era 2 (1969 Apollo 11) & VAB era-facade refs
  let vabSouthMat: THREE.MeshStandardMaterial | null = null;
  let vabTex1969: THREE.CanvasTexture | null = null;
  let vabTex1981: THREE.CanvasTexture | null = null;
  let vabTex2026: THREE.CanvasTexture | null = null;
  let crawlerGroup: THREE.Group | null = null;
  let saturnVGroup: THREE.Group | null = null;
  let saturnPoseY = 0;
  let saturnPlumeGroup: THREE.Group | null = null;
  let saturnCoreMat: THREE.MeshStandardMaterial | null = null;
  let saturnOuterMat: THREE.MeshStandardMaterial | null = null;
  let saturnPlumeHaloMat: THREE.ShaderMaterial | null = null;
  let saturnTrenchGlowMat: THREE.MeshBasicMaterial | null = null;
  const saturnTrenchExitPools: THREE.MeshBasicMaterial[] = [];
  const saturnTrenchFlareMats: THREE.ShaderMaterial[] = [];
  let saturnLaunchLight: THREE.PointLight | null = null;
  let saturnTowerSpotLight: THREE.PointLight | null = null;
  const saturnSteamPuffs: PuffParticle[] = [];
  let pressFlashMats: THREE.MeshStandardMaterial[] = [];
  let trackingShip: THREE.Group | null = null;
  let fullMoonGroup: THREE.Group | null = null;
  let fullMoonHaloMat: THREE.MeshBasicMaterial | null = null;
  let lastSaturnCycle = -1;

  // Era 3 (1981 Space Shuttle) micro-life refs
  const searchlightPivots: Array<{ pivot: THREE.Group; baseRotZ: number; phase: number }> = [];
  const searchlightMats: THREE.ShaderMaterial[] = [];
  const runwayStrobeMats: THREE.MeshStandardMaterial[] = [];
  let astrovanConvoy: THREE.Group[] = [];
  const shuttleLoxPuffs: PuffParticle[] = [];
  let countdownGlowLight: THREE.PointLight | null = null;

  // Era 4 (2026 Reusable Rockets & Artemis) micro-life refs
  let boosterGroup: THREE.Group | null = null;
  let boosterLegs: BoosterLegRig[] = [];
  let boosterPlumeGroup: THREE.Group | null = null;
  let boosterCoreMat: THREE.MeshStandardMaterial | null = null;
  let boosterOuterMat: THREE.MeshStandardMaterial | null = null;
  let lz1TouchdownLight: THREE.PointLight | null = null;
  let starshipSpotLight: THREE.PointLight | null = null;
  let lz1LedMat: THREE.MeshStandardMaterial | null = null;
  const lz1SteamPuffs: PuffParticle[] = [];
  let lz2BoosterGroup: THREE.Group | null = null;
  let lz2BoosterLegs: BoosterLegRig[] = [];
  let lz2PlumeGroup: THREE.Group | null = null;
  let lz2CoreMat: THREE.MeshStandardMaterial | null = null;
  let lz2OuterMat: THREE.MeshStandardMaterial | null = null;
  let droneShipGroup: THREE.Group | null = null;
  let droneShipBeaconMats: THREE.MeshStandardMaterial[] = [];
  const evShuttles: Array<{ obj: THREE.Group; offset: number; speed: number }> = [];
  let lastBoosterCycle = -1;

  // Daytime-gated additive ground light-pool decals (excludes Saturn V F-1 flame-trench fire!)
  const lightPoolRecords: Array<{ mat: THREE.MeshBasicMaterial; baseOpacity: number }> = [];

  // Dynamic cached lighting & time state for water reflections & split-compare determinism
  let currentNightFactor = 0.12;
  let lastWallTime = 0;
  let currentIgnitionIntensity = 0;
  let currentBoosterGlow = 0;
  let currentLighthouseAzimuth = 0;

  // Helper to register any structure for smooth radial One-Day transitions
  const registerStructure = (
    obj: THREE.Object3D,
    startEra: number,
    endEra: number = startEra
  ): void => {
    const dist = Math.hypot(obj.position.x - ANCHOR_X, obj.position.z - ANCHOR_Z);
    const radialNorm = clamp(dist / 36.0, 0, 1);
    structures.push({
      obj,
      startEra,
      endEra,
      baseY: obj.position.y,
      radialNorm,
    });
  };

  // ==========================================================================
  // Procedural Asset Builders (Zero Plain Boxes!)
  // ==========================================================================

  /** Permanent Anchor: 1868 Cape Canaveral Black-and-White Striped Cast-Iron Lighthouse */
  function build1868Lighthouse(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const whiteBandMat = kits.materials.createResinMaterial(
      { color: '#f0eadf', roughness: 0.62, metalness: 0.14, dryBrushStrength: 0.14 },
      scope
    );
    const blackBandMat = kits.materials.createResinMaterial(
      { color: '#1b2029', roughness: 0.56, metalness: 0.28, dryBrushStrength: 0.16 },
      scope
    );
    const brickMat = kits.materials.createSurfaceMaterial('colonial_brick', { color: '#9c5a44' }, scope);
    const brassMat = kits.materials.createBrassMaterial(scope);
    const ironMat = kits.materials.createResinMaterial(
      { color: '#272d36', metalness: 0.72, roughness: 0.42, dryBrushStrength: 0.14 },
      scope
    );
    const cupolaIronMat = kits.materials.createResinMaterial(
      { color: '#1a1e24', metalness: 0.64, roughness: 0.48, dryBrushStrength: 0.14 },
      scope
    );
    // HDR Fresnel lens stays blazing bright even during pitch-black opening spotlight!
    const fresnelMat = kits.materials.createEmissiveMaterial('#ffdc7d', 4.2, scope, false);
    const glassMat = kits.materials.createResinMaterial(
      {
        color: '#ffe8b8',
        emissive: '#ffbe55',
        emissiveIntensity: 0.9,
        transparent: true,
        opacity: 0.46,
        roughness: 0.14,
        metalness: 0.1,
        nightEmissive: false,
      },
      scope
    );

    // 1. Octagonal coquina-and-brick foundation base
    const basePlinth = new THREE.Mesh(new THREE.CylinderGeometry(1.12, 1.28, 0.62, 8), brickMat);
    basePlinth.position.y = 0.31;
    basePlinth.castShadow = true;
    basePlinth.receiveShadow = true;
    g.add(basePlinth);

    // Stone entrance porch + brass-framed keeper doorway
    const porch = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.92, 0.68), whiteBandMat);
    porch.position.set(0.82, 0.56, 0.34);
    porch.rotation.y = Math.atan2(0.82, 0.34);
    porch.castShadow = true;
    g.add(porch);
    const doorGlow = kits.materials.createEmissiveMaterial('#ffb65c', 2.4, scope, false);
    const doorPane = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.48, 0.08), doorGlow);
    doorPane.position.set(1.09, 0.56, 0.46);
    doorPane.rotation.y = Math.atan2(0.82, 0.34);
    g.add(doorPane);

    // 2. 6 Stacked Alternating Black-and-White Cast-Iron Conical Bands (151-ft silhouette!)
    const totalShaftH = 5.4;
    const bandCount = 6;
    const bandH = totalShaftH / bandCount;
    const rBot = 0.84;
    const rTop = 0.44;
    for (let i = 0; i < bandCount; i++) {
      const f0 = i / bandCount;
      const f1 = (i + 1) / bandCount;
      const rb = lerp(rBot, rTop, f0);
      const rt = lerp(rBot, rTop, f1);
      const isBlack = i % 2 === 0;
      const band = new THREE.Mesh(
        new THREE.CylinderGeometry(rt, rb, bandH + 0.015, 20),
        isBlack ? blackBandMat : whiteBandMat
      );
      band.position.y = 0.62 + (i + 0.5) * bandH;
      band.castShadow = true;
      band.receiveShadow = true;
      g.add(band);

      // Cast-iron bolted plate flange ring between bands
      const flange = new THREE.Mesh(new THREE.TorusGeometry(rt + 0.018, 0.024, 6, 20), ironMat);
      flange.rotation.x = Math.PI / 2;
      flange.position.y = 0.62 + (i + 1) * bandH;
      g.add(flange);

      // Tiny recessed stairwell porthole windows on white bands
      if (!isBlack) {
        const port = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.24, 0.08), doorGlow);
        port.position.set(0, band.position.y, rb + 0.01);
        g.add(port);
      }
    }

    const galleryY = 0.62 + totalShaftH;

    // 3. Cantilevered Cast-Iron Watch Deck, White Fluted Corbel Brackets & Black Gallery Railing
    // (Matches cape_1868_lighthouse.jpg: crisp white corbel collar supporting matte-black watch deck!)
    const corbelCount = 14;
    for (let i = 0; i < corbelCount; i++) {
      const ang = (i / corbelCount) * Math.PI * 2;
      const corbel = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.28, 0.36), whiteBandMat);
      corbel.position.set(Math.cos(ang) * 0.54, galleryY - 0.1, Math.sin(ang) * 0.54);
      corbel.rotation.y = -ang + Math.PI / 2;
      g.add(corbel);
    }

    const galleryDeck = new THREE.Mesh(new THREE.CylinderGeometry(0.78, 0.72, 0.12, 16), ironMat);
    galleryDeck.position.y = galleryY + 0.04;
    galleryDeck.castShadow = true;
    g.add(galleryDeck);

    // Gallery perimeter handrail + stanchions
    const railRing = new THREE.Mesh(new THREE.TorusGeometry(0.74, 0.022, 6, 24), ironMat);
    railRing.rotation.x = Math.PI / 2;
    railRing.position.y = galleryY + 0.34;
    g.add(railRing);
    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * Math.PI * 2;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.28, 5), ironMat);
      post.position.set(Math.cos(ang) * 0.74, galleryY + 0.2, Math.sin(ang) * 0.74);
      g.add(post);
    }

    // 4. Brass-Framed Glass Lantern Room + Blazing Golden Fresnel Lens Core
    const watchRoom = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.44, 0.36, 14), blackBandMat);
    watchRoom.position.y = galleryY + 0.26;
    g.add(watchRoom);

    const lanternY = galleryY + 0.72;
    const glassDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.39, 0.39, 0.62, 16), glassMat);
    glassDrum.position.y = lanternY;
    g.add(glassDrum);

    // Brass astragal mullions around lantern room
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.64, 5), brassMat);
      bar.position.set(Math.cos(ang) * 0.4, lanternY, Math.sin(ang) * 0.4);
      g.add(bar);
    }

    // Faceted 1st-Order Golden Fresnel Lens Core
    const fresnelCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 1), fresnelMat);
    fresnelCore.scale.set(1, 1.35, 1);
    fresnelCore.position.y = lanternY;
    g.add(fresnelCore);

    // Authentic matte black cast-iron cupola roof + ventilator ball + lightning spire
    const cupola = new THREE.Mesh(new THREE.ConeGeometry(0.48, 0.42, 16), cupolaIronMat);
    cupola.position.y = lanternY + 0.52;
    cupola.castShadow = true;
    g.add(cupola);
    const ventBall = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 10), brassMat);
    ventBall.position.y = lanternY + 0.76;
    g.add(ventBall);
    const finial = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.025, 0.42, 6), brassMat);
    finial.position.y = lanternY + 1.0;
    g.add(finial);

    // 5. Rotating Atmospheric Dual-Layer Volumetric Golden Fresnel Beam Rig (zero hard cone edges!)
    const beamPivot = new THREE.Group();
    beamPivot.position.y = lanternY;
    g.add(beamPivot);
    lighthouseBeamPivot = beamPivot;

    const beamCoreLen = 22.5;
    const beamCoreGeo = new THREE.ConeGeometry(2.25, beamCoreLen, 28, 4, true);
    beamCoreGeo.translate(0, -beamCoreLen * 0.5, 0);
    beamCoreGeo.rotateX(-Math.PI / 2);
    scope.trackGeometry(beamCoreGeo);

    const beamHaloLen = 26.5;
    const beamHaloGeo = new THREE.ConeGeometry(4.85, beamHaloLen, 32, 6, true);
    beamHaloGeo.translate(0, -beamHaloLen * 0.5, 0);
    beamHaloGeo.rotateX(-Math.PI / 2);
    scope.trackGeometry(beamHaloGeo);

    const beamCoreMat = createVolumetricBeamMaterial('#ffe08c', 0.19, scope);
    const beamHaloMat = createVolumetricBeamMaterial('#ffcf6c', 0.10, scope);
    lighthouseBeamMats = [beamCoreMat, beamHaloMat];

    for (const dirY of [0, Math.PI]) {
      const coreMesh = new THREE.Mesh(beamCoreGeo, beamCoreMat);
      coreMesh.rotation.y = dirY;
      coreMesh.rotation.x = 0.12;
      coreMesh.renderOrder = 6;
      beamPivot.add(coreMesh);

      const haloMesh = new THREE.Mesh(beamHaloGeo, beamHaloMat);
      haloMesh.rotation.y = dirY;
      haloMesh.rotation.x = 0.12;
      haloMesh.renderOrder = 6;
      beamPivot.add(haloMesh);
    }

    // Warm anchor ground glow pool & dedicated golden PointLight
    const basePool = kits.arch.createLightPool(5.4, '#ffcb74', 0.58, scope);
    basePool.position.y = 0.04;
    g.add(basePool);

    const spotPool = kits.arch.createLightPool(3.4, '#ffd988', 0.42, scope);
    spotPool.position.set(0, 0.12, 0);
    lighthouseSpotPool = spotPool;
    rootGroup.add(spotPool);

    const ptLight = new THREE.PointLight('#ffcc72', 4.5, 22, 1.5);
    ptLight.position.set(0, lanternY + 0.15, 0);
    g.add(ptLight);
    lighthousePointLight = ptLight;

    g.add(kits.arch.createContactShadow(2.8, 2.8, 0.65, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Historic 1888 Red-Brick Oil House & Domed Brick Rainwater Cistern beside the 1868 Lighthouse */
  function buildLighthouseOilHouseAndCistern(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const brickMat = kits.materials.createSurfaceMaterial('colonial_brick', { color: '#964a38' }, scope);
    const cisternBrick = kits.materials.createSurfaceMaterial('colonial_brick', { color: '#a25a44' }, scope);
    const roofMat = kits.materials.createResinMaterial({ color: '#3d444c', metalness: 0.52, roughness: 0.5 }, scope);
    const ironMat = kits.materials.createResinMaterial({ color: '#242930', metalness: 0.68, roughness: 0.46 }, scope);

    // Red-brick kerosene Oil House (1.15 x 0.95 x 0.95)
    const oilBody = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.85, 0.95), brickMat);
    oilBody.position.y = 0.425;
    oilBody.castShadow = true;
    oilBody.receiveShadow = true;
    g.add(oilBody);

    const roofShape = new THREE.Shape();
    roofShape.moveTo(-0.64, 0);
    roofShape.lineTo(0, 0.44);
    roofShape.lineTo(0.64, 0);
    roofShape.closePath();
    const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: 1.05, bevelEnabled: false });
    roofGeo.translate(0, 0.85, -0.525);
    const oilRoof = new THREE.Mesh(roofGeo, roofMat);
    oilRoof.castShadow = true;
    g.add(oilRoof);

    const ironDoor = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.62, 0.06), ironMat);
    ironDoor.position.set(0, 0.34, 0.48);
    g.add(ironDoor);

    // Domed brick rainwater cistern (r = 0.48) right beside the oil house
    const cisternWall = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.5, 0.56, 14), cisternBrick);
    cisternWall.position.set(1.22, 0.28, 0.25);
    cisternWall.castShadow = true;
    g.add(cisternWall);
    const cisternDome = new THREE.Mesh(
      new THREE.SphereGeometry(0.49, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.5),
      cisternBrick
    );
    cisternDome.scale.y = 0.62;
    cisternDome.position.set(1.22, 0.55, 0.25);
    g.add(cisternDome);

    g.add(kits.arch.createContactShadow(2.6, 1.8, 0.52, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Permanent Anchor Compound Detail: White Picket Fence & Weathered Dune Boardwalk around 1868 Lighthouse */
  function build1868LighthouseFenceAndBoardwalk(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const picketMat = kits.materials.createResinMaterial({ color: '#ece7dc', roughness: 0.78 }, scope);
    const boardMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#8f7454', roughness: 0.9 }, scope);

    // Low white compound picket fence enclosing the lighthouse lawn
    const ringR = 2.85;
    const postCount = 24;
    for (let i = 0; i < postCount; i++) {
      // Leave clean entrance opening on South-East side for the boardwalk
      if (i >= 3 && i <= 5) continue;
      const a0 = (i / postCount) * Math.PI * 2;
      const a1 = ((i + 1) / postCount) * Math.PI * 2;
      const px = Math.cos(a0) * ringR;
      const pz = Math.sin(a0) * ringR;
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.34, 0.055), picketMat);
      post.position.set(px, 0.17, pz);
      g.add(post);
      if (i !== 2) {
        const mx = (Math.cos(a0) + Math.cos(a1)) * 0.5 * ringR;
        const mz = (Math.sin(a0) + Math.sin(a1)) * 0.5 * ringR;
        const segLen = Math.hypot(Math.cos(a1) - Math.cos(a0), Math.sin(a1) - Math.sin(a0)) * ringR;
        const rail = new THREE.Mesh(new THREE.BoxGeometry(segLen, 0.045, 0.03), picketMat);
        rail.position.set(mx, 0.24, mz);
        rail.rotation.y = -Math.atan2(Math.sin(a1) - Math.sin(a0), Math.cos(a1) - Math.cos(a0));
        g.add(rail);
      }
    }

    // Weathered timber coastal dune boardwalk leading from Lighthouse doorway toward the Oil House & road
    for (let s = 0; s < 14; s++) {
      const plank = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.04, 0.19), boardMat);
      plank.position.set(1.15 + s * 0.23, 0.04, 0.65 + s * 0.14);
      plank.rotation.y = -0.52;
      plank.receiveShadow = true;
      g.add(plank);
    }

    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Era 1 (1950 Bumper 8 Firing Line): Newsreel/Tracking Camera Tripods, Megaphone & Instrumentation Shed (matches cape_1950_bumper8.jpg!) */
  function build1950CameraCrew(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const darkMat = kits.materials.createResinMaterial({ color: '#272c32', metalness: 0.6, roughness: 0.45 }, scope);
    const shedMat = kits.materials.createSurfaceMaterial('clapboard', { color: '#cec8ba', roughness: 0.86 }, scope);
    const roofMat = kits.materials.createResinMaterial({ color: '#8a9298', metalness: 0.45, roughness: 0.55 }, scope);

    // Low sloped-roof wooden camera/telemetry bunker shed (foreground right of cape_1950_bumper8.jpg)
    const shed = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.72, 1.15), shedMat);
    shed.position.set(1.5, 0.36, 0.3);
    shed.castShadow = true;
    g.add(shed);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.08, 1.32), roofMat);
    roof.position.set(1.5, 0.76, 0.3);
    roof.rotation.z = -0.18;
    g.add(roof);

    // 4 Tripod-mounted newsreel & high-speed tracking cameras facing Bumper 8
    const figPts: Array<{ x: number; y: number; z: number; rotY: number; scale: number }> = [];
    for (let i = 0; i < 4; i++) {
      const cx = -1.4 + i * 0.68;
      const cz = (i % 2) * 0.25;
      const tripod = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.44, 3), darkMat);
      tripod.position.set(cx, 0.22, cz);
      g.add(tripod);
      const cam = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.14, 0.24), darkMat);
      cam.position.set(cx, 0.48, cz);
      g.add(cam);
      figPts.push({ x: cx - 0.12, y: 0.02, z: cz + 0.24, rotY: Math.PI, scale: 0.92 });
    }
    g.add(kits.arch.createMiniatureFigurineInstanced(figPts, scope));

    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /**
   * Instanced Authentic Florida Barrier-Island Coastal Scrub (Photo-Real Matte Botanical Geometry):
   * - Spiky multi-frond Florida Saw Palmetto (Serenoa repens) rosettes built from V-creased arching frond blades
   * - Crossed angled matte-botanical coastal sea-grape / wax-myrtle leaf clusters (ZERO smooth glowing pebbles!)
   * - Delicate multi-blade salt-marsh cordgrass softening both Banana River Lagoon banks (ZERO spiky sawtooth cones!)
   * - Muted sea-oat foredune clusters along the Atlantic beach berm
   */
  function buildFloridaBarrierScrub(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const rng = createRng(18682026);
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();

    // Helper: exclude engineered real-OSM aerospace pads, parking lots, roads, runway, and lighthouse crown
    const isClearOfPads = (x: number, z: number): boolean => {
      if (Math.hypot(x - ANCHOR_X, z - ANCHOR_Z) < 2.8) return false;
      if (Math.hypot(x - VAB_POS[0], z - VAB_POS[1]) < 4.6) return false;
      if (Math.hypot(x - LCC_POS[0], z - LCC_POS[1]) < 3.6) return false;
      if (Math.hypot(x - LC39A_POS[0], z - LC39A_POS[1]) < 6.4) return false;
      if (Math.hypot(x - HIF_POS[0], z - HIF_POS[1]) < 3.8) return false;
      if (Math.hypot(x - ARTEMIS_POS[0], z - ARTEMIS_POS[1]) < 4.2) return false;
      if (Math.hypot(x - LZ1_POS[0], z - LZ1_POS[1]) < 4.8) return false;
      if (Math.hypot(x - LZ2_POS[0], z - LZ2_POS[1]) < 3.2) return false;
      if (Math.hypot(x - PRESS_SITE_POS[0], z - PRESS_SITE_POS[1]) < 2.6) return false;
      if (Math.hypot(x - CLOCK_POS[0], z - CLOCK_POS[1]) < 1.8) return false;
      // Keep NASA employee parking aprons & OPF concrete yards clear of palmettos
      if (x > -12.4 && x < 3.2 && z > -8.2 && z < -3.0) return false;
      if (Math.hypot(x + 13.08, z + 11.26) < 3.2) return false; // OPF complex
      // Keep SLF Runway 15/33, Dual-Lane Crawlerway, Tow-Way & NASA Causeway clear
      if (distToSegment2D(x, z, SLF_START[0], SLF_START[1], SLF_END[0], SLF_END[1]).dist < 3.4) return false;
      if (distToSegment2D(x, z, VAB_POS[0] + 2.2, VAB_POS[1], LC39A_POS[0] - 1.5, LC39A_POS[1]).dist < 2.5) return false;
      if (distToSegment2D(x, z, -24.2, -10.0, -11.5, -10.5).dist < 1.6) return false;
      if (Math.abs(z - 2.6) < 1.3 && x > -22.5 && x < 17.5) return false;
      if (distToSegment2D(x, z, 16.5, -2.5, 15.0, 10.5).dist < 1.5) return false;
      return true;
    };

    // Procedural Geometry 1: Spiky Multi-Frond Florida Saw Palmetto (Serenoa repens) Rosette
    // Built from 11 arched V-folded lance-frond blades radiating across 2 tiers with root-AO vertex shading!
    const buildSawPalmettoGeo = (): THREE.BufferGeometry => {
      const positions: number[] = [];
      const colors: number[] = [];
      const pushTri = (
        ax: number, ay: number, az: number, ca: number,
        bx: number, by: number, bz: number, cb: number,
        cx: number, cy: number, cz: number, cc: number
      ) => {
        positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
        colors.push(ca, ca, ca, cb, cb, cb, cc, cc, cc);
      };

      const addFrond = (
        yaw: number,
        len: number,
        midW: number,
        archH: number,
        tipDrop: number,
        baseOffset: number
      ) => {
        const ca = Math.cos(yaw);
        const sa = Math.sin(yaw);
        const px = -sa;
        const pz = ca;
        const bx = ca * baseOffset;
        const bz = sa * baseOffset;
        const mx = ca * (baseOffset + len * 0.56);
        const mz = sa * (baseOffset + len * 0.56);
        const tx = ca * (baseOffset + len);
        const tz = sa * (baseOffset + len);

        const baseY = 0.02;
        const midRidgeY = archH;
        const midEdgeY = archH - midW * 0.24; // subtle palmate V-crease
        const tipY = Math.max(0.04, archH - tipDrop);

        const mlX = mx + px * midW;
        const mlZ = mz + pz * midW;
        const mrX = mx - px * midW;
        const mrZ = mz - pz * midW;

        // 4 triangles forming a creased spiky palmate blade (left/right lower + left/right tapered tip)
        pushTri(bx, baseY, bz, 0.48, mlX, midEdgeY, mlZ, 0.88, mx, midRidgeY, mz, 0.96);
        pushTri(bx, baseY, bz, 0.48, mx, midRidgeY, mz, 0.96, mrX, midEdgeY, mrZ, 0.88);
        pushTri(mx, midRidgeY, mz, 0.96, mlX, midEdgeY, mlZ, 0.88, tx, tipY, tz, 1.0);
        pushTri(mx, midRidgeY, mz, 0.96, tx, tipY, tz, 1.0, mrX, midEdgeY, mrZ, 0.88);
      };

      // Lower wide-spreading spiky saw-palmetto fan fronds (7 blades)
      for (let i = 0; i < 7; i++) {
        const yaw = (i / 7) * Math.PI * 2 + (i % 2) * 0.14;
        const len = 0.72 + (i % 3) * 0.12;
        addFrond(yaw, len, 0.18 + (i % 2) * 0.04, 0.34 + (i % 2) * 0.08, 0.18, 0.06);
      }
      // Inner steeper crown fronds (4 taller upright blades)
      for (let i = 0; i < 4; i++) {
        const yaw = (i / 4) * Math.PI * 2 + 0.42;
        addFrond(yaw, 0.54 + (i % 2) * 0.09, 0.15, 0.52 + (i % 2) * 0.08, 0.12, 0.03);
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      geo.computeVertexNormals();
      // Gently bias normals upward so harsh side-grazing angles stay soft & matte
      const norm = geo.attributes.normal;
      const v = new THREE.Vector3();
      for (let i = 0; i < norm.count; i++) {
        v.fromBufferAttribute(norm, i).lerp(new THREE.Vector3(0, 1, 0), 0.42).normalize();
        norm.setXYZ(i, v.x, v.y, v.z);
      }
      scope.trackGeometry(geo);
      return geo;
    };

    // Procedural Geometry 2: Crossed Angled Coastal Sea-Grape / Wax-Myrtle Botanical Leaf Cluster
    // Built from 6 intersecting irregular tilted broad-leaf planes (ZERO rounded pebble spheres!)
    const buildSeaGrapeClusterGeo = (): THREE.BufferGeometry => {
      const positions: number[] = [];
      const colors: number[] = [];
      const pushTri = (
        ax: number, ay: number, az: number, ca: number,
        bx: number, by: number, bz: number, cb: number,
        cx: number, cy: number, cz: number, cc: number
      ) => {
        positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
        colors.push(ca, ca, ca, cb, cb, cb, cc, cc, cc);
      };

      for (let i = 0; i < 6; i++) {
        const yaw = (i / 6) * Math.PI * 2 + (i % 2) * 0.25;
        const ca = Math.cos(yaw);
        const sa = Math.sin(yaw);
        const px = -sa;
        const pz = ca;
        const rOut = 0.56 + (i % 3) * 0.11;
        const w = 0.24 + (i % 2) * 0.06;
        const hMid = 0.30 + (i % 2) * 0.12;
        const hTip = 0.22 + (i % 3) * 0.10;
        const ox = ca * 0.08;
        const oz = sa * 0.08;

        const mX = ox + ca * rOut * 0.52;
        const mZ = oz + sa * rOut * 0.52;
        const tX = ox + ca * rOut;
        const tZ = oz + sa * rOut;

        pushTri(ox, 0.02, oz, 0.50, mX + px * w, hMid, mZ + pz * w, 0.86, tX, hTip, tZ, 0.98);
        pushTri(ox, 0.02, oz, 0.50, tX, hTip, tZ, 0.98, mX - px * w, hMid * 0.92, mZ - pz * w, 0.84);
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      geo.computeVertexNormals();
      const norm = geo.attributes.normal;
      const v = new THREE.Vector3();
      for (let i = 0; i < norm.count; i++) {
        v.fromBufferAttribute(norm, i).lerp(new THREE.Vector3(0, 1, 0), 0.5).normalize();
        norm.setXYZ(i, v.x, v.y, v.z);
      }
      scope.trackGeometry(geo);
      return geo;
    };

    // Procedural Geometry 3: Subtle Multi-Blade Coastal Marsh Cordgrass & Dune Sea-Oat Grass Tuft
    // 8 slender arching narrow grass blades — replaces spiky triangular cones along the lagoon edge!
    const buildMarshGrassTuftGeo = (): THREE.BufferGeometry => {
      const positions: number[] = [];
      const colors: number[] = [];
      const pushTri = (
        ax: number, ay: number, az: number, ca: number,
        bx: number, by: number, bz: number, cb: number,
        cx: number, cy: number, cz: number, cc: number
      ) => {
        positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
        colors.push(ca, ca, ca, cb, cb, cb, cc, cc, cc);
      };

      for (let i = 0; i < 8; i++) {
        const yaw = (i / 8) * Math.PI * 2 + (i % 2) * 0.22;
        const ca = Math.cos(yaw);
        const sa = Math.sin(yaw);
        const px = -sa;
        const pz = ca;
        const r0 = 0.04 + (i % 3) * 0.045;
        const lean = 0.16 + (i % 3) * 0.08;
        const h = 0.30 + (i % 4) * 0.065;
        const bw = 0.036;

        const bx = ca * r0;
        const bz = sa * r0;
        const mx = ca * (r0 + lean * 0.55);
        const mz = sa * (r0 + lean * 0.55);
        const tx = ca * (r0 + lean);
        const tz = sa * (r0 + lean);

        pushTri(bx + px * bw, 0.0, bz + pz * bw, 0.42, bx - px * bw, 0.0, bz - pz * bw, 0.42, mx + px * (bw * 0.55), h * 0.58, mz + pz * (bw * 0.55), 0.80);
        pushTri(bx - px * bw, 0.0, bz - pz * bw, 0.42, mx - px * (bw * 0.55), h * 0.58, mz - pz * (bw * 0.55), 0.80, mx + px * (bw * 0.55), h * 0.58, mz + pz * (bw * 0.55), 0.80);
        pushTri(mx + px * (bw * 0.55), h * 0.58, mz + pz * (bw * 0.55), 0.80, mx - px * (bw * 0.55), h * 0.58, mz - pz * (bw * 0.55), 0.80, tx, h, tz, 0.98);
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      geo.computeVertexNormals();
      const norm = geo.attributes.normal;
      const v = new THREE.Vector3();
      for (let i = 0; i < norm.count; i++) {
        v.fromBufferAttribute(norm, i).lerp(new THREE.Vector3(0, 1, 0), 0.6).normalize();
        norm.setXYZ(i, v.x, v.y, v.z);
      }
      scope.trackGeometry(geo);
      return geo;
    };

    // 1. Spiky Florida Saw Palmetto & Coastal Sea-Grape Botanical Clusters across the full R=40 Barrier Peninsula
    type ScrubPt = { x: number; y: number; z: number; sx: number; sy: number; rot: number; hex: string };
    const palmettoPts: ScrubPt[] = [];
    const seaGrapePts: ScrubPt[] = [];
    const coastalGreens = ['#223821', '#2c4627', '#38522f', '#263f24', '#1d321c'];

    for (let i = 0; i < 820; i++) {
      const ang = rng() * Math.PI * 2;
      const rad = 2.4 + Math.sqrt(rng()) * 37.8;
      const x = Math.cos(ang) * rad;
      const z = Math.sin(ang) * rad;
      const y = canaveralTerrainHeight(x, z);
      if (y < 0.24 || x > atlanticCoastX(z) - 1.15 || !isClearOfPads(x, z)) continue;
      const isForedune = Math.abs(x - (atlanticCoastX(z) - 2.0)) < 2.2;
      const hex = isForedune
        ? rng() > 0.45 ? '#3a5430' : '#2d4728'
        : coastalGreens[Math.floor(rng() * coastalGreens.length)];
      const pt: ScrubPt = {
        x,
        y: y - 0.03,
        z,
        sx: 0.66 + rng() * 0.72,
        sy: 0.60 + rng() * 0.56,
        rot: rng() * Math.PI * 2,
        hex,
      };
      if (rng() < 0.64) palmettoPts.push(pt);
      else seaGrapePts.push(pt);
    }

    // Matte coastal botanical shader: roughness 0.90, rimStrength 0.06 -> ZERO glowing pebble outlines!
    const botanicalScrubMat = kits.materials.createResinMaterial(
      {
        color: '#ffffff',
        roughness: 0.90,
        metalness: 0.0,
        rimStrength: 0.06,
        dryBrushStrength: 0.02,
        creviceStrength: 0.24,
        resinGrain: 0.06,
        vertexColors: true,
        side: THREE.DoubleSide,
      },
      scope
    );

    if (palmettoPts.length > 0) {
      const palmettoGeo = buildSawPalmettoGeo();
      const palmettoMesh = new THREE.InstancedMesh(palmettoGeo, botanicalScrubMat, palmettoPts.length);
      palmettoMesh.castShadow = true;
      palmettoMesh.receiveShadow = true;
      for (let i = 0; i < palmettoPts.length; i++) {
        const p = palmettoPts[i];
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set((rng() - 0.5) * 0.14, p.rot, (rng() - 0.5) * 0.14);
        dummy.scale.set(p.sx, p.sy, p.sx * (0.88 + rng() * 0.24));
        dummy.updateMatrix();
        palmettoMesh.setMatrixAt(i, dummy.matrix);
        col.set(p.hex);
        palmettoMesh.setColorAt(i, col);
      }
      palmettoMesh.instanceMatrix.needsUpdate = true;
      if (palmettoMesh.instanceColor) palmettoMesh.instanceColor.needsUpdate = true;
      g.add(palmettoMesh);
    }

    if (seaGrapePts.length > 0) {
      const seaGrapeGeo = buildSeaGrapeClusterGeo();
      const seaGrapeMesh = new THREE.InstancedMesh(seaGrapeGeo, botanicalScrubMat, seaGrapePts.length);
      seaGrapeMesh.castShadow = true;
      seaGrapeMesh.receiveShadow = true;
      for (let i = 0; i < seaGrapePts.length; i++) {
        const p = seaGrapePts[i];
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set((rng() - 0.5) * 0.12, p.rot, (rng() - 0.5) * 0.12);
        dummy.scale.set(p.sx * 1.08, p.sy * 0.92, p.sx * (0.9 + rng() * 0.22));
        dummy.updateMatrix();
        seaGrapeMesh.setMatrixAt(i, dummy.matrix);
        col.set(p.hex);
        seaGrapeMesh.setColorAt(i, col);
      }
      seaGrapeMesh.instanceMatrix.needsUpdate = true;
      if (seaGrapeMesh.instanceColor) seaGrapeMesh.instanceColor.needsUpdate = true;
      g.add(seaGrapeMesh);
    }

    // 2. Subtle Organic Salt-Marsh Cordgrass Blades softening Barge Canal, Banana River Lagoon & Coastal Marshes!
    const marshPts: Array<{ x: number; y: number; z: number; sc: number; rot: number; hex: string }> = [];
    // Barge Canal marsh edges (south of NASA Causeway bridge z > 3.6 down to Banana River Lagoon)
    for (let z = 3.8; z <= 26.5; z += 0.82) {
      const cCx = bargeCanalCenterX(z);
      const cHw = bargeCanalHalfWidth(z);
      if (Math.abs(z - 14.3) < 1.6) continue; // Keep Coastal Access Bridge clear
      for (const side of [-1, 1]) {
        if (rng() < 0.22) continue;
        const clusterN = rng() > 0.5 ? 2 : 1;
        for (let k = 0; k < clusterN; k++) {
          const zj = z + (rng() - 0.5) * 0.75;
          const x = cCx + side * (cHw + 0.15 + rng() * 0.95);
          const y = canaveralTerrainHeight(x, zj);
          if (y < -0.02 || y > 0.52) continue;
          marshPts.push({
            x,
            y: Math.max(0.01, y - 0.02),
            z: zj,
            sc: 0.68 + rng() * 0.64,
            rot: rng() * Math.PI * 2,
            hex: rng() > 0.55 ? '#1c311b' : rng() > 0.45 ? '#263e22' : '#31492a',
          });
        }
      }
    }

    // Sweeping SW Banana River Lagoon shore cordgrass & northern wetland edges
    for (let i = 0; i < 180; i++) {
      const x = -34.0 + rng() * 58.0;
      const z = rng() < 0.5 ? 6.0 + rng() * 22.0 : -34.0 + rng() * 12.0;
      const y = canaveralTerrainHeight(x, z);
      if (y < 0.0 || y > 0.36 || !isClearOfPads(x, z)) continue;
      marshPts.push({
        x,
        y: Math.max(0.01, y - 0.02),
        z,
        sc: 0.72 + rng() * 0.66,
        rot: rng() * Math.PI * 2,
        hex: rng() > 0.5 ? '#1f341d' : '#2d4528',
      });
    }

    // Muted coastal sea-oat foredune blades along the full Atlantic beach berm (z ∈ [-34, +32])
    for (let z = -34; z <= 32; z += 0.92) {
      const x = atlanticCoastX(z) - 1.55 - rng() * 1.55;
      const y = canaveralTerrainHeight(x, z);
      if (y < 0.2 || !isClearOfPads(x, z)) continue;
      marshPts.push({
        x,
        y: y - 0.02,
        z: z + (rng() - 0.5) * 0.65,
        sc: 0.70 + rng() * 0.62,
        rot: rng() * Math.PI * 2,
        hex: rng() > 0.45 ? '#6d6944' : '#455934',
      });
    }

    if (marshPts.length > 0) {
      const tuftGeo = buildMarshGrassTuftGeo();
      const marshMat = kits.materials.createResinMaterial(
        {
          color: '#ffffff',
          roughness: 0.92,
          metalness: 0.0,
          rimStrength: 0.05,
          dryBrushStrength: 0.01,
          creviceStrength: 0.18,
          resinGrain: 0.05,
          vertexColors: true,
          side: THREE.DoubleSide,
        },
        scope
      );
      const marshMesh = new THREE.InstancedMesh(tuftGeo, marshMat, marshPts.length);
      marshMesh.castShadow = false;
      marshMesh.receiveShadow = true;
      for (let i = 0; i < marshPts.length; i++) {
        const p = marshPts[i];
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set((rng() - 0.5) * 0.14, p.rot, (rng() - 0.5) * 0.14);
        dummy.scale.set(p.sc * 1.15, p.sc * 0.92, p.sc * 1.15);
        dummy.updateMatrix();
        marshMesh.setMatrixAt(i, dummy.matrix);
        col.set(p.hex);
        marshMesh.setColorAt(i, col);
      }
      marshMesh.instanceMatrix.needsUpdate = true;
      if (marshMesh.instanceColor) marshMesh.instanceColor.needsUpdate = true;
      g.add(marshMesh);
    }

    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Sculpted coastal sea-oat dune clump */
  function createSeaOatTuft(seed: number, scope: DisposableScope, kits: SceneKits): THREE.Group {
    const rng = createRng(seed);
    const g = new THREE.Group();
    const stalkMat = kits.materials.createResinMaterial(
      { color: '#455936', roughness: 0.92, rimStrength: 0.06, dryBrushStrength: 0.02 },
      scope
    );
    const plumeMat = kits.materials.createResinMaterial(
      { color: '#9c8c5e', roughness: 0.90, rimStrength: 0.08, dryBrushStrength: 0.02 },
      scope
    );
    const blades = 5;
    for (let i = 0; i < blades; i++) {
      const ang = (i / blades) * Math.PI * 2 + rng() * 0.5;
      const h = 0.36 + rng() * 0.28;
      const blade = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.035, h, 5), stalkMat);
      blade.position.set(Math.cos(ang) * 0.12, h * 0.46, Math.sin(ang) * 0.12);
      blade.rotation.z = Math.cos(ang) * (0.28 + rng() * 0.22);
      blade.rotation.x = Math.sin(ang) * (0.28 + rng() * 0.22);
      g.add(blade);
      const head = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.16, 5), plumeMat);
      head.position.set(
        blade.position.x + Math.cos(ang) * 0.08,
        h * 0.92,
        blade.position.z + Math.sin(ang) * 0.08
      );
      head.rotation.copy(blade.rotation);
      g.add(head);
    }
    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Lagoon Citrus Tree (compact glossy orange-bearing Florida grove tree) */
  function createCitrusTree(seed: number, scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = kits.arch.createFlockedResinTree(
      {
        height: 1.9,
        canopyRadius: 0.95,
        foliageColor: '#3f6a3c',
        tipColor: '#698e4c',
        clusters: 5,
        seed,
      },
      scope
    );
    const orangeMat = kits.materials.createResinMaterial({ color: '#e6822c', roughness: 0.65 }, scope);
    const rng = createRng(seed + 77);
    for (let i = 0; i < 6; i++) {
      const a = rng() * Math.PI * 2;
      const o = new THREE.Mesh(new THREE.SphereGeometry(0.085, 6, 6), orangeMat);
      o.position.set(Math.cos(a) * 0.62, 1.25 + rng() * 0.45, Math.sin(a) * 0.62);
      g.add(o);
    }
    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Era 1: Curved Corrugated Quonset Hut */
  function createQuonsetHut(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const metalMat = kits.materials.createResinMaterial(
      { color: '#8f989e', metalness: 0.48, roughness: 0.56, dryBrushStrength: 0.14 },
      scope
    );
    const endMat = kits.materials.createSurfaceMaterial('clapboard', { color: '#788078' }, scope);
    const winMat = kits.materials.createEmissiveMaterial('#ffd58c', 2.2, scope);

    const concretePad = new THREE.Mesh(
      new THREE.BoxGeometry(2.1, 0.14, 3.2),
      kits.materials.createSurfaceMaterial('limestone', { color: '#9c9890' }, scope)
    );
    concretePad.position.y = 0.07;
    concretePad.receiveShadow = true;
    g.add(concretePad);

    const shellGeo = new THREE.CylinderGeometry(0.95, 0.95, 2.9, 16, 1, false, 0, Math.PI);
    shellGeo.rotateZ(Math.PI / 2);
    shellGeo.rotateY(Math.PI / 2);
    const shell = new THREE.Mesh(shellGeo, metalMat);
    shell.position.y = 0.14;
    shell.castShadow = true;
    shell.receiveShadow = true;
    g.add(shell);

    // Corrugation ribs
    for (let z = -1.2; z <= 1.21; z += 0.4) {
      const rib = new THREE.Mesh(
        new THREE.TorusGeometry(0.96, 0.022, 6, 16, Math.PI),
        metalMat
      );
      rib.position.set(0, 0.14, z);
      g.add(rib);
    }

    // End bulkheads + warm lit office windows & door
    for (const sz of [-1.45, 1.45]) {
      const endWall = new THREE.Mesh(new THREE.CircleGeometry(0.94, 16, 0, Math.PI), endMat);
      endWall.position.set(0, 0.14, sz);
      if (sz < 0) endWall.rotation.y = Math.PI;
      g.add(endWall);

      for (const wx of [-0.42, 0.42]) {
        const win = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.06), winMat);
        win.position.set(wx, 0.52, sz + (sz > 0 ? 0.02 : -0.02));
        g.add(win);
      }
    }

    // Roof ventilator turbine
    const vent = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.24, 8), metalMat);
    vent.position.set(0, 1.18, 0.35);
    g.add(vent);

    g.add(kits.arch.createContactShadow(2.4, 3.5, 0.56, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Era 1: Reinforced Concrete Launch Blockhouse */
  function createLaunchBlockhouse(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const concMat = kits.materials.createSurfaceMaterial('limestone', { color: '#9f9b90', roughness: 0.88 }, scope);
    const darkSteel = kits.materials.createResinMaterial({ color: '#394048', metalness: 0.65, roughness: 0.45 }, scope);
    const slitGlow = kits.materials.createEmissiveMaterial('#b9ffbe', 2.4, scope);
    const warnMat = kits.materials.createEmissiveMaterial('#ffaa38', 3.2, scope);

    // Sloped octagonal blast-proof concrete bunker
    const base = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 2.35, 1.18, 8), concMat);
    base.position.y = 0.59;
    base.castShadow = true;
    base.receiveShadow = true;
    g.add(base);

    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(1.72, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.46),
      concMat
    );
    dome.scale.y = 0.42;
    dome.position.y = 1.16;
    dome.castShadow = true;
    g.add(dome);

    // Armored concrete blast eyebrow visor + recessed observation slits facing LC-3 / Pad 3
    for (let i = -1; i <= 1; i++) {
      const ang = i * 0.42 - 0.35;
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.22, 0.24), darkSteel);
      frame.position.set(Math.cos(ang) * 1.9, 0.82, Math.sin(ang) * 1.9);
      frame.rotation.y = -ang + Math.PI / 2;
      g.add(frame);

      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.14, 0.46), concMat);
      visor.position.set(Math.cos(ang) * 2.02, 0.98, Math.sin(ang) * 2.02);
      visor.rotation.y = -ang + Math.PI / 2;
      visor.castShadow = true;
      g.add(visor);

      const glass = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.11, 0.26), slitGlow);
      glass.position.copy(frame.position);
      glass.rotation.copy(frame.rotation);
      g.add(glass);
    }

    // Authentic 1950 sandbagged blast revetments hugging the LC-3 blockhouse base
    const sandbagMat = kits.materials.createResinMaterial({ color: '#b5a282', roughness: 0.92 }, scope);
    for (let i = 0; i < 14; i++) {
      const ang = (i / 14) * Math.PI * 1.35 - 1.1;
      const bag = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.34, 0.38), sandbagMat);
      bag.position.set(Math.cos(ang) * 2.48, 0.17, Math.sin(ang) * 2.48);
      bag.rotation.y = -ang + Math.PI / 2;
      bag.castShadow = true;
      g.add(bag);
    }

    // Periscope mast + rotating beacon on roof
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 0.95, 8), darkSteel);
    mast.position.set(0, 1.95, 0);
    g.add(mast);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 8), warnMat);
    lamp.position.y = 2.46;
    g.add(lamp);
    era1WarningMats.push(warnMat);

    g.add(kits.arch.createContactShadow(4.8, 4.8, 0.64, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Era 1: Rotating Atlantic Telemetry Radar Tower */
  function createTelemetryRadarTower(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const steelMat = kits.materials.createResinMaterial(
      { color: '#8c949c', metalness: 0.56, roughness: 0.46, dryBrushStrength: 0.15 },
      scope
    );
    const dishMat = kits.materials.createResinMaterial(
      { color: '#d5dde4', metalness: 0.42, roughness: 0.52, side: THREE.DoubleSide },
      scope
    );
    const warnMat = kits.materials.createEmissiveMaterial('#ff8c2e', 3.0, scope);

    const h = 3.2;
    // 4 tapered lattice legs
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.065, h, 6), steelMat);
        leg.position.set(sx * 0.48, h * 0.5, sz * 0.48);
        leg.rotation.z = sx * 0.11;
        leg.rotation.x = -sz * 0.11;
        leg.castShadow = true;
        g.add(leg);
      }
    }
    // Cross decks
    for (const y of [1.1, 2.15, h]) {
      const s = lerp(1.1, 0.62, y / h);
      const deck = new THREE.Mesh(new THREE.BoxGeometry(s, 0.08, s), steelMat);
      deck.position.y = y;
      g.add(deck);
    }

    // Rotating parabolic mesh radar dish
    const rotor = new THREE.Group();
    rotor.position.y = h + 0.55;
    g.add(rotor);
    radarDishes.push(rotor);

    const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 0.5, 8), steelMat);
    pedestal.position.y = -0.25;
    rotor.add(pedestal);

    const dish = new THREE.Mesh(
      new THREE.SphereGeometry(0.95, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.38),
      dishMat
    );
    dish.rotation.x = Math.PI * 0.62;
    dish.position.z = -0.35;
    dish.castShadow = true;
    rotor.add(dish);

    const feedHorn = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.72, 6), steelMat);
    feedHorn.rotation.x = Math.PI * 0.5;
    feedHorn.position.set(0, 0.18, 0.24);
    rotor.add(feedHorn);

    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.08, 6, 6), warnMat);
    beacon.position.set(0, 0.85, -0.15);
    rotor.add(beacon);
    era1WarningMats.push(warnMat);

    g.add(kits.arch.createContactShadow(1.8, 1.8, 0.55, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Era 1: Bumper 8 Rocket (V-2 + WAC Corporal, July 24, 1950) */
  function createBumper8Rocket(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const checkerTex = createBumperCheckerTexture(scope);
    const checkerMat = kits.materials.createResinMaterial({ color: '#ffffff', roughness: 0.52 }, scope);
    checkerMat.map = checkerTex;

    const darkMat = kits.materials.createResinMaterial({ color: '#1f2329', roughness: 0.55, metalness: 0.45 }, scope);
    const whiteMat = kits.materials.createResinMaterial({ color: '#eeeae0', roughness: 0.55 }, scope);
    const redMat = kits.materials.createResinMaterial({ color: '#c83b28', roughness: 0.52 }, scope);

    // Launch blast ring table
    const table = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.15, 0.45, 12), darkMat);
    table.position.y = 0.22;
    g.add(table);

    // V-2 first stage: tapered boattail + main checkered body + ogive nose
    const boattail = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.24, 0.85, 16), darkMat);
    boattail.position.y = 0.88;
    boattail.castShadow = true;
    g.add(boattail);

    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.36, 2.6, 18), checkerMat);
    body.position.y = 2.6;
    body.castShadow = true;
    g.add(body);

    const shoulder = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.35, 0.85, 16), whiteMat);
    shoulder.position.y = 4.32;
    shoulder.castShadow = true;
    g.add(shoulder);

    // 4 Swept Cruciform V-2 Tail Fins
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2;
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.15, 0.46), i % 2 === 0 ? whiteMat : darkMat);
      fin.position.set(Math.cos(ang) * 0.42, 0.96, Math.sin(ang) * 0.42);
      fin.rotation.y = -ang + Math.PI / 2;
      fin.castShadow = true;
      g.add(fin);
    }

    // Needle-slender WAC Corporal Upper Stage
    const wacBody = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.095, 1.45, 12), whiteMat);
    wacBody.position.y = 5.45;
    wacBody.castShadow = true;
    g.add(wacBody);

    const wacTip = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.42, 12), redMat);
    wacTip.position.y = 6.38;
    g.add(wacTip);

    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Era 1 (1950 LC-3): Red-and-White Tubular "Painter's Scaffold" Gantry on Steel Rails */
  function buildPad3RedWhiteGantry(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const redMat = kits.materials.createResinMaterial({ color: '#c44234', metalness: 0.45, roughness: 0.48 }, scope);
    const whiteMat = kits.materials.createResinMaterial({ color: '#eae6dc', metalness: 0.35, roughness: 0.52 }, scope);
    const railMat = kits.materials.createResinMaterial({ color: '#394048', metalness: 0.72, roughness: 0.4 }, scope);
    const warnMat = kits.materials.createEmissiveMaterial('#ff8830', 3.0, scope);

    // Parallel steel gantry rails along pad apron
    for (const rz of [-0.92, 0.92]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.08, 0.1), railMat);
      rail.position.set(0.6, 0.04, rz);
      g.add(rail);
    }

    // 4 alternating red-and-white tubular scaffold tiers
    const tiers = 5;
    const tierH = 1.24;
    const w = 1.65;
    for (let t = 0; t < tiers; t++) {
      const mat = t % 2 === 0 ? redMat : whiteMat;
      const y0 = 0.08 + t * tierH;
      for (const sx of [-w * 0.5, w * 0.5]) {
        for (const sz of [-w * 0.5, w * 0.5]) {
          const post = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, tierH, 6), mat);
          post.position.set(sx, y0 + tierH * 0.5, sz);
          post.castShadow = true;
          g.add(post);
        }
      }
      const plat = new THREE.Mesh(new THREE.BoxGeometry(w + 0.2, 0.07, w + 0.2), railMat);
      plat.position.y = y0 + tierH;
      g.add(plat);
      // Cross-brace bars
      const diagLen = Math.hypot(w, tierH);
      const ang = Math.atan2(tierH, w);
      for (const sz of [-w * 0.5, w * 0.5]) {
        const brace = new THREE.Mesh(new THREE.BoxGeometry(diagLen, 0.045, 0.045), mat);
        brace.position.set(0, y0 + tierH * 0.5, sz);
        brace.rotation.z = t % 2 === 0 ? ang : -ang;
        g.add(brace);
      }
      // Cantilevered wooden work platforms hugging Bumper 8
      if (t >= 1 && t <= 3) {
        const wing = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.07, 1.35), mat);
        wing.position.set(w * 0.5 + 0.55, y0 + tierH, 0.2);
        g.add(wing);
      }
    }
    const topBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.095, 8, 8), warnMat);
    topBeacon.position.y = 0.22 + tiers * tierH;
    g.add(topBeacon);
    era1WarningMats.push(warnMat);

    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Era 1 (1950): Olive-Drab LOX Tanker Trailer + Supply Hose beside Pad 3 */
  function buildLoxTankerTrailer(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const oliveMat = kits.materials.createResinMaterial({ color: '#4c5a3e', roughness: 0.68 }, scope);
    const frostWhite = kits.materials.createResinMaterial({ color: '#e8eef2', roughness: 0.48 }, scope);
    const darkMat = kits.materials.createResinMaterial({ color: '#22262b', roughness: 0.72 }, scope);

    const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.16, 2.35), oliveMat);
    chassis.position.y = 0.26;
    g.add(chassis);
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 1.85, 14), frostWhite);
    tank.rotation.x = Math.PI / 2;
    tank.position.set(0, 0.64, -0.05);
    tank.castShadow = true;
    g.add(tank);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.52, 0.56), oliveMat);
    cab.position.set(0, 0.54, 1.32);
    cab.castShadow = true;
    g.add(cab);
    for (const sx of [-0.42, 0.42]) {
      for (const sz of [-0.82, 0.35, 1.32]) {
        const wh = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.08, 8), darkMat);
        wh.rotation.z = Math.PI / 2;
        wh.position.set(sx, 0.16, sz);
        g.add(wh);
      }
    }
    // Flexible white frosted LOX supply hose snaking toward Pad 3
    const hoseCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.45, -1.0),
      new THREE.Vector3(0.45, 0.14, -1.75),
      new THREE.Vector3(1.15, 0.12, -2.55),
    ]);
    const hose = new THREE.Mesh(new THREE.TubeGeometry(hoseCurve, 12, 0.045, 6, false), frostWhite);
    g.add(hose);

    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Era 1 (1950): Wheeled Olive-Drab SCR-584 Mobile Tracking Radar Van + White Askania Optical Dome */
  function buildScr584RadarVan(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const oliveMat = kits.materials.createResinMaterial({ color: '#4c5a3e', roughness: 0.66 }, scope);
    const dishMat = kits.materials.createResinMaterial({ color: '#c4cdd6', metalness: 0.45, roughness: 0.48, side: THREE.DoubleSide }, scope);
    const darkMat = kits.materials.createResinMaterial({ color: '#22262b', roughness: 0.72 }, scope);
    const winGlow = kits.materials.createEmissiveMaterial('#c4ffba', 1.9, scope);

    const body = new THREE.Mesh(new THREE.BoxGeometry(1.08, 0.88, 2.05), oliveMat);
    body.position.y = 0.66;
    body.castShadow = true;
    g.add(body);
    const win = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.24, 0.06), winGlow);
    win.position.set(0, 0.8, 1.04);
    g.add(win);
    for (const sx of [-0.52, 0.52]) {
      for (const sz of [-0.62, 0.62]) {
        const wh = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.09, 8), darkMat);
        wh.rotation.z = Math.PI / 2;
        wh.position.set(sx, 0.18, sz);
        g.add(wh);
      }
    }
    const rotor = new THREE.Group();
    rotor.position.y = 1.48;
    g.add(rotor);
    radarDishes.push(rotor);
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.42, 8), oliveMat);
    ped.position.y = -0.2;
    rotor.add(ped);
    const dish = new THREE.Mesh(new THREE.SphereGeometry(0.58, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.4), dishMat);
    dish.rotation.x = Math.PI * 0.6;
    dish.position.z = -0.18;
    rotor.add(dish);

    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  function buildAskaniaOpticalDome(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const whiteMat = kits.materials.createResinMaterial({ color: '#eef2f6', roughness: 0.54 }, scope);
    const darkMat = kits.materials.createResinMaterial({ color: '#2b323b', roughness: 0.6 }, scope);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.72, 0.58, 12), whiteMat);
    base.position.y = 0.29;
    base.castShadow = true;
    g.add(base);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.62, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), whiteMat);
    dome.position.y = 0.58;
    dome.castShadow = true;
    g.add(dome);
    const slit = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.48, 0.24), darkMat);
    slit.position.set(0, 0.92, 0.46);
    g.add(slit);
    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Era 2–4: Colossal Vehicle Assembly Building (VAB) + Authentic 4-Story Brutalist Slanted-Glass LCC */
  function buildVabComplex(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const eastDoorsTex = createVabEastDoorsTexture(scope);
    vabTex1969 = createVabSouthTexture('1969', scope);
    vabTex1981 = createVabSouthTexture('1981', scope);
    vabTex2026 = createVabSouthTexture('2026', scope);

    const eastDoorsMat = kits.materials.createResinMaterial(
      { color: '#ffffff', roughness: 0.64, metalness: 0.16, dryBrushStrength: 0.06, rimStrength: 0.08 },
      scope
    );
    eastDoorsMat.map = eastDoorsTex;

    const southMuralMat = kits.materials.createResinMaterial(
      { color: '#ffffff', roughness: 0.64, metalness: 0.16, dryBrushStrength: 0.06, rimStrength: 0.08 },
      scope
    );
    southMuralMat.map = vabTex1969;
    vabSouthMat = southMuralMat;

    const sideWallMat = kits.materials.createResinMaterial(
      { color: '#dce2e8', roughness: 0.70, metalness: 0.14, dryBrushStrength: 0.08, rimStrength: 0.08 },
      scope
    );
    const slateMat = kits.materials.createResinMaterial(
      { color: '#3b434e', roughness: 0.62, metalness: 0.34, dryBrushStrength: 0.12 },
      scope
    );
    const roofMat = kits.materials.createResinMaterial(
      { color: '#58606a', roughness: 0.84, metalness: 0.12 },
      scope
    );
    const beaconMat = kits.materials.createEmissiveMaterial('#ff4538', 3.4, scope);
    const uplightMat = kits.materials.createEmissiveMaterial('#ffdfb0', 2.2, scope);

    const w = 5.8;
    const h = 8.4;
    const d = 5.0;

    // Main High-Bay Cathedral: +X has authentic 456-ft inverted-T doors; +Z swaps 1969 -> 1981 -> 2026!
    const mats: THREE.Material[] = [
      eastDoorsMat, // +X (456-ft vertical high-bay roller doors facing Crawlerway!)
      sideWallMat, // -X
      roofMat, // +Y
      roofMat, // -Y
      southMuralMat, // +Z (Era-accurate south wall: 1969 ribbed -> 1981 Flag+Star -> 2026 Flag+Meatball)
      sideWallMat, // -Z
    ];
    const mainHall = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mats);
    mainHall.position.y = h * 0.5;
    mainHall.castShadow = true;
    mainHall.receiveShadow = true;
    g.add(mainHall);

    // 3D Vertical Fluted Architectural Ribs & Dark Transfer-Aisle Fascia
    for (let x = -w * 0.45; x <= w * 0.46; x += 0.85) {
      const ribBack = new THREE.Mesh(new THREE.BoxGeometry(0.13, h + 0.08, 0.13), slateMat);
      ribBack.position.set(x, h * 0.5, -d * 0.5 - 0.03);
      g.add(ribBack);
    }
    const roofCrown = new THREE.Mesh(new THREE.BoxGeometry(w + 0.24, 0.34, d + 0.24), slateMat);
    roofCrown.position.y = h + 0.14;
    roofCrown.castShadow = true;
    g.add(roofCrown);

    // Stepped Low-Bay Integration Wing attached on West (-X) side (matches cape_1969_apollo11_aerial.jpg!)
    const lowBay = new THREE.Mesh(new THREE.BoxGeometry(2.35, h * 0.45, d * 0.78), sideWallMat);
    lowBay.position.set(-w * 0.5 - 1.12, h * 0.225, -0.2);
    lowBay.castShadow = true;
    lowBay.receiveShadow = true;
    g.add(lowBay);

    // Signature dark charcoal industrial base skirt on the VAB Low Bay (clearly visible in cape_1969_apollo11_aerial.jpg!)
    const lowBaySkirt = new THREE.Mesh(new THREE.BoxGeometry(2.42, h * 0.16, d * 0.8), slateMat);
    lowBaySkirt.position.set(-w * 0.5 - 1.12, h * 0.08, -0.2);
    g.add(lowBaySkirt);

    const lowBayFascia = new THREE.Mesh(new THREE.BoxGeometry(2.48, 0.22, d * 0.8), slateMat);
    lowBayFascia.position.set(-w * 0.5 - 1.12, h * 0.45 + 0.09, -0.2);
    g.add(lowBayFascia);

    // Attached lower south-west support annex directly between Low Bay and LCC
    const swAnnex = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.35, 1.65), sideWallMat);
    swAnnex.position.set(-w * 0.5 - 0.4, 0.675, d * 0.5 + 0.72);
    swAnnex.castShadow = true;
    g.add(swAnnex);

    // Rooftop HVAC penthouses, lightning masts & red aircraft warning beacons
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.05, 1.35, 6), slateMat);
        mast.position.set(sx * (w * 0.44), h + 0.86, sz * (d * 0.44));
        g.add(mast);
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.105, 8, 8), beaconMat);
        bulb.position.set(mast.position.x, h + 1.58, mast.position.z);
        g.add(bulb);
      }
    }
    const penthouse = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.68, 2.0), roofMat);
    penthouse.position.set(0.25, h + 0.48, -0.35);
    g.add(penthouse);

    // Ground architectural uplight fixtures bathing the South facade
    for (const ux of [-1.2, 0.6, 2.1]) {
      const flood = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 0.16), uplightMat);
      flood.position.set(ux, 0.12, d * 0.5 + 0.48);
      g.add(flood);
    }
    const vabPool = kits.arch.createLightPool(5.2, '#ffe5b8', 0.28, scope);
    vabPool.position.set(0.4, 0.04, d * 0.5 + 0.72);
    g.add(vabPool);

    // Authentic 4-Story Brutalist White-Concrete Launch Control Center (LCC) positioned SE of VAB
    // (Matches cape_1969_apollo11_aerial.jpg: angled overlooking Crawlerway + packed front parking lots!)
    const lcc = new THREE.Group();
    lcc.position.set(LCC_POS[0] - VAB_POS[0], 0, LCC_POS[1] - VAB_POS[1]);
    lcc.rotation.y = 0.26;
    const lccConc = kits.materials.createSurfaceMaterial('limestone', { color: '#dde1e5', roughness: 0.78 }, scope);
    const firingGlassMat = kits.materials.createResinMaterial(
      {
        color: '#1b3f4e',
        emissive: '#38869a',
        emissiveIntensity: 0.85,
        roughness: 0.22,
        metalness: 0.45,
        nightEmissive: true,
      },
      scope
    );

    const lccPodium = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.15, 2.3), lccConc);
    lccPodium.position.y = 0.575;
    lccPodium.castShadow = true;
    lccPodium.receiveShadow = true;
    lcc.add(lccPodium);

    const lccUpper = new THREE.Mesh(new THREE.BoxGeometry(3.05, 1.25, 2.15), lccConc);
    lccUpper.position.set(-0.12, 1.76, 0);
    lccUpper.castShadow = true;
    lcc.add(lccUpper);

    // Signature cantilevered exterior white staircase tower on south-west face of LCC (cape_1969_apollo11_aerial.jpg!)
    const stairTower = new THREE.Mesh(new THREE.BoxGeometry(0.55, 2.35, 0.48), lccConc);
    stairTower.position.set(-0.85, 1.18, 1.32);
    stairTower.castShadow = true;
    lcc.add(stairTower);

    // Outward-slanted (~20°) dark blue-green Firing Room windows + vertical concrete sun-louvers
    const slantedGlass = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.1, 2.08), firingGlassMat);
    slantedGlass.position.set(1.5, 1.78, 0);
    slantedGlass.rotation.z = -0.34;
    lcc.add(slantedGlass);

    const frontSlantGlass = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.82, 0.14), firingGlassMat);
    frontSlantGlass.position.set(0.05, 1.78, 1.14);
    frontSlantGlass.rotation.x = 0.32;
    lcc.add(frontSlantGlass);

    for (let z = -0.92; z <= 0.94; z += 0.38) {
      const louver = new THREE.Mesh(new THREE.BoxGeometry(0.24, 1.18, 0.07), lccConc);
      louver.position.set(1.56, 1.78, z);
      louver.rotation.z = -0.34;
      lcc.add(louver);
    }
    const lccRoofCap = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.2, 2.45), slateMat);
    lccRoofCap.position.set(0.08, 2.44, 0);
    lcc.add(lccRoofCap);

    // Tall Steel Microwave & Telemetry Comms Antenna Tower beside the LCC
    const commsTower = new THREE.Group();
    commsTower.position.set(-1.35, 2.5, -0.75);
    const mastShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.14, 3.2, 4), slateMat);
    mastShaft.position.y = 1.6;
    commsTower.add(mastShaft);
    for (const dy of [1.8, 2.45]) {
      const dish = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.08, 0.18, 10), sideWallMat);
      dish.rotation.z = -Math.PI / 2;
      dish.position.set(0.18, dy, 0);
      commsTower.add(dish);
    }
    const commsBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.085, 6, 6), beaconMat);
    commsBeacon.position.y = 3.26;
    commsTower.add(commsBeacon);
    lcc.add(commsTower);

    // 2-tier enclosed pedestrian + cableway overpass skybridge linking VAB directly into LCC
    const bridgeUpper = new THREE.Mesh(new THREE.BoxGeometry(2.55, 0.42, 0.64), lccConc);
    bridgeUpper.position.set(-2.35, 1.72, -0.68);
    bridgeUpper.rotation.y = -0.42;
    lcc.add(bridgeUpper);
    const bridgeLower = new THREE.Mesh(new THREE.BoxGeometry(2.55, 0.32, 0.58), slateMat);
    bridgeLower.position.set(-2.35, 1.22, -0.68);
    bridgeLower.rotation.y = -0.42;
    lcc.add(bridgeLower);
    g.add(lcc);

    // Iconic Red-Orange Elevated Spherical KSC Utility Water Tower + Silver Storage Tank on West campus flank
    // (Directly visible on the far left of cape_1969_apollo11_aerial.jpg!)
    const wtGroup = new THREE.Group();
    wtGroup.position.set(-6.2, 0, -3.6);
    const wtRedMat = kits.materials.createResinMaterial({ color: '#d45432', roughness: 0.48, metalness: 0.18 }, scope);
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.048, 2.5, 6), wtRedMat);
      leg.position.set(Math.cos(ang) * 0.36, 1.25, Math.sin(ang) * 0.36);
      leg.rotation.z = Math.cos(ang) * 0.08;
      leg.rotation.x = -Math.sin(ang) * 0.08;
      wtGroup.add(leg);
    }
    const wtRiser = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 2.55, 8), wtRedMat);
    wtRiser.position.y = 1.28;
    wtGroup.add(wtRiser);
    const wtSphere = new THREE.Mesh(new THREE.SphereGeometry(0.58, 16, 12), wtRedMat);
    wtSphere.scale.y = 0.86;
    wtSphere.position.y = 2.85;
    wtSphere.castShadow = true;
    wtGroup.add(wtSphere);
    const groundTank = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.68, 0.72, 16), sideWallMat);
    groundTank.position.set(1.15, 0.36, 0.55);
    groundTank.castShadow = true;
    wtGroup.add(groundTank);
    g.add(wtGroup);

    g.add(kits.arch.createContactShadow(w + 3.0, d + 2.2, 0.66, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Era 2–4: Elevated Octagonal LC-39A Concrete Pad, Twin Flame Trench & Monumental 69-ft LOX/LH2 Spheres */
  function buildLc39aPadBase(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const concMat = kits.materials.createSurfaceMaterial('limestone', { color: '#a5a198', roughness: 0.86 }, scope);
    const scorchMat = kits.materials.createResinMaterial({ color: '#2b2d32', roughness: 0.92 }, scope);
    const steelMat = kits.materials.createResinMaterial({ color: '#4c545e', metalness: 0.65, roughness: 0.44 }, scope);
    const whiteTankMat = kits.materials.createResinMaterial({ color: '#eef2f7', roughness: 0.34, metalness: 0.14 }, scope);
    const pipeMat = kits.materials.createResinMaterial({ color: '#dfe8f0', roughness: 0.4, metalness: 0.35 }, scope);
    const floodMat = kits.materials.createEmissiveMaterial('#ffebb8', 2.4, scope);

    // Octagonal concrete launch deck rim flanking a recessed open flame trench
    for (const sx of [-1, 1]) {
      const deckWing = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.64, 5.4), concMat);
      deckWing.position.set(sx * 2.05, 0.32, 0);
      deckWing.castShadow = true;
      deckWing.receiveShadow = true;
      g.add(deckWing);
    }

    // Recessed concrete flame trench channel + central blast deflector wedge!
    const trenchFloor = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.16, 6.4), scorchMat);
    trenchFloor.position.set(0, 0.08, 0);
    trenchFloor.receiveShadow = true;
    g.add(trenchFloor);

    const deflectorGeo = new THREE.ConeGeometry(0.95, 0.85, 4);
    deflectorGeo.rotateY(Math.PI / 4);
    const deflector = new THREE.Mesh(deflectorGeo, steelMat);
    deflector.position.set(0, 0.46, 0);
    g.add(deflector);

    // Elevated steel blast-bridge deck spanning the trench directly under the rocket
    const padTable = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.24, 2.8), steelMat);
    padTable.position.set(0, 0.68, 0);
    padTable.castShadow = true;
    g.add(padTable);

    // Low corner pad floodlight stanchions (era-specific lightning protection added per era!)
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const px = sx * 3.1;
        const pz = sz * 2.65;
        const stanchion = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.055, 1.35, 6), steelMat);
        stanchion.position.set(px, 0.68, pz);
        g.add(stanchion);

        const lampHead = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 0.18), floodMat);
        lampHead.position.set(px, 1.38, pz);
        lampHead.lookAt(0, 4.2, 0);
        g.add(lampHead);
      }
    }

    // Signature KSC Monumental 69-ft-Scale White Spherical LOX (NW) & LH2 (NE) Cryo Storage Tanks!
    const sphereSpecs: Array<[number, number]> = [
      [-4.6, -3.2], // NW LOX Sphere
      [4.4, -3.4], // NE LH2 Sphere
    ];
    for (const [tx, tz] of sphereSpecs) {
      const tankPad = new THREE.Mesh(new THREE.CylinderGeometry(1.42, 1.52, 0.2, 16), concMat);
      tankPad.position.set(tx, -0.78, tz);
      g.add(tankPad);

      const sphere = new THREE.Mesh(new THREE.SphereGeometry(1.22, 20, 14), whiteTankMat);
      sphere.position.set(tx, 0.85, tz);
      sphere.castShadow = true;
      g.add(sphere);

      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.24, 0.045, 6, 20), whiteTankMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(tx, 0.85, tz);
      g.add(ring);

      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2;
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.052, 1.72, 6), whiteTankMat);
        leg.position.set(tx + Math.cos(ang) * 1.12, 0.02, tz + Math.sin(ang) * 1.12);
        leg.rotation.z = -Math.cos(ang) * 0.14;
        leg.rotation.x = Math.sin(ang) * 0.14;
        g.add(leg);
      }

      // Frost-white cryogenic transfer pipeline climbing the pad berm into LC-39A!
      const pipeCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(tx, -0.25, tz),
        new THREE.Vector3(tx * 0.62, 0.18, tz * 0.62),
        new THREE.Vector3(tx * 0.36, 0.62, tz * 0.28),
      ]);
      const pipe = new THREE.Mesh(new THREE.TubeGeometry(pipeCurve, 12, 0.065, 6, false), pipeMat);
      g.add(pipe);
    }

    const padPool = kits.arch.createLightPool(5.2, '#ffdc96', 0.34, scope);
    padPool.position.y = 0.82;
    g.add(padPool);

    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Era 2–4: Dual-Lane Crushed-River-Rock Crawlerway with Grassy Median Strip & Drainage Shoulders (VAB -> LC-39A) */
  function buildDualLaneCrawlerway(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const rockMat = kits.materials.createSurfaceMaterial('limestone', { color: '#d4ccbc', roughness: 0.9 }, scope);
    const medianMat = kits.materials.createResinMaterial({ color: '#39522e', roughness: 0.92 }, scope);
    const ditchMat = kits.materials.createResinMaterial({ color: '#1b3634', roughness: 0.55 }, scope);

    const ax = VAB_POS[0] + 2.85;
    const az = VAB_POS[1];
    const bx = LC39A_POS[0] - 2.6;
    const bz = LC39A_POS[1];
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    const nx = -dz / len;
    const nz = dx / len;
    const yaw = Math.atan2(dx, dz);

    const segs = 18;
    const segLen = len / segs;
    for (let i = 0; i < segs; i++) {
      const u0 = i / segs;
      const u1 = (i + 1) / segs;
      const um = (u0 + u1) * 0.5;
      const mx = lerp(ax, bx, um);
      const mz = lerp(az, bz, um);
      const y0 = canaveralTerrainHeight(lerp(ax, bx, u0), lerp(az, bz, u0));
      const y1 = canaveralTerrainHeight(lerp(ax, bx, u1), lerp(az, bz, u1));
      const ym = (y0 + y1) * 0.5 + 0.045;
      const pitch = -Math.atan2(y1 - y0, segLen);

      for (const offset of [-0.92, 0.92]) {
        const lane = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.09, segLen + 0.08), rockMat);
        lane.position.set(mx + nx * offset, ym, mz + nz * offset);
        lane.rotation.set(0, yaw, 0);
        lane.rotateX(pitch);
        lane.receiveShadow = true;
        g.add(lane);
      }
      const med = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.075, segLen + 0.06), medianMat);
      med.position.set(mx, ym + 0.015, mz);
      med.rotation.set(0, yaw, 0);
      med.rotateX(pitch);
      med.receiveShadow = true;
      g.add(med);

      // Parallel dark Florida marshland drainage ditches along flat section (cape_1969_crawlerway_aerial.jpg!)
      if (um > 0.14 && um < 0.74) {
        for (const ditchOff of [-1.82, 1.82]) {
          const ditch = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.03, segLen + 0.04), ditchMat);
          ditch.position.set(mx + nx * ditchOff, ym - 0.03, mz + nz * ditchOff);
          ditch.rotation.set(0, yaw, 0);
          g.add(ditch);
        }
      }
    }

    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Eras 3–4 ONLY (built 1979 for Space Shuttle): Iconic 290-ft LC-39A Sound-Suppression Water Tower */
  function buildSoundSuppressionWaterTower(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const whiteMat = kits.materials.createResinMaterial({ color: '#eef2f6', roughness: 0.42, metalness: 0.14 }, scope);
    const steelMat = kits.materials.createResinMaterial({ color: '#7b8590', metalness: 0.58, roughness: 0.46 }, scope);
    const beaconMat = kits.materials.createEmissiveMaterial('#ff4b3a', 3.0, scope);

    const towerH = 5.4;
    const standpipe = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, towerH + 0.3, 10), whiteMat);
    standpipe.position.y = towerH * 0.5;
    standpipe.castShadow = true;
    g.add(standpipe);

    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.075, towerH + 0.25, 6), steelMat);
      leg.position.set(Math.cos(ang) * 0.72, towerH * 0.5, Math.sin(ang) * 0.72);
      leg.rotation.z = Math.cos(ang) * 0.08;
      leg.rotation.x = -Math.sin(ang) * 0.08;
      leg.castShadow = true;
      g.add(leg);
    }
    for (const ringY of [1.6, 3.2, 4.7]) {
      const r = lerp(0.88, 0.62, ringY / towerH);
      const collar = new THREE.Mesh(new THREE.TorusGeometry(r, 0.035, 5, 12), steelMat);
      collar.rotation.x = Math.PI / 2;
      collar.position.y = ringY;
      g.add(collar);
    }

    const tankCyl = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.92, 1.35, 18), whiteMat);
    tankCyl.position.y = towerH + 0.68;
    tankCyl.castShadow = true;
    g.add(tankCyl);
    const tankBot = new THREE.Mesh(new THREE.SphereGeometry(0.92, 16, 10, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5), whiteMat);
    tankBot.scale.y = 0.48;
    tankBot.position.y = towerH + 0.02;
    g.add(tankBot);
    const tankTop = new THREE.Mesh(new THREE.ConeGeometry(0.96, 0.48, 18), whiteMat);
    tankTop.position.y = towerH + 1.58;
    g.add(tankTop);

    const warn = new THREE.Mesh(new THREE.SphereGeometry(0.09, 6, 6), beaconMat);
    warn.position.y = towerH + 1.92;
    g.add(warn);

    g.add(kits.arch.createContactShadow(2.2, 2.2, 0.5, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Era 2 (1969 Apollo 11): 2-Story Mobile Launcher Pedestal + Crimson LUT Hammerhead Crane, 9 Swing Arms & SW RP-1 Tanks */
  function buildApolloLutExtras(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const lutRed = kits.materials.createResinMaterial({ color: '#c43b28', metalness: 0.45, roughness: 0.48 }, scope);
    const whiteArm = kits.materials.createResinMaterial({ color: '#f2f0ea', roughness: 0.46 }, scope);
    const mlSteel = kits.materials.createResinMaterial({ color: '#6b7480', metalness: 0.55, roughness: 0.5 }, scope);
    const rpTankMat = kits.materials.createResinMaterial({ color: '#e8edf2', roughness: 0.45 }, scope);

    // 1. 2-story steel Mobile Launcher base pedestal + 4 Hold-Down Arms + 2 Tail Service Masts
    const mlBase = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.52, 3.3), mlSteel);
    mlBase.position.set(-0.65, 0.24, 0);
    mlBase.castShadow = true;
    g.add(mlBase);
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const hda = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.65, 0.24), mlSteel);
      hda.position.set(0.25 + Math.cos(ang) * 0.82, 0.62, Math.sin(ang) * 0.82);
      g.add(hda);
    }
    for (const sz of [-0.92, 0.92]) {
      const tsm = new THREE.Mesh(new THREE.BoxGeometry(0.28, 1.45, 0.26), lutRed);
      tsm.position.set(-0.52, 1.02, sz);
      g.add(tsm);
    }

    // 2. Iconic Horizontal NASA Safety-Yellow Hammerhead Crane atop the Crimson LUT (matches cape_1969_saturnv_launch.jpg!) + White Room!
    const yellowCrane = kits.materials.createResinMaterial({ color: '#e6b422', metalness: 0.4, roughness: 0.44 }, scope);
    const craneY = 10.75;
    const craneBoom = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.36, 0.48), yellowCrane);
    craneBoom.position.set(-1.35, craneY, -0.15);
    craneBoom.castShadow = true;
    g.add(craneBoom);
    const craneCab = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.64, 0.64), yellowCrane);
    craneCab.position.set(-2.65, craneY + 0.14, -0.15);
    g.add(craneCab);

    const crewArm = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.2, 0.24), whiteArm);
    crewArm.position.set(-0.85, 9.15, -0.05);
    g.add(crewArm);
    const whiteRoom = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.46, 0.42), whiteArm);
    whiteRoom.position.set(0.02, 9.15, 0);
    g.add(whiteRoom);

    for (const ay of [1.9, 3.9, 7.65]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.1, 0.14), lutRed);
      arm.position.set(-0.92, ay, -0.08);
      g.add(arm);
    }

    // 3. Horizontal RP-1 Kerosene Tank Battery on the SW flank of LC-39A
    for (let i = 0; i < 3; i++) {
      const rp = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 1.9, 12), rpTankMat);
      rp.rotation.z = Math.PI / 2;
      rp.position.set(-4.35, -0.32, 2.0 + i * 0.72);
      rp.castShadow = true;
      g.add(rp);
    }

    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Era 4 (2026): 4 Tall Perimeter Open-Lattice Steel Lightning Protection Towers (h=11.5) w/ Overhead Catenary Wires */
  function build2026LightningTowers(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const steelMat = kits.materials.createResinMaterial({ color: '#7d8792', metalness: 0.62, roughness: 0.44 }, scope);
    const mastWhite = kits.materials.createResinMaterial({ color: '#eef2f6', roughness: 0.45 }, scope);
    const warnMat = kits.materials.createEmissiveMaterial('#ff4538', 3.2, scope);
    const wireMat = new THREE.LineBasicMaterial({ color: '#a8b8c8', transparent: true, opacity: 0.48 });
    scope.trackMaterial(wireMat);

    const h = 11.5;
    const corners: Array<[number, number]> = [
      [-4.1, -3.5],
      [3.9, -3.5],
      [3.9, 3.6],
      [-4.1, 3.6],
    ];
    const tips: THREE.Vector3[] = [];
    for (const [cx, cz] of corners) {
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.28, h * 0.78, 4), steelMat);
      body.position.set(cx, h * 0.39, cz);
      body.castShadow = true;
      g.add(body);
      const topSpike = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.075, h * 0.22, 6), mastWhite);
      topSpike.position.set(cx, h * 0.89, cz);
      g.add(topSpike);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.095, 6, 6), warnMat);
      bulb.position.set(cx, h + 0.08, cz);
      g.add(bulb);
      tips.push(new THREE.Vector3(cx, h, cz));
    }

    const pairs: Array<[number, number]> = [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 0],
      [0, 2],
      [1, 3],
    ];
    for (const [a, b] of pairs) {
      const pA = tips[a];
      const pB = tips[b];
      const mid = pA.clone().lerp(pB, 0.5);
      mid.y -= 0.72;
      const curve = new THREE.CatmullRomCurve3([pA, mid, pB]);
      const lineGeo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(12));
      scope.trackGeometry(lineGeo);
      g.add(new THREE.Line(lineGeo, wireMat));
    }

    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Era 2 (1969): Towering 363-ft Apollo 11 Saturn V Rocket */
  function buildSaturnVRocket(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const whiteMat = kits.materials.createResinMaterial({ color: '#f3f1eb', roughness: 0.46, metalness: 0.08 }, scope);
    const blackMat = kits.materials.createResinMaterial({ color: '#1b1f26', roughness: 0.52, metalness: 0.25 }, scope);
    const redMat = kits.materials.createResinMaterial({ color: '#c83326', roughness: 0.5 }, scope);
    const metalMat = kits.materials.createResinMaterial({ color: '#8f98a2', metalness: 0.78, roughness: 0.34 }, scope);

    // 5 F-1 Rocket Engine Bells under S-IC skirt
    const bellGeo = new THREE.CylinderGeometry(0.11, 0.19, 0.42, 10);
    for (const [bx, bz] of [
      [0, 0],
      [0.26, 0.26],
      [-0.26, 0.26],
      [0.26, -0.26],
      [-0.26, -0.26],
    ]) {
      const bell = new THREE.Mesh(bellGeo, metalMat);
      bell.position.set(bx, 0.22, bz);
      g.add(bell);
    }

    // S-IC First Stage: black thrust skirt + crisp alternating white/black roll pattern + 4 fins
    const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.58, 0.65, 18), blackMat);
    skirt.position.y = 0.72;
    skirt.castShadow = true;
    g.add(skirt);

    const s1White = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.54, 2.4, 18), whiteMat);
    s1White.position.y = 2.24;
    s1White.castShadow = true;
    g.add(s1White);

    // Classic Saturn V black vertical roll-tracking strips + red USA accent band
    for (let i = 0; i < 2; i++) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.28, 1.85, 1.07), blackMat);
      strip.position.y = 1.92;
      strip.rotation.y = (i * Math.PI) / 2;
      g.add(strip);
    }
    const usaBand = new THREE.Mesh(new THREE.CylinderGeometry(0.535, 0.535, 0.22, 18), redMat);
    usaBand.position.y = 3.1;
    g.add(usaBand);

    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.72, 0.44), blackMat);
      fin.position.set(Math.cos(ang) * 0.64, 0.76, Math.sin(ang) * 0.64);
      fin.rotation.y = -ang + Math.PI / 2;
      g.add(fin);
    }

    // S-IC/S-II Interstage black ring + S-II Second Stage
    const inter1 = new THREE.Mesh(new THREE.CylinderGeometry(0.51, 0.52, 0.48, 18), blackMat);
    inter1.position.y = 3.68;
    g.add(inter1);

    const s2 = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.51, 2.15, 18), whiteMat);
    s2.position.y = 4.98;
    s2.castShadow = true;
    g.add(s2);

    // Tapered S-IVB Interstage + Third Stage
    const inter2 = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.5, 0.56, 16), blackMat);
    inter2.position.y = 6.32;
    g.add(inter2);

    const s4b = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.36, 1.38, 16), whiteMat);
    s4b.position.y = 7.28;
    s4b.castShadow = true;
    g.add(s4b);

    // Lunar Module Adapter cone + Apollo Service Module + Command Module + LES Escape Tower!
    const lma = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.35, 0.72, 16), whiteMat);
    lma.position.y = 8.32;
    g.add(lma);

    const sm = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.58, 14), metalMat);
    sm.position.y = 8.96;
    g.add(sm);

    const cm = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.44, 14), whiteMat);
    cm.position.y = 9.47;
    g.add(cm);

    const lesTower = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.06, 0.92, 8), whiteMat);
    lesTower.position.y = 10.12;
    g.add(lesTower);

    // HDR Molten White-Gold F-1 Ignition Exhaust Cone right beneath the 5 F-1 nozzles!
    const plumeGroup = new THREE.Group();
    plumeGroup.position.y = 0.06;
    plumeGroup.visible = true;
    g.add(plumeGroup);
    saturnPlumeGroup = plumeGroup;

    const coreMat = kits.materials.createEmissiveMaterial('#fffbe8', 5.6, scope, false);
    coreMat.transparent = true;
    coreMat.opacity = 1.0;
    const outerMat = kits.materials.createEmissiveMaterial('#ff9222', 4.6, scope, false);
    outerMat.transparent = true;
    outerMat.opacity = 0.88;
    const plumeHaloMat = createVolumetricBeamMaterial('#ffaa38', 0.46, scope);
    saturnCoreMat = coreMat;
    saturnOuterMat = outerMat;
    saturnPlumeHaloMat = plumeHaloMat;

    // Blazing molten white-gold F-1 exhaust core starting directly under the 5 engine bells!
    const coreCone = new THREE.Mesh(new THREE.ConeGeometry(0.68, 2.25, 16), coreMat);
    coreCone.position.y = -0.92;
    plumeGroup.add(coreCone);

    // Superheated orange-amber outer shock cone flaring cleanly into the flame trench deflector
    const outerCone = new THREE.Mesh(new THREE.ConeGeometry(1.24, 2.75, 18), outerMat);
    outerCone.position.y = -1.12;
    plumeGroup.add(outerCone);

    // Feathered volumetric fire-glow sheath wrapping the F-1 jet (soft photographic bloom transition)
    const haloGeo = new THREE.ConeGeometry(1.95, 3.25, 24, 4, true);
    haloGeo.translate(0, -1.62, 0);
    scope.trackGeometry(haloGeo);
    const plumeHalo = new THREE.Mesh(haloGeo, plumeHaloMat);
    plumeHalo.position.y = 0.14;
    plumeHalo.renderOrder = 6;
    plumeGroup.add(plumeHalo);

    // Molten flame-trench throat fireball erupting cleanly at deflector level (visible even during hold-down!)
    const blastBall = new THREE.Mesh(new THREE.SphereGeometry(1.38, 16, 12), outerMat);
    blastBall.scale.set(1.28, 0.56, 2.15);
    blastBall.position.y = -0.92;
    plumeGroup.add(blastBall);

    const coreBall = new THREE.Mesh(new THREE.SphereGeometry(0.88, 14, 10), coreMat);
    coreBall.scale.set(1.12, 0.50, 1.65);
    coreBall.position.y = -0.76;
    plumeGroup.add(coreBall);

    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Era 2: Heavy Tracked Crawler-Transporter */
  function buildCrawlerTransporter(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const deckMat = kits.materials.createResinMaterial({ color: '#788088', metalness: 0.5, roughness: 0.52 }, scope);
    const treadMat = kits.materials.createResinMaterial({ color: '#2b2e33', metalness: 0.4, roughness: 0.72 }, scope);
    const cabGlow = kits.materials.createEmissiveMaterial('#ffca66', 2.8, scope);

    const platform = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.34, 1.85), deckMat);
    platform.position.y = 0.62;
    platform.castShadow = true;
    g.add(platform);

    // 4 Corner Dual-Tread Crawler Trucks
    for (const sx of [-0.78, 0.78]) {
      for (const sz of [-0.68, 0.68]) {
        const track = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.36, 0.44), treadMat);
        track.position.set(sx, 0.18, sz);
        track.castShadow = true;
        g.add(track);
        const jack = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, 0.28, 6), deckMat);
        jack.position.set(sx, 0.42, sz);
        g.add(jack);
      }
    }

    // Operator cabs at diagonal corners with warm amber beacons
    for (const [cx, cz] of [
      [0.95, 0.65],
      [-0.95, -0.65],
    ]) {
      const cab = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.24, 0.34), cabGlow);
      cab.position.set(cx, 0.86, cz);
      g.add(cab);
    }

    g.add(kits.arch.createContactShadow(2.4, 2.2, 0.58, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Era 2: Lagoon Press Grandstand with Journalists & Camera Flashes */
  function buildPressGrandstand(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const woodMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#9c8a72' }, scope);
    const steelMat = kits.materials.createResinMaterial({ color: '#5c6570', metalness: 0.55, roughness: 0.45 }, scope);
    const roofMat = kits.materials.createResinMaterial({ color: '#dce2e8', roughness: 0.65 }, scope);
    const floodMat = kits.materials.createEmissiveMaterial('#ffe7b0', 2.8, scope);

    // 4-tier stepped bleachers facing +X (across the lagoon toward VAB & LC-39A)
    for (let t = 0; t < 4; t++) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.24, 4.6), woodMat);
      step.position.set(-t * 0.45, 0.18 + t * 0.26, 0);
      step.castShadow = true;
      g.add(step);
    }

    // Cantilevered press awning roof & floodlight poles
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.1, 4.8), roofMat);
    canopy.position.set(-0.7, 1.95, 0);
    canopy.rotation.z = -0.1;
    canopy.castShadow = true;
    g.add(canopy);
    for (const pz of [-2.1, 0, 2.1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 1.95, 6), steelMat);
      post.position.set(-1.55, 0.98, pz);
      g.add(post);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 0.18), floodMat);
      lamp.position.set(0.25, 1.88, pz);
      g.add(lamp);
    }

    // Miniature press journalists & photographers along tiers
    const figPositions: Array<{ x: number; y: number; z: number; rotY: number; scale: number }> = [];
    for (let t = 0; t < 3; t++) {
      for (let i = 0; i < 6; i++) {
        figPositions.push({
          x: -t * 0.45 + 0.04,
          y: 0.3 + t * 0.26,
          z: (i - 2.5) * 0.72 + (t % 2) * 0.18,
          rotY: Math.PI / 2,
          scale: 0.95,
        });
      }
    }
    const figs = kits.arch.createMiniatureFigurineInstanced(figPositions, scope);
    g.add(figs);

    // 4 twinkling press camera flash bulbs
    pressFlashMats = [];
    for (let i = 0; i < 4; i++) {
      const fm = kits.materials.createEmissiveMaterial('#ffffff', 0.2, scope, false);
      pressFlashMats.push(fm);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.08, 6, 6), fm);
      bulb.position.set(-0.2 - (i % 2) * 0.5, 0.78 + (i % 2) * 0.26, (i - 1.5) * 1.15);
      g.add(bulb);
    }

    // 4 Parked Network TV Broadcast Vans / Satellite News Trucks with Rooftop Parabolic Uplink Dishes!
    const vanColors = ['#ebeef2', '#dce3ec', '#e5e0d4', '#cfd9e6'];
    const stripeColors = ['#c43628', '#1b4f9c', '#d88d28', '#226b5c'];
    const dishMat = kits.materials.createResinMaterial({ color: '#eef2f6', roughness: 0.42, metalness: 0.25 }, scope);
    const vanWinMat = kits.materials.createEmissiveMaterial('#ffe4a4', 2.0, scope);
    for (let v = 0; v < 4; v++) {
      const van = new THREE.Group();
      const vz = (v - 1.5) * 1.25;
      van.position.set(-2.65, 0, vz);
      van.rotation.y = Math.PI * 0.5 + (v % 2 === 0 ? 0.08 : -0.06);
      const bodyMat = kits.materials.createResinMaterial({ color: vanColors[v], roughness: 0.52 }, scope);
      const trimMat = kits.materials.createResinMaterial({ color: stripeColors[v], roughness: 0.48 }, scope);
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.48, 1.28), bodyMat);
      body.position.y = 0.34;
      body.castShadow = true;
      van.add(body);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.08, 1.3), trimMat);
      stripe.position.y = 0.32;
      van.add(stripe);
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.16, 0.06), vanWinMat);
      win.position.set(0, 0.42, 0.65);
      van.add(win);
      // Parabolic satellite uplink dish + telescoping microwave mast on van roof
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.024, 0.56, 5), steelMat);
      mast.position.set(0.14, 0.84, -0.32);
      van.add(mast);
      const dish = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.42), dishMat);
      dish.rotation.x = Math.PI * 0.65;
      dish.position.set(-0.08, 0.72, 0.08);
      van.add(dish);
      g.add(van);
    }

    g.add(kits.arch.createLightPool(3.8, '#ffdc96', 0.42, scope));
    g.add(kits.arch.createContactShadow(4.6, 5.4, 0.55, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Era 3 (1981): Authentic STS-1 Columbia (WHITE External Tank!) + FSS w/ Fiberglass Lightning Mast & Beanie Cap + Open-Truss RSS */
  function buildSpaceShuttleStack(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    // HISTORICALLY ACCURATE: STS-1 Columbia (April 12, 1981) & STS-2 flew with a WHITE-painted External Tank!
    const etMat = kits.materials.createResinMaterial(
      { color: '#ede9e0', roughness: 0.68, metalness: 0.04, dryBrushStrength: 0.12 },
      scope
    );
    const intertankMat = kits.materials.createResinMaterial(
      { color: '#c8ccd0', roughness: 0.65, metalness: 0.14 },
      scope
    );
    const whiteMat = kits.materials.createResinMaterial({ color: '#f4f2ec', roughness: 0.46, metalness: 0.06 }, scope);
    const tileMat = kits.materials.createResinMaterial({ color: '#1b1e24', roughness: 0.72, metalness: 0.12 }, scope);
    const steelMat = kits.materials.createResinMaterial({ color: '#6b7580', metalness: 0.62, roughness: 0.42 }, scope);
    const pcrWhite = kits.materials.createResinMaterial({ color: '#e4e9ee', roughness: 0.52, metalness: 0.16 }, scope);
    const redStripeMat = kits.materials.createResinMaterial({ color: '#c83b28', roughness: 0.55 }, scope);

    // 1. Authentic STS-1 White-Painted External Tank (ET) + Corrugated Grey Intertank Ribbing
    const etBody = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.56, 5.2, 20), etMat);
    etBody.position.set(0, 3.6, 0);
    etBody.castShadow = true;
    g.add(etBody);
    const etIntertank = new THREE.Mesh(new THREE.CylinderGeometry(0.57, 0.57, 0.85, 20), intertankMat);
    etIntertank.position.set(0, 4.95, 0);
    g.add(etIntertank);
    const etNose = new THREE.Mesh(new THREE.ConeGeometry(0.56, 1.35, 20), etMat);
    etNose.position.set(0, 6.86, 0);
    etNose.castShadow = true;
    g.add(etNose);
    const etAft = new THREE.Mesh(new THREE.SphereGeometry(0.56, 16, 10, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5), etMat);
    etAft.position.set(0, 1.0, 0);
    g.add(etAft);

    // 2. Twin White Solid Rocket Boosters (SRBs) flanking ET along X
    for (const sx of [-0.94, 0.94]) {
      const srb = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.27, 5.3, 14), whiteMat);
      srb.position.set(sx, 3.05, 0);
      srb.castShadow = true;
      g.add(srb);
      const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.36, 0.52, 14), whiteMat);
      skirt.position.set(sx, 0.26, 0);
      g.add(skirt);
      const nose = new THREE.Mesh(new THREE.ConeGeometry(0.27, 0.78, 14), whiteMat);
      nose.position.set(sx, 6.08, 0);
      g.add(nose);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.16, 14), redStripeMat);
      band.position.set(sx, 5.15, 0);
      g.add(band);
    }

    // 3. Delta-Winged White Orbiter (Columbia STS-1) piggybacked on +Z face of External Tank!
    const orb = new THREE.Group();
    orb.position.set(0, 0.55, 0.92);
    g.add(orb);

    // Main cylindrical white fuselage + black thermal-tile belly
    const fuse = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.42, 3.4, 14), whiteMat);
    fuse.position.y = 2.15;
    fuse.castShadow = true;
    orb.add(fuse);

    // Sculpted forward crew cabin & black reinforced carbon nose cap
    const noseCone = new THREE.Mesh(new THREE.ConeGeometry(0.36, 1.05, 14), whiteMat);
    noseCone.position.set(0, 4.35, 0.04);
    noseCone.castShadow = true;
    orb.add(noseCone);
    const noseTip = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), tileMat);
    noseTip.position.set(0, 4.82, 0.04);
    orb.add(noseTip);

    // Dark recessed cockpit windshield strip
    const cockpit = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.2, 0.22), tileMat);
    cockpit.position.set(0, 4.02, 0.24);
    orb.add(cockpit);

    // Unmistakable Double-Delta Wings (extruded swept airfoil!)
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, 3.45);
    wingShape.lineTo(0.45, 2.55);
    wingShape.lineTo(1.78, 0.72);
    wingShape.lineTo(1.72, 0.22);
    wingShape.lineTo(-1.72, 0.22);
    wingShape.lineTo(-1.78, 0.72);
    wingShape.lineTo(-0.45, 2.55);
    wingShape.closePath();

    const wingGeo = new THREE.ExtrudeGeometry(wingShape, {
      depth: 0.14,
      bevelEnabled: true,
      bevelThickness: 0.03,
      bevelSize: 0.03,
      bevelSegments: 2,
    });
    const wingWhite = new THREE.Mesh(wingGeo, whiteMat);
    wingWhite.position.set(0, 0.18, -0.22);
    wingWhite.castShadow = true;
    orb.add(wingWhite);

    // Black thermal protection underside wing tile slab
    const wingBelly = new THREE.Mesh(wingGeo, tileMat);
    wingBelly.position.set(0, 0.18, -0.29);
    wingBelly.scale.set(0.99, 0.99, 0.6);
    orb.add(wingBelly);

    // Swept Vertical Tail Stabilizer Fin
    const tailShape = new THREE.Shape();
    tailShape.moveTo(0, 0);
    tailShape.lineTo(0.96, -0.15);
    tailShape.lineTo(0.74, 0.42);
    tailShape.lineTo(0, 1.38);
    tailShape.closePath();
    const tailGeo = new THREE.ExtrudeGeometry(tailShape, { depth: 0.09, bevelEnabled: false });
    tailGeo.rotateY(-Math.PI / 2);
    const tailFin = new THREE.Mesh(tailGeo, whiteMat);
    tailFin.position.set(0.045, 0.48, 0.24);
    tailFin.castShadow = true;
    orb.add(tailFin);

    // 3 RS-25 Main Engine Nozzles + twin OMS pods
    for (const [nx, nz] of [
      [0, 0.18],
      [-0.2, -0.08],
      [0.2, -0.08],
    ]) {
      const noz = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.14, 0.34, 10), steelMat);
      noz.position.set(nx, 0.24, nz);
      orb.add(noz);
    }

    // 4. Fixed Service Structure (grey lattice gantry) + 80-ft White Fiberglass Lightning Mast + Catenary Wires + "Beanie Cap" Vent Arm!
    const fss = kits.arch.createAerospaceGantry(
      { height: 8.6, baseWidth: 1.7, style: 'early_gantry', color: '#788492', armCount: 3 },
      scope
    );
    fss.position.set(-2.25, 0, -0.5);
    g.add(fss);

    // 80-ft White Fiberglass Lightning Mast atop FSS + angled catenary ground wires NW & SE!
    const mastTipY = 12.1;
    const fgMast = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.12, 3.3, 8), whiteMat);
    fgMast.position.set(-2.25, 10.45, -0.5);
    g.add(fgMast);
    const catWireMat = new THREE.LineBasicMaterial({ color: '#b4c4d4', transparent: true, opacity: 0.55 });
    scope.trackMaterial(catWireMat);
    for (const [ax, az] of [
      [-5.6, -4.4],
      [3.8, 4.2],
    ]) {
      const catCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-2.25, mastTipY, -0.5),
        new THREE.Vector3((-2.25 + ax) * 0.5, 5.2, (-0.5 + az) * 0.5),
        new THREE.Vector3(ax, -0.4, az),
      ]);
      const wg = new THREE.BufferGeometry().setFromPoints(catCurve.getPoints(12));
      scope.trackGeometry(wg);
      g.add(new THREE.Line(wg, catWireMat));
    }

    // Iconic Gaseous Oxygen Vent Arm ("Beanie Cap") extending from FSS right onto the White ET Nose Cone!
    const ventArm = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.14, 0.16), steelMat);
    ventArm.position.set(-1.12, 7.56, -0.22);
    g.add(ventArm);
    const beanieCap = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.36, 0.42, 12), whiteMat);
    beanieCap.position.set(0, 7.42, 0);
    g.add(beanieCap);

    // 5. Detailed Open Steel-Truss Rotating Service Structure (RSS) + Corrugated White Payload Changeout Room (PCR) on Curved Rail Track!
    const rssGroup = new THREE.Group();
    rssGroup.position.set(-2.65, 0, 1.45);
    rssGroup.rotation.y = 0.52;
    g.add(rssGroup);

    // Curved wheeled steel bogie rail track on pad deck
    const railTrack = new THREE.Mesh(new THREE.TorusGeometry(2.85, 0.055, 6, 20, Math.PI * 0.65), steelMat);
    railTrack.rotation.x = Math.PI / 2;
    railTrack.position.set(-2.25, 0.05, -0.5);
    g.add(railTrack);

    // Open steel-truss frame columns & cross-beams for RSS
    for (const sx of [-0.88, 0.88]) {
      for (const sz of [-0.92, 0.92]) {
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 6.2, 6), steelMat);
        col.position.set(sx, 3.1, sz);
        col.castShadow = true;
        rssGroup.add(col);
      }
      // Wheeled rail bogie trucks underneath RSS
      const bogie = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.24, 2.05), steelMat);
      bogie.position.set(sx, 0.14, 0);
      rssGroup.add(bogie);
    }
    for (const fy of [1.2, 2.8, 4.4, 6.1]) {
      const frame = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.09, 1.96), steelMat);
      frame.position.y = fy;
      rssGroup.add(frame);
    }
    // White corrugated Payload Changeout Room (PCR) nestled cleanly inside the RSS truss!
    const pcr = new THREE.Mesh(new THREE.BoxGeometry(1.42, 3.3, 1.56), pcrWhite);
    pcr.position.set(0.08, 3.45, 0);
    pcr.castShadow = true;
    rssGroup.add(pcr);

    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Eras 3–4: Concrete Orbiter Tow-Way Taxiway linking Real-OSM SLF Runway 15/33 to OPF 1/2/3 & VAB */
  function buildOrbiterTowWay(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const towMat = kits.materials.createSurfaceMaterial('limestone', { color: '#bab6ac', roughness: 0.85 }, scope);
    const stripeMat = kits.materials.createResinMaterial({ color: '#e6c858', roughness: 0.72 }, scope);

    const ax = -25.4;
    const az = -10.2;
    const bx = -10.2;
    const bz = -10.8;
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    const yaw = Math.atan2(dx, dz);
    const segs = 10;
    const segLen = len / segs;

    for (let i = 0; i < segs; i++) {
      const um = (i + 0.5) / segs;
      const mx = lerp(ax, bx, um);
      const mz = lerp(az, bz, um);
      const y = Math.max(0.56, canaveralTerrainHeight(mx, mz) + 0.04);
      const slab = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.08, segLen + 0.06), towMat);
      slab.position.set(mx, y, mz);
      slab.rotation.y = yaw;
      slab.receiveShadow = true;
      g.add(slab);

      const line = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.02, segLen * 0.7), stripeMat);
      line.position.set(mx, y + 0.05, mz);
      line.rotation.y = yaw;
      g.add(line);
    }

    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Era 3–4: Illuminated 15,000-ft Shuttle Landing Facility (SLF) Runway 15/33 aligned to Real OSM! */
  function buildShuttleRunway(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const concreteMat = kits.materials.createSurfaceMaterial('asphalt', { color: '#585e68', roughness: 0.84 }, scope);
    const stripeMat = kits.materials.createResinMaterial({ color: '#ece9df', roughness: 0.72 }, scope);
    const edgeLightMat = kits.materials.createEmissiveMaterial('#b9deff', 2.4, scope);
    const papiMat = kits.materials.createEmissiveMaterial('#ff5240', 3.0, scope);

    const len = 24.4;
    const wid = 2.6;
    const strip = new THREE.Mesh(new THREE.BoxGeometry(wid, 0.09, len), concreteMat);
    strip.position.y = 0.045;
    strip.receiveShadow = true;
    g.add(strip);

    // Centerline dashes
    for (let z = -len * 0.43; z <= len * 0.43; z += 1.55) {
      const dash = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.02, 0.82), stripeMat);
      dash.position.set(0, 0.095, z);
      g.add(dash);
    }

    // Threshold piano keys at both Runway 15 & Runway 33 ends
    for (const endZ of [-len * 0.47, len * 0.47]) {
      for (const kx of [-0.95, -0.55, 0.55, 0.95]) {
        const key = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.02, 0.95), stripeMat);
        key.position.set(kx, 0.095, endZ);
        g.add(key);
      }
    }

    // Edge runway lights + chasing HDR approach strobes at southern Runway 33 touchdown approach
    for (let z = -len * 0.48; z <= len * 0.48; z += 1.85) {
      for (const sx of [-wid * 0.52, wid * 0.52]) {
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.065, 6, 6), edgeLightMat);
        bulb.position.set(sx, 0.14, z);
        g.add(bulb);
      }
    }

    // PAPI glide-slope visual indicators
    for (let i = 0; i < 4; i++) {
      const papi = new THREE.Mesh(new THREE.SphereGeometry(0.075, 6, 6), papiMat);
      papi.position.set(wid * 0.68 + i * 0.24, 0.16, len * 0.34);
      g.add(papi);
    }

    runwayStrobeMats.length = 0;
    for (let s = 0; s < 6; s++) {
      const sm = kits.materials.createEmissiveMaterial('#e2f3ff', 1.2, scope, false);
      runwayStrobeMats.push(sm);
      const strobe = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), sm);
      strobe.position.set(0, 0.18, len * 0.52 + (5 - s) * 0.82);
      g.add(strobe);
    }

    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Era 4 (2026): Brushed-Stainless Super-Heavy + Starship beside Steel Catch Tower */
  function buildSuperHeavyStarship(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const steelMat = kits.materials.createResinMaterial(
      { color: '#d7e0e9', metalness: 0.88, roughness: 0.22, dryBrushStrength: 0.14, resinGrain: 0.03 },
      scope
    );
    const tileMat = kits.materials.createResinMaterial(
      { color: '#1b2028', metalness: 0.35, roughness: 0.68 },
      scope
    );
    const darkMount = kits.materials.createResinMaterial(
      { color: '#39424d', metalness: 0.72, roughness: 0.42 },
      scope
    );
    const cyanGlow = kits.materials.createEmissiveMaterial('#66e4ff', 2.8, scope);

    // Orbital Launch Mount (OLM) elevated steel ring on 6 stout columns
    const olmRing = new THREE.Mesh(new THREE.TorusGeometry(0.86, 0.18, 10, 20), darkMount);
    olmRing.rotation.x = Math.PI / 2;
    olmRing.position.y = 0.92;
    g.add(olmRing);
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, 0.96, 8), darkMount);
      col.position.set(Math.cos(ang) * 0.92, 0.46, Math.sin(ang) * 0.92);
      g.add(col);
    }
    const ringLed = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.04, 6, 24), cyanGlow);
    ringLed.rotation.x = Math.PI / 2;
    ringLed.position.y = 0.94;
    g.add(ringLed);

    // Gleaming Brushed-Stainless Super-Heavy Booster
    const booster = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.55, 6.2, 22), steelMat);
    booster.position.y = 4.05;
    booster.castShadow = true;
    g.add(booster);

    // Hot-staging vented interstage ring + 4 Titanium Grid Fins
    const hotStage = new THREE.Mesh(new THREE.CylinderGeometry(0.545, 0.545, 0.34, 20), tileMat);
    hotStage.position.y = 7.25;
    g.add(hotStage);
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const gf = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.24, 0.08), darkMount);
      gf.position.set(Math.cos(ang) * 0.68, 6.85, Math.sin(ang) * 0.68);
      gf.rotation.y = -ang;
      g.add(gf);
    }

    // Starship Upper Stage: Stainless cylinder + ogive nose + black thermal belly + 4 aero flaps!
    const ship = new THREE.Mesh(new THREE.CylinderGeometry(0.53, 0.54, 3.0, 22), steelMat);
    ship.position.y = 8.88;
    ship.castShadow = true;
    g.add(ship);

    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.53, 1.48, 22), steelMat);
    nose.position.y = 11.12;
    nose.castShadow = true;
    g.add(nose);

    // Black ceramic heatshield half-shell along +Z face
    const heatShield = new THREE.Mesh(
      new THREE.CylinderGeometry(0.545, 0.55, 3.0, 14, 1, false, -Math.PI * 0.42, Math.PI * 0.84),
      tileMat
    );
    heatShield.position.y = 8.88;
    g.add(heatShield);

    // Forward & Aft aerodynamic flaps
    for (const sx of [-1, 1]) {
      const aftFlap = new THREE.Mesh(new THREE.BoxGeometry(0.46, 1.15, 0.09), tileMat);
      aftFlap.position.set(sx * 0.7, 8.05, 0);
      aftFlap.rotation.z = sx * -0.14;
      g.add(aftFlap);

      const fwdFlap = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.62, 0.07), tileMat);
      fwdFlap.position.set(sx * 0.56, 10.65, 0);
      fwdFlap.rotation.z = sx * -0.32;
      g.add(fwdFlap);
    }

    // Mechanical Chopstick Catch Tower right beside Super-Heavy
    const catchTower = kits.arch.createAerospaceGantry(
      { height: 11.8, baseWidth: 1.95, style: 'steel_catch', color: '#47515c', armCount: 2 },
      scope
    );
    catchTower.position.set(-2.35, 0, 0);
    g.add(catchTower);

    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Era 4 (2026): Artemis SLS Lunar Pad Wing (Orange Core + Twin White Boosters + Orion) */
  function buildArtemisLunarPad(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const coreMat = kits.materials.createResinMaterial({ color: '#d46c2b', roughness: 0.78 }, scope);
    const whiteMat = kits.materials.createResinMaterial({ color: '#f2f3f5', roughness: 0.45 }, scope);
    const greyMat = kits.materials.createResinMaterial({ color: '#7b8590', metalness: 0.55, roughness: 0.46 }, scope);
    const floodMat = kits.materials.createEmissiveMaterial('#fff0cc', 2.8, scope);

    const padBase = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.65, 3.8), greyMat);
    padBase.position.y = 0.32;
    padBase.castShadow = true;
    padBase.receiveShadow = true;
    g.add(padBase);

    const tower = kits.arch.createAerospaceGantry(
      { height: 8.8, baseWidth: 1.4, style: 'early_gantry', color: '#9ca6b0', armCount: 4 },
      scope
    );
    tower.position.set(-1.35, 0.65, 0);
    g.add(tower);

    // SLS Orange Core Stage + Twin White SRBs + White Upper Stage & Orion Capsule
    const sls = new THREE.Group();
    sls.position.set(0.55, 0.65, 0);
    g.add(sls);

    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 5.2, 16), coreMat);
    core.position.y = 2.75;
    core.castShadow = true;
    sls.add(core);

    for (const sx of [-0.62, 0.62]) {
      const srb = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.19, 4.4, 12), whiteMat);
      srb.position.set(sx, 2.35, 0);
      srb.castShadow = true;
      sls.add(srb);
      const nose = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.55, 12), whiteMat);
      nose.position.set(sx, 4.82, 0);
      sls.add(nose);
    }

    const icps = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.38, 0.82, 14), whiteMat);
    icps.position.y = 5.75;
    sls.add(icps);
    const orion = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.62, 14), whiteMat);
    orion.position.y = 6.46;
    sls.add(orion);
    const las = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.06, 0.85, 8), whiteMat);
    las.position.y = 7.12;
    sls.add(las);

    // Warm sunlit spotlights bathing Artemis
    for (const sz of [-1.45, 1.45]) {
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.16, 0.18), floodMat);
      lamp.position.set(1.6, 0.85, sz);
      g.add(lamp);
    }
    const pool = kits.arch.createLightPool(4.2, '#ffe9bd', 0.44, scope);
    pool.position.y = 0.68;
    g.add(pool);

    g.add(kits.arch.createContactShadow(4.8, 4.2, 0.56, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Era 4 (2026): Circular LZ-1 Booster Landing Zone + Reusable Retro-Propulsive First-Stage Booster */
  function buildLz1AndBooster(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const padTex = createLandingPadTexture('lz1', scope);
    const padTopMat = kits.materials.createResinMaterial({ color: '#ffffff', roughness: 0.78 }, scope);
    padTopMat.map = padTex;
    const concMat = kits.materials.createSurfaceMaterial('limestone', { color: '#8f949b' }, scope);

    // Circular concrete LZ-1 landing pad disc
    const padDisc = new THREE.Mesh(
      new THREE.CylinderGeometry(3.85, 4.15, 0.24, 40),
      [concMat, padTopMat, concMat]
    );
    padDisc.position.y = 0.12;
    padDisc.receiveShadow = true;
    g.add(padDisc);

    // Subtle Realistic Recessed Perimeter Aviation Marker Beacons (ZERO blown-out sci-fi cyan ring!)
    // Lets weathered concrete, RP-1 soot scorch, white concentric rings & LZ-1 stencil read sharply!
    const markerMat = kits.materials.createEmissiveMaterial('#cbefff', 1.25, scope, false);
    lz1LedMat = markerMat;
    const poleMat = kits.materials.createResinMaterial({ color: '#e6ebf0', metalness: 0.42, roughness: 0.44 }, scope);
    const darkBase = kits.materials.createResinMaterial({ color: '#39414a', metalness: 0.58, roughness: 0.45 }, scope);
    const floodBulb = kits.materials.createEmissiveMaterial('#fff0cc', 2.2, scope, false);

    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * Math.PI * 2;
      const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 0.12, 8), darkBase);
      housing.position.set(Math.cos(ang) * 4.02, 0.2, Math.sin(ang) * 4.02);
      g.add(housing);
      const lens = new THREE.Mesh(new THREE.SphereGeometry(0.065, 6, 6), markerMat);
      lens.position.set(housing.position.x, 0.28, housing.position.z);
      g.add(lens);
    }

    // 4 Tall Standalone White Perimeter Floodlight & High-Speed Camera Masts (h = 3.6u, NO overhead wires!)
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const mx = Math.cos(ang) * 4.65;
      const mz = Math.sin(ang) * 4.65;
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.085, 3.6, 8), poleMat);
      mast.position.set(mx, 1.8, mz);
      mast.castShadow = true;
      g.add(mast);
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.16, 0.2), floodBulb);
      head.position.set(mx, 3.62, mz);
      head.lookAt(0, 1.2, 0);
      g.add(head);
    }

    // Low Concrete Exhaust Blast Walls flanking LZ-1 perimeter
    for (const [bx, bz, rot] of [
      [-4.6, -1.6, 0.35],
      [4.5, -1.8, -0.38],
    ]) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.92, 2.65), concMat);
      wall.position.set(bx, 0.46, bz);
      wall.rotation.y = rot;
      wall.castShadow = true;
      wall.receiveShadow = true;
      g.add(wall);
    }

    // West-Edge Fire-Suppression Water Tank & Concrete Support Shelter (world x ≈ 6.2, z ≈ 8.4)
    const fireTank = new THREE.Mesh(
      new THREE.CylinderGeometry(0.58, 0.58, 1.15, 14),
      kits.materials.createResinMaterial({ color: '#e6ecf2', roughness: 0.46 }, scope)
    );
    fireTank.position.set(-4.8, 0.58, 0.65);
    fireTank.castShadow = true;
    g.add(fireTank);
    const supportShelter = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.85, 1.15), concMat);
    supportShelter.position.set(-5.1, 0.42, -0.75);
    supportShelter.castShadow = true;
    g.add(supportShelter);

    // Dynamic Landing Touchdown PointLight (restrained so yellow-and-white LZ-1 target rings stay razor sharp!)
    const tdLight = new THREE.PointLight('#ffbd62', 0.0, 14, 1.8);
    tdLight.position.set(0, 1.4, 0);
    g.add(tdLight);
    lz1TouchdownLight = tdLight;

    // Reusable Orbital First-Stage Booster with 4 Articulated Landing Legs + Blue-Amber Retro Plume
    const booster = new THREE.Group();
    booster.position.y = 0.26;
    g.add(booster);
    boosterGroup = booster;

    const sootWhite = kits.materials.createResinMaterial({ color: '#e6eaef', roughness: 0.48, metalness: 0.14 }, scope);
    const carbonMat = kits.materials.createResinMaterial({ color: '#1b2028', roughness: 0.56, metalness: 0.42 }, scope);
    const titaniumMat = kits.materials.createResinMaterial({ color: '#5b6570', metalness: 0.78, roughness: 0.34 }, scope);

    // Main slim first-stage fuselage
    const stageBody = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.29, 3.9, 16), sootWhite);
    stageBody.position.y = 2.25;
    stageBody.castShadow = true;
    booster.add(stageBody);

    // Soot-streaked lower re-entry thermal section
    const sootBand = new THREE.Mesh(new THREE.CylinderGeometry(0.292, 0.296, 1.15, 16), carbonMat);
    sootBand.position.y = 0.88;
    booster.add(sootBand);

    // Black carbon interstage collar + 4 deployed titanium grid fins at top
    const interstage = new THREE.Mesh(new THREE.CylinderGeometry(0.285, 0.285, 0.76, 16), carbonMat);
    interstage.position.y = 4.55;
    booster.add(interstage);

    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.18, 0.05), titaniumMat);
      fin.position.set(Math.cos(ang) * 0.38, 4.18, Math.sin(ang) * 0.38);
      fin.rotation.y = -ang;
      booster.add(fin);
    }

    // 9-engine octoweb base bell cluster
    const octo = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.22, 0.28, 12), titaniumMat);
    octo.position.y = 0.18;
    booster.add(octo);

    // 4 Articulated Carbon-Fiber Landing Legs pivoting cleanly from stowed -> planted flush on LZ-1!
    boosterLegs = [];
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2;
      const mount = new THREE.Group();
      mount.rotation.y = ang;
      mount.position.y = 0.36;
      booster.add(mount);

      const pivot = new THREE.Group();
      pivot.position.set(0.29, 0, 0);
      pivot.rotation.z = -2.16; // default planted landing pose (safe for static split-compare!)
      mount.add(pivot);

      const legBlade = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.32, 0.18), carbonMat);
      legBlade.position.y = 0.66;
      legBlade.castShadow = true;
      pivot.add(legBlade);

      const footPad = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.08, 0.24), titaniumMat);
      footPad.position.set(0.04, 1.32, 0);
      pivot.add(footPad);

      boosterLegs.push({ pivot, angle: ang });
    }
    // Scale booster slightly for unmistakable tabletop silhouette from overview & landmark presets
    booster.scale.setScalar(1.18);
    booster.position.y = 0.72;

    // Sleek Photographic Golden-Amber + Blue-White Mach-Diamond Retro-Plume (matches cape_2026_lc39a_lz1.jpg, keeps LZ-1 rings crisp!)
    const bPlume = new THREE.Group();
    bPlume.position.y = 0.04;
    bPlume.visible = true;
    booster.add(bPlume);
    boosterPlumeGroup = bPlume;

    const bCoreMat = kits.materials.createEmissiveMaterial('#fff2cc', 3.4, scope, false);
    const bOuterMat = kits.materials.createEmissiveMaterial('#ff9628', 2.8, scope, false);
    bOuterMat.transparent = true;
    bOuterMat.opacity = 0.84;
    boosterCoreMat = bCoreMat;
    boosterOuterMat = bOuterMat;

    const bCoreTop = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.88, 12), bCoreMat);
    bCoreTop.position.y = -0.42;
    bPlume.add(bCoreTop);
    const bCoreTip = new THREE.Mesh(new THREE.ConeGeometry(0.18, 1.85, 12), bCoreMat);
    bCoreTip.rotation.x = Math.PI;
    bCoreTip.position.y = -1.78;
    bPlume.add(bCoreTip);

    const bOuterTop = new THREE.Mesh(new THREE.ConeGeometry(0.36, 1.05, 14), bOuterMat);
    bOuterTop.position.y = -0.52;
    bPlume.add(bOuterTop);
    const bOuterTip = new THREE.Mesh(new THREE.ConeGeometry(0.36, 2.25, 14), bOuterMat);
    bOuterTip.rotation.x = Math.PI;
    bOuterTip.position.y = -2.18;
    bPlume.add(bOuterTip);

    // Ring of 16 soft-feathered billboard Sprite touchdown exhaust steam puffs around LZ-1
    const lzSmokeTex = kits.textures.getSmokePuffTexture();
    const rng = createRng(202601);
    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2 + rng() * 0.25;
      const mat = new THREE.SpriteMaterial({
        map: lzSmokeTex,
        color: '#d4f2ff',
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      scope.trackMaterial(mat);
      const sp = new THREE.Sprite(mat);
      sp.renderOrder = 5;
      g.add(sp);
      lz1SteamPuffs.push({
        mesh: sp,
        mat,
        dirX: Math.cos(ang),
        dirZ: Math.sin(ang),
        speed: 1.7 + rng() * 1.0,
        phase: rng(),
        baseScale: 0.95 + rng() * 0.75,
      });
    }

    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Era 4 (2026): LC-39A Starship Cryogenic Vertical LOX/CH4 Tank Farm behind Concrete Blast Wall */
  function buildStarshipTankFarm(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const tankWhite = kits.materials.createResinMaterial({ color: '#eef2f7', roughness: 0.36, metalness: 0.16 }, scope);
    const pipeSilver = kits.materials.createResinMaterial({ color: '#b6c2ce', metalness: 0.74, roughness: 0.32 }, scope);
    const concMat = kits.materials.createSurfaceMaterial('limestone', { color: '#989c9f', roughness: 0.88 }, scope);

    // Concrete protective blast wall (4.8 x 1.25 x 0.26) facing LC-39A
    const blastWall = new THREE.Mesh(new THREE.BoxGeometry(4.8, 1.25, 0.26), concMat);
    blastWall.position.set(0, 0.625, 1.35);
    blastWall.castShadow = true;
    blastWall.receiveShadow = true;
    g.add(blastWall);

    // Dense battery of 8 tall vertical white cylindrical domed LOX/CH4 tanks (r = 0.34, h = 2.7..3.4)
    const heights = [2.8, 3.2, 3.4, 3.0, 2.7, 3.1, 3.3, 2.9];
    for (let i = 0; i < 8; i++) {
      const col = i % 4;
      const row = Math.floor(i / 4);
      const tx = (col - 1.5) * 1.08;
      const tz = (row - 0.5) * 1.15 - 0.15;
      const th = heights[i];
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, th, 14), tankWhite);
      cyl.position.set(tx, th * 0.5, tz);
      cyl.castShadow = true;
      g.add(cyl);
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(0.34, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.5),
        tankWhite
      );
      dome.position.set(tx, th, tz);
      g.add(dome);
    }

    // Elevated silver cryogenic manifold pipe rack linking the tanks
    const rack = new THREE.Mesh(new THREE.BoxGeometry(4.3, 0.14, 0.22), pipeSilver);
    rack.position.set(0, 1.65, 0.65);
    g.add(rack);

    g.add(kits.arch.createContactShadow(5.2, 3.2, 0.56, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Era 4 (2026): Long White-Corrugated SpaceX Horizontal Integration Facility (HIF) aligned to LC-39A Ramp */
  function buildSpaceXHifHangar(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const whiteMat = kits.materials.createResinMaterial({ color: '#edf0f4', roughness: 0.52, metalness: 0.14 }, scope);
    const fasciaMat = kits.materials.createResinMaterial({ color: '#2b323c', metalness: 0.62, roughness: 0.42 }, scope);
    const winMat = kits.materials.createEmissiveMaterial('#d8f0ff', 1.65, scope);

    const w = 7.2;
    const h = 2.3;
    const d = 3.2;

    const hall = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), whiteMat);
    hall.position.y = h * 0.5;
    hall.castShadow = true;
    hall.receiveShadow = true;
    g.add(hall);

    // Signature dark steel top roofline fascia & vertical ribbed columns
    const fascia = new THREE.Mesh(new THREE.BoxGeometry(w + 0.18, 0.28, d + 0.18), fasciaMat);
    fascia.position.y = h + 0.12;
    g.add(fascia);
    for (let x = -w * 0.44; x <= w * 0.45; x += 1.2) {
      for (const sz of [-d * 0.5, d * 0.5]) {
        const rib = new THREE.Mesh(new THREE.BoxGeometry(0.1, h, 0.08), fasciaMat);
        rib.position.set(x, h * 0.5, sz);
        g.add(rib);
      }
    }

    // Tall double horizontal rocket integration hangar doors facing East (+X) onto the LC-39A Crawlerway ramp!
    const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.12, h * 0.88, d * 0.72), fasciaMat);
    doorFrame.position.set(w * 0.5 + 0.03, h * 0.44, 0);
    g.add(doorFrame);
    const doorSeam = new THREE.Mesh(new THREE.BoxGeometry(0.16, h * 0.88, 0.08), whiteMat);
    doorSeam.position.set(w * 0.5 + 0.04, h * 0.44, 0);
    g.add(doorSeam);

    // Clean office clerestory ribbon along south facade
    const clerestory = new THREE.Mesh(new THREE.BoxGeometry(w * 0.72, 0.28, 0.08), winMat);
    clerestory.position.set(-0.3, h * 0.74, d * 0.5 + 0.02);
    g.add(clerestory);

    g.add(kits.arch.createContactShadow(w + 0.9, d + 0.9, 0.58, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Era 4 (2026): Solar-Roofed White Commercial Integration Hangar */
  function createSolarHangar(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const whiteMat = kits.materials.createResinMaterial({ color: '#eaedf2', roughness: 0.56, metalness: 0.14 }, scope);
    const trimMat = kits.materials.createResinMaterial({ color: '#3b4450', metalness: 0.58, roughness: 0.44 }, scope);
    const solarMat = kits.materials.createResinMaterial(
      { color: '#142c52', metalness: 0.76, roughness: 0.22, dryBrushStrength: 0.08 },
      scope
    );
    const winMat = kits.materials.createEmissiveMaterial('#cceeff', 2.2, scope);

    const w = 4.2;
    const h = 1.95;
    const d = 2.9;

    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), whiteMat);
    body.position.y = h * 0.5;
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);

    const cornice = new THREE.Mesh(new THREE.BoxGeometry(w + 0.16, 0.14, d + 0.16), trimMat);
    cornice.position.y = h + 0.05;
    g.add(cornice);

    // Tall sliding rocket integration bay door + glowing mezzanine ribbon
    const bayDoor = new THREE.Mesh(new THREE.BoxGeometry(1.75, h * 0.82, 0.1), trimMat);
    bayDoor.position.set(-0.65, h * 0.42, d * 0.5 + 0.02);
    g.add(bayDoor);
    const mezWin = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.34, 0.1), winMat);
    mezWin.position.set(1.15, h * 0.64, d * 0.5 + 0.02);
    g.add(mezWin);

    // Tilted Photovoltaic Solar Array Rows across hangar roof
    for (const rz of [-0.72, 0.0, 0.72]) {
      const panel = new THREE.Mesh(new THREE.BoxGeometry(w * 0.86, 0.06, 0.52), solarMat);
      panel.position.set(0, h + 0.24, rz);
      panel.rotation.x = 0.22;
      panel.castShadow = true;
      g.add(panel);
    }

    g.add(kits.arch.createContactShadow(w + 0.8, d + 0.8, 0.56, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Era 4 (2026): Offshore Autonomous Recovery Drone-Ship Barge (OCISLY / ASOG) */
  function buildOffshoreDroneShip(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const deckTex = createLandingPadTexture('droneship', scope);
    const deckMat = kits.materials.createResinMaterial(
      { color: '#ffffff', emissive: '#3c3418', emissiveIntensity: 0.22, roughness: 0.56, metalness: 0.28, nightEmissive: false },
      scope
    );
    deckMat.map = deckTex;
    const hullMat = kits.materials.createResinMaterial({ color: '#272f3a', metalness: 0.52, roughness: 0.54 }, scope);
    const whiteBoxMat = kits.materials.createResinMaterial({ color: '#e8edf2', roughness: 0.52 }, scope);
    const yellowMat = kits.materials.createResinMaterial({ color: '#f2c12e', roughness: 0.48 }, scope);
    const deckFloodMat = kits.materials.createEmissiveMaterial('#ffebc2', 2.4, scope, false);
    const beaconMat = kits.materials.createEmissiveMaterial('#5ee4ff', 2.6, scope, false);
    droneShipBeaconMats.push(beaconMat);

    // Broad rectangular ocean barge hull
    const hull = new THREE.Mesh(
      new THREE.BoxGeometry(3.4, 0.42, 5.4),
      [hullMat, hullMat, deckMat, hullMat, hullMat, hullMat]
    );
    hull.position.y = 0.2;
    hull.castShadow = true;
    g.add(hull);

    // White deck blast walls + paired white generator containers & low deck floodlights at BOTH bow & stern!
    for (const sz of [-2.2, 2.2]) {
      const blastWall = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.58, 0.22), whiteBoxMat);
      blastWall.position.set(0, 0.68, sz);
      blastWall.castShadow = true;
      g.add(blastWall);

      for (const sx of [-0.72, 0.72]) {
        const gen = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.46, 0.42), whiteBoxMat);
        gen.position.set(sx, 0.62, sz + (sz < 0 ? -0.26 : 0.26));
        g.add(gen);
      }

      const flood = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.1, 0.1), deckFloodMat);
      flood.position.set(0, 0.96, sz + (sz < 0 ? 0.12 : -0.12));
      g.add(flood);
    }

    // 4 Corner Azimuth Thruster Pods + Glowing Telemetry Beacons
    for (const sx of [-1.62, 1.62]) {
      for (const sz of [-2.35, 2.35]) {
        const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.52, 8), yellowMat);
        pod.position.set(sx, 0.22, sz);
        g.add(pod);
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.08, 6, 6), beaconMat);
        bulb.position.set(sx, 0.68, sz);
        g.add(bulb);
      }
    }

    // Star-link / telemetry satcom radome on stern
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8), kits.materials.createResinMaterial({ color: '#eef3f8' }, scope));
    dome.position.set(0.85, 1.05, -2.15);
    g.add(dome);

    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Era 2–3: Offshore USNS Range-Tracking Telemetry Ship (Vanguard silhouette) */
  function buildTrackingShip(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const hullMat = kits.materials.createResinMaterial({ color: '#394350', roughness: 0.6, metalness: 0.28 }, scope);
    const whiteMat = kits.materials.createResinMaterial({ color: '#e6ebf0', roughness: 0.52 }, scope);
    const navMat = kits.materials.createEmissiveMaterial('#ffcf78', 2.8, scope);

    const hull = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.42, 3.2), hullMat);
    hull.position.y = 0.16;
    hull.castShadow = true;
    g.add(hull);
    const bow = new THREE.Mesh(new THREE.ConeGeometry(0.56, 0.85, 4), hullMat);
    bow.rotation.x = Math.PI / 2;
    bow.rotation.y = Math.PI / 4;
    bow.position.set(0, 0.18, 1.98);
    g.add(bow);

    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.56, 1.15), whiteMat);
    bridge.position.set(0, 0.64, -0.35);
    g.add(bridge);

    // Twin iconic tracking radar dishes on deck
    for (const dz of [-0.9, 0.72]) {
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.45, 6), whiteMat);
      ped.position.set(0, 0.6, dz);
      g.add(ped);
      const dish = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 8), whiteMat);
      dish.position.set(0, 0.94, dz);
      g.add(dish);
    }

    const mastLamp = new THREE.Mesh(new THREE.SphereGeometry(0.08, 6, 6), navMat);
    mastLamp.position.set(0, 1.28, -0.35);
    g.add(mastLamp);

    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Era 3: Silver Crew Astrovan (Airstream Excella icon) */
  function createAstrovan(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const silverMat = kits.materials.createResinMaterial({ color: '#d8e0e8', metalness: 0.82, roughness: 0.24 }, scope);
    const stripeMat = kits.materials.createResinMaterial({ color: '#1b4a96', roughness: 0.45 }, scope);
    const headMat = kits.materials.createEmissiveMaterial('#fff4cf', 3.0, scope);
    const tailMat = kits.materials.createEmissiveMaterial('#ff3b30', 2.6, scope);

    const body = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.42, 1.48), silverMat);
    body.position.y = 0.3;
    body.castShadow = true;
    g.add(body);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.08, 1.49), stripeMat);
    stripe.position.y = 0.28;
    g.add(stripe);

    for (const sx of [-0.17, 0.17]) {
      const hl = new THREE.Mesh(new THREE.SphereGeometry(0.045, 6, 6), headMat);
      hl.position.set(sx, 0.24, 0.76);
      g.add(hl);
      const tl = new THREE.Mesh(new THREE.SphereGeometry(0.04, 6, 6), tailMat);
      tl.position.set(sx, 0.24, -0.76);
      g.add(tl);
    }
    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Eras 3–4: 3 Crisp White-and-Blue Shuttle Orbiter Processing Facilities (OPF 1, 2, 3) along the Tow-Way */
  function buildOpfComplex(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const wallMat = kits.materials.createResinMaterial({ color: '#eceff4', roughness: 0.54, metalness: 0.12 }, scope);
    const blueStripe = kits.materials.createResinMaterial({ color: '#1b4a8c', roughness: 0.48 }, scope);
    const doorMat = kits.materials.createResinMaterial({ color: '#3b434e', metalness: 0.55, roughness: 0.46 }, scope);
    const roofMat = kits.materials.createResinMaterial({ color: '#6b737c', roughness: 0.82 }, scope);
    const winMat = kits.materials.createEmissiveMaterial('#d8f0ff', 1.75, scope);

    // Three stepped Shuttle processing hangars (OPF-1, OPF-2, OPF-3) with low-bay service annexes
    const specs: Array<[number, number, number, number, number]> = [
      [-1.4, 0, 1.85, 1.55, 2.35], // OPF-1
      [1.0, 0.1, 1.85, 1.55, 2.35], // OPF-2
      [-0.2, -2.55, 2.05, 1.65, 2.1], // OPF-3
    ];
    for (const [bx, bz, bw, bh, bd] of specs) {
      const bay = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), wallMat);
      bay.position.set(bx, bh * 0.5, bz);
      bay.castShadow = true;
      bay.receiveShadow = true;
      g.add(bay);

      const stripe = new THREE.Mesh(new THREE.BoxGeometry(bw + 0.04, 0.14, bd + 0.04), blueStripe);
      stripe.position.set(bx, bh * 0.84, bz);
      g.add(stripe);

      const roof = new THREE.Mesh(new THREE.BoxGeometry(bw + 0.08, 0.1, bd + 0.08), roofMat);
      roof.position.set(bx, bh + 0.04, bz);
      g.add(roof);

      // Wide sliding Orbiter delta-wing hangar doors facing Tow-Way (+Z)
      const door = new THREE.Mesh(new THREE.BoxGeometry(bw * 0.72, bh * 0.76, 0.08), doorMat);
      door.position.set(bx, bh * 0.38, bz + bd * 0.5 + 0.02);
      g.add(door);

      // Glowing office mezzanine strip
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.24, bd * 0.65), winMat);
      win.position.set(bx + bw * 0.5 + 0.02, bh * 0.62, bz);
      g.add(win);
    }

    // Shared Low-Bay office spine linking OPF-1 & OPF-2
    const spine = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.82, 1.9), wallMat);
    spine.position.set(-0.2, 0.41, 0.05);
    spine.castShadow = true;
    g.add(spine);

    g.add(kits.arch.createContactShadow(4.8, 5.2, 0.52, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /** Eras 2–4: Sculpted VAB Turn Basin Concrete Barge Wharf + Moored NASA Pegasus / Poseidon Rocket Stage Barge & Tugboat! */
  function buildTurnBasinWharfAndBarge(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const wharfMat = kits.materials.createSurfaceMaterial('limestone', { color: '#9c988e', roughness: 0.86 }, scope);
    const bollardMat = kits.materials.createResinMaterial({ color: '#2b3036', metalness: 0.62, roughness: 0.45 }, scope);
    const hullMat = kits.materials.createResinMaterial({ color: '#2a3442', metalness: 0.45, roughness: 0.56 }, scope);
    const shelterMat = kits.materials.createResinMaterial({ color: '#eaeef2', roughness: 0.52, metalness: 0.14 }, scope);
    const nasaBlue = kits.materials.createResinMaterial({ color: '#1a498f', roughness: 0.46 }, scope);
    const tugRed = kits.materials.createResinMaterial({ color: '#b8382c', roughness: 0.54 }, scope);
    const navGlow = kits.materials.createEmissiveMaterial('#ffd57a', 2.8, scope);

    // 1. Crisp Straight-Edged Concrete Quay Walls lining West, North & East banks of VAB Turn Basin
    // Basin spans x ∈ [-4.05, -0.35], z ∈ [-3.2, +2.0]
    const westQuay = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.88, 5.35), wharfMat);
    westQuay.position.set(-4.12, 0.22, -0.6);
    westQuay.receiveShadow = true;
    g.add(westQuay);

    const northQuay = new THREE.Mesh(new THREE.BoxGeometry(4.15, 0.88, 0.44), wharfMat);
    northQuay.position.set(-2.2, 0.22, -3.28);
    northQuay.receiveShadow = true;
    g.add(northQuay);

    const eastQuay = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.88, 5.35), wharfMat);
    eastQuay.position.set(-0.28, 0.22, -0.6);
    eastQuay.receiveShadow = true;
    g.add(eastQuay);

    // Mooring bollards along concrete barge wharf
    for (let z = -2.6; z <= 1.6; z += 1.05) {
      for (const bx of [-4.02, -0.38]) {
        const bol = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.068, 0.16, 6), bollardMat);
        bol.position.set(bx, 0.72, z);
        g.add(bol);
      }
    }

    // 2. Iconic NASA Saturn/Shuttle/SLS Transport Barge ("Pegasus" / "Poseidon") moored cleanly along the West Wharf!
    const barge = new THREE.Group();
    barge.position.set(-2.95, 0.04, -0.95);
    g.add(barge);
    turnBasinBarge = barge;

    const bHull = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.26, 3.05), hullMat);
    bHull.position.y = 0.13;
    bHull.castShadow = true;
    barge.add(bHull);

    // Signature massive white arched corrugated rocket-stage weather hangar atop the NASA barge!
    const shelterBase = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.42, 2.25), shelterMat);
    shelterBase.position.set(0, 0.46, -0.05);
    shelterBase.castShadow = true;
    barge.add(shelterBase);
    const shelterArch = new THREE.Mesh(
      new THREE.CylinderGeometry(0.43, 0.43, 2.25, 14, 1, false, 0, Math.PI),
      shelterMat
    );
    shelterArch.rotation.z = Math.PI / 2;
    shelterArch.rotation.y = Math.PI / 2;
    shelterArch.position.set(0, 0.67, -0.05);
    barge.add(shelterArch);

    // NASA blue accent stripe along barge housing + bow ramp + stern nav lantern
    const bStripe = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.09, 2.27), nasaBlue);
    bStripe.position.set(0, 0.48, -0.05);
    barge.add(bStripe);
    const bLamp = new THREE.Mesh(new THREE.SphereGeometry(0.065, 6, 6), navGlow);
    bLamp.position.set(0, 1.18, 1.18);
    barge.add(bLamp);

    // Compact red-and-white harbor tugboat moored at the south stern of the NASA barge
    const tug = new THREE.Group();
    tug.position.set(0.35, 0.0, 2.05);
    tug.rotation.y = -0.25;
    const tugHull = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.22, 0.96), tugRed);
    tugHull.position.y = 0.11;
    tugHull.castShadow = true;
    tug.add(tugHull);
    const tugCabin = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.44), shelterMat);
    tugCabin.position.set(0, 0.36, 0.08);
    tug.add(tugCabin);
    const tugLight = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 6), navGlow);
    tugLight.position.set(0, 0.62, 0.08);
    tug.add(tugLight);
    barge.add(tug);

    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /**
   * Eras 2–4: Huge Striped Concrete NASA Employee Parking Aprons packed with ~260 Colorful Miniature
   * Employee Cars & White NASA Crew Buses (directly matching cape_1969_apollo11_aerial.jpg!).
   * Rendered in just 4 instanced draw calls for rock-solid 60fps!
   */
  function buildKscParkingLotsAndCars(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const rng = createRng(19692026);
    const lotTex = createParkingLotTexture(scope);
    const curbMat = kits.materials.createSurfaceMaterial('limestone', { color: '#b4afa4', roughness: 0.88 }, scope);
    const medianMat = kits.materials.createResinMaterial({ color: '#324d29', roughness: 0.92 }, scope);

    // 4 Real-OSM KSC Parking Bays directly in front of LCC, VAB, OPF/Kennedy Pkwy & Press Site (0 building collisions!)
    const lots: Array<{ cx: number; cz: number; w: number; d: number; rot: number; rows: number; cols: number }> = [
      { cx: -2.9, cz: -6.0, w: 4.5, d: 2.6, rot: 0.24, rows: 4, cols: 14 }, // Main LCC Front Lot (~90 cars)
      { cx: -6.8, cz: -5.4, w: 3.1, d: 3.0, rot: -0.22, rows: 4, cols: 11 }, // VAB South-West Lot (~75 cars)
      { cx: -13.6, cz: -7.2, w: 2.3, d: 2.7, rot: -0.22, rows: 4, cols: 8 }, // OPF / Kennedy Pkwy Lot (~48 cars)
      { cx: 1.95, cz: -4.8, w: 1.9, d: 2.5, rot: -0.22, rows: 3, cols: 7 }, // Press Site Media Lot (~35 cars)
    ];

    const carPositions: Array<{ x: number; y: number; z: number; rotY: number; color: string; isBus: boolean }> = [];
    // Authentic 1960s–2026 NASA employee car & crew bus palette (matches cape_1969_apollo11_aerial.jpg!)
    const carPalette = [
      '#e9edf2', '#d2d8e0', '#b83c32', '#28568e', '#498296', '#d8a644',
      '#688a64', '#943c44', '#e0d6be', '#4a5562', '#346888', '#c66a3c',
    ];

    for (const lot of lots) {
      const ly = Math.max(0.56, canaveralTerrainHeight(lot.cx, lot.cz)) + 0.055;
      const lotMat = kits.materials.createResinMaterial(
        { color: '#ffffff', roughness: 0.86, metalness: 0.02, wettable: true },
        scope
      );
      const texClone = lotTex;
      lotMat.map = texClone;

      const slab = new THREE.Mesh(new THREE.BoxGeometry(lot.w, 0.06, lot.d), lotMat);
      slab.position.set(lot.cx, ly, lot.cz);
      slab.rotation.y = lot.rot;
      slab.receiveShadow = true;
      g.add(slab);

      // Raised concrete perimeter curb + grassy drainage median strips between parking bays
      const curb = new THREE.Mesh(new THREE.BoxGeometry(lot.w + 0.14, 0.05, lot.d + 0.14), curbMat);
      curb.position.set(lot.cx, ly - 0.015, lot.cz);
      curb.rotation.y = lot.rot;
      g.add(curb);

      const med = new THREE.Mesh(new THREE.BoxGeometry(lot.w * 0.92, 0.06, 0.16), medianMat);
      med.position.set(lot.cx, ly + 0.02, lot.cz);
      med.rotation.y = lot.rot;
      g.add(med);

      // Populate neat rows of colorful miniature NASA employee cars & white crew buses!
      const cosR = Math.cos(lot.rot);
      const sinR = Math.sin(lot.rot);
      for (let r = 0; r < lot.rows; r++) {
        const lz = ((r + 0.5) / lot.rows - 0.5) * (lot.d * 0.84);
        for (let c = 0; c < lot.cols; c++) {
          if (rng() < 0.14) continue; // Realistic ~86% occupancy with natural empty stalls
          const lx = ((c + 0.5) / lot.cols - 0.5) * (lot.w * 0.9);
          const wx = lot.cx + lx * cosR + lz * sinR;
          const wz = lot.cz - lx * sinR + lz * cosR;
          const isBus = r === 0 && c === 1 && rng() < 0.72;
          carPositions.push({
            x: wx,
            y: ly + 0.03,
            z: wz,
            rotY: lot.rot + (r % 2 === 0 ? 0 : Math.PI) + (rng() - 0.5) * 0.08,
            color: isBus ? '#eef2f6' : carPalette[Math.floor(rng() * carPalette.length)],
            isBus,
          });
        }
      }
    }

    if (carPositions.length > 0) {
      const dummy = new THREE.Object3D();
      const col = new THREE.Color();

      const bodyGeo = new THREE.BoxGeometry(0.18, 0.11, 0.34);
      bodyGeo.translate(0, 0.075, 0);
      scope.trackGeometry(bodyGeo);

      const cabinGeo = new THREE.BoxGeometry(0.155, 0.075, 0.19);
      cabinGeo.translate(0, 0.16, -0.02);
      scope.trackGeometry(cabinGeo);

      const bodyMat = kits.materials.createResinMaterial(
        { color: '#ffffff', roughness: 0.42, metalness: 0.24, dryBrushStrength: 0.06 },
        scope
      );
      const cabinMat = kits.materials.createResinMaterial(
        { color: '#2b3644', roughness: 0.24, metalness: 0.48 },
        scope
      );

      const bodyMesh = new THREE.InstancedMesh(bodyGeo, bodyMat, carPositions.length);
      const cabinMesh = new THREE.InstancedMesh(cabinGeo, cabinMat, carPositions.length);
      bodyMesh.castShadow = true;
      bodyMesh.receiveShadow = true;

      for (let i = 0; i < carPositions.length; i++) {
        const p = carPositions[i];
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, p.rotY, 0);
        if (p.isBus) {
          dummy.scale.set(1.25, 1.55, 1.85);
        } else {
          dummy.scale.set(0.95 + rng() * 0.14, 0.92 + rng() * 0.16, 0.92 + rng() * 0.18);
        }
        dummy.updateMatrix();
        bodyMesh.setMatrixAt(i, dummy.matrix);
        cabinMesh.setMatrixAt(i, dummy.matrix);
        col.set(p.color);
        bodyMesh.setColorAt(i, col);
      }
      bodyMesh.instanceMatrix.needsUpdate = true;
      cabinMesh.instanceMatrix.needsUpdate = true;
      if (bodyMesh.instanceColor) bodyMesh.instanceColor.needsUpdate = true;
      g.add(bodyMesh, cabinMesh);
    }

    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  /**
   * Eras 2–4: KSC Perimeter Security Fences, 2 Security Gatehouses with Striped Barrier Arms,
   * and 32 High-Mast Sodium/LED Industrial Floodlight Towers (returns exact StreetlightPoint[] for Radiance Map!).
   */
  function buildKscPerimeterFencesAndHighMasts(
    scope: DisposableScope,
    kits: SceneKits
  ): { group: THREE.Group; lamps: StreetlightPoint[] } {
    const g = new THREE.Group();
    const lamps: StreetlightPoint[] = [];
    const postMat = kits.materials.createResinMaterial({ color: '#6b747e', metalness: 0.65, roughness: 0.42 }, scope);
    const fenceMat = kits.materials.createResinMaterial(
      { color: '#8a949e', metalness: 0.5, roughness: 0.52, transparent: true, opacity: 0.45, side: THREE.DoubleSide },
      scope
    );
    const gateWhite = kits.materials.createResinMaterial({ color: '#edf0f4', roughness: 0.56 }, scope);
    const gateBlue = kits.materials.createResinMaterial({ color: '#183e7a', roughness: 0.5 }, scope);
    const gateRed = kits.materials.createResinMaterial({ color: '#d43828', roughness: 0.5 }, scope);
    const winGlow = kits.materials.createEmissiveMaterial('#ffdf9e', 2.2, scope);

    // 1. Octagonal Perimeter Security Fence ringing LC-39A Complex (radius ~7.2u)
    const fencePts: Array<[number, number]> = [];
    const segs = 16;
    for (let i = 0; i < segs; i++) {
      const ang = (i / segs) * Math.PI * 2;
      fencePts.push([LC39A_POS[0] + Math.cos(ang) * 7.4, LC39A_POS[1] + Math.sin(ang) * 6.8]);
    }
    for (let i = 0; i < segs; i++) {
      // Leave clean entrance gates for Crawlerway (West) and HIF Ramp (South)
      if (i === 4 || i === 8) continue;
      const [ax, az] = fencePts[i];
      const [bx, bz] = fencePts[(i + 1) % segs];
      const mx = (ax + bx) * 0.5;
      const mz = (az + bz) * 0.5;
      const my = canaveralTerrainHeight(mx, mz);
      if (my < 0.1) continue;
      const len = Math.hypot(bx - ax, bz - az);
      const panel = new THREE.Mesh(new THREE.BoxGeometry(len, 0.34, 0.03), fenceMat);
      panel.position.set(mx, my + 0.18, mz);
      panel.rotation.y = -Math.atan2(bz - az, bx - ax);
      g.add(panel);
    }

    // 2. Two NASA Security Checkpoint Gatehouses with Striped Barrier Arms on NASA Causeway
    for (const [gx, gz, rot] of [
      [-11.8, 2.6, 0],
      [7.8, 2.6, 0],
    ] as const) {
      const gy = Math.max(0.54, canaveralTerrainHeight(gx, gz));
      const gh = new THREE.Group();
      gh.position.set(gx, gy, gz);
      gh.rotation.y = rot;
      const booth = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.62, 0.62), gateWhite);
      booth.position.set(0, 0.31, -0.78);
      booth.castShadow = true;
      gh.add(booth);
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.1, 2.15), gateBlue);
      canopy.position.set(0, 0.88, 0);
      canopy.castShadow = true;
      gh.add(canopy);
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.22, 0.64), winGlow);
      win.position.set(0, 0.38, -0.78);
      gh.add(win);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 1.05), gateRed);
      arm.position.set(0.32, 0.32, 0.05);
      gh.add(arm);
      g.add(gh);
      lamps.push({ x: gx, z: gz, radius: 5.0, intensity: 0.95, color: '#ffcb74', minEra: 2 });
    }

    // 3. 32 High-Mast Sodium & Cool-LED Aerospace Floodlight Towers across Parking Lots, Wharf, OPF, LC-39A & LZ-1/2
    const mastSpecs: Array<[number, number, string, number]> = [
      // VAB / LCC Parking Lots & Apron (warm high-pressure sodium!)
      [-5.1, -7.4, '#ffbd64', 2], [-0.8, -7.2, '#ffbd64', 2], [-4.8, -4.6, '#ffbd64', 2], [-1.0, -4.6, '#ffbd64', 2],
      [-8.4, -7.2, '#ffbd64', 2], [-8.2, -3.9, '#ffbd64', 2], [-11.5, -6.5, '#ffbd64', 2], [-11.4, -3.8, '#ffbd64', 2],
      [-7.2, -13.4, '#ffca78', 2], [-2.8, -13.0, '#ffca78', 2],
      // Turn Basin Barge Wharf & Press Site
      [-4.2, -2.2, '#ffc46e', 2], [-4.2, 0.8, '#ffc46e', 2], [0.2, -2.0, '#ffc46e', 2], [2.4, -4.8, '#ffcf80', 2],
      [3.6, -2.0, '#ffcf80', 2],
      // Crawlerway & LC-39A Perimeter
      [2.5, -12.3, '#ffbe66', 2], [7.5, -12.1, '#ffbe66', 2], [11.2, -14.0, '#ffd490', 2], [11.6, -6.5, '#ffd490', 2],
      [21.2, -14.2, '#ffd490', 2], [21.6, -6.6, '#ffd490', 2], [16.4, -15.2, '#ffd490', 2], [16.5, -4.6, '#ffd490', 2],
      // OPF / SLF Apron (crisp cool-white metal-halide / LED, Era 3+)
      [-14.6, -9.8, '#d4e8ff', 3], [-12.0, -13.0, '#d4e8ff', 3], [-21.0, -9.4, '#d4e8ff', 3], [-24.5, -9.8, '#d4e8ff', 3],
      // SpaceX HIF, LZ-1 & LZ-2 Aprons (cool white LED, Era 3–4)
      [14.2, -1.6, '#d8eeff', 4], [18.6, -1.6, '#d8eeff', 4], [11.8, 12.6, '#d8eeff', 4], [18.2, 12.8, '#d8eeff', 4],
      [8.6, 8.2, '#d8eeff', 4],
    ];

    const poleGeo = new THREE.CylinderGeometry(0.032, 0.056, 2.35, 6);
    poleGeo.translate(0, 1.175, 0);
    scope.trackGeometry(poleGeo);
    const barGeo = new THREE.BoxGeometry(0.42, 0.09, 0.14);
    scope.trackGeometry(barGeo);
    const warmHeadMat = kits.materials.createEmissiveMaterial('#ffd082', 3.0, scope, true);
    const coolHeadMat = kits.materials.createEmissiveMaterial('#dceeff', 3.0, scope, true);

    const dummy = new THREE.Object3D();
    const poleMesh = new THREE.InstancedMesh(poleGeo, postMat, mastSpecs.length);
    const warmMasts = mastSpecs.filter((m) => m[2].startsWith('#ff'));
    const coolMasts = mastSpecs.filter((m) => !m[2].startsWith('#ff'));
    const warmBarMesh = new THREE.InstancedMesh(barGeo, warmHeadMat, Math.max(1, warmMasts.length));
    const coolBarMesh = new THREE.InstancedMesh(barGeo, coolHeadMat, Math.max(1, coolMasts.length));

    let wIdx = 0;
    let cIdx = 0;
    for (let i = 0; i < mastSpecs.length; i++) {
      const [mx, mz, color, minEra] = mastSpecs[i];
      const my = Math.max(0.52, canaveralTerrainHeight(mx, mz));
      dummy.position.set(mx, my, mz);
      dummy.rotation.set(0, (i * 0.7) % Math.PI, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poleMesh.setMatrixAt(i, dummy.matrix);

      dummy.position.set(mx, my + 2.36, mz);
      dummy.updateMatrix();
      if (color.startsWith('#ff')) {
        warmBarMesh.setMatrixAt(wIdx++, dummy.matrix);
      } else {
        coolBarMesh.setMatrixAt(cIdx++, dummy.matrix);
      }

      lamps.push({
        x: mx,
        z: mz,
        radius: 3.8,
        intensity: 0.72,
        color,
        minEra,
      });
    }
    poleMesh.instanceMatrix.needsUpdate = true;
    warmBarMesh.instanceMatrix.needsUpdate = true;
    coolBarMesh.instanceMatrix.needsUpdate = true;
    g.add(poleMesh, warmBarMesh, coolBarMesh);

    scope.trackObject(g, { trackMaterials: true });
    return { group: g, lamps };
  }

  /**
   * Era-Gated Concrete Aerospace Apron Plazas from CANAVERAL_POLYGONS (`minEra: 1..4`):
   * Keeps 1868 100% pure wild Florida dunes while crisply paving LC-39A, VAB campus, OPFs & LZ-1/LZ-2 as eras unlock!
   */
  function buildEraConcreteAprons(
    scope: DisposableScope,
    kits: SceneKits,
    targetMinEra: number
  ): THREE.Group {
    const g = new THREE.Group();
    const apronColor =
      targetMinEra === 1 ? '#8f8c83' : targetMinEra === 2 ? '#8d9196' : targetMinEra === 3 ? '#989ca2' : '#7f868e';
    const apronMat = kits.materials.createSurfaceMaterial(
      'limestone',
      { color: apronColor, roughness: 0.88, repeat: [4, 4], creviceStrength: 0.16, dryBrushStrength: 0.08 },
      scope
    );

    for (const poly of CANAVERAL_POLYGONS) {
      if (poly.kind !== 'plaza') continue;
      if ((poly.minEra ?? 0) !== targetMinEra) continue;
      // Skip duplicate hero circular LZ-1/LZ-2 polygons (replaced by crisp painted landing pad discs!)
      if (poly.name === 'Landing Zone 1' || poly.name === 'Landing Zone 2') continue;
      if (poly.pts.length < 3) continue;

      const contour = poly.pts.map(([x, z]) => new THREE.Vector2(x, z));
      const faces = THREE.ShapeUtils.triangulateShape(contour, []);
      if (faces.length === 0) continue;

      const positions = new Float32Array(poly.pts.length * 3);
      const normals = new Float32Array(poly.pts.length * 3);
      const uvs = new Float32Array(poly.pts.length * 2);
      for (let i = 0; i < poly.pts.length; i++) {
        const [px, pz] = poly.pts[i];
        const py = Math.max(0.52, canaveralTerrainHeight(px, pz)) + 0.042;
        positions[i * 3] = px;
        positions[i * 3 + 1] = py;
        positions[i * 3 + 2] = pz;
        normals[i * 3] = 0;
        normals[i * 3 + 1] = 1;
        normals[i * 3 + 2] = 0;
        uvs[i * 2] = px * 0.28;
        uvs[i * 2 + 1] = pz * 0.28;
      }
      const indices: number[] = [];
      for (const [a, b, c] of faces) {
        indices.push(a, c, b);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      scope.trackGeometry(geo);
      const mesh = new THREE.Mesh(geo, apronMat);
      mesh.receiveShadow = true;
      mesh.renderOrder = 1;
      g.add(mesh);
    }

    return g;
  }

  /** Era 4 (2026): Adjacent Circular LZ-2 Landing Pad + Second Staggered Falcon-Style Booster (matches cape_2026_lc39a_lz1.jpg!) */
  function buildLz2AndSideBooster(scope: DisposableScope, kits: SceneKits): THREE.Group {
    const g = new THREE.Group();
    const padTex = createLandingPadTexture('lz2', scope);
    const padTopMat = kits.materials.createResinMaterial({ color: '#ffffff', roughness: 0.78 }, scope);
    padTopMat.map = padTex;
    const concMat = kits.materials.createSurfaceMaterial('limestone', { color: '#8f949b' }, scope);

    const padDisc = new THREE.Mesh(
      new THREE.CylinderGeometry(2.55, 2.8, 0.22, 32),
      [concMat, padTopMat, concMat]
    );
    padDisc.position.y = 0.11;
    padDisc.receiveShadow = true;
    g.add(padDisc);

    // 8 perimeter marker beacons
    const markerMat = kits.materials.createEmissiveMaterial('#cbefff', 1.25, scope, false);
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      const lens = new THREE.Mesh(new THREE.SphereGeometry(0.055, 6, 6), markerMat);
      lens.position.set(Math.cos(ang) * 2.68, 0.24, Math.sin(ang) * 2.68);
      g.add(lens);
    }

    // Second Falcon-Heavy-style reusable side booster descending in tandem with LZ-1!
    const booster = new THREE.Group();
    booster.scale.setScalar(1.04);
    booster.position.y = 0.64;
    g.add(booster);
    lz2BoosterGroup = booster;

    const sootWhite = kits.materials.createResinMaterial({ color: '#e6eaef', roughness: 0.48, metalness: 0.14 }, scope);
    const carbonMat = kits.materials.createResinMaterial({ color: '#1b2028', roughness: 0.56, metalness: 0.42 }, scope);
    const titaniumMat = kits.materials.createResinMaterial({ color: '#5b6570', metalness: 0.78, roughness: 0.34 }, scope);

    const stageBody = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.27, 3.6, 14), sootWhite);
    stageBody.position.y = 2.08;
    stageBody.castShadow = true;
    booster.add(stageBody);
    const sootBand = new THREE.Mesh(new THREE.CylinderGeometry(0.272, 0.275, 1.05, 14), carbonMat);
    sootBand.position.y = 0.82;
    booster.add(sootBand);
    const noseCap = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.68, 14), carbonMat);
    noseCap.position.y = 4.22;
    booster.add(noseCap);

    lz2BoosterLegs = [];
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const mount = new THREE.Group();
      mount.rotation.y = ang;
      mount.position.y = 0.34;
      booster.add(mount);

      const pivot = new THREE.Group();
      pivot.position.set(0.27, 0, 0);
      pivot.rotation.z = -2.16;
      mount.add(pivot);

      const legBlade = new THREE.Mesh(new THREE.BoxGeometry(0.075, 1.24, 0.16), carbonMat);
      legBlade.position.y = 0.62;
      legBlade.castShadow = true;
      pivot.add(legBlade);
      const footPad = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.07, 0.22), titaniumMat);
      footPad.position.set(0.04, 1.24, 0);
      pivot.add(footPad);
      lz2BoosterLegs.push({ pivot, angle: ang });
    }

    const bPlume = new THREE.Group();
    bPlume.position.y = 0.04;
    bPlume.visible = false;
    booster.add(bPlume);
    lz2PlumeGroup = bPlume;

    const cMat = kits.materials.createEmissiveMaterial('#fff0ba', 3.2, scope, false);
    const oMat = kits.materials.createEmissiveMaterial('#ff9628', 2.6, scope, false);
    oMat.transparent = true;
    oMat.opacity = 0.82;
    lz2CoreMat = cMat;
    lz2OuterMat = oMat;

    const cTip = new THREE.Mesh(new THREE.ConeGeometry(0.16, 1.65, 10), cMat);
    cTip.rotation.x = Math.PI;
    cTip.position.y = -0.88;
    bPlume.add(cTip);
    const oTip = new THREE.Mesh(new THREE.ConeGeometry(0.32, 2.05, 12), oMat);
    oTip.rotation.x = Math.PI;
    oTip.position.y = -1.08;
    bPlume.add(oTip);

    scope.trackObject(g, { trackMaterials: true });
    return g;
  }

  // ==========================================================================
  // Main Initialization
  // ==========================================================================

  function init(scope: DisposableScope, kits: SceneKits): void {
    kitsRef = kits;

    // 1. Seamless Florida Barrier Dunes & KSC Spaceport Terrain Disc (R = 42 plinth / R = 88 horizon)
    terrainHandle = kits.terrain.createSeamlessTerrain(
      {
        outerRadius: OUTER_RADIUS,
        plinthRadius: PLINTH_RADIUS,
        radialRings: 112,
        angularSegments: 160,
        heightFn: canaveralTerrainHeight,
        biomeFn: canaveralBiomeWeights,
        palette: {
          grass: '#263d21',
          rock: '#706e66',
          sand: '#bda884',
          roadEarly: '#7d7362',
          roadModern: '#b5afa2',
          plaza: '#7e838a',
          soilStrata: '#464139',
        },
      },
      scope
    );
    rootGroup.add(terrainHandle.group);

    // 2. Crisp Deep Reflective Sapphire-Navy Banana River Lagoon, Turn Basin, Barge Canal & Atlantic Ocean!
    waterHandle = kits.terrain.createMiniatureWater(
      {
        outerRadius: OUTER_RADIUS,
        plinthRadius: PLINTH_RADIUS,
        waterLevel: 0.0,
        heightFn: canaveralTerrainHeight,
        shallowColor: '#0c3b54',
        deepColor: '#041226',
        foamColor: '#b5c8d8',
      },
      scope
    );
    rootGroup.add(waterHandle.mesh);

    // 3. REAL-OSM KSC & CAPE CANAVERAL FACILITY CAMPUS, ROAD NETWORK & COASTAL HAMMOCK PARKS (RealCityKit)
    const heroBuildingNames = new Set([
      'Vehicle Assembly Building',
      'Launch Control Center',
      'Cape Canaveral Lighthouse',
      'Cape Canaveral Lighthouse Museum',
      'Launch Pad 39A',
      'LC-39A Fixed Service Structure (FSS)',
      'LC-39A Integration Tower 1',
      'SpaceX LC-39A Horizontal Integration Facility',
      'Orbiter Processing Facility',
      'Kennedy Space Center Press Site',
      'NASA KSC Countdown Clock',
    ]);
    const buildingExcludeZones: ExcludeZone[] = [
      { x: ANCHOR_X, z: ANCHOR_Z, radius: 2.5 },
      { x: VAB_POS[0], z: VAB_POS[1], radius: 4.0 },
      { x: VAB_POS[0] - 2.6, z: VAB_POS[1], radius: 1.8 },
      { x: LCC_POS[0], z: LCC_POS[1], radius: 2.3 },
      { x: -3.02, z: -9.88, radius: 1.5 },
      { x: -13.08, z: -11.26, radius: 2.0 }, // Hero OPF 1/2/3 complex
      { x: PRESS_SITE_POS[0], z: PRESS_SITE_POS[1], radius: 1.6 },
      { x: CLOCK_POS[0], z: CLOCK_POS[1], radius: 1.1 },
      { x: LC39A_POS[0], z: LC39A_POS[1], radius: 4.5 },
      { x: 21.77, z: -10.27, radius: 1.4 },
      { x: HIF_POS[0], z: HIF_POS[1], radius: 2.5 },
      { x: ARTEMIS_POS[0], z: ARTEMIS_POS[1], radius: 3.4 },
      { x: LZ1_POS[0], z: LZ1_POS[1], radius: 3.9 },
      { x: LZ2_POS[0], z: LZ2_POS[1], radius: 2.7 },
    ];
    const filteredFootprints = CANAVERAL_FOOTPRINTS.filter((fp) => {
      if (fp.name && heroBuildingNames.has(fp.name)) return false;
      // Guarantee every OSM building sits cleanly on dry ground (never inside Turn Basin or ocean!)
      if (canaveralTerrainHeight(fp.cx, fp.cz) < 0.14) return false;
      return true;
    });
    cityDistrict = buildRealCityDistrict(scope, kits, filteredFootprints, {
      heightFn: (x, z) => Math.max(0.52, canaveralTerrainHeight(x, z)),
      excludeZones: buildingExcludeZones,
      heightScale: 1.18,
      minHeight: 0.46,
      maxHeight: 5.6,
      baseSink: 0.45,
      storefrontGlow: false,
      rooftopDetails: true,
      waterTowerChance: 0.0,
      windowEmissiveIntensity: 1.48,
      castShadow: true,
      seed: 1969,
    });
    rootGroup.add(cityDistrict.group);

    // Real-OSM Road Network: NASA Causeway, Saturn Causeway, Kennedy Pkwy, Cape Rd / ICBM Corridor,
    // Lighthouse Rd, Crawlerway VAB loops, NASA Railroad, curb streetlamps & continuous 68-vehicle fleet!
    const roadExcludeZones: ExcludeZone[] = [
      { x: VAB_POS[0], z: VAB_POS[1], radius: 3.2 },
      { x: LC39A_POS[0], z: LC39A_POS[1], radius: 3.4 },
      { x: LZ1_POS[0], z: LZ1_POS[1], radius: 2.9 },
      { x: LZ2_POS[0], z: LZ2_POS[1], radius: 2.1 },
      { x: ANCHOR_X, z: ANCHOR_Z, radius: 2.1 },
    ];
    const filteredRoads = CANAVERAL_ROADS.filter((seg) => {
      if (seg.name === 'Shuttle Landing Facility Runway 15/33') return false;
      if (seg.name === 'Crawlerway (North Lane)' || seg.name === 'Crawlerway (South Lane)') return false;
      if (seg.kind === 'highway' && seg.pts[0][0] < -22.5 && seg.pts[0][1] < -2.0) return false;
      return true;
    });
    roadNetwork = buildRealRoadNetwork(scope, kits, filteredRoads, {
      heightFn: (x, z) => Math.max(0.52, canaveralTerrainHeight(x, z)),
      excludeZones: roadExcludeZones,
      widthScale: 0.94,
      sidewalkExtra: 0.14,
      lampSpacing: 5.4,
      lampColor: '#ffd498',
      lampRadius: 3.3,
      lampIntensity: 0.64,
      trafficCount: 68,
      minTrafficEra: 1.5,
      vehiclePalette: [
        '#eef2f6', '#d4dce6', '#c83e32', '#265896',
        '#e4b448', '#427284', '#505b68', '#d8d2c2',
      ],
      yOffset: 0.052,
      seed: 1969,
    });
    rootGroup.add(roadNetwork.group);

    // Real-OSM Florida Coastal Hammock Parks + Smooth-Normal Nocturnal Trees
    const parkPolygons = CANAVERAL_POLYGONS.filter((p) => p.kind === 'park');
    const extraHammockTrees: Array<{ x: number; z: number; scale?: number; colorHex?: string }> = [];
    const rngHam = createRng(28524);
    const hamPalette = ['#1c341b', '#264222', '#182e18', '#2e4b27', '#213a1f'];
    for (let i = 0; i < 120; i++) {
      const tx = -32.0 + rngHam() * 54.0;
      const tz = -30.0 + rngHam() * 54.0;
      const ty = canaveralTerrainHeight(tx, tz);
      if (ty < 0.36 || tx > atlanticCoastX(tz) - 2.6) continue;
      if (Math.hypot(tx - ANCHOR_X, tz - ANCHOR_Z) < 4.5) continue;
      if (Math.hypot(tx - VAB_POS[0], tz - VAB_POS[1]) < 6.5) continue;
      if (Math.hypot(tx - LC39A_POS[0], tz - LC39A_POS[1]) < 7.8) continue;
      if (Math.hypot(tx - LZ1_POS[0], tz - LZ1_POS[1]) < 5.8) continue;
      if (Math.hypot(tx - LZ2_POS[0], tz - LZ2_POS[1]) < 4.2) continue;
      if (Math.hypot(tx - HIF_POS[0], tz - HIF_POS[1]) < 4.5) continue;
      if (Math.hypot(tx - ARTEMIS_POS[0], tz - ARTEMIS_POS[1]) < 4.8) continue;
      if (tx > -14.5 && tx < 4.5 && tz > -16.5 && tz < 3.5) continue; // Keep VAB/OPF/Parking/Turn Basin open
      if (distToSegment2D(tx, tz, SLF_START[0], SLF_START[1], SLF_END[0], SLF_END[1]).dist < 4.2) continue;
      if (distToSegment2D(tx, tz, VAB_POS[0] + 2.0, VAB_POS[1], LC39A_POS[0] - 2.0, LC39A_POS[1]).dist < 3.2) continue;
      extraHammockTrees.push({
        x: tx,
        z: tz,
        scale: 0.72 + rngHam() * 0.62,
        colorHex: hamPalette[Math.floor(rngHam() * hamPalette.length)],
      });
    }
    waterAndParks = buildRealWaterAndParks(scope, kits, parkPolygons, {
      heightFn: canaveralTerrainHeight,
      excludeZones: [
        ...buildingExcludeZones,
        { x: -3.0, z: -6.0, radius: 3.4 },
        { x: -6.8, z: -5.4, radius: 2.8 },
        { x: -10.2, z: -5.2, radius: 2.5 },
        { x: 2.0, z: -4.8, radius: 2.2 },
      ],
      waterLevel: 0.0,
      parkTreeDensity: 1.5,
      maxParkTrees: 240,
      treePalette: hamPalette,
      parkColor: '#253b22',
      buildBulkheads: false,
      parkLampSpacing: 999,
      extraTrees: extraHammockTrees,
      seed: 1868,
    });
    rootGroup.add(waterAndParks.group);

    // 4. PERMANENT PHYSICAL ANCHOR: 1868 Cape Canaveral Striped Cast-Iron Lighthouse
    // NEVER moves, scales down, or disappears across ALL 5 eras (1868–2026)!
    const anchorGroup = new THREE.Group();
    anchorGroup.name = 'PermanentAnchor_1868Lighthouse';
    rootGroup.add(anchorGroup);

    const lighthouse = build1868Lighthouse(scope, kits);
    lighthouse.position.set(ANCHOR_X, ANCHOR_GROUND_Y - 0.04, ANCHOR_Z);
    anchorGroup.add(lighthouse);

    // Historic 1888 Red-Brick Oil House & Domed Rainwater Cistern right beside the Lighthouse (cape_1868_lighthouse.jpg!)
    const oilHouse = buildLighthouseOilHouseAndCistern(scope, kits);
    oilHouse.position.set(ANCHOR_X - 1.65, canaveralTerrainHeight(ANCHOR_X - 1.65, ANCHOR_Z - 0.55) - 0.04, ANCHOR_Z - 0.55);
    oilHouse.rotation.y = 0.32;
    anchorGroup.add(oilHouse);

    // White Picket Compound Fence & Coastal Dune Boardwalk framing the 1868 Lighthouse
    const lhFence = build1868LighthouseFenceAndBoardwalk(scope, kits);
    lhFence.position.set(ANCHOR_X, ANCHOR_GROUND_Y - 0.02, ANCHOR_Z);
    anchorGroup.add(lhFence);

    // Lush Instanced Florida Barrier-Island Scrub (Saw Palmetto thickets, sea-grape, canal cordgrass & Atlantic sea-oats!)
    const floridaScrub = buildFloridaBarrierScrub(scope, kits);
    anchorGroup.add(floridaScrub);

    // Permanent coastal Sabal cabbage palms framing the Lighthouse headland & beach dunes (cape_1868_lighthouse.jpg!)
    const anchorPalmCoords: Array<[number, number, number]> = [
      [ANCHOR_X - 2.6, ANCHOR_Z + 1.8, 3.0],
      [ANCHOR_X + 2.3, ANCHOR_Z + 2.4, 2.7],
      [ANCHOR_X - 1.9, ANCHOR_Z - 2.7, 2.9],
      [ANCHOR_X + 2.4, ANCHOR_Z - 2.1, 2.6],
      [ANCHOR_X - 4.2, ANCHOR_Z + 4.0, 3.1],
      [ANCHOR_X + 0.8, ANCHOR_Z + 4.8, 2.7],
      [ANCHOR_X - 5.6, ANCHOR_Z + 0.8, 2.8],
      [ANCHOR_X - 3.2, ANCHOR_Z + 7.2, 2.6],
      [23.2, 16.5, 2.8],
      [23.6, 5.2, 2.9],
      [23.8, -1.8, 2.7],
      [-21.2, 6.2, 2.9],
      [-21.8, 16.4, 2.8],
    ];
    anchorPalmCoords.forEach(([px, pz, ph], idx) => {
      const py = canaveralTerrainHeight(px, pz);
      if (py > 0.25) {
        const palm = kits.arch.createFlockedResinTree(
          { isPalm: true, height: ph, canopyRadius: 1.42, foliageColor: '#35562e', seed: 1868 + idx * 31 },
          scope
        );
        palm.position.set(px, py - 0.05, pz);
        anchorGroup.add(palm);
        permanentPalms.push(palm);
      }
    });

    const rngTuft = createRng(186899);
    for (let i = 0; i < 24; i++) {
      const ang = (i / 24) * Math.PI * 2 + rngTuft() * 0.2;
      const rad = 2.6 + rngTuft() * 4.8;
      const tx = ANCHOR_X + Math.cos(ang) * rad;
      const tz = ANCHOR_Z + Math.sin(ang) * rad;
      const ty = canaveralTerrainHeight(tx, tz);
      if (ty > 0.35) {
        const tuft = createSeaOatTuft(18680 + i, scope, kits);
        tuft.position.set(tx, ty - 0.02, tz);
        anchorGroup.add(tuft);
      }
    }

    // Create 5 era layer groups (persistent multi-era structures register startEra..endEra in sharedEraGroup!)
    for (let e = 0; e < 5; e++) {
      const eg = new THREE.Group();
      eg.name = `Era_${e}`;
      rootGroup.add(eg);
      eraGroups.push(eg);
    }

    const sharedEraGroup = new THREE.Group();
    sharedEraGroup.name = 'PersistentMultiEraStructures';
    rootGroup.add(sharedEraGroup);

    // Era-Gated Concrete Aerospace Apron Plazas from Real OSM CANAVERAL_POLYGONS (Zero concrete in 1868!)
    for (const minEra of [1, 2, 3, 4]) {
      const apronGroup = buildEraConcreteAprons(scope, kits, minEra);
      sharedEraGroup.add(apronGroup);
      registerStructure(apronGroup, minEra, 4);
    }

    // ------------------------------------------------------------------------
    // ERA 0 (1868): Barrier Dunes, Keeper's Cottages, Citrus Groves, Piers & Schooners
    // ------------------------------------------------------------------------
    const e0 = eraGroups[0];

    const keeperCottage = kits.arch.createColonialHouse(
      {
        width: 2.3,
        depth: 2.8,
        height: 1.85,
        roofStyle: 'gable',
        wallSurface: 'clapboard',
        wallColor: '#e7decb',
        roofColor: '#5c4334',
        hasChimney: true,
        hasDormers: true,
        seed: 18681,
      },
      scope
    );
    keeperCottage.position.set(-17.2, canaveralTerrainHeight(-17.2, 10.6) - 0.04, 10.6);
    keeperCottage.rotation.y = 0.42;
    e0.add(keeperCottage);
    registerStructure(keeperCottage, 0, 0);

    const assistCottage = kits.arch.createColonialHouse(
      {
        width: 1.85,
        depth: 2.2,
        height: 1.5,
        roofStyle: 'gable',
        wallSurface: 'clapboard',
        wallColor: '#d9ceb6',
        roofColor: '#4c3b30',
        hasChimney: true,
        hasDormers: false,
        seed: 18682,
      },
      scope
    );
    assistCottage.position.set(-16.6, canaveralTerrainHeight(-16.6, 14.8) - 0.04, 14.8);
    assistCottage.rotation.y = 0.72;
    e0.add(assistCottage);
    registerStructure(assistCottage, 0, 0);

    // Rustic Lagoon Boathouse & Timber Dock jutting west into Banana River Lagoon
    const boathouse = kits.arch.createColonialHouse(
      {
        width: 1.5,
        depth: 2.0,
        height: 1.15,
        roofStyle: 'gable',
        wallSurface: 'timber_plank',
        wallColor: '#8d6c4c',
        roofColor: '#4a3a2d',
        hasChimney: false,
        hasDormers: false,
        seed: 18683,
      },
      scope
    );
    boathouse.position.set(-22.2, canaveralTerrainHeight(-22.2, 12.2) - 0.04, 12.2);
    boathouse.rotation.y = -Math.PI / 2;
    e0.add(boathouse);
    registerStructure(boathouse, 0, 0);

    const lagoonPier = kits.arch.createWoodenPier(4.2, 1.15, scope);
    lagoonPier.position.set(-24.8, 0.0, 12.2);
    lagoonPier.rotation.y = Math.PI * 0.5;
    e0.add(lagoonPier);
    registerStructure(lagoonPier, 0, 0);

    // Rustic Atlantic Wooden Ocean Pier extending east into Atlantic surf!
    const oceanPier = kits.arch.createWoodenPier(5.6, 1.45, scope);
    oceanPier.position.set(atlanticCoastX(11.5) - 0.5, 0.0, 11.5);
    oceanPier.rotation.y = Math.PI * 0.5;
    e0.add(oceanPier);
    registerStructure(oceanPier, 0, 0);

    // Wild Barrier Peninsula Sabal Palms & Indian River Citrus Groves (cleared in later eras for spaceport!)
    const wildPalms: Array<[number, number, number]> = [
      [-18.2, 2.5, 2.9],
      [-15.8, -5.8, 3.1],
      [-6.2, -10.5, 3.0],
      [-1.2, -7.8, 2.7],
      [4.2, -9.2, 2.9],
      [10.8, -8.6, 2.8],
      [16.0, -9.8, 2.6],
      [17.4, -1.6, 3.0],
      [14.8, 12.8, 2.8],
      [11.2, 7.8, 2.7],
      [6.4, 4.5, 3.0],
      [2.8, -1.8, 2.7],
      [8.6, 17.2, 2.8],
      [18.8, -14.8, 2.9],
    ];
    wildPalms.forEach(([px, pz, ph], idx) => {
      const py = canaveralTerrainHeight(px, pz);
      if (py > 0.25) {
        const p = kits.arch.createFlockedResinTree(
          { isPalm: true, height: ph, canopyRadius: 1.4, foliageColor: '#3b5c34', seed: 1870 + idx * 19 },
          scope
        );
        p.position.set(px, py - 0.04, pz);
        e0.add(p);
        registerStructure(p, 0, 0);
      }
    });

    const citrusCoords: Array<[number, number]> = [
      [-19.2, 8.4],
      [-20.6, 6.4],
      [-18.6, 4.8],
      [-21.0, 3.2],
      [-19.4, 1.2],
      [-21.2, -0.4],
    ];
    citrusCoords.forEach(([cx, cz], idx) => {
      const ct = createCitrusTree(186800 + idx * 17, scope, kits);
      ct.position.set(cx, canaveralTerrainHeight(cx, cz) - 0.04, cz);
      e0.add(ct);
      registerStructure(ct, 0, 0);
    });

    // Era 0 Micro-life: 2 Atlantic Coastal Sailing Schooners + 1 Banana River Lagoon Rowing Skiff
    for (let i = 0; i < 2; i++) {
      const ship = kits.arch.createMiniatureVehicle('sailing_ship', i === 0 ? '#6e492f' : '#583d2c', scope);
      ship.scale.setScalar(1.22);
      const bx = 33.2 + i * 3.2;
      const bz = -6.0 + i * 13.5;
      ship.position.set(bx, 0.04, bz);
      e0.add(ship);
      schooners.push({ obj: ship, baseX: bx, baseZ: bz, phase: i * 2.4, speed: 0.22 + i * 0.05 });
    }

    const skiff = new THREE.Group();
    const skiffWood = kits.materials.createSurfaceMaterial('timber_plank', { color: '#7a5738' }, scope);
    const skiffHull = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.16, 1.15), skiffWood);
    skiffHull.position.y = 0.08;
    skiff.add(skiffHull);
    const skiffLamp = new THREE.Mesh(
      new THREE.SphereGeometry(0.065, 6, 6),
      kits.materials.createEmissiveMaterial('#ffbe64', 3.0, scope)
    );
    skiffLamp.position.set(0, 0.24, 0.45);
    skiff.add(skiffLamp);
    scope.trackObject(skiff, { trackMaterials: true });
    e0.add(skiff);
    lagoonSkiff = skiff;

    // ------------------------------------------------------------------------
    // PERSISTENT ERA 1..4: Concrete Barge-Canal Bridges spanning deep sapphire Canal cleanly!
    // ------------------------------------------------------------------------
    const causewayBridge = kits.arch.createBridgeSpan(
      {
        style: 'overpass',
        length: 5.6,
        width: 1.55,
        deckHeight: 0.62,
        color: '#bfb8aa',
      },
      scope
    );
    causewayBridge.position.set(bargeCanalCenterX(2.6), 0.0, 2.6);
    sharedEraGroup.add(causewayBridge);
    registerStructure(causewayBridge, 1, 4);

    const coastalBridge = kits.arch.createBridgeSpan(
      {
        style: 'overpass',
        length: 5.6,
        width: 1.35,
        deckHeight: 0.6,
        color: '#b8b2a4',
      },
      scope
    );
    coastalBridge.position.set(bargeCanalCenterX(14.3), 0.0, 14.3);
    sharedEraGroup.add(coastalBridge);
    registerStructure(coastalBridge, 1, 4);

    // ------------------------------------------------------------------------
    // ERA 1 (1950): Cold War Proving Ground, Quonsets, Blockhouse, Radars, Pad 3 & Bumper 8
    // ------------------------------------------------------------------------
    const e1 = eraGroups[1];

    // Pad 3 Early Steel Gantry + Photo-Matched Bumper 8 Rocket (July 24, 1950)
    const pad3Apron = new THREE.Mesh(
      new THREE.CylinderGeometry(3.3, 3.6, 0.22, 12),
      kits.materials.createSurfaceMaterial('limestone', { color: '#9c988f' }, scope)
    );
    pad3Apron.position.set(LC39A_POS[0], canaveralTerrainHeight(LC39A_POS[0], LC39A_POS[1]) + 0.08, LC39A_POS[1]);
    pad3Apron.receiveShadow = true;
    scope.trackObject(pad3Apron, { trackMaterials: true });
    e1.add(pad3Apron);
    registerStructure(pad3Apron, 1, 1);

    const pad3Y = canaveralTerrainHeight(LC39A_POS[0], LC39A_POS[1]) + 0.18;
    const pad3Gantry = buildPad3RedWhiteGantry(scope, kits);
    pad3Gantry.position.set(LC39A_POS[0] - 1.55, pad3Y, LC39A_POS[1] - 0.35);
    e1.add(pad3Gantry);
    registerStructure(pad3Gantry, 1, 1);

    const bumper8 = createBumper8Rocket(scope, kits);
    bumper8.position.set(LC39A_POS[0] + 0.35, pad3Y, LC39A_POS[1] + 0.25);
    e1.add(bumper8);
    registerStructure(bumper8, 1, 1);

    // Newsreel & Tracking Camera Crew on the Bumper 8 Firing Line (matches cape_1950_bumper8.jpg!)
    const camCrew = build1950CameraCrew(scope, kits);
    const camX = LC39A_POS[0] - 2.4;
    const camZ = LC39A_POS[1] + 4.4;
    camCrew.position.set(camX, canaveralTerrainHeight(camX, camZ) - 0.02, camZ);
    camCrew.rotation.y = 0.25;
    e1.add(camCrew);
    registerStructure(camCrew, 1, 1);

    // Parked Olive-Drab LOX Tanker Trailer + Frosted Supply Hose beside Pad 3
    const loxTanker = buildLoxTankerTrailer(scope, kits);
    loxTanker.position.set(
      LC39A_POS[0] - 2.4,
      canaveralTerrainHeight(LC39A_POS[0] - 2.4, LC39A_POS[1] + 2.6) - 0.02,
      LC39A_POS[1] + 2.6
    );
    loxTanker.rotation.y = 0.45;
    e1.add(loxTanker);
    registerStructure(loxTanker, 1, 1);

    // Wheeled Olive-Drab SCR-584 Mobile Tracking Radar Van + White Askania Optical Dome on Coastal Dune
    const scr584Van = buildScr584RadarVan(scope, kits);
    scr584Van.position.set(19.6, canaveralTerrainHeight(19.6, 3.2) - 0.04, 3.2);
    scr584Van.rotation.y = 0.55;
    e1.add(scr584Van);
    registerStructure(scr584Van, 1, 1);

    const askaniaDome = buildAskaniaOpticalDome(scope, kits);
    askaniaDome.position.set(21.6, canaveralTerrainHeight(21.6, 4.8) - 0.04, 4.8);
    askaniaDome.rotation.y = -0.35;
    e1.add(askaniaDome);
    registerStructure(askaniaDome, 1, 1);

    // Crisp tungsten floodlights around Pad 3
    for (const [fx, fz] of [
      [LC39A_POS[0] - 2.6, LC39A_POS[1] + 2.2],
      [LC39A_POS[0] + 2.4, LC39A_POS[1] + 2.2],
      [LC39A_POS[0] + 2.2, LC39A_POS[1] - 2.4],
    ]) {
      const lamp = kits.arch.createStreetLamp('highway_cobra', scope);
      lamp.position.set(fx, canaveralTerrainHeight(fx, fz), fz);
      lamp.lookAt(LC39A_POS[0], pad3Y + 2.5, LC39A_POS[1]);
      e1.add(lamp);
      registerStructure(lamp, 1, 1);
    }

    // Reinforced Concrete Launch Blockhouse with Sandbags
    const blockhouse = createLaunchBlockhouse(scope, kits);
    blockhouse.position.set(10.4, canaveralTerrainHeight(10.4, -5.2) - 0.04, -5.2);
    e1.add(blockhouse);
    registerStructure(blockhouse, 1, 1);

    // 4 Curved Corrugated Quonset Huts (Cold War barracks & instrumentation)
    const quonsetCoords: Array<[number, number, number]> = [
      [7.4, -13.8, 0.2],
      [4.2, -12.6, 0.25],
      [-10.6, 7.2, 1.4],
      [-7.8, 6.2, 1.35],
    ];
    quonsetCoords.forEach(([qx, qz, qRot]) => {
      const qh = createQuonsetHut(scope, kits);
      qh.position.set(qx, canaveralTerrainHeight(qx, qz) - 0.04, qz);
      qh.rotation.y = qRot;
      e1.add(qh);
      registerStructure(qh, 1, 1);
    });

    // 2 Rotating Atlantic Telemetry Radar Towers
    for (const [rx, rz] of [
      [LZ1_POS[0], LZ1_POS[1]],
      [-16.4, -6.4],
    ]) {
      const radar = createTelemetryRadarTower(scope, kits);
      radar.position.set(rx, canaveralTerrainHeight(rx, rz) - 0.04, rz);
      e1.add(radar);
      registerStructure(radar, 1, 1);
    }

    // Era 1 Micro-life: 2 Cold War Military Trucks driving Cape Road / NASA Causeway
    for (let i = 0; i < 2; i++) {
      const truck = kits.arch.createMiniatureVehicle('model_t', '#4d5d42', scope);
      truck.scale.setScalar(1.15);
      e1.add(truck);
      milTrucks.push({ obj: truck, offset: i * 0.5, speed: 0.085 });
    }

    // ------------------------------------------------------------------------
    // PERSISTENT ERA 2..4: Full Real-Photo KSC Industrial Campus (VAB, LCC, Turn Basin Barge,
    // 260-Car Packed Parking Lots, Perimeter Fences & 32 High-Mast Lights, LC-39A, Crawlerway, Press Site & Clock!)
    // ------------------------------------------------------------------------
    const vab = buildVabComplex(scope, kits);
    vab.position.set(VAB_POS[0], canaveralTerrainHeight(VAB_POS[0], VAB_POS[1]) - 0.04, VAB_POS[1]);
    sharedEraGroup.add(vab);
    registerStructure(vab, 2, 4);

    const lc39aBaseY = canaveralTerrainHeight(LC39A_POS[0], LC39A_POS[1]);
    const lc39aPad = buildLc39aPadBase(scope, kits);
    lc39aPad.position.set(LC39A_POS[0], lc39aBaseY - 0.02, LC39A_POS[1]);
    sharedEraGroup.add(lc39aPad);
    registerStructure(lc39aPad, 2, 4);

    // Dual-Lane Crushed Alabama River-Rock Crawlerway with Grassy Median Strip & Drainage Ditches
    const crawlerway = buildDualLaneCrawlerway(scope, kits);
    sharedEraGroup.add(crawlerway);
    registerStructure(crawlerway, 2, 4);

    // Sculpted VAB Turn Basin Concrete Barge Wharf + Moored NASA Pegasus / Poseidon Stage Barge & Tugboat!
    const turnBasinWharf = buildTurnBasinWharfAndBarge(scope, kits);
    sharedEraGroup.add(turnBasinWharf);
    registerStructure(turnBasinWharf, 2, 4);

    // Huge Striped Concrete NASA Employee Parking Aprons packed with ~260 Colorful Cars & Crew Buses!
    const parkingLots = buildKscParkingLotsAndCars(scope, kits);
    sharedEraGroup.add(parkingLots);
    registerStructure(parkingLots, 2, 4);

    // Perimeter Security Fences, 2 NASA Security Gatehouses & 32 High-Mast Sodium/LED Floodlight Towers!
    const perimeterAndMasts = buildKscPerimeterFencesAndHighMasts(scope, kits);
    sharedEraGroup.add(perimeterAndMasts.group);
    registerStructure(perimeterAndMasts.group, 2, 4);

    // Illuminated KSC Press Site Grandstand + 4 TV Broadcast Vans overlooking the Turn Basin (Eras 2–4!)
    const pressStand = buildPressGrandstand(scope, kits);
    pressStand.position.set(PRESS_SITE_POS[0], canaveralTerrainHeight(PRESS_SITE_POS[0], PRESS_SITE_POS[1]) - 0.04, PRESS_SITE_POS[1]);
    pressStand.rotation.y = 0.55;
    sharedEraGroup.add(pressStand);
    registerStructure(pressStand, 2, 4);

    // ------------------------------------------------------------------------
    // ERA 2 (1969): Apollo 11 Saturn V, Crimson LUT + Yellow Hammerhead Crane & ML Pedestal, Crawler!
    // ------------------------------------------------------------------------
    const e2 = eraGroups[2];

    const saturnDeckY = lc39aBaseY + 0.76;
    const crimsonLut = kits.arch.createAerospaceGantry(
      { height: 10.6, baseWidth: 1.85, style: 'red_umbilical', color: '#c43b28', armCount: 6 },
      scope
    );
    crimsonLut.position.set(LC39A_POS[0] - 1.95, saturnDeckY, LC39A_POS[1] - 0.15);
    e2.add(crimsonLut);
    registerStructure(crimsonLut, 2, 2);

    const apolloExtras = buildApolloLutExtras(scope, kits);
    apolloExtras.position.set(LC39A_POS[0], saturnDeckY, LC39A_POS[1]);
    e2.add(apolloExtras);
    registerStructure(apolloExtras, 2, 2);

    const saturnV = buildSaturnVRocket(scope, kits);
    saturnV.position.set(LC39A_POS[0] + 0.25, saturnDeckY, LC39A_POS[1]);
    e2.add(saturnV);
    saturnVGroup = saturnV;
    saturnPoseY = saturnDeckY;
    registerStructure(saturnV, 2, 2);

    // Dynamic Molten-Gold Saturn V Ignition Bounce Light + Upper Rocket/LUT Launch Floodlight!
    const launchLight = new THREE.PointLight('#ff9e34', 28.0, 62, 1.18);
    launchLight.position.set(LC39A_POS[0] + 0.25, saturnDeckY + 2.4, LC39A_POS[1] + 0.8);
    e2.add(launchLight);
    saturnLaunchLight = launchLight;

    // Dedicated warm NASA xenon pad spotlight illuminating the upper white Saturn V, crimson LUT & yellow crane!
    const saturnTowerSpot = new THREE.PointLight('#ffe0a8', 8.5, 24, 1.3);
    saturnTowerSpot.position.set(LC39A_POS[0] + 1.2, saturnDeckY + 7.2, LC39A_POS[1] + 4.4);
    e2.add(saturnTowerSpot);
    saturnTowerSpotLight = saturnTowerSpot;

    const trenchGlowPool = kits.arch.createLightPool(13.5, '#ffaa38', 0.84, scope);
    trenchGlowPool.position.set(LC39A_POS[0], lc39aBaseY + 0.16, LC39A_POS[1]);
    saturnTrenchGlowMat = trenchGlowPool.material as THREE.MeshBasicMaterial;
    e2.add(trenchGlowPool);

    // Dramatic molten orange-amber & white-gold blast tongues roaring cleanly out BOTH N & S flame-trench exits!
    const trenchOuterFlareGeo = new THREE.ConeGeometry(2.15, 7.6, 24, 4, true);
    trenchOuterFlareGeo.translate(0, -3.8, 0);
    trenchOuterFlareGeo.rotateX(-Math.PI / 2);
    scope.trackGeometry(trenchOuterFlareGeo);

    const trenchCoreFlareGeo = new THREE.ConeGeometry(1.22, 5.2, 20, 3, true);
    trenchCoreFlareGeo.translate(0, -2.6, 0);
    trenchCoreFlareGeo.rotateX(-Math.PI / 2);
    scope.trackGeometry(trenchCoreFlareGeo);

    const trenchOuterFlareMat = createVolumetricBeamMaterial('#ff8c1e', 0.65, scope);
    const trenchCoreFlareMat = createVolumetricBeamMaterial('#ffea9e', 0.78, scope);
    saturnTrenchFlareMats.push(trenchOuterFlareMat, trenchCoreFlareMat);

    for (const side of [-1, 1]) {
      const exitPool = kits.arch.createLightPool(9.2, '#ff9228', 0.74, scope);
      exitPool.position.set(LC39A_POS[0], lc39aBaseY + 0.16, LC39A_POS[1] + side * 4.2);
      saturnTrenchExitPools.push(exitPool.material as THREE.MeshBasicMaterial);
      e2.add(exitPool);

      const outerFlare = new THREE.Mesh(trenchOuterFlareGeo, trenchOuterFlareMat);
      outerFlare.position.set(LC39A_POS[0] + 0.1, lc39aBaseY + 0.56, LC39A_POS[1] + side * 1.0);
      outerFlare.rotation.y = side > 0 ? 0 : Math.PI;
      outerFlare.rotation.x = -0.11;
      outerFlare.renderOrder = 6;
      e2.add(outerFlare);

      const coreFlare = new THREE.Mesh(trenchCoreFlareGeo, trenchCoreFlareMat);
      coreFlare.position.set(LC39A_POS[0] + 0.1, lc39aBaseY + 0.58, LC39A_POS[1] + side * 0.85);
      coreFlare.rotation.y = side > 0 ? 0 : Math.PI;
      coreFlare.rotation.x = -0.09;
      coreFlare.renderOrder = 6;
      e2.add(coreFlare);
    }

    // 40 Rich Soft-Feathered Billboard Sprite Steam Billows roaring out BOTH N & S trench mouths (matches cape_1969_saturnv_launch.jpg!)
    const smokeTex = kits.textures.getSmokePuffTexture();
    const rngSteam = createRng(19690716);
    for (let i = 0; i < 40; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const spreadX = (rngSteam() - 0.5) * 0.95;
      const mat = new THREE.SpriteMaterial({
        map: smokeTex,
        color: '#ffe0a2',
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
      });
      scope.trackMaterial(mat);
      const puff = new THREE.Sprite(mat);
      const baseScale = (1.15 + rngSteam() * 0.85) * 1.48;
      const phase = i / 40;
      const speed = 2.6 + rngSteam() * 2.1;
      const dirZ = side * (1.0 + rngSteam() * 0.45);
      const initDist = phase * speed * 1.75;
      const initRise = phase * phase * 2.95 + 0.35 + Math.sin(phase * Math.PI) * 0.75;
      const initSc = baseScale * (0.92 + phase * 1.88);
      puff.position.set(
        LC39A_POS[0] + spreadX * (0.85 + initDist * 0.65),
        saturnDeckY - 0.15 + initRise,
        LC39A_POS[1] + dirZ * (1.45 + initDist)
      );
      puff.scale.set(initSc * 1.38, initSc * 0.98, 1.0);
      puff.renderOrder = 5;
      e2.add(puff);
      saturnSteamPuffs.push({
        mesh: puff,
        mat,
        dirX: spreadX,
        dirZ,
        speed,
        phase,
        baseScale,
      });
    }

    // Heavy Tracked Crawler-Transporter crawling along the straight white-limestone Crawlerway
    const crawler = buildCrawlerTransporter(scope, kits);
    crawler.position.set(4.5, canaveralTerrainHeight(4.5, -10.6), -10.6);
    e2.add(crawler);
    crawlerGroup = crawler;
    registerStructure(crawler, 2, 2);

    // Properly-Scaled SLC-13 Coastal Telemetry & Tracking Station (compact geodesic radome + equipment blockhouse + dishes, Eras 2–3)
    const radomeGroup = new THREE.Group();
    const radConcMat = kits.materials.createSurfaceMaterial('limestone', { color: '#8f9296', roughness: 0.86 }, scope);
    const radSteelMat = kits.materials.createResinMaterial({ color: '#454e58', metalness: 0.58, roughness: 0.46 }, scope);
    const radDomeMat = kits.materials.createResinMaterial({ color: '#dce2e8', roughness: 0.68, flatShading: true }, scope);
    const radWinMat = kits.materials.createEmissiveMaterial('#ffd588', 2.0, scope);
    const radWarnMat = kits.materials.createEmissiveMaterial('#ff4538', 3.0, scope);

    // Low armored telemetry instrumentation shelter
    const radShelter = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.92, 1.7), radConcMat);
    radShelter.position.set(-0.4, 0.46, 0);
    radShelter.castShadow = true;
    radShelter.receiveShadow = true;
    radomeGroup.add(radShelter);
    const radWin = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.24, 0.08), radWinMat);
    radWin.position.set(-0.4, 0.62, 0.87);
    radomeGroup.add(radWin);

    // Compact scaled geodesic telemetry radome (r = 0.64) atop concrete pedestal
    const radPed = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.64, 0.58, 10), radConcMat);
    radPed.position.set(1.25, 0.29, -0.15);
    radomeGroup.add(radPed);
    const radDome = new THREE.Mesh(new THREE.IcosahedronGeometry(0.64, 1), radDomeMat);
    radDome.position.set(1.25, 0.98, -0.15);
    radDome.castShadow = true;
    radomeGroup.add(radDome);
    const radCollar = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.04, 6, 14), radSteelMat);
    radCollar.rotation.x = Math.PI / 2;
    radCollar.position.set(1.25, 0.6, -0.15);
    radomeGroup.add(radCollar);

    // Telemetry mast + twin microwave dishes + aviation warning beacon
    const radMast = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.07, 2.2, 6), radSteelMat);
    radMast.position.set(-1.1, 1.5, -0.55);
    radomeGroup.add(radMast);
    const radBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.075, 6, 6), radWarnMat);
    radBeacon.position.set(-1.1, 2.66, -0.55);
    radomeGroup.add(radBeacon);
    radomeGroup.add(kits.arch.createContactShadow(3.6, 2.4, 0.52, scope));
    scope.trackObject(radomeGroup, { trackMaterials: true });
    radomeGroup.position.set(LZ1_POS[0], canaveralTerrainHeight(LZ1_POS[0], LZ1_POS[1]) - 0.04, LZ1_POS[1]);
    sharedEraGroup.add(radomeGroup);
    registerStructure(radomeGroup, 2, 3);

    // Offshore USNS Vanguard Telemetry Ship riding Atlantic waves cleanly outside curving Cape headland (Eras 2–3)
    const tShip = buildTrackingShip(scope, kits);
    tShip.position.set(33.4, 0.04, -3.5);
    sharedEraGroup.add(tShip);
    trackingShip = tShip;
    registerStructure(tShip, 2, 3);

    // Luminous Full Moon over the Eastern Atlantic Horizon (shared cleanly across Eras 2..4!)
    const moonGroup = new THREE.Group();
    moonGroup.position.set(36.0, 24.5, -26.0);
    const moonMat = kits.materials.createEmissiveMaterial('#fff2d2', 2.4, scope, false);
    const moonSphere = new THREE.Mesh(new THREE.SphereGeometry(2.35, 24, 18), moonMat);
    moonGroup.add(moonSphere);
    const moonHaloMat = new THREE.MeshBasicMaterial({
      map: kits.textures.getSparkleTexture(),
      color: '#ffdf9e',
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    scope.trackMaterial(moonHaloMat);
    const moonHalo = new THREE.Mesh(new THREE.PlaneGeometry(11.5, 11.5), moonHaloMat);
    moonGroup.add(moonHalo);
    scope.trackObject(moonGroup, { trackMaterials: true });
    sharedEraGroup.add(moonGroup);
    fullMoonGroup = moonGroup;
    fullMoonHaloMat = moonHaloMat;
    registerStructure(moonGroup, 2, 4);

    // ------------------------------------------------------------------------
    // PERSISTENT ERA 3..4: Real-OSM SLF Runway 15/33, Orbiter Tow-Way, OPF 1/2/3 & 290-ft Water Tower
    // ------------------------------------------------------------------------
    const slfRunway = buildShuttleRunway(scope, kits);
    slfRunway.position.set(SLF_CENTER[0], canaveralTerrainHeight(SLF_CENTER[0], SLF_CENTER[1]) + 0.02, SLF_CENTER[1]);
    slfRunway.rotation.y = SLF_YAW;
    sharedEraGroup.add(slfRunway);
    registerStructure(slfRunway, 3, 4);

    const orbiterTowWay = buildOrbiterTowWay(scope, kits);
    sharedEraGroup.add(orbiterTowWay);
    registerStructure(orbiterTowWay, 3, 4);

    // 3 Crisp White-and-Blue Shuttle Orbiter Processing Facilities (OPF 1/2/3) right on exact OSM footprint!
    const opfComplex = buildOpfComplex(scope, kits);
    opfComplex.position.set(-13.08, canaveralTerrainHeight(-13.08, -11.26) - 0.04, -11.26);
    opfComplex.rotation.y = 0.24;
    sharedEraGroup.add(opfComplex);
    registerStructure(opfComplex, 3, 4);

    const waterTower = buildSoundSuppressionWaterTower(scope, kits);
    const wtX = LC39A_POS[0] + 4.2;
    const wtZ = LC39A_POS[1] - 1.5;
    waterTower.position.set(wtX, canaveralTerrainHeight(wtX, wtZ) - 0.04, wtZ);
    sharedEraGroup.add(waterTower);
    registerStructure(waterTower, 3, 4);

    // ------------------------------------------------------------------------
    // PERSISTENT ERA 2..4: Iconic Glowing Red Press-Site Digital Countdown Clock overlooking Turn Basin!
    // ------------------------------------------------------------------------
    const clockGroup = new THREE.Group();
    const clockTex = createCountdownClockTexture(scope);
    const clockFaceMat = new THREE.MeshStandardMaterial({
      map: clockTex,
      emissive: new THREE.Color('#ffffff'),
      emissiveMap: clockTex,
      emissiveIntensity: 2.1,
      roughness: 0.3,
    });
    scope.trackMaterial(clockFaceMat);
    const clockFrameMat = kits.materials.createResinMaterial({ color: '#394048', metalness: 0.5, roughness: 0.5 }, scope);
    const clockHousing = new THREE.Mesh(new THREE.BoxGeometry(2.65, 1.24, 0.34), clockFrameMat);
    clockHousing.position.y = 1.65;
    clockHousing.castShadow = true;
    clockGroup.add(clockHousing);

    const clockScreen = new THREE.Mesh(new THREE.PlaneGeometry(2.42, 1.05), clockFaceMat);
    clockScreen.position.set(0, 1.65, 0.18);
    clockGroup.add(clockScreen);
    for (const sx of [-0.95, 0.95]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 1.15, 8), clockFrameMat);
      leg.position.set(sx, 0.56, 0);
      clockGroup.add(leg);
    }
    const clockLight = new THREE.PointLight('#ff402c', 2.6, 14, 1.6);
    clockLight.position.set(0, 1.5, 0.75);
    clockGroup.add(clockLight);
    countdownGlowLight = clockLight;

    clockGroup.add(kits.arch.createLightPool(2.8, '#ff4530', 0.32, scope));
    scope.trackObject(clockGroup, { trackMaterials: true });
    clockGroup.position.set(CLOCK_POS[0], canaveralTerrainHeight(CLOCK_POS[0], CLOCK_POS[1]) - 0.04, CLOCK_POS[1]);
    clockGroup.rotation.y = 0.34;
    sharedEraGroup.add(clockGroup);
    registerStructure(clockGroup, 2, 4);

    // ------------------------------------------------------------------------
    // ERA 3 (1981): Space Shuttle Columbia (WHITE ET!), Astrovan & Cathedral of Light
    // ------------------------------------------------------------------------
    const e3 = eraGroups[3];

    const shuttleStack = buildSpaceShuttleStack(scope, kits);
    shuttleStack.position.set(LC39A_POS[0] + 0.25, saturnDeckY, LC39A_POS[1]);
    e3.add(shuttleStack);
    registerStructure(shuttleStack, 3, 3);

    // Dramatic Crossed Xenon Volumetric Searchlights ("Cathedral of Light", matching cape_1981_sts1_columbia.jpg!)
    const cathedralGeo = new THREE.CylinderGeometry(0.22, 2.45, 23.0, 18, 1, true);
    cathedralGeo.rotateX(Math.PI);
    cathedralGeo.translate(0, 11.5, 0);
    scope.trackGeometry(cathedralGeo);

    const searchlightSpecs: Array<[number, number, number]> = [
      [LC39A_POS[0] - 4.4, LC39A_POS[1] + 2.8, -0.27],
      [LC39A_POS[0] + 4.4, LC39A_POS[1] + 2.6, 0.27],
      [LC39A_POS[0] - 3.8, LC39A_POS[1] - 3.6, -0.22],
      [LC39A_POS[0] + 3.8, LC39A_POS[1] - 3.4, 0.22],
    ];
    searchlightSpecs.forEach(([sx, sz, tiltZ], idx) => {
      const sy = canaveralTerrainHeight(sx, sz);
      const pivot = new THREE.Group();
      pivot.position.set(sx, sy + 0.25, sz);
      const smat = createVolumetricBeamMaterial('#cce6ff', 0.24, scope);
      searchlightMats.push(smat);
      const cone = new THREE.Mesh(cathedralGeo, smat);
      cone.renderOrder = 6;
      pivot.add(cone);
      const emitter = new THREE.Mesh(
        new THREE.SphereGeometry(0.18, 8, 8),
        kits.materials.createEmissiveMaterial('#e4f3ff', 3.4, scope, false)
      );
      pivot.add(emitter);
      e3.add(pivot);
      searchlightPivots.push({ pivot, baseRotZ: tiltZ, phase: idx * 1.45 });
    });

    // Drifting White Cryogenic LOX Vapor Plumes off Shuttle External Tank
    const loxGeo = new THREE.PlaneGeometry(1.3, 1.3);
    scope.trackGeometry(loxGeo);
    const rngLox = createRng(19810412);
    for (let i = 0; i < 10; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: smokeTex,
        color: '#e8f4ff',
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      scope.trackMaterial(mat);
      const m = new THREE.Mesh(loxGeo, mat);
      m.renderOrder = 5;
      e3.add(m);
      shuttleLoxPuffs.push({
        mesh: m,
        mat,
        dirX: 1.0 + rngLox() * 0.4,
        dirZ: -0.25 + rngLox() * 0.5,
        speed: 1.2 + rngLox() * 0.7,
        phase: i / 10,
        baseScale: 0.65 + rngLox() * 0.45,
      });
    }

    // Silver Crew Astrovan + 2 Flashing Escort Cruisers cruising NASA Causeway -> LC-39A
    const van = createAstrovan(scope, kits);
    const escortLead = kits.arch.createMiniatureVehicle('streamliner_car', '#1e3250', scope);
    const escortRear = kits.arch.createMiniatureVehicle('streamliner_car', '#1e3250', scope);
    e3.add(van, escortLead, escortRear);
    astrovanConvoy = [escortLead, van, escortRear];

    // ------------------------------------------------------------------------
    // ERA 4 (2026): Super-Heavy & Catch Tower, Artemis, Twin LZ-1 & LZ-2 Landings, HIF, Drone Ship & Orbital Arc
    // ------------------------------------------------------------------------
    const e4 = eraGroups[4];

    // Brushed-Stainless Super-Heavy + Starship & Mechanical Chopstick Catch Tower on LC-39A
    const starshipComplex = buildSuperHeavyStarship(scope, kits);
    starshipComplex.position.set(LC39A_POS[0] + 0.3, saturnDeckY, LC39A_POS[1]);
    e4.add(starshipComplex);
    registerStructure(starshipComplex, 4, 4);

    // Dedicated crisp cool-white pad floodlight highlighting the brushed-stainless Starship & Mechazilla arms!
    const starshipSpot = new THREE.PointLight('#c8e4ff', 7.0, 24, 1.3);
    starshipSpot.position.set(LC39A_POS[0] + 1.2, saturnDeckY + 6.6, LC39A_POS[1] + 4.4);
    e4.add(starshipSpot);
    starshipSpotLight = starshipSpot;

    // 4 Tall Perimeter Open-Lattice Steel Lightning Protection Towers (h=11.5) w/ Overhead Catenary Wires
    const lightning2026 = build2026LightningTowers(scope, kits);
    lightning2026.position.set(LC39A_POS[0], lc39aBaseY, LC39A_POS[1]);
    e4.add(lightning2026);
    registerStructure(lightning2026, 4, 4);

    // LC-39A Starship Cryogenic Vertical 8-Tank LOX/CH4 Farm behind Concrete Blast Wall
    const tankFarm = buildStarshipTankFarm(scope, kits);
    const tfX = LC39A_POS[0] - 4.4;
    const tfZ = LC39A_POS[1] - 4.4;
    tankFarm.position.set(tfX, canaveralTerrainHeight(tfX, tfZ) - 0.04, tfZ);
    tankFarm.rotation.y = 0.22;
    e4.add(tankFarm);
    registerStructure(tankFarm, 4, 4);

    // Floodlit Artemis SLS Lunar Pad (LC-39B Wing)
    const artemisPad = buildArtemisLunarPad(scope, kits);
    artemisPad.position.set(ARTEMIS_POS[0], canaveralTerrainHeight(ARTEMIS_POS[0], ARTEMIS_POS[1]) - 0.04, ARTEMIS_POS[1]);
    e4.add(artemisPad);
    registerStructure(artemisPad, 4, 4);

    // Front-Right Circular Landing Zone LZ-1 + Continuous Retro-Propulsive Booster Landing Loop!
    const lz1Complex = buildLz1AndBooster(scope, kits);
    lz1Complex.position.set(LZ1_POS[0], canaveralTerrainHeight(LZ1_POS[0], LZ1_POS[1]) - 0.02, LZ1_POS[1]);
    e4.add(lz1Complex);
    registerStructure(lz1Complex, 4, 4);

    // Adjacent Circular Landing Zone LZ-2 + Staggered Second Booster Touchdown (cape_2026_lc39a_lz1.jpg!)
    const lz2Complex = buildLz2AndSideBooster(scope, kits);
    lz2Complex.position.set(LZ2_POS[0], canaveralTerrainHeight(LZ2_POS[0], LZ2_POS[1]) - 0.02, LZ2_POS[1]);
    e4.add(lz2Complex);
    registerStructure(lz2Complex, 4, 4);

    // Long White-Corrugated SpaceX Horizontal Integration Facility (HIF) at EXACT OSM [16.38, -1.89] facing LC-39A Ramp!
    const hifHangar = buildSpaceXHifHangar(scope, kits);
    hifHangar.position.set(HIF_POS[0], canaveralTerrainHeight(HIF_POS[0], HIF_POS[1]) - 0.04, HIF_POS[1]);
    hifHangar.rotation.y = Math.PI * 0.5; // East integration doors face NORTH directly onto LC-39A pad ramp!
    e4.add(hifHangar);
    registerStructure(hifHangar, 4, 4);

    // Solar-Roofed Commercial Integration Hangar near SLF Tow-Way
    const hangarB = createSolarHangar(scope, kits);
    hangarB.position.set(-20.6, canaveralTerrainHeight(-20.6, -13.6) - 0.04, -13.6);
    hangarB.rotation.y = Math.PI * 0.5;
    e4.add(hangarB);
    registerStructure(hangarB, 4, 4);

    // Offshore Autonomous Recovery Drone-Ship Barge (high-contrast yellow X) bobbing cleanly offshore of Cape headland
    const droneShip = buildOffshoreDroneShip(scope, kits);
    droneShip.position.set(33.8, 0.04, 5.5);
    droneShip.rotation.y = -0.18;
    e4.add(droneShip);
    droneShipGroup = droneShip;
    registerStructure(droneShip, 4, 4);

    // 3 Sleek Electric Crew Shuttles cruising NASA Causeway -> HIF / LZ-1
    for (let i = 0; i < 3; i++) {
      const ev = kits.arch.createMiniatureVehicle('bus', '#eef4fa', scope);
      ev.scale.setScalar(0.85);
      e4.add(ev);
      evShuttles.push({ obj: ev, offset: i / 3, speed: 0.095 });
    }

    // Luminous Orbital Trajectory / Lunar Arc Constellation linking 1868 Lighthouse -> Moon!
    const arcCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(ANCHOR_X, ANCHOR_GROUND_Y + 7.2, ANCHOR_Z),
      new THREE.Vector3(-3.0, 15.0, 2.5),
      new THREE.Vector3(11.5, 20.2, -7.0),
      new THREE.Vector3(24.0, 23.6, -16.5),
      new THREE.Vector3(33.5, 24.4, -24.0),
    ]);
    const dronePoints: Array<{ x: number; y: number; z: number; colorHex?: string }> = [];
    const rngArc = createRng(20260704);
    for (let i = 0; i < 110; i++) {
      const u = i / 109;
      const pt = arcCurve.getPoint(u);
      const spread = (1.0 - Math.abs(u - 0.5) * 1.4) * 1.35 + 0.25;
      const colorHex =
        u < 0.28 ? '#ffd378' : u < 0.72 ? (i % 3 === 0 ? '#7aeaff' : '#fff0c4') : '#ffe8a8';
      dronePoints.push({
        x: pt.x + (rngArc() - 0.5) * spread,
        y: pt.y + (rngArc() - 0.5) * spread * 0.65,
        z: pt.z + (rngArc() - 0.5) * spread,
        colorHex,
      });
    }
    for (let k = 0; k < 28; k++) {
      const ang = (k / 28) * Math.PI * 2;
      dronePoints.push({
        x: 36.0 + Math.cos(ang) * 4.2,
        y: 24.5 + Math.sin(ang) * 1.6,
        z: -26.0 + Math.sin(ang) * 3.8,
        colorHex: k % 2 === 0 ? '#80ecff' : '#ffd985',
      });
    }
    orbitalConstellation = kits.arch.createDroneConstellation(dronePoints, scope);
    rootGroup.add(orbitalConstellation.group);

    // ------------------------------------------------------------------------
    // BAKED 2D STREETLIGHT & AEROSPACE FLOODLIGHT RADIANCE MAPS (RealCityKit)
    // Illuminates EVERY NASA parking apron, VAB/LCC wall, OPF, road, wharf & tree underside at 0 draw-call cost!
    // ------------------------------------------------------------------------
    const customHeroLamps: StreetlightPoint[] = [
      // Permanent 1868 Lighthouse golden beacon headland glow
      { x: ANCHOR_X, z: ANCHOR_Z, radius: 4.2, intensity: 0.78, color: '#ffcf84', minEra: 0 },
      // 1950 Pad 3 & Blockhouse tungsten floodlights
      { x: LC39A_POS[0], z: LC39A_POS[1], radius: 4.6, intensity: 0.78, color: '#ffe0a8', minEra: 1 },
      { x: 10.4, z: -5.2, radius: 3.4, intensity: 0.56, color: '#b4ffba', minEra: 1 },
      // 1969+ VAB South facade uplights, LCC firing rooms & Press Site Countdown Clock
      { x: VAB_POS[0], z: VAB_POS[1] + 2.8, radius: 4.8, intensity: 0.82, color: '#ffe4b8', minEra: 2 },
      { x: LCC_POS[0], z: LCC_POS[1] + 1.2, radius: 4.2, intensity: 0.74, color: '#ffe0ae', minEra: 2 },
      { x: CLOCK_POS[0], z: CLOCK_POS[1], radius: 3.6, intensity: 0.78, color: '#ff523c', minEra: 2 },
      { x: PRESS_SITE_POS[0], z: PRESS_SITE_POS[1], radius: 3.8, intensity: 0.68, color: '#ffdfaa', minEra: 2 },
      // 1981+ OPF 1/2/3 & SLF Tow-Way floodlights
      { x: -13.08, z: -11.26, radius: 4.2, intensity: 0.72, color: '#cfe6ff', minEra: 3 },
      // 2026 SpaceX HIF, Artemis, LZ-1 & LZ-2 perimeter floodlights
      { x: HIF_POS[0], z: HIF_POS[1], radius: 4.2, intensity: 0.7, color: '#d4ecff', minEra: 4 },
      { x: ARTEMIS_POS[0], z: ARTEMIS_POS[1], radius: 4.2, intensity: 0.76, color: '#ffe8b8', minEra: 4 },
      { x: LZ1_POS[0], z: LZ1_POS[1], radius: 4.0, intensity: 0.54, color: '#c4ecff', minEra: 4 },
      { x: LZ2_POS[0], z: LZ2_POS[1], radius: 3.4, intensity: 0.48, color: '#c4ecff', minEra: 4 },
    ];
    const allLampPoints: StreetlightPoint[] = [
      ...roadNetwork.lampPositions,
      ...perimeterAndMasts.lamps,
      ...cityDistrict.lampHintPositions,
      ...customHeroLamps,
    ];
    const worldBounds = { minX: -44, minZ: -44, maxX: 44, maxZ: 44 };
    radianceEarly = createStreetlightRadianceMap(scope, allLampPoints, worldBounds, {
      resolution: 512,
      defaultRadius: 3.4,
      compression: 0.62,
      maxEra: 1,
    });
    radianceSpaceport = createStreetlightRadianceMap(scope, allLampPoints, worldBounds, {
      resolution: 512,
      defaultRadius: 3.6,
      compression: 0.62,
      maxEra: 4,
    });
    radianceEarly.apply(kits, 0.24);

    // ------------------------------------------------------------------------
    // 3D Golden Scaffolding Rig + 2 Slewing Construction Cranes + Weather Particles
    // ------------------------------------------------------------------------
    const footprints: ScaffoldingFootprint[] = [
      { x: VAB_POS[0], y: canaveralTerrainHeight(VAB_POS[0], VAB_POS[1]), z: VAB_POS[1], width: 6.2, depth: 5.4, height: 8.6 },
      { x: LC39A_POS[0], y: lc39aBaseY, z: LC39A_POS[1], width: 4.8, depth: 4.8, height: 10.5 },
      { x: LZ1_POS[0], y: canaveralTerrainHeight(LZ1_POS[0], LZ1_POS[1]), z: LZ1_POS[1], width: 4.5, depth: 4.5, height: 4.2 },
      { x: HIF_POS[0], y: canaveralTerrainHeight(HIF_POS[0], HIF_POS[1]), z: HIF_POS[1], width: 3.6, depth: 6.5, height: 2.6 },
      { x: ARTEMIS_POS[0], y: canaveralTerrainHeight(ARTEMIS_POS[0], ARTEMIS_POS[1]), z: ARTEMIS_POS[1], width: 4.2, depth: 3.8, height: 7.5 },
      { x: -13.08, y: canaveralTerrainHeight(-13.08, -11.26), z: -11.26, width: 4.4, depth: 4.8, height: 2.2 },
      { x: PRESS_SITE_POS[0], y: canaveralTerrainHeight(PRESS_SITE_POS[0], PRESS_SITE_POS[1]), z: PRESS_SITE_POS[1], width: 3.2, depth: 4.8, height: 2.4 },
    ];
    scaffoldingRig = kits.arch.createInstancedScaffoldingRig(footprints, scope);
    rootGroup.add(scaffoldingRig.group);

    const craneA = kits.arch.createTowerCrane(10.8, 6.8, scope);
    craneA.group.position.set(VAB_POS[0] + 4.4, canaveralTerrainHeight(VAB_POS[0] + 4.4, VAB_POS[1] + 2.4), VAB_POS[1] + 2.4);
    rootGroup.add(craneA.group);

    const craneB = kits.arch.createTowerCrane(11.6, 6.2, scope);
    craneB.group.position.set(LC39A_POS[0] - 4.4, canaveralTerrainHeight(LC39A_POS[0] - 4.4, LC39A_POS[1] + 3.4), LC39A_POS[1] + 3.4);
    rootGroup.add(craneB.group);
    cranes = [craneA, craneB];

    weatherRig = kits.arch.createWeatherParticleRig(scope);
    rootGroup.add(weatherRig.group);

    // Collect every additive streetlamp/pad ground light-pool decal once so sunny Florida morning eras
    // (1868, 1950, 1969 Apollo 11) stay 100% crisp with ZERO yellow floor puddles (while keeping Saturn V flame trench fire blazing!)
    lightPoolRecords.length = 0;
    const poolTex = kits.textures.getLightPoolTexture();
    const seenPools = new Set<THREE.MeshBasicMaterial>();
    const excludedPools = new Set<THREE.MeshBasicMaterial>();
    if (saturnTrenchGlowMat) excludedPools.add(saturnTrenchGlowMat);
    for (const ep of saturnTrenchExitPools) excludedPools.add(ep);
    if (lighthouseSpotPool && lighthouseSpotPool.material instanceof THREE.MeshBasicMaterial) {
      excludedPools.add(lighthouseSpotPool.material);
    }
    rootGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshBasicMaterial) {
        if (
          obj.material.blending === THREE.AdditiveBlending &&
          obj.material.map === poolTex &&
          !excludedPools.has(obj.material) &&
          !seenPools.has(obj.material)
        ) {
          seenPools.add(obj.material);
          lightPoolRecords.push({ mat: obj.material, baseOpacity: obj.material.opacity });
        }
      }
    });
  }

  // ==========================================================================
  // Pure Deterministic Era & Transition Pose Evaluator (Safe for Split-Compare!)
  // ==========================================================================

  function evaluatePose(
    eraFloat: number,
    transitionPhase: EraTransitionPhase,
    overrides: StudioOverrides,
    revealRadius: number
  ): void {
    const clampedEra = clamp(eraFloat, 0, 4);

    // 1. Plinth vs Horizon Cinema mode & organic era paving evolution
    if (terrainHandle && waterHandle) {
      terrainHandle.setPlinthMode(overrides.plinthMode);
      waterHandle.setPlinthMix(overrides.plinthMode === 'plinth' ? 1.0 : 0.0);
      // Crushed-shell wild coast (0.0) -> white-limestone Crawlerway & aerospace pads (1.0)
      terrainHandle.setEraPaving(smoothstep(0.35, 1.85, clampedEra));
    }

    // 2. Compute era visibility weights (supports clean integer holds & smooth One-Day transitions)
    const fromEra = transitionPhase.fromEra;
    const toEra = transitionPhase.toEra;
    const inTrans = transitionPhase.inTransition;
    const dem = transitionPhase.demolishProgress;
    const bld = transitionPhase.buildProgress;

    eraTransitionWeights = [0, 0, 0, 0, 0];
    if (!inTrans) {
      eraTransitionWeights[Math.round(clampedEra)] = 1;
    } else {
      eraTransitionWeights[fromEra] = 1 - dem;
      eraTransitionWeights[toEra] = bld;
    }

    // Gate top-level era groups cleanly so Split-Screen Compare never leaks era micro-life!
    for (let e = 0; e < eraGroups.length; e++) {
      eraGroups[e].visible = eraTransitionWeights[e] > 0.005;
    }

    // 3. Radial Anchor-Outward Demolition + Floor-by-Floor Extrusion for every registered structure!
    for (let i = 0; i < structures.length; i++) {
      const s = structures[i];
      if (!inTrans) {
        const activeIdx = Math.round(clampedEra);
        const visible = activeIdx >= s.startEra && activeIdx <= s.endEra;
        s.obj.visible = visible;
        s.obj.scale.set(1, 1, 1);
        s.obj.position.y = s.baseY;
        continue;
      }

      const inFrom = fromEra >= s.startEra && fromEra <= s.endEra;
      const inTo = toEra >= s.startEra && toEra <= s.endEra;

      if (inFrom && inTo) {
        // Persistent landmark (e.g. VAB, LC-39A Pad, SLF Runway, Causeway Bridge): stays rock-solid!
        s.obj.visible = true;
        s.obj.scale.set(1, 1, 1);
        s.obj.position.y = s.baseY;
      } else if (inFrom && !inTo) {
        // Radial anchor-outward demolition wave!
        const delay = s.radialNorm * 0.35;
        const localDem = smootherstep(delay, Math.min(1, delay + 0.65), dem);
        const remain = 1.0 - localDem;
        s.obj.visible = remain > 0.02;
        s.obj.scale.set(1, Math.max(0.02, remain), 1);
        s.obj.position.y = s.baseY - localDem * 0.35;
      } else if (!inFrom && inTo) {
        // Staggered floor-by-floor rise behind the 3D golden scaffolding!
        const delay = s.radialNorm * 0.28;
        const localBld = smootherstep(delay, Math.min(1, delay + 0.72), bld);
        s.obj.visible = localBld > 0.02;
        s.obj.scale.set(1, Math.max(0.02, localBld), 1);
        s.obj.position.y = s.baseY - (1.0 - localBld) * 0.25;
      } else {
        s.obj.visible = false;
      }
    }
    if (saturnVGroup) {
      saturnPoseY = saturnVGroup.position.y;
    }

    // 4. Real-OSM District Buildings, Road Network, Parks & Baked 2D Streetlight Radiance Map!
    if (cityDistrict) {
      cityDistrict.evaluate(clampedEra, transitionPhase, [ANCHOR_X, ANCHOR_Z]);
    }
    if (roadNetwork) {
      roadNetwork.evaluate(clampedEra);
    }
    if (waterAndParks) {
      waterAndParks.evaluate(clampedEra);
    }

    // 5. 3D Golden Scaffolding Rig during One-Day transitions
    if (scaffoldingRig) {
      scaffoldingRig.update(
        inTrans ? transitionPhase.scaffoldProgress : 0,
        bld,
        inTrans ? 1.0 : 0.0
      );
    }

    // 6. Sync lighting, night-gated baked Streetlight Radiance Map & water horizon/sun/reflection state deterministically
    const light = getEraLightProfile(clampedEra, transitionPhase, overrides);
    currentNightFactor = light.nightFactor;

    const lightUpGain = inTrans ? transitionPhase.lightUpProgress : 1.0;
    const nightLampWeight = smoothstep(0.20, 0.56, light.nightFactor) * lightUpGain;
    if (kitsRef && radianceEarly && radianceSpaceport) {
      const targetKey: 'early' | 'spaceport' = clampedEra >= 1.5 ? 'spaceport' : 'early';
      const targetRad = targetKey === 'spaceport' ? radianceSpaceport : radianceEarly;
      const baseRad = targetKey === 'spaceport' ? 0.34 : 0.22;
      const radStrength = baseRad * nightLampWeight;
      // Always apply cleanly so live Split-Screen Compare & map switches never lose the active radiance map!
      targetRad.apply(kitsRef, radStrength);
    }

    // Scale additive pad/streetlamp ground light pools cleanly off in bright Florida daylight!
    const nightPoolScale = smoothstep(0.22, 0.54, light.nightFactor) * lightUpGain;
    for (let i = 0; i < lightPoolRecords.length; i++) {
      const rec = lightPoolRecords[i];
      rec.mat.opacity = rec.baseOpacity * nightPoolScale;
      rec.mat.visible = nightPoolScale > 0.005;
    }

    if (terrainHandle && waterHandle) {
      terrainHandle.setHorizonColor(light.skyHorizonColor);
      waterHandle.setHorizonColor(light.skyHorizonColor);
      waterHandle.setSun(light.sunDirection, light.sunColor, light.nightFactor);
      updateWaterReflections(clampedEra, light.nightFactor);
    }

    // 1868 Lighthouse Fresnel Beams & PointLight: cleanly dialed down when nightFactor < 0.35 so sunny 1969 morning
    // looks like a real NASA daylight photograph, while blazing heroically in 1981 blue-hour, 2026 twilight & spotlight prelude!
    const inSpotlightPrelude = revealRadius < 35;
    const revealBoost = inSpotlightPrelude ? 1.35 : 1.0;
    const beamNightVis = Math.max(smoothstep(0.24, 0.52, light.nightFactor), inSpotlightPrelude ? 1.0 : 0.0);
    if (lighthousePointLight) {
      lighthousePointLight.intensity = (0.22 + beamNightVis * 5.2) * revealBoost;
    }
    for (let i = 0; i < lighthouseBeamMats.length; i++) {
      lighthouseBeamMats[i].uniforms.uOpacity.value =
        (i === 0 ? 0.19 : 0.10) * beamNightVis * revealBoost;
    }
    if (lighthouseSpotPool) {
      const spMat = lighthouseSpotPool.material as THREE.MeshBasicMaterial;
      spMat.opacity = 0.42 * beamNightVis;
      lighthouseSpotPool.visible = beamNightVis > 0.005;
    }

    // Pad floodlights & Full Moon scale smoothly with nightFactor (keep sunny 1969 morning crisp blue sky & white VAB/Saturn V!)
    if (saturnTowerSpotLight) {
      saturnTowerSpotLight.intensity = 1.2 + 7.3 * smoothstep(0.22, 0.58, light.nightFactor);
    }
    if (starshipSpotLight) {
      starshipSpotLight.intensity = 1.8 + 5.2 * smoothstep(0.22, 0.54, light.nightFactor);
    }
    if (fullMoonGroup) {
      const moonNightVis = smoothstep(0.26, 0.52, light.nightFactor);
      fullMoonGroup.visible = fullMoonGroup.visible && moonNightVis > 0.02;
      if (fullMoonHaloMat) {
        fullMoonHaloMat.opacity = 0.42 * moonNightVis;
      }
    }

    // Era-accurate VAB South (+Z) facade texture switching (1969 clean ribbed -> 1981 Flag+Bicentennial Star -> 2026 Flag+Meatball)
    if (vabSouthMat && vabTex1969 && vabTex1981 && vabTex2026) {
      const targetEra = inTrans ? toEra : Math.round(clampedEra);
      const nextTex = targetEra <= 2 ? vabTex1969 : targetEra === 3 ? vabTex1981 : vabTex2026;
      if (vabSouthMat.map !== nextTex) {
        vabSouthMat.map = nextTex;
        vabSouthMat.needsUpdate = true;
      }
    }

    // Era 3 Cathedral of Light searchlights (cleanly faded out when nightFactor < 0.35; 100% crisp at 0.56 twilight!) & Press-Site Countdown Clock
    const e3W = eraTransitionWeights[3];
    const searchlightNightVis = smoothstep(0.26, 0.54, light.nightFactor);
    for (let i = 0; i < searchlightMats.length; i++) {
      searchlightMats[i].uniforms.uOpacity.value = 0.27 * e3W * searchlightNightVis;
    }
    if (countdownGlowLight) {
      const clockVis = Math.max(eraTransitionWeights[2], eraTransitionWeights[3], eraTransitionWeights[4]);
      countdownGlowLight.intensity = 2.8 * clockVis * (0.12 + 0.88 * smoothstep(0.22, 0.56, light.nightFactor));
    }

    // Era 4 Orbital Constellation visibility (deterministic for both live & Split-Screen Compare!)
    if (orbitalConstellation) {
      const cVis = clampedEra > 3.55 ? smoothstep(3.55, 3.92, clampedEra) : 0;
      orbitalConstellation.update(lastWallTime, cVis);
    }

    // Ensure Era 2 Saturn V ignition roar, vertical molten F-1 jet & flame-trench blast are blazing even in static frame 0 / Split-Compare!
    if (!inTrans && Math.round(clampedEra) === 2) {
      currentIgnitionIntensity = Math.max(currentIgnitionIntensity, 0.96);
      const satBaseY = canaveralTerrainHeight(LC39A_POS[0], LC39A_POS[1]) + 0.76;
      if (saturnVGroup) {
        saturnVGroup.position.set(LC39A_POS[0] + 0.25, satBaseY + 1.55, LC39A_POS[1]);
      }
      if (saturnPlumeGroup) {
        saturnPlumeGroup.visible = true;
        saturnPlumeGroup.scale.set(1.42, 1.85, 1.42);
      }
      if (saturnLaunchLight && saturnLaunchLight.intensity < 22) saturnLaunchLight.intensity = 30.0;
      for (let i = 0; i < saturnTrenchFlareMats.length; i++) {
        saturnTrenchFlareMats[i].uniforms.uOpacity.value = i === 0 ? 0.65 : 0.78;
      }
    }
  }

  /** Builds smooth, night-gated waterfront reflection ribbons for Banana River Lagoon, Turn Basin & Atlantic Ocean */
  function updateWaterReflections(eraFloat: number, nightFactor: number): void {
    if (!waterHandle) return;
    const lights: ReflectionLightSpec[] = [];
    const e = clamp(eraFloat, 0, 4);
    const nScale = smoothstep(0.22, 0.56, nightFactor) * 1.15;

    // 1. Eternal 1868 Lighthouse Golden Beacon & Sweeping Beam Glint (cleanly night-gated so sunny ocean stays crisp azure!)
    if (nScale > 0.01) {
      lights.push({
        position: new THREE.Vector3(ANCHOR_X, 7.6, ANCHOR_Z),
        color: new THREE.Color('#ffd075'),
        intensity: 1.55 * nScale,
      });
      lights.push({
        position: new THREE.Vector3(
          ANCHOR_X + Math.sin(currentLighthouseAzimuth) * 9.5,
          2.6,
          ANCHOR_Z + Math.cos(currentLighthouseAzimuth) * 9.5
        ),
        color: new THREE.Color('#ffe094'),
        intensity: 0.95 * nScale,
      });
    }

    // Smooth era weights so micro_evolve (2.0 -> 4.0) glides with ZERO reflection pops!
    const w0 = 1.0 - smoothstep(0.0, 0.85, Math.abs(e - 0.0));
    const w1 = 1.0 - smoothstep(0.0, 0.85, Math.abs(e - 1.0));
    const w2 = 1.0 - smoothstep(0.0, 0.85, Math.abs(e - 2.0));
    const w3 = 1.0 - smoothstep(0.0, 0.85, Math.abs(e - 3.0));
    const w4 = 1.0 - smoothstep(0.0, 0.85, Math.abs(e - 4.0));

    if (w0 > 0.02 && nScale > 0.01) {
      const m = w0 * nScale;
      lights.push(
        { position: new THREE.Vector3(-22.2, 2.2, 12.2), color: new THREE.Color('#ffb860'), intensity: 0.85 * m },
        { position: new THREE.Vector3(29.0, 1.8, 11.5), color: new THREE.Color('#ffbe64'), intensity: 1.1 * m },
        { position: new THREE.Vector3(-17.2, 1.8, 10.6), color: new THREE.Color('#ffb458'), intensity: 0.78 * m }
      );
    }
    if (w1 > 0.02 && nScale > 0.01) {
      const m = w1 * nScale;
      lights.push(
        { position: new THREE.Vector3(LC39A_POS[0], 6.4, LC39A_POS[1]), color: new THREE.Color('#ffde9e'), intensity: 1.35 * m },
        { position: new THREE.Vector3(LZ1_POS[0], 4.5, LZ1_POS[1]), color: new THREE.Color('#ff9d42'), intensity: 0.82 * m },
        { position: new THREE.Vector3(10.4, 2.8, -5.2), color: new THREE.Color('#9effa8'), intensity: 0.58 * m }
      );
    }
    if (w2 > 0.02) {
      // Saturn V molten-gold F-1 launch fire reflects across the water even in crisp sunny 1969 morning!
      const ign = (0.45 + currentIgnitionIntensity * 0.95) * w2;
      lights.push({
        position: new THREE.Vector3(LC39A_POS[0], 7.5, LC39A_POS[1]),
        color: new THREE.Color('#ffaa3c'),
        intensity: (0.62 + 0.58 * nScale) * ign,
      });
      if (nScale > 0.01) {
        const m = w2 * nScale;
        lights.push(
          { position: new THREE.Vector3(VAB_POS[0], 6.5, VAB_POS[1] + 2.8), color: new THREE.Color('#ffe0ae'), intensity: 0.95 * m },
          { position: new THREE.Vector3(CLOCK_POS[0], 2.4, CLOCK_POS[1]), color: new THREE.Color('#ff4834'), intensity: 1.15 * m },
          { position: new THREE.Vector3(36.0, 24.5, -26.0), color: new THREE.Color('#ffecc4'), intensity: 1.05 * m }
        );
      }
    }
    if (w3 > 0.02 && nScale > 0.01) {
      const m = w3 * nScale;
      lights.push(
        { position: new THREE.Vector3(CLOCK_POS[0], 2.4, CLOCK_POS[1]), color: new THREE.Color('#ff3e2a'), intensity: 1.55 * m },
        { position: new THREE.Vector3(LC39A_POS[0], 8.5, LC39A_POS[1]), color: new THREE.Color('#cfe6ff'), intensity: 1.15 * m },
        { position: new THREE.Vector3(VAB_POS[0], 6.5, VAB_POS[1] + 2.8), color: new THREE.Color('#dce9ff'), intensity: 0.85 * m },
        { position: new THREE.Vector3(36.0, 24.5, -26.0), color: new THREE.Color('#dce8ff'), intensity: 0.85 * m }
      );
    }
    if (w4 > 0.02) {
      const bGlow = (0.85 + currentBoosterGlow * 0.95) * w4;
      const m = w4 * nScale;
      lights.push(
        { position: new THREE.Vector3(LZ1_POS[0], 4.0, LZ1_POS[1]), color: new THREE.Color('#6eeeff'), intensity: 0.85 * bGlow * (0.45 + 0.55 * nScale) },
        { position: new THREE.Vector3(LZ1_POS[0], 3.2, LZ1_POS[1]), color: new THREE.Color('#ffaa46'), intensity: 0.85 * currentBoosterGlow * w4 }
      );
      if (m > 0.01) {
        lights.push(
          { position: new THREE.Vector3(LC39A_POS[0], 9.0, LC39A_POS[1]), color: new THREE.Color('#a4dcff'), intensity: 0.95 * m },
          { position: new THREE.Vector3(33.8, 1.5, 5.5), color: new THREE.Color('#5ce6ff'), intensity: 0.92 * m },
          { position: new THREE.Vector3(36.0, 24.5, -26.0), color: new THREE.Color('#ffe9b8'), intensity: 0.95 * m }
        );
      }
    }

    waterHandle.setReflectionLights(lights.slice(0, 12));
  }

  // ==========================================================================
  // Continuous Closed-Form Micro-Life Animations
  // ==========================================================================

  function evaluateMicroLife(
    wallTime: number,
    dt: number,
    eraFloat: number,
    overrides: StudioOverrides
  ): void {
    lastWallTime = wallTime;
    const clampedEra = clamp(eraFloat, 0, 4);
    const activeEraIdx = Math.round(clampedEra);

    // 1. Water ripples & continuous Real-OSM NASA campus traffic always breathe smoothly!
    if (waterHandle) {
      waterHandle.update(wallTime);
    }
    if (roadNetwork) {
      roadNetwork.updateTraffic(wallTime, clampedEra);
    }
    if (turnBasinBarge && clampedEra >= 1.5) {
      turnBasinBarge.position.y = 0.04 + Math.sin(wallTime * 1.3) * 0.025;
      turnBasinBarge.rotation.z = Math.sin(wallTime * 1.05) * 0.018;
    }

    // 2. Permanent 1868 Lighthouse: Rotating Golden Fresnel Beam + Palm Breeze across ALL 158 years!
    currentLighthouseAzimuth = wallTime * 0.52;
    if (lighthouseBeamPivot) {
      lighthouseBeamPivot.rotation.y = currentLighthouseAzimuth;
    }
    if (lighthouseSpotPool) {
      const sweepR = 8.6;
      const sx = ANCHOR_X + Math.sin(currentLighthouseAzimuth) * sweepR;
      const sz = ANCHOR_Z + Math.cos(currentLighthouseAzimuth) * sweepR;
      const sy = Math.max(0.08, canaveralTerrainHeight(sx, sz) + 0.08);
      lighthouseSpotPool.position.set(sx, sy, sz);
    }
    for (let i = 0; i < permanentPalms.length; i++) {
      permanentPalms[i].rotation.z = Math.sin(wallTime * 1.1 + i * 0.9) * 0.025;
      permanentPalms[i].rotation.x = Math.cos(wallTime * 0.85 + i * 1.3) * 0.018;
    }

    // 3. Construction Cranes during One-Day transitions
    const frac = clampedEra - Math.floor(clampedEra);
    const inTrans = frac > 0.005 && frac < 0.995;
    const craneActive = inTrans ? Math.sin(clamp((frac - 0.14) / 0.72, 0, 1) * Math.PI) : 0;
    for (let i = 0; i < cranes.length; i++) {
      cranes[i].update(wallTime + i * 2.1, craneActive);
    }

    // 4. Era 0 (1868): Sailing Schooners bobbing in Atlantic + Skiff gliding along SW Banana River Lagoon
    if (eraGroups[0]?.visible) {
      for (const s of schooners) {
        const zDrift = ((wallTime * s.speed + s.phase * 4.0) % 28.0) - 14.0;
        const xSway = Math.sin(wallTime * 0.4 + s.phase) * 0.75;
        s.obj.position.set(s.baseX + xSway, 0.05 + Math.sin(wallTime * 1.8 + s.phase) * 0.05, zDrift);
        s.obj.rotation.z = Math.sin(wallTime * 1.5 + s.phase) * 0.07;
        s.obj.rotation.x = Math.cos(wallTime * 1.2 + s.phase) * 0.04;
      }
      if (lagoonSkiff) {
        const kz = 14.0 + Math.sin(wallTime * 0.22) * 8.5;
        const kx = -28.5 + Math.cos(wallTime * 0.34) * 1.6;
        lagoonSkiff.position.set(kx, 0.04 + Math.sin(wallTime * 2.2) * 0.025, kz);
        lagoonSkiff.rotation.y = Math.cos(wallTime * 0.22) > 0 ? 0.15 : Math.PI - 0.15;
      }
    }

    // 5. Era 1 (1950): Spinning Radar Dishes, Military Trucks & Pulsing Amber Beacons
    if (eraGroups[1]?.visible) {
      for (let i = 0; i < radarDishes.length; i++) {
        radarDishes[i].rotation.y = wallTime * (0.9 + i * 0.35);
      }
      for (let i = 0; i < era1WarningMats.length; i++) {
        const pulse = 0.55 + 0.45 * Math.sin(wallTime * 4.2 + i * 1.7);
        era1WarningMats[i].emissiveIntensity = 1.6 + pulse * 2.4;
      }
      for (const t of milTrucks) {
        const u = (wallTime * t.speed + t.offset) % 1.0;
        const tx = lerp(-12.5, 16.0, u);
        const tz = 2.6;
        t.obj.position.set(tx, Math.max(0.66, canaveralTerrainHeight(tx, tz) + 0.05), tz);
        t.obj.rotation.y = Math.PI * 0.5;
      }
    }

    // 6. Press Grandstand camera flashes twinkle across Eras 2–4!
    if (clampedEra >= 1.7) {
      for (let i = 0; i < pressFlashMats.length; i++) {
        const flash = Math.pow(Math.max(0, Math.sin(wallTime * (7.3 + i * 2.1) + i * 4.2)), 18.0);
        pressFlashMats[i].emissiveIntensity = 0.1 + flash * 5.2;
      }
    }

    // 7. Era 2 (1969): Apollo 11 Cyclical Saturn V Ignition Sequence, Flame-Trench Steam & Crawler!
    currentIgnitionIntensity = 0;
    if (eraGroups[2]?.visible) {
      if (crawlerGroup) {
        const cu = 0.5 + 0.42 * Math.sin(wallTime * 0.12);
        const cx = lerp(VAB_POS[0] + 4.0, LC39A_POS[0] - 4.4, cu);
        const cz = lerp(VAB_POS[1], LC39A_POS[1], cu);
        crawlerGroup.position.set(cx, canaveralTerrainHeight(cx, cz) + 0.05, cz);
        crawlerGroup.rotation.y = Math.atan2(LC39A_POS[0] - VAB_POS[0], LC39A_POS[1] - VAB_POS[1]) - Math.PI / 2;
      }

      const period = 6.4;
      const shiftedT = wallTime + 2.35; // aligns wallTime=0 & t=22.4s squarely into dramatic clearing-the-pad liftoff roar!
      const cycleIdx = Math.floor(shiftedT / period);
      const cycU = (((shiftedT % period) + period) % period) / period;

      // Smooth C2 ramp in & out of Era 2 across eraFloat (eliminates 1-frame 79.13s flame cutoff pop!)
      const e2EnterRamp = smootherstep(1.78, 2.00, clampedEra);
      const e2ExitRamp = 1.0 - smootherstep(2.00, 2.22, clampedEra);
      const e2Steady = eraTransitionWeights[2] * e2EnterRamp * e2ExitRamp;
      const surgeWave = 0.5 + 0.5 * Math.sin((cycU - 0.1) * Math.PI * 2.0);
      const ign = (0.78 + 0.22 * surgeWave) * e2Steady;
      currentIgnitionIntensity = ign;

      if (activeEraIdx === 2 && !inTrans && cycU >= 0.34 && cycU < 0.44 && cycleIdx !== lastSaturnCycle) {
        lastSaturnCycle = cycleIdx;
        audioCueCb?.({ type: 'rocket_ignition', intensity: 1.0, year: 1969 });
      }

      // Dramatic heroic clearing-the-pad hover-climb (min +1.25u -> peak +2.85u) smoothly easing down as Era 2 exits!
      const liftoffRise =
        (1.25 + smootherstep(0.18, 0.52, cycU) * (1.0 - smootherstep(0.64, 0.94, cycU)) * 1.65) * e2Steady;
      const satBaseY = canaveralTerrainHeight(LC39A_POS[0], LC39A_POS[1]) + 0.76;
      if (saturnVGroup && e2Steady > 0.001) {
        const vib = Math.sin(wallTime * 48.0) * 0.032 * ign;
        saturnVGroup.position.set(LC39A_POS[0] + 0.25 + vib, saturnPoseY + liftoffRise, LC39A_POS[1]);
      }

      if (saturnPlumeGroup && saturnCoreMat && saturnOuterMat) {
        saturnPlumeGroup.visible = e2Steady > 0.01;
        const flicker = 0.93 + 0.16 * Math.sin(wallTime * 38.0) * Math.cos(wallTime * 23.0);
        const plumeEnvelope = Math.max(0.01, e2Steady);
        saturnPlumeGroup.scale.set(
          (1.12 + ign * 0.44) * flicker * plumeEnvelope,
          (1.15 + ign * 0.72 + liftoffRise * 0.42) * flicker * plumeEnvelope,
          (1.12 + ign * 0.44) * flicker * plumeEnvelope
        );
        saturnCoreMat.emissiveIntensity = (5.4 + ign * 1.4) * flicker * e2Steady;
        saturnCoreMat.opacity = clamp(e2Steady * 1.25, 0, 1);
        saturnOuterMat.emissiveIntensity = (4.4 + ign * 1.3) * flicker * e2Steady;
        saturnOuterMat.opacity = 0.88 * e2Steady;
        if (saturnPlumeHaloMat) {
          saturnPlumeHaloMat.uniforms.uOpacity.value = (0.44 + ign * 0.28) * e2Steady * flicker;
        }
      }

      if (saturnLaunchLight) {
        const flicker = 0.92 + 0.14 * Math.sin(wallTime * 31.0);
        saturnLaunchLight.intensity = (24.0 + ign * 14.0) * e2Steady * flicker;
        saturnLaunchLight.position.y = satBaseY + 2.1 + liftoffRise * 0.65;
      }
      if (saturnTrenchGlowMat) {
        saturnTrenchGlowMat.opacity = (0.68 + ign * 0.26) * e2Steady;
      }
      for (let i = 0; i < saturnTrenchExitPools.length; i++) {
        saturnTrenchExitPools[i].opacity = (0.58 + ign * 0.28) * e2Steady;
      }
      for (let i = 0; i < saturnTrenchFlareMats.length; i++) {
        const flareFlicker = 0.9 + 0.16 * Math.sin(wallTime * 33.0 + i * 1.7);
        saturnTrenchFlareMats[i].uniforms.uOpacity.value =
          (i === 0 ? 0.52 + ign * 0.24 : 0.62 + ign * 0.26) * e2Steady * flareFlicker;
      }

      const steamMaster = (0.88 + 0.18 * surgeWave) * e2Steady;
      for (const p of saturnSteamPuffs) {
        if (steamMaster < 0.02) {
          p.mesh.visible = false;
          continue;
        }
        p.mesh.visible = true;
        const age = (wallTime * 0.52 + p.phase) % 1.0;
        const dist = age * p.speed * (1.15 + ign * 0.72);
        const rise = age * age * 2.95 + 0.35 + Math.sin(age * Math.PI) * 0.75;
        p.mesh.position.set(
          LC39A_POS[0] + p.dirX * (0.85 + dist * 0.65),
          satBaseY - 0.15 + rise,
          LC39A_POS[1] + p.dirZ * (1.45 + dist)
        );
        const sc = p.baseScale * (0.92 + age * 1.88);
        p.mesh.scale.set(sc * 1.38, sc * 0.98, 1.0);
        p.mat.opacity = Math.sin(age * Math.PI) * steamMaster * 0.84;
        const warmCore = (1.0 - smoothstep(0.0, 0.58, age)) * ign;
        const steamDay = 1.0 - smoothstep(0.20, 0.55, currentNightFactor);
        // Huge sunlit white-cream steam clouds with blazing molten-gold inner core in sunny 9:32 AM 1969 morning!
        p.mat.color.setRGB(
          lerp(lerp(0.98, 1.0, steamDay), 1.0, warmCore),
          lerp(lerp(0.92, 0.98, steamDay), lerp(0.64, 0.72, steamDay), warmCore),
          lerp(lerp(0.84, 0.95, steamDay), lerp(0.22, 0.34, steamDay), warmCore)
        );
      }
    }

    // Offshore Tracking Ship gently riding Atlantic waves (Eras 2–3)
    if (trackingShip && trackingShip.visible) {
      trackingShip.position.y = 0.05 + Math.sin(wallTime * 1.5) * 0.05;
      trackingShip.position.z = -3.5 + Math.sin(wallTime * 0.16) * 4.5;
      trackingShip.rotation.z = Math.sin(wallTime * 1.2) * 0.04;
    }

    // Full Moon gentle halo alignment (Eras 2–4)
    if (fullMoonGroup && fullMoonGroup.visible) {
      fullMoonGroup.rotation.y = Math.sin(wallTime * 0.1) * 0.15;
    }

    // 8. Era 3 (1981): Space Shuttle Cathedral of Light, Chasing Runway Strobes, Astrovan & LOX Vapor
    if (eraGroups[3]?.visible) {
      for (const sp of searchlightPivots) {
        sp.pivot.rotation.z = sp.baseRotZ + Math.sin(wallTime * 0.55 + sp.phase) * 0.075;
        sp.pivot.rotation.x = Math.cos(wallTime * 0.42 + sp.phase) * 0.06;
      }

      // Silver Crew Astrovan + 2 escort cars cruising smoothly across NASA Causeway -> LC-39A!
      const convoyU = (wallTime * 0.065) % 1.0;
      const convoyOffsets = [0.04, 0.0, -0.04];
      for (let i = 0; i < astrovanConvoy.length; i++) {
        const u = (convoyU + convoyOffsets[i] + 1.0) % 1.0;
        const ax = lerp(-15.5, 16.5, u);
        const az = 2.6;
        astrovanConvoy[i].position.set(ax, Math.max(0.68, canaveralTerrainHeight(ax, az) + 0.05), az);
        astrovanConvoy[i].rotation.y = Math.PI * 0.5;
      }

      const ventY = canaveralTerrainHeight(LC39A_POS[0], LC39A_POS[1]) + 7.2;
      for (const lp of shuttleLoxPuffs) {
        const age = (wallTime * 0.34 + lp.phase) % 1.0;
        lp.mesh.visible = true;
        lp.mesh.position.set(
          LC39A_POS[0] + 0.3 + lp.dirX * age * 4.6,
          ventY + age * 1.65,
          LC39A_POS[1] + lp.dirZ * age * 2.4
        );
        const sc = lp.baseScale * (0.45 + age * 1.9);
        lp.mesh.scale.set(sc, sc, sc);
        lp.mat.opacity = Math.sin(age * Math.PI) * 0.42;
      }
    }

    // Chasing HDR Runway Approach Strobes (Eras 3–4!)
    if (runwayStrobeMats.length > 0 && clampedEra > 2.4) {
      const seq = (wallTime * 5.2) % runwayStrobeMats.length;
      for (let s = 0; s < runwayStrobeMats.length; s++) {
        const dist = Math.abs(seq - s);
        const bright = Math.exp(-dist * dist * 2.4);
        runwayStrobeMats[s].emissiveIntensity = 0.6 + bright * 4.2;
      }
    }

    // 9. Era 4 (2026): Silky Twin Simultaneous Retro-Propulsive Booster Vertical Landings (LZ-1 & LZ-2!), Drone Ship, EVs & Orbital Arc!
    currentBoosterGlow = 0;
    if (eraGroups[4]?.visible) {
      const bPeriod = 6.0;
      const bShifted = wallTime - 81.4;
      const bCycle = Math.floor(bShifted / bPeriod);
      const bu = (((bShifted % bPeriod) + bPeriod) % bPeriod) / bPeriod;
      const padTouchdownY = 0.72;

      let bAlt = padTouchdownY;
      let legDeploy = 1.0;
      let plumePower = 0.0;
      let tiltZ = 0.0;
      let bVis = true;

      if (inTrans) {
        bAlt = padTouchdownY;
        legDeploy = 1.0;
        plumePower = 0.0;
        tiltZ = 0.0;
        bVis = true;
      } else if (bu < 0.52) {
        const p = bu / 0.52;
        const remain = 1.0 - p;
        bAlt = padTouchdownY + Math.pow(remain, 2.05) * 16.5;
        legDeploy = smootherstep(0.32, 0.90, p);
        plumePower = (0.82 + 0.28 * Math.sin(p * Math.PI)) * (1.0 - smootherstep(0.93, 1.0, p));
        tiltZ = Math.sin(p * Math.PI * 1.5) * 0.09 * remain;
        if (activeEraIdx === 4 && p > 0.58 && p < 0.72 && bCycle !== lastBoosterCycle) {
          lastBoosterCycle = bCycle;
          audioCueCb?.({ type: 'rocket_ignition', intensity: 0.76, year: 2026 });
        }
      } else if (bu < 0.76) {
        bAlt = padTouchdownY;
        legDeploy = 1.0;
        plumePower = 0.0;
        tiltZ = 0.0;
      } else {
        const p = (bu - 0.76) / 0.24;
        bAlt = padTouchdownY + Math.pow(p, 2.15) * 24.5;
        legDeploy = 1.0 - smootherstep(0.0, 0.35, p);
        plumePower = smootherstep(0.0, 0.14, p) * (1.0 - smootherstep(0.84, 1.0, p)) * 0.95;
        bVis = p < 0.96;
      }

      currentBoosterGlow = plumePower;

      if (boosterGroup) {
        boosterGroup.visible = bVis;
        boosterGroup.position.y = bAlt;
        boosterGroup.rotation.z = tiltZ;
      }

      const legRad = lerp(0.04, 2.16, legDeploy);
      for (const leg of boosterLegs) {
        leg.pivot.rotation.z = -legRad;
      }

      if (boosterPlumeGroup && boosterCoreMat && boosterOuterMat) {
        boosterPlumeGroup.visible = bVis && plumePower > 0.02;
        const flk = 0.92 + 0.14 * Math.sin(wallTime * 44.0);
        boosterPlumeGroup.scale.set(
          (0.68 + plumePower * 0.32) * flk,
          (0.58 + plumePower * 0.78) * flk,
          (0.68 + plumePower * 0.32) * flk
        );
        boosterCoreMat.emissiveIntensity = 3.2 * plumePower * flk;
        boosterOuterMat.emissiveIntensity = 2.6 * plumePower * flk;
      }

      // Staggered Twin Falcon-Heavy Side Booster landing on adjacent LZ-2 (0.45s trailing LZ-1!)
      const bu2 = (((bShifted - 0.45) % bPeriod) + bPeriod) % bPeriod / bPeriod;
      let b2Alt = 0.64;
      let leg2 = 1.0;
      let plume2 = 0.0;
      let b2Vis = true;
      if (!inTrans) {
        if (bu2 < 0.52) {
          const p = bu2 / 0.52;
          b2Alt = 0.64 + Math.pow(1.0 - p, 2.05) * 15.5;
          leg2 = smootherstep(0.32, 0.90, p);
          plume2 = (0.8 + 0.25 * Math.sin(p * Math.PI)) * (1.0 - smootherstep(0.93, 1.0, p));
        } else if (bu2 < 0.76) {
          b2Alt = 0.64;
          leg2 = 1.0;
          plume2 = 0.0;
        } else {
          const p = (bu2 - 0.76) / 0.24;
          b2Alt = 0.64 + Math.pow(p, 2.15) * 23.0;
          leg2 = 1.0 - smootherstep(0.0, 0.35, p);
          plume2 = smootherstep(0.0, 0.14, p) * (1.0 - smootherstep(0.84, 1.0, p)) * 0.92;
          b2Vis = p < 0.96;
        }
      }
      if (lz2BoosterGroup) {
        lz2BoosterGroup.visible = b2Vis;
        lz2BoosterGroup.position.y = b2Alt;
      }
      const legRad2 = lerp(0.04, 2.16, leg2);
      for (const leg of lz2BoosterLegs) {
        leg.pivot.rotation.z = -legRad2;
      }
      if (lz2PlumeGroup && lz2CoreMat && lz2OuterMat) {
        lz2PlumeGroup.visible = b2Vis && plume2 > 0.02;
        const flk2 = 0.92 + 0.14 * Math.sin(wallTime * 42.0 + 1.1);
        lz2PlumeGroup.scale.set((0.66 + plume2 * 0.30) * flk2, (0.55 + plume2 * 0.75) * flk2, (0.66 + plume2 * 0.30) * flk2);
        lz2CoreMat.emissiveIntensity = 3.0 * plume2 * flk2;
        lz2OuterMat.emissiveIntensity = 2.4 * plume2 * flk2;
      }

      const tdAge = bu >= 0.34 && bu < 0.78 ? (bu - 0.34) / 0.44 : -1;
      const tdPulse = tdAge >= 0 ? Math.sin(tdAge * Math.PI) : 0;
      if (lz1TouchdownLight) {
        lz1TouchdownLight.intensity = plumePower * 4.2 + tdPulse * 2.8;
        lz1TouchdownLight.color.set('#ffbe62');
      }
      if (lz1LedMat) {
        lz1LedMat.emissiveIntensity = 1.1 + tdPulse * 0.65 + Math.sin(wallTime * 2.8) * 0.2;
      }
      for (const sp of lz1SteamPuffs) {
        if (tdAge < 0 || inTrans) {
          sp.mesh.visible = false;
          continue;
        }
        sp.mesh.visible = true;
        const r = 0.55 + tdAge * 3.4 * sp.speed * 0.52;
        sp.mesh.position.set(sp.dirX * r, 0.38 + tdAge * 0.85, sp.dirZ * r);
        const sc = sp.baseScale * (0.72 + tdAge * 1.45);
        sp.mesh.scale.set(sc * 1.25, sc * 0.78, 1.0);
        sp.mat.opacity = Math.sin(tdAge * Math.PI) * 0.48;
        sp.mat.color.set(plumePower > 0.25 ? '#c6f2ff' : '#e6eef6');
      }

      if (droneShipGroup) {
        droneShipGroup.position.y = 0.06 + Math.sin(wallTime * 1.45) * 0.065;
        droneShipGroup.rotation.z = Math.sin(wallTime * 1.25) * 0.042;
        droneShipGroup.rotation.x = Math.cos(wallTime * 1.05) * 0.028;
      }
      for (const bm of droneShipBeaconMats) {
        bm.emissiveIntensity = 2.2 + 1.2 * Math.sin(wallTime * 3.8);
      }

      // Electric Crew Shuttles gliding smoothly along NASA Causeway -> Cape Road -> LZ-1
      for (const ev of evShuttles) {
        const u = (wallTime * ev.speed + ev.offset) % 1.0;
        const ex = lerp(-15.5, 16.5, u);
        const ez = 2.6;
        ev.obj.position.set(ex, Math.max(0.66, canaveralTerrainHeight(ex, ez) + 0.05), ez);
        ev.obj.rotation.y = Math.PI * 0.5;
      }
    }

    // 10. Era 4 Luminous Orbital Trajectory / Lunar Arc Constellation linking 1868 Lighthouse -> Moon!
    if (orbitalConstellation) {
      const cVis = smoothstep(3.55, 3.92, clampedEra);
      orbitalConstellation.update(wallTime, cVis);
    }

    // 11. Optional Weather Particle Rig (respects StudioOverrides rain/snow/mist!)
    if (weatherRig) {
      const eraMeta = CANAVERAL_DESCRIPTOR.eras[activeEraIdx];
      const wType = overrides.weather !== 'auto' ? overrides.weather : eraMeta.weather;
      const wInt = overrides.weather !== 'auto' ? (wType === 'clear' ? 0 : 0.85) : eraMeta.weatherIntensity;
      const particleMode =
        wType === 'rain' ? 'rain' : wType === 'snow' ? 'snow' : 'none';
      weatherRig.update(wallTime, dt, particleMode, wInt);
    }

    // Keep live dynamic water reflections updated for Saturn V / Booster / Lighthouse sweep!
    updateWaterReflections(clampedEra, currentNightFactor);
  }

  // ==========================================================================
  // 4 Cinematic Camera Presets (`overview`, `anchor`, `street`, `landmark`)
  // ==========================================================================

  function getCameraTarget(preset: CameraPresetId, eraFloat: number): CameraTargetPose {
    const e = clamp(eraFloat, 0, 4);
    const era4Blend = smootherstep(3.0, 4.0, e);

    switch (preset) {
      case 'anchor':
        // Intimate 1868 Striped Cast-Iron Lighthouse, Oil House, Cistern & Sabal Palms Macro
        return {
          position: new THREE.Vector3(ANCHOR_X - 9.4, 9.8, ANCHOR_Z + 11.2),
          target: new THREE.Vector3(ANCHOR_X + 1.0, ANCHOR_GROUND_Y + 3.4, ANCHOR_Z - 0.6),
          fov: 38,
          tiltFocusY: 0.5,
          tiltBlur: 0.95,
        };

      case 'street':
        // Dramatic Turn Basin / Press Site / Countdown Clock Macro looking across packed NASA parking lots to VAB & LC-39A!
        return {
          position: new THREE.Vector3(-4.2, 7.2, 6.2),
          target: new THREE.Vector3(2.4, 3.8, -9.2),
          fov: 43,
          tiltFocusY: 0.48,
          tiltBlur: 0.84,
        };

      case 'landmark':
        // Hero Aerospace Framing: LC-39A (Bumper 8 / Saturn V Ignition / STS-1 Cathedral) -> blends to Twin LZ-1/LZ-2 + Catch Tower in 2026!
        return {
          position: new THREE.Vector3(
            lerp(27.2, 27.6, era4Blend),
            lerp(12.2, 13.8, era4Blend),
            lerp(7.5, 23.2, era4Blend)
          ),
          target: new THREE.Vector3(
            lerp(14.0, 14.2, era4Blend),
            lerp(5.8, 4.8, era4Blend),
            lerp(-9.6, 2.5, era4Blend)
          ),
          fov: 41,
          tiltFocusY: 0.49,
          tiltBlur: 0.8,
        };

      case 'overview':
      default:
        // Sweeping Full-World KSC Spaceport Panorama framing 1868 Lighthouse, Banana River & Turn Basin Barge,
        // VAB + LCC + Packed 260-Car Parking Lots + OPFs, Dual-Lane Crawlerway, LC-39A, Twin LZ-1/LZ-2 & Atlantic Ocean!
        return {
          position: new THREE.Vector3(
            lerp(-2.8, 0.8, e * 0.25),
            lerp(24.8, 26.2, e * 0.25),
            lerp(36.4, 37.8, e * 0.25)
          ),
          target: new THREE.Vector3(1.8, 2.2, -1.8),
          fov: 41,
          tiltFocusY: 0.49,
          tiltBlur: 0.86,
        };
    }
  }

  // ==========================================================================
  // Unified Era Lighting Profile Synthesizer (100% C2 Smooth Across eraFloat!)
  // Glides cleanly from sunny 9:32 AM 1969 Florida morning -> golden sunset ->
  // 1981 blue-hour Cathedral of Light -> 2026 Florida sunset-cobalt twilight!
  // ==========================================================================

  function getEraLightProfile(
    eraFloat: number,
    transitionPhase: EraTransitionPhase,
    overrides: StudioOverrides
  ): LightingState {
    const clamped = clamp(eraFloat, 0, 4);
    const idxA = Math.min(4, Math.floor(clamped));
    const idxB = Math.min(4, Math.ceil(clamped));
    const mixT = smootherstep(0, 1, clamped - idxA);

    const eraA = CANAVERAL_DESCRIPTOR.eras[idxA];
    const eraB = CANAVERAL_DESCRIPTOR.eras[idxB];
    const domEra = mixT < 0.5 ? eraA : eraB;

    const bloomFor = (i: number) => (i === 2 ? 0.52 : i === 3 ? 0.58 : i === 4 ? 0.58 : 0.44);
    const baseNight = lerp(eraA.defaultNightFactor, eraB.defaultNightFactor, mixT);
    const baseWeatherInt = lerp(eraA.weatherIntensity, eraB.weatherIntensity, mixT);
    const bloomBase = lerp(bloomFor(idxA), bloomFor(idxB), mixT);

    // Interpolate baseNightFactor FIRST so micro_evolve (2.0 -> 4.0) sweeps organically through golden sunset!
    const state = buildStandardEraLighting({
      gradePreset: eraA.gradePreset,
      baseNightFactor: baseNight,
      baseWeather: eraA.weather,
      baseWeatherIntensity: baseWeatherInt,
      transitionPhase,
      overrides,
      bloomBase,
    });

    // Smoothly blend discrete weather & color-grade attributes between idxA and idxB (ZERO step at mixT = 0.5!)
    if (idxA !== idxB && mixT > 0.001) {
      const other = buildStandardEraLighting({
        gradePreset: eraB.gradePreset,
        baseNightFactor: baseNight,
        baseWeather: eraB.weather,
        baseWeatherIntensity: baseWeatherInt,
        transitionPhase,
        overrides,
        bloomBase,
      });
      state.skyTopColor.lerp(other.skyTopColor, mixT);
      state.skyHorizonColor.lerp(other.skyHorizonColor, mixT);
      state.fogColor.lerp(other.fogColor, mixT);
      state.fogDensity = lerp(state.fogDensity, other.fogDensity, mixT);
      state.wetness = lerp(state.wetness, other.wetness, mixT);
      state.gradeShadows.lerp(other.gradeShadows, mixT);
      state.gradeHighlights.lerp(other.gradeHighlights, mixT);
      state.saturation = lerp(state.saturation, other.saturation, mixT);
      state.contrast = lerp(state.contrast, other.contrast, mixT);
      state.gradePreset = domEra.gradePreset;
      state.weather = domEra.weather;
      state.weatherIntensity = baseWeatherInt;
    }

    // Continuous smooth era bell weights & solar-phase weights (ZERO Math.round jumps!)
    const e0W = 1.0 - smoothstep(0.0, 0.85, Math.abs(clamped - 0.0));
    const e1W = 1.0 - smoothstep(0.0, 0.85, Math.abs(clamped - 1.0));
    const e2W = 1.0 - smoothstep(0.0, 0.85, Math.abs(clamped - 2.0));
    const e3W = 1.0 - smoothstep(0.0, 0.85, Math.abs(clamped - 3.0));
    const e4W = 1.0 - smoothstep(0.0, 0.85, Math.abs(clamped - 4.0));

    const dayAmt = 1.0 - smoothstep(0.18, 0.52, state.nightFactor);
    const nightAmt = smoothstep(0.38, 0.72, state.nightFactor);

    // Crisp coastal vegetation & sand bounce in daylight -> rich nocturnal coastal fill in blue-hour/twilight
    state.hemiIntensity += 0.08 * nightAmt;
    state.ambientIntensity += 0.04 * nightAmt;
    state.hemiGroundColor.lerp(new THREE.Color('#6c7456'), dayAmt * 0.28);
    state.hemiGroundColor.lerp(new THREE.Color('#222c28'), nightAmt * 0.42);

    if (overrides.timeOfDay === null) {
      // Sunny Florida Atlantic mornings (1868: 0.12, 1950: 0.10, 1969 Apollo 11 9:32 AM: 0.08)!
      const morningW = clamp(e0W + e1W + e2W, 0, 1) * dayAmt;
      if (morningW > 0.01) {
        state.skyTopColor.lerp(new THREE.Color('#1e6ac8'), morningW * 0.28);
        state.skyHorizonColor.lerp(new THREE.Color('#bfe0f6'), morningW * 0.24);
        state.sunColor.lerp(new THREE.Color('#fff6e4'), morningW * 0.16);
        if (overrides.weather === 'auto') {
          // Keep 1950 mist & 1969 launch morning razor-crisp NASA daylight photography (no heavy grey fog!)
          state.fogDensity = lerp(state.fogDensity, 0.0029, morningW * 0.88);
        }
      }

      // Era 3 (1981): Iconic Royal Cobalt Twilight Cathedral of Light (0.56) — Bicentennial VAB, WHITE ET Columbia & xenon beams shine!
      const e3CobaltW = e3W * smoothstep(0.32, 0.56, state.nightFactor);
      if (e3CobaltW > 0.01) {
        state.skyTopColor.lerp(new THREE.Color('#0c1e46'), e3CobaltW * 0.62);
        state.skyHorizonColor.lerp(new THREE.Color('#243e74'), e3CobaltW * 0.54);
        state.hemiSkyColor.lerp(new THREE.Color('#5a82c4'), e3CobaltW * 0.46);
        if (overrides.weather === 'auto') {
          state.fogDensity = lerp(state.fogDensity, 0.0044, e3CobaltW * 0.78);
        }
      }

      // Era 4 (2026): Dramatic Florida Sunset-Cobalt Twilight (0.54) — Meatball VAB, Starship, LZ-1/LZ-2 & plumes pop!
      const sunsetTwilightW =
        e4W * smoothstep(0.30, 0.54, state.nightFactor) * (1.0 - smoothstep(0.72, 0.92, state.nightFactor));
      if (sunsetTwilightW > 0.01) {
        state.skyTopColor.lerp(new THREE.Color('#0e224d'), sunsetTwilightW * 0.58);
        state.skyHorizonColor.lerp(new THREE.Color('#3b4a7a'), sunsetTwilightW * 0.44);
        state.skyHorizonColor.lerp(new THREE.Color('#6e5068'), sunsetTwilightW * 0.24);
        state.hemiSkyColor.lerp(new THREE.Color('#628ac6'), sunsetTwilightW * 0.42);
        state.fogDensity = lerp(state.fogDensity, 0.0038, sunsetTwilightW * 0.80);
      }
    }

    // Subtle crisp HDR bloom boost during Era 2 Saturn V ignition (only warm-tint horizon if twilight/night, never muddy sunny morning!)
    if (e2W > 0.01 && currentIgnitionIntensity > 0.05) {
      const ignW = e2W * currentIgnitionIntensity;
      state.bloomStrength += ignW * 0.12;
      const duskLaunchW = smoothstep(0.42, 0.75, state.nightFactor);
      if (duskLaunchW > 0.01) {
        state.skyHorizonColor.lerp(new THREE.Color('#3a2312'), ignW * 0.26 * duskLaunchW);
      }
    }

    state.fogColor.copy(state.skyHorizonColor);
    return state;
  }

  return {
    descriptor: CANAVERAL_DESCRIPTOR,
    group: rootGroup,
    init,
    evaluatePose,
    evaluateMicroLife,
    getCameraTarget,
    getWaterUniforms() {
      return waterHandle ? waterHandle.uniforms : {};
    },
    getEraLightProfile,
    setAudioCueCallback(cb: (event: AudioCueEvent) => void) {
      audioCueCb = cb;
    },
  };
}
