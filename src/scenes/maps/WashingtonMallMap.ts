import * as THREE from 'three';
import type { DisposableScope } from '../../core/DisposableScope';
import { buildStandardEraLighting } from '../../core/ResinRenderer';
import { lerp, smootherstep, smoothstep } from '../../core/TimelineDirector';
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
import type {
  DroneConstellationHandle,
  FireworksRigHandle,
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
  type RealFootprint,
  type RealPolygon,
  type RealRoadNetworkHandle,
  type RealRoadSegment,
  type RealWaterAndParksHandle,
  type StreetlightPoint,
  type StreetlightRadianceHandle,
} from '../../core/RealCityKit';
import {
  DC_LANDMARK_ANCHORS,
  DC_REAL_BUILDINGS,
  DC_REAL_POLYGONS,
  DC_REAL_ROADS,
  DC_REAL_WORLD_META,
} from '../../data/osm/dcRealWorld';

// ============================================================================
// 1. Real-World OpenStreetMap Spatial Anchors & Exact D.C. Hydrology / Relief
//    Affine Frame: origin=(38.8895, -77.0300), 1u = 60m horiz / 22m vert
//    True North = -Z | East (Capitol) = +X | West (Lincoln) = -X | South = +Z
// ============================================================================

const [LINCOLN_X, LINCOLN_Z] = DC_LANDMARK_ANCHORS.lincolnMemorial; // (-29.14, 0.43)
const [MONUMENT_X, MONUMENT_Z] = DC_LANDMARK_ANCHORS.washingtonMonument; // (-7.62, 0.04)
const [CAPITOL_X, CAPITOL_Z] = DC_LANDMARK_ANCHORS.usCapitol; // (30.25, -0.81)
const [JEFFERSON_X, JEFFERSON_Z] = DC_LANDMARK_ANCHORS.jeffersonMemorial; // (-9.34, 15.01)
const [WHITE_HOUSE_X, WHITE_HOUSE_Z] = DC_LANDMARK_ANCHORS.whiteHouse; // (-9.43, -15.14)
const [TREASURY_X, TREASURY_Z] = DC_LANDMARK_ANCHORS.treasury; // (-5.92, -14.71)
const EISENHOWER_X = -12.85;
const EISENHOWER_Z = -14.81;
const ELLIPSE_X = -9.43;
const ELLIPSE_Z = -8.25;

const [WWII_X, WWII_Z] = DC_LANDMARK_ANCHORS.wwiiMemorial; // (-15.24, 0.11)
const [LOCKHOUSE_X, LOCKHOUSE_Z] = DC_LANDMARK_ANCHORS.lockkeepersHouse; // (-13.57, -4.44)
const [NMAAHC_X, NMAAHC_Z] = DC_LANDMARK_ANCHORS.nmaahc; // (-3.77, -2.89)
const [AMER_HIST_X, AMER_HIST_Z] = DC_LANDMARK_ANCHORS.americanHistory; // (-0.07, -3.29)
const [NAT_HIST_X, NAT_HIST_Z] = DC_LANDMARK_ANCHORS.naturalHistory; // (5.69, -3.28)
const [NGA_WEST_X, NGA_WEST_Z] = DC_LANDMARK_ANCHORS.nationalGalleryWest; // (14.50, -3.33)
const [NGA_EAST_X, NGA_EAST_Z] = DC_LANDMARK_ANCHORS.nationalGalleryEast; // (18.92, -3.42)

const FREER_X = 3.85;
const FREER_Z = 2.52;
const CASTLE_X = 5.75;
const CASTLE_Z = 2.22;
const ARTS_IND_X = 8.18;
const ARTS_IND_Z = 2.55;
const HIRSHHORN_X = 10.22;
const HIRSHHORN_Z = 2.52;
const [AIR_SPACE_X, AIR_SPACE_Z] = DC_LANDMARK_ANCHORS.airAndSpace; // (14.63, 2.48)
const NMAI_X = 19.26;
const NMAI_Z = 2.32;

const [GRANT_X, GRANT_Z] = DC_LANDMARK_ANCHORS.grantMemorial; // (24.69, -0.65)
const CAP_POOL_X = 23.25;
const CAP_POOL_Z = -0.65;
const [SUPREME_X, SUPREME_Z] = DC_LANDMARK_ANCHORS.supremeCourt; // (36.97, -2.04)
const [LOC_X, LOC_Z] = DC_LANDMARK_ANCHORS.libraryOfCongress; // (36.54, 1.48)

const OLD_POST_X = 3.49;
const OLD_POST_Z = -8.51;
const ARCHIVES_X = 10.22;
const ARCHIVES_Z = -6.12;

// Permanent Physical Anchor: Tidal Basin NE Overlook Knoll framing Monument, Reflecting Pool & Jefferson!
const ANCHOR_X = -8.6;
const ANCHOR_Z = 6.2;

const WATER_LEVEL = 0.0;

// Deterministic PRNG for repeatable museum diorama craftsmanship
function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function plateau2D(
  x: number,
  z: number,
  cx: number,
  cz: number,
  innerR: number,
  outerR: number,
  aspectZ = 1.0
): number {
  const d = Math.hypot(x - cx, (z - cz) / aspectZ);
  return 1.0 - smoothstep(innerR, outerR, d);
}

function pointInPolyXZ(x: number, z: number, pts: ReadonlyArray<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0];
    const zi = pts[i][1];
    const xj = pts[j][0];
    const zj = pts[j][1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function distToPolylineXZ(x: number, z: number, pts: ReadonlyArray<[number, number]>, closed = false): number {
  let bestSq = Infinity;
  const count = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < count; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const l2 = dx * dx + dz * dz;
    const t = l2 > 1e-8 ? clamp01(((x - a[0]) * dx + (z - a[1]) * dz) / l2) : 0;
    const px = a[0] + t * dx;
    const pz = a[1] + t * dz;
    const d2 = (x - px) * (x - px) + (z - pz) * (z - pz);
    if (d2 < bestSq) bestSq = d2;
  }
  return Math.sqrt(bestSq);
}

// Extract Exact 29-Vertex OSM Tidal Basin Polygon Once
const TIDAL_BASIN_PTS: ReadonlyArray<[number, number]> =
  DC_REAL_POLYGONS.find((p) => p.kind === 'water' && p.name === 'Tidal Basin')?.pts ?? [
    [-15.95, 3.7],
    [-11.28, 3.77],
    [-9.47, 8.05],
    [-4.42, 12.14],
    [-9.37, 13.48],
    [-14.18, 17.14],
    [-20.8, 8.77],
  ];

// Exact Real Potomac River Centerline (Georgetown -> Kennedy Center -> Lincoln -> Hains Point)
const POTOMAC_CENTERLINE: ReadonlyArray<[number, number]> = [
  [-44.5, -36.0],
  [-43.0, -26.0],
  [-41.5, -18.0],
  [-41.2, -10.0],
  [-38.8, 0.0],
  [-35.2, 8.0],
  [-29.5, 14.5],
  [-21.0, 21.0],
  [-12.5, 29.0],
  [-4.0, 40.0],
  [4.0, 56.0],
];

// Exact Real Washington Channel Centerline (Separating East Potomac Park from SW Wharf Piers!)
const WASH_CHANNEL_CENTERLINE: ReadonlyArray<[number, number]> = [
  [-1.5, 12.6],
  [1.8, 16.4],
  [5.4, 20.5],
  [9.2, 24.8],
  [12.6, 30.5],
  [15.8, 40.0],
  [18.5, 52.0],
];

function getPotomacHalfWidth(z: number): number {
  return 3.55 + 2.95 * clamp01((z + 12.0) / 36.0);
}

function getPotomacCenterXAtZ(z: number): number {
  if (z <= POTOMAC_CENTERLINE[0][1]) return POTOMAC_CENTERLINE[0][0];
  for (let i = 0; i < POTOMAC_CENTERLINE.length - 1; i++) {
    const a = POTOMAC_CENTERLINE[i];
    const b = POTOMAC_CENTERLINE[i + 1];
    if (z >= a[1] && z <= b[1]) {
      const t = (z - a[1]) / Math.max(1e-5, b[1] - a[1]);
      return lerp(a[0], b[0], t);
    }
  }
  return POTOMAC_CENTERLINE[POTOMAC_CENTERLINE.length - 1][0];
}

/**
 * Computes signed water proximity (< 0 means inside water, > 0 means dry land).
 * Unifies exact OSM Tidal Basin, Potomac River, and Washington Channel!
 */
function sampleWaterSignedDist(x: number, z: number): number {
  // 1. Potomac River channel
  const dPot = distToPolylineXZ(x, z, POTOMAC_CENTERLINE, false) - getPotomacHalfWidth(z);

  // 2. Washington Channel (SW Wharf waterfront)
  const chanHalfW = 1.45 + 0.55 * clamp01((z - 14.0) / 22.0);
  const dChan = distToPolylineXZ(x, z, WASH_CHANNEL_CENTERLINE, false) - chanHalfW;

  // 3. Exact 29-vertex OSM Tidal Basin (fast bounding box reject!)
  let dTidal = 20.0;
  if (x > -24.5 && x < -1.0 && z > 0.5 && z < 21.5) {
    const edgeDist = distToPolylineXZ(x, z, TIDAL_BASIN_PTS, true);
    const inside = pointInPolyXZ(x, z, TIDAL_BASIN_PTS);
    dTidal = inside ? -edgeDist : edgeDist;
  }

  return Math.min(dPot, dChan, dTidal);
}

/**
 * Continuous Real-World Analytical Elevation Heightfield for Washington, D.C.
 * - Flat low-lying Potomac alluvial National Mall (0.56u)
 * - Sculpted Jenkins Hill / Capitol Hill plateau at +30.25, -0.81 (2.15u)
 * - Gentle Washington Monument knoll (-7.62, 0.04) & Lincoln terrace (-29.14, 0.43)
 * - Exact OSM Tidal Basin, Potomac River, and Washington Channel channels (-1.85u)
 * - Rising lush Arlington / Virginia upland hillside across the West bank of the Potomac!
 */
function sampleDCHeight(x: number, z: number): number {
  let h = 0.56;

  // Gentle natural Piedmont / Maryland upland rise far north & east beyond downtown core
  const northUpland = smoothstep(-18.0, -44.0, z) * (1.25 + 0.42 * Math.sin(x * 0.11));
  const eastCapitolRidge = smoothstep(24.0, 48.0, x) * 1.15;
  h += northUpland + eastCapitolRidge;

  // 1. Capitol Hill (Jenkins Hill) ceremonial plateau extending back to Supreme Court & Library of Congress
  const capHill = plateau2D(x, z, CAPITOL_X + 1.8, CAPITOL_Z, 5.2, 13.5, 0.92);
  h = lerp(h, 2.05, capHill);

  // 2. Washington Monument gentle central knoll (-7.62, 0.04)
  const monKnoll = plateau2D(x, z, MONUMENT_X, MONUMENT_Z, 1.8, 5.2, 0.94);
  h += monKnoll * 0.52;

  // 3. Lincoln Memorial classical ceremonial terrace (-29.14, 0.43)
  const lincMound = plateau2D(x, z, LINCOLN_X, LINCOLN_Z, 2.2, 5.0, 0.92);
  h = lerp(h, 0.96, lincMound);

  // 4. Flat Reflecting Pool corridor (-26.8..-15.6, z around +0.25)
  const poolX = smoothstep(-27.8, -26.2, x) * (1.0 - smoothstep(-15.5, -14.0, x));
  const poolZ = 1.0 - smoothstep(1.3, 2.8, Math.abs(z - 0.25));
  h = lerp(h, 0.54, poolX * poolZ);

  // 5. Arlington / Virginia Hillside rising cleanly across the WEST bank of the Potomac River!
  const potCenterX = getPotomacCenterXAtZ(z);
  const potHalfW = getPotomacHalfWidth(z);
  const westBankX = potCenterX - potHalfW;
  if (x < westBankX + 1.5) {
    const vaMask = smoothstep(westBankX + 0.6, westBankX - 9.5, x);
    const vaHills =
      1.15 +
      vaMask * 2.1 +
      Math.sin(z * 0.14 + 0.5) * 0.45 * vaMask +
      Math.cos(x * 0.12 - z * 0.09) * 0.35 * vaMask;
    h = lerp(h, vaHills, vaMask);
  }

  // 6. Carve Exact OSM Water Bodies (Potomac River + Tidal Basin + Washington Channel)
  const waterSD = sampleWaterSignedDist(x, z);
  if (waterSD < 1.35) {
    // Smooth wide shoreline bank prevents jagged sawtooth water aliasing!
    const carve = 1.0 - smoothstep(-1.15, 1.35, waterSD);
    h = lerp(h, -1.85, carve);
  }

  // 7. Protect Thomas Jefferson Memorial Embankment (-9.34, 15.01) cleanly above Tidal Basin!
  const jeffPad = plateau2D(x, z, JEFFERSON_X, JEFFERSON_Z, 1.9, 3.6, 0.85);
  h = lerp(h, 0.62, jeffPad);

  // 8. Protect Permanent Anchor Witness Elm Overlook (-8.6, 6.2) cleanly above Tidal Basin edge!
  const anchorPad = plateau2D(x, z, ANCHOR_X, ANCHOR_Z, 1.45, 2.85, 0.92);
  h = lerp(h, 0.72, anchorPad);

  return h;
}

function sampleDCBiomes(x: number, z: number): BiomeWeights {
  const h = sampleDCHeight(x, z);

  // Urban paved city district ground north of Constitution Ave (z < -5.2),
  // SW Federal Center south of Independence Ave (x > -4.5, z > 4.0), and Capitol Hill (x > 33.5)
  const inDowntown =
    smoothstep(-4.8, -6.2, z) *
    smoothstep(-37.5, -34.0, x) *
    (1.0 - plateau2D(x, z, ELLIPSE_X, ELLIPSE_Z, 2.8, 4.6, 0.80)) *
    (1.0 - plateau2D(x, z, WHITE_HOUSE_X, WHITE_HOUSE_Z, 2.8, 4.5, 0.85));
  const inSWFederal =
    smoothstep(3.6, 5.2, z) *
    smoothstep(-4.8, -2.5, x) *
    (1.0 - smoothstep(26.0, 32.0, z));
  const inCapHill = smoothstep(32.5, 35.5, x) * (1.0 - smoothstep(26.0, 34.0, Math.abs(z)));

  // Major Mall boulevards (Constitution Ave z = -4.8, Independence Ave z = 3.55)
  const onConst = (1.0 - smoothstep(0.45, 1.05, Math.abs(z + 4.8))) * smoothstep(-34.0, -30.0, x);
  const onIndep = (1.0 - smoothstep(0.45, 1.05, Math.abs(z - 3.55))) * smoothstep(-10.0, -6.0, x);
  const on14th = (1.0 - smoothstep(0.42, 0.95, Math.abs(x + 2.82))) * (1.0 - smoothstep(22.0, 28.0, Math.abs(z)));

  const urbanRoad = clamp01(
    Math.max(onConst, onIndep, on14th, (inDowntown + inSWFederal + inCapHill) * 0.42) *
      smoothstep(0.18, 0.44, h)
  );

  // Civic stone plazas around Capitol, Monument, Lincoln, Jefferson, WWII, Anchor, Ellipse & Museums
  const capPlaza = plateau2D(x, z, CAPITOL_X, CAPITOL_Z, 3.0, 5.6, 0.88);
  const monPlaza = plateau2D(x, z, MONUMENT_X, MONUMENT_Z, 1.6, 3.1, 1.0);
  const lincPlaza = plateau2D(x, z, LINCOLN_X, LINCOLN_Z, 2.0, 3.8, 0.9);
  const jeffPlaza = plateau2D(x, z, JEFFERSON_X, JEFFERSON_Z, 1.8, 3.1, 0.9);
  const anchorPlaza = plateau2D(x, z, ANCHOR_X, ANCHOR_Z, 1.3, 2.3, 0.92);
  const mallGraniteN =
    (1.0 - smoothstep(0.28, 0.65, Math.abs(z + 1.55))) *
    smoothstep(-3.2, -2.2, x) *
    (1.0 - smoothstep(20.6, 22.0, x));
  const mallGraniteS =
    (1.0 - smoothstep(0.28, 0.65, Math.abs(z - 1.25))) *
    smoothstep(-3.2, -2.2, x) *
    (1.0 - smoothstep(20.6, 22.0, x));

  const plaza = clamp01(
    Math.max(
      capPlaza,
      monPlaza,
      lincPlaza,
      jeffPlaza,
      anchorPlaza * 0.85,
      mallGraniteN * 0.68,
      mallGraniteS * 0.68,
      (inDowntown + inSWFederal + inCapHill) * 0.34
    ) * smoothstep(0.20, 0.46, h)
  );

  // Crisp muted stone/silt shoreline collar (eliminates bright yellow sand-ramp artifact along Potomac!)
  const sand = clamp01(1.0 - smoothstep(-0.22, 0.24, Math.abs(h - 0.04))) * 0.22;
  const rock = clamp01(smoothstep(1.55, 2.45, h) * 0.28 + (1.0 - smoothstep(0.02, 0.34, h)) * 0.42);
  const grass = clamp01(1.0 - Math.max(sand * 0.55, rock * 0.48, urbanRoad * 0.72, plaza * 0.68));

  return { grass, rock, sand, road: urbanRoad, plaza };
}

const ANCHOR_Y = sampleDCHeight(ANCHOR_X, ANCHOR_Z);

// ============================================================================
// 2. MicroMapDescriptor (Preserves All 15 Bilingual Historical Hotspots!)
// ============================================================================

export const DC_DESCRIPTOR: MicroMapDescriptor = {
  id: 'dc',
  name: {
    zh: '华盛顿特区 · 国家广场',
    en: 'Washington, D.C. · National Mall',
  },
  region: {
    zh: '切萨皮克波托马克走廊',
    en: 'Chesapeake–Potomac Corridor',
  },
  tagline: {
    zh: '从波托马克沼泽奠基到建国 250 周年大理石倒影中轴',
    en: 'From Potomac marshland stakes to America 250 marble reflections',
  },
  lat: 38.9072,
  lon: -77.0369,
  yearSpan: [1793, 2026],
  anchorName: {
    zh: '见证老榆树与 1793 朗方界碑',
    en: "The Witness Elm & 1793 L'Enfant Boundary Stone",
  },
  anchorDescription: {
    zh: '矗立于潮汐湖与国家广场交汇的观景台，以一盏殖民铜灯静默见证从泰伯溪沼泽、内战冬雪、樱花春夜到建国 250 周年的宪政长河。',
    en: "Standing over the Tidal Basin bank with its colonial brass survey lantern, anchoring every era from Tiber Creek marshes and Civil War snow to cherry blossoms and America 250.",
  },
  anchorPos: [ANCHOR_X, ANCHOR_Y, ANCHOR_Z],
  accentColor: '#e2b86b',
  cityId: 'dc',
  orbitBounds: {
    minDistance: 10,
    maxDistance: 88,
    minPolar: 0.24,
    maxPolar: 1.26,
    panRadius: 34,
  },
  eras: [
    // ERA 0: 1793
    {
      index: 0,
      year: 1793,
      title: { zh: '沼泽清基与国会奠基', en: 'Swamp Creek & Cornerstone' },
      subtitle: { zh: '朗方木桩中轴 · 泰伯溪砂岩码头', en: "L'Enfant Staked Grid · Tiber Creek Marshes" },
      summary: {
        zh: '1793 年 9 月 18 日，乔治·华盛顿在詹金斯山为国会大厦奠基；山脚下仍是芦苇摇曳的泰伯溪沼泽、砂岩驳船与冒烟的红砖窑。',
        en: "On Sept 18, 1793, George Washington laid the U.S. Capitol cornerstone atop Jenkins Hill while surveyor stakes, brick kilns, and sandstone barges worked the reedy Tiber Creek flats.",
      },
      weather: 'mist',
      weatherIntensity: 0.72,
      soundBed: 'colonial_harbor',
      gradePreset: 'colonial_candle',
      defaultNightFactor: 0.12,
      signatureMilestone: {
        zh: '1793.9.18 国会大厦砂岩奠基',
        en: 'Sept 18, 1793 · U.S. Capitol Cornerstone Laid',
      },
      hotspots: [
        {
          id: 'dc_anchor_elm',
          mapId: 'dc',
          eraIndex: -1,
          worldPos: [ANCHOR_X, ANCHOR_Y + 2.3, ANCHOR_Z],
          cameraOffset: [-7.0, 5.2, 9.0],
          yearLabel: '1793–2026',
          title: {
            zh: '永恒锚点 · 见证老榆树与 1793 界碑',
            en: 'Permanent Anchor · Witness Elm & 1793 Stone',
          },
          story: {
            zh: '1791 年皮埃尔·朗方规划华盛顿特区时，测绘员以阿奎亚砂岩界碑标定联邦特区与广场中轴。这株波托马克岸畔的美洲老榆树与铜灯跨越两百三十余载始终屹立。',
            en: "When Pierre L'Enfant mapped the Federal City in 1791, surveyors planted carved Aquia sandstone boundary stones along the Potomac. This stately American Elm and brass lantern stand unchanged across all five eras.",
          },
          lookCloser: {
            zh: '对比 1793 沼泽与 2026 礼赞之夜：老榆树与界碑纹丝不动。',
            en: 'Toggle Split-Compare 1793 vs. 2026: the elm and survey stone never shift.',
          },
          source: "Library of Congress · L'Enfant Plan (1791) & NPS",
          compareEraIndex: 4,
        },
        {
          id: 'dc_1793_capitol',
          mapId: 'dc',
          eraIndex: 0,
          worldPos: [CAPITOL_X, sampleDCHeight(CAPITOL_X, CAPITOL_Z) + 2.4, CAPITOL_Z],
          cameraOffset: [-8.5, 6.2, 11.0],
          yearLabel: '1793',
          title: { zh: '国会大厦砂岩奠基与木构脚手架', en: 'U.S. Capitol Cornerstone & Timber Rig' },
          story: {
            zh: '1793 年 9 月 18 日，乔治·华盛顿身着共济会围裙主持奠基仪式。来自弗吉尼亚阿奎亚溪的淡褐砂岩经木质起重机吊装，开启合众国最高立法殿堂的漫长营造。',
            en: 'President George Washington ceremonially set the Capitol cornerstone on Sept 18, 1793. Pale Aquia Creek freestone blocks were hoisted by timber derricks atop Jenkins Hill to form the north wing.',
          },
          lookCloser: {
            zh: '寻找东南角温暖闪烁的奠基仪式铜灯与石匠篝火。',
            en: 'Spot the warm ceremonial cornerstone lantern and mason hearth glowing inside the timber frame.',
          },
          source: 'Architect of the Capitol',
          compareEraIndex: 1,
        },
        {
          id: 'dc_1793_tiber',
          mapId: 'dc',
          eraIndex: 0,
          worldPos: [-3.5, 1.3, 12.2],
          cameraOffset: [-6.5, 5.2, 9.0],
          yearLabel: '1793',
          title: { zh: '泰伯溪砂岩码头与红砖窑', en: 'Tiber Creek Quay & Brick Kilns' },
          story: {
            zh: '早期国家广场北缘与南缘纵横着泰伯溪潮汐水道。满载阿奎亚砂岩的平底驳船在此卸货，牛车沿泥泞的测绘木桩路将石料与窑砖运上国会山。',
            en: 'Before the Mall was filled and drained, shallow barges sailed up Tiber Creek hauling Virginia sandstone to timber quays, where ox carts climbed staked dirt tracks past smoking beehive brick kilns.',
          },
          source: 'NPS · National Mall Historical Survey',
          compareEraIndex: 2,
        },
      ],
    },

    // ERA 1: 1863
    {
      index: 1,
      year: 1863,
      title: { zh: '内战冬雪与铸铁穹顶', en: 'Cast-Iron Dome in Civil War Snow' },
      subtitle: { zh: '停工方尖碑 · 史密森尼红砂岩古堡', en: 'Unfinished Obelisk Stump · Smithsonian Castle' },
      summary: {
        zh: '1863 年 12 月 2 日内战烽火与冬雪中，自由女神像加冕于 890 万磅铸铁国会穹顶；广场中央的华盛顿纪念碑则因战乱停工在 152 英尺处。',
        en: 'Through Civil War snowfall on Dec 2, 1863, the Statue of Freedom crowned the gleaming cast-iron Capitol Dome—while the halted Washington Monument stood at 152 feet beside Union supply tents.',
      },
      weather: 'snow',
      weatherIntensity: 0.86,
      soundBed: 'frontier_rail',
      gradePreset: 'gaslamp_amber',
      defaultNightFactor: 0.16,
      signatureMilestone: {
        zh: '1863.12.2 国会铸铁穹顶加冕自由像',
        en: 'Dec 2, 1863 · Capitol Dome Crowned with Freedom',
      },
      hotspots: [
        {
          id: 'dc_1863_dome',
          mapId: 'dc',
          eraIndex: 1,
          worldPos: [CAPITOL_X, sampleDCHeight(CAPITOL_X, CAPITOL_Z) + 6.4, CAPITOL_Z],
          cameraOffset: [-10.0, 6.0, 12.5],
          yearLabel: '1863',
          title: { zh: '内战冬雪中的铸铁国会穹顶', en: 'Cast-Iron Capitol Dome in Winter Snow' },
          story: {
            zh: '建筑师托马斯·沃尔特以 890 万磅涂白铸铁铸就双层肋拱穹顶。林肯总统在内战最危急之际坚持不停工，宣称：“若民众看到国会穹顶仍在修建，便知联邦必将延续。”',
            en: 'Architect Thomas U. Walter engineered the 8.9-million-pound painted cast-iron dome. Lincoln refused to halt work during the Civil War: "If people see the Capitol going on, it is a sign we intend the Union shall go on."',
          },
          lookCloser: {
            zh: '穹顶鼓座透出暖金灯光，顶部可见自由女神青铜像剪影。',
            en: 'Warm amber glows through the peristyle drum beneath the newly placed Statue of Freedom.',
          },
          source: 'Architect of the Capitol',
          compareEraIndex: 0,
        },
        {
          id: 'dc_1863_stump',
          mapId: 'dc',
          eraIndex: 1,
          worldPos: [MONUMENT_X, sampleDCHeight(MONUMENT_X, MONUMENT_Z) + 3.4, MONUMENT_Z],
          cameraOffset: [-7.5, 5.2, 11.0],
          yearLabel: '1854–1879',
          title: { zh: '停工廿五载的 152 英尺方尖碑残柱', en: 'Unfinished 152-ft Washington Monument Stump' },
          story: {
            zh: '因筹款枯竭与南北战争爆发，华盛顿纪念碑自 1854 年起停工整整 25 年，只留下一截 152 英尺高的平坦大理石柱墩，顶部架着木吊车，周围成为联邦军营地与牧牛场。',
            en: 'Halted from 1854 to 1879 by funding collapse and the Civil War, the obelisk stood as an unmistakable 152-foot marble stump topped with a timber derrick amid Union army supply tents.',
          },
          lookCloser: {
            zh: '滑动时间轴进入 1922 年，见证新石料从这一截残柱上继续拔高！',
            en: 'Scrub to 1922 to see the second-quarry upper shaft rise directly atop this 152-ft stump.',
          },
          source: 'National Park Service (NPS)',
          compareEraIndex: 2,
        },
        {
          id: 'dc_1863_castle',
          mapId: 'dc',
          eraIndex: 1,
          worldPos: [CASTLE_X, sampleDCHeight(CASTLE_X, CASTLE_Z) + 2.8, CASTLE_Z],
          cameraOffset: [-6.5, 5.0, 9.5],
          yearLabel: '1855 / 1863',
          title: { zh: '史密森尼红砂岩古堡与跨广场蒸汽铁路', en: 'Smithsonian Castle & Mall Rail Spur' },
          story: {
            zh: '1855 年落成的史密森尼古堡采用塞内卡红砂岩与诺曼式尖塔，开启“为人类增进与传播知识”的免费公共博物馆传统；战时蒸汽机车则昼夜轰鸣穿越广场运送补给。',
            en: 'Completed in 1855 in Norman-Revival Seneca red sandstone, the Smithsonian Castle anchored America’s free museum campus while Civil War steam locomotives ran right across the Mall.',
          },
          source: 'Smithsonian Institution Archives',
          compareEraIndex: 4,
        },
      ],
    },

    // ERA 2: 1922
    {
      index: 2,
      year: 1922,
      title: { zh: '大理石圣殿与樱花春夜', en: 'Marble Temple & Cherry Blossom Spring' },
      subtitle: { zh: '林肯纪念堂落成 · 倒影池与东京赠樱', en: 'Lincoln Memorial · Reflecting Pool · 1912 Blossoms' },
      summary: {
        zh: '1922 年 5 月 30 日林肯纪念堂正式揭幕，36 根多立克石柱与 555 英尺方尖碑在倒影池中静谧成双，潮汐湖畔 1912 年东京赠樱随春风飘落。',
        en: 'Dedicated May 30, 1922, the Greek-Doric Lincoln Memorial completed the ceremonial axis: 36 fluted columns and the 555-ft obelisk mirrored in the Reflecting Pool amid drifting 1912 cherry petals.',
      },
      weather: 'clear',
      weatherIntensity: 0.75,
      soundBed: 'deco_rain_jazz',
      gradePreset: 'kodachrome',
      defaultNightFactor: 0.08,
      signatureMilestone: {
        zh: '1922.5.30 林肯纪念堂落成揭幕',
        en: 'May 30, 1922 · Lincoln Memorial Dedicated',
      },
      hotspots: [
        {
          id: 'dc_1922_lincoln',
          mapId: 'dc',
          eraIndex: 2,
          worldPos: [LINCOLN_X, sampleDCHeight(LINCOLN_X, LINCOLN_Z) + 2.8, LINCOLN_Z],
          cameraOffset: [8.5, 5.4, 9.5],
          yearLabel: '1922',
          title: { zh: '林肯纪念堂 · 36 根多立克大理石柱', en: 'Lincoln Memorial & 36 Doric Columns' },
          story: {
            zh: '建筑师亨利·培根以科罗拉多大理石打造雅典神庙式殿堂，外围 36 根凹槽石柱象征林肯逝世时的联邦 36 州。殿内暖金色圣殿光映照着丹尼尔·弗伦奇雕琢的林肯坐像。',
            en: 'Henry Bacon’s Colorado marble temple features 36 fluted Doric columns—one for each state in the Union at Lincoln’s death—framing the warm golden sanctuary and Daniel Chester French’s seated statue.',
          },
          lookCloser: {
            zh: '切换「廊柱街道视角」沿倒影池直望林肯圣殿与方尖碑对称倒影。',
            en: 'Switch to the Street preset to gaze down the mirror-still Reflecting Pool into the colonnade.',
          },
          source: 'National Park Service (NPS)',
          compareEraIndex: 3,
        },
        {
          id: 'dc_1922_obelisk',
          mapId: 'dc',
          eraIndex: 2,
          worldPos: [MONUMENT_X, sampleDCHeight(MONUMENT_X, MONUMENT_Z) + 6.4, MONUMENT_Z],
          cameraOffset: [-8.5, 5.8, 12.5],
          yearLabel: '1884 / 1922',
          title: { zh: '555 英尺方尖碑与双色大理石历史线', en: '555-ft Obelisk & Two-Tone Marble Line' },
          story: {
            zh: '1884 年完工时曾为世界最高建筑。仔细观察 152 英尺高处清晰可见的石材色差——下部为内战前开采的暖米色马里兰大理石，上部为复工后换采的浅冷白大理石。',
            en: 'The world’s tallest structure upon completion in 1884. Look closely at 152 feet: the subtle color shift from warm cream lower stone to cooler pale upper marble forever marks the 25-year Civil War pause.',
          },
          source: 'National Park Service (NPS)',
          compareEraIndex: 1,
        },
        {
          id: 'dc_1922_cherry',
          mapId: 'dc',
          eraIndex: 2,
          worldPos: [-15.8, 1.8, 12.8],
          cameraOffset: [-6.5, 5.0, 9.0],
          yearLabel: '1912 / 1922',
          title: { zh: '1912 东京赠樱与潮汐湖泛舟', en: '1912 Tokyo Cherry Blossoms & Tidal Basin' },
          story: {
            zh: '1912 年东京市长尾崎行雄向华盛顿赠送 3,020 株染井吉野樱，由第一夫人海伦·塔夫脱亲手栽于潮汐湖畔。十年后的 1922 年春夜，粉色花海已环湖盛放。',
            en: 'In 1912 Tokyo Mayor Yukio Ozaki gifted 3,020 Yoshino cherry trees planted by First Lady Helen Taft along the Tidal Basin. By spring 1922, their pastel canopies ringed the water above wooden rowboats.',
          },
          source: 'NPS · National Cherry Blossom Archive',
          compareEraIndex: 3,
        },
      ],
    },

    // ERA 3: 1963
    {
      index: 3,
      year: 1963,
      title: { zh: '良知之夏 · 平权浪潮', en: 'Summer of Conscience' },
      subtitle: { zh: '1963.8.28 华盛顿大游行 · 史密森尼博物群', en: 'Aug 28, 1963 March on Washington · Museum Row' },
      summary: {
        zh: '1963 年 8 月 28 日盛夏夕阳下，25 万名追求就业与自由的公民沿倒影池两岸肃立，聆听马丁·路德·金博士在林肯纪念堂台阶发表《我有一个梦想》。',
        en: 'In warm late-August twilight on Aug 28, 1963, 250,000 citizens filled both banks of the Reflecting Pool facing the Lincoln Memorial steps for Dr. Martin Luther King Jr.’s "I Have a Dream" address.',
      },
      weather: 'clear',
      weatherIntensity: 0.15,
      soundBed: 'midcentury_neon',
      gradePreset: 'kodachrome',
      defaultNightFactor: 0.14,
      signatureMilestone: {
        zh: '1963.8.28 《我有一个梦想》平权集会',
        en: 'Aug 28, 1963 · March on Washington for Jobs & Freedom',
      },
      hotspots: [
        {
          id: 'dc_1963_steps',
          mapId: 'dc',
          eraIndex: 3,
          worldPos: [LINCOLN_X + 2.4, sampleDCHeight(LINCOLN_X + 2.4, LINCOLN_Z) + 2.0, LINCOLN_Z],
          cameraOffset: [8.0, 4.8, 8.5],
          yearLabel: '1963.8.28',
          title: { zh: '林肯纪念堂台阶 · 《我有一个梦想》', en: 'Lincoln Steps · "I Have a Dream"' },
          story: {
            zh: '在亚伯拉罕·林肯颁布《解放奴隶宣言》百年之际，马丁·路德·金博士立于纪念堂花岗岩台阶与电视转播台前，向全美发出种族平等与宪政诺言的世纪强音。',
            en: 'A century after the Emancipation Proclamation, Dr. Martin Luther King Jr. stood on the granite landing before network cameras and called America to fulfill its constitutional promise.',
          },
          source: 'Library of Congress & NPS',
          compareEraIndex: 2,
        },
        {
          id: 'dc_1963_pool',
          mapId: 'dc',
          eraIndex: 3,
          worldPos: [-21.1, 1.35, 0.3],
          cameraOffset: [4.5, 5.8, 11.5],
          yearLabel: '1963',
          title: { zh: '倒影池两岸二十五万公民集会', en: '250,000 Citizens Along the Reflecting Pool' },
          story: {
            zh: '逾 2,000 辆跨州长途大巴与专列将来自全美各地的和平游行者送至宪法大道。人们身着盛夏正装沿 2,029 英尺倒影池静静聚集，促成了 1964 年《民权法案》的诞生。',
            en: 'Over 2,000 chartered buses lined Constitution and Independence Avenues as peaceful marchers stood shoulder-to-shoulder down the 2,029-ft Reflecting Pool, catalyzing the Civil Rights Act of 1964.',
          },
          source: 'National Park Service (NPS)',
          compareEraIndex: 4,
        },
        {
          id: 'dc_1963_museums',
          mapId: 'dc',
          eraIndex: 3,
          worldPos: [NAT_HIST_X, sampleDCHeight(NAT_HIST_X, NAT_HIST_Z) + 2.8, NAT_HIST_Z],
          cameraOffset: [-5.5, 5.8, 11.5],
          yearLabel: '1910–1964',
          title: { zh: '史密森尼与国家美术馆博物列柱群', en: 'Smithsonian & National Gallery Colonnades' },
          story: {
            zh: '自然历史博物馆（1910）、国家美术馆西馆（1941）与美国历史博物馆（1964）沿国家广场北翼一字排开，将联邦中轴塑造成全球规模最大的免费公共文化走廊。',
            en: 'Natural History (1910), the pink-marble National Gallery West Building (1941), and American History (1964) formed an unbroken classical museum row open free to every citizen.',
          },
          source: 'Smithsonian Institution',
          compareEraIndex: 1,
        },
      ],
    },

    // ERA 4: 2026
    {
      index: 4,
      year: 2026,
      title: { zh: '建国 250 周年 · 礼赞之夜', en: 'America 250 Celebratory Mall' },
      subtitle: { zh: '青铜华冠博物馆 · 1776–2026 倒影烟花', en: 'NMAAHC Bronze Corona · 1776–2026 Starlight' },
      summary: {
        zh: '2026 年建国 250 周年之夜，三层倒金字塔青铜镂空华冠（NMAAHC）与现代玻璃展馆点亮广场，对称礼赞烟花与星光无人机弧线在倒影池首尾辉映。',
        en: 'On America’s 250th anniversary in 2026, the 3-tiered bronze filigree NMAAHC Corona and glass museum pavilions glow beneath symmetrical fireworks and a 1776–2026 starlight drone arc mirrored end-to-end.',
      },
      weather: 'fireworks',
      weatherIntensity: 0.92,
      soundBed: 'modern_skyline',
      gradePreset: 'modern_sapphire',
      defaultNightFactor: 0.56,
      signatureMilestone: {
        zh: '2026.7.4 美国建国 250 周年庆典',
        en: 'July 4, 2026 · America 250 Semiquincentennial',
      },
      hotspots: [
        {
          id: 'dc_2026_nmaahc',
          mapId: 'dc',
          eraIndex: 4,
          worldPos: [NMAAHC_X, sampleDCHeight(NMAAHC_X, NMAAHC_Z) + 2.6, NMAAHC_Z],
          cameraOffset: [-6.0, 5.2, 10.2],
          yearLabel: '2016 / 2026',
          title: { zh: '非裔美国人历史文化博物馆 · 青铜华冠', en: 'NMAAHC · 3-Tiered Bronze Filigree Corona' },
          story: {
            zh: '由大卫·阿贾耶与菲利普·弗里伦设计，2016 年落成于华盛顿纪念碑旁。三层倒梯形青铜雕花“华冠”致敬西非约鲁巴王冠与查尔斯顿锻铁工艺，夜幕下透出温暖金色中庭之光。',
            en: 'Opened beside the Monument in 2016 by Adjaye & Freelon, its 3-tiered inverted-pyramid bronze lattice honors Yoruba crowns and historic Charleston ironwork, radiating warm amber filigree light across the Mall.',
          },
          source: 'Smithsonian Institution · NMAAHC',
          compareEraIndex: 3,
        },
        {
          id: 'dc_2026_fireworks',
          mapId: 'dc',
          eraIndex: 4,
          worldPos: [-12.0, 10.5, -1.5],
          cameraOffset: [-6.0, 5.5, 18.5],
          yearLabel: '1776–2026',
          title: { zh: '建国 250 周年对称星光烟花与倒影', en: 'America 250 Symmetrical Fireworks & Reflection' },
          story: {
            zh: '2026 年 7 月 4 日，《独立宣言》签署 250 周年盛典照亮两英里国家广场。对称绽放的星光礼花与苍穹 “250” 无人机弧线从国会山贯通林肯纪念堂，倒映在如镜池水中。',
            en: 'Marking 250 years since 1776, symmetrical semiquincentennial fireworks and a luminous "250" starlight drone arc span the two-mile Mall, mirrored end-to-end across the Reflecting Pool.',
          },
          source: 'NPS & America250 Commission',
          compareEraIndex: 0,
        },
        {
          id: 'dc_2026_pavilions',
          mapId: 'dc',
          eraIndex: 4,
          worldPos: [AIR_SPACE_X, sampleDCHeight(AIR_SPACE_X, AIR_SPACE_Z) + 2.6, AIR_SPACE_Z],
          cameraOffset: [-6.0, 5.6, 11.0],
          yearLabel: '1974–2026',
          title: { zh: '赫什霍恩圆馆、航空航天馆与现代广场', en: 'Hirshhorn, Air & Space & Solar Civic Mall' },
          story: {
            zh: '赫什霍恩圆形悬挑美术馆（1974）、国家航空航天馆（1976）、贝聿铭国家美术馆东馆（1978）与二战纪念碑，与 1835 船闸屋、1855 红砂岩古堡及 1793 老榆树和谐共生。',
            en: 'The elevated circular Hirshhorn (1974), Air & Space Museum (1976), I.M. Pei’s pink-marble NGA East (1978), and WWII Memorial stand beside the 1835 Lockkeeper’s House, 1855 Castle, and 1793 Witness Elm.',
          },
          source: 'Smithsonian Institution & Architect of the Capitol',
          compareEraIndex: 1,
        },
      ],
    },
  ],
};

// ============================================================================
// 3. Managed Era-Bound Item Tracking & Deterministic Micro-Life Slots
// ============================================================================

interface EraPropEntry {
  object: THREE.Object3D;
  minEra: number;
  maxEra: number;
  baseY: number;
  baseScaleY: number;
  radialDelay: number;
  riseMode: 'extrude' | 'pop' | 'fade_drop';
}

interface MovingVehicleSlot {
  mesh: THREE.Group;
  kind:
    | 'barge'
    | 'ox_cart'
    | 'train'
    | 'caisson'
    | 'streetcar'
    | 'rowboat'
    | 'jet'
    | 'boat_2026'
    | 'cyclist';
  minEra: number;
  maxEra: number;
  phase: number;
  speed: number;
  lane: number;
}

interface SmokePuffSlot {
  sprite: THREE.Sprite;
  origin: THREE.Vector3;
  phase: number;
  minEra: number;
  maxEra: number;
  heightSpan: number;
  baseScale: number;
  driftX: number;
}

interface FlashSparkSlot {
  mesh: THREE.Mesh;
  phase: number;
  freq: number;
}

// ============================================================================
// 4. Real-OSM Curation: Hero Exclusion Zones, Historical Era Mapping & Roads
// ============================================================================

/** Circular hero landmark footprints where generic OSM boxes are suppressed cleanly */
const HERO_EXCLUDE_ZONES: ExcludeZone[] = [
  { x: CAPITOL_X, z: CAPITOL_Z, radius: 5.2 },
  { x: MONUMENT_X, z: MONUMENT_Z, radius: 3.4 },
  { x: LINCOLN_X, z: LINCOLN_Z, radius: 3.6 },
  { x: JEFFERSON_X, z: JEFFERSON_Z, radius: 3.4 },
  { x: ANCHOR_X, z: ANCHOR_Z, radius: 2.8 },
  { x: WWII_X, z: WWII_Z, radius: 2.3 },
  { x: LOCKHOUSE_X, z: LOCKHOUSE_Z, radius: 1.15 },
  { x: WHITE_HOUSE_X, z: WHITE_HOUSE_Z, radius: 2.6 },
  { x: TREASURY_X, z: TREASURY_Z, radius: 1.9 },
  { x: EISENHOWER_X, z: EISENHOWER_Z, radius: 2.1 },
  { x: ELLIPSE_X, z: ELLIPSE_Z, radius: 3.1 },
  { x: NMAAHC_X, z: NMAAHC_Z, radius: 1.8 },
  { x: AMER_HIST_X, z: AMER_HIST_Z, radius: 2.1 },
  { x: NAT_HIST_X, z: NAT_HIST_Z, radius: 2.6 },
  { x: NGA_WEST_X, z: NGA_WEST_Z, radius: 2.4 },
  { x: NGA_EAST_X, z: NGA_EAST_Z, radius: 1.8 },
  { x: FREER_X, z: FREER_Z, radius: 1.35 },
  { x: CASTLE_X, z: CASTLE_Z, radius: 2.1 },
  { x: ARTS_IND_X, z: ARTS_IND_Z, radius: 1.45 },
  { x: HIRSHHORN_X, z: HIRSHHORN_Z, radius: 1.35 },
  { x: AIR_SPACE_X, z: AIR_SPACE_Z, radius: 2.3 },
  { x: NMAI_X, z: NMAI_Z, radius: 1.65 },
  { x: GRANT_X, z: GRANT_Z, radius: 2.0 },
  { x: CAP_POOL_X, z: CAP_POOL_Z, radius: 2.1 },
  { x: SUPREME_X, z: SUPREME_Z, radius: 2.1 },
  { x: LOC_X, z: LOC_Z, radius: 2.1 },
  { x: OLD_POST_X, z: OLD_POST_Z, radius: 1.45 },
  { x: ARCHIVES_X, z: ARCHIVES_Z, radius: 1.65 },
  // Federal Triangle hero terracotta blocks (Commerce, IRS, Justice)
  { x: -4.2, z: -7.6, radius: 2.2 },
  { x: 2.4, z: -6.4, radius: 1.7 },
  { x: 6.9, z: -6.3, radius: 1.8 },
  // Reflecting Pool & Constitution Gardens Lake clear corridors
  { x: -21.0, z: 0.25, radius: 2.2 },
  { x: -24.5, z: 0.3, radius: 2.2 },
  { x: -17.6, z: -2.85, radius: 2.0 },
];

/**
 * Curates all 920 real OSM buildings in Washington, D.C.:
 * - Keeps ~860+ real OSM footprints spanning Federal Triangle, Downtown D.C. to K St,
 *   Foggy Bottom, White House neighborhood, SW Federal Center, Wharf, Capitol Hill & Arlington!
 * - Filters out hero overlaps, over-water boathouses, and tiny Mall lawn sheds.
 * - Assigns historically authentic 5-era growth (1793 -> 1863 -> 1922 -> 1963 -> 2026)
 *   so 1793 never spawns 14-story modern hotels while 1922–2026 fill the entire Federal City!
 */
function buildCuratedDCBuildings(): RealFootprint[] {
  const out: RealFootprint[] = [];
  const skipNames = [
    'United States Capitol',
    'Washington Monument',
    'Lincoln Memorial',
    'National Gallery of Art',
    'East Wing National Gallery of Art',
    'National Museum of Natural History',
    'National Museum of American History',
    'National Museum of African American History',
    'National Museum of the American Indian',
    'U.S. National Archives',
    'Waldorf Astoria Washington DC',
    'Washington Marina',
    'Jessie Taylor Seafood',
    'Dockmaster Building',
    'Thompson Boat Center',
    'State Ballroom',
    'Visitor Screening Center',
  ];

  for (let i = 0; i < DC_REAL_BUILDINGS.length; i++) {
    const b = DC_REAL_BUILDINGS[i];
    if (b.name && skipNames.some((sn) => b.name!.includes(sn))) continue;

    // Skip anything submerged in Potomac, Tidal Basin, or Washington Channel
    const waterSD = sampleWaterSignedDist(b.cx, b.cz);
    if (waterSD < 0.35) continue;

    // Keep the open emerald central Mall lawn & Reflecting Pool vistas crystal clear
    if (b.cx > -27.5 && b.cx < 26.5 && b.cz > -1.75 && b.cz < 1.35) continue;

    // Check hero landmark exclusion zones
    let blocked = false;
    for (let z = 0; z < HERO_EXCLUDE_ZONES.length; z++) {
      const ez = HERO_EXCLUDE_ZONES[z];
      const dx = b.cx - ez.x;
      const dz = b.cz - ez.z;
      if (dx * dx + dz * dz < ez.radius * ez.radius) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    // Historically accurate era assignment honoring D.C.'s real 233-year urban evolution!
    let minEra = b.minEra;
    const isModernGlass = b.kind === 'modern_glass';
    const isSmallHistoric =
      (b.kind === 'historic_brick' || b.kind === 'brownstone') && b.h <= 1.05 && b.levels <= 6;
    const nearEarlyCore =
      (b.cx > 24 && Math.abs(b.cz) < 16) || // Capitol Hill
      (b.cx < -18 && b.cz < -10) || // Georgetown / Foggy Bottom edge
      (b.cx > -12 && b.cx < 18 && b.cz < -9 && b.cz > -19); // Pennsylvania Ave / Old Downtown

    if (isModernGlass) {
      minEra = Math.max(3, b.minEra);
    } else if (minEra === 0) {
      // Never spawn tall 10-14 story modern hotels in 1793!
      minEra = isSmallHistoric && nearEarlyCore ? 0 : b.h <= 1.25 ? 1 : 2;
    } else if (minEra === 1 && b.h > 1.35) {
      minEra = 2;
    } else if (minEra === 2 && isSmallHistoric && nearEarlyCore) {
      // Populate authentic 1793 federal cottages & 1863 Civil War wartime Washington blocks!
      if (i % 9 === 0) {
        minEra = 0;
      } else if (i % 2 === 0) {
        minEra = 1;
      }
    } else if (minEra === 2 && !isModernGlass && b.h <= 1.45 && nearEarlyCore && i % 3 === 0) {
      minEra = 1;
    }

    // Shadowed nocturnal architectural masonry albedos so pure white illuminated monuments
    // (Lincoln, Washington Monument, Jefferson, White House & Capitol) shine heroically above the city!
    const inFedTri = b.cx > -6.5 && b.cx < 12.5 && b.cz > -11.5 && b.cz < -4.8;
    const tintHex = inFedTri
      ? '#8e8577'
      : b.kind === 'civic'
        ? i % 2 === 0
          ? '#827c72'
          : '#767169'
        : b.kind === 'beaux_arts'
          ? i % 2 === 0
            ? '#887f72'
            : '#7c7468'
          : b.kind === 'historic_brick'
            ? '#7c4b3d'
            : b.kind === 'modern_glass'
              ? '#3d536b'
              : undefined;

    out.push({
      ...b,
      minEra,
      tintHex,
      // Respect D.C.'s real Height of Buildings Act of 1910 (monuments always tower above urban grid!)
      h: Math.min(2.65, Math.max(0.46, b.h)),
    });
  }

  return out;
}

/**
 * Curates real OSM D.C. avenues & adds continuous ceremonial circle/boulevard links
 * (Lincoln Circle, Ellipse Drive, Pennsylvania Ave diagonal, Constitution/Independence fill,
 * Ohio Drive waterfront loop) while keeping Arlington Bridge as a bespoke 3D granite span!
 */
function buildCuratedDCRoads(): RealRoadSegment[] {
  const out: RealRoadSegment[] = [];

  for (let i = 0; i < DC_REAL_ROADS.length; i++) {
    const r = DC_REAL_ROADS[i];
    // Skip Arlington Bridge (rendered as sculpted 3D granite arch bridge!)
    if (r.name === 'Arlington Memorial Bridge') continue;
    // Skip rail lines crossing open Potomac water
    if (r.kind === 'rail' && r.pts.some((p) => sampleWaterSignedDist(p[0], p[1]) < -0.25)) continue;
    // Skip any road segment whose midpoint falls deep inside water
    const mid = r.pts[Math.floor(r.pts.length / 2)];
    if (sampleWaterSignedDist(mid[0], mid[1]) < -0.55) continue;

    // Ensure major pre-1922 roads align smoothly across eras
    const minEra =
      r.kind === 'highway'
        ? Math.max(2, r.minEra)
        : r.kind === 'avenue'
          ? Math.min(2, Math.max(1, r.minEra))
          : Math.max(1, r.minEra);

    out.push({
      ...r,
      width: Math.min(0.68, Math.max(0.28, r.width * 1.18)),
      minEra,
    });
  }

  // Add ceremonial continuous circular & radial L'Enfant connectors for unbroken streetlight & traffic ribbons!
  const circlePts = (cx: number, cz: number, rx: number, rz: number, segs: number): Array<[number, number]> => {
    const pts: Array<[number, number]> = [];
    for (let k = 0; k <= segs; k++) {
      const a = (k / segs) * Math.PI * 2;
      pts.push([cx + Math.cos(a) * rx, cz + Math.sin(a) * rz]);
    }
    return pts;
  };

  // 1. Lincoln Memorial Circle roundabout (photo-matched to dc_2026_mall_aerial.jpg!)
  out.push({
    pts: circlePts(LINCOLN_X, LINCOLN_Z, 2.75, 2.45, 20),
    width: 0.44,
    kind: 'avenue',
    minEra: 2,
    name: 'Lincoln Memorial Circle',
  });

  // 2. The Ellipse circular parkway directly south of The White House!
  out.push({
    pts: circlePts(ELLIPSE_X, ELLIPSE_Z, 2.75, 2.18, 20),
    width: 0.36,
    kind: 'avenue',
    minEra: 1,
    name: 'Ellipse Road NW',
  });

  // 3. Continuous Grand Constitution Avenue NW/NE (West Potomac -> Capitol Hill)
  out.push({
    pts: [
      [-31.2, -5.0],
      [-24.0, -4.82],
      [-13.6, -4.82],
      [-2.8, -4.81],
      [8.7, -4.78],
      [21.3, -4.79],
      [31.5, -4.70],
      [40.5, -4.67],
    ],
    width: 0.58,
    kind: 'avenue',
    minEra: 1,
    name: 'Constitution Avenue Grand Corridor',
  });

  // 4. Continuous Independence Avenue SW/SE (Lincoln -> Kutz Bridge -> Smithsonian -> Capitol Hill)
  out.push({
    pts: [
      [-28.5, 4.45],
      [-21.2, 4.82],
      [-15.6, 4.65],
      [-12.2, 3.25],
      [-6.5, 3.45],
      [-2.8, 3.56],
      [8.6, 3.57],
      [21.4, 3.58],
      [31.5, 3.52],
      [40.5, 3.49],
    ],
    width: 0.56,
    kind: 'avenue',
    minEra: 1,
    name: 'Independence Avenue Grand Corridor',
  });

  // 5. Iconic L'Enfant Diagonal Pennsylvania Avenue NW (Capitol -> Federal Triangle -> Treasury -> White House!)
  out.push({
    pts: [
      [25.6, -2.95],
      [21.35, -4.75],
      [14.55, -6.25],
      [8.7, -8.3],
      [2.8, -10.35],
      [-2.82, -12.28],
      [-5.6, -13.15],
    ],
    width: 0.56,
    kind: 'avenue',
    minEra: 1,
    name: 'Pennsylvania Avenue NW Diagonal',
  });

  // 6. Capitol Hill 1st Street East & East Capitol Street framing Supreme Court & Library of Congress
  out.push({
    pts: [
      [34.4, -12.5],
      [34.4, -4.7],
      [34.4, 3.5],
      [34.4, 12.5],
    ],
    width: 0.44,
    kind: 'avenue',
    minEra: 1,
    name: '1st Street East Capitol Hill',
  });
  out.push({
    pts: [
      [34.4, -0.75],
      [41.5, -0.75],
    ],
    width: 0.42,
    kind: 'avenue',
    minEra: 1,
    name: 'East Capitol Street',
  });

  // 7. Continuous 17th St NW, 14th St NW/SW, 7th St NW/SW & 3rd St NW/SW cross-arteries
  out.push(
    {
      pts: [
        [-13.68, -26.0],
        [-13.68, -14.5],
        [-13.69, -4.82],
        [-13.68, 2.85],
      ],
      width: 0.44,
      kind: 'avenue',
      minEra: 1,
      name: '17th Street NW',
    },
    {
      pts: [
        [-2.82, -26.0],
        [-2.82, -12.3],
        [-2.83, -4.81],
        [-2.83, 3.56],
        [-3.05, 11.2],
      ],
      width: 0.48,
      kind: 'avenue',
      minEra: 1,
      name: '14th Street Corridor',
    },
    {
      pts: [
        [11.67, -25.0],
        [11.67, -4.78],
        [11.67, 3.57],
        [11.68, 17.5],
      ],
      width: 0.44,
      kind: 'avenue',
      minEra: 1,
      name: '7th Street Corridor',
    },
    {
      pts: [
        [21.38, -24.5],
        [21.35, -4.8],
        [21.37, 3.58],
        [21.39, 12.0],
      ],
      width: 0.44,
      kind: 'avenue',
      minEra: 1,
      name: '3rd Street Corridor',
    }
  );

  // 8. West Potomac Park / Ohio Drive scenic waterfront promenade curving past Lincoln & Tidal Basin
  out.push({
    pts: [
      [-31.2, 4.4],
      [-28.4, 9.2],
      [-24.2, 13.6],
      [-18.6, 17.6],
      [-12.2, 20.6],
    ],
    width: 0.34,
    kind: 'street',
    minEra: 2,
    name: 'Ohio Drive West Potomac',
  });

  // 9. Virginia George Washington Memorial Parkway along the Arlington hillside west shore!
  out.push({
    pts: [
      [-43.5, 8.2],
      [-37.8, 15.6],
      [-31.8, 22.8],
      [-25.5, 29.8],
    ],
    width: 0.44,
    kind: 'avenue',
    minEra: 3,
    name: 'George Washington Memorial Parkway VA',
  });

  return out;
}

/**
 * Curates real OSM parks, plazas, and Wharf SW piers for buildRealWaterAndParks.
 * Excludes water polygons (handled via exact heightfield + Beer-Lambert water plane)
 * and prevents tree clutter on top of central Mall lawn & Reflecting Pool mirror!
 */
function buildCuratedDCPolygons(): RealPolygon[] {
  const out: RealPolygon[] = [];
  for (let i = 0; i < DC_REAL_POLYGONS.length; i++) {
    const p = DC_REAL_POLYGONS[i];
    if (p.kind === 'water') continue;

    // Skip inner Mall grass rectangles & far outer Rock Creek wedge so no isolated green patch floats in far NW void!
    if (
      p.name === 'National Mall' ||
      p.name === 'World War II Memorial' ||
      p.name === 'Rock Creek & Potomac Parkway'
    ) {
      continue;
    }

    // Compute centroid to guard against overlapping inner Reflecting Pool or far outer void edge
    let sx = 0;
    let sz = 0;
    for (const pt of p.pts) {
      sx += pt[0];
      sz += pt[1];
    }
    const cx = sx / p.pts.length;
    const cz = sz / p.pts.length;
    if (Math.abs(cx) > 38.0 || cz < -29.0 || cz > 31.0) continue;
    if (p.kind === 'park' && cx > -13.5 && cx < 21.5 && Math.abs(cz) < 2.2) continue;
    if (p.kind === 'park' && cx > -27.5 && cx < -15.5 && Math.abs(cz - 0.3) < 1.3) continue;

    out.push(p);
  }
  return out;
}

// ============================================================================
// 5. Bespoke Procedural Textures & America 250 Drone Constellation
// ============================================================================

function createBronzeCoronaTexture(scope: DisposableScope): {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
} {
  const size = 256;
  const cAlb = document.createElement('canvas');
  cAlb.width = size;
  cAlb.height = size;
  const ctxA = cAlb.getContext('2d')!;

  const cEm = document.createElement('canvas');
  cEm.width = size;
  cEm.height = size;
  const ctxE = cEm.getContext('2d')!;

  ctxA.fillStyle = '#3b2414';
  ctxA.fillRect(0, 0, size, size);
  const emGrad = ctxE.createLinearGradient(0, 0, 0, size);
  emGrad.addColorStop(0.0, '#6a4418');
  emGrad.addColorStop(0.5, '#f0b65a');
  emGrad.addColorStop(1.0, '#ffd485');
  ctxE.fillStyle = emGrad;
  ctxE.fillRect(0, 0, size, size);

  const cells = 12;
  const step = size / cells;
  ctxA.strokeStyle = '#9a6b39';
  ctxA.lineWidth = 4.2;
  ctxE.strokeStyle = '#120a04';
  ctxE.lineWidth = 5.2;

  for (let r = -1; r <= cells; r++) {
    for (let c = -1; c <= cells; c++) {
      const cx = (c + 0.5) * step;
      const cy = (r + 0.5) * step;
      const drawDiamond = (ctx: CanvasRenderingContext2D) => {
        ctx.beginPath();
        ctx.moveTo(cx, cy - step * 0.48);
        ctx.lineTo(cx + step * 0.48, cy);
        ctx.lineTo(cx, cy + step * 0.48);
        ctx.lineTo(cx - step * 0.48, cy);
        ctx.closePath();
        ctx.stroke();
      };
      drawDiamond(ctxA);
      drawDiamond(ctxE);

      ctxA.fillStyle = '#7c5228';
      ctxA.fillRect(cx - 2, cy - step * 0.48, 4, step * 0.96);
      ctxE.fillStyle = '#1a0e06';
      ctxE.fillRect(cx - 2, cy - step * 0.48, 4, step * 0.96);
    }
  }

  ctxA.fillStyle = '#8b5e31';
  ctxA.fillRect(0, 0, size, 12);
  ctxA.fillRect(0, size - 12, size, 12);
  ctxE.fillStyle = '#0c0703';
  ctxE.fillRect(0, 0, size, 12);
  ctxE.fillRect(0, size - 12, size, 12);

  const map = new THREE.CanvasTexture(cAlb);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(3, 1);
  map.colorSpace = THREE.SRGBColorSpace;
  map.userData.sharedAsset = false;
  scope.trackTexture(map);

  const emissiveMap = new THREE.CanvasTexture(cEm);
  emissiveMap.wrapS = THREE.RepeatWrapping;
  emissiveMap.wrapT = THREE.RepeatWrapping;
  emissiveMap.repeat.set(3, 1);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.userData.sharedAsset = false;
  scope.trackTexture(emissiveMap);

  return { map, emissiveMap };
}

function buildAmerica250DronePoints(): Array<{ x: number; y: number; z: number; colorHex?: string }> {
  const pts: Array<{ x: number; y: number; z: number; colorHex?: string }> = [];
  const glyphs: Record<string, string[]> = {
    '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
    '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
    '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  };

  const word = ['2', '5', '0'];
  const spacing = 0.85;
  const charGap = 5.4;
  const centerX = 4.0;
  const startX = centerX - charGap;
  const baseY = 16.5;
  const baseZ = -12.0;

  for (let ci = 0; ci < word.length; ci++) {
    const rows = glyphs[word[ci]];
    const cx = startX + ci * charGap;
    for (let r = 0; r < rows.length; r++) {
      for (let col = 0; col < rows[r].length; col++) {
        if (rows[r][col] === '1') {
          pts.push({
            x: cx + (col - 2) * spacing,
            y: baseY + (rows.length - 1 - r) * spacing,
            z: baseZ - Math.abs(ci - 1) * 0.9,
            colorHex: ci === 1 ? '#fff2cc' : '#ffd27a',
          });
        }
      }
    }
  }

  const starCount = 13;
  for (let i = 0; i < starCount; i++) {
    const u = i / (starCount - 1) - 0.5;
    const angle = u * Math.PI * 0.72;
    pts.push({
      x: centerX + Math.sin(angle) * 13.4,
      y: 20.6 + Math.cos(angle) * 3.8,
      z: baseZ - 1.5 + Math.abs(u) * 2.4,
      colorHex: i % 2 === 0 ? '#8ad0ff' : '#ffd884',
    });
  }

  return pts;
}

// ============================================================================
// 6. WashingtonMallMap Implementation (Full Real-OSM Federal City + 5 Eras!)
// ============================================================================

export function createWashingtonMallMap(): DioramaMapModule {
  const group = new THREE.Group();
  group.name = 'WashingtonMallMap';

  // Core world handles
  let terrainHandle: SeamlessTerrainHandle | null = null;
  let waterHandle: MiniatureWaterHandle | null = null;
  let cityDistrict: RealCityDistrictHandle | null = null;
  let roadNetwork: RealRoadNetworkHandle | null = null;
  let waterAndParks: RealWaterAndParksHandle | null = null;
  let radianceEarly: StreetlightRadianceHandle | null = null;
  let radianceCivilWar: StreetlightRadianceHandle | null = null;
  let radianceModern: StreetlightRadianceHandle | null = null;

  let weatherRig: WeatherParticleRigHandle | null = null;
  let fireworksRig: FireworksRigHandle | null = null;
  let droneRig: DroneConstellationHandle | null = null;
  let kitsRef: SceneKits | null = null;
  let audioCueCb: ((event: AudioCueEvent) => void) | null = null;

  // Era-transition scaffolding & slewing cranes
  const scaffoldRigs: Record<number, ScaffoldingRigHandle> = {};
  const transitionCranes: Array<{
    handle: TowerCraneHandle;
    forTargetEra: number;
    phaseOffset: number;
  }> = [];

  // Managed era-bound static hero props
  const eraProps: EraPropEntry[] = [];

  // Special historical-continuity handles
  let reflectingPoolUniforms: Record<string, THREE.IUniform> | null = null;
  let reflectingPoolGroup: THREE.Group | null = null;
  let cherrySpringGroup: THREE.Group | null = null;
  let cherrySummerGroup: THREE.Group | null = null;
  let cherryLitGroup: THREE.Group | null = null;
  let monumentUpperShaft: THREE.Group | null = null;
  let monumentDerrick: THREE.Group | null = null;
  let capitolDerrick: THREE.Group | null = null;
  let winterSnowAccents: THREE.Group | null = null;
  let fireworkFlashEnergy = 0;

  // Hero dynamic micro-life pools
  const vehicles: MovingVehicleSlot[] = [];
  const smokePuffs: SmokePuffSlot[] = [];
  const crowdFlashes: FlashSparkSlot[] = [];
  let trainHeadlightCone: THREE.Mesh | null = null;
  let anchorLanternGlow: THREE.Mesh | null = null;
  let jeffersonLight: THREE.PointLight | null = null;
  let lastBoundRadianceIdx = -1;
  let lastNightFactor = 0.12;
  const lightPoolRecords: Array<{ mat: THREE.MeshBasicMaterial; baseOpacity: number }> = [];

  // Scratch reflection light array (zero GC)
  const tmpReflLights: ReflectionLightSpec[] = [];

  /** Replaces canopy mesh material with streetlight-receiving nocturnal botanical resin material */
  const applyResinBotanicalCanopy = (
    tree: THREE.Group,
    canopyMat: THREE.MeshStandardMaterial
  ): void => {
    tree.traverse((child) => {
      if (child instanceof THREE.Mesh && child.geometry.attributes.color) {
        child.material = canopyMat;
      }
    });
  };

  /** Procedural pale crushed-granite gravel texture (#c8bfa8) for the twin National Mall promenades */
  const createMallGravelTexture = (scope: DisposableScope): THREE.CanvasTexture => {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const texRng = createRng(190201);

    ctx.fillStyle = '#c8bfa8';
    ctx.fillRect(0, 0, size, size);

    const bandGrad = ctx.createLinearGradient(0, 0, 0, size);
    bandGrad.addColorStop(0.0, 'rgba(130, 120, 102, 0.22)');
    bandGrad.addColorStop(0.18, 'rgba(225, 218, 200, 0.14)');
    bandGrad.addColorStop(0.5, 'rgba(214, 206, 188, 0.08)');
    bandGrad.addColorStop(0.82, 'rgba(225, 218, 200, 0.14)');
    bandGrad.addColorStop(1.0, 'rgba(130, 120, 102, 0.22)');
    ctx.fillStyle = bandGrad;
    ctx.fillRect(0, 0, size, size);

    for (let i = 0; i < 2400; i++) {
      const gx = texRng() * size;
      const gy = texRng() * size;
      const r = 0.7 + texRng() * 1.4;
      const tone = texRng();
      ctx.fillStyle =
        tone < 0.35
          ? 'rgba(138, 130, 114, 0.36)'
          : tone < 0.72
            ? 'rgba(232, 226, 212, 0.34)'
            : 'rgba(168, 158, 140, 0.30)';
      ctx.fillRect(gx, gy, r, r);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(14, 1);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.userData.sharedAsset = false;
    tex.needsUpdate = true;
    scope.trackTexture(tex);
    return tex;
  };

  const registerProp = (
    object: THREE.Object3D,
    minEra: number,
    maxEra: number,
    riseMode: EraPropEntry['riseMode'] = 'extrude'
  ): void => {
    const dist = Math.hypot(object.position.x - ANCHOR_X, object.position.z - ANCHOR_Z);
    const radialDelay = clamp01((dist - 2.4) / 38.0) * 0.42;
    eraProps.push({
      object,
      minEra,
      maxEra,
      baseY: object.position.y,
      baseScaleY: object.scale.y,
      radialDelay,
      riseMode,
    });
  };

  // --------------------------------------------------------------------------
  // Bespoke Museum-Grade Photo-Matched Hero Landmark Builders
  // --------------------------------------------------------------------------

  const buildPermanentAnchor = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const anchor = new THREE.Group();
    anchor.position.set(ANCHOR_X, ANCHOR_Y, ANCHOR_Z);

    const stoneMat = kits.materials.createSurfaceMaterial(
      'limestone',
      { color: '#cfc5b4', roughness: 0.78, baseY: ANCHOR_Y },
      scope
    );
    const darkStoneMat = kits.materials.createSurfaceMaterial(
      'limestone',
      { color: '#9c9282', roughness: 0.84, baseY: ANCHOR_Y },
      scope
    );
    const brassMat = kits.materials.createBrassMaterial(scope);
    const lanternMat = kits.materials.createEmissiveMaterial('#ffbe64', 3.4, scope, false);

    // Stepped circular carved-stone overlook terrace overlooking Tidal Basin & Monument
    const terrace = new THREE.Mesh(new THREE.CylinderGeometry(1.95, 2.2, 0.22, 24), stoneMat);
    terrace.position.y = 0.08;
    terrace.receiveShadow = true;
    terrace.castShadow = true;
    anchor.add(terrace);

    for (let i = 0; i < 7; i++) {
      const ang = lerp(Math.PI * 0.16, Math.PI * 0.84, i / 6);
      const bx = Math.cos(ang) * 1.82;
      const bz = Math.sin(ang) * 1.82;
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.38, 0.15), darkStoneMat);
      post.position.set(bx, 0.32, bz);
      post.rotation.y = -ang;
      post.castShadow = true;
      anchor.add(post);
    }

    // Stately American Witness Elm (receives baked warm streetlight bounce!)
    const elm = kits.arch.createFlockedResinTree(
      {
        height: 3.45,
        canopyRadius: 1.75,
        trunkColor: '#523b2a',
        foliageColor: '#32522d',
        tipColor: '#486c3e',
        clusters: 9,
        seed: 1793,
        hasLantern: true,
      },
      scope
    );
    const witnessCanopyMat = kits.materials.createResinMaterial(
      {
        color: '#d4e2ce',
        vertexColors: true,
        roughness: 0.89,
        metalness: 0.0,
        rimStrength: 0.16,
        dryBrushStrength: 0.05,
        creviceStrength: 0.26,
        baseY: ANCHOR_Y,
      },
      scope
    );
    applyResinBotanicalCanopy(elm, witnessCanopyMat);
    elm.position.set(-0.4, 0.16, -0.3);
    anchor.add(elm);

    // Carved 1793 Aquia Sandstone L'Enfant Survey Boundary Stone
    const stoneBase = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.44, 0.18, 8), darkStoneMat);
    stoneBase.position.set(0.95, 0.25, 0.42);
    stoneBase.castShadow = true;
    anchor.add(stoneBase);

    const boundaryShaft = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.84, 0.36), stoneMat);
    boundaryShaft.position.set(0.95, 0.76, 0.42);
    boundaryShaft.castShadow = true;
    boundaryShaft.receiveShadow = true;
    anchor.add(boundaryShaft);

    const boundaryCap = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.24, 4), stoneMat);
    boundaryCap.rotation.y = Math.PI / 4;
    boundaryCap.position.set(0.95, 1.30, 0.42);
    boundaryCap.castShadow = true;
    anchor.add(boundaryCap);

    const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.18, 0.04), brassMat);
    plaque.position.set(0.95, 0.82, 0.61);
    anchor.add(plaque);

    const surveyPost = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.04, 1.24, 8), brassMat);
    surveyPost.position.set(1.38, 0.78, 0.56);
    anchor.add(surveyPost);

    const surveyBulb = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.075, 0.20, 6), lanternMat);
    surveyBulb.position.set(1.38, 1.48, 0.56);
    anchorLanternGlow = surveyBulb;
    anchor.add(surveyBulb);

    const surveyCap = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.10, 6), brassMat);
    surveyCap.position.set(1.38, 1.62, 0.56);
    anchor.add(surveyCap);

    const benchSeat = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.09, 0.36), stoneMat);
    benchSeat.position.set(0.18, 0.44, 1.08);
    benchSeat.rotation.y = -0.18;
    benchSeat.castShadow = true;
    anchor.add(benchSeat);

    const onlookers = kits.arch.createMiniatureFigurineInstanced(
      [
        { x: 0.05, y: 0.18, z: 0.62, rotY: 0.3, scale: 0.95, colorHex: '#c89b6a' },
        { x: 0.48, y: 0.18, z: 0.72, rotY: -0.25, scale: 0.90, colorHex: '#6c8598' },
      ],
      scope
    );
    anchor.add(onlookers);

    const pool = kits.arch.createLightPool(3.0, '#ffc878', 0.36, scope);
    pool.position.set(0.25, 0.21, 0.2);
    anchor.add(pool);

    scope.trackObject(anchor, { trackMaterials: true });
    return anchor;
  };

  /** Era 0 (1793): Sandstone Foundation & Timber Scaffolding of U.S. Capitol */
  const buildCapitol1793Foundation = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    const baseY = sampleDCHeight(CAPITOL_X, CAPITOL_Z);
    g.position.set(CAPITOL_X, baseY, CAPITOL_Z);

    const stoneMat = kits.materials.createSurfaceMaterial(
      'limestone',
      { color: '#d8cbb4', roughness: 0.84, repeat: [3, 1], baseY },
      scope
    );
    const woodMat = kits.materials.createSurfaceMaterial(
      'timber_plank',
      { color: '#84603e', roughness: 0.9, baseY },
      scope
    );
    const lanternMat = kits.materials.createEmissiveMaterial('#ffb554', 3.4, scope);
    const fireMat = kits.materials.createEmissiveMaterial('#ff7b32', 3.8, scope);

    const terrace = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.45, 7.6), stoneMat);
    terrace.position.y = 0.22;
    terrace.receiveShadow = true;
    terrace.castShadow = true;
    g.add(terrace);

    const northWingWall = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1.45, 2.3), stoneMat);
    northWingWall.position.set(0, 1.08, -2.2);
    northWingWall.castShadow = true;
    northWingWall.receiveShadow = true;
    g.add(northWingWall);

    const rotundaBase = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.6, 0.68, 16), stoneMat);
    rotundaBase.position.set(0, 0.74, 0);
    rotundaBase.castShadow = true;
    g.add(rotundaBase);

    const southFooting = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.56, 2.1), stoneMat);
    southFooting.position.set(0, 0.68, 2.2);
    southFooting.castShadow = true;
    g.add(southFooting);

    const poleGeo = new THREE.CylinderGeometry(0.045, 0.055, 2.9, 6);
    for (let ix = -2; ix <= 2; ix++) {
      for (const sz of [-3.55, -0.85]) {
        const pole = new THREE.Mesh(poleGeo, woodMat);
        pole.position.set(ix * 0.92, 1.68, sz);
        pole.castShadow = true;
        g.add(pole);
      }
    }
    for (const wy of [1.4, 2.35]) {
      const p1 = new THREE.Mesh(new THREE.BoxGeometry(4.1, 0.07, 0.42), woodMat);
      p1.position.set(0, wy, -3.45);
      g.add(p1);
      const p2 = new THREE.Mesh(new THREE.BoxGeometry(4.1, 0.07, 0.42), woodMat);
      p2.position.set(0, wy, -0.95);
      g.add(p2);
    }

    const derrickMast = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 3.8, 6), woodMat);
    derrickMast.position.set(-1.3, 2.2, -0.5);
    derrickMast.castShadow = true;
    g.add(derrickMast);
    const derrickBoom = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.065, 2.9, 6), woodMat);
    derrickBoom.position.set(-0.4, 3.05, -1.3);
    derrickBoom.rotation.z = -0.68;
    derrickBoom.rotation.y = 0.55;
    g.add(derrickBoom);

    for (let i = 0; i < 6; i++) {
      const blk = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.32, 0.36), stoneMat);
      blk.position.set(-3.1 + (i % 3) * 0.62, 0.2 + Math.floor(i / 3) * 0.32, 1.2 + (i % 2) * 0.45);
      blk.rotation.y = (i * 0.25) % 0.6;
      blk.castShadow = true;
      g.add(blk);
    }

    const cornerstoneGlow = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.38, 0.46), stoneMat);
    cornerstoneGlow.position.set(1.85, 0.64, 3.1);
    g.add(cornerstoneGlow);
    const cLantern = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.08, 0.24, 6), lanternMat);
    cLantern.position.set(1.85, 0.96, 3.1);
    g.add(cLantern);
    const cPool = kits.arch.createLightPool(3.2, '#ffbd60', 0.60, scope);
    cPool.position.set(1.85, 0.46, 3.1);
    g.add(cPool);

    const ember = new THREE.Mesh(new THREE.DodecahedronGeometry(0.22, 0), fireMat);
    ember.position.set(-3.2, 0.22, -1.0);
    g.add(ember);
    const firePool = kits.arch.createLightPool(2.6, '#ff9440', 0.55, scope);
    firePool.position.set(-3.2, 0.08, -1.0);
    g.add(firePool);

    g.add(kits.arch.createContactShadow(7.0, 9.0, 0.55, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  /** Era 1–4 (1863–2026): Photo-Matched U.S. Capitol with Ribbed Cast-Iron Dome & 360° Wings */
  const buildUSCapitol = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    const baseY = sampleDCHeight(CAPITOL_X, CAPITOL_Z);
    g.position.set(CAPITOL_X, baseY, CAPITOL_Z);
    // Face West (-X) straight down the National Mall axis!
    g.rotation.y = -Math.PI / 2;

    const marbleMat = kits.materials.createSurfaceMaterial(
      'marble',
      {
        color: '#f1ece2',
        roughness: 0.56,
        emissive: '#4d412f',
        emissiveIntensity: 0.16,
        nightEmissive: true,
        baseY,
      },
      scope
    );
    const domeIronMat = kits.materials.createResinMaterial(
      {
        color: '#f6f3ec',
        roughness: 0.48,
        metalness: 0.08,
        emissive: '#62523a',
        emissiveIntensity: 0.28,
        nightEmissive: true,
        dryBrushStrength: 0.16,
        baseY,
      },
      scope
    );
    const bronzeMat = kits.materials.createResinMaterial(
      { color: '#4f5e52', roughness: 0.45, metalness: 0.62, baseY },
      scope
    );
    const winMat = kits.materials.createWindowMaterial('colonial', '#fff2d8', 2.2, scope);
    const warmGlowMat = kits.materials.createEmissiveMaterial('#ffdfb0', 2.4, scope);

    // Grand West Front stepped marble terrace (real proportion: ~7.8u N-S × 3.8u E-W, soaring dome ~7.6u)
    const westTerrace = new THREE.Mesh(new THREE.BoxGeometry(8.6, 0.58, 4.1), marbleMat);
    westTerrace.position.set(0, 0.29, 0.25);
    westTerrace.castShadow = true;
    westTerrace.receiveShadow = true;
    g.add(westTerrace);

    for (let s = 0; s < 3; s++) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(3.4 - s * 0.24, 0.18, 0.52), marbleMat);
      step.position.set(0, 0.09 + s * 0.18, 2.45 - s * 0.22);
      step.castShadow = true;
      g.add(step);
    }

    const centerBlock = kits.arch.createClassicalMonument(
      {
        width: 4.1,
        depth: 2.8,
        height: 1.95,
        columnsX: 8,
        columnsZ: 4,
        hasDome: true,
        domeRadius: 1.24,
        domeHeight: 3.65,
        hasPediment: true,
        marbleColor: '#f2ede3',
      },
      scope
    );
    centerBlock.position.y = 0.54;
    g.add(centerBlock);

    // Extra sculpted vertical cast-iron dome ribs + peristyle tholos columns + Statue of Freedom!
    const domeCenterY = 0.54 + 0.56 + 1.95 * 0.9 + 0.38 + 0.30 + 3.65 * 0.36;
    const domeScaleY = (3.65 * 0.52) / 1.24;
    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * Math.PI * 2;
      const rib = new THREE.Mesh(new THREE.TorusGeometry(1.20, 0.036, 5, 14, Math.PI * 0.48), domeIronMat);
      rib.position.y = domeCenterY;
      rib.scale.y = domeScaleY;
      rib.rotation.y = ang;
      g.add(rib);
    }

    const tholosBaseY = domeCenterY + 3.65 * 0.49;
    const tholosH = 3.65 * 0.22;
    const tholosColMat = kits.materials.createResinMaterial(
      { color: '#e4ded2', roughness: 0.58, creviceStrength: 0.40, baseY },
      scope
    );
    for (let tc = 0; tc < 12; tc++) {
      const ang = (tc / 12) * Math.PI * 2;
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.032, tholosH, 6), tholosColMat);
      col.position.set(Math.cos(ang) * 0.34, tholosBaseY + tholosH * 0.5, Math.sin(ang) * 0.34);
      g.add(col);
    }

    const statueY = tholosBaseY + tholosH + 0.24;
    const statue = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.10, 0.48, 8), bronzeMat);
    statue.position.y = statueY + 0.24;
    g.add(statue);
    const haloRing = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.022, 6, 12), warmGlowMat);
    haloRing.rotation.x = Math.PI / 2;
    haloRing.position.y = statueY + 0.04;
    g.add(haloRing);

    // Symmetrical Senate (North) & House (South) Neoclassical Wings (360° portico rigor)
    const pedShape = new THREE.Shape();
    pedShape.moveTo(-1.12, 0);
    pedShape.lineTo(0, 0.46);
    pedShape.lineTo(1.12, 0);
    pedShape.closePath();
    const wingPedGeo = new THREE.ExtrudeGeometry(pedShape, {
      depth: 0.26,
      bevelEnabled: true,
      bevelSize: 0.025,
      bevelThickness: 0.025,
    });

    for (const sx of [-3.22, 3.22]) {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(2.68, 1.85, 2.55), marbleMat);
      wing.position.set(sx, 0.58 + 0.92, -0.04);
      wing.castShadow = true;
      wing.receiveShadow = true;
      g.add(wing);

      const wingCornice = new THREE.Mesh(new THREE.BoxGeometry(2.90, 0.18, 2.75), marbleMat);
      wingCornice.position.set(sx, 0.58 + 1.92, -0.04);
      wingCornice.castShadow = true;
      g.add(wingCornice);

      for (const zSign of [1, -1]) {
        const wingWin = new THREE.Mesh(new THREE.PlaneGeometry(2.15, 1.18), winMat);
        wingWin.position.set(sx, 0.58 + 0.94, -0.04 + zSign * 1.29);
        if (zSign < 0) wingWin.rotation.y = Math.PI;
        g.add(wingWin);

        for (let c = 0; c < 5; c++) {
          const cx = sx + (c / 4 - 0.5) * 1.95;
          const col = new THREE.Mesh(new THREE.CylinderGeometry(0.064, 0.076, 1.72, 8), marbleMat);
          col.position.set(cx, 0.58 + 0.86, -0.04 + zSign * 1.46);
          col.castShadow = true;
          g.add(col);
        }

        const ped = new THREE.Mesh(wingPedGeo, marbleMat);
        ped.position.set(sx, 0.58 + 1.98, -0.04 + zSign * 1.28 - (zSign > 0 ? 0.11 : 0.15));
        ped.castShadow = true;
        g.add(ped);
      }

      const outSign = sx > 0 ? 1 : -1;
      const endWin = new THREE.Mesh(new THREE.PlaneGeometry(1.95, 1.18), winMat);
      endWin.position.set(sx + outSign * 1.36, 0.58 + 0.94, -0.04);
      endWin.rotation.y = outSign > 0 ? Math.PI / 2 : -Math.PI / 2;
      g.add(endWin);

      for (let c = 0; c < 5; c++) {
        const cz = -0.04 + (c / 4 - 0.5) * 1.82;
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.064, 0.076, 1.72, 8), marbleMat);
        col.position.set(sx + outSign * 1.50, 0.58 + 0.86, cz);
        col.castShadow = true;
        g.add(col);
      }
    }

    const glowPool = kits.arch.createLightPool(6.4, '#ffe0a8', 0.54, scope);
    glowPool.position.set(0, 0.60, 1.6);
    g.add(glowPool);

    // Authentic 1863 Civil War Dome Construction Derrick (photo-matched to dc_1863_capitol.jpg, Era 1 only!)
    const derrick = new THREE.Group();
    const timberMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#7a5738' }, scope);
    const crownTower = new THREE.Mesh(new THREE.BoxGeometry(0.45, 2.2, 0.45), timberMat);
    crownTower.position.set(0, statueY + 0.45, 0);
    derrick.add(crownTower);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.09, 4.6, 6), timberMat);
    mast.position.set(-2.2, 3.0, 1.5);
    mast.castShadow = true;
    derrick.add(mast);
    const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 3.4, 6), timberMat);
    boom.position.set(-1.1, 4.5, 0.8);
    boom.rotation.z = -0.62;
    boom.rotation.y = 0.45;
    derrick.add(boom);
    capitolDerrick = derrick;
    g.add(derrick);

    g.add(kits.arch.createContactShadow(9.4, 5.0, 0.58, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  /** Era 1–4: Slender Towering 555-ft Washington Monument w/ Authentic 152-ft Color Line! */
  const buildWashingtonMonument = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    const baseY = sampleDCHeight(MONUMENT_X, MONUMENT_Z);
    g.position.set(MONUMENT_X, baseY, MONUMENT_Z);

    // Subtle warm marble uplight glow so the Monument shines heroically like dc_2026_mall_night.jpg!
    const lowerMarbleMat = kits.materials.createSurfaceMaterial(
      'marble',
      {
        color: '#e8dbc4',
        roughness: 0.64,
        emissive: '#584732',
        emissiveIntensity: 0.24,
        nightEmissive: true,
        repeat: [1, 2],
        baseY,
      },
      scope
    );
    const upperMarbleMat = kits.materials.createSurfaceMaterial(
      'marble',
      {
        color: '#e8ecf2',
        roughness: 0.52,
        emissive: '#525763',
        emissiveIntensity: 0.22,
        nightEmissive: true,
        repeat: [1, 4],
        baseY: baseY + 2.95,
      },
      scope
    );
    const plazaMat = kits.materials.createSurfaceMaterial(
      'limestone',
      { color: '#c8c0b4', roughness: 0.78, baseY },
      scope
    );
    const redBeaconMat = kits.materials.createEmissiveMaterial('#ff4942', 3.4, scope);
    const apexWinMat = kits.materials.createEmissiveMaterial('#ffe9b8', 2.8, scope);

    // Circular grassy knoll ring walk & stepped marble plinth
    const ringWalk = new THREE.Mesh(new THREE.RingGeometry(2.15, 2.55, 32), plazaMat);
    ringWalk.rotation.x = -Math.PI / 2;
    ringWalk.position.y = 0.05;
    ringWalk.receiveShadow = true;
    g.add(ringWalk);

    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 1.85, 0.30, 24), plazaMat);
    plinth.position.y = 0.15;
    plinth.receiveShadow = true;
    plinth.castShadow = true;
    g.add(plinth);

    // Slender photo-faithful shaft (aspect ratio ~10:1 matching dc_2026_mall_aerial.jpg!)
    const lowerH = 2.95;
    const lowerGeo = new THREE.CylinderGeometry(0.56, 0.70, lowerH, 4);
    lowerGeo.rotateY(Math.PI / 4);
    const lowerShaft = new THREE.Mesh(lowerGeo, lowerMarbleMat);
    lowerShaft.position.y = 0.30 + lowerH * 0.5;
    lowerShaft.castShadow = true;
    lowerShaft.receiveShadow = true;
    g.add(lowerShaft);

    const seamRing = new THREE.Mesh(
      new THREE.BoxGeometry(0.82, 0.05, 0.82),
      kits.materials.createResinMaterial({ color: '#aba294', roughness: 0.85, baseY }, scope)
    );
    seamRing.position.y = 0.30 + lowerH;
    g.add(seamRing);

    // 1863 Civil War Unfinished Stump Timber Derrick (Era 1 ONLY!)
    const derrick = new THREE.Group();
    derrick.position.y = 0.30 + lowerH;
    const timberMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#785436' }, scope);
    const dCap = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.12, 0.88), timberMat);
    dCap.position.y = 0.06;
    derrick.add(dCap);
    const dMast = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 1.55, 6), timberMat);
    dMast.position.set(-0.18, 0.84, 0.14);
    dMast.castShadow = true;
    derrick.add(dMast);
    const dBoom = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.045, 1.45, 6), timberMat);
    dBoom.position.set(0.24, 1.15, -0.05);
    dBoom.rotation.z = -0.82;
    derrick.add(dBoom);
    for (let i = 0; i < 4; i++) {
      const blk = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.24, 0.28), lowerMarbleMat);
      blk.position.set(1.2 + (i % 2) * 0.40, -lowerH + 0.12 + Math.floor(i / 2) * 0.24, 0.82);
      blk.rotation.y = i * 0.3;
      blk.castShadow = true;
      derrick.add(blk);
    }
    monumentDerrick = derrick;
    g.add(derrick);

    // Completed 555-ft Upper Shaft (1884–2026) + Pyramidion + 8 Observation Windows + Ruby Beacons
    const upper = new THREE.Group();
    upper.position.y = 0.30 + lowerH;
    const upperH = 6.75;
    const upperGeo = new THREE.CylinderGeometry(0.34, 0.56, upperH, 4);
    upperGeo.rotateY(Math.PI / 4);
    const upperMesh = new THREE.Mesh(upperGeo, upperMarbleMat);
    upperMesh.position.y = upperH * 0.5;
    upperMesh.castShadow = true;
    upperMesh.receiveShadow = true;
    upper.add(upperMesh);

    const pyrH = 1.15;
    const pyrGeo = new THREE.ConeGeometry(0.34, pyrH, 4);
    pyrGeo.rotateY(Math.PI / 4);
    const pyrMesh = new THREE.Mesh(pyrGeo, upperMarbleMat);
    pyrMesh.position.y = upperH + pyrH * 0.5;
    pyrMesh.castShadow = true;
    upper.add(pyrMesh);

    const winGeo = new THREE.PlaneGeometry(0.085, 0.065);
    const obsY = upperH - 0.16;
    const faceOff = 0.248;
    for (let f = 0; f < 4; f++) {
      const ang = (f * Math.PI) / 2;
      for (const side of [-0.085, 0.085]) {
        const w = new THREE.Mesh(winGeo, apexWinMat);
        w.position.set(
          Math.sin(ang) * faceOff + Math.cos(ang) * side,
          obsY,
          Math.cos(ang) * faceOff - Math.sin(ang) * side
        );
        w.rotation.y = ang;
        upper.add(w);
      }
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.036, 6, 6), redBeaconMat);
      b.position.set(Math.sin(ang) * 0.26, upperH + 0.06, Math.cos(ang) * 0.26);
      upper.add(b);
    }

    const tipGlint = new THREE.Mesh(
      new THREE.ConeGeometry(0.05, 0.14, 4),
      kits.materials.createBrassMaterial(scope)
    );
    tipGlint.rotation.y = Math.PI / 4;
    tipGlint.position.y = upperH + pyrH + 0.03;
    upper.add(tipGlint);

    monumentUpperShaft = upper;
    g.add(upper);

    const pool = kits.arch.createLightPool(3.4, '#ffe5b8', 0.34, scope);
    pool.position.y = 0.32;
    g.add(pool);

    g.add(kits.arch.createContactShadow(3.8, 3.8, 0.56, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  /** Era 2–4: Photo-Matched Greek-Doric Lincoln Memorial (w/ Raised Attic Skylight Clerestory!) */
  const buildLincolnMemorial = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    const baseY = sampleDCHeight(LINCOLN_X, LINCOLN_Z);
    g.position.set(LINCOLN_X, baseY, LINCOLN_Z);
    // Rotate +PI/2 so front sanctuary & grand East steps face straight down the Reflecting Pool (+X)!
    g.rotation.y = Math.PI / 2;

    const marbleMat = kits.materials.createSurfaceMaterial(
      'marble',
      {
        color: '#f4efe5',
        roughness: 0.52,
        emissive: '#584b36',
        emissiveIntensity: 0.20,
        nightEmissive: true,
        baseY,
      },
      scope
    );
    const skylightMat = kits.materials.createResinMaterial(
      { color: '#6b8598', roughness: 0.26, metalness: 0.38, baseY },
      scope
    );
    const sanctMat = kits.materials.createEmissiveMaterial('#ffdfa6', 2.45, scope);

    // Broad classical Colorado marble Doric temple (36-column peristyle!)
    const temple = kits.arch.createClassicalMonument(
      {
        width: 3.45,
        depth: 2.38,
        height: 1.62,
        columnsX: 10,
        columnsZ: 6,
        hasDome: false,
        hasPediment: false,
        marbleColor: '#f3eee4',
      },
      scope
    );
    temple.position.y = 0.28;
    g.add(temple);

    // Distinctive raised attic clerestory box & 3 pitched skylight bays (directly from dc_2026_mall_axis_aerial.jpg!)
    const atticY = 0.28 + 0.38 + 1.62 * 0.9 + 0.36;
    const atticBox = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.32, 1.56), marbleMat);
    atticBox.position.y = atticY;
    atticBox.castShadow = true;
    g.add(atticBox);

    for (let b = -1; b <= 1; b++) {
      const sky = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 1.32, 3), skylightMat);
      sky.rotation.x = Math.PI / 2;
      sky.position.set(b * 0.78, atticY + 0.20, 0);
      g.add(sky);
    }

    // Warm golden sanctuary + seated Abraham Lincoln marble statue
    const sanctGlow = new THREE.Mesh(new THREE.PlaneGeometry(2.15, 1.18), sanctMat);
    sanctGlow.position.set(0, 1.38, 0.84);
    g.add(sanctGlow);

    const pedestal = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.38, 0.22), marbleMat);
    pedestal.position.set(0, 0.92, 0.96);
    g.add(pedestal);
    const seatedStatue = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.50, 0.18), marbleMat);
    seatedStatue.position.set(0, 1.34, 0.98);
    g.add(seatedStatue);
    const statHead = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8), marbleMat);
    statHead.position.set(0, 1.66, 0.98);
    g.add(statHead);

    // Cascading East approach steps descending toward Reflecting Pool
    for (let s = 0; s < 4; s++) {
      const stepW = 2.65 + s * 0.20;
      const step = new THREE.Mesh(new THREE.BoxGeometry(stepW, 0.12, 0.38), marbleMat);
      step.position.set(0, 0.62 - s * 0.14, 1.52 + s * 0.32);
      step.castShadow = true;
      step.receiveShadow = true;
      g.add(step);
    }

    const pool = kits.arch.createLightPool(3.8, '#ffdfb0', 0.36, scope);
    pool.position.set(0, 0.08, 1.6);
    g.add(pool);

    g.add(kits.arch.createContactShadow(4.6, 4.2, 0.60, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  /** Era 1–4: The White House (1600 Pennsylvania Ave NW) Directly North of The Ellipse & Monument! */
  const buildWhiteHouse = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    const baseY = sampleDCHeight(WHITE_HOUSE_X, WHITE_HOUSE_Z);
    g.position.set(WHITE_HOUSE_X, baseY, WHITE_HOUSE_Z);

    const whiteMat = kits.materials.createSurfaceMaterial(
      'marble',
      {
        color: '#f5f2eb',
        roughness: 0.54,
        emissive: '#584b36',
        emissiveIntensity: 0.20,
        nightEmissive: true,
        baseY,
      },
      scope
    );
    const winMat = kits.materials.createWindowMaterial('colonial', '#fff1d2', 2.2, scope);
    const lawnMat = kits.materials.createResinMaterial({ color: '#33522c', roughness: 0.92, baseY }, scope);

    // South Lawn emerald oval & fountain pad
    const southLawn = new THREE.Mesh(new THREE.CylinderGeometry(2.15, 2.25, 0.08, 24), lawnMat);
    southLawn.position.set(0, 0.04, 1.65);
    southLawn.receiveShadow = true;
    g.add(southLawn);

    // Central Executive Residence Mansion
    const main = new THREE.Mesh(new THREE.BoxGeometry(2.55, 1.12, 1.48), whiteMat);
    main.position.y = 0.56;
    main.castShadow = true;
    main.receiveShadow = true;
    g.add(main);

    const cornice = new THREE.Mesh(new THREE.BoxGeometry(2.70, 0.14, 1.62), whiteMat);
    cornice.position.y = 1.15;
    g.add(cornice);

    // Iconic semicircular South Portico facing The Ellipse (+Z)
    const southDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.56, 1.06, 14, 1, false, -Math.PI * 0.5, Math.PI), whiteMat);
    southDrum.position.set(0, 0.53, 0.72);
    southDrum.castShadow = true;
    g.add(southDrum);
    for (let c = 0; c < 6; c++) {
      const ang = lerp(-Math.PI * 0.42, Math.PI * 0.42, c / 5);
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.042, 1.02, 7), whiteMat);
      col.position.set(Math.sin(ang) * 0.64, 0.52, 0.72 + Math.cos(ang) * 0.64);
      g.add(col);
    }

    // North Portico facing Lafayette Square (-Z)
    const northPort = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.06, 0.44), whiteMat);
    northPort.position.set(0, 0.53, -0.92);
    g.add(northPort);

    // East & West Colonnade Pavilion Wings (West Wing / Oval Office & East Wing)
    for (const sx of [-1.95, 1.95]) {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.58, 0.72), whiteMat);
      wing.position.set(sx, 0.29, 0.05);
      wing.castShadow = true;
      g.add(wing);
    }

    // Warm Palladian windows
    for (const sz of [-0.75, 0.75]) {
      const win = new THREE.Mesh(new THREE.PlaneGeometry(2.15, 0.72), winMat);
      win.position.set(0, 0.58, sz);
      if (sz < 0) win.rotation.y = Math.PI;
      g.add(win);
    }

    const pool = kits.arch.createLightPool(4.6, '#ffe0a8', 0.54, scope);
    pool.position.set(0, 0.09, 0.75);
    g.add(pool);

    g.add(kits.arch.createContactShadow(5.6, 2.8, 0.55, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  /** Era 1–4 / 2–4: Treasury Building (East of White House) & Eisenhower EOB (West of White House) */
  const buildWhiteHouseFlanks = (
    x: number,
    z: number,
    isMansard: boolean,
    scope: DisposableScope,
    kits: SceneKits
  ): THREE.Group => {
    const g = new THREE.Group();
    const baseY = sampleDCHeight(x, z);
    g.position.set(x, baseY, z);

    const stoneMat = kits.materials.createSurfaceMaterial(
      'limestone',
      { color: isMansard ? '#cbc6bc' : '#dfd8ca', roughness: 0.68, baseY },
      scope
    );
    const roofMat = kits.materials.createResinMaterial(
      { color: isMansard ? '#424c54' : '#7b7870', roughness: 0.72, baseY },
      scope
    );
    const winMat = kits.materials.createWindowMaterial('colonial', '#ffebc8', 1.85, scope);

    const w = 1.95;
    const d = 2.75;
    const h = isMansard ? 1.45 : 1.32;
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), stoneMat);
    body.position.y = h * 0.5;
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);

    const roof = new THREE.Mesh(
      isMansard ? new THREE.CylinderGeometry(w * 0.44, w * 0.66, 0.42, 4) : new THREE.BoxGeometry(w + 0.14, 0.14, d + 0.14),
      roofMat
    );
    if (isMansard) {
      roof.rotation.y = Math.PI / 4;
      roof.scale.set(1.0, 1.0, d / w);
      roof.position.y = h + 0.21;
    } else {
      roof.position.y = h + 0.07;
    }
    roof.castShadow = true;
    g.add(roof);

    for (const sx of [-w * 0.5 - 0.02, w * 0.5 + 0.02]) {
      const win = new THREE.Mesh(new THREE.PlaneGeometry(d * 0.84, h * 0.68), winMat);
      win.position.set(sx, h * 0.52, 0);
      win.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2;
      g.add(win);
    }

    // Ionic colonnade facing 15th St (Treasury) or Second Empire pavilions (Eisenhower)
    for (let c = 0; c < 6; c++) {
      const cz = (c / 5 - 0.5) * (d * 0.78);
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.050, h * 0.9, 7), stoneMat);
      col.position.set(isMansard ? -w * 0.54 : w * 0.54, h * 0.48, cz);
      g.add(col);
    }

    g.add(kits.arch.createContactShadow(w + 0.5, d + 0.5, 0.52, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  /** Era 2–4: Old Post Office Romanesque Clock Tower (Visible in 1922, 1963 & 2026 real photos!) */
  const buildOldPostOfficeTower = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    const baseY = sampleDCHeight(OLD_POST_X, OLD_POST_Z);
    g.position.set(OLD_POST_X, baseY, OLD_POST_Z);

    const graniteMat = kits.materials.createSurfaceMaterial(
      'limestone',
      { color: '#b5aa9a', roughness: 0.78, baseY },
      scope
    );
    const roofMat = kits.materials.createResinMaterial({ color: '#8e4535', roughness: 0.76, baseY }, scope);
    const clockMat = kits.materials.createEmissiveMaterial('#ffe4a6', 2.6, scope);
    const winMat = kits.materials.createWindowMaterial('colonial', '#ffe8be', 1.8, scope);

    const base = new THREE.Mesh(new THREE.BoxGeometry(1.75, 1.55, 1.45), graniteMat);
    base.position.y = 0.78;
    base.castShadow = true;
    base.receiveShadow = true;
    g.add(base);

    const baseRoof = new THREE.Mesh(new THREE.ConeGeometry(1.18, 0.45, 4), roofMat);
    baseRoof.rotation.y = Math.PI / 4;
    baseRoof.scale.set(1.05, 1, 0.9);
    baseRoof.position.y = 1.78;
    g.add(baseRoof);

    // Tall 315-ft Romanesque stone clock tower rising proudly over Federal Triangle!
    const tower = new THREE.Mesh(new THREE.BoxGeometry(0.56, 3.65, 0.56), graniteMat);
    tower.position.set(0, 1.82, 0.35);
    tower.castShadow = true;
    g.add(tower);

    const spire = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.95, 4), roofMat);
    spire.rotation.y = Math.PI / 4;
    spire.position.set(0, 4.12, 0.35);
    spire.castShadow = true;
    g.add(spire);

    // 4 Illuminated clock faces
    for (let f = 0; f < 4; f++) {
      const ang = (f * Math.PI) / 2;
      const clk = new THREE.Mesh(new THREE.CircleGeometry(0.14, 12), clockMat);
      clk.position.set(Math.sin(ang) * 0.29, 3.18, 0.35 + Math.cos(ang) * 0.29);
      clk.rotation.y = ang;
      g.add(clk);
    }

    const win = new THREE.Mesh(new THREE.PlaneGeometry(1.45, 1.05), winMat);
    win.position.set(0, 0.80, 0.74);
    g.add(win);

    g.add(kits.arch.createContactShadow(2.2, 1.9, 0.54, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  /** Era 2–4 & 3–4: Supreme Court & Copper-Domed Library of Congress Behind U.S. Capitol! */
  const buildCapitolHillIcons = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();

    // 1. U.S. Supreme Court (1935 pure white marble Corinthian temple at 36.97, -2.04)
    const sc = kits.arch.createClassicalMonument(
      {
        width: 2.55,
        depth: 2.85,
        height: 1.48,
        columnsX: 6,
        columnsZ: 4,
        hasDome: false,
        hasPediment: true,
        marbleColor: '#f3efe6',
      },
      scope
    );
    sc.position.set(SUPREME_X, sampleDCHeight(SUPREME_X, SUPREME_Z), SUPREME_Z);
    sc.rotation.y = -Math.PI / 2;
    g.add(sc);

    // 2. Library of Congress Thomas Jefferson Building (1897 Beaux-Arts verdigris-copper & gold dome at 36.54, 1.48)
    const locBaseY = sampleDCHeight(LOC_X, LOC_Z);
    const loc = kits.arch.createClassicalMonument(
      {
        width: 2.75,
        depth: 2.55,
        height: 1.52,
        columnsX: 6,
        columnsZ: 4,
        hasDome: true,
        domeRadius: 0.72,
        domeHeight: 1.35,
        hasPediment: true,
        marbleColor: '#dfd7c9',
      },
      scope
    );
    // Tint copper dome gracefully with verdigris + gold ribs
    const copperMat = kits.materials.createSurfaceMaterial(
      'verdigris_copper',
      { color: '#588a78', roughness: 0.52, metalness: 0.35, baseY: locBaseY + 1.8 },
      scope
    );
    const locDomeCap = new THREE.Mesh(new THREE.SphereGeometry(0.74, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), copperMat);
    locDomeCap.position.y = 2.62;
    loc.add(locDomeCap);
    loc.position.set(LOC_X, locBaseY, LOC_Z);
    loc.rotation.y = -Math.PI / 2;
    g.add(loc);

    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  /** Era 2–4: Mirror-Still Reflecting Pool (Exact OSM Span -26.32..-16.03) */
  const buildReflectingPool = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    const poolCenterX = -21.18;
    const poolCenterZ = 0.28;
    const poolLen = 10.3;
    const poolWid = 1.24;
    const baseY = 0.54;
    g.position.set(poolCenterX, baseY, poolCenterZ);

    const copingMat = kits.materials.createSurfaceMaterial(
      'limestone',
      { color: '#dcd5c9', roughness: 0.68, baseY },
      scope
    );

    const rimH = 0.12;
    const rimT = 0.22;
    for (const sz of [-1, 1]) {
      const longRim = new THREE.Mesh(new THREE.BoxGeometry(poolLen + rimT * 2, rimH, rimT), copingMat);
      longRim.position.set(0, rimH * 0.5, sz * (poolWid * 0.5 + rimT * 0.5));
      longRim.castShadow = true;
      longRim.receiveShadow = true;
      g.add(longRim);
    }
    for (const sx of [-1, 1]) {
      const endRim = new THREE.Mesh(new THREE.BoxGeometry(rimT, rimH, poolWid), copingMat);
      endRim.position.set(sx * (poolLen * 0.5 + rimT * 0.5), rimH * 0.5, 0);
      endRim.castShadow = true;
      endRim.receiveShadow = true;
      g.add(endRim);
    }

    const shared = kits.materials.sharedUniforms;
    const poolUniforms: Record<string, THREE.IUniform> = {
      uTime: { value: 0 },
      uNightFactor: { value: 0.78 },
      uSunDir: { value: new THREE.Vector3(0.4, 0.6, 0.5).normalize() },
      uSunColor: { value: new THREE.Color('#ffd8a6') },
      uHorizonColor: { value: new THREE.Color('#0a152c') },
      uBlossomTint: { value: 0.0 },
      uMarchGlow: { value: 0.0 },
      uFireworkFlash: { value: 0.0 },
      uRevealCenter: shared.uRevealCenter,
      uRevealRadius: shared.uRevealRadius,
      uRevealSoftness: shared.uRevealSoftness,
      uWetness: shared.uWetness,
      uCelebrationCenter: shared.uCelebrationCenter,
      uCelebrationRadius: shared.uCelebrationRadius,
      uCelebrationIntensity: shared.uCelebrationIntensity,
      uCelebrationColor: shared.uCelebrationColor,
    };
    reflectingPoolUniforms = poolUniforms;

    const waterGeo = new THREE.PlaneGeometry(poolLen, poolWid, 32, 8);
    waterGeo.rotateX(-Math.PI / 2);
    scope.trackGeometry(waterGeo);

    const waterMat = new THREE.ShaderMaterial({
      uniforms: poolUniforms,
      transparent: true,
      depthWrite: true,
      vertexShader: /* glsl */ `
        varying vec2 vPoolUv;
        varying vec3 vWorldPos;
        void main() {
          vPoolUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vPoolUv;
        varying vec3 vWorldPos;
        uniform float uTime;
        uniform float uNightFactor;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uHorizonColor;
        uniform float uBlossomTint;
        uniform float uMarchGlow;
        uniform float uFireworkFlash;
        uniform vec3 uRevealCenter;
        uniform float uRevealRadius;
        uniform float uRevealSoftness;
        uniform float uWetness;
        uniform vec3 uCelebrationCenter;
        uniform float uCelebrationRadius;
        uniform float uCelebrationIntensity;
        uniform vec3 uCelebrationColor;

        void main() {
          float rip1 = sin(vWorldPos.x * 4.2 + uTime * 1.15) * cos(vWorldPos.z * 5.8 - uTime * 0.85);
          float rip2 = sin(vWorldPos.x * 9.5 - vWorldPos.z * 6.2 + uTime * 1.65);
          float ripple = (rip1 * 0.6 + rip2 * 0.4) * (0.012 + uWetness * 0.022);

          vec3 N = normalize(vec3(ripple * 0.7, 1.0, ripple * 0.9));
          vec3 V = normalize(cameraPosition - vWorldPos);
          float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.2);

          vec3 deepBasin = mix(vec3(0.11, 0.24, 0.39), vec3(0.016, 0.036, 0.082), smoothstep(0.12, 0.72, uNightFactor));
          vec3 skyMirror = uHorizonColor * mix(1.06, 1.22, uNightFactor) + uSunColor * (0.14 * (1.0 - uNightFactor * 0.6));
          skyMirror = mix(skyMirror, vec3(0.76, 0.54, 0.64) * mix(0.95, 0.52, uNightFactor), uBlossomTint * 0.24);
          vec3 col = mix(deepBasin, skyMirror, clamp(0.40 + fresnel * 0.48, 0.0, 0.90));

          // 1. Crisp Washington Monument Obelisk Reflection stretching west from East rim
          float centerZ = (vPoolUv.y - 0.5) * 2.0 + ripple * 2.0;
          float obeliskSpan = smoothstep(0.18, 0.98, vPoolUv.x);
          float obeliskHalfW = mix(0.04, 0.20, smoothstep(0.18, 1.0, vPoolUv.x));
          float obeliskMask = (1.0 - smoothstep(obeliskHalfW * 0.65, obeliskHalfW * 1.35, abs(centerZ))) * obeliskSpan;
          vec3 obeliskCol = mix(vec3(0.95, 0.94, 0.91), vec3(1.22, 1.12, 0.92), smoothstep(0.22, 0.68, uNightFactor));
          float obShimmer = 0.86 + 0.14 * sin(vWorldPos.x * 7.0 + uTime * 2.1);
          col += obeliskCol * obeliskMask * obShimmer * (0.48 + 0.42 * uNightFactor);

          // 2. Lincoln Memorial Colonnade Reflection on West end (crisp sunlit marble in day -> warm gold at night!)
          float lincSpan = 1.0 - smoothstep(0.0, 0.36, vPoolUv.x);
          float lincCols = 0.72 + 0.28 * cos(centerZ * 18.0);
          float lincBand = (1.0 - smoothstep(0.55, 0.94, abs(centerZ))) * lincSpan * lincCols;
          vec3 lincReflCol = mix(vec3(0.95, 0.94, 0.92), vec3(1.38, 1.02, 0.58), smoothstep(0.22, 0.68, uNightFactor));
          col += lincReflCol * lincBand * (0.40 + 0.54 * uNightFactor);

          // 3. Distant Capitol Dome pinpoint reflection
          float capPin = smoothstep(0.84, 1.0, vPoolUv.x) * (1.0 - smoothstep(0.0, 0.32, abs(centerZ + 0.10)));
          col += vec3(1.20, 0.95, 0.58) * capPin * 0.30 * smoothstep(0.24, 0.68, uNightFactor);

          // 4. Era 3 (1963) Twin Banks of Solemn March Candlelight Reflections (only active if twilight/night!)
          float marchNightVis = smoothstep(0.24, 0.65, uNightFactor);
          if (uMarchGlow * marchNightVis > 0.01) {
            float bankEdge = smoothstep(0.56, 0.96, abs(centerZ));
            float crowdDots = 0.55 + 0.45 * sin(vWorldPos.x * 13.0 + uTime * 3.1) * cos(vWorldPos.x * 7.3 - uTime * 2.2);
            col += vec3(1.30, 0.84, 0.40) * bankEdge * crowdDots * uMarchGlow * marchNightVis * 0.48;
          }

          // 5. Era 4 (2026) America 250 Fireworks Mirror Reflections
          if (uFireworkFlash > 0.01) {
            float fw1 = exp(-pow((vPoolUv.x - 0.25) * 4.5, 2.0) - pow(centerZ * 1.9, 2.0));
            float fw2 = exp(-pow((vPoolUv.x - 0.55) * 4.5, 2.0) - pow((centerZ + 0.1) * 1.9, 2.0));
            float fw3 = exp(-pow((vPoolUv.x - 0.82) * 4.5, 2.0) - pow((centerZ - 0.08) * 1.9, 2.0));
            float pulseA = 0.5 + 0.5 * sin(uTime * 3.8);
            float pulseB = 0.5 + 0.5 * sin(uTime * 3.8 + 2.1);
            float pulseC = 0.5 + 0.5 * sin(uTime * 3.8 + 4.2);
            float sparkle = 0.72 + 0.28 * sin(vWorldPos.x * 16.0 - uTime * 6.5);
            vec3 fwCol =
              vec3(1.55, 1.20, 0.50) * fw1 * pulseA +
              vec3(0.62, 1.12, 1.65) * fw2 * pulseB +
              vec3(1.48, 0.64, 0.54) * fw3 * pulseC;
            col += fwCol * sparkle * uFireworkFlash * 0.80;
          }

          if (uCelebrationIntensity > 0.005) {
            float cDist = length(vWorldPos.xz - uCelebrationCenter.xz);
            float cRing = exp(-pow((cDist - uCelebrationRadius) * 0.26, 2.0));
            col += uCelebrationColor * cRing * uCelebrationIntensity * 0.72;
          }

          vec3 H = normalize(normalize(uSunDir) + V);
          float spec = pow(max(dot(N, H), 0.0), 110.0);
          col += uSunColor * spec * 1.0;

          float edgeAO = smoothstep(0.0, 0.04, vPoolUv.x) * smoothstep(0.0, 0.04, 1.0 - vPoolUv.x)
                       * smoothstep(0.0, 0.09, vPoolUv.y) * smoothstep(0.0, 0.09, 1.0 - vPoolUv.y);
          col *= mix(0.64, 1.0, edgeAO);

          if (uRevealRadius < 180.0) {
            float aDist = length(vWorldPos.xz - uRevealCenter.xz);
            float rev = 1.0 - smoothstep(max(0.0, uRevealRadius - uRevealSoftness), uRevealRadius + 0.5, aDist);
            col = mix(uHorizonColor * 0.52, col, rev);
          }

          gl_FragColor = vec4(col, 0.98);
        }
      `,
    });
    scope.trackMaterial(waterMat);

    const waterMesh = new THREE.Mesh(waterGeo, waterMat);
    waterMesh.position.y = 0.075;
    waterMesh.renderOrder = 4;
    g.add(waterMesh);

    reflectingPoolGroup = g;
    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  /** Era 4 (1976–2026): Constitution Gardens Lake (Kidney-Shaped Pond North of Reflecting Pool!) */
  const buildConstitutionGardensLake = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    const lx = -17.8;
    const lz = -2.85;
    const baseY = sampleDCHeight(lx, lz);
    g.position.set(lx, baseY, lz);

    const lakeShape = new THREE.Shape();
    lakeShape.moveTo(-2.3, 0.1);
    lakeShape.bezierCurveTo(-1.8, -1.1, 0.4, -1.25, 2.2, -0.5);
    lakeShape.bezierCurveTo(2.7, 0.3, 1.7, 1.1, 0.1, 0.85);
    lakeShape.bezierCurveTo(-1.1, 0.65, -2.5, 0.95, -2.3, 0.1);

    const lakeGeo = new THREE.ShapeGeometry(lakeShape, 20);
    lakeGeo.rotateX(-Math.PI / 2);
    const lakeMat = kits.materials.createResinMaterial(
      { color: '#0d2238', emissive: '#162840', emissiveIntensity: 0.35, roughness: 0.14, metalness: 0.42, baseY },
      scope
    );
    const lakeMesh = new THREE.Mesh(lakeGeo, lakeMat);
    lakeMesh.position.y = 0.04;
    g.add(lakeMesh);

    // Tiny Signers Island inside Constitution Gardens Lake
    const islandMat = kits.materials.createResinMaterial({ color: '#33522c', roughness: 0.92, baseY }, scope);
    const island = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.56, 0.14, 12), islandMat);
    island.position.set(-0.35, 0.07, -0.05);
    g.add(island);

    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  /** Era 1–4: Norman-Revival Red-Sandstone Smithsonian Castle (1855) */
  const buildSmithsonianCastle = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    const baseY = sampleDCHeight(CASTLE_X, CASTLE_Z);
    g.position.set(CASTLE_X, baseY, CASTLE_Z);

    const sandstoneMat = kits.materials.createSurfaceMaterial(
      'red_sandstone',
      { color: '#b05947', roughness: 0.82, repeat: [2, 2], baseY },
      scope
    );
    const trimMat = kits.materials.createResinMaterial(
      { color: '#cc7f68', roughness: 0.76, dryBrushStrength: 0.16, baseY },
      scope
    );
    const slateMat = kits.materials.createResinMaterial(
      { color: '#3b434f', roughness: 0.74, dryBrushStrength: 0.14, baseY },
      scope
    );
    const winMat = kits.materials.createWindowMaterial('colonial', '#ffe8be', 2.4, scope);

    const hall = new THREE.Mesh(new THREE.BoxGeometry(2.65, 1.20, 1.32), sandstoneMat);
    hall.position.y = 0.60;
    hall.castShadow = true;
    hall.receiveShadow = true;
    g.add(hall);

    const roofShape = new THREE.Shape();
    roofShape.moveTo(-0.74, 0);
    roofShape.lineTo(0, 0.72);
    roofShape.lineTo(0.74, 0);
    roofShape.closePath();
    const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: 2.75, bevelEnabled: false });
    roofGeo.rotateY(Math.PI / 2);
    roofGeo.translate(-1.375, 1.18, 0);
    const hallRoof = new THREE.Mesh(roofGeo, slateMat);
    hallRoof.castShadow = true;
    g.add(hallRoof);

    for (const sx of [-1.72, 1.72]) {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.90, 1.0), sandstoneMat);
      wing.position.set(sx, 0.45, 0.04);
      wing.castShadow = true;
      g.add(wing);
      const wRoof = new THREE.Mesh(new THREE.ConeGeometry(0.75, 0.56, 4), slateMat);
      wRoof.rotation.y = Math.PI / 4;
      wRoof.position.set(sx, 1.18, 0.04);
      g.add(wRoof);
    }

    // Tall crenellated North Flag Tower & slender octagonal Norman spires
    const flagTower = new THREE.Mesh(new THREE.BoxGeometry(0.68, 2.55, 0.68), sandstoneMat);
    flagTower.position.set(-0.24, 1.28, -0.58);
    flagTower.castShadow = true;
    g.add(flagTower);
    const towerCap = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.14, 0.78), trimMat);
    towerCap.position.set(-0.24, 2.58, -0.58);
    g.add(towerCap);

    const turrets: Array<[number, number, number]> = [
      [0.48, 2.15, -0.56],
      [-1.32, 1.95, -0.46],
      [1.32, 2.00, 0.48],
      [-0.62, 1.85, 0.60],
    ];
    for (const [tx, th, tz] of turrets) {
      const tur = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.21, th, 8), sandstoneMat);
      tur.position.set(tx, th * 0.5, tz);
      tur.castShadow = true;
      g.add(tur);
      const spire = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.60, 8), slateMat);
      spire.position.set(tx, th + 0.30, tz);
      g.add(spire);
    }

    for (const sz of [-0.68, 0.68]) {
      const win = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 0.74), winMat);
      win.position.set(0, 0.68, sz);
      if (sz < 0) win.rotation.y = Math.PI;
      g.add(win);
    }

    const pool = kits.arch.createLightPool(3.4, '#ffbe6c', 0.48, scope);
    pool.position.set(0, 0.04, -0.45);
    g.add(pool);

    g.add(kits.arch.createContactShadow(4.8, 2.2, 0.58, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  /** Era 4 (2026): Iconic 3-Tiered Inverted-Pyramid Bronze Filigree NMAAHC Corona (2016) */
  const buildNMAAHCCorona = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    const baseY = sampleDCHeight(NMAAHC_X, NMAAHC_Z);
    g.position.set(NMAAHC_X, baseY, NMAAHC_Z);

    const coronaTex = createBronzeCoronaTexture(scope);
    const coronaMat = kits.materials.createResinMaterial(
      {
        color: '#d49d62',
        emissive: '#ffbd62',
        emissiveIntensity: 2.35,
        metalness: 0.72,
        roughness: 0.34,
        dryBrushStrength: 0.14,
        rimStrength: 0.24,
        nightEmissive: true,
        baseY,
      },
      scope
    );
    coronaMat.map = coronaTex.map;
    coronaMat.emissiveMap = coronaTex.emissiveMap;
    coronaMat.needsUpdate = true;

    const glassBaseMat = kits.materials.createWindowMaterial('modern', '#c8dce8', 1.65, scope);
    const bronzeTrimMat = kits.materials.createResinMaterial(
      { color: '#6b4724', metalness: 0.78, roughness: 0.32, baseY },
      scope
    );

    const podium = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.46, 1.95), glassBaseMat);
    podium.position.y = 0.23;
    podium.castShadow = true;
    g.add(podium);

    const tierH = 0.50;
    for (let t = 0; t < 3; t++) {
      const botR = 1.24 + t * 0.05;
      const topR = 1.54 + t * 0.05;
      const tierGeo = new THREE.CylinderGeometry(topR, botR, tierH, 4, 1, false);
      tierGeo.rotateY(Math.PI / 4);
      const tier = new THREE.Mesh(tierGeo, coronaMat);
      tier.position.y = 0.46 + t * tierH + tierH * 0.5;
      tier.castShadow = true;
      tier.receiveShadow = true;
      g.add(tier);

      const band = new THREE.Mesh(
        new THREE.BoxGeometry(botR * 1.44, 0.04, botR * 1.44),
        bronzeTrimMat
      );
      band.position.y = 0.46 + t * tierH + 0.02;
      g.add(band);
    }

    const roof = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.08, 2.08), bronzeTrimMat);
    roof.position.y = 0.46 + tierH * 3 + 0.04;
    g.add(roof);

    const pool = kits.arch.createLightPool(3.2, '#ffb85c', 0.54, scope);
    pool.position.y = 0.04;
    g.add(pool);
    g.add(kits.arch.createContactShadow(2.9, 2.9, 0.6, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  /** Era 4 (2026): Modern Glass & Marble Pavilions (Air & Space, NGA East, American Indian) */
  const buildModernMuseumPavilion = (
    x: number,
    z: number,
    w: number,
    d: number,
    h: number,
    style: 'air_space' | 'nga_east' | 'nmai',
    scope: DisposableScope,
    kits: SceneKits
  ): THREE.Group => {
    const g = new THREE.Group();
    const baseY = sampleDCHeight(x, z);
    g.position.set(x, baseY, z);

    const marbleMat = kits.materials.createSurfaceMaterial(
      'marble',
      {
        color: style === 'nga_east' ? '#ecd8cc' : style === 'nmai' ? '#d9be92' : '#e6e0d5',
        roughness: style === 'nmai' ? 0.72 : 0.56,
        baseY,
      },
      scope
    );
    const glassMat = kits.materials.createWindowMaterial('modern', '#a8cbe0', 2.0, scope);
    const frameMat = kits.materials.createResinMaterial(
      { color: '#647280', metalness: 0.72, roughness: 0.34, baseY },
      scope
    );

    if (style === 'nga_east') {
      // I.M. Pei's 1978 Pink-Marble Triangular NGA East Building + Glazed Tetrahedral Atrium
      const triShape = new THREE.Shape();
      triShape.moveTo(-w * 0.52, -d * 0.45);
      triShape.lineTo(w * 0.52, -d * 0.45);
      triShape.lineTo(0.24, d * 0.52);
      triShape.closePath();
      const triGeo = new THREE.ExtrudeGeometry(triShape, {
        depth: h,
        bevelEnabled: true,
        bevelSize: 0.03,
        bevelThickness: 0.03,
      });
      triGeo.rotateX(-Math.PI / 2);
      const body = new THREE.Mesh(triGeo, marbleMat);
      body.castShadow = true;
      body.receiveShadow = true;
      g.add(body);

      const wingShape = new THREE.Shape();
      wingShape.moveTo(-w * 0.12, d * 0.46);
      wingShape.lineTo(w * 0.52, -d * 0.16);
      wingShape.lineTo(w * 0.48, d * 0.48);
      wingShape.closePath();
      const wingGeo = new THREE.ExtrudeGeometry(wingShape, { depth: h * 0.92, bevelEnabled: false });
      wingGeo.rotateX(-Math.PI / 2);
      g.add(new THREE.Mesh(wingGeo, marbleMat));

      const atrium = new THREE.Mesh(new THREE.ConeGeometry(w * 0.28, h * 0.44, 3), glassMat);
      atrium.position.set(0.06, h + h * 0.14, -0.04);
      g.add(atrium);
    } else if (style === 'nmai') {
      // National Museum of the American Indian (2004): Curvilinear golden Kasota limestone stepped tiers!
      for (let t = 0; t < 3; t++) {
        const tierR = (w * 0.48) * (1.0 - t * 0.12);
        const tierH = h * 0.34;
        const cyl = new THREE.Mesh(new THREE.CylinderGeometry(tierR, tierR * 1.05, tierH, 16), marbleMat);
        cyl.scale.set(1.18, 1.0, 0.78);
        cyl.position.set(t * 0.08, tierH * 0.5 + t * tierH * 0.96, 0);
        cyl.castShadow = true;
        cyl.receiveShadow = true;
        g.add(cyl);
      }
      const rotundaWin = new THREE.Mesh(new THREE.CylinderGeometry(w * 0.36, w * 0.36, h * 0.65, 14), glassMat);
      rotundaWin.position.set(w * 0.18, h * 0.34, 0);
      g.add(rotundaWin);
    } else {
      // National Air & Space Museum: alternating marble monolith bays & soaring glass hangars
      for (let b = 0; b < 3; b++) {
        const bx = (b - 1) * (w * 0.33);
        const cube = new THREE.Mesh(new THREE.BoxGeometry(w * 0.24, h, d), marbleMat);
        cube.position.set(bx, h * 0.5, 0);
        cube.castShadow = true;
        cube.receiveShadow = true;
        g.add(cube);
      }
      const glassSpan = new THREE.Mesh(new THREE.BoxGeometry(w * 0.88, h * 0.88, d * 0.82), glassMat);
      glassSpan.position.y = h * 0.44;
      g.add(glassSpan);

      const roofFrame = new THREE.Mesh(new THREE.BoxGeometry(w + 0.14, 0.12, d + 0.14), frameMat);
      roofFrame.position.y = h + 0.05;
      g.add(roofFrame);
    }

    const pool = kits.arch.createLightPool(w * 0.76, '#d8e8ff', 0.36, scope);
    pool.position.y = 0.04;
    g.add(pool);
    g.add(kits.arch.createContactShadow(w + 0.6, d + 0.6, 0.54, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  /** Era 3–4 (1943–2026): Photo-Matched Thomas Jefferson Memorial Pantheon Across Tidal Basin! */
  const buildJeffersonMemorial = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    const baseY = sampleDCHeight(JEFFERSON_X, JEFFERSON_Z);
    g.position.set(JEFFERSON_X, baseY, JEFFERSON_Z);
    // Face North (-Z) straight across the Tidal Basin toward Washington Monument & White House!
    g.rotation.y = Math.PI;

    const marbleMat = kits.materials.createSurfaceMaterial(
      'marble',
      { color: '#f5f1e8', roughness: 0.52, baseY },
      scope
    );
    const domeUplightMat = kits.materials.createSurfaceMaterial(
      'marble',
      {
        color: '#f8f4ec',
        roughness: 0.46,
        emissive: '#f2ece0',
        emissiveIntensity: 0.42,
        nightEmissive: true,
        rimStrength: 0.14,
        baseY,
      },
      scope
    );
    const bronzeMat = kits.materials.createResinMaterial(
      { color: '#3b3329', metalness: 0.72, roughness: 0.38, baseY },
      scope
    );
    const sanctMat = kits.materials.createEmissiveMaterial('#ffdfa0', 2.4, scope);
    const corniceUplightMat = kits.materials.createEmissiveMaterial('#fff4dd', 1.55, scope);

    // 3-step circular white Vermont marble podium + North water steps
    for (let s = 0; s < 3; s++) {
      const r = 1.98 - s * 0.18;
      const step = new THREE.Mesh(new THREE.CylinderGeometry(r, r + 0.07, 0.14, 28), marbleMat);
      step.position.y = 0.07 + s * 0.14;
      step.castShadow = true;
      step.receiveShadow = true;
      g.add(step);
    }
    const floorY = 0.42;

    const portDeck = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.42, 1.12), marbleMat);
    portDeck.position.set(0, 0.21, 1.50);
    portDeck.castShadow = true;
    g.add(portDeck);
    for (let s = 0; s < 4; s++) {
      const st = new THREE.Mesh(new THREE.BoxGeometry(2.00 + s * 0.16, 0.10, 0.28), marbleMat);
      st.position.set(0, 0.36 - s * 0.09, 2.08 + s * 0.24);
      st.castShadow = true;
      g.add(st);
    }

    // 4-quadrant open circular inscription piers allowing golden light 360° through 18 Ionic columns
    const cellaMat = kits.materials.createSurfaceMaterial(
      'marble',
      {
        color: '#efe7d9',
        roughness: 0.56,
        emissive: '#6e5028',
        emissiveIntensity: 0.36,
        nightEmissive: true,
        side: THREE.DoubleSide,
        baseY,
      },
      scope
    );
    const pierArc = Math.PI * 0.20;
    for (let q = 0; q < 4; q++) {
      const thetaStart = q * (Math.PI * 0.5) + Math.PI * 0.15;
      const pier = new THREE.Mesh(
        new THREE.CylinderGeometry(0.96, 0.96, 1.44, 8, 1, true, thetaStart, pierArc),
        cellaMat
      );
      pier.position.y = floorY + 0.72;
      pier.castShadow = true;
      g.add(pier);
    }

    const innerLight = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.80, 1.24, 18), sanctMat);
    innerLight.position.y = floorY + 0.66;
    g.add(innerLight);

    const floorWarmRing = new THREE.Mesh(new THREE.RingGeometry(0.76, 1.48, 24), sanctMat);
    floorWarmRing.rotation.x = -Math.PI / 2;
    floorWarmRing.position.y = floorY + 0.015;
    g.add(floorWarmRing);

    const jeffLight = new THREE.PointLight('#ffd48c', 2.8, 11.5, 1.45);
    jeffLight.position.set(0, floorY + 0.95, 0);
    scope.track(jeffLight);
    jeffersonLight = jeffLight;
    g.add(jeffLight);

    // Standing bronze Thomas Jefferson statue
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.24, 0.40, 8), marbleMat);
    ped.position.set(0, floorY + 0.20, 0.12);
    g.add(ped);
    const statue = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.46, 4, 6), bronzeMat);
    statue.position.set(0, floorY + 0.70, 0.12);
    g.add(statue);

    // 18-column circular Ionic peristyle
    const colGeo = new THREE.CylinderGeometry(0.055, 0.068, 1.46, 8);
    for (let i = 0; i < 18; i++) {
      const ang = (i / 18) * Math.PI * 2;
      const col = new THREE.Mesh(colGeo, marbleMat);
      col.position.set(Math.sin(ang) * 1.42, floorY + 0.73, Math.cos(ang) * 1.42);
      col.castShadow = true;
      g.add(col);
    }

    // 6-column pedimented North Portico
    for (let c = 0; c < 6; c++) {
      const cx = (c / 5 - 0.5) * 1.62;
      const pCol = new THREE.Mesh(colGeo, marbleMat);
      pCol.position.set(cx, floorY + 0.73, 1.92);
      pCol.castShadow = true;
      g.add(pCol);
    }
    const portEnt = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.24, 1.12), domeUplightMat);
    portEnt.position.set(0, floorY + 1.56, 1.48);
    g.add(portEnt);

    const pedShape = new THREE.Shape();
    pedShape.moveTo(-1.02, 0);
    pedShape.lineTo(0, 0.46);
    pedShape.lineTo(1.02, 0);
    pedShape.closePath();
    const pedGeo = new THREE.ExtrudeGeometry(pedShape, { depth: 1.02, bevelEnabled: false });
    const porticoPed = new THREE.Mesh(pedGeo, domeUplightMat);
    porticoPed.position.set(0, floorY + 1.68, 0.98);
    g.add(porticoPed);

    const ringEnt = new THREE.Mesh(new THREE.CylinderGeometry(1.60, 1.58, 0.28, 24), domeUplightMat);
    ringEnt.position.y = floorY + 1.58;
    g.add(ringEnt);

    const domeUplightCollar = new THREE.Mesh(new THREE.TorusGeometry(1.46, 0.038, 6, 28), corniceUplightMat);
    domeUplightCollar.rotation.x = Math.PI / 2;
    domeUplightCollar.position.y = floorY + 1.74;
    g.add(domeUplightCollar);

    for (let r = 0; r < 3; r++) {
      const rr = 1.46 - r * 0.12;
      const stepRing = new THREE.Mesh(new THREE.CylinderGeometry(rr, rr + 0.05, 0.12, 24), domeUplightMat);
      stepRing.position.y = floorY + 1.78 + r * 0.12;
      g.add(stepRing);
    }

    const saucerDome = new THREE.Mesh(
      new THREE.SphereGeometry(1.20, 22, 12, 0, Math.PI * 2, 0, Math.PI * 0.46),
      domeUplightMat
    );
    saucerDome.scale.y = 0.62;
    saucerDome.position.y = floorY + 2.06;
    saucerDome.castShadow = true;
    g.add(saucerDome);

    const pool = kits.arch.createLightPool(4.0, '#ffdfb0', 0.32, scope);
    pool.position.set(0, 0.08, 0.5);
    g.add(pool);

    g.add(kits.arch.createContactShadow(4.4, 5.0, 0.58, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  /** Era 2–4: Iconic National Mall Twin Crushed-Granite Gravel Promenades (14th St -> 3rd St) */
  const buildMallGravelPromenades = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    const gravelTex = createMallGravelTexture(scope);
    const stoneNormal = kits.textures.getSurface('limestone').normalMap;

    const gravelMat = kits.materials.createResinMaterial(
      {
        color: '#d8cfb8',
        roughness: 0.90,
        metalness: 0.0,
        creviceStrength: 0.12,
        dryBrushStrength: 0.06,
      },
      scope
    );
    gravelMat.map = gravelTex;
    gravelMat.normalMap = stoneNormal;
    gravelMat.normalScale = new THREE.Vector2(0.24, 0.24);
    gravelMat.polygonOffset = true;
    gravelMat.polygonOffsetFactor = -1;
    gravelMat.polygonOffsetUnits = -1;

    const curbMat = kits.materials.createResinMaterial(
      { color: '#b5ac9a', roughness: 0.80, metalness: 0.02 },
      scope
    );

    const buildTerrainStrip = (
      x0: number,
      z0: number,
      x1: number,
      z1: number,
      width: number,
      segs: number,
      withCurbs: boolean
    ): void => {
      const dx = x1 - x0;
      const dz = z1 - z0;
      const totalLen = Math.hypot(dx, dz);
      const nx = -dz / Math.max(1e-5, totalLen);
      const nz = dx / Math.max(1e-5, totalLen);
      const halfW = width * 0.5;

      const positions: number[] = [];
      const uvs: number[] = [];
      const indices: number[] = [];
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const cx = lerp(x0, x1, t);
        const cz = lerp(z0, z1, t);
        const lx = cx - nx * halfW;
        const lz = cz - nz * halfW;
        const rx = cx + nx * halfW;
        const rz = cz + nz * halfW;
        const ly = sampleDCHeight(lx, lz) + 0.055;
        const ry = sampleDCHeight(rx, rz) + 0.055;
        positions.push(lx, ly, lz, rx, ry, rz);
        uvs.push(t * (totalLen / 3.0), 0, t * (totalLen / 3.0), 1);
        if (i < segs) {
          const base = i * 2;
          indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
        }
      }
      const stripGeo = new THREE.BufferGeometry();
      stripGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      stripGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      stripGeo.setIndex(indices);
      stripGeo.computeVertexNormals();
      scope.trackGeometry(stripGeo);

      const stripMesh = new THREE.Mesh(stripGeo, gravelMat);
      stripMesh.receiveShadow = true;
      g.add(stripMesh);

      if (!withCurbs) return;
      const curbW = 0.07;
      const curbH = 0.065;
      for (const side of [-1, 1]) {
        const cOff = side * (halfW + curbW * 0.45);
        for (let i = 0; i < segs; i++) {
          const t0 = i / segs;
          const t1 = (i + 1) / segs;
          const ax = lerp(x0, x1, t0) + nx * cOff;
          const az = lerp(z0, z1, t0) + nz * cOff;
          const bx = lerp(x0, x1, t1) + nx * cOff;
          const bz = lerp(z0, z1, t1) + nz * cOff;
          const ay = sampleDCHeight(ax, az) + 0.04;
          const by = sampleDCHeight(bx, bz) + 0.04;
          const segLen = Math.hypot(bx - ax, by - ay, bz - az) + 0.015;
          const curb = new THREE.Mesh(new THREE.BoxGeometry(segLen, curbH, curbW), curbMat);
          curb.position.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
          const yaw = -Math.atan2(bz - az, bx - ax);
          const pitch = Math.atan2(by - ay, Math.hypot(bx - ax, bz - az));
          curb.rotation.set(0, yaw, pitch, 'YXZ');
          g.add(curb);
        }
      }
    };

    // North & South Twin Crushed-Granite National Mall Walks (14th St -> Union Square!)
    buildTerrainStrip(-2.6, -1.52, 21.1, -1.68, 0.68, 32, true);
    buildTerrainStrip(-2.6, 1.24, 21.1, 1.05, 0.68, 32, true);
    // Formal Museum Cross-Walks (12th, 9th, 7th, 4th St axes)
    buildTerrainStrip(2.8, -1.55, 2.8, 1.22, 0.36, 6, false);
    buildTerrainStrip(8.7, -1.60, 8.7, 1.18, 0.36, 6, false);
    buildTerrainStrip(14.5, -1.64, 14.5, 1.12, 0.36, 6, false);
    // Reflecting Pool flanking pale granite walks
    buildTerrainStrip(-26.3, -0.78, -15.8, -0.78, 0.38, 18, false);
    buildTerrainStrip(-26.3, 1.32, -15.8, 1.32, 0.38, 18, false);

    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  /** Era 2–4: Exact 29-Vertex OSM Curved Dressed-Granite Tidal Basin Seawall & Promenade */
  const buildTidalBasinSeawall = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    const graniteMat = kits.materials.createSurfaceMaterial(
      'limestone',
      { color: '#c4bbaa', roughness: 0.74 },
      scope
    );
    const copingMat = kits.materials.createResinMaterial(
      { color: '#dbd3c5', roughness: 0.66, dryBrushStrength: 0.14 },
      scope
    );

    const n = TIDAL_BASIN_PTS.length;
    for (let i = 0; i < n; i++) {
      const a = TIDAL_BASIN_PTS[i];
      const b = TIDAL_BASIN_PTS[(i + 1) % n];
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.25) continue;
      const mx = (a[0] + b[0]) * 0.5;
      const mz = (a[1] + b[1]) * 0.5;
      const ang = Math.atan2(dz, dx);

      const wall = new THREE.Mesh(new THREE.BoxGeometry(len + 0.08, 0.44, 0.24), graniteMat);
      wall.position.set(mx, 0.18, mz);
      wall.rotation.y = -ang;
      wall.receiveShadow = true;
      g.add(wall);

      const walk = new THREE.Mesh(new THREE.BoxGeometry(len + 0.08, 0.06, 0.52), copingMat);
      walk.position.set(mx, 0.41, mz);
      walk.rotation.y = -ang;
      walk.receiveShadow = true;
      g.add(walk);
    }

    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  /** Era 2–4: Ulysses S. Grant Memorial at Capitol Union Square */
  const buildGrantMemorial = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    const baseY = sampleDCHeight(GRANT_X, GRANT_Z);
    g.position.set(GRANT_X, baseY, GRANT_Z);

    const marbleMat = kits.materials.createSurfaceMaterial(
      'marble',
      { color: '#efe9de', roughness: 0.58, baseY },
      scope
    );
    const bronzeMat = kits.materials.createResinMaterial(
      { color: '#3f4c44', metalness: 0.65, roughness: 0.42, baseY },
      scope
    );

    const plat = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.20, 1.95), marbleMat);
    plat.position.y = 0.10;
    plat.castShadow = true;
    plat.receiveShadow = true;
    g.add(plat);

    const ped = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.58, 0.56), marbleMat);
    ped.position.y = 0.49;
    g.add(ped);
    const horse = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.22, 0.18), bronzeMat);
    horse.position.set(0, 0.92, 0);
    g.add(horse);
    const rider = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.16, 4, 5), bronzeMat);
    rider.position.set(0, 1.12, 0);
    g.add(rider);

    for (const sz of [-0.70, 0.70]) {
      const subPed = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.28, 0.40), marbleMat);
      subPed.position.set(0, 0.34, sz);
      g.add(subPed);
      const cluster = new THREE.Mesh(new THREE.DodecahedronGeometry(0.17, 0), bronzeMat);
      cluster.scale.set(1.2, 0.85, 1.1);
      cluster.position.set(0, 0.60, sz);
      g.add(cluster);
    }

    const pool = kits.arch.createLightPool(2.2, '#ffe1a8', 0.42, scope);
    pool.position.y = 0.04;
    g.add(pool);
    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  /** Era 4 (1971–2026): Capitol Reflecting Pool at Union Square */
  const buildCapitolReflectingPool = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    const baseY = sampleDCHeight(CAP_POOL_X, CAP_POOL_Z);
    g.position.set(CAP_POOL_X, baseY, CAP_POOL_Z);

    const copingMat = kits.materials.createSurfaceMaterial(
      'limestone',
      { color: '#dad3c6', roughness: 0.68, baseY },
      scope
    );
    const waterMat = kits.materials.createResinMaterial(
      {
        color: '#0e223b',
        emissive: '#3e3222',
        emissiveIntensity: 0.42,
        roughness: 0.12,
        metalness: 0.44,
        nightEmissive: true,
        baseY,
      },
      scope
    );

    const rim = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.10, 3.25), copingMat);
    rim.position.y = 0.05;
    rim.receiveShadow = true;
    g.add(rim);

    const basin = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.07, 2.98), waterMat);
    basin.position.y = 0.09;
    g.add(basin);

    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  /** Era 4 (2004–2026): National World War II Memorial (Rainbow Pool + Atlantic/Pacific Arches) */
  const buildWWIIMemorial = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    const baseY = sampleDCHeight(WWII_X, WWII_Z);
    g.position.set(WWII_X, baseY, WWII_Z);

    const graniteMat = kits.materials.createSurfaceMaterial(
      'limestone',
      { color: '#e0d9cc', roughness: 0.64, baseY },
      scope
    );
    const bronzeMat = kits.materials.createBrassMaterial(scope);
    const waterMat = kits.materials.createResinMaterial(
      { color: '#142a44', emissive: '#284a6e', emissiveIntensity: 0.55, roughness: 0.14, metalness: 0.38, baseY },
      scope
    );
    const jetMat = kits.materials.createEmissiveMaterial('#cce4ff', 2.4, scope);

    const plaza = new THREE.Mesh(new THREE.CylinderGeometry(1.22, 1.32, 0.09, 24), graniteMat);
    plaza.scale.set(0.84, 1, 1.24);
    plaza.position.y = 0.045;
    plaza.receiveShadow = true;
    g.add(plaza);

    const poolMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.74, 0.74, 0.07, 22), waterMat);
    poolMesh.scale.set(0.78, 1, 1.26);
    poolMesh.position.y = 0.08;
    g.add(poolMesh);

    for (const fz of [-0.42, 0.42]) {
      const jet = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.36, 8), jetMat);
      jet.position.set(0, 0.26, fz);
      g.add(jet);
    }

    // Twin 43-ft pale granite Triumphal Arches: Atlantic (North) & Pacific (South)
    for (const sz of [-1.14, 1.14]) {
      for (const sx of [-0.22, 0.22]) {
        const pier = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.94, 0.28), graniteMat);
        pier.position.set(sx, 0.51, sz);
        pier.castShadow = true;
        g.add(pier);
      }
      const crown = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.26, 0.36), graniteMat);
      crown.position.set(0, 1.08, sz);
      crown.castShadow = true;
      g.add(crown);
      const wreath = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.025, 6, 10), bronzeMat);
      wreath.position.set(0, 0.78, sz);
      g.add(wreath);
    }

    for (const side of [-1, 1]) {
      for (let p = 0; p < 7; p++) {
        const ang = lerp(-Math.PI * 0.36, Math.PI * 0.36, p / 6);
        const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.54, 0.09), graniteMat);
        pillar.position.set(side * Math.cos(ang) * 0.90, 0.31, Math.sin(ang) * 1.12);
        pillar.castShadow = true;
        g.add(pillar);
      }
    }

    const uplight = kits.arch.createLightPool(2.8, '#ffdfb0', 0.48, scope);
    uplight.position.y = 0.10;
    g.add(uplight);
    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  /** Era 0–1 (1793 & 1863): Stone-Revetted Washington City Canal Along Future Constitution Ave */
  const buildWashingtonCityCanal = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    const stoneMat = kits.materials.createSurfaceMaterial('limestone', { color: '#8f8678', roughness: 0.84 }, scope);
    const woodMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#78583a', roughness: 0.9 }, scope);
    const canalWaterMat = kits.materials.createResinMaterial(
      { color: '#10263c', roughness: 0.18, metalness: 0.35, rimStrength: 0.14 },
      scope
    );

    const canalZ = -4.8;
    const segs = 18;
    for (let i = 0; i < segs; i++) {
      const x0 = lerp(-13.8, 22.0, i / segs);
      const x1 = lerp(-13.8, 22.0, (i + 1) / segs);
      const mx = (x0 + x1) * 0.5;
      const len = x1 - x0 + 0.04;
      const my = sampleDCHeight(mx, canalZ);

      const water = new THREE.Mesh(new THREE.BoxGeometry(len, 0.08, 0.88), canalWaterMat);
      water.position.set(mx, my + 0.03, canalZ);
      g.add(water);

      for (const sz of [-0.52, 0.52]) {
        const wall = new THREE.Mesh(new THREE.BoxGeometry(len, 0.16, 0.14), stoneMat);
        wall.position.set(mx, my + 0.07, canalZ + sz);
        g.add(wall);
      }
    }

    for (const bx of [-2.8, 5.8, 14.5]) {
      const by = sampleDCHeight(bx, canalZ);
      const deck = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.09, 1.45), woodMat);
      deck.position.set(bx, by + 0.22, canalZ);
      deck.castShadow = true;
      g.add(deck);
    }

    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  /** Era 2–4 (1881–2026): Polychrome Brick Smithsonian Arts & Industries Building */
  const buildArtsAndIndustries = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    const baseY = sampleDCHeight(ARTS_IND_X, ARTS_IND_Z);
    g.position.set(ARTS_IND_X, baseY, ARTS_IND_Z);

    const redBrickMat = kits.materials.createSurfaceMaterial(
      'colonial_brick',
      { color: '#a8523e', roughness: 0.84, baseY },
      scope
    );
    const buffBrickMat = kits.materials.createSurfaceMaterial(
      'limestone',
      { color: '#d9b97e', roughness: 0.78, baseY },
      scope
    );
    const slateMat = kits.materials.createResinMaterial({ color: '#38404a', roughness: 0.74, baseY }, scope);
    const winMat = kits.materials.createWindowMaterial('colonial', '#ffe8be', 2.0, scope);

    const hallEW = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.82, 0.88), redBrickMat);
    hallEW.position.y = 0.41;
    hallEW.castShadow = true;
    g.add(hallEW);
    const hallNS = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.82, 1.75), redBrickMat);
    hallNS.position.y = 0.41;
    hallNS.castShadow = true;
    g.add(hallNS);

    for (const sx of [-0.64, 0.64]) {
      for (const sz of [-0.64, 0.64]) {
        const pav = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.72, 0.48), redBrickMat);
        pav.position.set(sx, 0.36, sz);
        g.add(pav);
        const roof = new THREE.Mesh(new THREE.ConeGeometry(0.39, 0.38, 4), slateMat);
        roof.rotation.y = Math.PI / 4;
        roof.position.set(sx, 0.91, sz);
        g.add(roof);
      }
    }

    const rotunda = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.47, 0.74, 8), buffBrickMat);
    rotunda.position.y = 1.12;
    g.add(rotunda);
    const lanternWin = new THREE.Mesh(new THREE.CylinderGeometry(0.47, 0.47, 0.28, 8), winMat);
    lanternWin.position.y = 1.24;
    g.add(lanternWin);
    const dome = new THREE.Mesh(new THREE.ConeGeometry(0.49, 0.52, 8), slateMat);
    dome.position.y = 1.74;
    g.add(dome);

    g.add(kits.arch.createContactShadow(2.2, 2.2, 0.54, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  /** Era 4 (1974–2026): Gordon Bunshaft's Elevated Hollow Circular Hirshhorn Museum Drum */
  const buildHirshhornMuseum = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    const baseY = sampleDCHeight(HIRSHHORN_X, HIRSHHORN_Z);
    g.position.set(HIRSHHORN_X, baseY, HIRSHHORN_Z);

    const concreteMat = kits.materials.createSurfaceMaterial(
      'limestone',
      { color: '#dcd3ca', roughness: 0.70, baseY },
      scope
    );
    const fountainMat = kits.materials.createResinMaterial(
      { color: '#1b3e5c', emissive: '#3b6a92', emissiveIntensity: 0.65, roughness: 0.16, baseY },
      scope
    );
    const glowMat = kits.materials.createEmissiveMaterial('#ffdfa6', 1.9, scope);

    const plaza = new THREE.Mesh(new THREE.CylinderGeometry(1.08, 1.14, 0.08, 24), concreteMat);
    plaza.position.y = 0.04;
    plaza.receiveShadow = true;
    g.add(plaza);

    const fountain = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.06, 18), fountainMat);
    fountain.position.y = 0.07;
    g.add(fountain);

    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const pier = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.48, 0.26), concreteMat);
      pier.position.set(Math.cos(ang) * 0.56, 0.29, Math.sin(ang) * 0.56);
      pier.rotation.y = -ang;
      pier.castShadow = true;
      g.add(pier);
    }

    const ringShape = new THREE.Shape();
    ringShape.absarc(0, 0, 0.82, 0, Math.PI * 2, false);
    const hole = new THREE.Path();
    hole.absarc(0, 0, 0.35, 0, Math.PI * 2, true);
    ringShape.holes.push(hole);

    const drumGeo = new THREE.ExtrudeGeometry(ringShape, {
      depth: 0.86,
      curveSegments: 24,
      bevelEnabled: true,
      bevelSize: 0.025,
      bevelThickness: 0.025,
    });
    drumGeo.rotateX(-Math.PI / 2);
    const drum = new THREE.Mesh(drumGeo, concreteMat);
    drum.position.y = 0.52;
    drum.castShadow = true;
    drum.receiveShadow = true;
    g.add(drum);

    const balcony = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.20, 0.10), glowMat);
    balcony.position.set(0, 0.98, -0.78);
    g.add(balcony);

    g.add(kits.arch.createContactShadow(2.3, 2.3, 0.54, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  /** Era 3–4 (1964–2026): National Museum of American History */
  const buildAmericanHistoryMuseum = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    const baseY = sampleDCHeight(AMER_HIST_X, AMER_HIST_Z);
    g.position.set(AMER_HIST_X, baseY, AMER_HIST_Z);

    const marbleMat = kits.materials.createSurfaceMaterial(
      'marble',
      { color: '#e6dfd2', roughness: 0.60, baseY },
      scope
    );
    const winMat = kits.materials.createWindowMaterial('modern', '#fff0d4', 1.9, scope);
    const darkMat = kits.materials.createResinMaterial({ color: '#464d56', roughness: 0.52, baseY }, scope);

    const podium = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.26, 1.85), marbleMat);
    podium.position.y = 0.13;
    podium.castShadow = true;
    podium.receiveShadow = true;
    g.add(podium);

    const core = new THREE.Mesh(new THREE.BoxGeometry(2.85, 1.15, 1.56), winMat);
    core.position.y = 0.84;
    g.add(core);

    for (let b = 0; b < 5; b++) {
      const bx = (b - 2) * 0.62;
      const bay = new THREE.Mesh(new THREE.BoxGeometry(0.34, 1.22, 1.76), marbleMat);
      bay.position.set(bx, 0.87, 0);
      bay.castShadow = true;
      g.add(bay);
    }

    const cornice = new THREE.Mesh(new THREE.BoxGeometry(3.08, 0.14, 1.82), marbleMat);
    cornice.position.y = 1.52;
    g.add(cornice);

    const pent = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.22, 1.05), darkMat);
    pent.position.y = 1.69;
    g.add(pent);

    g.add(kits.arch.createContactShadow(3.6, 2.3, 0.56, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  /** Era 3–4 (1932–2026): Exact Real-OSM Arlington Memorial Bridge Across West Potomac! */
  const buildArlingtonMemorialBridge = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    // Exact real OSM alignment: Lincoln Bridgehead (-31.6, 1.55) -> Arlington Virginia Shore (-43.2, 6.95)
    const startX = -31.5;
    const startZ = 1.55;
    const endX = -43.4;
    const endZ = 7.05;
    const dx = endX - startX;
    const dz = endZ - startZ;
    const spanLen = Math.hypot(dx, dz);
    g.position.set(startX, 0, startZ);
    // Align local -X axis along (dx, dz)
    g.rotation.y = Math.atan2(-dz, -dx);

    const graniteMat = kits.materials.createSurfaceMaterial(
      'limestone',
      { color: '#dfd8cb', roughness: 0.66 },
      scope
    );
    const roadMat = kits.materials.createSurfaceMaterial('asphalt', { color: '#454b54', roughness: 0.84 }, scope);
    const steelMat = kits.materials.createResinMaterial(
      { color: '#39414a', metalness: 0.72, roughness: 0.38 },
      scope
    );
    const goldMat = kits.materials.createBrassMaterial(scope);
    const lampMat = kits.materials.createEmissiveMaterial('#ffe09e', 3.0, scope);

    const deckY = 1.18;
    const wid = 1.48;

    const deck = new THREE.Mesh(new THREE.BoxGeometry(spanLen, 0.28, wid), graniteMat);
    deck.position.set(-spanLen * 0.5, deckY, 0);
    deck.castShadow = true;
    deck.receiveShadow = true;
    g.add(deck);

    const road = new THREE.Mesh(new THREE.BoxGeometry(spanLen, 0.04, wid * 0.78), roadMat);
    road.position.set(-spanLen * 0.5, deckY + 0.15, 0);
    g.add(road);

    for (const sz of [-wid * 0.46, wid * 0.46]) {
      const para = new THREE.Mesh(new THREE.BoxGeometry(spanLen, 0.14, 0.08), graniteMat);
      para.position.set(-spanLen * 0.5, deckY + 0.20, sz);
      g.add(para);
    }

    const archCount = 7;
    const bayLen = spanLen / archCount;
    for (let i = 0; i <= archCount; i++) {
      const px = -i * bayLen;
      const pier = new THREE.Mesh(new THREE.BoxGeometry(0.42, 3.2, wid + 0.22), graniteMat);
      pier.position.set(px, deckY - 1.65, 0);
      pier.castShadow = true;
      g.add(pier);

      for (const sz of [-wid * 0.44, wid * 0.44]) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.020, 0.028, 0.54, 6), steelMat);
        pole.position.set(px, deckY + 0.45, sz);
        g.add(pole);
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.062, 6, 6), lampMat);
        bulb.position.set(px, deckY + 0.74, sz);
        g.add(bulb);
      }

      if (i < archCount) {
        const midX = px - bayLen * 0.5;
        if (i === 3) {
          const steelArch = new THREE.Mesh(new THREE.BoxGeometry(bayLen - 0.40, 0.22, wid * 0.94), steelMat);
          steelArch.position.set(midX, deckY - 0.20, 0);
          g.add(steelArch);
        } else {
          for (const side of [-1, 1]) {
            const haunch = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.46, wid * 0.94), graniteMat);
            haunch.position.set(midX + side * (bayLen * 0.34), deckY - 0.30, 0);
            haunch.rotation.z = side * 0.36;
            g.add(haunch);
          }
        }
      }
    }

    // Twin Gilded Equestrian Entrance Pylons ("Arts of War" & "Arts of Peace")
    for (const sz of [-wid * 0.68, wid * 0.68]) {
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.48, 1.15, 0.48), graniteMat);
      pylon.position.set(-0.28, deckY + 0.62, sz);
      pylon.castShadow = true;
      g.add(pylon);
      const gildedStat = new THREE.Mesh(new THREE.DodecahedronGeometry(0.22, 0), goldMat);
      gildedStat.scale.set(1.25, 1.15, 0.75);
      gildedStat.position.set(-0.28, deckY + 1.32, sz);
      g.add(gildedStat);
    }

    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  /** Era 3–4: Photo-Matched Federal Triangle Limestone Blocks w/ Iconic Red-Orange Terracotta Roofs! */
  const buildFederalTriangleHeroBlocks = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    const limestoneMat = kits.materials.createSurfaceMaterial(
      'limestone',
      { color: '#a89f90', roughness: 0.72 },
      scope
    );
    const tileRoofMat = kits.materials.createResinMaterial(
      { color: '#843f2d', roughness: 0.78, dryBrushStrength: 0.12, rimStrength: 0.16 },
      scope
    );
    const winMat = kits.materials.createWindowMaterial('deco', '#ffebc8', 1.75, scope);

    // Real-OSM coordinates along north side of Constitution Ave (-4.8):
    // Commerce (-4.2, -7.6), IRS/EPA (2.4, -6.4), Justice (6.9, -6.3), National Archives (10.22, -6.12)
    const blocks: Array<{ x: number; z: number; w: number; d: number; h: number; isArchives?: boolean }> = [
      { x: -4.2, z: -7.6, w: 2.35, d: 4.15, h: 1.62 }, // Herbert C. Hoover Commerce Building!
      { x: 2.4, z: -6.4, w: 3.15, d: 1.95, h: 1.56 }, // IRS / Ariel Rios Federal Triangle Wing
      { x: 6.9, z: -6.3, w: 3.15, d: 1.95, h: 1.58 }, // Department of Justice Courtyard Block
      { x: ARCHIVES_X, z: ARCHIVES_Z, w: 2.25, d: 1.75, h: 1.78, isArchives: true }, // U.S. National Archives (1935)
    ];

    for (const blk of blocks) {
      const by = sampleDCHeight(blk.x, blk.z);
      const bGroup = new THREE.Group();
      bGroup.position.set(blk.x, by, blk.z);

      const body = new THREE.Mesh(new THREE.BoxGeometry(blk.w, blk.h, blk.d), limestoneMat);
      body.position.y = blk.h * 0.5;
      body.castShadow = true;
      body.receiveShadow = true;
      bGroup.add(body);

      const facade = new THREE.Mesh(new THREE.PlaneGeometry(blk.w * 0.88, blk.h * 0.68), winMat);
      facade.position.set(0, blk.h * 0.52, blk.d * 0.5 + 0.02);
      bGroup.add(facade);
      const backFac = new THREE.Mesh(new THREE.PlaneGeometry(blk.w * 0.88, blk.h * 0.68), winMat);
      backFac.position.set(0, blk.h * 0.52, -blk.d * 0.5 - 0.02);
      backFac.rotation.y = Math.PI;
      bGroup.add(backFac);

      const corn = new THREE.Mesh(new THREE.BoxGeometry(blk.w + 0.14, 0.14, blk.d + 0.14), limestoneMat);
      corn.position.y = blk.h + 0.05;
      bGroup.add(corn);

      // Authentic red-orange terracotta hipped tile roof (signature aerial color in dc_2026_mall_aerial.jpg!)
      const roof = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.72, 0.44, 4), tileRoofMat);
      roof.rotation.y = Math.PI / 4;
      roof.scale.set(blk.w * 0.96, 1.0, blk.d * 0.96);
      roof.position.y = blk.h + 0.34;
      roof.castShadow = true;
      bGroup.add(roof);

      if (blk.isArchives) {
        for (let c = 0; c < 6; c++) {
          const cx = (c / 5 - 0.5) * 1.65;
          const col = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.068, blk.h * 0.92, 8), limestoneMat);
          col.position.set(cx, blk.h * 0.46, blk.d * 0.5 + 0.20);
          col.castShadow = true;
          bGroup.add(col);
        }
        const pedShape = new THREE.Shape();
        pedShape.moveTo(-1.0, 0);
        pedShape.lineTo(0, 0.44);
        pedShape.lineTo(1.0, 0);
        pedShape.closePath();
        const ped = new THREE.Mesh(
          new THREE.ExtrudeGeometry(pedShape, { depth: 0.28, bevelEnabled: false }),
          limestoneMat
        );
        ped.position.set(0, blk.h + 0.10, blk.d * 0.5 - 0.02);
        bGroup.add(ped);
      }

      bGroup.add(kits.arch.createContactShadow(blk.w + 0.5, blk.d + 0.5, 0.52, scope));
      g.add(bGroup);
    }

    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  /** Era 0 (1793): Smoking Beehive Brick Kiln */
  const buildBrickKiln = (x: number, z: number, scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    const baseY = sampleDCHeight(x, z);
    g.position.set(x, baseY, z);

    const brickMat = kits.materials.createSurfaceMaterial(
      'colonial_brick',
      { color: '#b45a42', roughness: 0.88, baseY },
      scope
    );
    const fireMat = kits.materials.createEmissiveMaterial('#ff7b2e', 3.4, scope);

    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.76, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.58),
      brickMat
    );
    dome.scale.y = 1.12;
    dome.position.y = 0.05;
    dome.castShadow = true;
    g.add(dome);

    const flue = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.20, 0.85, 8), brickMat);
    flue.position.y = 1.10;
    g.add(flue);

    const hearth = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.30, 0.22), fireMat);
    hearth.position.set(0, 0.18, 0.68);
    g.add(hearth);

    const pool = kits.arch.createLightPool(2.2, '#ff8e3e', 0.55, scope);
    pool.position.set(0, 0.04, 0.55);
    g.add(pool);

    g.add(kits.arch.createContactShadow(1.8, 1.8, 0.55, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  /** Era 1 (1863): Union Army Canvas Supply Tent */
  const buildUnionTent = (
    x: number,
    z: number,
    rotY: number,
    lit: boolean,
    scope: DisposableScope,
    kits: SceneKits
  ): THREE.Group => {
    const g = new THREE.Group();
    const baseY = sampleDCHeight(x, z);
    g.position.set(x, baseY, z);
    g.rotation.y = rotY;

    const canvasMat = kits.materials.createResinMaterial(
      {
        color: lit ? '#f0e2c8' : '#ded9cc',
        emissive: lit ? '#e89d48' : '#000000',
        emissiveIntensity: lit ? 0.68 : 0.0,
        roughness: 0.90,
        rimStrength: 0.34,
        baseY,
      },
      scope
    );

    const shape = new THREE.Shape();
    shape.moveTo(-0.42, 0);
    shape.lineTo(0, 0.64);
    shape.lineTo(0.42, 0);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 1.02, bevelEnabled: false });
    geo.translate(0, 0, -0.51);
    const tent = new THREE.Mesh(geo, canvasMat);
    tent.castShadow = true;
    g.add(tent);

    g.add(kits.arch.createContactShadow(1.0, 1.2, 0.48, scope));
    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  /** Hero Custom Vehicles: Barge, Streetcar, Rowboat, 1963 Jetliner, Cyclist */
  const buildSandstoneBarge = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    const woodMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#6b4b32' }, scope);
    const stoneMat = kits.materials.createSurfaceMaterial('limestone', { color: '#d8cbb6' }, scope);
    const lampMat = kits.materials.createEmissiveMaterial('#ffb85a', 3.2, scope);

    const hull = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.20, 1.75), woodMat);
    hull.position.y = 0.08;
    g.add(hull);
    for (let i = 0; i < 3; i++) {
      const blk = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.22, 0.38), stoneMat);
      blk.position.set(0, 0.28, -0.42 + i * 0.44);
      g.add(blk);
    }
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.024, 0.52, 5), woodMat);
    pole.position.set(0, 0.38, 0.78);
    g.add(pole);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.068, 6, 6), lampMat);
    lamp.position.set(0, 0.66, 0.78);
    g.add(lamp);

    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  const buildStreetcar1922 = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    const bodyMat = kits.materials.createResinMaterial({ color: '#3b664f', roughness: 0.48 }, scope);
    const creamMat = kits.materials.createResinMaterial({ color: '#ece0c4', roughness: 0.52 }, scope);
    const winMat = kits.materials.createEmissiveMaterial('#ffe49e', 2.8, scope);
    const headMat = kits.materials.createEmissiveMaterial('#fff4cf', 3.4, scope);

    const lower = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.22, 1.52), bodyMat);
    lower.position.y = 0.20;
    g.add(lower);
    const upper = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.20, 1.44), winMat);
    upper.position.y = 0.40;
    g.add(upper);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.08, 1.54), creamMat);
    roof.position.y = 0.54;
    g.add(roof);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.055, 6, 6), headMat);
    head.position.set(0, 0.24, 0.78);
    g.add(head);

    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  const buildRowboat1922 = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    const woodMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#8c5e3a' }, scope);
    const lampMat = kits.materials.createEmissiveMaterial('#ffd084', 2.6, scope);
    const hull = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.12, 0.76), woodMat);
    hull.position.y = 0.05;
    g.add(hull);
    const bowGlow = new THREE.Mesh(new THREE.SphereGeometry(0.044, 6, 6), lampMat);
    bowGlow.position.set(0, 0.16, 0.34);
    g.add(bowGlow);
    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  const buildJetliner1963 = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    const silverMat = kits.materials.createResinMaterial(
      { color: '#d8e0e8', metalness: 0.76, roughness: 0.28 },
      scope
    );
    const redMat = kits.materials.createEmissiveMaterial('#ff3b30', 3.4, scope, false);
    const greenMat = kits.materials.createEmissiveMaterial('#46ff88', 3.4, scope, false);
    const whiteMat = kits.materials.createEmissiveMaterial('#ffffff', 3.0, scope, false);

    const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.095, 1.85, 10), silverMat);
    fuselage.rotation.x = Math.PI / 2;
    g.add(fuselage);

    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.36, 10), silverMat);
    nose.rotation.x = Math.PI / 2;
    nose.position.z = 1.10;
    g.add(nose);

    for (const sx of [-1, 1]) {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(1.22, 0.04, 0.30), silverMat);
      wing.position.set(sx * 0.56, -0.02, 0.04);
      wing.rotation.y = sx * -0.46;
      g.add(wing);

      const nav = new THREE.Mesh(new THREE.SphereGeometry(0.04, 6, 6), sx < 0 ? redMat : greenMat);
      nav.position.set(sx * 1.10, 0.0, -0.22);
      g.add(nav);
    }

    const tailFin = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.44, 0.36), silverMat);
    tailFin.position.set(0, 0.22, -0.78);
    tailFin.rotation.x = -0.35;
    g.add(tailFin);

    const strobe = new THREE.Mesh(new THREE.SphereGeometry(0.04, 6, 6), whiteMat);
    strobe.position.set(0, 0.46, -0.88);
    g.add(strobe);

    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  const buildCyclist2026 = (scope: DisposableScope, kits: SceneKits): THREE.Group => {
    const g = new THREE.Group();
    const darkMat = kits.materials.createResinMaterial({ color: '#2b323a', roughness: 0.5 }, scope);
    const riderMat = kits.materials.createResinMaterial({ color: '#d87a4e', roughness: 0.72 }, scope);
    const lampMat = kits.materials.createEmissiveMaterial('#fff4d4', 3.0, scope);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.14, 0.36), darkMat);
    frame.position.y = 0.12;
    g.add(frame);
    const rider = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.14, 4, 6), riderMat);
    rider.position.set(0, 0.26, -0.03);
    rider.rotation.x = 0.28;
    g.add(rider);
    const light = new THREE.Mesh(new THREE.SphereGeometry(0.032, 6, 6), lampMat);
    light.position.set(0, 0.21, 0.20);
    g.add(light);
    scope.trackObject(g, { trackMaterials: true });
    return g;
  };

  // --------------------------------------------------------------------------
  // Init: Construct Complete Real-OSM Washington, D.C. Federal City (5 Eras!)
  // --------------------------------------------------------------------------

  const init = (scope: DisposableScope, kits: SceneKits): void => {
    kitsRef = kits;
    const rng = createRng(17932026);

    // 1. Seamless Continuous Terrain Disc (Full 84×84 Real-World Federal City + Horizon Fade)
    terrainHandle = kits.terrain.createSeamlessTerrain(
      {
        outerRadius: 96,
        plinthRadius: 46,
        radialRings: 96,
        angularSegments: 140,
        heightFn: sampleDCHeight,
        biomeFn: sampleDCBiomes,
        palette: {
          grass: '#2b4526',
          rock: '#4b4d52',
          sand: '#4d4a44',
          roadEarly: '#5b4e3f',
          roadModern: '#1e242e',
          plaza: '#767168',
          soilStrata: '#4b382a',
        },
      },
      scope
    );
    group.add(terrainHandle.group);

    // 2. Beer-Lambert Potomac River, Exact OSM Tidal Basin & Washington Channel Water (Deep Reflective Midnight Navy!)
    waterHandle = kits.terrain.createMiniatureWater(
      {
        outerRadius: 96,
        plinthRadius: 46,
        waterLevel: WATER_LEVEL,
        heightFn: sampleDCHeight,
        shallowColor: '#0e283b',
        deepColor: '#030a18',
        foamColor: '#5c7084',
      },
      scope
    );
    group.add(waterHandle.mesh);

    // 3. REAL OSM SURROUNDING FEDERAL CITY (872 Real Footprints: Federal Triangle, Downtown, SW Federal, Capitol Hill & Arlington!)
    const curatedBuildings = buildCuratedDCBuildings();
    cityDistrict = buildRealCityDistrict(scope, kits, curatedBuildings, {
      heightFn: sampleDCHeight,
      heightScale: 1.06,
      minHeight: 0.48,
      maxHeight: 2.75,
      baseSink: 0.52,
      storefrontGlow: true,
      rooftopDetails: true,
      waterTowerChance: 0.12,
      windowEmissiveIntensity: 1.50,
      castShadow: true,
      seed: 1791,
    });
    group.add(cityDistrict.group);

    // 4. REAL OSM GRAND AVENUES, SIDEWALKS, STREETLAMPS & 160 CONTINUOUS D.C. TRAFFIC STREAMS!
    const curatedRoads = buildCuratedDCRoads();
    roadNetwork = buildRealRoadNetwork(scope, kits, curatedRoads, {
      heightFn: sampleDCHeight,
      widthScale: 1.0,
      sidewalkExtra: 0.24,
      lampSpacing: 3.65,
      lampColor: '#ffd498',
      lampRadius: 2.8,
      lampIntensity: 0.60,
      trafficCount: 160,
      minTrafficEra: 1.65,
      vehiclePalette: [
        '#242d3a',
        '#dcd8cf',
        '#394f66',
        '#86322d',
        '#d1aa42',
        '#4c5560',
        '#e5e8ee',
        '#2c5b7c',
        '#959ba4',
      ],
      yOffset: 0.055,
      seed: 1922,
    });
    group.add(roadNetwork.group);

    // 5. REAL OSM PARKS, PLAZAS, WHARF PIERS & DENSE VELVETY BOTANICAL TREES (Incl. Arlington Hillside & Ellipse!)
    const curatedPolys = buildCuratedDCPolygons();
    const extraDistrictTrees: Array<{ x: number; z: number; scale?: number; colorHex?: string }> = [];
    const treeGreens = ['#2f4f2a', '#3a5d33', '#274423', '#43683a', '#34552e'];

    // Ring The Ellipse & South White House Grounds with stately park trees (photo-matched to dc_2026_mall_aerial.jpg!)
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * Math.PI * 2;
      const ex = ELLIPSE_X + Math.cos(a) * 3.15;
      const ez = ELLIPSE_Z + Math.sin(a) * 2.55;
      extraDistrictTrees.push({ x: ex, z: ez, scale: 0.72 + (i % 3) * 0.14, colorHex: treeGreens[i % treeGreens.length] });
    }
    // Wooded grove inside Lincoln Memorial Circle & West Potomac Park framing Lincoln
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      if (Math.abs(Math.sin(a)) < 0.34 && Math.cos(a) > 0) continue; // Keep East steps open to Reflecting Pool!
      const lx = LINCOLN_X + Math.cos(a) * 2.18;
      const lz = LINCOLN_Z + Math.sin(a) * 1.95;
      extraDistrictTrees.push({ x: lx, z: lz, scale: 0.76 + (i % 3) * 0.12, colorHex: treeGreens[i % treeGreens.length] });
    }
    // Dense green Arlington / Virginia wooded hillside across the Potomac River (eliminates dark west edge!)
    for (let i = 0; i < 65; i++) {
      const vz = lerp(-24.0, 32.0, rng());
      const westBank = getPotomacCenterXAtZ(vz) - getPotomacHalfWidth(vz) - 1.2;
      const vx = westBank - rng() * 14.0;
      if (vx < -46.0) continue;
      if (sampleWaterSignedDist(vx, vz) < 1.0) continue;
      extraDistrictTrees.push({
        x: vx,
        z: vz,
        scale: 0.95 + rng() * 0.65,
        colorHex: treeGreens[Math.floor(rng() * treeGreens.length)],
      });
    }
    // Capitol Hill West Lawn & East Potomac Park trees
    for (let i = 0; i < 24; i++) {
      const cx = lerp(25.2, 28.4, rng());
      const cz = (i % 2 === 0 ? -1 : 1) * lerp(2.2, 4.4, rng());
      extraDistrictTrees.push({ x: cx, z: cz, scale: 0.80 + rng() * 0.32, colorHex: treeGreens[i % treeGreens.length] });
    }

    waterAndParks = buildRealWaterAndParks(scope, kits, curatedPolys, {
      heightFn: sampleDCHeight,
      excludeZones: HERO_EXCLUDE_ZONES,
      waterLevel: WATER_LEVEL,
      pierElevation: 0.36,
      parkTreeDensity: 1.05,
      maxParkTrees: 340,
      treePalette: treeGreens,
      parkColor: '#253c20',
      plazaColor: '#767168',
      pierStyle: 'timber',
      buildBulkheads: true,
      parkLampSpacing: 6.8,
      extraTrees: extraDistrictTrees,
      seed: 1912,
    });
    group.add(waterAndParks.group);

    // 6. BAKE 2D STREETLIGHT RADIANCE MAPS (Tight champagne-sodium pools — zero yellow lawn/roof wash!)
    const heroMonumentGlows: StreetlightPoint[] = [
      // Eternal Anchor brass survey lantern
      { x: ANCHOR_X, z: ANCHOR_Z, radius: 3.0, intensity: 0.65, color: '#ffd08e', minEra: 0 },
      // Capitol cornerstone & full Capitol architectural uplight
      { x: CAPITOL_X, z: CAPITOL_Z, radius: 5.0, intensity: 0.78, color: '#ffe4b4', minEra: 0 },
      { x: CAPITOL_X - 2.6, z: CAPITOL_Z, radius: 3.8, intensity: 0.56, color: '#ffe4b4', minEra: 1 },
      // Washington Monument floodlight ring
      { x: MONUMENT_X, z: MONUMENT_Z, radius: 4.2, intensity: 0.72, color: '#ffe8c2', minEra: 1 },
      // Smithsonian Castle & White House & Treasury
      { x: CASTLE_X, z: CASTLE_Z, radius: 3.2, intensity: 0.50, color: '#ffd08e', minEra: 1 },
      { x: WHITE_HOUSE_X, z: WHITE_HOUSE_Z, radius: 4.0, intensity: 0.70, color: '#ffe6ba', minEra: 1 },
      { x: TREASURY_X, z: TREASURY_Z, radius: 3.0, intensity: 0.45, color: '#ffdfa4', minEra: 1 },
      { x: EISENHOWER_X, z: EISENHOWER_Z, radius: 3.0, intensity: 0.42, color: '#ffdda0', minEra: 2 },
      // Lincoln Memorial & WWII Memorial
      { x: LINCOLN_X, z: LINCOLN_Z, radius: 4.4, intensity: 0.76, color: '#ffe4b4', minEra: 2 },
      { x: WWII_X, z: WWII_Z, radius: 3.0, intensity: 0.54, color: '#ffe4b4', minEra: 4 },
      // Jefferson Memorial across Tidal Basin
      { x: JEFFERSON_X, z: JEFFERSON_Z, radius: 3.8, intensity: 0.70, color: '#ffe4b4', minEra: 3 },
      // Arlington Bridge span glow
      { x: -34.5, z: 2.9, radius: 3.0, intensity: 0.46, color: '#ffdea4', minEra: 3 },
      { x: -39.2, z: 5.1, radius: 3.0, intensity: 0.46, color: '#ffdea4', minEra: 3 },
      // Smithsonian North & South Museum Rows (tight facade collars, keeping central Mall lawn velvety green!)
      { x: NMAAHC_X, z: NMAAHC_Z, radius: 3.2, intensity: 0.62, color: '#ffc878', minEra: 4 },
      { x: AMER_HIST_X, z: AMER_HIST_Z, radius: 3.0, intensity: 0.46, color: '#ffe2b0', minEra: 3 },
      { x: NAT_HIST_X, z: NAT_HIST_Z, radius: 3.2, intensity: 0.52, color: '#ffe2b0', minEra: 2 },
      { x: NGA_WEST_X, z: NGA_WEST_Z, radius: 3.2, intensity: 0.50, color: '#ffe2b0', minEra: 3 },
      { x: NGA_EAST_X, z: NGA_EAST_Z, radius: 3.0, intensity: 0.48, color: '#ffe0ac', minEra: 4 },
      { x: AIR_SPACE_X, z: AIR_SPACE_Z, radius: 3.0, intensity: 0.50, color: '#ffe0ac', minEra: 4 },
      { x: HIRSHHORN_X, z: HIRSHHORN_Z, radius: 2.8, intensity: 0.46, color: '#ffe2b0', minEra: 4 },
      { x: GRANT_X, z: GRANT_Z, radius: 3.2, intensity: 0.54, color: '#ffe2b0', minEra: 2 },
      // Federal Triangle & Capitol Hill Icons
      { x: OLD_POST_X, z: OLD_POST_Z, radius: 3.2, intensity: 0.54, color: '#ffdc9e', minEra: 2 },
      { x: ARCHIVES_X, z: ARCHIVES_Z, radius: 3.2, intensity: 0.52, color: '#ffe2b0', minEra: 3 },
      { x: SUPREME_X, z: SUPREME_Z, radius: 3.4, intensity: 0.58, color: '#ffe6b8', minEra: 3 },
      { x: LOC_X, z: LOC_Z, radius: 3.4, intensity: 0.54, color: '#ffe2b0', minEra: 2 },
    ];

    const allLamps: StreetlightPoint[] = [
      ...roadNetwork.lampPositions,
      ...waterAndParks.lampPositions,
      ...cityDistrict.lampHintPositions,
      ...heroMonumentGlows,
    ];
    const worldBounds = { minX: -46, minZ: -46, maxX: 46, maxZ: 46 };
    radianceEarly = createStreetlightRadianceMap(scope, allLamps, worldBounds, {
      resolution: 256,
      maxEra: 0,
    });
    radianceCivilWar = createStreetlightRadianceMap(scope, allLamps, worldBounds, {
      resolution: 384,
      maxEra: 1,
    });
    radianceModern = createStreetlightRadianceMap(scope, allLamps, worldBounds, {
      resolution: 512,
      maxEra: 4,
    });
    radianceModern.apply(kits, 0.30);

    // 7. PERMANENT PHYSICAL ANCHOR (Witness Elm & 1793 L'Enfant Boundary Stone)
    const anchorGroup = buildPermanentAnchor(scope, kits);
    group.add(anchorGroup);

    // Shared resin botanical material for hand-placed formal Mall Elms & Cherry Trees (receives uStreetLightMap!)
    const formalBotanicalMat = kits.materials.createResinMaterial(
      {
        color: '#d4e2ce',
        vertexColors: true,
        roughness: 0.90,
        metalness: 0.0,
        rimStrength: 0.14,
        dryBrushStrength: 0.05,
        creviceStrength: 0.24,
      },
      scope
    );

    // ========================================================================
    // ERA 0 (1793): Swamp Creek, Staked Boulevards, Capitol Foundation & Kilns
    // ========================================================================
    const cap1793 = buildCapitol1793Foundation(scope, kits);
    group.add(cap1793);
    registerProp(cap1793, 0, 0, 'extrude');

    // Smoking Brick Kilns near Capitol Hill & Tiber Creek
    const kilnPositions: Array<[number, number]> = [
      [11.5, 1.8],
      [18.5, -1.8],
      [2.2, 5.4],
    ];
    for (let k = 0; k < kilnPositions.length; k++) {
      const [kx, kz] = kilnPositions[k];
      const kiln = buildBrickKiln(kx, kz, scope, kits);
      group.add(kiln);
      registerProp(kiln, 0, 0, 'extrude');

      for (let p = 0; p < 4; p++) {
        const mat = new THREE.SpriteMaterial({
          map: kits.textures.getSmokePuffTexture(),
          color: '#d8c8b6',
          transparent: true,
          opacity: 0.45,
          depthWrite: false,
        });
        scope.trackMaterial(mat);
        const sp = new THREE.Sprite(mat);
        group.add(sp);
        smokePuffs.push({
          sprite: sp,
          origin: new THREE.Vector3(kx, sampleDCHeight(kx, kz) + 1.45, kz),
          phase: p * 0.25 + k * 0.13,
          minEra: 0,
          maxEra: 0,
          heightSpan: 3.2,
          baseScale: 0.65,
          driftX: 0.85,
        });
      }
    }

    // Early Federal Brick Rowhouses & Quarryman Cottages (1793)
    const federalHouses: Array<{ x: number; z: number; rot: number; surface: 'colonial_brick' | 'clapboard'; w: number; d: number; h: number }> = [
      { x: 25.2, z: -6.8, rot: 0.12, surface: 'colonial_brick', w: 1.65, d: 1.85, h: 1.55 },
      { x: 28.4, z: -7.4, rot: -0.08, surface: 'colonial_brick', w: 1.60, d: 1.75, h: 1.48 },
      { x: 33.8, z: -6.4, rot: -0.22, surface: 'clapboard', w: 1.50, d: 1.70, h: 1.40 },
      { x: 26.8, z: 5.4, rot: Math.PI + 0.1, surface: 'colonial_brick', w: 1.65, d: 1.80, h: 1.52 },
      { x: 31.2, z: 6.2, rot: Math.PI - 0.15, surface: 'clapboard', w: 1.55, d: 1.72, h: 1.42 },
      { x: -4.2, z: 8.6, rot: 0.25, surface: 'clapboard', w: 1.45, d: 1.65, h: 1.32 },
    ];
    for (let i = 0; i < federalHouses.length; i++) {
      const cfg = federalHouses[i];
      const hObj = kits.arch.createColonialHouse(
        {
          width: cfg.w,
          depth: cfg.d,
          height: cfg.h,
          roofStyle: i % 3 === 0 ? 'gambrel' : 'gable',
          wallSurface: cfg.surface,
          hasChimney: true,
          seed: 1793 + i * 31,
        },
        scope
      );
      hObj.position.set(cfg.x, sampleDCHeight(cfg.x, cfg.z), cfg.z);
      hObj.rotation.y = cfg.rot;
      group.add(hObj);
      registerProp(hObj, 0, 0, 'extrude');
    }

    // Tiber Creek Timber Sandstone Quay (1793) extending cleanly into Tidal Basin edge
    const tiberQuay = kits.arch.createWoodenPier(3.8, 1.45, scope);
    tiberQuay.position.set(-4.6, 0.08, 11.4);
    tiberQuay.rotation.y = 0.65;
    group.add(tiberQuay);
    registerProp(tiberQuay, 0, 0, 'pop');

    // L'Enfant Staked Dirt Boulevard Lantern Stakes & Marsh Reeds (1793)
    const stakesGroup = new THREE.Group();
    const stakeWoodMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#7a593a' }, scope);
    const stakeFlagMat = kits.materials.createResinMaterial({ color: '#d89b4e', roughness: 0.85 }, scope);
    const stakeLanternMat = kits.materials.createEmissiveMaterial('#ffba5a', 3.2, scope);
    for (let i = 0; i < 16; i++) {
      const sx = lerp(-24.0, 23.0, i / 15);
      for (const sz of [-1.8, 1.6]) {
        const sy = sampleDCHeight(sx, sz);
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.042, 0.85, 6), stakeWoodMat);
        post.position.set(sx, sy + 0.42, sz);
        stakesGroup.add(post);
        if (i % 2 === 0) {
          const glow = new THREE.Mesh(new THREE.SphereGeometry(0.075, 6, 6), stakeLanternMat);
          glow.position.set(sx, sy + 0.88, sz);
          stakesGroup.add(glow);
        } else {
          const flag = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.03), stakeFlagMat);
          flag.position.set(sx + 0.13, sy + 0.74, sz);
          stakesGroup.add(flag);
        }
      }
    }
    const reedMat = kits.materials.createResinMaterial({ color: '#56693d', roughness: 0.92 }, scope);
    for (let r = 0; r < 38; r++) {
      const rx = lerp(-27.5, -14.5, rng());
      const rz = lerp(-2.2, 3.2, rng());
      const ry = sampleDCHeight(rx, rz);
      if (ry < 0.25) continue;
      const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.22 + rng() * 0.16, 0.50 + rng() * 0.30, 5), reedMat);
      tuft.position.set(rx, ry + 0.24, rz);
      tuft.rotation.z = (rng() - 0.5) * 0.25;
      stakesGroup.add(tuft);
    }
    scope.trackObject(stakesGroup, { trackMaterials: true });
    group.add(stakesGroup);
    registerProp(stakesGroup, 0, 0, 'pop');

    // Stone-Revetted Washington City Canal Along Constitution Ave (Eras 0–1: 1793 & 1863)
    const cityCanal = buildWashingtonCityCanal(scope, kits);
    group.add(cityCanal);
    registerProp(cityCanal, 0, 1, 'pop');

    // ========================================================================
    // ERA 1 (1863): Cast-Iron Capitol Dome, 152-ft Obelisk Stump, Castle, White House, Tents & Rail
    // ========================================================================
    const usCapitol = buildUSCapitol(scope, kits);
    group.add(usCapitol);
    registerProp(usCapitol, 1, 4, 'extrude');

    const washMonument = buildWashingtonMonument(scope, kits);
    group.add(washMonument);
    registerProp(washMonument, 1, 4, 'extrude');

    const smithCastle = buildSmithsonianCastle(scope, kits);
    group.add(smithCastle);
    registerProp(smithCastle, 1, 4, 'extrude');

    // The White House & Treasury Building directly North of Washington Monument & The Ellipse!
    const whiteHouse = buildWhiteHouse(scope, kits);
    group.add(whiteHouse);
    registerProp(whiteHouse, 1, 4, 'extrude');

    const treasuryBldg = buildWhiteHouseFlanks(TREASURY_X, TREASURY_Z, false, scope, kits);
    group.add(treasuryBldg);
    registerProp(treasuryBldg, 1, 4, 'extrude');

    // Permanent 1835 C&O Canal Lockkeeper's House at exact 17th St & Constitution Ave NW!
    const lockHouse = kits.arch.createColonialHouse(
      {
        width: 1.15,
        depth: 1.35,
        height: 1.15,
        roofStyle: 'gable',
        wallSurface: 'limestone',
        wallColor: '#d2c9b8',
        roofColor: '#45484f',
        hasChimney: true,
        seed: 1835,
      },
      scope
    );
    lockHouse.position.set(LOCKHOUSE_X, sampleDCHeight(LOCKHOUSE_X, LOCKHOUSE_Z), LOCKHOUSE_Z);
    lockHouse.rotation.y = 0.04;
    group.add(lockHouse);
    registerProp(lockHouse, 1, 4, 'extrude');

    // Union Army Canvas Supply Tents & Winter Encampment (1863)
    const unionCampGroup = new THREE.Group();
    const tentCoords: Array<[number, number, number]> = [
      [-18.5, -1.2, 0.2],
      [-16.4, -1.4, -0.15],
      [-14.2, -1.1, 0.1],
      [-12.2, -1.3, -0.1],
      [-18.2, 1.9, 0.18],
      [-16.0, 2.0, -0.12],
      [-13.8, 1.8, 0.08],
      [-11.8, 1.7, -0.2],
      [1.2, -0.6, 0.12],
      [3.4, -0.5, -0.15],
      [11.2, -0.7, 0.08],
      [13.4, 0.6, -0.14],
    ];
    for (let i = 0; i < tentCoords.length; i++) {
      const [tx, tz, rot] = tentCoords[i];
      unionCampGroup.add(buildUnionTent(tx, tz, rot, i % 2 === 0, scope, kits));
    }
    const campFireMat = kits.materials.createEmissiveMaterial('#ff8836', 3.5, scope);
    for (const [fx, fz] of [
      [-15.2, 0.3],
      [-11.5, 0.2],
      [2.2, 0.4],
      [12.4, -0.2],
    ]) {
      const fy = sampleDCHeight(fx, fz);
      const brazier = new THREE.Mesh(new THREE.DodecahedronGeometry(0.16, 0), campFireMat);
      brazier.position.set(fx, fy + 0.16, fz);
      unionCampGroup.add(brazier);
      const pool = kits.arch.createLightPool(2.6, '#ff9f4a', 0.56, scope);
      pool.position.set(fx, fy + 0.05, fz);
      unionCampGroup.add(pool);
    }
    const sentryPositions = Array.from({ length: 24 }, (_, i) => {
      const sx = lerp(-19.5, -10.5, (i % 12) / 11) + (rng() - 0.5) * 0.6;
      const sz = i < 12 ? -0.5 + (rng() - 0.5) * 0.8 : 1.1 + (rng() - 0.5) * 0.8;
      return {
        x: sx,
        y: sampleDCHeight(sx, sz),
        z: sz,
        rotY: rng() * Math.PI * 2,
        scale: 0.90,
        colorHex: i % 3 === 0 ? '#364d72' : '#415575',
      };
    });
    unionCampGroup.add(kits.arch.createMiniatureFigurineInstanced(sentryPositions, scope));
    scope.trackObject(unionCampGroup, { trackMaterials: true });
    group.add(unionCampGroup);
    registerProp(unionCampGroup, 1, 1, 'pop');

    // Civil War Military Rail Spur crossing the Mall (1863 along Maryland Ave / South Mall z = 1.65)
    const railGroup = new THREE.Group();
    const tieMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#58402c' }, scope);
    const railSteelMat = kits.materials.createResinMaterial(
      { color: '#6b727a', metalness: 0.8, roughness: 0.35 },
      scope
    );
    const railZ = 0.65;
    for (let x = -2.5; x <= 23.0; x += 0.65) {
      const y = sampleDCHeight(x, railZ);
      const tie = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.05, 0.72), tieMat);
      tie.position.set(x, y + 0.03, railZ);
      railGroup.add(tie);
    }
    for (const rOff of [-0.24, 0.24]) {
      const pts: THREE.Vector3[] = [];
      for (let x = -2.5; x <= 23.0; x += 2) {
        pts.push(new THREE.Vector3(x, sampleDCHeight(x, railZ) + 0.08, railZ + rOff));
      }
      railGroup.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.028, 5, false), railSteelMat));
    }
    scope.trackObject(railGroup, { trackMaterials: true });
    group.add(railGroup);
    registerProp(railGroup, 1, 1, 'pop');

    // Delicate Organic Winter Snow Drifts for 1863 Civil War Winter
    const snowAccents = new THREE.Group();
    const snowMat = kits.materials.createResinMaterial(
      { color: '#dfe8f5', roughness: 0.88, rimStrength: 0.34, dryBrushStrength: 0.14 },
      scope
    );
    const organicDrifts: Array<[number, number, number, number]> = [
      [-18.0, -0.4, 1.4, 0.72],
      [-11.5, 2.2, 1.25, 0.68],
      [-4.2, -0.6, 1.35, 0.72],
      [3.5, -0.8, 1.45, 0.76],
      [11.0, 0.4, 1.50, 0.78],
      [19.5, -0.9, 1.55, 0.82],
      [26.0, -2.5, 1.40, 0.75],
      [26.2, 1.8, 1.35, 0.72],
      [-9.2, -8.2, 1.65, 0.90],
      [8.5, -1.2, 1.30, 0.70],
    ];
    for (let i = 0; i < organicDrifts.length; i++) {
      const [dx, dz, rx, rz] = organicDrifts[i];
      const geo = new THREE.IcosahedronGeometry(1.0, 1);
      const pos = geo.attributes.position;
      for (let v = 0; v < pos.count; v++) {
        const vx = pos.getX(v);
        const vy = pos.getY(v);
        const vz = pos.getZ(v);
        const n = 1.0 + 0.18 * Math.sin(vx * 3.4 + i) * Math.cos(vz * 3.1 - i);
        pos.setXYZ(v, vx * rx * n, Math.max(-0.04, vy * 0.12 * n), vz * rz * n);
      }
      geo.computeVertexNormals();
      const mound = new THREE.Mesh(geo, snowMat);
      mound.position.set(dx, sampleDCHeight(dx, dz) + 0.02, dz);
      mound.rotation.y = i * 0.85;
      mound.receiveShadow = true;
      snowAccents.add(mound);
    }
    winterSnowAccents = snowAccents;
    scope.trackObject(snowAccents, { trackMaterials: true });
    group.add(snowAccents);

    // ========================================================================
    // ERA 2 (1922): Lincoln Memorial, Mirror Reflecting Pool, Cherry Blossoms, Natural History, Old Post Office
    // ========================================================================
    const lincolnMem = buildLincolnMemorial(scope, kits);
    group.add(lincolnMem);
    registerProp(lincolnMem, 2, 4, 'extrude');

    const rPool = buildReflectingPool(scope, kits);
    group.add(rPool);
    registerProp(rPool, 2, 4, 'pop');

    const tidalSeawall = buildTidalBasinSeawall(scope, kits);
    group.add(tidalSeawall);
    registerProp(tidalSeawall, 2, 4, 'pop');

    const mallPromenades = buildMallGravelPromenades(scope, kits);
    group.add(mallPromenades);
    registerProp(mallPromenades, 2, 4, 'pop');

    const grantMem = buildGrantMemorial(scope, kits);
    group.add(grantMem);
    registerProp(grantMem, 2, 4, 'extrude');

    const artsInd = buildArtsAndIndustries(scope, kits);
    group.add(artsInd);
    registerProp(artsInd, 2, 4, 'extrude');

    const oldPostTower = buildOldPostOfficeTower(scope, kits);
    group.add(oldPostTower);
    registerProp(oldPostTower, 2, 4, 'extrude');

    const eisenhowerBldg = buildWhiteHouseFlanks(EISENHOWER_X, EISENHOWER_Z, true, scope, kits);
    group.add(eisenhowerBldg);
    registerProp(eisenhowerBldg, 2, 4, 'extrude');

    // National Museum of Natural History (1910 domed neoclassical limestone on North Mall!)
    const natHist = kits.arch.createClassicalMonument(
      {
        width: 3.65,
        depth: 2.05,
        height: 1.55,
        columnsX: 8,
        columnsZ: 4,
        hasDome: true,
        domeRadius: 0.78,
        domeHeight: 1.48,
        hasPediment: true,
        marbleColor: '#e2dbd0',
      },
      scope
    );
    natHist.position.set(NAT_HIST_X, sampleDCHeight(NAT_HIST_X, NAT_HIST_Z), NAT_HIST_Z);
    group.add(natHist);
    registerProp(natHist, 2, 4, 'extrude');

    // Freer Gallery of Art (1923 Italian Renaissance limestone on South Mall)
    const freerWing = kits.arch.createClassicalMonument(
      {
        width: 2.05,
        depth: 1.65,
        height: 1.24,
        columnsX: 6,
        columnsZ: 4,
        hasDome: false,
        hasPediment: false,
        marbleColor: '#dfd7c8',
      },
      scope
    );
    freerWing.position.set(FREER_X, sampleDCHeight(FREER_X, FREER_Z), FREER_Z);
    group.add(freerWing);
    registerProp(freerWing, 2, 4, 'extrude');

    // Formal American Elm Allees Flanking BOTH the Central Mall AND the Reflecting Pool! (McMillan Plan 1922–2026)
    const mallElmGroup = new THREE.Group();
    const elmFoliageCols = ['#304e2a', '#3a5c33', '#2a4525'];
    const elmTipCols = ['#42663a', '#4b7040', '#395a33'];
    const addFormalElm = (ex: number, ez: number, eh: number, rad: number, idx: number) => {
      const ey = sampleDCHeight(ex, ez);
      if (ey < 0.25) return;
      const elm = kits.arch.createFlockedResinTree(
        {
          height: eh,
          canopyRadius: rad,
          trunkColor: '#4c3829',
          foliageColor: elmFoliageCols[idx % elmFoliageCols.length],
          tipColor: elmTipCols[idx % elmTipCols.length],
          clusters: 6,
          seed: 19220 + idx * 29,
        },
        scope
      );
      applyResinBotanicalCanopy(elm, formalBotanicalMat);
      elm.position.set(ex, ey, ez);
      mallElmGroup.add(elm);
    };
    let elmIdx = 0;
    // Formal Reflecting Pool double-bank American Elm allees (-25.8 .. -16.4) — slim & cleanly set back for wide-open mirror sightline!
    for (let i = 0; i < 9; i++) {
      const ex = lerp(-25.8, -16.4, i / 8);
      addFormalElm(ex, -1.52, 1.65, 0.50, elmIdx++);
      addFormalElm(ex, 2.04, 1.65, 0.50, elmIdx++);
    }
    // Formal Central National Mall double rows (14th St -1.8 .. 3rd St 20.4)
    for (let i = 0; i < 12; i++) {
      const ex = lerp(-1.8, 20.4, i / 11);
      addFormalElm(ex, -2.06, 1.72, 0.62, elmIdx++);
      addFormalElm(ex, 1.78, 1.72, 0.62, elmIdx++);
    }
    group.add(mallElmGroup);
    registerProp(mallElmGroup, 2, 4, 'pop');

    // Dense 1912 Tokyo Yoshino Cherry Blossom Ring Strictly Hugging the Exact 29-Vertex OSM Tidal Basin Seawall!
    // Built in 3 seasonal variants sharing exact trunk coordinates:
    //   - Era 2 (1922 Spring): Pastel Sakura Pink!
    //   - Era 3 (Aug 1963 Summer): Lush Summer Emerald Green!
    //   - Era 4 (2026 Celebration): Softly Illuminated Champagne-Blush & Emerald Grove!
    const cherryCoords: Array<[number, number, number]> = [];
    const basinN = TIDAL_BASIN_PTS.length;
    for (let i = 0; i < basinN; i++) {
      const a = TIDAL_BASIN_PTS[i];
      const b = TIDAL_BASIN_PTS[(i + 1) % basinN];
      const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const steps = Math.max(1, Math.round(segLen / 1.85));
      for (let s = 0; s < steps; s++) {
        const t = (s + 0.5) / steps;
        const bx = lerp(a[0], b[0], t);
        const bz = lerp(a[1], b[1], t);
        // Step outward onto dry shore away from Tidal Basin center (-12.27, 9.81)
        const dirX = bx - -12.27;
        const dirZ = bz - 9.81;
        const dl = Math.max(1e-4, Math.hypot(dirX, dirZ));
        const cx = bx + (dirX / dl) * 0.85;
        const cz = bz + (dirZ / dl) * 0.85;
        if (Math.hypot(cx - ANCHOR_X, cz - ANCHOR_Z) < 2.2) continue;
        if (Math.hypot(cx - JEFFERSON_X, cz - JEFFERSON_Z) < 2.3) continue;
        if (sampleDCHeight(cx, cz) < 0.25) continue;
        cherryCoords.push([cx, cz, 1.48 + ((i + s) % 3) * 0.18]);
      }
    }

    cherrySpringGroup = new THREE.Group();
    cherrySummerGroup = new THREE.Group();
    cherryLitGroup = new THREE.Group();

    const springSakuraMat = kits.materials.createResinMaterial(
      {
        color: '#f2dde5',
        vertexColors: true,
        roughness: 0.90,
        emissive: '#381926',
        emissiveIntensity: 0.09,
        nightEmissive: true,
        rimStrength: 0.16,
      },
      scope
    );

    for (let i = 0; i < cherryCoords.length; i++) {
      const [cx, cz, ch] = cherryCoords[i];
      const cy = sampleDCHeight(cx, cz);

      const springTree = kits.arch.createFlockedResinTree(
        {
          height: ch,
          canopyRadius: ch * 0.56,
          trunkColor: '#563c33',
          foliageColor: i % 2 === 0 ? '#e89eb8' : '#f0b8cc',
          tipColor: '#fcebf1',
          clusters: 6,
          seed: 1912 + i * 19,
        },
        scope
      );
      applyResinBotanicalCanopy(springTree, springSakuraMat);
      springTree.position.set(cx, cy, cz);
      cherrySpringGroup.add(springTree);

      const summerTree = kits.arch.createFlockedResinTree(
        {
          height: ch,
          canopyRadius: ch * 0.54,
          trunkColor: '#4a3529',
          foliageColor: i % 2 === 0 ? '#2b4726' : '#35562f',
          tipColor: '#426439',
          clusters: 6,
          seed: 1912 + i * 19,
        },
        scope
      );
      applyResinBotanicalCanopy(summerTree, formalBotanicalMat);
      summerTree.position.set(cx, cy, cz);
      cherrySummerGroup.add(summerTree);

      // Era 4 (July 4, 2026): Deep lush nocturnal summer emerald grove with subtle warm festival canopy accents
      const litTree = kits.arch.createFlockedResinTree(
        {
          height: ch,
          canopyRadius: ch * 0.54,
          trunkColor: '#4a3529',
          foliageColor: i % 5 === 0 ? '#9c6e80' : i % 2 === 0 ? '#2b4726' : '#35562f',
          tipColor: i % 5 === 0 ? '#c49aa8' : '#43663a',
          clusters: 6,
          seed: 1912 + i * 19,
        },
        scope
      );
      applyResinBotanicalCanopy(litTree, formalBotanicalMat);
      litTree.position.set(cx, cy, cz);
      cherryLitGroup.add(litTree);
    }
    group.add(cherrySpringGroup, cherrySummerGroup, cherryLitGroup);

    // ========================================================================
    // ERA 3 (1963): Jefferson Memorial, Arlington Bridge, Federal Triangle, Capitol Hill Icons, 50-Flag Ring & 480 Marchers!
    // ========================================================================
    const jeffMem = buildJeffersonMemorial(scope, kits);
    group.add(jeffMem);
    registerProp(jeffMem, 3, 4, 'extrude');

    const arlBridge = buildArlingtonMemorialBridge(scope, kits);
    group.add(arlBridge);
    registerProp(arlBridge, 3, 4, 'pop');

    const fedTriangle = buildFederalTriangleHeroBlocks(scope, kits);
    group.add(fedTriangle);
    registerProp(fedTriangle, 3, 4, 'extrude');

    const capHillIcons = buildCapitolHillIcons(scope, kits);
    group.add(capHillIcons);
    registerProp(capHillIcons, 3, 4, 'extrude');

    // National Gallery of Art West Building (1941, warm pink-ivory Tennessee marble rotunda)
    const ngaWest = kits.arch.createClassicalMonument(
      {
        width: 3.65,
        depth: 1.85,
        height: 1.48,
        columnsX: 7,
        columnsZ: 4,
        hasDome: true,
        domeRadius: 0.68,
        domeHeight: 1.12,
        hasPediment: true,
        marbleColor: '#eeddd3',
      },
      scope
    );
    ngaWest.position.set(NGA_WEST_X, sampleDCHeight(NGA_WEST_X, NGA_WEST_Z), NGA_WEST_Z);
    group.add(ngaWest);
    registerProp(ngaWest, 3, 4, 'extrude');

    const amerHist = buildAmericanHistoryMuseum(scope, kits);
    group.add(amerHist);
    registerProp(amerHist, 3, 4, 'extrude');

    // Authentic 50-State U.S. Flag Ring Encircling Washington Monument Knoll!
    const flagRingGroup = new THREE.Group();
    const poleMat = kits.materials.createResinMaterial({ color: '#c8ced4', metalness: 0.74, roughness: 0.32 }, scope);
    const flagRedMat = kits.materials.createResinMaterial({ color: '#b83834', roughness: 0.80 }, scope);
    const flagBlueMat = kits.materials.createResinMaterial({ color: '#244172', roughness: 0.80 }, scope);
    const flagCount = 50;

    const poleGeo = new THREE.CylinderGeometry(0.012, 0.016, 1.15, 5);
    const flyGeo = new THREE.BoxGeometry(0.20, 0.12, 0.016);
    const cantonGeo = new THREE.BoxGeometry(0.085, 0.068, 0.020);
    scope.trackGeometry(poleGeo);
    scope.trackGeometry(flyGeo);
    scope.trackGeometry(cantonGeo);

    const poleInst = new THREE.InstancedMesh(poleGeo, poleMat, flagCount);
    const flyInst = new THREE.InstancedMesh(flyGeo, flagRedMat, flagCount);
    const cantonInst = new THREE.InstancedMesh(cantonGeo, flagBlueMat, flagCount);
    const dummy = new THREE.Object3D();

    for (let i = 0; i < flagCount; i++) {
      const ang = (i / flagCount) * Math.PI * 2;
      const fx = MONUMENT_X + Math.cos(ang) * 2.35;
      const fz = MONUMENT_Z + Math.sin(ang) * 2.35;
      const fy = sampleDCHeight(fx, fz);

      dummy.position.set(fx, fy + 0.58, fz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poleInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(fx + 0.10, fy + 1.07, fz + 0.015);
      dummy.rotation.set(0, -0.18, 0);
      dummy.updateMatrix();
      flyInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(fx + 0.048, fy + 1.10, fz + 0.01);
      dummy.rotation.set(0, -0.18, 0);
      dummy.updateMatrix();
      cantonInst.setMatrixAt(i, dummy.matrix);
    }
    poleInst.instanceMatrix.needsUpdate = true;
    flyInst.instanceMatrix.needsUpdate = true;
    cantonInst.instanceMatrix.needsUpdate = true;
    flagRingGroup.add(poleInst, flyInst, cantonInst);
    scope.trackObject(flagRingGroup, { trackMaterials: true });
    group.add(flagRingGroup);
    registerProp(flagRingGroup, 3, 4, 'pop');

    // 1963 March on Washington Assembly: 480 Respectful Instanced Citizens Along Reflecting Pool & Lincoln Steps!
    const marchGroup = new THREE.Group();
    const marcherPositions: Array<{ x: number; y: number; z: number; rotY?: number; scale?: number; colorHex?: string }> = [];
    const marchPalette = ['#ede6d8', '#39465a', '#c89c6c', '#647b8c', '#a8624d', '#d8cfb8', '#4f6252', '#7b6858'];

    for (let i = 0; i < 150; i++) {
      const mx = lerp(-27.2, -25.8, rng());
      const mz = lerp(-1.5, 2.2, rng());
      marcherPositions.push({
        x: mx,
        y: sampleDCHeight(mx, mz),
        z: mz,
        rotY: -Math.PI / 2 + (rng() - 0.5) * 0.35,
        scale: 0.85 + rng() * 0.16,
        colorHex: marchPalette[i % marchPalette.length],
      });
    }
    for (let bank = 0; bank < 2; bank++) {
      const zMin = bank === 0 ? -1.42 : 1.02;
      const zMax = bank === 0 ? -0.45 : 2.02;
      for (let i = 0; i < 165; i++) {
        const mx = lerp(-26.1, -15.8, Math.pow(rng(), 0.82));
        const mz = lerp(zMin, zMax, rng());
        marcherPositions.push({
          x: mx,
          y: sampleDCHeight(mx, mz),
          z: mz,
          rotY: -Math.PI / 2 + (rng() - 0.5) * 0.45,
          scale: 0.84 + rng() * 0.16,
          colorHex: marchPalette[(i + bank * 3) % marchPalette.length],
        });
      }
    }
    marchGroup.add(kits.arch.createMiniatureFigurineInstanced(marcherPositions, scope));

    const placardMat = kits.materials.createResinMaterial({ color: '#f2eadc', roughness: 0.86 }, scope);
    const stickMat = kits.materials.createResinMaterial({ color: '#6b533b', roughness: 0.9 }, scope);
    for (let p = 0; p < 18; p++) {
      const px = lerp(-26.0, -16.4, p / 17);
      const pz = p % 2 === 0 ? -0.95 - (p % 3) * 0.16 : 1.48 + (p % 3) * 0.16;
      const py = sampleDCHeight(px, pz);
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.46, 4), stickMat);
      stick.position.set(px, py + 0.23, pz);
      marchGroup.add(stick);
      const board = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.19, 0.28), placardMat);
      board.position.set(px, py + 0.48, pz);
      board.rotation.y = (rng() - 0.5) * 0.35;
      marchGroup.add(board);
    }

    const flashMat = kits.materials.createEmissiveMaterial('#fff2d4', 3.2, scope);
    for (let f = 0; f < 14; f++) {
      const fx = lerp(-26.6, -16.8, f / 13);
      const fz = f % 2 === 0 ? -0.92 : 1.45;
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.058, 6, 6), flashMat);
      dot.position.set(fx, sampleDCHeight(fx, fz) + 0.38, fz);
      marchGroup.add(dot);
      crowdFlashes.push({ mesh: dot, phase: f * 1.37, freq: 2.4 + (f % 4) * 0.7 });
    }

    // Parked 1960s Charter Buses lining Constitution Ave NW
    for (let b = 0; b < 6; b++) {
      const bx = -24.5 + b * 2.15;
      const bz = -4.2;
      const bus = kits.arch.createMiniatureVehicle('bus', b % 2 === 0 ? '#aebcd0' : '#d2d6dc', scope);
      bus.position.set(bx, sampleDCHeight(bx, bz), bz);
      bus.rotation.y = Math.PI / 2;
      marchGroup.add(bus);
    }

    scope.trackObject(marchGroup, { trackMaterials: true });
    group.add(marchGroup);
    registerProp(marchGroup, 3, 3, 'pop');

    // ========================================================================
    // ERA 4 (2026): NMAAHC Bronze Corona, WWII Memorial, Hirshhorn, Air & Space, NGA East, NMAI, Capitol Pool, Fireworks & Drones!
    // ========================================================================
    const nmaahc = buildNMAAHCCorona(scope, kits);
    group.add(nmaahc);
    registerProp(nmaahc, 4, 4, 'extrude');

    const wwiiMem = buildWWIIMemorial(scope, kits);
    group.add(wwiiMem);
    registerProp(wwiiMem, 4, 4, 'pop');

    const constLake = buildConstitutionGardensLake(scope, kits);
    group.add(constLake);
    registerProp(constLake, 4, 4, 'pop');

    const capPool = buildCapitolReflectingPool(scope, kits);
    group.add(capPool);
    registerProp(capPool, 4, 4, 'pop');

    const hirshhorn = buildHirshhornMuseum(scope, kits);
    group.add(hirshhorn);
    registerProp(hirshhorn, 4, 4, 'extrude');

    const airSpace = buildModernMuseumPavilion(AIR_SPACE_X, AIR_SPACE_Z, 3.25, 1.72, 1.48, 'air_space', scope, kits);
    group.add(airSpace);
    registerProp(airSpace, 4, 4, 'extrude');

    const ngaEast = buildModernMuseumPavilion(NGA_EAST_X, NGA_EAST_Z, 2.35, 1.85, 1.52, 'nga_east', scope, kits);
    group.add(ngaEast);
    registerProp(ngaEast, 4, 4, 'extrude');

    const nmai = buildModernMuseumPavilion(NMAI_X, NMAI_Z, 2.35, 1.72, 1.42, 'nmai', scope, kits);
    group.add(nmai);
    registerProp(nmai, 4, 4, 'extrude');

    // Solar-Lit LED Pathway Bollards along Reflecting Pool & Twin National Mall Gravel Promenades (2026)
    const solarWalkGroup = new THREE.Group();
    const bollardMat = kits.materials.createResinMaterial({ color: '#39424c', metalness: 0.65, roughness: 0.35 }, scope);
    const ledMat = kits.materials.createEmissiveMaterial('#ffe8b6', 3.0, scope);
    const addBollard = (bx: number, bz: number) => {
      const by = sampleDCHeight(bx, bz);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.032, 0.28, 6), bollardMat);
      post.position.set(bx, by + 0.14, bz);
      solarWalkGroup.add(post);
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.04, 6, 6), ledMat);
      led.position.set(bx, by + 0.30, bz);
      solarWalkGroup.add(led);
    };
    for (let i = 0; i < 9; i++) {
      const bx = lerp(-26.0, -16.0, i / 8);
      addBollard(bx, -0.95);
      addBollard(bx, 1.52);
    }
    for (let i = 0; i < 11; i++) {
      const bx = lerp(-2.2, 20.6, i / 10);
      addBollard(bx, -1.92);
      addBollard(bx, 1.64);
    }
    scope.trackObject(solarWalkGroup, { trackMaterials: true });
    group.add(solarWalkGroup);
    registerProp(solarWalkGroup, 4, 4, 'pop');

    // Symmetrical America 250 Fireworks Rig Spanning Lincoln <-> Monument <-> Capitol!
    fireworksRig = kits.arch.createFireworksRig(
      [
        [-22.5, 15.2, -1.5],
        [-14.0, 17.5, -2.5],
        [-5.5, 19.2, -3.5],
        [4.5, 17.8, -4.0],
        [16.0, 16.5, -4.5],
        [27.0, 16.0, -3.5],
      ],
      scope
    );
    group.add(fireworksRig.group);

    // Subtle "250" + 13-Star Semiquincentennial Starlight Drone Constellation
    droneRig = kits.arch.createDroneConstellation(buildAmerica250DronePoints(), scope);
    group.add(droneRig.group);

    // ========================================================================
    // 8. Instanced 3D Golden Scaffolding & Slewing Tower Cranes (One Day = One Era!)
    // ========================================================================
    const scaffoldFootprintsByTarget: Record<number, ScaffoldingFootprint[]> = {
      1: [
        { x: CAPITOL_X, y: sampleDCHeight(CAPITOL_X, CAPITOL_Z), z: CAPITOL_Z, width: 5.0, depth: 8.4, height: 6.4 },
        { x: MONUMENT_X, y: sampleDCHeight(MONUMENT_X, MONUMENT_Z), z: MONUMENT_Z, width: 1.6, depth: 1.6, height: 3.4 },
        { x: CASTLE_X, y: sampleDCHeight(CASTLE_X, CASTLE_Z), z: CASTLE_Z, width: 4.2, depth: 2.0, height: 2.8 },
        { x: WHITE_HOUSE_X, y: sampleDCHeight(WHITE_HOUSE_X, WHITE_HOUSE_Z), z: WHITE_HOUSE_Z, width: 4.2, depth: 2.4, height: 1.8 },
      ],
      2: [
        { x: MONUMENT_X, y: sampleDCHeight(MONUMENT_X, MONUMENT_Z) + 2.9, z: MONUMENT_Z, width: 1.5, depth: 1.5, height: 7.8 },
        { x: LINCOLN_X, y: sampleDCHeight(LINCOLN_X, LINCOLN_Z), z: LINCOLN_Z, width: 3.4, depth: 4.2, height: 3.0 },
        { x: NAT_HIST_X, y: sampleDCHeight(NAT_HIST_X, NAT_HIST_Z), z: NAT_HIST_Z, width: 3.8, depth: 2.4, height: 2.8 },
        { x: OLD_POST_X, y: sampleDCHeight(OLD_POST_X, OLD_POST_Z), z: OLD_POST_Z, width: 2.0, depth: 1.8, height: 4.2 },
      ],
      3: [
        { x: JEFFERSON_X, y: sampleDCHeight(JEFFERSON_X, JEFFERSON_Z), z: JEFFERSON_Z, width: 3.6, depth: 3.8, height: 3.4 },
        { x: NGA_WEST_X, y: sampleDCHeight(NGA_WEST_X, NGA_WEST_Z), z: NGA_WEST_Z, width: 3.8, depth: 2.2, height: 2.6 },
        { x: AMER_HIST_X, y: sampleDCHeight(AMER_HIST_X, AMER_HIST_Z), z: AMER_HIST_Z, width: 3.4, depth: 2.2, height: 2.2 },
        { x: ARCHIVES_X, y: sampleDCHeight(ARCHIVES_X, ARCHIVES_Z), z: ARCHIVES_Z, width: 2.6, depth: 2.0, height: 2.4 },
      ],
      4: [
        { x: NMAAHC_X, y: sampleDCHeight(NMAAHC_X, NMAAHC_Z), z: NMAAHC_Z, width: 2.8, depth: 2.8, height: 2.6 },
        { x: HIRSHHORN_X, y: sampleDCHeight(HIRSHHORN_X, HIRSHHORN_Z), z: HIRSHHORN_Z, width: 2.0, depth: 2.0, height: 1.8 },
        { x: AIR_SPACE_X, y: sampleDCHeight(AIR_SPACE_X, AIR_SPACE_Z), z: AIR_SPACE_Z, width: 3.4, depth: 2.0, height: 1.9 },
        { x: NGA_EAST_X, y: sampleDCHeight(NGA_EAST_X, NGA_EAST_Z), z: NGA_EAST_Z, width: 2.6, depth: 2.1, height: 2.0 },
      ],
    };

    for (const eraKey of [1, 2, 3, 4]) {
      const rig = kits.arch.createInstancedScaffoldingRig(scaffoldFootprintsByTarget[eraKey], scope);
      group.add(rig.group);
      scaffoldRigs[eraKey] = rig;
    }

    const craneSpecs: Array<{ x: number; z: number; h: number; jib: number; targetEra: number }> = [
      { x: 25.4, z: -2.2, h: 8.2, jib: 5.2, targetEra: 1 },
      { x: -24.8, z: -2.2, h: 6.8, jib: 4.8, targetEra: 2 },
      { x: -4.2, z: 1.6, h: 9.8, jib: 5.2, targetEra: 2 },
      { x: 11.2, z: -2.2, h: 6.4, jib: 4.5, targetEra: 3 },
      { x: -1.6, z: -1.8, h: 6.2, jib: 4.4, targetEra: 4 },
    ];
    for (let i = 0; i < craneSpecs.length; i++) {
      const sp = craneSpecs[i];
      const handle = kits.arch.createTowerCrane(sp.h, sp.jib, scope);
      handle.group.position.set(sp.x, sampleDCHeight(sp.x, sp.z), sp.z);
      group.add(handle.group);
      transitionCranes.push({ handle, forTargetEra: sp.targetEra, phaseOffset: i * 1.4 });
    }

    // ========================================================================
    // 9. Bespoke Era Hero Micro-Life (Complementing 160 Real-OSM Traffic Vehicles!)
    // ========================================================================
    // Era 0: 2 Sandstone Canal Barges on Tidal Basin / Potomac + 2 Ox-drawn Stone Carts
    for (let i = 0; i < 2; i++) {
      const barge = buildSandstoneBarge(scope, kits);
      group.add(barge);
      vehicles.push({ mesh: barge, kind: 'barge', minEra: 0, maxEra: 0, phase: i * 0.52, speed: 0.036, lane: i });

      const cart = kits.arch.createMiniatureVehicle('wagon', undefined, scope);
      cart.scale.setScalar(0.78);
      group.add(cart);
      vehicles.push({ mesh: cart, kind: 'ox_cart', minEra: 0, maxEra: 0, phase: i * 0.48, speed: 0.042, lane: i });
    }

    // Era 1: Civil War Steam Locomotive + Supply Boxcars + Headlamp Cone + Steam Puffs + Caissons
    const trainGroup = new THREE.Group();
    const loco = kits.arch.createMiniatureVehicle('steam_locomotive', '#24272d', scope);
    loco.scale.setScalar(0.86);
    trainGroup.add(loco);
    const carWoodMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#6b4730' }, scope);
    for (let c = 1; c <= 2; c++) {
      const boxcar = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.48, 1.18), carWoodMat);
      boxcar.position.set(0, 0.36, -c * 1.42 - 0.14);
      boxcar.castShadow = true;
      trainGroup.add(boxcar);
    }
    const coneMat = new THREE.MeshBasicMaterial({
      color: '#ffe29c',
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    scope.trackMaterial(coneMat);
    const coneGeo = new THREE.ConeGeometry(0.65, 2.8, 12, 1, true);
    coneGeo.rotateX(-Math.PI / 2);
    coneGeo.translate(0, 0.45, 2.25);
    scope.trackGeometry(coneGeo);
    trainHeadlightCone = new THREE.Mesh(coneGeo, coneMat);
    trainGroup.add(trainHeadlightCone);
    scope.trackObject(trainGroup, { trackMaterials: true });
    group.add(trainGroup);
    vehicles.push({ mesh: trainGroup, kind: 'train', minEra: 1, maxEra: 1, phase: 0.15, speed: 0.072, lane: 0 });

    for (let s = 0; s < 5; s++) {
      const smMat = new THREE.SpriteMaterial({
        map: kits.textures.getSmokePuffTexture(),
        color: '#e6edf6',
        transparent: true,
        opacity: 0.50,
        depthWrite: false,
      });
      scope.trackMaterial(smMat);
      const sp = new THREE.Sprite(smMat);
      group.add(sp);
      smokePuffs.push({
        sprite: sp,
        origin: new THREE.Vector3(0, 1.35, railZ),
        phase: s * 0.2,
        minEra: 1,
        maxEra: 1,
        heightSpan: 2.4,
        baseScale: 0.56,
        driftX: -0.9,
      });
    }

    for (let i = 0; i < 2; i++) {
      const caisson = kits.arch.createMiniatureVehicle('wagon', undefined, scope);
      caisson.scale.setScalar(0.76);
      group.add(caisson);
      vehicles.push({ mesh: caisson, kind: 'caisson', minEra: 1, maxEra: 1, phase: i * 0.5 + 0.1, speed: 0.052, lane: i });
    }

    // Era 2 (1922): Electric Streetcar along Pennsylvania/Constitution + Wooden Tidal Basin Rowboats!
    const streetcar = buildStreetcar1922(scope, kits);
    group.add(streetcar);
    vehicles.push({ mesh: streetcar, kind: 'streetcar', minEra: 2, maxEra: 2, phase: 0.35, speed: 0.058, lane: 0 });

    for (let i = 0; i < 4; i++) {
      const boat = buildRowboat1922(scope, kits);
      group.add(boat);
      vehicles.push({ mesh: boat, kind: 'rowboat', minEra: 2, maxEra: 2, phase: i * 0.25, speed: 0.040, lane: i });
    }

    // Era 3–4 (1963–2026): Swept-Wing Jetliner Banking High Over Potomac River!
    const jet = buildJetliner1963(scope, kits);
    group.add(jet);
    vehicles.push({ mesh: jet, kind: 'jet', minEra: 3, maxEra: 4, phase: 0.22, speed: 0.048, lane: 0 });

    // Era 4 (2026): Glowing Potomac Evening Tour Boats + National Mall Cyclists!
    for (let i = 0; i < 3; i++) {
      const ferry = kits.arch.createMiniatureVehicle('electric_ferry', '#eaf0f6', scope);
      ferry.scale.setScalar(0.82);
      group.add(ferry);
      vehicles.push({ mesh: ferry, kind: 'boat_2026', minEra: 4, maxEra: 4, phase: i * 0.33, speed: 0.036, lane: i });
    }
    for (let i = 0; i < 6; i++) {
      const cyc = buildCyclist2026(scope, kits);
      group.add(cyc);
      vehicles.push({ mesh: cyc, kind: 'cyclist', minEra: 4, maxEra: 4, phase: i * 0.167, speed: 0.068, lane: i % 2 });
    }

    // Pooled Weather Particle Rig (1863 Snow / 1922 Cherry Petals / Studio Rain)
    weatherRig = kits.arch.createWeatherParticleRig(scope);
    group.add(weatherRig.group);

    // Collect EVERY monument additive ground disc & streetlamp puddle once so sunny 1922/1963 have ZERO yellow floor decals!
    lightPoolRecords.length = 0;
    const poolTex = kits.textures.getLightPoolTexture();
    const seenPools = new Set<THREE.MeshBasicMaterial>();
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshBasicMaterial) {
        if (
          obj.material.blending === THREE.AdditiveBlending &&
          obj.material.map === poolTex &&
          !seenPools.has(obj.material)
        ) {
          seenPools.add(obj.material);
          lightPoolRecords.push({ mat: obj.material, baseOpacity: obj.material.opacity });
        }
      }
    });

    void DC_REAL_WORLD_META;
  };

  // --------------------------------------------------------------------------
  // Pure Deterministic Lighting Profile (Sunlit National Mall Majority + 2026 Royal Blue-Hour!)
  // --------------------------------------------------------------------------

  const getEraLightProfile = (
    eraFloat: number,
    transitionPhase: EraTransitionPhase,
    overrides: StudioOverrides
  ): LightingState => {
    const clamped = Math.max(0, Math.min(4, eraFloat));
    const idxA = Math.min(4, Math.floor(clamped));
    const idxB = Math.min(4, Math.ceil(clamped));
    const mixT = smootherstep(0, 1, clamped - idxA);

    const eraA = DC_DESCRIPTOR.eras[idxA];
    const eraB = DC_DESCRIPTOR.eras[idxB];
    const domEra = mixT < 0.5 ? eraA : eraB;

    const baseNight = lerp(eraA.defaultNightFactor, eraB.defaultNightFactor, mixT);
    const baseWeatherInt = lerp(eraA.weatherIntensity, eraB.weatherIntensity, mixT);
    const bloomBase = lerp(idxA === 4 ? 0.58 : 0.46, idxB === 4 ? 0.58 : 0.46, mixT);

    const state = buildStandardEraLighting({
      gradePreset: eraA.gradePreset,
      baseNightFactor: baseNight,
      baseWeather: eraA.weather,
      baseWeatherIntensity: baseWeatherInt,
      transitionPhase,
      overrides,
      bloomBase,
    });

    // Smoothly blend discrete weather/palette attributes across era boundaries (ZERO step at mixT = 0.5!)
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

    // Smooth era-specific daylight & royal blue-hour photographic polish (ZERO binary snaps!)
    const e1W = 1.0 - smoothstep(0.0, 0.85, Math.abs(clamped - 1.0));
    const e2W = 1.0 - smoothstep(0.0, 0.85, Math.abs(clamped - 2.0));
    const e3W = 1.0 - smoothstep(0.0, 0.85, Math.abs(clamped - 3.0));
    const e4W = 1.0 - smoothstep(0.0, 0.85, Math.abs(clamped - 4.0));
    const dayAmt = 1.0 - smoothstep(0.18, 0.55, state.nightFactor);
    const nightAmt = smoothstep(0.38, 0.80, state.nightFactor);

    // Subtle cool ground bounce only at twilight/night; keep sunlit Mall lawns & white marble crisp in daylight!
    state.hemiGroundColor.lerp(new THREE.Color('#1d2432'), nightAmt * 0.42);

    if (overrides.timeOfDay === null) {
      // 1863 Civil War Winter Snow: crisp sunlit winter morning so snow-dusted Capitol dome glistens!
      if (e1W > 0.01 && dayAmt > 0.01) {
        const w = e1W * dayAmt;
        state.sunColor.lerp(new THREE.Color('#f4f7ff'), w * 0.22);
        state.hemiSkyColor.lerp(new THREE.Color('#b6d4f0'), w * 0.25);
      }

      // 1922 Lincoln Memorial & Cherry Blossoms: radiant sunlit spring morning matching dc_1922_mall.jpg!
      if (e2W > 0.01 && dayAmt > 0.01) {
        const w = e2W * dayAmt;
        state.skyTopColor.lerp(new THREE.Color('#286fc0'), w * 0.24);
        state.skyHorizonColor.lerp(new THREE.Color('#cbe2f6'), w * 0.20);
        state.fogColor.copy(state.skyHorizonColor);
      }

      // 1963 March on Washington: warm sunlit August afternoon matching dc_1963_march.jpg!
      if (e3W > 0.01 && dayAmt > 0.01) {
        const w = e3W * dayAmt;
        state.sunColor.lerp(new THREE.Color('#ffe2b2'), w * 0.24);
        state.skyHorizonColor.lerp(new THREE.Color('#d8e2ec'), w * 0.18);
        state.fogColor.copy(state.skyHorizonColor);
      }

      // 2026 America 250 Campus: crisp royal blue-hour twilight so ALL 872 buildings & marble shine while 250 drones & fireworks blaze!
      if (e4W > 0.01) {
        const blueHourW = e4W * smoothstep(0.30, 0.56, state.nightFactor);
        if (blueHourW > 0.01) {
          state.skyTopColor.lerp(new THREE.Color('#0b1c3d'), blueHourW * 0.65);
          state.skyHorizonColor.lerp(new THREE.Color('#234175'), blueHourW * 0.55);
          state.fogColor.copy(state.skyHorizonColor);
          state.hemiSkyColor.lerp(new THREE.Color('#5d82bc'), blueHourW * 0.45);
        }
      }
    }

    return state;
  };

  // --------------------------------------------------------------------------
  // Pure Deterministic Pose Evaluator (Scrubbable & Split-Screen Safe!)
  // --------------------------------------------------------------------------

  const evaluatePose = (
    eraFloat: number,
    transitionPhase: EraTransitionPhase,
    overrides: StudioOverrides,
    _revealRadius: number
  ): void => {
    const clamped = Math.max(0, Math.min(4, eraFloat));
    const inTrans = transitionPhase.inTransition;
    const fromEra = transitionPhase.fromEra;
    const toEra = transitionPhase.toEra;
    const snapEraNow = Math.round(clamped);

    // 1. Evaluate deterministic era lighting FIRST so all radiance maps, ground pools & lights stay 100% synced!
    const light = getEraLightProfile(eraFloat, transitionPhase, overrides);
    lastNightFactor = light.nightFactor;

    // 2. Update Real-OSM City District (872 buildings), Road Network, Parks & Night-Gated Baked Streetlight Radiance!
    cityDistrict?.evaluate(clamped, transitionPhase, [ANCHOR_X, ANCHOR_Z]);
    roadNetwork?.evaluate(clamped);
    waterAndParks?.evaluate(clamped);

    const nightLampWeight = smoothstep(0.20, 0.65, light.nightFactor);
    if (kitsRef) {
      const targetRadIdx = clamped < 0.55 ? 0 : clamped < 1.55 ? 1 : 2;
      const radHandle =
        targetRadIdx === 0 ? radianceEarly : targetRadIdx === 1 ? radianceCivilWar : radianceModern;
      const radStrength =
        (targetRadIdx === 0 ? 0.20 : targetRadIdx === 1 ? 0.26 : 0.32) *
        (inTrans ? transitionPhase.lightUpProgress : 1.0) *
        nightLampWeight;
      if (radHandle) {
        radHandle.apply(kitsRef, radStrength);
        lastBoundRadianceIdx = targetRadIdx;
      }
    }
    void lastBoundRadianceIdx;

    // Scale EVERY monument additive ground disc & streetlamp pool cleanly by nightFactor (ZERO daylight yellow floor decals!)
    const nightPoolScale =
      smoothstep(0.20, 0.62, light.nightFactor) * (inTrans ? transitionPhase.lightUpProgress : 1.0);
    for (let i = 0; i < lightPoolRecords.length; i++) {
      const rec = lightPoolRecords[i];
      rec.mat.opacity = rec.baseOpacity * nightPoolScale;
      rec.mat.visible = nightPoolScale > 0.005;
    }

    // 3. Seamless Terrain Era Paving & Museum Cutaway Plinth
    if (terrainHandle) {
      terrainHandle.setPlinthMode(overrides.plinthMode);
      const pavingStops = [0.0, 0.28, 0.66, 0.92, 1.0];
      const i0 = Math.min(4, Math.floor(clamped));
      const i1 = Math.min(4, Math.ceil(clamped));
      terrainHandle.setEraPaving(lerp(pavingStops[i0], pavingStops[i1], clamped - i0));
      terrainHandle.setHorizonColor(light.skyHorizonColor);
    }

    if (waterHandle) {
      waterHandle.setPlinthMix(overrides.plinthMode === 'plinth' ? 1.0 : 0.0);
      waterHandle.setHorizonColor(light.skyHorizonColor);
      waterHandle.setSun(light.sunDirection, light.sunColor, light.nightFactor);
    }

    if (reflectingPoolUniforms) {
      reflectingPoolUniforms.uNightFactor.value = light.nightFactor;
      (reflectingPoolUniforms.uSunDir.value as THREE.Vector3).copy(light.sunDirection);
      (reflectingPoolUniforms.uSunColor.value as THREE.Color).copy(light.sunColor);
      (reflectingPoolUniforms.uHorizonColor.value as THREE.Color).copy(light.skyHorizonColor);
      reflectingPoolUniforms.uBlossomTint.value = 1.0 - smoothstep(0.0, 0.85, Math.abs(clamped - 2.0));
      reflectingPoolUniforms.uMarchGlow.value = 1.0 - smoothstep(0.0, 0.75, Math.abs(clamped - 3.0));
    }

    if (jeffersonLight) {
      const jeffActive = inTrans
        ? fromEra >= 3 && toEra >= 3
          ? 1.0
          : toEra >= 3
            ? smootherstep(0.2, 0.9, transitionPhase.buildProgress)
            : 0.0
        : snapEraNow >= 3
          ? 1.0
          : 0.0;
      const jeffNight = smoothstep(0.22, 0.65, light.nightFactor);
      jeffersonLight.intensity =
        jeffActive * (0.06 + jeffNight * 2.15) * transitionPhase.lightUpProgress;
      jeffersonLight.visible = jeffActive > 0.02 && jeffersonLight.intensity > 0.02;
    }

    // 3. Era-Bound Hero Landmark Demolition Wave & Floor-by-Floor Extrusion
    for (let i = 0; i < eraProps.length; i++) {
      const entry = eraProps[i];
      if (!inTrans) {
        const active = snapEraNow >= entry.minEra && snapEraNow <= entry.maxEra;
        entry.object.visible = active;
        if (active) {
          entry.object.scale.set(1, entry.baseScaleY, 1);
          entry.object.position.y = entry.baseY;
        }
        continue;
      }

      const inFrom = fromEra >= entry.minEra && fromEra <= entry.maxEra;
      const inTo = toEra >= entry.minEra && toEra <= entry.maxEra;

      if (inFrom && inTo) {
        entry.object.visible = true;
        entry.object.scale.set(1, entry.baseScaleY, 1);
        entry.object.position.y = entry.baseY;
      } else if (inFrom && !inTo) {
        const localDemo = clamp01(
          (transitionPhase.demolishProgress - entry.radialDelay * 0.55) /
            Math.max(0.25, 1.0 - entry.radialDelay * 0.55)
        );
        const keep = 1.0 - smootherstep(0, 1, localDemo);
        entry.object.visible = keep > 0.015;
        if (entry.object.visible) {
          if (entry.riseMode === 'extrude') {
            entry.object.scale.set(1, Math.max(0.01, keep * entry.baseScaleY), 1);
            entry.object.position.y = entry.baseY - (1.0 - keep) * 0.22;
          } else {
            entry.object.scale.setScalar(Math.max(0.01, keep));
            entry.object.position.y = entry.baseY;
          }
        }
      } else if (!inFrom && inTo) {
        const localBuild = clamp01(
          (transitionPhase.buildProgress - entry.radialDelay * 0.45) /
            Math.max(0.3, 1.0 - entry.radialDelay * 0.45)
        );
        const rise = smootherstep(0, 1, localBuild);
        entry.object.visible = rise > 0.015;
        if (entry.object.visible) {
          if (entry.riseMode === 'extrude') {
            entry.object.scale.set(1, Math.max(0.01, rise * entry.baseScaleY), 1);
            entry.object.position.y = entry.baseY;
          } else {
            entry.object.scale.setScalar(Math.max(0.01, rise));
            entry.object.position.y = entry.baseY;
          }
        }
      } else {
        entry.object.visible = false;
      }
    }

    // 4. Washington Monument 152-ft Pause -> 1884/1922 Upper Shaft Continuity
    if (monumentUpperShaft && monumentDerrick) {
      if (clamped < 1.05) {
        monumentUpperShaft.visible = false;
        monumentDerrick.visible = clamped > 0.65;
        monumentDerrick.scale.setScalar(1);
      } else if (clamped < 1.98 && inTrans && fromEra === 1 && toEra === 2) {
        const dOut = 1.0 - smootherstep(0.0, 0.35, transitionPhase.demolishProgress);
        monumentDerrick.visible = dOut > 0.02;
        monumentDerrick.scale.setScalar(Math.max(0.01, dOut));
        const uBuild = smootherstep(0.0, 1.0, transitionPhase.buildProgress);
        monumentUpperShaft.visible = uBuild > 0.015;
        monumentUpperShaft.scale.set(1, Math.max(0.01, uBuild), 1);
      } else {
        monumentDerrick.visible = false;
        monumentUpperShaft.visible = true;
        monumentUpperShaft.scale.set(1, 1, 1);
      }
    }

    // 5. Capitol 1863 Civil War Dome Derrick
    if (capitolDerrick) {
      if (!inTrans) {
        capitolDerrick.visible = snapEraNow === 1;
        capitolDerrick.scale.setScalar(1);
      } else if (fromEra === 1 && toEra === 2) {
        const k = 1.0 - smootherstep(0, 1, transitionPhase.demolishProgress);
        capitolDerrick.visible = k > 0.02;
        capitolDerrick.scale.setScalar(Math.max(0.01, k));
      } else {
        capitolDerrick.visible = toEra === 1 && transitionPhase.buildProgress > 0.25;
      }
    }

    // 6. Winter Snow Drifts & Seasonal Tidal Basin Cherry Trees
    if (winterSnowAccents) {
      winterSnowAccents.visible =
        overrides.weather === 'snow' ||
        (overrides.weather === 'auto' && Math.abs(clamped - 1.0) < 0.45);
    }

    if (cherrySpringGroup && cherrySummerGroup && cherryLitGroup) {
      const springActive =
        (!inTrans && snapEraNow === 2) ||
        (inTrans && ((fromEra === 1 && toEra === 2) || (fromEra === 2 && toEra === 3 && transitionPhase.progress < 0.5)));
      const summerActive =
        (!inTrans && snapEraNow === 3) ||
        (inTrans && ((fromEra === 2 && toEra === 3 && transitionPhase.progress >= 0.5) || (fromEra === 3 && toEra === 4 && transitionPhase.progress < 0.5)));
      const litActive =
        (!inTrans && snapEraNow === 4) ||
        (inTrans && fromEra === 3 && toEra === 4 && transitionPhase.progress >= 0.5);

      cherrySpringGroup.visible = springActive;
      cherrySummerGroup.visible = summerActive;
      cherryLitGroup.visible = litActive;

      if (inTrans && fromEra === 1 && toEra === 2) {
        cherrySpringGroup.scale.set(1, Math.max(0.01, smootherstep(0, 1, transitionPhase.buildProgress)), 1);
      } else {
        cherrySpringGroup.scale.set(1, 1, 1);
      }
    }

    // 7. Instanced 3D Golden Scaffolding Cages
    for (const eraKey of [1, 2, 3, 4]) {
      const rig = scaffoldRigs[eraKey];
      if (!rig) continue;
      if (inTrans && toEra === eraKey) {
        rig.update(transitionPhase.scaffoldProgress, transitionPhase.buildProgress, 1.0);
      } else {
        rig.update(0, 0, 0);
      }
    }

    // 8. Pure Split-Screen Visibility Sync
    if (reflectingPoolGroup && !inTrans) {
      reflectingPoolGroup.visible = snapEraNow >= 2;
    }
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      v.mesh.visible = !inTrans && snapEraNow >= v.minEra && snapEraNow <= v.maxEra;
    }
    for (let i = 0; i < smokePuffs.length; i++) {
      const s = smokePuffs[i];
      s.sprite.visible = !inTrans && snapEraNow >= s.minEra && snapEraNow <= s.maxEra;
    }
    for (let i = 0; i < crowdFlashes.length; i++) {
      crowdFlashes[i].mesh.visible = !inTrans && snapEraNow === 3;
    }
    if (fireworksRig) {
      fireworksRig.group.visible =
        overrides.weather === 'fireworks' ||
        (overrides.weather === 'auto' && clamped >= 3.45);
    }
    if (droneRig) {
      droneRig.group.visible = clamped >= 3.6;
    }

    // 9. Waterfront Reflection Ribbons on Potomac River, Tidal Basin & Washington Channel (night-gated so sunny water stays crisp azure!)
    if (waterHandle) {
      const waterReflNight = smoothstep(0.20, 0.65, light.nightFactor);
      tmpReflLights.length = 0;
      if (waterReflNight > 0.01) {
        tmpReflLights.push({
          position: new THREE.Vector3(ANCHOR_X, ANCHOR_Y + 1.8, ANCHOR_Z),
          color: new THREE.Color('#ffc474'),
          intensity: 0.62 * waterReflNight,
        });

        if (snapEraNow === 0) {
          tmpReflLights.push(
            { position: new THREE.Vector3(-4.6, 1.6, 11.4), color: new THREE.Color('#ffad4c'), intensity: 0.58 * waterReflNight },
            { position: new THREE.Vector3(CAPITOL_X, 5.0, CAPITOL_Z), color: new THREE.Color('#ff9842'), intensity: 0.45 * waterReflNight }
          );
        } else {
          tmpReflLights.push(
            { position: new THREE.Vector3(MONUMENT_X, 6.2, MONUMENT_Z), color: new THREE.Color('#fff0cf'), intensity: (snapEraNow >= 2 ? 0.76 : 0.46) * waterReflNight },
            { position: new THREE.Vector3(CAPITOL_X, 8.2, CAPITOL_Z), color: new THREE.Color('#ffe0a2'), intensity: 0.62 * waterReflNight }
          );
        }
        if (snapEraNow >= 2) {
          tmpReflLights.push({
            position: new THREE.Vector3(LINCOLN_X, 3.8, LINCOLN_Z),
            color: new THREE.Color('#ffdfa4'),
            intensity: 0.80 * waterReflNight,
          });
        }
        if (snapEraNow >= 3) {
          tmpReflLights.push(
            { position: new THREE.Vector3(JEFFERSON_X, 3.4, JEFFERSON_Z - 1.2), color: new THREE.Color('#ffdda2'), intensity: 0.82 * waterReflNight },
            { position: new THREE.Vector3(-36.5, 2.2, 4.0), color: new THREE.Color('#ffe0a4'), intensity: 0.58 * waterReflNight },
            { position: new THREE.Vector3(5.8, 1.8, 19.2), color: new THREE.Color('#ffc46e'), intensity: 0.54 * waterReflNight }
          );
        }
        if (snapEraNow === 2) {
          tmpReflLights.push(
            { position: new THREE.Vector3(-15.5, 2.4, 10.5), color: new THREE.Color('#f0a2be'), intensity: 0.48 * waterReflNight },
            { position: new THREE.Vector3(-8.5, 2.4, 12.2), color: new THREE.Color('#f0aec6'), intensity: 0.45 * waterReflNight }
          );
        }
        if (snapEraNow === 4) {
          tmpReflLights.push(
            { position: new THREE.Vector3(-18.0, 14.0, 4.0), color: new THREE.Color('#ffd074'), intensity: (0.55 + fireworkFlashEnergy * 0.85) * waterReflNight },
            { position: new THREE.Vector3(-6.0, 15.0, 2.0), color: new THREE.Color('#7ec8ff'), intensity: (0.48 + fireworkFlashEnergy * 0.70) * waterReflNight }
          );
        }
      }
      waterHandle.setReflectionLights(tmpReflLights);
    }
  };

  // --------------------------------------------------------------------------
  // Continuous Closed-Form Micro-Life Evaluator (60fps, Zero Drift!)
  // --------------------------------------------------------------------------

  const evaluateMicroLife = (
    wallTime: number,
    dt: number,
    eraFloat: number,
    overrides: StudioOverrides
  ): void => {
    const clamped = Math.max(0, Math.min(4, eraFloat));
    const snapEra = Math.round(clamped);
    const frac = clamped - Math.floor(clamped);
    const inTrans = frac > 0.004 && frac < 0.996 && clamped < 4;
    const targetEra = Math.min(4, Math.floor(clamped) + 1);

    // 1. Water, Reflecting Pool & Continuous Real-OSM D.C. Avenue Traffic Streams (160 vehicles!)
    waterHandle?.update(wallTime);
    roadNetwork?.updateTraffic(wallTime, clamped);

    if (reflectingPoolUniforms) {
      reflectingPoolUniforms.uTime.value = wallTime;
    }

    if (anchorLanternGlow) {
      anchorLanternGlow.scale.setScalar(1.0 + Math.sin(wallTime * 3.1) * 0.06);
    }

    // 2. Slewing Construction Cranes during One-Day transitions
    const craneActive = inTrans ? Math.sin(frac * Math.PI) : 0;
    for (let i = 0; i < transitionCranes.length; i++) {
      const c = transitionCranes[i];
      const act = inTrans && targetEra === c.forTargetEra ? craneActive : 0;
      c.handle.update(wallTime + c.phaseOffset, act);
    }

    // 3. Closed-Form Bespoke Hero Vehicles (Barges, Carts, Steam Train, Streetcar, Rowboats, Jetliner, Tour Boats, Cyclists)
    let liveTrainX = -2.0;
    let liveTrainY = 1.2;

    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      const active = !inTrans && snapEra >= v.minEra && snapEra <= v.maxEra;
      v.mesh.visible = active;
      if (!active) continue;

      const u = ((wallTime * v.speed + v.phase) % 1 + 1) % 1;

      if (v.kind === 'barge') {
        const ang = u * Math.PI * 2;
        const bx = -12.6 + Math.cos(ang) * (2.6 + v.lane * 1.1);
        const bz = 10.2 + Math.sin(ang) * (2.0 + v.lane * 0.8);
        v.mesh.position.set(bx, WATER_LEVEL + 0.04 + Math.sin(wallTime * 2.1 + i) * 0.025, bz);
        v.mesh.rotation.y = -ang;
        v.mesh.rotation.z = Math.sin(wallTime * 1.7 + i) * 0.03;
      } else if (v.kind === 'ox_cart') {
        const cx = lerp(-3.2, 24.5, u);
        const cz = lerp(5.2, -1.2, u) + (v.lane - 0.5) * 0.5;
        v.mesh.position.set(cx, sampleDCHeight(cx, cz), cz);
        v.mesh.rotation.y = Math.atan2(27.7, -6.4);
      } else if (v.kind === 'train') {
        const tx = lerp(-2.2, 22.8, u);
        const tz = 0.65;
        const ty = sampleDCHeight(tx, tz) + 0.06;
        v.mesh.position.set(tx, ty, tz);
        v.mesh.rotation.y = Math.PI / 2;
        liveTrainX = tx;
        liveTrainY = ty + 0.95;
        if (trainHeadlightCone) trainHeadlightCone.visible = lastNightFactor > 0.24;
      } else if (v.kind === 'caisson') {
        const dir = v.lane === 0 ? 1 : -1;
        const cx = lerp(-6.0, 22.0, dir > 0 ? u : 1 - u);
        const cz = 3.55 + v.lane * 0.25;
        v.mesh.position.set(cx, sampleDCHeight(cx, cz), cz);
        v.mesh.rotation.y = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
      } else if (v.kind === 'streetcar') {
        const sx = lerp(24.0, -5.0, u);
        const sz = lerp(-3.4, -13.0, u);
        v.mesh.position.set(sx, sampleDCHeight(sx, sz) + 0.05, sz);
        v.mesh.rotation.y = Math.atan2(-29.0, -9.6);
      } else if (v.kind === 'rowboat') {
        const ang = u * Math.PI * 2;
        const rx = -13.2 + Math.cos(ang) * (2.6 + (v.lane % 2) * 1.2);
        const rz = 9.8 + Math.sin(ang) * (2.2 + (v.lane % 2) * 0.9);
        v.mesh.position.set(rx, WATER_LEVEL + 0.03 + Math.sin(wallTime * 2.4 + i) * 0.02, rz);
        v.mesh.rotation.y = -ang;
        v.mesh.rotation.z = Math.sin(wallTime * 2.1 + i) * 0.04;
      } else if (v.kind === 'jet') {
        const jx = lerp(-38.0, 12.0, u);
        const jz = lerp(6.0, 32.0, u) - Math.sin(u * Math.PI) * 5.0;
        const jy = 14.5 + Math.sin(u * Math.PI) * 1.8;
        v.mesh.position.set(jx, jy, jz);
        const nextU = Math.min(1, u + 0.01);
        const nx = lerp(-38.0, 12.0, nextU);
        const nz = lerp(6.0, 32.0, nextU) - Math.sin(nextU * Math.PI) * 5.0;
        v.mesh.rotation.y = Math.atan2(nx - jx, nz - jz);
        v.mesh.rotation.z = -Math.cos(u * Math.PI) * 0.16;
      } else if (v.kind === 'boat_2026') {
        if (v.lane < 2) {
          // Potomac River evening tour boats gliding along real Potomac channel!
          const bz = lerp(-12.0, 26.0, v.lane === 0 ? u : 1 - u);
          const bx = getPotomacCenterXAtZ(bz) + (v.lane === 0 ? 1.2 : -1.2);
          const nextZ = bz + (v.lane === 0 ? 0.5 : -0.5);
          const nextX = getPotomacCenterXAtZ(nextZ) + (v.lane === 0 ? 1.2 : -1.2);
          v.mesh.position.set(bx, WATER_LEVEL + 0.04 + Math.sin(wallTime * 2.0 + i) * 0.025, bz);
          v.mesh.rotation.y = Math.atan2(nextX - bx, nextZ - bz);
        } else {
          // SW Wharf Washington Channel evening water taxi!
          const bx = lerp(0.5, 11.5, u);
          const bz = lerp(15.2, 28.5, u);
          v.mesh.position.set(bx, WATER_LEVEL + 0.04 + Math.sin(wallTime * 2.2 + i) * 0.02, bz);
          v.mesh.rotation.y = Math.atan2(11.0, 13.3);
        }
      } else if (v.kind === 'cyclist') {
        const dir = v.lane === 0 ? 1 : -1;
        const cx = lerp(-2.2, 20.6, dir > 0 ? u : 1 - u);
        const cz = v.lane === 0 ? -1.55 : 1.18;
        v.mesh.position.set(cx, sampleDCHeight(cx, cz) + 0.06, cz);
        v.mesh.rotation.y = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
      }
    }

    // 4. Kiln & Steam Locomotive Smoke Puffs
    for (let i = 0; i < smokePuffs.length; i++) {
      const s = smokePuffs[i];
      const active = !inTrans && snapEra >= s.minEra && snapEra <= s.maxEra;
      s.sprite.visible = active;
      if (!active) continue;

      const life = ((wallTime * 0.36 + s.phase) % 1 + 1) % 1;
      const ox = s.minEra === 1 ? liveTrainX + 0.48 - life * 2.2 : s.origin.x + life * s.driftX;
      const oy = (s.minEra === 1 ? liveTrainY : s.origin.y) + life * s.heightSpan;
      const oz = s.origin.z + Math.sin(wallTime * 1.2 + i) * 0.22;
      s.sprite.position.set(ox, oy, oz);
      const sc = s.baseScale * (0.45 + life * 1.45);
      s.sprite.scale.set(sc, sc, 1);
      (s.sprite.material as THREE.SpriteMaterial).opacity = Math.sin(life * Math.PI) * 0.44;
    }

    // 5. Era 3 (1963) Press Flashbulbs & Candlelight Shimmer
    const is1963 = !inTrans && snapEra === 3;
    for (let i = 0; i < crowdFlashes.length; i++) {
      const f = crowdFlashes[i];
      if (!is1963) {
        f.mesh.visible = false;
        continue;
      }
      const wave = Math.sin(wallTime * f.freq + f.phase);
      const spark = wave > 0.72 ? (wave - 0.72) / 0.28 : 0.18;
      f.mesh.visible = true;
      f.mesh.scale.setScalar(0.55 + spark * 1.15);
    }

    // 6. Weather Particles: 1863 Snow / 1922 Cherry Blossom Petals / Studio Override
    if (weatherRig) {
      let mode: 'none' | 'rain' | 'snow' | 'blossom' | 'dust' = 'none';
      let intensity = 0;

      if (overrides.weather !== 'auto') {
        if (overrides.weather === 'rain') {
          mode = 'rain';
          intensity = 0.85;
        } else if (overrides.weather === 'snow') {
          mode = 'snow';
          intensity = 0.85;
        }
      } else {
        const snowWeight = 1.0 - smoothstep(0.0, 0.55, Math.abs(clamped - 1.0));
        const blossomWeight = 1.0 - smoothstep(0.0, 0.55, Math.abs(clamped - 2.0));
        if (snowWeight > 0.02) {
          mode = 'snow';
          intensity = snowWeight * 0.86;
        } else if (blossomWeight > 0.02) {
          mode = 'blossom';
          intensity = blossomWeight * 0.84;
        }
      }
      weatherRig.update(wallTime, dt, mode, intensity);
    }

    // 7. Era 4 (2026) America 250 Fireworks & "250" Starlight Drone Constellation
    const fireworksActive =
      overrides.weather === 'fireworks'
        ? 0.95
        : overrides.weather === 'auto'
          ? smoothstep(3.45, 3.92, clamped)
          : 0.0;

    fireworkFlashEnergy = Math.max(0, fireworkFlashEnergy - dt * 2.4);
    if (fireworksRig) {
      fireworksRig.update(wallTime, fireworksActive, (burstInt) => {
        fireworkFlashEnergy = Math.min(1.0, Math.max(fireworkFlashEnergy, burstInt));
        audioCueCb?.({ type: 'firework_burst', intensity: burstInt * 0.8 });
      });
    }
    if (reflectingPoolUniforms) {
      reflectingPoolUniforms.uFireworkFlash.value =
        fireworksActive * (0.65 + 0.35 * fireworkFlashEnergy);
    }

    if (droneRig) {
      droneRig.update(wallTime, smoothstep(3.6, 3.96, clamped));
    }
  };

  // --------------------------------------------------------------------------
  // 4 Museum Photography Camera Presets (`overview`, `anchor`, `street`, `landmark`)
  // Mathematically framed to match real aerial photos (dc_2026_mall_aerial.jpg)!
  // --------------------------------------------------------------------------

  const getCameraTarget = (preset: CameraPresetId, eraFloat: number): CameraTargetPose => {
    const clamped = Math.max(0, Math.min(4, eraFloat));

    if (preset === 'anchor') {
      // Intimate close-up of Witness Elm, 1793 L'Enfant Boundary Stone, Tidal Basin & Monument!
      return {
        position: new THREE.Vector3(ANCHOR_X - 7.4, 5.8, ANCHOR_Z + 9.2),
        target: new THREE.Vector3(ANCHOR_X + 0.6, ANCHOR_Y + 1.4, ANCHOR_Z - 0.8),
        fov: 36,
        tiltFocusY: 0.50,
        tiltBlur: 0.92,
      };
    }

    if (preset === 'street') {
      // Iconic axial Reflecting Pool vista (photo-matched to dc_2026_mall_axis_aerial.jpg & dc_1963_march.jpg!):
      // Over Lincoln Memorial straight down the Mirror Pool -> WWII -> Obelisk -> Capitol Dome!
      return {
        position: new THREE.Vector3(-37.8, 7.6, 4.2),
        target: new THREE.Vector3(-5.5, 2.2, 0.0),
        fov: 36,
        tiltFocusY: 0.49,
        tiltBlur: 0.88,
      };
    }

    if (preset === 'landmark') {
      // Era-responsive hero framing sweeping Capitol -> Monument/Tidal Basin/Lincoln -> NMAAHC & 250 Fireworks!
      const pEarly = new THREE.Vector3(16.0, 12.5, 16.5);
      const tEarly = new THREE.Vector3(26.5, 3.4, -0.8);

      const pMid = new THREE.Vector3(-19.5, 13.8, 22.8);
      const tMid = new THREE.Vector3(-13.5, 2.8, 1.5);

      const pMod = new THREE.Vector3(-11.5, 15.2, 25.5);
      const tMod = new THREE.Vector3(2.5, 4.2, -2.0);

      if (clamped <= 2.0) {
        const u = smootherstep(0.6, 2.0, clamped);
        return {
          position: pEarly.lerp(pMid, u),
          target: tEarly.lerp(tMid, u),
          fov: lerp(37, 39, u),
          tiltFocusY: 0.48,
          tiltBlur: 0.86,
        };
      }
      const u = smootherstep(2.6, 4.0, clamped);
      return {
        position: pMid.lerp(pMod, u),
        target: tMid.lerp(tMod, u),
        fov: lerp(39, 41, u),
        tiltFocusY: 0.47,
        tiltBlur: 0.84,
      };
    }

    // Default `overview`: Grand Southwest Helicopter Aerial matching dc_2026_mall_aerial.jpg!
    // Frames Lincoln + Arlington Bridge (left), Mirror Pool + WWII + Washington Monument (center),
    // Tidal Basin cherry blossoms + Jefferson Memorial (front-center, clear of bottom-left HUD!),
    // White House + Ellipse + terracotta Federal Triangle + dense Downtown D.C. (upper backdrop),
    // Smithsonian Museum Rows + Capitol Dome + Supreme Court/LOC + SW Federal Center & Wharf (right)!
    return {
      position: new THREE.Vector3(-25.5, 30.0, 46.5),
      target: new THREE.Vector3(-2.0, 1.0, -2.5),
      fov: 42,
      tiltFocusY: 0.48,
      tiltBlur: 0.72,
    };
  };

  return {
    descriptor: DC_DESCRIPTOR,
    group,
    init,
    evaluatePose,
    evaluateMicroLife,
    getCameraTarget,
    getWaterUniforms: () => waterHandle?.uniforms ?? {},
    getEraLightProfile,
    setAudioCueCallback: (cb) => {
      audioCueCb = cb;
    },
  };
}
