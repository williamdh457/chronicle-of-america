import * as THREE from 'three';
import type {
  ArteryDef,
  AtlasLensId,
  AtlasSceneModule,
  BilingualText,
  CityRecord,
  LensClusterNode,
  LightingState,
  MapId,
  MicroMapId,
  MigrationFlowDef,
  SceneKits,
  StudioOverrides,
  TurningPointDef,
} from '../core/contracts';
import type { DisposableScope } from '../core/DisposableScope';
import {
  US_ATLAS_X_MAX,
  US_ATLAS_X_MIN,
  US_ATLAS_Z_MAX,
  US_ATLAS_Z_MIN,
  US_COASTLINE_RINGS_XZ,
  US_MAJOR_RIVERS,
  US_STATES,
  US_TERRITORIES,
  US_TERRITORY_FRONTIERS_XZ,
  getUSReliefGrid,
  latLonToAtlasXZ,
  sampleUSLandMaskAtXZ,
  sampleUSReliefHeightAtXZ,
  type USReliefGrid,
} from '../data/usReliefData';
import {
  US_CITIES_DATA,
  getFlagshipCity,
  interpolateCityPopulation,
} from '../data/usCitiesData';
import {
  ECONOMY_CLUSTERS,
  ENERGY_CLUSTERS,
  INNOVATION_CLUSTERS,
  US_MEAN_POP_CENTER,
  US_TURNING_POINTS,
  interpolatePopCenter,
} from '../data/usMacroSeries';
import {
  MIGRATION_FLOWS,
  US_ARTERIES,
} from '../data/usArteriesData';

// ============================================================================
// Constants & Shared Palette
// ============================================================================

const RELIEF_HEIGHT_SCALE = 3.05;
const WATER_Y = 0.055;
const HEAT_W = 96;
const HEAT_H = 60;
const NIGHT_W = 192;
const NIGHT_H = 120;
const CITY_STATE_TEX_W = 64;

/**
 * Real U.S. inter-urban megalopolis & coastal corridor light chains (NASA Black Marble inspired).
 * Each corridor ties organically to the real Census populations of its two endpoint cities and
 * activates historically as American electrification & interstate highways spread (1885–2026).
 */
interface MegalopolisCorridorDef {
  cityA: string;
  cityB: string;
  startYear: number;
  peakYear: number;
  width: number;
  density: number;
  pointsLatLon: Array<[number, number]>;
}

const MEGALOPOLIS_CORRIDORS: readonly MegalopolisCorridorDef[] = [
  // 1. BosWash Northeast Megalopolis (Boston -> Providence/Hartford -> NYC -> Philly -> Baltimore -> DC -> Richmond)
  {
    cityA: 'boston',
    cityB: 'nyc',
    startYear: 1885,
    peakYear: 1965,
    width: 0.42,
    density: 68,
    pointsLatLon: [
      [42.36, -71.06],
      [41.82, -71.41], // Providence
      [41.76, -72.68], // Hartford
      [41.31, -72.93], // New Haven
      [41.05, -73.54], // Stamford
      [40.71, -74.01], // NYC
    ],
  },
  {
    cityA: 'nyc',
    cityB: 'philadelphia',
    startYear: 1880,
    peakYear: 1955,
    width: 0.40,
    density: 58,
    pointsLatLon: [
      [40.71, -74.01],
      [40.48, -74.45], // New Brunswick / NJ corridor
      [40.22, -74.76], // Trenton
      [39.95, -75.17], // Philadelphia
    ],
  },
  {
    cityA: 'philadelphia',
    cityB: 'dc',
    startYear: 1885,
    peakYear: 1960,
    width: 0.38,
    density: 60,
    pointsLatLon: [
      [39.95, -75.17],
      [39.74, -75.55], // Wilmington
      [39.29, -76.61], // Baltimore
      [38.91, -77.04], // Washington DC
    ],
  },
  {
    cityA: 'dc',
    cityB: 'richmond',
    startYear: 1915,
    peakYear: 1985,
    width: 0.34,
    density: 34,
    pointsLatLon: [
      [38.91, -77.04],
      [38.30, -77.46], // Fredericksburg
      [37.54, -77.44], // Richmond
      [36.85, -76.29], // Hampton Roads / Norfolk
    ],
  },
  // 2. Great Lakes / Rust Belt Megaregion
  {
    cityA: 'chicago',
    cityB: 'detroit',
    startYear: 1895,
    peakYear: 1965,
    width: 0.46,
    density: 64,
    pointsLatLon: [
      [43.04, -87.91], // Milwaukee
      [41.88, -87.63], // Chicago
      [41.68, -86.25], // South Bend
      [42.28, -83.74], // Ann Arbor
      [42.33, -83.05], // Detroit
    ],
  },
  {
    cityA: 'detroit',
    cityB: 'cleveland',
    startYear: 1895,
    peakYear: 1960,
    width: 0.38,
    density: 46,
    pointsLatLon: [
      [42.33, -83.05],
      [41.65, -83.54], // Toledo
      [41.50, -81.69], // Cleveland
    ],
  },
  {
    cityA: 'cleveland',
    cityB: 'pittsburgh',
    startYear: 1895,
    peakYear: 1960,
    width: 0.38,
    density: 40,
    pointsLatLon: [
      [41.50, -81.69],
      [41.08, -81.52], // Akron
      [41.10, -80.65], // Youngstown
      [40.44, -80.00], // Pittsburgh
    ],
  },
  {
    cityA: 'cleveland',
    cityB: 'buffalo',
    startYear: 1900,
    peakYear: 1965,
    width: 0.32,
    density: 36,
    pointsLatLon: [
      [41.50, -81.69],
      [42.13, -80.09], // Erie
      [42.89, -78.88], // Buffalo
      [43.16, -77.61], // Rochester
    ],
  },
  {
    cityA: 'cleveland',
    cityB: 'cincinnati',
    startYear: 1905,
    peakYear: 1975,
    width: 0.42,
    density: 48,
    pointsLatLon: [
      [41.50, -81.69],
      [39.96, -83.00], // Columbus
      [39.76, -84.19], // Dayton
      [39.10, -84.51], // Cincinnati
    ],
  },
  {
    cityA: 'chicago',
    cityB: 'st_louis',
    startYear: 1905,
    peakYear: 1975,
    width: 0.40,
    density: 46,
    pointsLatLon: [
      [41.88, -87.63],
      [39.77, -86.16], // Indianapolis spur
      [39.78, -89.65], // Springfield
      [38.63, -90.20], // St. Louis
    ],
  },
  // 3. Texas Triangle (Dallas-Fort Worth <-> Austin <-> San Antonio <-> Houston)
  {
    cityA: 'dallas',
    cityB: 'austin',
    startYear: 1930,
    peakYear: 1995,
    width: 0.46,
    density: 56,
    pointsLatLon: [
      [32.76, -97.33], // Fort Worth
      [32.78, -96.80], // Dallas
      [31.55, -97.15], // Waco
      [30.27, -97.74], // Austin
      [29.42, -98.49], // San Antonio
    ],
  },
  {
    cityA: 'austin',
    cityB: 'houston',
    startYear: 1935,
    peakYear: 2000,
    width: 0.44,
    density: 48,
    pointsLatLon: [
      [29.42, -98.49], // San Antonio
      [30.27, -97.74], // Austin
      [29.76, -95.37], // Houston
    ],
  },
  {
    cityA: 'dallas',
    cityB: 'houston',
    startYear: 1935,
    peakYear: 1998,
    width: 0.38,
    density: 36,
    pointsLatLon: [
      [32.78, -96.80],
      [31.20, -95.95],
      [29.76, -95.37],
    ],
  },
  {
    cityA: 'houston',
    cityB: 'new_orleans',
    startYear: 1930,
    peakYear: 1990,
    width: 0.34,
    density: 34,
    pointsLatLon: [
      [29.76, -95.37],
      [30.09, -94.10], // Beaumont
      [30.45, -91.19], // Baton Rouge
      [29.95, -90.07], // New Orleans
    ],
  },
  // 4. California Bay Area -> Central Valley -> Los Angeles -> San Diego Coastal Ribbon
  {
    cityA: 'san_francisco',
    cityB: 'los_angeles',
    startYear: 1915,
    peakYear: 1985,
    width: 0.48,
    density: 82,
    pointsLatLon: [
      [38.58, -121.49], // Sacramento
      [37.77, -122.42], // San Francisco
      [37.34, -121.89], // San Jose
      [36.74, -119.79], // Fresno / Central Valley
      [35.37, -119.02], // Bakersfield
      [34.05, -118.24], // Los Angeles
      [32.72, -117.16], // San Diego
    ],
  },
  // 5. Florida Peninsula (Jacksonville -> Space Coast / Orlando / Tampa -> Miami)
  {
    cityA: 'canaveral',
    cityB: 'miami',
    startYear: 1945,
    peakYear: 2002,
    width: 0.36,
    density: 64,
    pointsLatLon: [
      [30.33, -81.66], // Jacksonville
      [29.21, -81.02], // Daytona
      [28.52, -80.65], // Cape Canaveral
      [28.54, -81.38], // Orlando
      [27.95, -82.46], // Tampa Bay
      [26.71, -80.05], // West Palm Beach
      [25.76, -80.19], // Miami
    ],
  },
  // 6. Piedmont Atlantic Sunbelt (Atlanta -> Charlotte -> Raleigh -> Richmond)
  {
    cityA: 'atlanta',
    cityB: 'richmond',
    startYear: 1935,
    peakYear: 2000,
    width: 0.45,
    density: 62,
    pointsLatLon: [
      [33.75, -84.39], // Atlanta
      [34.85, -82.40], // Greenville
      [35.23, -80.84], // Charlotte
      [35.78, -78.64], // Raleigh-Durham
      [37.54, -77.44], // Richmond
    ],
  },
  // 7. Pacific Northwest (Seattle <-> Portland), Front Range (Denver), Desert Sunbelt (Phoenix)
  {
    cityA: 'seattle',
    cityB: 'portland',
    startYear: 1915,
    peakYear: 1990,
    width: 0.32,
    density: 36,
    pointsLatLon: [
      [47.98, -122.20], // Everett
      [47.61, -122.33], // Seattle
      [47.25, -122.44], // Tacoma
      [45.52, -122.68], // Portland
    ],
  },
  {
    cityA: 'denver',
    cityB: 'denver',
    startYear: 1930,
    peakYear: 2000,
    width: 0.30,
    density: 30,
    pointsLatLon: [
      [40.58, -105.08], // Fort Collins
      [39.74, -104.99], // Denver
      [38.83, -104.82], // Colorado Springs
    ],
  },
  {
    cityA: 'phoenix',
    cityB: 'las_vegas',
    startYear: 1950,
    peakYear: 2008,
    width: 0.34,
    density: 30,
    pointsLatLon: [
      [32.22, -110.97], // Tucson
      [33.45, -112.07], // Phoenix
      [36.17, -115.14], // Las Vegas
    ],
  },
];

/**
 * Cartographic callout offsets (dx, dy, dz) in Atlas world units for densely clustered regions
 * (especially the Northeast Corridor, Bay Area, Great Lakes, Southwest & Texas Triangle).
 * Smoothly scales down to 0 when the camera zooms close in, guaranteeing ZERO label collision
 * at overview distance while snapping directly onto each spire during close inspection!
 */
const CITY_LABEL_OFFSETS: Record<string, readonly [number, number, number]> = {
  boston: [1.35, 0.55, -1.75],
  nyc: [2.85, 0.25, -0.45],
  philadelphia: [-1.85, 0.35, -1.10],
  baltimore: [-1.80, 0.05, 0.25],
  dc: [2.75, -0.10, 1.60],
  richmond: [-1.35, 0.0, 1.45],
  pittsburgh: [-2.15, -0.10, 2.75],
  detroit: [-0.25, 0.55, -2.35],
  cleveland: [-0.95, 0.15, -0.55],
  san_francisco: [-1.35, 0.45, -1.65],
  san_jose: [1.35, 0.0, 1.25],
  los_angeles: [-0.45, 0.0, 0.70],
  flagstaff: [1.10, 0.30, -0.85],
  phoenix: [-0.45, 0.0, 0.75],
  austin: [-1.25, 0.0, 0.20],
  houston: [1.25, 0.0, 0.45],
  canaveral: [1.45, 0.15, -0.25],
};

/**
 * Tiny visual pedestal nudges for tightly packed Northeast Corridor flagships so the
 * sculpted brass beacons sit crisply without encroaching on Philadelphia or Baltimore spires.
 */
const FLAGSHIP_BEACON_OFFSETS: Record<MicroMapId, readonly [number, number]> = {
  nyc: [0.14, -0.06],
  dc: [-0.12, 0.10],
  western: [0, 0],
  canaveral: [0, 0],
};

const LENS_INDEX: Record<AtlasLensId, number> = {
  relief: 0,
  territories: 1,
  population: 2,
  arteries: 3,
  migration: 4,
  economy: 5,
  energy: 6,
  innovation: 7,
  milestones: 8,
};

const TERRITORY_ACQ_YEARS = [1776, 1803, 1819, 1845, 1846, 1848, 1853] as const;

const FRONTIER_YEARS: Record<string, number> = {
  '1783_mississippi': 1783,
  '1803_louisiana_west': 1803,
  '1819_florida_north': 1819,
  '1845_texas_west': 1845,
  '1846_oregon_south': 1846,
  '1853_gadsden_north': 1853,
};

const FLAGSHIP_IDS: readonly MicroMapId[] = ['nyc', 'dc', 'western', 'canaveral'];

const TURNING_POINT_COLORS: Record<TurningPointDef['category'], string> = {
  founding: '#F5C86A',
  expansion: '#E39A54',
  infrastructure: '#E87E52',
  conflict: '#D96D68',
  culture: '#DF9CE0',
  innovation: '#9B92FF',
  space: '#79D0FF',
};

const INNOVATION_LINKS: ReadonlyArray<readonly [string, string]> = [
  ['inno_boston_mit', 'inno_nyc_bell'],
  ['inno_nyc_bell', 'inno_philly_eniac'],
  ['inno_philly_eniac', 'inno_rtp'],
  ['inno_nyc_bell', 'inno_pittsburgh_cmu'],
  ['inno_pittsburgh_cmu', 'inno_chicago_fermi'],
  ['inno_chicago_fermi', 'inno_los_alamos'],
  ['inno_los_alamos', 'inno_pasadena_jpl'],
  ['inno_pasadena_jpl', 'inno_silicon_valley'],
  ['inno_silicon_valley', 'inno_seattle'],
  ['inno_cape_canaveral', 'inno_huntsville'],
  ['inno_huntsville', 'inno_houston_jsc'],
  ['inno_houston_jsc', 'inno_austin'],
  ['inno_austin', 'inno_silicon_valley'],
  ['inno_houston_jsc', 'inno_pasadena_jpl'],
];

// ============================================================================
// Internal Runtime Structures
// ============================================================================

interface CityRuntime {
  record: CityRecord;
  index: number;
  x: number;
  z: number;
  baseY: number;
  currentHeight: number;
  currentPop: number;
}

interface BeaconRuntime {
  mapId: MicroMapId;
  cityId: string;
  x: number;
  z: number;
  baseY: number;
  root: THREE.Group;
  liftGroup: THREE.Group;
  telescopingStem: THREE.Mesh;
  pulseRing: THREE.Mesh;
  hoverRing: THREE.Mesh;
  lighthouseBeam?: THREE.Mesh;
  rocketFlame?: THREE.Mesh;
  currentLift: number;
  targetLift: number;
}

interface ArteryRuntime {
  def: ArteryDef;
  mesh: THREE.Mesh;
  uniforms: Record<string, THREE.IUniform>;
}

interface MigrationRuntime {
  def: MigrationFlowDef;
  curve: THREE.CatmullRomCurve3;
  tubeMesh: THREE.Mesh;
  tubeUniforms: Record<string, THREE.IUniform>;
  particles: THREE.Points;
  particlePositions: Float32Array;
  particleSeeds: Float32Array;
  particleUniforms: Record<string, THREE.IUniform>;
}

interface ClusterLayerRuntime {
  clusters: LensClusterNode[];
  coords: Array<{ x: number; y: number; z: number; color: THREE.Color }>;
  pillars: THREE.InstancedMesh;
  rings: THREE.InstancedMesh;
  pillarMat: THREE.MeshStandardMaterial;
  ringMat: THREE.MeshBasicMaterial;
}

interface InnovationLinkRuntime {
  mesh: THREE.Mesh;
  startYear: number;
  material: THREE.MeshBasicMaterial;
}

interface MilestonePinRuntime {
  def: TurningPointDef;
  x: number;
  y: number;
  z: number;
  group: THREE.Group;
  ring: THREE.Mesh;
  headMat: THREE.MeshStandardMaterial;
  ringMat: THREE.MeshBasicMaterial;
}

// ============================================================================
// Pure Math & Canvas Helpers
// ============================================================================

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / Math.max(1e-6, edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Deterministic fast PRNG so Black Marble light webs render identically across sessions & offline renders */
function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function atlasXZToUV(x: number, z: number): [number, number] {
  return [
    (x - US_ATLAS_X_MIN) / (US_ATLAS_X_MAX - US_ATLAS_X_MIN),
    (z - US_ATLAS_Z_MIN) / (US_ATLAS_Z_MAX - US_ATLAS_Z_MIN),
  ];
}

function createBrassPlaqueTexture(scope: DisposableScope): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;

  const bg = ctx.createLinearGradient(0, 0, 1024, 160);
  bg.addColorStop(0.0, '#8d6934');
  bg.addColorStop(0.28, '#cba15c');
  bg.addColorStop(0.5, '#e2be79');
  bg.addColorStop(0.72, '#be934f');
  bg.addColorStop(1.0, '#86612e');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1024, 160);

  // Subtle brushed horizontal grain
  ctx.fillStyle = 'rgba(28, 18, 8, 0.08)';
  for (let y = 0; y < 160; y += 3) {
    ctx.fillRect(0, y, 1024, 1);
  }

  // Inset museum hairline border
  ctx.strokeStyle = '#3c2912';
  ctx.lineWidth = 4;
  ctx.strokeRect(14, 14, 996, 132);
  ctx.strokeStyle = 'rgba(255, 240, 200, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(22, 22, 980, 116);

  // Corner mounting rivets
  const rivets = [
    [38, 38],
    [986, 38],
    [38, 122],
    [986, 122],
  ];
  for (const [rx, ry] of rivets) {
    ctx.beginPath();
    ctx.arc(rx, ry, 7, 0, Math.PI * 2);
    ctx.fillStyle = '#4a3317';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(rx - 1.5, ry - 1.5, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#efd294';
    ctx.fill();
  }

  // Engraved lettering
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#231609';
  ctx.font = '700 44px Georgia, "Times New Roman", serif';
  ctx.fillText('CHRONICLE OF AMERICA  ·  1776–2026', 512, 68);
  ctx.font = '600 22px Georgia, "Times New Roman", serif';
  ctx.fillStyle = '#3b2611';
  ctx.fillText('SMITHSONIAN RELIEF ATLAS  ·  USGS ALBERS TOPOGRAPHY', 512, 114);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  scope.trackTexture(tex);
  return tex;
}

function createCompassDialTexture(scope: DisposableScope): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;

  ctx.clearRect(0, 0, size, size);

  // Subtle recessed dark-indigo ocean vignette backing inside brass bezel
  const bgGrad = ctx.createRadialGradient(c, c, 12, c, c, c * 0.94);
  bgGrad.addColorStop(0.0, 'rgba(18, 30, 50, 0.85)');
  bgGrad.addColorStop(0.75, 'rgba(9, 17, 32, 0.72)');
  bgGrad.addColorStop(1.0, 'rgba(6, 12, 24, 0.0)');
  ctx.fillStyle = bgGrad;
  ctx.beginPath();
  ctx.arc(c, c, c * 0.94, 0, Math.PI * 2);
  ctx.fill();

  // Concentric antique brass rings
  ctx.strokeStyle = 'rgba(229, 189, 114, 0.85)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(c, c, c * 0.88, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(216, 173, 98, 0.58)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(c, c, c * 0.80, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(c, c, c * 0.42, 0, Math.PI * 2);
  ctx.stroke();

  // Degree tick marks
  for (let deg = 0; deg < 360; deg += 5) {
    const rad = (deg * Math.PI) / 180;
    const isMajor = deg % 45 === 0;
    const isMid = deg % 15 === 0;
    const r0 = isMajor ? c * 0.72 : isMid ? c * 0.76 : c * 0.81;
    const r1 = c * 0.87;
    ctx.strokeStyle = isMajor ? 'rgba(246, 211, 138, 0.92)' : 'rgba(212, 168, 92, 0.55)';
    ctx.lineWidth = isMajor ? 3.2 : isMid ? 2.0 : 1.1;
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(rad) * r0, c + Math.sin(rad) * r0);
    ctx.lineTo(c + Math.cos(rad) * r1, c + Math.sin(rad) * r1);
    ctx.stroke();
  }

  // 8-point engraved cartographic star
  const drawStar = (points: number, rOuter: number, rInner: number, rotOffset: number, colA: string, colB: string) => {
    for (let i = 0; i < points; i++) {
      const a0 = rotOffset + (i * Math.PI * 2) / points;
      const aMid = a0 + Math.PI / points;
      const aPrev = a0 - Math.PI / points;
      // Right facet
      ctx.beginPath();
      ctx.moveTo(c, c);
      ctx.lineTo(c + Math.cos(a0) * rOuter, c + Math.sin(a0) * rOuter);
      ctx.lineTo(c + Math.cos(aMid) * rInner, c + Math.sin(aMid) * rInner);
      ctx.closePath();
      ctx.fillStyle = colA;
      ctx.fill();
      // Left facet
      ctx.beginPath();
      ctx.moveTo(c, c);
      ctx.lineTo(c + Math.cos(a0) * rOuter, c + Math.sin(a0) * rOuter);
      ctx.lineTo(c + Math.cos(aPrev) * rInner, c + Math.sin(aPrev) * rInner);
      ctx.closePath();
      ctx.fillStyle = colB;
      ctx.fill();
    }
  };

  drawStar(4, c * 0.56, c * 0.14, Math.PI / 4, '#c3934a', '#7c5826');
  drawStar(4, c * 0.72, c * 0.17, -Math.PI / 2, '#f2cd83', '#a67a38');

  // Cardinal letters
  ctx.fillStyle = '#fae0a8';
  ctx.font = '700 42px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('N', c, c - c * 0.62 - 36);
  ctx.font = '600 30px Georgia, serif';
  ctx.fillStyle = 'rgba(235, 198, 128, 0.88)';
  ctx.fillText('S', c, c + c * 0.62 + 34);
  ctx.fillText('E', c + c * 0.62 + 34, c);
  ctx.fillText('W', c - c * 0.62 - 34, c);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  scope.trackTexture(tex);
  return tex;
}

function createStripedLighthouseTexture(scope: DisposableScope): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const bands = 6;
  const bandH = canvas.height / bands;
  for (let i = 0; i < bands; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#181c24' : '#efe7d6';
    ctx.fillRect(0, i * bandH, canvas.width, bandH + 1);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  scope.trackTexture(tex);
  return tex;
}

/**
 * Builds the 200x124 DataTextures for the relief shader, carved mountain normals, and ocean shelf:
 * 1) reliefDataTex (LinearFilter): R=elevNorm, G=landMask(0..255), B=lakeMask(0..255), A=coastShelf(0..255)
 * 2) reliefDetailTex (LinearFilter): R=Scharr dH/dx, G=Scharr dH/dz, B=Laplacian ridge/valley curvature,
 *    A=topographic AO (on land) or Great Lakes shoreline proximity (on lake cells)
 * 3) territoryIdTex (NearestFilter): R=territoryMaskId*32 so borders never bleed into bogus IDs
 */
function buildReliefDataTextures(
  grid: USReliefGrid,
  scope: DisposableScope
): {
  reliefDataTex: THREE.DataTexture;
  reliefDetailTex: THREE.DataTexture;
  territoryIdTex: THREE.DataTexture;
} {
  const { nx, nz, elevationNorm, landMask, territoryMask } = grid;
  const total = nx * nz;

  // Compute fast Manhattan/BFS coastal distance field over ocean cells (max distance 16 cells for deep shelf)
  const MAX_DIST = 16;
  const dist = new Uint8Array(total);
  dist.fill(MAX_DIST);
  const queue = new Int32Array(total);
  let qHead = 0;
  let qTail = 0;

  for (let i = 0; i < total; i++) {
    if (landMask[i] === 1) {
      dist[i] = 0;
      queue[qTail++] = i;
    }
  }

  const dirs = [-1, 1, -nx, nx];
  while (qHead < qTail) {
    const cur = queue[qHead++];
    const curD = dist[cur];
    if (curD >= MAX_DIST) continue;
    const cx = cur % nx;
    for (let k = 0; k < 4; k++) {
      const next = cur + dirs[k];
      if (next < 0 || next >= total) continue;
      if (k === 0 && cx === 0) continue;
      if (k === 1 && cx === nx - 1) continue;
      if (dist[next] > curD + 1) {
        dist[next] = curD + 1;
        queue[qTail++] = next;
      }
    }
  }

  // Secondary BFS for Great Lakes interior shore distance (max 4 cells for sapphire shallow rim)
  const MAX_LAKE_DIST = 4;
  const lakeDist = new Uint8Array(total);
  lakeDist.fill(MAX_LAKE_DIST);
  qHead = 0;
  qTail = 0;
  for (let i = 0; i < total; i++) {
    if (landMask[i] !== 2) {
      lakeDist[i] = 0;
      queue[qTail++] = i;
    }
  }
  while (qHead < qTail) {
    const cur = queue[qHead++];
    const curD = lakeDist[cur];
    if (curD >= MAX_LAKE_DIST) continue;
    const cx = cur % nx;
    for (let k = 0; k < 4; k++) {
      const next = cur + dirs[k];
      if (next < 0 || next >= total) continue;
      if (k === 0 && cx === 0) continue;
      if (k === 1 && cx === nx - 1) continue;
      if (lakeDist[next] > curD + 1) {
        lakeDist[next] = curD + 1;
        queue[qTail++] = next;
      }
    }
  }

  const reliefRgba = new Uint8Array(total * 4);
  const detailRgba = new Uint8Array(total * 4);
  const terrRgba = new Uint8Array(total * 4);

  const sampleShapedH = (ix: number, iz: number): number => {
    const cx = ix < 0 ? 0 : ix >= nx ? nx - 1 : ix;
    const cz = iz < 0 ? 0 : iz >= nz ? nz - 1 : iz;
    const k = cz * nx + cx;
    if (landMask[k] !== 1) return 0.0;
    const e = clamp01(elevationNorm[k]);
    return Math.pow(e, 0.78);
  };

  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const i = iz * nx + ix;
      const m = landMask[i];
      const p = i * 4;
      const elev = clamp01(elevationNorm[i]);

      reliefRgba[p] = Math.round(elev * 255);
      reliefRgba[p + 1] = m === 1 ? 255 : 0;
      reliefRgba[p + 2] = m === 2 ? 255 : 0;
      const shelf = 1.0 - Math.min(MAX_DIST, dist[i]) / MAX_DIST;
      reliefRgba[p + 3] = Math.round(Math.pow(shelf, 1.55) * 255);

      // High-contrast 3x3 Scharr topographic gradient + Laplacian ridge curvature + valley AO
      if (m === 1) {
        const hTL = sampleShapedH(ix - 1, iz - 1);
        const hTC = sampleShapedH(ix, iz - 1);
        const hTR = sampleShapedH(ix + 1, iz - 1);
        const hML = sampleShapedH(ix - 1, iz);
        const hMC = sampleShapedH(ix, iz);
        const hMR = sampleShapedH(ix + 1, iz);
        const hBL = sampleShapedH(ix - 1, iz + 1);
        const hBC = sampleShapedH(ix, iz + 1);
        const hBR = sampleShapedH(ix + 1, iz + 1);

        // Nonlinear relief gain boosts folded Appalachian ridges as well as towering Rockies/Sierras/Cascades
        const midBoost = 1.0 + (1.0 - smoothstep(0.32, 0.68, elev)) * 0.65;
        const gxRaw = ((3 * hTR + 10 * hMR + 3 * hBR) - (3 * hTL + 10 * hML + 3 * hBL)) * (1 / 16);
        const gzRaw = ((3 * hBL + 10 * hBC + 3 * hBR) - (3 * hTL + 10 * hTC + 3 * hTR)) * (1 / 16);

        const gxEnc = clamp01(0.5 + Math.tanh(gxRaw * 5.8 * midBoost) * 0.5);
        const gzEnc = clamp01(0.5 + Math.tanh(gzRaw * 5.8 * midBoost) * 0.5);

        const ringAvg = (hTL + hTC + hTR + hML + hMR + hBL + hBC + hBR) * 0.125;
        const laplacian = hMC - ringAvg;
        const curvEnc = clamp01(0.5 + Math.tanh(laplacian * 14.5 * midBoost) * 0.5);

        // 2-ring neighborhood average for topographic ambient occlusion (deep valleys darken cleanly)
        const hN2 = sampleShapedH(ix, iz - 2);
        const hS2 = sampleShapedH(ix, iz + 2);
        const hW2 = sampleShapedH(ix - 2, iz);
        const hE2 = sampleShapedH(ix + 2, iz);
        const broadAvg = (ringAvg * 0.55 + (hN2 + hS2 + hW2 + hE2) * 0.25 * 0.45);
        const valleyDepth = Math.max(0, broadAvg - hMC);
        const topoAO = clamp01(1.0 - valleyDepth * 4.2);

        detailRgba[p] = Math.round(gxEnc * 255);
        detailRgba[p + 1] = Math.round(gzEnc * 255);
        detailRgba[p + 2] = Math.round(curvEnc * 255);
        detailRgba[p + 3] = Math.round(topoAO * 255);
      } else if (m === 2) {
        // Great Lakes cells store crisp shoreline proximity in Alpha (1 = shore edge, 0 = deep lake core)
        const shoreProx = 1.0 - Math.min(MAX_LAKE_DIST, Math.max(0, lakeDist[i] - 1)) / MAX_LAKE_DIST;
        detailRgba[p] = 128;
        detailRgba[p + 1] = 128;
        detailRgba[p + 2] = 128;
        detailRgba[p + 3] = Math.round(clamp01(shoreProx) * 255);
      } else {
        detailRgba[p] = 128;
        detailRgba[p + 1] = 128;
        detailRgba[p + 2] = 128;
        detailRgba[p + 3] = 255;
      }

      terrRgba[p] = territoryMask[i] * 32;
      terrRgba[p + 1] = m === 1 ? 255 : m === 2 ? 128 : 0;
      terrRgba[p + 2] = 0;
      terrRgba[p + 3] = 255;
    }
  }

  const reliefDataTex = new THREE.DataTexture(
    reliefRgba,
    nx,
    nz,
    THREE.RGBAFormat,
    THREE.UnsignedByteType
  );
  reliefDataTex.flipY = false;
  reliefDataTex.minFilter = THREE.LinearFilter;
  reliefDataTex.magFilter = THREE.LinearFilter;
  reliefDataTex.wrapS = THREE.ClampToEdgeWrapping;
  reliefDataTex.wrapT = THREE.ClampToEdgeWrapping;
  reliefDataTex.generateMipmaps = false;
  reliefDataTex.needsUpdate = true;
  scope.trackTexture(reliefDataTex);

  const reliefDetailTex = new THREE.DataTexture(
    detailRgba,
    nx,
    nz,
    THREE.RGBAFormat,
    THREE.UnsignedByteType
  );
  reliefDetailTex.flipY = false;
  reliefDetailTex.minFilter = THREE.LinearFilter;
  reliefDetailTex.magFilter = THREE.LinearFilter;
  reliefDetailTex.wrapS = THREE.ClampToEdgeWrapping;
  reliefDetailTex.wrapT = THREE.ClampToEdgeWrapping;
  reliefDetailTex.generateMipmaps = false;
  reliefDetailTex.needsUpdate = true;
  scope.trackTexture(reliefDetailTex);

  const territoryIdTex = new THREE.DataTexture(
    terrRgba,
    nx,
    nz,
    THREE.RGBAFormat,
    THREE.UnsignedByteType
  );
  territoryIdTex.flipY = false;
  territoryIdTex.minFilter = THREE.NearestFilter;
  territoryIdTex.magFilter = THREE.NearestFilter;
  territoryIdTex.wrapS = THREE.ClampToEdgeWrapping;
  territoryIdTex.wrapT = THREE.ClampToEdgeWrapping;
  territoryIdTex.generateMipmaps = false;
  territoryIdTex.needsUpdate = true;
  scope.trackTexture(territoryIdTex);

  return { reliefDataTex, reliefDetailTex, territoryIdTex };
}

function createSizedDataTexture(
  width: number,
  height: number,
  filter: THREE.MagnificationTextureFilter,
  scope: DisposableScope
): THREE.DataTexture {
  const data = new Uint8Array(width * height * 4);
  const tex = new THREE.DataTexture(
    data,
    width,
    height,
    THREE.RGBAFormat,
    THREE.UnsignedByteType
  );
  tex.flipY = false;
  tex.minFilter = filter;
  tex.magFilter = filter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  scope.trackTexture(tex);
  return tex;
}

function createHeatDataTexture(scope: DisposableScope): THREE.DataTexture {
  const data = new Uint8Array(HEAT_W * HEAT_H * 4);
  const tex = new THREE.DataTexture(
    data,
    HEAT_W,
    HEAT_H,
    THREE.RGBAFormat,
    THREE.UnsignedByteType
  );
  tex.flipY = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  scope.trackTexture(tex);
  return tex;
}

/**
 * Generates dense terrain-hugging 3D points along geographic waypoints.
 * For 'air_space' arteries, lifts smoothly into graceful parabolic orbital/aviation arches.
 */
function buildTerrainSplinePoints(
  waypointsLatLon: Array<[number, number]>,
  yOffset: number,
  arcLift = 0
): THREE.Vector3[] {
  const projected = waypointsLatLon.map(([lat, lon]) => latLonToAtlasXZ(lat, lon));
  if (projected.length < 2) {
    const [x, z] = projected[0] ?? [0, 0];
    const y = sampleUSReliefHeightAtXZ(x, z, RELIEF_HEIGHT_SCALE) + yOffset;
    return [new THREE.Vector3(x, y, z), new THREE.Vector3(x + 0.2, y, z)];
  }

  const pts: THREE.Vector3[] = [];
  const pushUnique = (v: THREE.Vector3) => {
    if (pts.length === 0 || pts[pts.length - 1].distanceToSquared(v) > 1e-6) {
      pts.push(v);
    }
  };
  for (let i = 0; i < projected.length - 1; i++) {
    const [x0, z0] = projected[i];
    const [x1, z1] = projected[i + 1];
    const segLen = Math.hypot(x1 - x0, z1 - z0);
    if (segLen < 1e-4) continue;
    const steps = Math.max(4, Math.min(22, Math.ceil(segLen / 0.55)));
    for (let s = 0; s < steps; s++) {
      const f = s / steps;
      const x = lerp(x0, x1, f);
      const z = lerp(z0, z1, f);
      const ground = sampleUSReliefHeightAtXZ(x, z, RELIEF_HEIGHT_SCALE);
      const arch = arcLift > 0 ? Math.sin(f * Math.PI) * Math.min(arcLift, segLen * 0.28 + 0.9) : 0;
      pushUnique(new THREE.Vector3(x, Math.max(WATER_Y + 0.03, ground) + yOffset + arch, z));
    }
  }
  const [lx, lz] = projected[projected.length - 1];
  const ly = Math.max(WATER_Y + 0.03, sampleUSReliefHeightAtXZ(lx, lz, RELIEF_HEIGHT_SCALE)) + yOffset;
  pushUnique(new THREE.Vector3(lx, ly, lz));
  if (pts.length < 2) {
    const p0 = pts[0] ?? new THREE.Vector3(lx, ly, lz);
    pts.push(new THREE.Vector3(p0.x + 0.2, p0.y, p0.z));
  }
  return pts;
}

/**
 * Validates BufferGeometry positions & normals so no degenerate/NaN vertex normal
 * (e.g. from TubeGeometry Frenet frames or relief edges) can ever emit NaN into HDR shading.
 */
function sanitizeGeometryNormals(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const posAttr = geo.getAttribute('position');
  if (posAttr) {
    const arr = posAttr.array as Float32Array;
    let dirty = false;
    for (let i = 0; i < arr.length; i++) {
      if (!Number.isFinite(arr[i])) {
        arr[i] = 0;
        dirty = true;
      }
    }
    if (dirty) posAttr.needsUpdate = true;
  }
  const normAttr = geo.getAttribute('normal');
  if (normAttr) {
    const arr = normAttr.array as Float32Array;
    let dirty = false;
    for (let i = 0; i < arr.length; i += 3) {
      const nx = arr[i];
      const ny = arr[i + 1];
      const nz = arr[i + 2];
      const lenSq = nx * nx + ny * ny + nz * nz;
      if (!Number.isFinite(lenSq) || lenSq < 1e-10) {
        arr[i] = 0;
        arr[i + 1] = 1;
        arr[i + 2] = 0;
        dirty = true;
      } else if (Math.abs(lenSq - 1.0) > 1e-3) {
        const inv = 1 / Math.sqrt(lenSq);
        arr[i] = nx * inv;
        arr[i + 1] = ny * inv;
        arr[i + 2] = nz * inv;
        dirty = true;
      }
    }
    if (dirty) normAttr.needsUpdate = true;
  }
  return geo;
}

/**
 * Computes shortest distance from a 3D ray to a vertical line segment [p0, p1].
 * Returns { dist, rayT } for accurate, forgiving spire/beacon picking.
 */
function rayDistanceToSegment(
  rayOrigin: THREE.Vector3,
  rayDir: THREE.Vector3,
  segA: THREE.Vector3,
  segB: THREE.Vector3
): { dist: number; rayT: number } {
  const u = rayDir;
  const v = _tmpSegV.subVectors(segB, segA);
  const w = _tmpSegW.subVectors(rayOrigin, segA);
  const a = u.dot(u);
  const b = u.dot(v);
  const c = v.dot(v);
  const d = u.dot(w);
  const e = v.dot(w);
  const denom = a * c - b * b;

  let sc: number;
  let tc: number;
  if (denom < 1e-6) {
    sc = 0;
    tc = c > 1e-6 ? clamp01(e / c) : 0;
  } else {
    sc = Math.max(0, (b * e - c * d) / denom);
    tc = clamp01((a * e - b * d) / denom);
    // Re-project ray parameter against clamped segment endpoint
    const nearestSegX = segA.x + v.x * tc;
    const nearestSegY = segA.y + v.y * tc;
    const nearestSegZ = segA.z + v.z * tc;
    sc = Math.max(
      0,
      (nearestSegX - rayOrigin.x) * u.x +
        (nearestSegY - rayOrigin.y) * u.y +
        (nearestSegZ - rayOrigin.z) * u.z
    );
  }

  const dx = rayOrigin.x + u.x * sc - (segA.x + v.x * tc);
  const dy = rayOrigin.y + u.y * sc - (segA.y + v.y * tc);
  const dz = rayOrigin.z + u.z * sc - (segA.z + v.z * tc);
  return { dist: Math.hypot(dx, dy, dz), rayT: sc };
}

const _tmpSegV = new THREE.Vector3();
const _tmpSegW = new THREE.Vector3();

// ============================================================================
// MacroUSAtlasScene Implementation
// ============================================================================

class MacroUSAtlasSceneImpl implements AtlasSceneModule {
  public readonly group = new THREE.Group();

  private activeCamera: THREE.Camera | null = null;
  private initialized = false;
  private grid!: USReliefGrid;

  // Lens smooth crossfade state (9 lenses)
  private readonly lensWeights = new Float32Array(9);
  private firstEvaluate = true;
  private lastEvalWallTime = -1;
  private lastLensId: AtlasLensId = 'relief';
  private lastYear = 1776;
  private lastPopBakeYear = -999;
  private lastNightBakeYear = -999;
  private lastEconBakeYear = -999;
  private lastEnergyBakeYear = -999;
  private lastInnoBakeYear = -999;

  // Selection & hover state
  private selectedCityId: string | null = null;
  private hoveredCityId: string | null = null;
  private hoveredBeaconId: MicroMapId | null = null;

  // Dynamic GPU Textures & Shader Uniforms
  private reliefUniforms: Record<string, THREE.IUniform> = {};
  private oceanUniforms: Record<string, THREE.IUniform> = {};
  private borderUniforms: Record<string, THREE.IUniform> = {};
  private riverUniforms: Record<string, THREE.IUniform> = {};
  private coastlineUniforms: Record<string, THREE.IUniform> = {};
  private spireUniforms: Record<string, THREE.IUniform> = {};
  private blackMarbleUniforms: Record<string, THREE.IUniform> = {};

  private popHeatTex!: THREE.DataTexture;
  private nightLightTex!: THREE.DataTexture;
  private cityStateTex!: THREE.DataTexture;
  private econHeatTex!: THREE.DataTexture;
  private energyHeatTex!: THREE.DataTexture;
  private innoHeatTex!: THREE.DataTexture;
  private nightLandMask!: Uint8Array;
  private blackMarblePoints!: THREE.Points;

  // 34 Cities
  private cities: CityRuntime[] = [];
  private cityById = new Map<string, CityRuntime>();
  private cityCollarInst!: THREE.InstancedMesh;
  private citySpireInst!: THREE.InstancedMesh;
  private cityGlowAttr!: THREE.InstancedBufferAttribute;
  private selectedCityHalo!: THREE.Group;
  private hoveredCityHalo!: THREE.Group;

  // Migrating Mean Center of Population Brass Astrolabe
  private popAstrolabeGroup!: THREE.Group;
  private popOuterGimbal!: THREE.Mesh;
  private popInnerGimbal!: THREE.Mesh;
  private popGroundRing!: THREE.Mesh;
  private popTrailUniforms: Record<string, THREE.IUniform> = {};
  private popTrailYearU: Array<{ year: number; u: number }> = [];
  private popDecadeBeads!: THREE.InstancedMesh;
  private popDecadeCoords: Array<{ year: number; x: number; y: number; z: number }> = [];

  // 13 Arteries + Promontory Golden Spike Burst + Orbital Launch Arc
  private arteries: ArteryRuntime[] = [];
  private goldenSpikeGroup!: THREE.Group;
  private goldenSpikePoints!: THREE.Points;
  private goldenSpikeSeeds!: Float32Array;
  private goldenSpikeMat!: THREE.PointsMaterial;
  private goldenSpikeRing!: THREE.Mesh;
  private orbitalArcUniforms: Record<string, THREE.IUniform> = {};
  private orbitalArcMesh!: THREE.Mesh;
  private orbitalCraftMesh!: THREE.Mesh;
  private orbitalCurve!: THREE.CatmullRomCurve3;

  // 6 Migration Flows
  private migrations: MigrationRuntime[] = [];

  // Analytical Lens 3D Overlays (Economy / Energy / Innovation / Milestones)
  private economyLayer!: ClusterLayerRuntime;
  private energyLayer!: ClusterLayerRuntime;
  private innovationLayer!: ClusterLayerRuntime;
  private innovationLinks: InnovationLinkRuntime[] = [];
  private milestonePins: MilestonePinRuntime[] = [];
  private milestonesRoot!: THREE.Group;

  // 4 Sculpted Flagship Beacons
  private beacons = new Map<MicroMapId, BeaconRuntime>();

  // Scratch math objects (zero per-frame GC)
  private readonly raycaster = new THREE.Raycaster();
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();

  public init(scope: DisposableScope, kits: SceneKits): void {
    if (this.initialized) return;
    this.initialized = true;
    this.group.name = 'MacroUSAtlasScene';

    this.grid = getUSReliefGrid();
    const { reliefDataTex, reliefDetailTex, territoryIdTex } = buildReliefDataTextures(
      this.grid,
      scope
    );

    this.popHeatTex = createHeatDataTexture(scope);
    this.nightLightTex = createSizedDataTexture(NIGHT_W, NIGHT_H, THREE.LinearFilter, scope);
    this.cityStateTex = createSizedDataTexture(CITY_STATE_TEX_W, 1, THREE.NearestFilter, scope);
    this.econHeatTex = createHeatDataTexture(scope);
    this.energyHeatTex = createHeatDataTexture(scope);
    this.innoHeatTex = createHeatDataTexture(scope);

    // Precompute exact land mask at NIGHT_W x NIGHT_H so Black Marble glow NEVER bleeds onto ocean/lakes
    this.nightLandMask = new Uint8Array(NIGHT_W * NIGHT_H);
    for (let py = 0; py < NIGHT_H; py++) {
      const z = lerp(US_ATLAS_Z_MIN, US_ATLAS_Z_MAX, py / (NIGHT_H - 1));
      for (let px = 0; px < NIGHT_W; px++) {
        const x = lerp(US_ATLAS_X_MIN, US_ATLAS_X_MAX, px / (NIGHT_W - 1));
        this.nightLandMask[py * NIGHT_W + px] = sampleUSLandMaskAtXZ(x, z) === 1 ? 1 : 0;
      }
    }

    // 1. Museum Dark-Walnut & Brushed-Brass Table Plinth + Ocean Basin + Compass Rose + Graticule
    this.buildMuseumTableAndOcean(scope, kits, reliefDataTex, reliefDetailTex);
    this.buildCompassRose(scope, kits);
    this.buildLatLonGraticule(scope);

    // 2. True 3D Sculpted US Relief Mesh (200x124 SRTM DEM + Carved Normals + 9 Lenses Shader)
    this.buildSculptedReliefMesh(scope, kits, reliefDataTex, reliefDetailTex, territoryIdTex);

    // 3. Coastline Trim, 11 Major Rivers, 49 State Boundaries & 6 Historical Frontiers
    this.buildCoastlineAndRivers(scope);
    this.buildStateAndFrontierLines(scope);

    // 4. 34 Interactive Real-Census City Spires + NASA Black Marble Metropolitan Night-Light Web
    this.buildCitySpires(scope, kits);
    this.buildBlackMarbleNightLights(scope);

    // 5. Migrating U.S. Mean Center of Population Brass Astrolabe & 900-Mile Trail
    this.buildPopCenterAstrolabe(scope, kits);

    // 6. 13 Chronological 3D National Arteries + Promontory Golden Spike Burst + Orbital Arc
    this.buildNationalArteries(scope, kits);

    // 7. 6 Animated Cross-Ocean & Continental Migration Flow Streams
    this.buildMigrationFlows(scope, kits);

    // 8. Spatial Cluster Pillars/Rings (Economy / Energy / Innovation) & 18 Milestone Brass Pins
    this.economyLayer = this.buildClusterLayer(scope, kits, ECONOMY_CLUSTERS);
    this.energyLayer = this.buildClusterLayer(scope, kits, ENERGY_CLUSTERS);
    this.innovationLayer = this.buildClusterLayer(scope, kits, INNOVATION_CLUSTERS);
    this.buildInnovationLinks(scope);
    this.buildMilestonePins(scope, kits);

    // 9. 4 Sculpted Mini-Diorama Flagship Beacons (NYC, DC, Western Crossing, Cape Canaveral)
    this.buildFlagshipBeacons(scope, kits);

    // Pre-bake initial 1776 state so shader prewarm has fully populated buffers
    this.lensWeights[0] = 1.0;
    this.bakePopulationHeat(1776);
    this.bakeNightLightTexture(1776);
    this.updateBlackMarbleCityState(1776);
    this.bakeClusterHeat(this.econHeatTex, ECONOMY_CLUSTERS, 1776);
    this.bakeClusterHeat(this.energyHeatTex, ENERGY_CLUSTERS, 1776);
    this.bakeClusterHeat(this.innoHeatTex, INNOVATION_CLUSTERS, 1776);
    this.lastPopBakeYear = 1776;
    this.lastNightBakeYear = 1776;
    this.lastEconBakeYear = 1776;
    this.lastEnergyBakeYear = 1776;
    this.lastInnoBakeYear = 1776;
  }

  // ==========================================================================
  // 1. Museum Walnut & Brass Table Plinth + Specular Ocean + Compass + Graticule
  // ==========================================================================

  private buildMuseumTableAndOcean(
    scope: DisposableScope,
    kits: SceneKits,
    reliefDataTex: THREE.DataTexture,
    reliefDetailTex: THREE.DataTexture
  ): void {
    const tableGroup = new THREE.Group();
    tableGroup.name = 'MuseumWalnutPlinth';

    const walnutMat = kits.materials.createSurfaceMaterial(
      'walnut_wood',
      {
        repeat: [4, 2.6],
        color: '#886146',
        roughness: 0.44,
        metalness: 0.06,
        resinGrain: 0.025,
        creviceStrength: 0.22,
        dryBrushStrength: 0.08,
        rimStrength: 0.14,
        wettable: false,
      },
      scope
    );

    const darkWalnutMat = kits.materials.createSurfaceMaterial(
      'walnut_wood',
      {
        repeat: [3, 2],
        color: '#4e3525',
        roughness: 0.56,
        metalness: 0.05,
        resinGrain: 0.03,
        creviceStrength: 0.28,
        dryBrushStrength: 0.05,
        rimStrength: 0.08,
        wettable: false,
      },
      scope
    );

    const brassMat = kits.materials.createBrassMaterial(scope);

    // Solid under-table plinth slab (62.8 x 39.8) so low orbit angles never see underside gaps
    const baseSlabGeo = scope.trackGeometry(new THREE.BoxGeometry(62.8, 1.5, 39.8));
    const baseSlab = new THREE.Mesh(baseSlabGeo, darkWalnutMat);
    baseSlab.position.set(0, -1.02, 0);
    baseSlab.receiveShadow = true;
    tableGroup.add(baseSlab);

    // Stepped lower pedestal skirt for heirloom Smithsonian table weight
    const skirtGeo = scope.trackGeometry(new THREE.BoxGeometry(60.4, 1.25, 37.4));
    const skirt = new THREE.Mesh(skirtGeo, darkWalnutMat);
    skirt.position.set(0, -2.35, 0);
    tableGroup.add(skirt);

    // Lower brass trim band wrapping the walnut apron
    const apronTrimGeo = scope.trackGeometry(new THREE.BoxGeometry(63.02, 0.09, 40.02));
    const apronTrim = new THREE.Mesh(apronTrimGeo, brassMat);
    apronTrim.position.set(0, -0.34, 0);
    tableGroup.add(apronTrim);

    // Raised 4-sided beveled walnut gallery bezel framing the 56.2 x 34.2 ocean basin
    const innerW = 56.2;
    const innerD = 34.2;
    const outerW = 62.6;
    const outerD = 39.6;
    const sideThickX = (outerW - innerW) * 0.5;
    const sideThickZ = (outerD - innerD) * 0.5;
    const railH = 0.62;
    const railY = 0.04;

    const northGeo = scope.trackGeometry(new THREE.BoxGeometry(outerW, railH, sideThickZ));
    const northRail = new THREE.Mesh(northGeo, walnutMat);
    northRail.position.set(0, railY, -(innerD + sideThickZ) * 0.5);
    northRail.receiveShadow = true;
    northRail.castShadow = true;
    tableGroup.add(northRail);

    const southRail = new THREE.Mesh(northGeo, walnutMat);
    southRail.position.set(0, railY, (innerD + sideThickZ) * 0.5);
    southRail.receiveShadow = true;
    southRail.castShadow = true;
    tableGroup.add(southRail);

    const westGeo = scope.trackGeometry(new THREE.BoxGeometry(sideThickX, railH, innerD));
    const westRail = new THREE.Mesh(westGeo, walnutMat);
    westRail.position.set(-(innerW + sideThickX) * 0.5, railY, 0);
    westRail.receiveShadow = true;
    westRail.castShadow = true;
    tableGroup.add(westRail);

    const eastRail = new THREE.Mesh(westGeo, walnutMat);
    eastRail.position.set((innerW + sideThickX) * 0.5, railY, 0);
    eastRail.receiveShadow = true;
    eastRail.castShadow = true;
    tableGroup.add(eastRail);

    // Inner & outer brushed-brass inlay rails sitting cleanly atop the walnut gallery bezel
    const addBrassFrame = (w: number, d: number, barW: number, barH: number, y: number) => {
      const hGeo = scope.trackGeometry(new THREE.BoxGeometry(w + barW, barH, barW));
      const vGeo = scope.trackGeometry(new THREE.BoxGeometry(barW, barH, d - barW));
      const n = new THREE.Mesh(hGeo, brassMat);
      n.position.set(0, y, -d * 0.5);
      const s = new THREE.Mesh(hGeo, brassMat);
      s.position.set(0, y, d * 0.5);
      const wM = new THREE.Mesh(vGeo, brassMat);
      wM.position.set(-w * 0.5, y, 0);
      const eM = new THREE.Mesh(vGeo, brassMat);
      eM.position.set(w * 0.5, y, 0);
      tableGroup.add(n, s, wM, eM);
    };

    // Inner ocean lip brass trim
    addBrassFrame(innerW + 0.12, innerD + 0.12, 0.16, 0.08, 0.36);
    // Mid-rail pinstripe brass inlay
    addBrassFrame(innerW + 3.2, innerD + 2.8, 0.09, 0.04, 0.362);
    // Outer gallery corner bead
    addBrassFrame(outerW - 0.12, outerD - 0.12, 0.18, 0.09, 0.365);

    // 4 Ornate Brushed-Brass Corner Medallions & Rivets
    const cornerGeo = scope.trackGeometry(new THREE.BoxGeometry(1.15, 0.06, 1.15));
    const rivetGeo = scope.trackGeometry(new THREE.CylinderGeometry(0.11, 0.13, 0.09, 12));
    const corners: Array<[number, number]> = [
      [-outerW * 0.5 + 0.72, -outerD * 0.5 + 0.72],
      [outerW * 0.5 - 0.72, -outerD * 0.5 + 0.72],
      [-outerW * 0.5 + 0.72, outerD * 0.5 - 0.72],
      [outerW * 0.5 - 0.72, outerD * 0.5 - 0.72],
    ];
    for (const [cx, cz] of corners) {
      const cap = new THREE.Mesh(cornerGeo, brassMat);
      cap.position.set(cx, 0.365, cz);
      tableGroup.add(cap);

      const rivet = new THREE.Mesh(rivetGeo, brassMat);
      rivet.position.set(cx, 0.405, cz);
      tableGroup.add(rivet);
    }

    // Engraved Brushed-Brass Museum Nameplate on the south walnut rail
    const plaqueTex = createBrassPlaqueTexture(scope);
    const plaqueGeo = scope.trackGeometry(new THREE.BoxGeometry(11.6, 0.06, 1.65));
    const plaqueTopMat = scope.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: plaqueTex,
        roughness: 0.34,
        metalness: 0.82,
      })
    );
    const plaque = new THREE.Mesh(plaqueGeo, [
      brassMat,
      brassMat,
      plaqueTopMat,
      brassMat,
      brassMat,
      brassMat,
    ]);
    plaque.position.set(0, 0.365, (innerD + outerD) * 0.25);
    tableGroup.add(plaque);

    // Recessed Specular Ocean Bathymetry & Mirror-Polished Sapphire Great Lakes Plane (y = WATER_Y)
    this.oceanUniforms = {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(-0.62, 0.56, 0.55).normalize() },
      uSunColor: { value: new THREE.Color('#ffdca8') },
      uReliefDataTex: { value: reliefDataTex },
      uReliefDetailTex: { value: reliefDetailTex },
      uAbyssColor: { value: new THREE.Color('#040a18') },
      uMidOceanColor: { value: new THREE.Color('#081730') },
      uShelfColor: { value: new THREE.Color('#0f2546') },
      uLakeDeepColor: { value: new THREE.Color('#0a2d66') },
      uLakeRimColor: { value: new THREE.Color('#1d63b0') },
      uNightFactor: { value: 0.74 },
      uDarkLens: { value: 0.0 },
    };

    const oceanGeo = scope.trackGeometry(new THREE.PlaneGeometry(56.4, 34.4, 1, 1));
    oceanGeo.rotateX(-Math.PI / 2);
    const oceanMat = scope.trackMaterial(
      new THREE.ShaderMaterial({
        uniforms: this.oceanUniforms,
        transparent: false,
        vertexShader: /* glsl */ `
          varying vec3 vWorldPos;
          void main() {
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWorldPos = wp.xyz;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform vec3 uSunDir;
          uniform vec3 uSunColor;
          uniform sampler2D uReliefDataTex;
          uniform sampler2D uReliefDetailTex;
          uniform vec3 uAbyssColor;
          uniform vec3 uMidOceanColor;
          uniform vec3 uShelfColor;
          uniform vec3 uLakeDeepColor;
          uniform vec3 uLakeRimColor;
          uniform float uNightFactor;
          uniform float uDarkLens;
          varying vec3 vWorldPos;

          float hash21(vec2 p) {
            p = fract(p * vec2(123.34, 456.21));
            p += dot(p, p + 45.32);
            return fract(p.x * p.y);
          }
          float noise2(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            float a = hash21(i);
            float b = hash21(i + vec2(1.0, 0.0));
            float c = hash21(i + vec2(0.0, 1.0));
            float d = hash21(i + vec2(1.0, 1.0));
            return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
          }

          vec3 safeNormalize(vec3 v) {
            return v / max(length(v), 1e-5);
          }

          void main() {
            vec2 uvAtlas = vec2(
              (vWorldPos.x - (${US_ATLAS_X_MIN.toFixed(1)})) / ${(US_ATLAS_X_MAX - US_ATLAS_X_MIN).toFixed(1)},
              (vWorldPos.z - (${US_ATLAS_Z_MIN.toFixed(1)})) / ${(US_ATLAS_Z_MAX - US_ATLAS_Z_MIN).toFixed(1)}
            );
            vec2 uvClamped = clamp(uvAtlas, 0.0, 1.0);
            vec4 rData = texture2D(uReliefDataTex, uvClamped);
            vec4 dData = texture2D(uReliefDetailTex, uvClamped);
            float lakeMask = rData.b;
            float coastShelf = rData.a;
            float lakeBlend = smoothstep(0.22, 0.78, lakeMask);
            float lakeShoreRim = dData.a;

            // Gentle tabletop resin-ocean swells; damped 86% inside Great Lakes for poured-glass mirror polish
            vec2 p1 = vWorldPos.xz * 0.44 + vec2(uTime * 0.075, -uTime * 0.045);
            vec2 p2 = vWorldPos.xz * 1.25 + vec2(-uTime * 0.10, uTime * 0.085);
            float w1 = noise2(p1);
            float w2 = noise2(p2);
            float rippleAmp = mix(1.0, 0.14, lakeBlend);
            float nx = ((w1 - 0.5) * 0.058 + (w2 - 0.5) * 0.032) * rippleAmp;
            float nz = ((noise2(p1 + 7.3) - 0.5) * 0.058 + (noise2(p2 + 3.1) - 0.5) * 0.032) * rippleAmp;
            vec3 N = safeNormalize(vec3(nx, 1.0, nz));

            // Museum bathymetry: crisp sunlit cerulean-slate in daylight -> deep twilight-cobalt at dusk/night
            float dayOcean = 1.0 - smoothstep(0.14, 0.58, uNightFactor);
            vec3 abyssCol = mix(uAbyssColor, vec3(0.055, 0.145, 0.275), dayOcean);
            vec3 midOceanCol = mix(uMidOceanColor, vec3(0.095, 0.235, 0.410), dayOcean);
            vec3 shelfCol = mix(uShelfColor, vec3(0.155, 0.365, 0.575), dayOcean);
            vec3 lakeDeepCol = mix(uLakeDeepColor, vec3(0.090, 0.305, 0.595), dayOcean);
            vec3 lakeRimCol = mix(uLakeRimColor, vec3(0.220, 0.545, 0.855), dayOcean);

            float midSlope = smoothstep(0.05, 0.48, coastShelf);
            float shallowShelf = smoothstep(0.42, 0.94, coastShelf);
            vec3 oceanCol = mix(abyssCol, midOceanCol, midSlope);
            oceanCol = mix(oceanCol, shelfCol, shallowShelf);

            // Subtle deep ocean abyssal floor texture so open Atlantic & Pacific feel rich, never flat
            float abyssMottle = noise2(vWorldPos.xz * 0.18 + vec2(3.1, 1.7));
            oceanCol *= (0.90 + abyssMottle * 0.20);

            // 5 Great Lakes: rich jewel sapphire interior with luminous cerulean shallow shoreline halo
            vec3 lakeCol = mix(lakeDeepCol, lakeRimCol, smoothstep(0.15, 0.95, lakeShoreRim) * 0.82);
            vec3 col = mix(oceanCol, lakeCol, lakeBlend);

            // Engraved cartographic bathymetric depth contours hugging the continental shelf break
            float contourBand = smoothstep(0.06, 0.88, coastShelf) * (1.0 - smoothstep(0.86, 0.99, coastShelf)) * (1.0 - lakeBlend);
            float contourPrimary = smoothstep(0.84, 0.97, abs(sin(coastShelf * 15.70796)));
            float contourFine = smoothstep(0.90, 0.985, abs(sin(coastShelf * 31.41592)));
            col += vec3(0.045, 0.105, 0.195) * mix(1.0, 1.35, dayOcean) * contourBand * (contourPrimary * 0.42 + contourFine * 0.16);

            // Fine luminous cerulean-ivory surf collar immediately hugging ocean coastlines
            float shoreRim = smoothstep(0.78, 0.99, coastShelf) * (1.0 - lakeBlend);
            col += vec3(0.085, 0.175, 0.245) * mix(1.0, 1.45, dayOcean) * shoreRim * 0.55;

            // Crisp sapphire-silver bezel glint along the shoreline of the 5 Great Lakes
            float lakeEdgeRim = lakeBlend * smoothstep(0.62, 0.98, lakeShoreRim);
            col += vec3(0.11, 0.28, 0.52) * lakeEdgeRim * 0.45;

            // Museum gallery specular & Schlick Fresnel — crisp mirror polish on the 5 Great Lakes!
            vec3 V = safeNormalize(cameraPosition - vWorldPos);
            vec3 L = safeNormalize(uSunDir);
            vec3 H = safeNormalize(L + V);
            float nDotH = clamp(dot(N, H), 0.0, 1.0);
            float nDotV = clamp(dot(N, V), 0.0, 1.0);
            float safeNDotH = max(nDotH, 0.0001);
            float fresnel = pow(max(1.0 - nDotV, 0.0001), 3.8);

            float oceanSpec = pow(safeNDotH, 86.0) * 0.48 + pow(safeNDotH, 16.0) * 0.07;
            float lakeSpec = pow(safeNDotH, 240.0) * 1.18 + pow(safeNDotH, 38.0) * 0.24;
            float specTerm = mix(oceanSpec, lakeSpec, lakeBlend);

            // Secondary subtle warm gallery overhead fill reflection so Great Lakes gleam from every orbit angle
            vec3 fillDir = safeNormalize(vec3(0.32, 0.84, -0.44));
            vec3 H2 = safeNormalize(fillDir + V);
            float nDotH2 = clamp(dot(N, H2), 0.0, 1.0);
            float lakeFillSpec = pow(max(nDotH2, 0.0001), 110.0) * 0.52 * lakeBlend;

            col += uSunColor * specTerm * (1.0 - uDarkLens * 0.28);
            col += vec3(0.55, 0.78, 1.0) * lakeFillSpec;
            col += mix(vec3(0.032, 0.072, 0.155), vec3(0.18, 0.44, 0.78), lakeBlend) * fresnel * mix(0.32, 0.76, lakeBlend);

            // Subtle museum walnut bezel vignette around outer ocean margins
            float edgeDark = smoothstep(0.58, 1.0, max(abs(uvAtlas.x - 0.5) * 2.0, abs(uvAtlas.y - 0.5) * 2.0));
            col *= mix(1.0, 0.62, edgeDark * 0.72);

            // Deeper abyssal contrast in analytical dark lenses while preserving sapphire Great Lakes polish
            col *= mix(1.0, mix(0.78, 0.92, lakeBlend), uDarkLens);

            gl_FragColor = vec4(col, 1.0);
          }
        `,
      })
    );
    const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
    oceanMesh.position.y = WATER_Y;
    oceanMesh.receiveShadow = true;
    tableGroup.add(oceanMesh);

    this.group.add(tableGroup);
  }

  private buildCompassRose(scope: DisposableScope, kits: SceneKits): void {
    const compassGroup = new THREE.Group();
    compassGroup.name = 'EngravedBrassCompassRose';
    // Lower-left Pacific Ocean corner of the tabletop
    compassGroup.position.set(-22.2, WATER_Y + 0.03, 11.4);

    const brassMat = kits.materials.createBrassMaterial(scope);
    const dialTex = createCompassDialTexture(scope);

    // Engraved compass dial disc
    const dialGeo = scope.trackGeometry(new THREE.CircleGeometry(3.35, 48));
    dialGeo.rotateX(-Math.PI / 2);
    const dialMat = scope.trackMaterial(
      new THREE.MeshBasicMaterial({
        map: dialTex,
        transparent: true,
        opacity: 0.94,
        depthWrite: false,
      })
    );
    const dial = new THREE.Mesh(dialGeo, dialMat);
    dial.position.y = 0.01;
    compassGroup.add(dial);

    // 3D beveled brushed-brass outer bezel ring
    const ringGeo = scope.trackGeometry(new THREE.TorusGeometry(2.94, 0.065, 10, 48));
    ringGeo.rotateX(Math.PI / 2);
    const ring = new THREE.Mesh(ringGeo, brassMat);
    ring.position.y = 0.04;
    ring.castShadow = true;
    compassGroup.add(ring);

    const innerRingGeo = scope.trackGeometry(new THREE.TorusGeometry(1.42, 0.04, 8, 36));
    innerRingGeo.rotateX(Math.PI / 2);
    const innerRing = new THREE.Mesh(innerRingGeo, brassMat);
    innerRing.position.y = 0.035;
    compassGroup.add(innerRing);

    // Raised 3D sculpted cardinal brass needles (N/E/S/W)
    const needleGeo = scope.trackGeometry(new THREE.ConeGeometry(0.18, 2.35, 4));
    needleGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 4; i++) {
      const needle = new THREE.Mesh(needleGeo, brassMat);
      needle.rotation.y = (i * Math.PI) / 2;
      needle.position.set(
        Math.sin(needle.rotation.y) * 1.15,
        0.09,
        Math.cos(needle.rotation.y) * 1.15
      );
      needle.scale.set(1, 0.35, 1);
      needle.castShadow = true;
      compassGroup.add(needle);
    }

    // Center raised jewel cap
    const bossGeo = scope.trackGeometry(new THREE.CylinderGeometry(0.24, 0.32, 0.16, 16));
    const boss = new THREE.Mesh(bossGeo, brassMat);
    boss.position.y = 0.08;
    compassGroup.add(boss);

    const jewelGeo = scope.trackGeometry(new THREE.SphereGeometry(0.11, 12, 10));
    const jewelMat = kits.materials.createEmissiveMaterial('#ffcf78', 1.45, scope, false);
    const jewel = new THREE.Mesh(jewelGeo, jewelMat);
    jewel.position.y = 0.19;
    compassGroup.add(jewel);

    this.group.add(compassGroup);
  }

  private buildLatLonGraticule(scope: DisposableScope): void {
    const positions: number[] = [];
    const y = WATER_Y + 0.022;
    const xPad = 27.85;
    const zPad = 16.85;

    const pushOceanSegment = (x0: number, z0: number, x1: number, z1: number) => {
      if (
        Math.abs(x0) > xPad ||
        Math.abs(x1) > xPad ||
        Math.abs(z0) > zPad ||
        Math.abs(z1) > zPad
      ) {
        return;
      }
      const mx = (x0 + x1) * 0.5;
      const mz = (z0 + z1) * 0.5;
      // Only show graticule cleanly over the deep ocean basin (keeps land crisp)
      if (sampleUSLandMaskAtXZ(mx, mz) !== 0) return;
      positions.push(x0, y, z0, x1, y, z1);
    };

    // Parallels (20°N to 52°N every 5°)
    for (let lat = 20; lat <= 52; lat += 5) {
      let prev = latLonToAtlasXZ(lat, -132);
      for (let lon = -131; lon <= -62; lon += 1) {
        const cur = latLonToAtlasXZ(lat, lon);
        pushOceanSegment(prev[0], prev[1], cur[0], cur[1]);
        prev = cur;
      }
    }

    // Meridians (-130°W to -65°W every 5°)
    for (let lon = -130; lon <= -65; lon += 5) {
      let prev = latLonToAtlasXZ(20, lon);
      for (let lat = 21; lat <= 54; lat += 1) {
        const cur = latLonToAtlasXZ(lat, lon);
        pushOceanSegment(prev[0], prev[1], cur[0], cur[1]);
        prev = cur;
      }
    }

    const geo = scope.trackGeometry(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    const mat = scope.trackMaterial(
      new THREE.LineBasicMaterial({
        color: '#b89458',
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
      })
    );
    const lines = new THREE.LineSegments(geo, mat);
    lines.name = 'BrassLatLonGraticule';
    this.group.add(lines);
  }

  // ==========================================================================
  // 2. True 3D Sculpted US Relief Mesh (200x124 Real DEM + 9 Lenses Shader)
  // ==========================================================================

  private buildSculptedReliefMesh(
    scope: DisposableScope,
    kits: SceneKits,
    reliefDataTex: THREE.DataTexture,
    reliefDetailTex: THREE.DataTexture,
    territoryIdTex: THREE.DataTexture
  ): void {
    const { nx, nz, xMin, xMax, zMin, zMax, elevationNorm, landMask } = this.grid;
    const vertCount = nx * nz;
    const positions = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);

    for (let iz = 0; iz < nz; iz++) {
      const v = iz / (nz - 1);
      const z = lerp(zMin, zMax, v);
      for (let ix = 0; ix < nx; ix++) {
        const u = ix / (nx - 1);
        const x = lerp(xMin, xMax, u);
        const idx = iz * nx + ix;
        const m = landMask[idx];

        let y: number;
        if (m === 1) {
          const norm = clamp01(elevationNorm[idx]);
          y = 0.16 + Math.pow(norm, 0.78) * RELIEF_HEIGHT_SCALE;
        } else if (m === 2) {
          // Great Lakes recessed cleanly below WATER_Y (0.055) for crisp water cutouts
          y = -0.06;
        } else {
          // Ocean floor recessed cleanly below WATER_Y to create carved coastal bevel
          y = -0.14;
        }

        const p3 = idx * 3;
        positions[p3] = x;
        positions[p3 + 1] = y;
        positions[p3 + 2] = z;

        const p2 = idx * 2;
        uvs[p2] = u;
        uvs[p2 + 1] = v;
      }
    }

    const indices: number[] = [];
    for (let iz = 0; iz < nz - 1; iz++) {
      for (let ix = 0; ix < nx - 1; ix++) {
        const a = iz * nx + ix;
        const b = a + 1;
        const c = a + nx;
        const d = c + 1;
        // Skip purely deep-ocean quads that stay fully buried under WATER_Y
        if (
          landMask[a] === 0 &&
          landMask[b] === 0 &&
          landMask[c] === 0 &&
          landMask[d] === 0
        ) {
          continue;
        }
        indices.push(a, c, b);
        indices.push(b, c, d);
      }
    }

    const geo = scope.trackGeometry(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    sanitizeGeometryNormals(geo);

    // Territory center XZ positions for radial golden wavefront reveals
    const terrCenters: THREE.Vector2[] = US_TERRITORIES.map((t) => {
      const [tx, tz] = latLonToAtlasXZ(t.centerLatLon[0], t.centerLatLon[1]);
      return new THREE.Vector2(tx, tz);
    });
    const terrColors: THREE.Color[] = US_TERRITORIES.map((t) => new THREE.Color(t.colorHex));

    this.reliefUniforms = {
      uYear: { value: 1776.0 },
      uLensA: { value: new THREE.Vector4(1, 0, 0, 0) }, // relief, territories, population, arteries
      uLensB: { value: new THREE.Vector4(0, 0, 0, 0) }, // migration, economy, energy, innovation
      uLensC: { value: 0.0 }, // milestones
      uReliefDataTex: { value: reliefDataTex },
      uReliefDetailTex: { value: reliefDetailTex },
      uTerritoryIdTex: { value: territoryIdTex },
      uPopHeatTex: { value: this.popHeatTex },
      uNightLightTex: { value: this.nightLightTex },
      uNightLightGain: { value: 0.65 },
      uEconHeatTex: { value: this.econHeatTex },
      uEnergyHeatTex: { value: this.energyHeatTex },
      uInnoHeatTex: { value: this.innoHeatTex },
      uTerrYears: { value: [...TERRITORY_ACQ_YEARS] },
      uTerrCenters: { value: terrCenters },
      uTerrColors: { value: terrColors },
      uTexelSize: { value: new THREE.Vector2(1 / nx, 1 / nz) },
    };

    const grainSurface = kits.textures.getSurface('resin_grain');
    const reliefNormalMap = grainSurface.normalMap.clone();
    reliefNormalMap.repeat.set(16, 10);
    reliefNormalMap.userData.sharedAsset = false;
    reliefNormalMap.needsUpdate = true;
    scope.trackTexture(reliefNormalMap);

    const terrainMat = scope.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        normalMap: reliefNormalMap,
        normalScale: new THREE.Vector2(0.42, 0.42),
        roughness: 0.84,
        metalness: 0.05,
        emissive: new THREE.Color('#000000'),
        emissiveIntensity: 1.0,
      })
    );

    const shared = kits.materials.sharedUniforms;
    const atlasU = this.reliefUniforms;
    terrainMat.customProgramCacheKey = () => 'macro_us_relief_9lens_v2';

    terrainMat.onBeforeCompile = (shader) => {
      // Bind shared museum atmosphere uniforms
      shader.uniforms.uTime = shared.uTime;
      shader.uniforms.uNightFactor = shared.uNightFactor;
      shader.uniforms.uRimColor = shared.uRimColor;
      shader.uniforms.uCelebrationCenter = shared.uCelebrationCenter;
      shader.uniforms.uCelebrationRadius = shared.uCelebrationRadius;
      shader.uniforms.uCelebrationIntensity = shared.uCelebrationIntensity;
      shader.uniforms.uCelebrationColor = shared.uCelebrationColor;

      // Bind atlas relief & 9-lens uniforms
      Object.assign(shader.uniforms, atlasU);

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec2 vAtlasUv;
          varying vec3 vAtlasWorldPos;
          varying vec3 vAtlasWorldNormal;`
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
          vAtlasUv = uv;
          vec4 awp = modelMatrix * vec4( transformed, 1.0 );
          vAtlasWorldPos = awp.xyz;
          vec3 rawAtlasWN = mat3( modelMatrix ) * objectNormal;
          vAtlasWorldNormal = rawAtlasWN / max( length( rawAtlasWN ), 1e-5 );`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec2 vAtlasUv;
          varying vec3 vAtlasWorldPos;
          varying vec3 vAtlasWorldNormal;

          uniform float uTime;
          uniform float uNightFactor;
          uniform vec3 uRimColor;
          uniform vec3 uCelebrationCenter;
          uniform float uCelebrationRadius;
          uniform float uCelebrationIntensity;
          uniform vec3 uCelebrationColor;

          uniform float uYear;
          uniform vec4 uLensA;
          uniform vec4 uLensB;
          uniform float uLensC;
          uniform sampler2D uReliefDataTex;
          uniform sampler2D uReliefDetailTex;
          uniform sampler2D uTerritoryIdTex;
          uniform sampler2D uPopHeatTex;
          uniform sampler2D uNightLightTex;
          uniform float uNightLightGain;
          uniform sampler2D uEconHeatTex;
          uniform sampler2D uEnergyHeatTex;
          uniform sampler2D uInnoHeatTex;
          uniform float uTerrYears[7];
          uniform vec2 uTerrCenters[7];
          uniform vec3 uTerrColors[7];
          uniform vec2 uTexelSize;

          vec3 atlasSafeNormalize(vec3 v) {
            return v / max(length(v), 1e-5);
          }

          float atlasHash3(vec3 p) {
            p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.23));
            p *= 17.0;
            return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
          }
          float atlasMicroNoise(vec3 p) {
            vec3 i = floor(p);
            vec3 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(
                mix(atlasHash3(i), atlasHash3(i + vec3(1.0, 0.0, 0.0)), f.x),
                mix(atlasHash3(i + vec3(0.0, 1.0, 0.0)), atlasHash3(i + vec3(1.0, 1.0, 0.0)), f.x),
                f.y
              ),
              mix(
                mix(atlasHash3(i + vec3(0.0, 0.0, 1.0)), atlasHash3(i + vec3(1.0, 0.0, 1.0)), f.x),
                mix(atlasHash3(i + vec3(0.0, 1.0, 1.0)), atlasHash3(i + vec3(1.0, 1.0, 1.0)), f.x),
                f.y
              ),
              f.z
            );
          }

          float atlasRidgeFbm(vec2 p) {
            float r1 = 1.0 - abs(atlasMicroNoise(vec3(p * 1.15, 1.3)) * 2.0 - 1.0);
            float r2 = 1.0 - abs(atlasMicroNoise(vec3(p * 2.65 + vec2(4.7, 2.3), 3.1)) * 2.0 - 1.0);
            return r1 * r1 * 0.65 + r2 * r2 * 0.35;
          }

          vec3 evalHypsometricResin(
            float elev,
            float slope,
            float ridgeCrest,
            float valleyAO,
            float micro,
            vec2 wxz,
            out float outSnowMask
          ) {
            // Geographic biome modulation: lush forest East & PNW vs arid terracotta Southwest
            float swArid = smoothstep(-2.0, -14.5, wxz.x) * smoothstep(-3.5, 5.5, wxz.y);
            float pnwLush = smoothstep(-14.0, -21.5, wxz.x) * smoothstep(-4.0, -11.5, wxz.y);
            float eastLush = smoothstep(3.5, 14.5, wxz.x);

            vec3 cCoast   = mix(vec3(0.115, 0.235, 0.265), vec3(0.145, 0.295, 0.245), eastLush + pnwLush * 0.7);
            vec3 cForest  = mix(vec3(0.205, 0.345, 0.245), vec3(0.165, 0.310, 0.215), pnwLush * 0.8);
            vec3 cPlains  = mix(vec3(0.415, 0.420, 0.275), vec3(0.565, 0.385, 0.245), swArid * 0.65);
            vec3 cPlateau = mix(vec3(0.555, 0.395, 0.255), vec3(0.685, 0.345, 0.205), swArid * 0.75);
            vec3 cAlpine  = vec3(0.415, 0.375, 0.355); // Crisp granite slate-rock Rockies/Sierra
            vec3 cSnow    = vec3(0.955, 0.965, 0.985); // Crisp sunlit alabaster snow caps

            vec3 col = mix(cCoast, cForest, smoothstep(0.015, 0.13, elev));
            col = mix(col, cPlains, smoothstep(0.12, 0.29, elev));
            col = mix(col, cPlateau, smoothstep(0.27, 0.50, elev));
            col = mix(col, cAlpine, smoothstep(0.46, 0.68, elev));

            // Appalachian folded ridge warmth & dark valley crevices so eastern ranges read crisply
            float appMask = smoothstep(8.0, 14.5, wxz.x) * smoothstep(7.5, -2.5, wxz.y) * smoothstep(0.08, 0.24, elev);
            col = mix(col, vec3(0.24, 0.39, 0.26), appMask * 0.45);
            col += vec3(0.22, 0.20, 0.12) * appMask * max(0.0, ridgeCrest) * 0.48;

            // Latitude-aware alpine snowline: lower in northern Cascades & Montana Rockies, iconic on Sierra & Colorado Rockies
            float latShift = clamp((-wxz.y) * 0.014, -0.09, 0.16);
            float sierraBonus = smoothstep(-16.0, -21.0, wxz.x) * smoothstep(-6.0, 1.0, wxz.y) * 0.07;
            float snowSignal = elev + latShift + sierraBonus + ridgeCrest * 0.22 + (micro - 0.5) * 0.09 - slope * 0.16;
            float snowMask = smoothstep(0.54, 0.76, snowSignal) * smoothstep(0.32, 0.52, elev);
            outSnowMask = snowMask;

            // Deepen steep carved cliff rock faces + apply topographic valley AO before laying crisp snow caps
            col *= mix(0.68, 1.08, valleyAO);
            col *= mix(1.0, 0.66, smoothstep(0.12, 0.75, slope));
            col = mix(col, vec3(0.96, 0.91, 0.80), max(0.0, ridgeCrest) * smoothstep(0.10, 0.62, elev) * 0.36);
            col = mix(col, cSnow, snowMask * 0.95);
            return col;
          }

          vec3 gAtlasLensEmissive;
          float gAtlasSnowMask;`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          vec3 wnA = atlasSafeNormalize(vAtlasWorldNormal);
          vec4 rTex = texture2D(uReliefDataTex, vAtlasUv);
          vec4 dTex = texture2D(uReliefDetailTex, vAtlasUv);
          vec4 tTex = texture2D(uTerritoryIdTex, vAtlasUv);
          float elev = rTex.r;
          float landFrac = rTex.g;
          int terrId = int(floor(tTex.r * 255.0 / 32.0 + 0.5));

          float demGx = (dTex.r - 0.5) * 2.0;
          float demGz = (dTex.g - 0.5) * 2.0;
          float ridgeCurvDem = (dTex.b - 0.5) * 2.0;
          float topoAO = dTex.a;

          float microN = atlasMicroNoise(vAtlasWorldPos * 4.2);
          float fineTooth = atlasMicroNoise(vAtlasWorldPos * 17.5);
          float alpineRidgeTex = atlasRidgeFbm(vAtlasWorldPos.xz * 1.45);
          float gradSlope = clamp(length(vec2(demGx, demGz)) * 0.85, 0.0, 1.0);
          float slope = clamp(max(1.0 - wnA.y, gradSlope * 0.78), 0.0, 1.0);
          float ridgeCurv = clamp(max(length(fwidth(wnA)) * 1.35, max(0.0, ridgeCurvDem) * 1.15), 0.0, 1.0);
          float ridgeCrest = clamp(ridgeCurvDem * 0.85 + (alpineRidgeTex - 0.45) * smoothstep(0.14, 0.60, elev) * 0.55, -0.6, 1.0);

          // 0. Smithsonian Carved Relief Base (Snow-Capped Rockies/Sierras/Cascades + Folded Appalachians)
          float snowMaskVal = 0.0;
          vec3 colRelief = evalHypsometricResin(elev, slope, ridgeCrest, topoAO, microN, vAtlasWorldPos.xz, snowMaskVal);
          gAtlasSnowMask = snowMaskVal * uLensA.x;

          // 1. Territories & Frontiers (7 historical acquisitions + golden reveal wavefront)
          vec3 unacqCol = vec3(0.072, 0.115, 0.210) * (0.72 + elev * 0.58) * mix(0.75, 1.05, topoAO);
          vec3 colTerr = unacqCol;
          vec3 emTerr = vec3(0.0);
          if (terrId >= 1 && terrId <= 7) {
            float acqY = 1776.0;
            vec2 tCenter = vec2(0.0);
            vec3 tBase = vec3(0.75, 0.58, 0.34);
            for (int k = 0; k < 7; k++) {
              if (k + 1 == terrId) {
                acqY = uTerrYears[k];
                tCenter = uTerrCenters[k];
                tBase = uTerrColors[k];
              }
            }
            float distC = length(vAtlasWorldPos.xz - tCenter);
            // Smooth radial golden wavefront sweeps outward over ~4.5 historical years!
            float waveRadius = (uYear - acqY) * 5.8 + 0.6;
            float acquired = smoothstep(distC - 1.8, distC + 0.4, waveRadius);
            if (terrId == 1) {
              acquired = 1.0;
            }
            float waveD = (distC - waveRadius) * 0.72;
            float waveBand = exp(-(waveD * waveD)) * step(acqY - 0.5, uYear) * (1.0 - smoothstep(acqY + 12.0, acqY + 20.0, uYear));

            // Blend authentic territory color with carved relief shading so mountains read sculpturally
            vec3 acqTint = mix(tBase * (0.64 + elev * 0.60), colRelief * 0.85 + tBase * 0.35, 0.35);
            acqTint *= mix(0.76, 1.06, topoAO);
            acqTint = mix(acqTint, vec3(0.95, 0.94, 0.90), snowMaskVal * 0.52);
            colTerr = mix(unacqCol, acqTint, acquired);

            // Detect crisp territory seams via 4-neighbor nearest lookup
            int tL = int(floor(texture2D(uTerritoryIdTex, vAtlasUv - vec2(uTexelSize.x, 0.0)).r * 255.0 / 32.0 + 0.5));
            int tR = int(floor(texture2D(uTerritoryIdTex, vAtlasUv + vec2(uTexelSize.x, 0.0)).r * 255.0 / 32.0 + 0.5));
            int tU = int(floor(texture2D(uTerritoryIdTex, vAtlasUv - vec2(0.0, uTexelSize.y)).r * 255.0 / 32.0 + 0.5));
            int tD = int(floor(texture2D(uTerritoryIdTex, vAtlasUv + vec2(0.0, uTexelSize.y)).r * 255.0 / 32.0 + 0.5));
            float isSeam = (tL != terrId || tR != terrId || tU != terrId || tD != terrId) ? 1.0 : 0.0;

            emTerr += vec3(1.45, 1.02, 0.36) * waveBand * 1.45;
            emTerr += vec3(0.85, 0.62, 0.24) * isSeam * acquired * 0.28;
          }

          // 2. Population Twilight Continent + Census City Warm Glow Halos
          vec4 popH = texture2D(uPopHeatTex, vAtlasUv);
          vec3 colPop = mix(vec3(0.068, 0.098, 0.168), vec3(0.220, 0.225, 0.265), elev) * mix(0.74, 1.06, topoAO);
          colPop = mix(colPop, popH.rgb * 1.15, popH.a * 0.68);
          vec3 emPop = popH.rgb * popH.a * 0.64;

          // 3. Arteries Deep Indigo Contrast Continent
          vec3 colArt = mix(vec3(0.055, 0.090, 0.168), vec3(0.185, 0.250, 0.355), elev) * mix(0.72, 1.08, topoAO);
          colArt += vec3(0.28, 0.26, 0.22) * ridgeCurv * smoothstep(0.22, 0.72, elev) * 0.45;
          vec3 emArt = vec3(0.0);

          // 4. Migration Nocturnal Slate Continent
          vec3 colMig = mix(vec3(0.060, 0.102, 0.184), vec3(0.195, 0.235, 0.325), elev) * mix(0.74, 1.06, topoAO);
          vec3 emMig = vec3(0.0);

          // 5. Economy Regional Topographic Heat Zones
          vec4 econH = texture2D(uEconHeatTex, vAtlasUv);
          vec3 colEcon = mix(vec3(0.095, 0.125, 0.175), vec3(0.245, 0.255, 0.285), elev) * mix(0.76, 1.05, topoAO);
          colEcon = mix(colEcon, econH.rgb, econH.a * 0.85);
          vec3 emEcon = econH.rgb * econH.a * 0.62;

          // 6. Energy Geography Heat Zones
          vec4 enerH = texture2D(uEnergyHeatTex, vAtlasUv);
          vec3 colEner = mix(vec3(0.072, 0.102, 0.160), vec3(0.205, 0.225, 0.278), elev) * mix(0.76, 1.05, topoAO);
          colEner = mix(colEner, enerH.rgb, enerH.a * 0.88);
          float enerPulse = 0.84 + 0.16 * sin(uTime * 2.6 + vAtlasWorldPos.x * 0.35);
          vec3 emEner = enerH.rgb * enerH.a * 0.76 * enerPulse;

          // 7. Innovation & Aerospace Nodes
          vec4 innoH = texture2D(uInnoHeatTex, vAtlasUv);
          vec3 colInno = mix(vec3(0.058, 0.085, 0.168), vec3(0.178, 0.205, 0.315), elev) * mix(0.75, 1.06, topoAO);
          colInno = mix(colInno, innoH.rgb, innoH.a * 0.86);
          float innoPulse = 0.86 + 0.14 * sin(uTime * 3.1 - vAtlasWorldPos.z * 0.45);
          vec3 emInno = innoH.rgb * innoH.a * 0.85 * innoPulse;

          // 8. Milestones Walnut-Indigo Showcase Relief
          vec3 colMile = mix(vec3(0.095, 0.135, 0.205), vec3(0.315, 0.278, 0.240), elev) * mix(0.74, 1.08, topoAO);
          colMile = mix(colMile, vec3(0.88, 0.82, 0.68), ridgeCurv * smoothstep(0.26, 0.72, elev) * 0.34);
          vec3 emMile = vec3(0.0);

          // Smooth 9-way lens blend (uLensA + uLensB + uLensC sum to 1.0)
          vec3 blendedCol =
            colRelief * uLensA.x +
            colTerr   * uLensA.y +
            colPop    * uLensA.z +
            colArt    * uLensA.w +
            colMig    * uLensB.x +
            colEcon   * uLensB.y +
            colEner   * uLensB.z +
            colInno   * uLensB.w +
            colMile   * uLensC;

          gAtlasLensEmissive =
            emTerr * uLensA.y +
            emPop  * uLensA.z +
            emArt  * uLensA.w +
            emMig  * uLensB.x +
            emEcon * uLensB.y +
            emEner * uLensB.z +
            emInno * uLensB.w +
            emMile * uLensC;

          // NASA Black Marble Baked Metropolitan Surface Web (arterial urban veins + micro street-grid sparkle)
          vec4 bmTex = texture2D(uNightLightTex, vAtlasUv);
          float bmUrbanMask = bmTex.a;
          if (bmUrbanMask > 0.006) {
            float bmGridA = atlasMicroNoise(vec3(vAtlasWorldPos.xz * 7.8, 2.1));
            float bmGridB = atlasMicroNoise(vec3(vAtlasWorldPos.xz * 21.0, 5.7));
            float bmVein = smoothstep(0.30, 0.86, bmGridA * 0.62 + bmGridB * 0.38);
            float bmCore = smoothstep(0.45, 0.96, bmUrbanMask);
            float bmStructure = mix(0.34 + bmVein * 0.95, 1.25, bmCore);
            vec3 bmCol = mix(vec3(0.95, 0.48, 0.14), vec3(1.0, 0.91, 0.68), clamp(bmTex.g * 0.65 + bmCore * 0.45, 0.0, 1.0));
            float bmLensWeight =
              uLensA.x * 0.78 +
              uLensA.y * 0.24 +
              uLensA.z * 1.18 +
              uLensA.w * 0.62 +
              uLensB.x * 0.56 +
              uLensB.y * 0.48 +
              uLensB.z * 0.48 +
              uLensB.w * 0.54 +
              uLensC * 0.62;
            float nightVis = smoothstep(0.16, 0.46, uNightFactor);
            vec3 bmRadiance = bmCol * bmUrbanMask * bmStructure * bmLensWeight * uNightLightGain * (0.14 + 0.86 * nightVis);
            gAtlasLensEmissive += bmRadiance;
            // Gently warm the terrain albedo beneath dense metro clusters
            blendedCol = mix(blendedCol, blendedCol * 0.82 + vec3(0.24, 0.14, 0.05), bmUrbanMask * 0.35 * nightVis);
          }

          // Subtle cast-resin hand-painted grain + coastal bevel darkening below waterline
          blendedCol *= (1.0 + (fineTooth - 0.5) * 0.10);

          float belowWater = 1.0 - smoothstep(0.02, 0.17, vAtlasWorldPos.y);
          blendedCol = mix(blendedCol, vec3(0.032, 0.068, 0.125), belowWater * 0.80);
          gAtlasLensEmissive *= (1.0 - belowWater) * smoothstep(0.12, 0.42, landFrac);

          diffuseColor.rgb = blendedCol;`
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          // Hand-carved museum relief normal sharpening (Scharr DEM gradient + multi-octave alpine ridge facets)
          vec4 dNormTex = texture2D(uReliefDetailTex, vAtlasUv);
          vec4 rNormTex = texture2D(uReliefDataTex, vAtlasUv);
          float landElevN = rNormTex.r;
          float landMaskN = smoothstep(0.15, 0.55, rNormTex.g);
          float sGx = (dNormTex.r - 0.5) * 2.0;
          float sGz = (dNormTex.g - 0.5) * 2.0;
          float mountainFactor = smoothstep(0.06, 0.52, landElevN) * landMaskN;

          // Procedural carved alpine rock-facet micro-gradient so Rockies, Sierras, Cascades & Appalachians read razor-sharp
          float epsN = 0.085;
          float rCenter = atlasRidgeFbm(vAtlasWorldPos.xz * 1.55);
          float rDx = atlasRidgeFbm((vAtlasWorldPos.xz + vec2(epsN, 0.0)) * 1.55) - rCenter;
          float rDz = atlasRidgeFbm((vAtlasWorldPos.xz + vec2(0.0, epsN)) * 1.55) - rCenter;

          vec3 worldDeltaN = vec3(
            -sGx * 0.62 - rDx * 1.85 * mountainFactor,
            0.0,
            -sGz * 0.62 - rDz * 1.85 * mountainFactor
          ) * landMaskN;
          vec3 viewDeltaN = mat3(viewMatrix) * worldDeltaN;
          vec3 perturbedN = normal + viewDeltaN;
          float pNormLen = length(perturbedN);
          normal = pNormLen > 1e-4 ? (perturbedN / pNormLen) : vec3(0.0, 0.0, 1.0);`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          float resinRoughTooth = (atlasMicroNoise(vAtlasWorldPos * 14.0) - 0.5) * 0.08;
          float snowSheenRough = mix(roughnessFactor, 0.46, gAtlasSnowMask * 0.85);
          roughnessFactor = clamp(snowSheenRough + resinRoughTooth, 0.40, 0.96);`
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          totalEmissiveRadiance += gAtlasLensEmissive;`
        )
        .replace(
          '#include <dithering_fragment>',
          `vec3 viewDirA = atlasSafeNormalize(cameraPosition - vAtlasWorldPos);
          vec3 wnRim = atlasSafeNormalize(vAtlasWorldNormal);
          float rimDot = clamp(dot(wnRim, viewDirA), 0.0, 1.0);
          float rimA = pow(max(1.0 - rimDot, 0.0001), 3.2);
          gl_FragColor.rgb += uRimColor * rimA * 0.16 * smoothstep(0.05, 0.22, vAtlasWorldPos.y);

          // America 250 radial golden celebration shockwave sweeping across the continent!
          if (uCelebrationIntensity > 0.005) {
            float cDist = length(vAtlasWorldPos.xz - uCelebrationCenter.xz);
            float cDelta = (cDist - uCelebrationRadius) * 0.34;
            float cRing = exp(-(cDelta * cDelta));
            gl_FragColor.rgb += uCelebrationColor * cRing * uCelebrationIntensity * 0.55 * smoothstep(0.06, 0.22, vAtlasWorldPos.y);
          }
          #include <dithering_fragment>`
        );
    };

    const reliefMesh = new THREE.Mesh(geo, terrainMat);
    reliefMesh.name = 'SculptedUSReliefMesh';
    reliefMesh.castShadow = true;
    reliefMesh.receiveShadow = true;
    this.group.add(reliefMesh);
  }

  // ==========================================================================
  // 3. Coastline Trim, 11 Major Rivers, 49 States & 6 Historical Frontiers
  // ==========================================================================

  private buildCoastlineAndRivers(scope: DisposableScope): void {
    // A. Engraved golden-ivory coastline accent hugging the real US outline
    const coastPositions: number[] = [];
    for (const ring of US_COASTLINE_RINGS_XZ) {
      for (let i = 0; i < ring.length - 1; i++) {
        const [x0, z0] = ring[i];
        const [x1, z1] = ring[i + 1];
        const y0 = Math.max(WATER_Y + 0.04, sampleUSReliefHeightAtXZ(x0, z0, RELIEF_HEIGHT_SCALE)) + 0.032;
        const y1 = Math.max(WATER_Y + 0.04, sampleUSReliefHeightAtXZ(x1, z1, RELIEF_HEIGHT_SCALE)) + 0.032;
        coastPositions.push(x0, y0, z0, x1, y1, z1);
      }
    }
    const coastGeo = scope.trackGeometry(new THREE.BufferGeometry());
    coastGeo.setAttribute('position', new THREE.Float32BufferAttribute(coastPositions, 3));
    this.coastlineUniforms = {
      uColor: { value: new THREE.Color('#e0bf7e') },
      uOpacity: { value: 0.56 },
    };
    const coastMat = scope.trackMaterial(
      new THREE.ShaderMaterial({
        uniforms: this.coastlineUniforms,
        transparent: true,
        depthWrite: false,
        vertexShader: /* glsl */ `
          void main() {
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor;
          uniform float uOpacity;
          void main() {
            gl_FragColor = vec4(uColor, uOpacity);
          }
        `,
      })
    );
    const coastLines = new THREE.LineSegments(coastGeo, coastMat);
    coastLines.name = 'USCoastlineTrim';
    this.group.add(coastLines);

    // B. 11 Engraved Major US Rivers (Mississippi, Missouri, Ohio, Rio Grande, Colorado, Columbia, etc.)
    const riverPositions: number[] = [];
    const riverParam: number[] = [];
    for (const river of US_MAJOR_RIVERS) {
      for (const seg of river.segmentsXZ) {
        if (seg.length < 2) continue;
        for (let i = 0; i < seg.length - 1; i++) {
          const [x0, z0] = seg[i];
          const [x1, z1] = seg[i + 1];
          const y0 = Math.max(WATER_Y + 0.04, sampleUSReliefHeightAtXZ(x0, z0, RELIEF_HEIGHT_SCALE)) + 0.038;
          const y1 = Math.max(WATER_Y + 0.04, sampleUSReliefHeightAtXZ(x1, z1, RELIEF_HEIGHT_SCALE)) + 0.038;
          riverPositions.push(x0, y0, z0, x1, y1, z1);
          riverParam.push(i / seg.length, (i + 1) / seg.length);
        }
      }
    }
    const riverGeo = scope.trackGeometry(new THREE.BufferGeometry());
    riverGeo.setAttribute('position', new THREE.Float32BufferAttribute(riverPositions, 3));
    riverGeo.setAttribute('aRiverT', new THREE.Float32BufferAttribute(riverParam, 1));
    this.riverUniforms = {
      uTime: { value: 0 },
      uOpacity: { value: 0.62 },
    };
    const riverMat = scope.trackMaterial(
      new THREE.ShaderMaterial({
        uniforms: this.riverUniforms,
        transparent: true,
        depthWrite: false,
        vertexShader: /* glsl */ `
          attribute float aRiverT;
          varying float vRiverT;
          void main() {
            vRiverT = aRiverT;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform float uOpacity;
          varying float vRiverT;
          void main() {
            float shimmer = 0.85 + 0.15 * sin(vRiverT * 24.0 - uTime * 2.2);
            vec3 col = vec3(0.36, 0.72, 0.86) * shimmer;
            gl_FragColor = vec4(col, uOpacity);
          }
        `,
      })
    );
    const riverLines = new THREE.LineSegments(riverGeo, riverMat);
    riverLines.name = 'USMajorRivers';
    this.group.add(riverLines);
  }

  private buildStateAndFrontierLines(scope: DisposableScope): void {
    const positions: number[] = [];
    const admitYears: number[] = [];
    const kinds: number[] = []; // 0 = state border, 1 = historical territory frontier

    // 49 contiguous states + DC with real statehood admission years
    for (const st of US_STATES) {
      for (const ring of st.ringsXZ) {
        for (let i = 0; i < ring.length - 1; i++) {
          const [x0, z0] = ring[i];
          const [x1, z1] = ring[i + 1];
          // Subdivide long straight western state edges (WY, CO, MT, KS) so they hug mountain relief!
          const dist = Math.hypot(x1 - x0, z1 - z0);
          const steps = Math.max(1, Math.min(10, Math.ceil(dist / 0.8)));
          for (let s = 0; s < steps; s++) {
            const f0 = s / steps;
            const f1 = (s + 1) / steps;
            const sx0 = lerp(x0, x1, f0);
            const sz0 = lerp(z0, z1, f0);
            const sx1 = lerp(x0, x1, f1);
            const sz1 = lerp(z0, z1, f1);
            const sy0 = Math.max(WATER_Y + 0.04, sampleUSReliefHeightAtXZ(sx0, sz0, RELIEF_HEIGHT_SCALE)) + 0.044;
            const sy1 = Math.max(WATER_Y + 0.04, sampleUSReliefHeightAtXZ(sx1, sz1, RELIEF_HEIGHT_SCALE)) + 0.044;
            positions.push(sx0, sy0, sz0, sx1, sy1, sz1);
            admitYears.push(st.admittedYear, st.admittedYear);
            kinds.push(0.0, 0.0);
          }
        }
      }
    }

    // 6 major historical territorial frontier lines
    for (const [key, poly] of Object.entries(US_TERRITORY_FRONTIERS_XZ)) {
      const fYear = FRONTIER_YEARS[key] ?? 1803;
      for (let i = 0; i < poly.length - 1; i++) {
        const [x0, z0] = poly[i];
        const [x1, z1] = poly[i + 1];
        const dist = Math.hypot(x1 - x0, z1 - z0);
        const steps = Math.max(1, Math.min(8, Math.ceil(dist / 0.7)));
        for (let s = 0; s < steps; s++) {
          const f0 = s / steps;
          const f1 = (s + 1) / steps;
          const sx0 = lerp(x0, x1, f0);
          const sz0 = lerp(z0, z1, f0);
          const sx1 = lerp(x0, x1, f1);
          const sz1 = lerp(z0, z1, f1);
          const sy0 = Math.max(WATER_Y + 0.05, sampleUSReliefHeightAtXZ(sx0, sz0, RELIEF_HEIGHT_SCALE)) + 0.062;
          const sy1 = Math.max(WATER_Y + 0.05, sampleUSReliefHeightAtXZ(sx1, sz1, RELIEF_HEIGHT_SCALE)) + 0.062;
          positions.push(sx0, sy0, sz0, sx1, sy1, sz1);
          admitYears.push(fYear, fYear);
          kinds.push(1.0, 1.0);
        }
      }
    }

    const geo = scope.trackGeometry(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('aAdmitYear', new THREE.Float32BufferAttribute(admitYears, 1));
    geo.setAttribute('aKind', new THREE.Float32BufferAttribute(kinds, 1));

    this.borderUniforms = {
      uYear: { value: 1776.0 },
      uTime: { value: 0.0 },
      uReliefWeight: { value: 1.0 },
      uTerrWeight: { value: 0.0 },
      uDarkWeight: { value: 0.0 },
    };

    const mat = scope.trackMaterial(
      new THREE.ShaderMaterial({
        uniforms: this.borderUniforms,
        transparent: true,
        depthWrite: false,
        vertexShader: /* glsl */ `
          attribute float aAdmitYear;
          attribute float aKind;
          varying float vAdmitYear;
          varying float vKind;
          void main() {
            vAdmitYear = aAdmitYear;
            vKind = aKind;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uYear;
          uniform float uTime;
          uniform float uReliefWeight;
          uniform float uTerrWeight;
          uniform float uDarkWeight;
          varying float vAdmitYear;
          varying float vKind;

          void main() {
            // Original 13 colonies (admitted 1787-1790) softly visible from 1776
            float effectiveYear = vAdmitYear <= 1790.0 ? 1776.0 : vAdmitYear;
            float isActive = smoothstep(effectiveYear - 1.5, effectiveYear + 1.5, uYear);
            float admitDelta = (uYear - vAdmitYear) * 0.25;
            float justAdmitted = exp(-(admitDelta * admitDelta)) * step(1777.0, vAdmitYear);

            if (vKind > 0.5) {
              // Historical territorial acquisition frontiers (radiant gold in territories lens)
              float fActive = smoothstep(vAdmitYear - 1.0, vAdmitYear + 2.0, uYear);
              float alpha = fActive * (0.14 * uReliefWeight + 0.92 * uTerrWeight + 0.06 * uDarkWeight);
              if (alpha < 0.015) discard;
              vec3 col = mix(vec3(0.92, 0.72, 0.34), vec3(1.55, 1.24, 0.62), justAdmitted * 0.8 + uTerrWeight * 0.35);
              gl_FragColor = vec4(col, alpha);
              return;
            }

            // State boundaries fade in by real statehood admission year
            float baseAlpha = isActive * (0.44 * uReliefWeight + 0.78 * uTerrWeight + 0.20 * uDarkWeight);
            float ghostAlpha = (1.0 - isActive) * (0.045 * uReliefWeight + 0.06 * uDarkWeight);
            float alpha = max(baseAlpha, ghostAlpha);
            if (alpha < 0.015) discard;

            vec3 brassCol = vec3(0.86, 0.70, 0.40);
            vec3 flashCol = vec3(1.55, 1.32, 0.76);
            vec3 dimCol = vec3(0.42, 0.50, 0.64);
            vec3 col = mix(dimCol, brassCol, isActive);
            col = mix(col, flashCol, justAdmitted * (0.45 + 0.55 * uTerrWeight));
            gl_FragColor = vec4(col, alpha);
          }
        `,
      })
    );

    const lines = new THREE.LineSegments(geo, mat);
    lines.name = 'USStateAndFrontierBorders';
    this.group.add(lines);
  }

  // ==========================================================================
  // 4. 34 Interactive Real-Census City Spires (InstancedMesh + Brass Halos)
  // ==========================================================================

  private buildCitySpires(scope: DisposableScope, kits: SceneKits): void {
    const count = US_CITIES_DATA.length;
    this.cities = US_CITIES_DATA.map((record, index) => {
      const [x, z] = latLonToAtlasXZ(record.lat, record.lon);
      const baseY = Math.max(WATER_Y + 0.04, sampleUSReliefHeightAtXZ(x, z, RELIEF_HEIGHT_SCALE));
      const item: CityRuntime = {
        record,
        index,
        x,
        z,
        baseY,
        currentHeight: 0.001,
        currentPop: 0,
      };
      this.cityById.set(record.id, item);
      return item;
    });

    // Flared brushed-brass base pedestal collars anchoring each city into the relief slope
    const collarGeo = scope.trackGeometry(new THREE.CylinderGeometry(0.16, 0.24, 0.12, 8));
    collarGeo.translate(0, 0.04, 0);
    const collarMat = kits.materials.createBrassMaterial(scope);
    this.cityCollarInst = new THREE.InstancedMesh(collarGeo, collarMat, count);
    this.cityCollarInst.name = 'CensusCityCollars';
    this.cityCollarInst.frustumCulled = false;
    this.cityCollarInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.cityCollarInst);

    // Tapered crystalline city light spires (pivot at y = 0, height = 1.0)
    const spireGeo = scope.trackGeometry(new THREE.CylinderGeometry(0.045, 0.135, 1.0, 8, 1));
    spireGeo.translate(0, 0.5, 0);

    const glowArray = new Float32Array(count);
    this.cityGlowAttr = new THREE.InstancedBufferAttribute(glowArray, 1);
    this.cityGlowAttr.setUsage(THREE.DynamicDrawUsage);
    spireGeo.setAttribute('aCityGlow', this.cityGlowAttr);

    this.spireUniforms = {
      uGlobalSpireGlow: { value: 1.0 },
      uTime: { value: 0.0 },
    };

    const spireMat = scope.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: '#f2c778',
        roughness: 0.28,
        metalness: 0.32,
        emissive: new THREE.Color('#ffaa44'),
        emissiveIntensity: 1.0,
      })
    );
    spireMat.customProgramCacheKey = () => 'census_city_spire_v1';
    const spireU = this.spireUniforms;

    spireMat.onBeforeCompile = (shader) => {
      shader.uniforms.uGlobalSpireGlow = spireU.uGlobalSpireGlow;
      shader.uniforms.uTime = spireU.uTime;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute float aCityGlow;
          varying float vCityGlow;
          varying float vSpireY;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vCityGlow = aCityGlow;
          vSpireY = position.y;`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uGlobalSpireGlow;
          uniform float uTime;
          varying float vCityGlow;
          varying float vSpireY;`
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          vec3 baseAmber = vec3(0.95, 0.48, 0.14);
          vec3 crownChampagne = vec3(1.0, 0.93, 0.72);
          vec3 gradCol = mix(baseAmber, crownChampagne, smoothstep(0.12, 0.94, vSpireY));
          float shimmer = 0.94 + 0.06 * sin(uTime * 2.8 + vSpireY * 6.0);
          totalEmissiveRadiance = gradCol * vCityGlow * uGlobalSpireGlow * shimmer;`
        );
    };

    this.citySpireInst = new THREE.InstancedMesh(spireGeo, spireMat, count);
    this.citySpireInst.name = 'CensusCitySpires';
    this.citySpireInst.frustumCulled = false;
    this.citySpireInst.castShadow = true;
    this.citySpireInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    for (let i = 0; i < count; i++) {
      this.dummy.position.set(this.cities[i].x, -20, this.cities[i].z);
      this.dummy.scale.set(0.01, 0.01, 0.01);
      this.dummy.updateMatrix();
      this.cityCollarInst.setMatrixAt(i, this.dummy.matrix);
      this.citySpireInst.setMatrixAt(i, this.dummy.matrix);
      this.citySpireInst.setColorAt(i, new THREE.Color('#ffd386'));
    }
    this.cityCollarInst.instanceMatrix.needsUpdate = true;
    this.citySpireInst.instanceMatrix.needsUpdate = true;
    if (this.citySpireInst.instanceColor) this.citySpireInst.instanceColor.needsUpdate = true;
    this.group.add(this.citySpireInst);

    // Selected & Hovered City Brass Reticle Halos
    this.selectedCityHalo = this.createCityHaloReticle(scope, '#ffd98a', 0.58, 1.85);
    this.selectedCityHalo.visible = false;
    this.group.add(this.selectedCityHalo);

    this.hoveredCityHalo = this.createCityHaloReticle(scope, '#f5c268', 0.46, 1.45);
    this.hoveredCityHalo.visible = false;
    this.group.add(this.hoveredCityHalo);
  }

  /**
   * Builds the NASA Black Marble style era-driven metropolitan night-light scatter web (~2,800 nodes):
   * - Organic spoked suburban constellations around all 34 real Census cities
   * - Real U.S. megalopolis corridors (BosWash, Great Lakes, Texas Triangle, Bay–LA, Florida, Piedmont, PNW)
   * Strictly clamped to land (`sampleUSLandMaskAtXZ === 1`) and driven on GPU via a 64x1 DataTexture
   * so updating all 2,800 lights per frame takes <0.01ms CPU with zero vertex buffer uploads!
   */
  private buildBlackMarbleNightLights(scope: DisposableScope): void {
    const rng = createSeededRng(17762026);
    const positions: number[] = [];
    const cityPairs: number[] = [];
    const thresholds: number[] = [];
    const weights: number[] = [];
    const seeds: number[] = [];

    const pushLightNode = (
      x: number,
      z: number,
      idxA: number,
      idxB: number,
      threshold: number,
      weight: number
    ): boolean => {
      if (
        x <= US_ATLAS_X_MIN + 0.2 ||
        x >= US_ATLAS_X_MAX - 0.2 ||
        z <= US_ATLAS_Z_MIN + 0.2 ||
        z >= US_ATLAS_Z_MAX - 0.2
      ) {
        return false;
      }
      if (sampleUSLandMaskAtXZ(x, z) !== 1) return false;
      const y = Math.max(WATER_Y + 0.045, sampleUSReliefHeightAtXZ(x, z, RELIEF_HEIGHT_SCALE)) + 0.036;
      positions.push(x, y, z);
      cityPairs.push(idxA, idxB);
      thresholds.push(clamp01(threshold));
      weights.push(weight);
      seeds.push(rng());
      return true;
    };

    // 1. Spoked organic metropolitan night-light clusters radiating around all 34 real Census cities
    for (const c of this.cities) {
      let peakPop = 10000;
      for (const val of Object.values(c.record.popByYear)) {
        if (val > peakPop) peakPop = val;
      }
      const tier = clamp01(Math.log10(Math.max(10000, peakPop) / 10000) / 3.0);
      const nodeCount = Math.round(28 + tier * 58); // 28..86 organic lights per metro
      const maxRadius = 0.62 + tier * 1.48; // scales proportionally to real metro footprint
      const spokeCount = 5 + Math.floor(tier * 4);
      const baseAngle = rng() * Math.PI * 2;

      // Always place tight luminous downtown core lights right near city heart
      const coreCount = Math.round(5 + tier * 7);
      for (let k = 0; k < coreCount; k++) {
        const ang = (k / coreCount) * Math.PI * 2 + rng() * 0.45;
        const r = (0.06 + rng() * 0.22) * maxRadius;
        pushLightNode(
          c.x + Math.cos(ang) * r,
          c.z + Math.sin(ang) * r,
          c.index,
          c.index,
          0.02 + rng() * 0.14,
          0.88 + rng() * 0.48
        );
      }

      // Radiating highway spokes & suburban scatter rings (rejected & retried if over water)
      for (let k = 0; k < nodeCount; k++) {
        const onSpoke = rng() < 0.64;
        const radialNorm = Math.pow(rng(), onSpoke ? 1.35 : 1.12);
        const radius = (0.12 + radialNorm * 0.92) * maxRadius;
        let placed = false;

        for (let attempt = 0; attempt < 5 && !placed; attempt++) {
          const spokeIdx = Math.floor(rng() * spokeCount);
          const spokeAng = baseAngle + (spokeIdx / spokeCount) * Math.PI * 2;
          const jitter = onSpoke ? (rng() - 0.5) * 0.46 : (rng() - 0.5) * Math.PI * 2;
          const ang = spokeAng + jitter;
          const px = c.x + Math.cos(ang) * radius;
          const pz = c.z + Math.sin(ang) * radius;

          // Outer suburbs activate only as real Census population expands
          const ignThreshold = clamp01(0.10 + radialNorm * 0.84 + (rng() - 0.5) * 0.08);
          const w = (1.0 - radialNorm * 0.56) * (0.42 + rng() * 0.62);
          placed = pushLightNode(px, pz, c.index, c.index, ignThreshold, w);
        }
      }
    }

    // 2. Real Inter-City Megalopolis Corridor Light Webs (BosWash, Great Lakes, Texas Triangle, CA, FL, Sunbelt)
    for (const corr of MEGALOPOLIS_CORRIDORS) {
      const cA = this.cityById.get(corr.cityA);
      const cB = this.cityById.get(corr.cityB);
      if (!cA || !cB) continue;

      const ptsXZ = corr.pointsLatLon.map(([lat, lon]) => latLonToAtlasXZ(lat, lon));
      if (ptsXZ.length < 2) continue;

      // Compute cumulative segment lengths for uniform corridor sampling
      const segLens: number[] = [];
      let totalLen = 0;
      for (let i = 0; i < ptsXZ.length - 1; i++) {
        const len = Math.hypot(ptsXZ[i + 1][0] - ptsXZ[i][0], ptsXZ[i + 1][1] - ptsXZ[i][1]);
        segLens.push(len);
        totalLen += len;
      }
      if (totalLen < 1e-4) continue;

      // Encode corridor era activation into threshold (scaled relative to 1790..2026)
      const eraBaseThresh = clamp01((corr.startYear - 1830) / 210);

      for (let k = 0; k < corr.density; k++) {
        const targetDist = ((k + rng()) / corr.density) * totalLen;
        let accum = 0;
        let segIdx = 0;
        for (let i = 0; i < segLens.length; i++) {
          if (accum + segLens[i] >= targetDist || i === segLens.length - 1) {
            segIdx = i;
            break;
          }
          accum += segLens[i];
        }
        const f = segLens[segIdx] > 1e-4 ? clamp01((targetDist - accum) / segLens[segIdx]) : 0;
        const [x0, z0] = ptsXZ[segIdx];
        const [x1, z1] = ptsXZ[segIdx + 1];
        const bx = lerp(x0, x1, f);
        const bz = lerp(z0, z1, f);

        // Perpendicular scatter across corridor highway & satellite towns
        const dx = x1 - x0;
        const dz = z1 - z0;
        const dLen = Math.max(1e-4, Math.hypot(dx, dz));
        const nx = -dz / dLen;
        const nz = dx / dLen;

        for (let attempt = 0; attempt < 4; attempt++) {
          const lateral = (rng() + rng() - 1.0) * corr.width;
          const along = (rng() - 0.5) * 0.24;
          const px = bx + nx * lateral + (dx / dLen) * along;
          const pz = bz + nz * lateral + (dz / dLen) * along;
          const distFromSpine = Math.abs(lateral) / Math.max(0.05, corr.width);
          const threshold = clamp01(0.24 + eraBaseThresh * 0.42 + distFromSpine * 0.28 + rng() * 0.10);
          const w = (0.38 + (1.0 - distFromSpine) * 0.48) * (0.65 + rng() * 0.48);
          if (pushLightNode(px, pz, cA.index, cB.index, threshold, w)) break;
        }
      }
    }

    const geo = scope.trackGeometry(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('aCityPair', new THREE.Float32BufferAttribute(cityPairs, 2));
    geo.setAttribute('aThreshold', new THREE.Float32BufferAttribute(thresholds, 1));
    geo.setAttribute('aWeight', new THREE.Float32BufferAttribute(weights, 1));
    geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(seeds, 1));

    const pixelRatio = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;

    this.blackMarbleUniforms = {
      uCityStateTex: { value: this.cityStateTex },
      uTime: { value: 0.0 },
      uPixelRatio: { value: pixelRatio },
      uGlobalOpacity: { value: 0.85 },
      uNightVis: { value: 0.85 },
    };

    const mat = scope.trackMaterial(
      new THREE.ShaderMaterial({
        uniforms: this.blackMarbleUniforms,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: /* glsl */ `
          attribute vec2 aCityPair;
          attribute float aThreshold;
          attribute float aWeight;
          attribute float aSeed;

          uniform sampler2D uCityStateTex;
          uniform float uTime;
          uniform float uPixelRatio;
          uniform float uGlobalOpacity;
          uniform float uNightVis;

          varying float vAlpha;
          varying vec3 vColor;
          varying float vSeed;

          void main() {
            vec4 stA = texture2D(uCityStateTex, vec2((aCityPair.x + 0.5) / ${CITY_STATE_TEX_W.toFixed(1)}, 0.5));
            vec4 stB = texture2D(uCityStateTex, vec2((aCityPair.y + 0.5) / ${CITY_STATE_TEX_W.toFixed(1)}, 0.5));

            // Corridor points light up only as BOTH connected cities industrialize & grow
            float actVal = sqrt(max(0.0, stA.r * stB.r));
            float radVal = mix(min(stA.g, stB.g), max(stA.g, stB.g), 0.35);
            float tempVal = 0.5 * (stA.b + stB.b);

            float ignited = smoothstep(aThreshold - 0.14, aThreshold + 0.10, radVal);
            float twinkle = 0.88 + 0.12 * sin(uTime * (1.8 + aSeed * 2.4) + aSeed * 37.0);
            float strength = actVal * ignited * aWeight * uGlobalOpacity * uNightVis * twinkle;

            vAlpha = strength;
            vSeed = aSeed;

            // Era-authentic illumination shift: 1790 candle-amber -> 1930 golden sodium -> 2026 crisp Black Marble champagne
            vec3 cCandle = vec3(1.15, 0.52, 0.14);
            vec3 cSodium = vec3(1.32, 0.82, 0.30);
            vec3 cModern = vec3(1.48, 1.24, 0.78);
            vec3 baseTone = mix(cCandle, cSodium, smoothstep(0.0, 0.55, tempVal));
            baseTone = mix(baseTone, cModern, smoothstep(0.45, 1.0, tempVal));
            // Subtle per-cluster hue variation (warm sodium suburbs vs bright champagne downtown hubs)
            vColor = mix(baseTone * vec3(1.06, 0.82, 0.64), baseTone * vec3(1.04, 1.06, 1.12), smoothstep(0.55, 1.25, aWeight));

            vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * mvPos;

            float basePx = (2.1 + aWeight * 3.8) * (0.45 + 0.55 * actVal);
            float ptSize = clamp(basePx * uPixelRatio * (38.0 / max(10.0, -mvPos.z)), 1.4, 13.5);
            gl_PointSize = strength > 0.008 ? ptSize : 0.0;
          }
        `,
        fragmentShader: /* glsl */ `
          varying float vAlpha;
          varying vec3 vColor;
          varying float vSeed;

          void main() {
            if (vAlpha < 0.008) discard;
            vec2 centered = gl_PointCoord * 2.0 - 1.0;
            float distSq = dot(centered, centered);
            if (distSq > 1.0) discard;

            // Crisp NASA Black Marble pinpoint core + velvety warm atmospheric scatter halo
            float coreGlow = exp(-distSq * 11.5);
            float haloGlow = exp(-distSq * 2.8) * 0.42;
            float profile = coreGlow + haloGlow;
            vec3 finalCol = mix(vColor, vec3(1.85, 1.72, 1.38), coreGlow * 0.58);
            float alpha = clamp(vAlpha * profile, 0.0, 1.0);
            gl_FragColor = vec4(finalCol * alpha, alpha);
          }
        `,
      })
    );

    this.blackMarblePoints = new THREE.Points(geo, mat);
    this.blackMarblePoints.name = 'BlackMarbleMetroNightLights';
    this.blackMarblePoints.frustumCulled = false;
    this.group.add(this.blackMarblePoints);
  }

  private createCityHaloReticle(
    scope: DisposableScope,
    colorHex: string,
    radius: number,
    emissiveBoost: number
  ): THREE.Group {
    const g = new THREE.Group();
    const outerGeo = scope.trackGeometry(new THREE.RingGeometry(radius * 0.84, radius, 32));
    outerGeo.rotateX(-Math.PI / 2);
    const outerMat = scope.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(colorHex).multiplyScalar(emissiveBoost),
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    g.add(new THREE.Mesh(outerGeo, outerMat));

    const innerGeo = scope.trackGeometry(new THREE.RingGeometry(radius * 0.42, radius * 0.50, 24));
    innerGeo.rotateX(-Math.PI / 2);
    const innerMat = scope.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color('#fff1cc').multiplyScalar(1.3),
        transparent: true,
        opacity: 0.75,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    g.add(new THREE.Mesh(innerGeo, innerMat));

    // 4 compass tick notches
    const tickGeo = scope.trackGeometry(new THREE.BoxGeometry(0.05, 0.02, radius * 0.34));
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      const tick = new THREE.Mesh(tickGeo, outerMat);
      tick.position.set(Math.sin(a) * radius * 1.15, 0.01, Math.cos(a) * radius * 1.15);
      tick.rotation.y = a;
      g.add(tick);
    }
    return g;
  }

  // ==========================================================================
  // 5. Migrating "U.S. Mean Center of Population" Brass Astrolabe & Trail
  // ==========================================================================

  private buildPopCenterAstrolabe(scope: DisposableScope, kits: SceneKits): void {
    const brassMat = kits.materials.createBrassMaterial(scope);
    const glowMat = kits.materials.createEmissiveMaterial('#ffe59e', 2.4, scope, false);

    // A. Luminous 900-mile golden trail through all 24 Census points (1790 MD -> 2020 MO)
    const trailPts: THREE.Vector3[] = [];
    this.popDecadeCoords = [];
    for (const pt of US_MEAN_POP_CENTER) {
      const [x, z] = latLonToAtlasXZ(pt.lat, pt.lon);
      const y = Math.max(WATER_Y + 0.05, sampleUSReliefHeightAtXZ(x, z, RELIEF_HEIGHT_SCALE)) + 0.16;
      trailPts.push(new THREE.Vector3(x, y, z));
      this.popDecadeCoords.push({ year: pt.year, x, y, z });
    }
    // Gentle 2026 continuation point
    const p2026 = interpolatePopCenter(2026);
    const [x26, z26] = latLonToAtlasXZ(p2026.lat, p2026.lon);
    trailPts.push(
      new THREE.Vector3(x26, sampleUSReliefHeightAtXZ(x26, z26, RELIEF_HEIGHT_SCALE) + 0.16, z26)
    );

    const trailCurve = new THREE.CatmullRomCurve3(trailPts, false, 'centripetal', 0.5);
    const trailGeo = scope.trackGeometry(
      sanitizeGeometryNormals(new THREE.TubeGeometry(trailCurve, 128, 0.072, 8, false))
    );

    // Precompute exact arc-length parameter u for every Census decade so the golden trail
    // terminates with sub-millimeter precision directly beneath the spinning brass astrolabe
    const cumArc: number[] = [0];
    for (let i = 1; i < trailPts.length; i++) {
      cumArc.push(cumArc[i - 1] + trailPts[i].distanceTo(trailPts[i - 1]));
    }
    const totalArc = Math.max(1e-4, cumArc[cumArc.length - 1]);
    this.popTrailYearU = US_MEAN_POP_CENTER.map((pt, i) => ({
      year: pt.year,
      u: cumArc[i] / totalArc,
    }));
    this.popTrailYearU.push({ year: 2026, u: 1.0 });

    this.popTrailUniforms = {
      uProgress: { value: 0.0 },
      uTime: { value: 0.0 },
      uOpacity: { value: 0.85 },
    };

    const trailMat = scope.trackMaterial(
      new THREE.ShaderMaterial({
        uniforms: this.popTrailUniforms,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uProgress;
          uniform float uTime;
          uniform float uOpacity;
          varying vec2 vUv;
          void main() {
            if (vUv.x > uProgress + 0.008) discard;
            float tip = smoothstep(uProgress - 0.08, uProgress, vUv.x);
            float pulse = 0.78 + 0.22 * sin(vUv.x * 26.0 - uTime * 3.2);
            vec3 col = mix(vec3(1.15, 0.82, 0.34), vec3(1.85, 1.62, 1.05), tip) * pulse;
            float alpha = smoothstep(0.0, 0.04, vUv.x) * uOpacity;
            gl_FragColor = vec4(col, alpha);
          }
        `,
      })
    );
    const trailMesh = new THREE.Mesh(trailGeo, trailMat);
    trailMesh.name = 'MeanPopCenterTrail';
    this.group.add(trailMesh);

    // Decade brass beads along the 900-mile trail
    const beadGeo = scope.trackGeometry(new THREE.SphereGeometry(0.085, 10, 8));
    this.popDecadeBeads = new THREE.InstancedMesh(beadGeo, glowMat, this.popDecadeCoords.length);
    this.popDecadeBeads.name = 'MeanPopDecadeBeads';
    this.popDecadeBeads.frustumCulled = false;
    this.popDecadeBeads.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.popDecadeBeads);

    // B. Spinning Miniature Brass Astrolabe Sculpture
    this.popAstrolabeGroup = new THREE.Group();
    this.popAstrolabeGroup.name = 'MeanPopCenterAstrolabe';

    // Delicate vertical golden plumb needle touching the terrain
    const plumbGeo = scope.trackGeometry(new THREE.CylinderGeometry(0.022, 0.012, 0.88, 6));
    const plumb = new THREE.Mesh(plumbGeo, brassMat);
    plumb.position.y = 0.44;
    this.popAstrolabeGroup.add(plumb);

    // Pulsing ground target crosshair ring
    const groundRingGeo = scope.trackGeometry(new THREE.RingGeometry(0.28, 0.42, 28));
    groundRingGeo.rotateX(-Math.PI / 2);
    const groundRingMat = scope.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color('#ffdf92').multiplyScalar(1.5),
        transparent: true,
        opacity: 0.86,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.popGroundRing = new THREE.Mesh(groundRingGeo, groundRingMat);
    this.popGroundRing.position.y = 0.05;
    this.popAstrolabeGroup.add(this.popGroundRing);

    // Outer brass equatorial gimbal ring
    const outerGimbalGeo = scope.trackGeometry(new THREE.TorusGeometry(0.42, 0.042, 10, 32));
    this.popOuterGimbal = new THREE.Mesh(outerGimbalGeo, brassMat);
    this.popOuterGimbal.position.y = 0.92;
    this.popOuterGimbal.castShadow = true;
    this.popAstrolabeGroup.add(this.popOuterGimbal);

    // Inner ecliptic meridian ring
    const innerGimbalGeo = scope.trackGeometry(new THREE.TorusGeometry(0.30, 0.032, 10, 28));
    this.popInnerGimbal = new THREE.Mesh(innerGimbalGeo, brassMat);
    this.popInnerGimbal.position.y = 0.92;
    this.popAstrolabeGroup.add(this.popInnerGimbal);

    // 4 miniature cardinal brass finials on the outer gimbal
    const spikeGeo = scope.trackGeometry(new THREE.ConeGeometry(0.045, 0.18, 6));
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      const spike = new THREE.Mesh(spikeGeo, brassMat);
      spike.position.set(Math.cos(a) * 0.48, Math.sin(a) * 0.48, 0);
      spike.rotation.z = a - Math.PI / 2;
      this.popOuterGimbal.add(spike);
    }

    // Glowing incandescent champagne astrolabe heart
    const heartGeo = scope.trackGeometry(new THREE.OctahedronGeometry(0.145, 0));
    const heart = new THREE.Mesh(heartGeo, glowMat);
    heart.position.y = 0.92;
    this.popAstrolabeGroup.add(heart);

    this.group.add(this.popAstrolabeGroup);
  }

  // ==========================================================================
  // 6. 13 Chronological 3D National Arteries + Promontory Golden Spike Burst
  // ==========================================================================

  private buildNationalArteries(scope: DisposableScope, kits: SceneKits): void {
    const arteriesGroup = new THREE.Group();
    arteriesGroup.name = 'USNationalArteries';

    const tubeVert = /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `;

    const tubeFrag = /* glsl */ `
      uniform vec3 uColor;
      uniform float uGrowProgress;
      uniform float uTime;
      uniform float uOpacity;
      uniform float uGlowBoost;
      uniform float uPulseFreq;
      uniform float uPulseSpeed;
      uniform float uPhase;
      varying vec2 vUv;

      void main() {
        if (uGrowProgress <= 0.002 || vUv.x > uGrowProgress) discard;
        float leadEdge = smoothstep(uGrowProgress - 0.08, uGrowProgress, vUv.x);
        float pulseA = pow(max(0.5 + 0.5 * sin(vUv.x * uPulseFreq - uTime * uPulseSpeed + uPhase), 0.0001), 5.0);
        float pulseB = pow(max(0.5 + 0.5 * sin(vUv.x * uPulseFreq * 0.45 - uTime * uPulseSpeed * 0.65 - uPhase), 0.0001), 4.0);
        float core = 0.65 + 0.35 * sin(vUv.y * 3.14159265);

        vec3 baseCol = uColor * (0.78 + pulseA * 1.15 + pulseB * 0.48) * uGlowBoost * core;
        vec3 tipCol = mix(uColor, vec3(1.0, 0.96, 0.82), 0.7) * 2.1 * uGlowBoost;
        vec3 col = mix(baseCol, tipCol, leadEdge * (1.0 - smoothstep(0.95, 1.0, uGrowProgress)));

        float tailFade = smoothstep(0.0, 0.03, vUv.x);
        float alpha = clamp(uOpacity * (0.68 + pulseA * 0.32) * tailFade, 0.0, 1.0);
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `;

    this.arteries = US_ARTERIES.map((def, idx) => {
      const isAirSpace = def.type === 'air_space';
      const yOff = def.type === 'sea' ? 0.05 : isAirSpace ? 0.16 : 0.095;
      const arcLift = isAirSpace ? 3.2 : 0.0;
      const pts = buildTerrainSplinePoints(def.waypointsLatLon, yOff, arcLift);
      const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.45);
      const radius =
        def.id === 'transcontinental_railroad' || def.id === 'us_route_66'
          ? 0.095
          : isAirSpace
            ? 0.068
            : def.type === 'canal'
              ? 0.082
              : 0.072;
      const segs = Math.max(48, Math.min(180, pts.length * 2));
      const geo = scope.trackGeometry(
        sanitizeGeometryNormals(new THREE.TubeGeometry(curve, segs, radius, 6, false))
      );

      const uniforms: Record<string, THREE.IUniform> = {
        uColor: { value: new THREE.Color(def.colorHex) },
        uGrowProgress: { value: 0.0 },
        uTime: { value: 0.0 },
        uOpacity: { value: 0.0 },
        uGlowBoost: { value: 1.0 },
        uPulseFreq: { value: isAirSpace ? 18.0 : def.type === 'rail' ? 28.0 : 22.0 },
        uPulseSpeed: { value: isAirSpace ? 4.4 : def.type === 'rail' ? 3.6 : 2.6 },
        uPhase: { value: idx * 1.37 },
      };

      const mat = scope.trackMaterial(
        new THREE.ShaderMaterial({
          uniforms,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          vertexShader: tubeVert,
          fragmentShader: tubeFrag,
        })
      );

      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = `Artery_${def.id}`;
      arteriesGroup.add(mesh);
      return { def, mesh, uniforms };
    });

    this.group.add(arteriesGroup);

    // Promontory Summit Golden Spike Burst (May 10, 1869 — 41.6186°N, -112.5475°W)
    const [gx, gz] = latLonToAtlasXZ(41.6186, -112.5475);
    const gy = sampleUSReliefHeightAtXZ(gx, gz, RELIEF_HEIGHT_SCALE);
    this.goldenSpikeGroup = new THREE.Group();
    this.goldenSpikeGroup.name = 'PromontoryGoldenSpikeBurst';
    this.goldenSpikeGroup.position.set(gx, gy, gz);

    const spikeGeo = scope.trackGeometry(new THREE.ConeGeometry(0.11, 0.58, 6));
    spikeGeo.rotateX(Math.PI); // Tapered golden spike driven into the Rockies
    const spikeMat = kits.materials.createEmissiveMaterial('#ffd86b', 2.6, scope, false);
    const spikeMesh = new THREE.Mesh(spikeGeo, spikeMat);
    spikeMesh.position.y = 0.32;
    this.goldenSpikeGroup.add(spikeMesh);

    const ringGeo = scope.trackGeometry(new THREE.RingGeometry(0.24, 0.42, 32));
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = scope.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color('#ffe080').multiplyScalar(1.8),
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.goldenSpikeRing = new THREE.Mesh(ringGeo, ringMat);
    this.goldenSpikeRing.position.y = 0.08;
    this.goldenSpikeGroup.add(this.goldenSpikeRing);

    const sparkCount = 48;
    const sparkPos = new Float32Array(sparkCount * 3);
    this.goldenSpikeSeeds = new Float32Array(sparkCount * 3);
    for (let i = 0; i < sparkCount; i++) {
      const angle = (i / sparkCount) * Math.PI * 2 + (i % 5) * 0.23;
      const speed = 0.55 + ((i * 37) % 100) / 100;
      const phase = ((i * 53) % 100) / 100;
      this.goldenSpikeSeeds[i * 3] = angle;
      this.goldenSpikeSeeds[i * 3 + 1] = speed;
      this.goldenSpikeSeeds[i * 3 + 2] = phase;
    }
    const sparkGeo = scope.trackGeometry(new THREE.BufferGeometry());
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
    this.goldenSpikeMat = scope.trackMaterial(
      new THREE.PointsMaterial({
        color: '#ffe08a',
        map: kits.textures.getSparkleTexture(),
        size: 0.46,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.goldenSpikePoints = new THREE.Points(sparkGeo, this.goldenSpikeMat);
    this.goldenSpikeGroup.add(this.goldenSpikePoints);
    this.goldenSpikeGroup.visible = false;
    this.group.add(this.goldenSpikeGroup);

    // Signature Cape Canaveral Ascending Orbital Space Trajectory (1961–2026)
    const [cx, cz] = latLonToAtlasXZ(28.524, -80.651);
    const cy = sampleUSReliefHeightAtXZ(cx, cz, RELIEF_HEIGHT_SCALE);
    this.orbitalCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(cx, cy + 0.35, cz),
      new THREE.Vector3(cx + 2.2, cy + 3.4, cz - 1.1),
      new THREE.Vector3(cx + 5.6, cy + 6.4, cz - 2.8),
      new THREE.Vector3(cx + 9.4, cy + 8.6, cz - 4.4),
    ]);
    const orbGeo = scope.trackGeometry(
      sanitizeGeometryNormals(new THREE.TubeGeometry(this.orbitalCurve, 64, 0.062, 6, false))
    );
    this.orbitalArcUniforms = {
      uColor: { value: new THREE.Color('#8ee0ff') },
      uGrowProgress: { value: 0.0 },
      uTime: { value: 0.0 },
      uOpacity: { value: 0.0 },
      uGlowBoost: { value: 1.55 },
      uPulseFreq: { value: 16.0 },
      uPulseSpeed: { value: 5.0 },
      uPhase: { value: 0.0 },
    };
    const orbMat = scope.trackMaterial(
      new THREE.ShaderMaterial({
        uniforms: this.orbitalArcUniforms,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: tubeVert,
        fragmentShader: tubeFrag,
      })
    );
    this.orbitalArcMesh = new THREE.Mesh(orbGeo, orbMat);
    this.orbitalArcMesh.name = 'CapeCanaveralOrbitalArc';
    this.group.add(this.orbitalArcMesh);

    const craftGeo = scope.trackGeometry(new THREE.OctahedronGeometry(0.14, 0));
    const craftMat = kits.materials.createEmissiveMaterial('#fff0c2', 3.0, scope, false);
    this.orbitalCraftMesh = new THREE.Mesh(craftGeo, craftMat);
    this.orbitalCraftMesh.visible = false;
    this.group.add(this.orbitalCraftMesh);
  }

  // ==========================================================================
  // 7. 6 Animated Historical Migration Flow Streams
  // ==========================================================================

  private buildMigrationFlows(scope: DisposableScope, kits: SceneKits): void {
    const migGroup = new THREE.Group();
    migGroup.name = 'USMigrationFlows';

    const streamVert = /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `;
    const streamFrag = /* glsl */ `
      uniform vec3 uColor;
      uniform float uTime;
      uniform float uOpacity;
      uniform float uActiveWindow;
      varying vec2 vUv;
      void main() {
        if (uOpacity < 0.01) discard;
        float wave1 = pow(max(0.5 + 0.5 * sin(vUv.x * 24.0 - uTime * 3.8), 0.0001), 4.0);
        float wave2 = pow(max(0.5 + 0.5 * sin(vUv.x * 11.0 - uTime * 2.1 + 1.5), 0.0001), 3.0);
        float ends = smoothstep(0.0, 0.08, vUv.x) * smoothstep(1.0, 0.90, vUv.x);
        vec3 col = uColor * (0.7 + wave1 * 1.35 + wave2 * 0.55) * (0.75 + uActiveWindow * 0.85);
        float alpha = uOpacity * ends * (0.45 + 0.55 * wave1);
        gl_FragColor = vec4(col, alpha);
      }
    `;

    const sparkleTex = kits.textures.getSparkleTexture();

    this.migrations = MIGRATION_FLOWS.map((def) => {
      const pts = buildTerrainSplinePoints(def.waypointsLatLon, 0.24, 1.65);
      const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.5);
      const tubeGeo = scope.trackGeometry(
        sanitizeGeometryNormals(new THREE.TubeGeometry(curve, 96, 0.075, 6, false))
      );

      const tubeUniforms: Record<string, THREE.IUniform> = {
        uColor: { value: new THREE.Color(def.colorHex) },
        uTime: { value: 0.0 },
        uOpacity: { value: 0.0 },
        uActiveWindow: { value: 0.0 },
      };
      const tubeMat = scope.trackMaterial(
        new THREE.ShaderMaterial({
          uniforms: tubeUniforms,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          vertexShader: streamVert,
          fragmentShader: streamFrag,
        })
      );
      const tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
      tubeMesh.visible = false;
      migGroup.add(tubeMesh);

      // Animated flowing droplet particles streaming along the migration corridor
      const pCount = 26;
      const particlePositions = new Float32Array(pCount * 3);
      const particleSeeds = new Float32Array(pCount * 2);
      for (let i = 0; i < pCount; i++) {
        particleSeeds[i * 2] = i / pCount;
        particleSeeds[i * 2 + 1] = 0.14 + ((i * 29) % 10) * 0.012;
      }
      const pGeo = scope.trackGeometry(new THREE.BufferGeometry());
      pGeo.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3));
      const pMat = scope.trackMaterial(
        new THREE.PointsMaterial({
          color: new THREE.Color(def.colorHex).multiplyScalar(1.4),
          map: sparkleTex,
          size: 0.52,
          transparent: true,
          opacity: 0.0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      const particles = new THREE.Points(pGeo, pMat);
      particles.visible = false;
      migGroup.add(particles);

      return {
        def,
        curve,
        tubeMesh,
        tubeUniforms,
        particles,
        particlePositions,
        particleSeeds,
        particleUniforms: { uMat: { value: pMat } },
      };
    });

    this.group.add(migGroup);
  }

  // ==========================================================================
  // 8. Economy / Energy / Innovation Cluster Nodes & 18 Milestone Brass Pins
  // ==========================================================================

  private buildClusterLayer(
    scope: DisposableScope,
    _kits: SceneKits,
    clusters: LensClusterNode[]
  ): ClusterLayerRuntime {
    const count = clusters.length;
    const coords = clusters.map((c) => {
      const [x, z] = latLonToAtlasXZ(c.lat, c.lon);
      const y = Math.max(WATER_Y + 0.05, sampleUSReliefHeightAtXZ(x, z, RELIEF_HEIGHT_SCALE));
      return { x, y, z, color: new THREE.Color(c.colorHex) };
    });

    const pillarGeo = scope.trackGeometry(new THREE.CylinderGeometry(0.055, 0.14, 1.0, 8));
    pillarGeo.translate(0, 0.5, 0);
    const pillarMat = scope.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        emissive: new THREE.Color('#ffffff'),
        emissiveIntensity: 1.45,
        roughness: 0.25,
        metalness: 0.2,
        transparent: true,
        opacity: 0.0,
      })
    );
    const pillars = new THREE.InstancedMesh(pillarGeo, pillarMat, count);
    pillars.frustumCulled = false;
    pillars.visible = false;
    pillars.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const ringGeo = scope.trackGeometry(new THREE.RingGeometry(0.68, 0.88, 32));
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = scope.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const rings = new THREE.InstancedMesh(ringGeo, ringMat, count);
    rings.frustumCulled = false;
    rings.visible = false;
    rings.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    for (let i = 0; i < count; i++) {
      this.dummy.position.set(coords[i].x, -20, coords[i].z);
      this.dummy.scale.set(0.01, 0.01, 0.01);
      this.dummy.updateMatrix();
      pillars.setMatrixAt(i, this.dummy.matrix);
      pillars.setColorAt(i, coords[i].color);
      rings.setMatrixAt(i, this.dummy.matrix);
      rings.setColorAt(i, coords[i].color);
    }
    pillars.instanceMatrix.needsUpdate = true;
    rings.instanceMatrix.needsUpdate = true;
    if (pillars.instanceColor) pillars.instanceColor.needsUpdate = true;
    if (rings.instanceColor) rings.instanceColor.needsUpdate = true;

    this.group.add(pillars, rings);
    return { clusters, coords, pillars, rings, pillarMat, ringMat };
  }

  private buildInnovationLinks(scope: DisposableScope): void {
    const byId = new Map(INNOVATION_CLUSTERS.map((c) => [c.id, c]));
    this.innovationLinks = [];
    for (const [idA, idB] of INNOVATION_LINKS) {
      const a = byId.get(idA);
      const b = byId.get(idB);
      if (!a || !b) continue;
      const [ax, az] = latLonToAtlasXZ(a.lat, a.lon);
      const [bx, bz] = latLonToAtlasXZ(b.lat, b.lon);
      const ay = sampleUSReliefHeightAtXZ(ax, az, RELIEF_HEIGHT_SCALE) + 0.32;
      const by = sampleUSReliefHeightAtXZ(bx, bz, RELIEF_HEIGHT_SCALE) + 0.32;
      const dist = Math.hypot(bx - ax, bz - az);
      const mx = (ax + bx) * 0.5;
      const mz = (az + bz) * 0.5;
      const my = Math.max(ay, by, sampleUSReliefHeightAtXZ(mx, mz, RELIEF_HEIGHT_SCALE)) + Math.min(2.8, dist * 0.16 + 0.6);

      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(ax, ay, az),
        new THREE.Vector3(mx, my, mz),
        new THREE.Vector3(bx, by, bz),
      ]);
      const geo = scope.trackGeometry(
        sanitizeGeometryNormals(new THREE.TubeGeometry(curve, 28, 0.036, 5, false))
      );
      const material = scope.trackMaterial(
        new THREE.MeshBasicMaterial({
          color: new THREE.Color('#9ecbff').multiplyScalar(1.35),
          transparent: true,
          opacity: 0.0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      const mesh = new THREE.Mesh(geo, material);
      mesh.visible = false;
      this.group.add(mesh);
      this.innovationLinks.push({
        mesh,
        startYear: Math.max(a.startYear, b.startYear),
        material,
      });
    }
  }

  private buildMilestonePins(scope: DisposableScope, kits: SceneKits): void {
    this.milestonesRoot = new THREE.Group();
    this.milestonesRoot.name = 'USTurningPointPins';
    this.milestonesRoot.visible = false;

    const brassMat = kits.materials.createBrassMaterial(scope);
    const stemGeo = scope.trackGeometry(new THREE.CylinderGeometry(0.025, 0.055, 1.15, 8));
    stemGeo.translate(0, 0.575, 0);
    const collarGeo = scope.trackGeometry(new THREE.CylinderGeometry(0.14, 0.20, 0.10, 10));
    collarGeo.translate(0, 0.05, 0);
    const headGeo = scope.trackGeometry(new THREE.OctahedronGeometry(0.18, 0));
    const ringGeo = scope.trackGeometry(new THREE.RingGeometry(0.32, 0.48, 28));
    ringGeo.rotateX(-Math.PI / 2);

    this.milestonePins = US_TURNING_POINTS.map((def) => {
      const [x, z] = latLonToAtlasXZ(def.lat, def.lon);
      const y = Math.max(WATER_Y + 0.05, sampleUSReliefHeightAtXZ(x, z, RELIEF_HEIGHT_SCALE));

      const g = new THREE.Group();
      g.position.set(x, y, z);

      const collar = new THREE.Mesh(collarGeo, brassMat);
      g.add(collar);

      const stem = new THREE.Mesh(stemGeo, brassMat);
      stem.castShadow = true;
      g.add(stem);

      const catColor = new THREE.Color(TURNING_POINT_COLORS[def.category]);
      const headMat = scope.trackMaterial(
        new THREE.MeshStandardMaterial({
          color: catColor,
          emissive: catColor,
          emissiveIntensity: 1.8,
          roughness: 0.22,
          metalness: 0.35,
        })
      );
      const head = new THREE.Mesh(headGeo, headMat);
      head.position.y = 1.24;
      g.add(head);

      const ringMat = scope.trackMaterial(
        new THREE.MeshBasicMaterial({
          color: catColor.clone().multiplyScalar(1.4),
          transparent: true,
          opacity: 0.78,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.y = 0.06;
      g.add(ring);

      this.milestonesRoot.add(g);
      return { def, x, y, z, group: g, ring, headMat, ringMat };
    });

    this.group.add(this.milestonesRoot);
  }

  // ==========================================================================
  // 9. 4 Sculpted Mini-Diorama Flagship Beacons (NYC, DC, Western, Canaveral)
  // ==========================================================================

  private buildFlagshipBeacons(scope: DisposableScope, kits: SceneKits): void {
    const brassMat = kits.materials.createBrassMaterial(scope);
    const ivoryResin = kits.materials.createResinMaterial(
      { color: '#ede3cf', roughness: 0.74, metalness: 0.06, dryBrushStrength: 0.16 },
      scope
    );
    const marbleMat = kits.materials.createSurfaceMaterial(
      'marble',
      { color: '#f5efe2', roughness: 0.50, metalness: 0.05 },
      scope
    );
    const silverGlassMat = kits.materials.createResinMaterial(
      { color: '#b8d4ec', roughness: 0.22, metalness: 0.64, dryBrushStrength: 0.14 },
      scope
    );
    const copperMat = kits.materials.createSurfaceMaterial(
      'verdigris_copper',
      { color: '#78b8a4', roughness: 0.58, metalness: 0.28 },
      scope
    );
    const sandstoneMat = kits.materials.createSurfaceMaterial(
      'red_sandstone',
      { color: '#c8603a', roughness: 0.84, metalness: 0.02 },
      scope
    );
    const timberMat = kits.materials.createResinMaterial(
      { color: '#6b4226', roughness: 0.78, metalness: 0.06 },
      scope
    );
    const ironMat = kits.materials.createResinMaterial(
      { color: '#262932', roughness: 0.48, metalness: 0.66 },
      scope
    );
    const crimsonMat = kits.materials.createResinMaterial(
      { color: '#cc3e28', roughness: 0.54, metalness: 0.26 },
      scope
    );
    const sapphirePoolMat = scope.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: '#1b64ad',
        emissive: new THREE.Color('#0c386e'),
        emissiveIntensity: 0.65,
        roughness: 0.12,
        metalness: 0.55,
      })
    );
    const warmGlowMat = kits.materials.createEmissiveMaterial('#ffd67e', 2.35, scope, false);
    const rubyGlowMat = kits.materials.createEmissiveMaterial('#ff5e4d', 2.5, scope, false);
    const cyanGlowMat = kits.materials.createEmissiveMaterial('#7ce2ff', 2.25, scope, false);

    // Refined museum-jewelry brass plinth footprint (compact 0.56 outer radius so Philly/Baltimore/Boston spires stay 100% clear!)
    const pedestalOuterGeo = scope.trackGeometry(new THREE.CylinderGeometry(0.50, 0.58, 0.18, 28));
    const pedestalInnerGeo = scope.trackGeometry(new THREE.CylinderGeometry(0.43, 0.46, 0.10, 28));
    const bezelRingGeo = scope.trackGeometry(new THREE.TorusGeometry(0.54, 0.036, 10, 36));
    bezelRingGeo.rotateX(Math.PI / 2);
    const stemGeo = scope.trackGeometry(new THREE.CylinderGeometry(0.36, 0.42, 1.0, 16));
    stemGeo.translate(0, -0.5, 0);
    const pulseRingGeo = scope.trackGeometry(new THREE.RingGeometry(0.62, 0.74, 36));
    pulseRingGeo.rotateX(-Math.PI / 2);
    const hoverRingGeo = scope.trackGeometry(new THREE.RingGeometry(0.78, 0.88, 36));
    hoverRingGeo.rotateX(-Math.PI / 2);

    for (const mapId of FLAGSHIP_IDS) {
      const city = getFlagshipCity(mapId);
      const [rawX, rawZ] = latLonToAtlasXZ(city.lat, city.lon);
      const [offX, offZ] = FLAGSHIP_BEACON_OFFSETS[mapId];
      const x = rawX + offX;
      const z = rawZ + offZ;
      const baseY = Math.max(WATER_Y + 0.06, sampleUSReliefHeightAtXZ(x, z, RELIEF_HEIGHT_SCALE));

      const root = new THREE.Group();
      root.name = `FlagshipBeacon_${mapId}`;
      root.position.set(x, baseY, z);

      // Crisp warm brass expanding beacon halo anchored at terrain level
      const pulseMat = scope.trackMaterial(
        new THREE.MeshBasicMaterial({
          color: new THREE.Color('#ffd37a').multiplyScalar(1.55),
          transparent: true,
          opacity: 0.68,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      const pulseRing = new THREE.Mesh(pulseRingGeo, pulseMat);
      pulseRing.position.y = 0.06;
      root.add(pulseRing);

      // Crisp hover reticle ring
      const hoverMat = scope.trackMaterial(
        new THREE.MeshBasicMaterial({
          color: new THREE.Color('#fff1c6').multiplyScalar(1.95),
          transparent: true,
          opacity: 0.0,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      const hoverRing = new THREE.Mesh(hoverRingGeo, hoverMat);
      hoverRing.position.y = 0.09;
      root.add(hoverRing);

      // Mechanical stage-lift group (rises smoothly during Dove dives!)
      const liftGroup = new THREE.Group();
      root.add(liftGroup);

      // Telescoping fluted brass pedestal revealed under the stage as it lifts
      const telescopingStem = new THREE.Mesh(stemGeo, brassMat);
      telescopingStem.scale.y = 0.01;
      telescopingStem.visible = false;
      liftGroup.add(telescopingStem);

      // Ornate stepped brushed-brass plinth + warm luminous halo torus
      const pedOuter = new THREE.Mesh(pedestalOuterGeo, brassMat);
      pedOuter.position.y = 0.09;
      pedOuter.castShadow = true;
      pedOuter.receiveShadow = true;
      liftGroup.add(pedOuter);

      const pedInner = new THREE.Mesh(pedestalInnerGeo, ironMat);
      pedInner.position.y = 0.19;
      liftGroup.add(pedInner);

      const bezel = new THREE.Mesh(bezelRingGeo, warmGlowMat);
      bezel.position.y = 0.21;
      liftGroup.add(bezel);

      // Sculpted landmark micro-diorama silhouette sitting at y = 0.24
      const mini = new THREE.Group();
      mini.position.y = 0.24;
      liftGroup.add(mini);

      let lighthouseBeam: THREE.Mesh | undefined;
      let rocketFlame: THREE.Mesh | undefined;

      if (mapId === 'nyc') {
        // Refined Miniature NYC: Iconic chamfered One World Trade Center + companion Art Deco tower + Lady Liberty w/ torch
        const wtcBase = new THREE.Mesh(scope.trackGeometry(new THREE.BoxGeometry(0.24, 0.22, 0.24)), silverGlassMat);
        wtcBase.position.set(-0.08, 0.11, -0.05);
        wtcBase.castShadow = true;
        mini.add(wtcBase);

        // Chamfered 8-sided tapered One WTC glass-silver prism shaft
        const wtcShaft = new THREE.Mesh(
          scope.trackGeometry(new THREE.CylinderGeometry(0.105, 0.155, 0.96, 8)),
          silverGlassMat
        );
        wtcShaft.position.set(-0.08, 0.68, -0.05);
        wtcShaft.rotation.y = Math.PI / 8;
        wtcShaft.castShadow = true;
        mini.add(wtcShaft);

        // Luminous glass-parapet observation crown + brass communication ring
        const wtcCrown = new THREE.Mesh(
          scope.trackGeometry(new THREE.CylinderGeometry(0.10, 0.105, 0.075, 8)),
          warmGlowMat
        );
        wtcCrown.position.set(-0.08, 1.19, -0.05);
        mini.add(wtcCrown);

        const wtcCommRing = new THREE.Mesh(scope.trackGeometry(new THREE.TorusGeometry(0.068, 0.014, 6, 16)), brassMat);
        wtcCommRing.rotation.x = Math.PI / 2;
        wtcCommRing.position.set(-0.08, 1.25, -0.05);
        mini.add(wtcCommRing);

        // Slender One WTC spire needle + aviation beacon tip
        const wtcSpire = new THREE.Mesh(scope.trackGeometry(new THREE.ConeGeometry(0.022, 0.42, 6)), marbleMat);
        wtcSpire.position.set(-0.08, 1.44, -0.05);
        mini.add(wtcSpire);

        const wtcTip = new THREE.Mesh(scope.trackGeometry(new THREE.SphereGeometry(0.026, 8, 8)), rubyGlowMat);
        wtcTip.position.set(-0.08, 1.66, -0.05);
        mini.add(wtcTip);

        // Companion Lower Manhattan setback Art Deco towers
        const flank1 = new THREE.Mesh(scope.trackGeometry(new THREE.BoxGeometry(0.16, 0.54, 0.16)), ivoryResin);
        flank1.position.set(-0.27, 0.27, 0.08);
        flank1.castShadow = true;
        mini.add(flank1);

        const flank2 = new THREE.Mesh(scope.trackGeometry(new THREE.BoxGeometry(0.15, 0.68, 0.15)), ivoryResin);
        flank2.position.set(0.14, 0.34, -0.17);
        flank2.castShadow = true;
        mini.add(flank2);

        const flank2Cap = new THREE.Mesh(scope.trackGeometry(new THREE.ConeGeometry(0.075, 0.18, 4)), brassMat);
        flank2Cap.position.set(0.14, 0.77, -0.17);
        flank2Cap.rotation.y = Math.PI / 4;
        mini.add(flank2Cap);

        // Miniature Verdigris-Copper Statue of Liberty on stepped Star-Fort plinth w/ glowing golden torch
        const fortBase = new THREE.Mesh(scope.trackGeometry(new THREE.CylinderGeometry(0.12, 0.14, 0.10, 6)), marbleMat);
        fortBase.position.set(0.22, 0.05, 0.20);
        mini.add(fortBase);

        const pedLib = new THREE.Mesh(scope.trackGeometry(new THREE.BoxGeometry(0.11, 0.16, 0.11)), ivoryResin);
        pedLib.position.set(0.22, 0.18, 0.20);
        mini.add(pedLib);

        const bodyLib = new THREE.Mesh(scope.trackGeometry(new THREE.ConeGeometry(0.068, 0.36, 8)), copperMat);
        bodyLib.position.set(0.22, 0.44, 0.20);
        mini.add(bodyLib);

        const armLib = new THREE.Mesh(scope.trackGeometry(new THREE.CylinderGeometry(0.014, 0.018, 0.16, 6)), copperMat);
        armLib.position.set(0.25, 0.60, 0.20);
        armLib.rotation.z = -0.22;
        mini.add(armLib);

        const torch = new THREE.Mesh(scope.trackGeometry(new THREE.SphereGeometry(0.044, 10, 8)), warmGlowMat);
        torch.position.set(0.265, 0.70, 0.20);
        mini.add(torch);
      } else if (mapId === 'dc') {
        // Refined Miniature Washington Mall: U.S. Capitol Ribbed Dome + Sapphire Reflecting Pool + Washington Monument Obelisk
        const plinth = new THREE.Mesh(scope.trackGeometry(new THREE.BoxGeometry(0.62, 0.16, 0.25)), marbleMat);
        plinth.position.set(-0.08, 0.08, -0.10);
        plinth.castShadow = true;
        mini.add(plinth);

        const cornice = new THREE.Mesh(scope.trackGeometry(new THREE.BoxGeometry(0.65, 0.032, 0.28)), brassMat);
        cornice.position.set(-0.08, 0.17, -0.10);
        mini.add(cornice);

        const drum = new THREE.Mesh(scope.trackGeometry(new THREE.CylinderGeometry(0.16, 0.185, 0.22, 16)), marbleMat);
        drum.position.set(-0.08, 0.28, -0.10);
        mini.add(drum);

        const dome = new THREE.Mesh(
          scope.trackGeometry(new THREE.SphereGeometry(0.165, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.55)),
          marbleMat
        );
        dome.position.set(-0.08, 0.38, -0.10);
        dome.castShadow = true;
        mini.add(dome);

        // Delicate brass architectural dome ribs
        const ribGeo = scope.trackGeometry(new THREE.TorusGeometry(0.166, 0.009, 5, 16, Math.PI));
        for (let r = 0; r < 3; r++) {
          const rib = new THREE.Mesh(ribGeo, brassMat);
          rib.position.set(-0.08, 0.38, -0.10);
          rib.rotation.y = (r * Math.PI) / 3;
          mini.add(rib);
        }

        const tholos = new THREE.Mesh(scope.trackGeometry(new THREE.CylinderGeometry(0.042, 0.050, 0.13, 10)), warmGlowMat);
        tholos.position.set(-0.08, 0.59, -0.10);
        mini.add(tholos);

        const finial = new THREE.Mesh(scope.trackGeometry(new THREE.ConeGeometry(0.025, 0.09, 6)), brassMat);
        finial.position.set(-0.08, 0.70, -0.10);
        mini.add(finial);

        // Inlaid miniature sapphire Reflecting Pool stretching toward the Obelisk
        const pool = new THREE.Mesh(scope.trackGeometry(new THREE.BoxGeometry(0.30, 0.018, 0.075)), sapphirePoolMat);
        pool.position.set(0.06, 0.015, 0.15);
        pool.rotation.y = -0.35;
        mini.add(pool);

        // Slender Washington Monument Marble Obelisk needle + warm-gold pyramidion
        const obelisk = new THREE.Mesh(scope.trackGeometry(new THREE.CylinderGeometry(0.026, 0.062, 1.05, 4)), marbleMat);
        obelisk.position.set(0.24, 0.525, 0.18);
        obelisk.rotation.y = Math.PI / 4;
        obelisk.castShadow = true;
        mini.add(obelisk);

        const pyramidion = new THREE.Mesh(scope.trackGeometry(new THREE.ConeGeometry(0.038, 0.12, 4)), warmGlowMat);
        pyramidion.position.set(0.24, 1.11, 0.18);
        pyramidion.rotation.y = Math.PI / 4;
        mini.add(pyramidion);
      } else if (mapId === 'western') {
        // Refined Miniature Western Crossing: Layered Red-Rock Mesa Butte + Timber Steam Trestle + 1882 Locomotive + Route 66 Neon
        const mesaBase = new THREE.Mesh(scope.trackGeometry(new THREE.CylinderGeometry(0.22, 0.30, 0.24, 7)), sandstoneMat);
        mesaBase.position.set(-0.19, 0.12, -0.12);
        mesaBase.castShadow = true;
        mini.add(mesaBase);

        const mesaCap = new THREE.Mesh(scope.trackGeometry(new THREE.CylinderGeometry(0.16, 0.20, 0.26, 7)), sandstoneMat);
        mesaCap.position.set(-0.19, 0.36, -0.12);
        mesaCap.castShadow = true;
        mini.add(mesaCap);

        const archGeo = scope.trackGeometry(new THREE.TorusGeometry(0.22, 0.068, 8, 16, Math.PI));
        const arch = new THREE.Mesh(archGeo, sandstoneMat);
        arch.position.set(0.12, 0.04, -0.18);
        arch.rotation.y = 0.28;
        arch.scale.set(1.0, 1.25, 0.82);
        arch.castShadow = true;
        mini.add(arch);

        // Multi-bent Timber & Brass Steam Trestle Bridge spanning the canyon floor
        const trestleDeck = new THREE.Mesh(scope.trackGeometry(new THREE.BoxGeometry(0.68, 0.036, 0.11)), brassMat);
        trestleDeck.position.set(0.04, 0.18, 0.17);
        trestleDeck.rotation.y = -0.22;
        mini.add(trestleDeck);

        const bentGeo = scope.trackGeometry(new THREE.BoxGeometry(0.032, 0.18, 0.10));
        for (let b = -2; b <= 2; b++) {
          const offset = b * 0.145;
          const bent = new THREE.Mesh(bentGeo, timberMat);
          bent.position.set(
            0.04 + Math.cos(-0.22) * offset,
            0.09,
            0.17 - Math.sin(-0.22) * offset
          );
          bent.rotation.y = -0.22;
          mini.add(bent);
        }

        // Classic 1882 Steam Locomotive perched cleanly atop the timber trestle
        const boiler = new THREE.Mesh(scope.trackGeometry(new THREE.CylinderGeometry(0.056, 0.056, 0.30, 10)), ironMat);
        boiler.rotation.z = Math.PI / 2;
        boiler.rotation.y = -0.22;
        boiler.position.set(0.07, 0.265, 0.17);
        mini.add(boiler);

        const cab = new THREE.Mesh(scope.trackGeometry(new THREE.BoxGeometry(0.115, 0.15, 0.115)), crimsonMat);
        cab.position.set(-0.08, 0.285, 0.135);
        cab.rotation.y = -0.22;
        mini.add(cab);

        const funnel = new THREE.Mesh(scope.trackGeometry(new THREE.ConeGeometry(0.042, 0.11, 8)), brassMat);
        funnel.rotation.x = Math.PI;
        funnel.position.set(0.16, 0.355, 0.19);
        mini.add(funnel);

        const headlamp = new THREE.Mesh(scope.trackGeometry(new THREE.SphereGeometry(0.034, 8, 8)), warmGlowMat);
        headlamp.position.set(0.23, 0.275, 0.205);
        mini.add(headlamp);

        // Tiny glowing Route 66 turquoise neon road sign beside the arch
        const neonPost = new THREE.Mesh(scope.trackGeometry(new THREE.CylinderGeometry(0.012, 0.012, 0.34, 6)), ironMat);
        neonPost.position.set(0.28, 0.17, -0.04);
        mini.add(neonPost);

        const neonSign = new THREE.Mesh(scope.trackGeometry(new THREE.BoxGeometry(0.13, 0.11, 0.032)), cyanGlowMat);
        neonSign.position.set(0.28, 0.36, -0.04);
        mini.add(neonSign);
      } else {
        // Refined Miniature Cape Canaveral: 1868 Striped Lighthouse w/ rotating beam + Saturn V Rocket + Crimson LC-39A Gantry
        const lhTex = createStripedLighthouseTexture(scope);
        const lhMat = scope.trackMaterial(
          new THREE.MeshStandardMaterial({
            map: lhTex,
            roughness: 0.56,
            metalness: 0.20,
          })
        );
        const lighthouse = new THREE.Mesh(
          scope.trackGeometry(new THREE.CylinderGeometry(0.052, 0.108, 0.72, 14)),
          lhMat
        );
        lighthouse.position.set(-0.21, 0.36, 0.13);
        lighthouse.castShadow = true;
        mini.add(lighthouse);

        const lhGallery = new THREE.Mesh(scope.trackGeometry(new THREE.TorusGeometry(0.068, 0.012, 6, 14)), brassMat);
        lhGallery.rotation.x = Math.PI / 2;
        lhGallery.position.set(-0.21, 0.72, 0.13);
        mini.add(lhGallery);

        const lantern = new THREE.Mesh(scope.trackGeometry(new THREE.SphereGeometry(0.056, 10, 8)), warmGlowMat);
        lantern.position.set(-0.21, 0.77, 0.13);
        mini.add(lantern);

        const lhRoof = new THREE.Mesh(scope.trackGeometry(new THREE.ConeGeometry(0.056, 0.09, 10)), ironMat);
        lhRoof.position.set(-0.21, 0.85, 0.13);
        mini.add(lhRoof);

        // Rotating translucent golden Fresnel lighthouse sweep beam
        const beamGeo = scope.trackGeometry(new THREE.ConeGeometry(0.19, 1.15, 12, 1, true));
        beamGeo.rotateZ(-Math.PI / 2);
        beamGeo.translate(0.58, 0, 0);
        const beamMat = scope.trackMaterial(
          new THREE.MeshBasicMaterial({
            color: '#ffe08a',
            transparent: true,
            opacity: 0.36,
            side: THREE.DoubleSide,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        );
        lighthouseBeam = new THREE.Mesh(beamGeo, beamMat);
        lighthouseBeam.position.set(-0.21, 0.77, 0.13);
        mini.add(lighthouseBeam);

        // Crimson Launch Umbilical Tower (LC-39A) + horizontal crew access swing arm
        const gantry = new THREE.Mesh(scope.trackGeometry(new THREE.BoxGeometry(0.12, 1.06, 0.12)), crimsonMat);
        gantry.position.set(0.04, 0.53, -0.12);
        gantry.castShadow = true;
        mini.add(gantry);

        const swingArm = new THREE.Mesh(scope.trackGeometry(new THREE.BoxGeometry(0.16, 0.025, 0.03)), crimsonMat);
        swingArm.position.set(0.12, 0.84, -0.09);
        mini.add(swingArm);

        // Multi-stage Saturn V Moon Rocket (S-IC w/ tail fins, roll-pattern interstage, tapered S-IVB + Launch Escape Tower!)
        const saturnLower = new THREE.Mesh(
          scope.trackGeometry(new THREE.CylinderGeometry(0.064, 0.072, 0.52, 12)),
          marbleMat
        );
        saturnLower.position.set(0.20, 0.36, -0.06);
        saturnLower.castShadow = true;
        mini.add(saturnLower);

        const rocketBand = new THREE.Mesh(
          scope.trackGeometry(new THREE.CylinderGeometry(0.067, 0.069, 0.14, 12)),
          ironMat
        );
        rocketBand.position.set(0.20, 0.42, -0.06);
        mini.add(rocketBand);

        const saturnUpper = new THREE.Mesh(
          scope.trackGeometry(new THREE.CylinderGeometry(0.044, 0.064, 0.46, 12)),
          marbleMat
        );
        saturnUpper.position.set(0.20, 0.84, -0.06);
        saturnUpper.castShadow = true;
        mini.add(saturnUpper);

        const csmCone = new THREE.Mesh(scope.trackGeometry(new THREE.ConeGeometry(0.044, 0.18, 12)), ivoryResin);
        csmCone.position.set(0.20, 1.16, -0.06);
        mini.add(csmCone);

        const lesTower = new THREE.Mesh(scope.trackGeometry(new THREE.CylinderGeometry(0.008, 0.012, 0.16, 6)), marbleMat);
        lesTower.position.set(0.20, 1.32, -0.06);
        mini.add(lesTower);

        // 4 tiny Saturn V stabilizer fins
        const finGeo = scope.trackGeometry(new THREE.BoxGeometry(0.09, 0.08, 0.016));
        for (let f = 0; f < 2; f++) {
          const fin = new THREE.Mesh(finGeo, ironMat);
          fin.position.set(0.20, 0.16, -0.06);
          fin.rotation.y = (f * Math.PI) / 2;
          mini.add(fin);
        }

        const flameGeo = scope.trackGeometry(new THREE.ConeGeometry(0.082, 0.28, 10));
        flameGeo.rotateX(Math.PI);
        rocketFlame = new THREE.Mesh(flameGeo, warmGlowMat);
        rocketFlame.position.set(0.20, 0.11, -0.06);
        mini.add(rocketFlame);
      }

      this.group.add(root);
      this.beacons.set(mapId, {
        mapId,
        cityId: city.id,
        x,
        z,
        baseY,
        root,
        liftGroup,
        telescopingStem,
        pulseRing,
        hoverRing,
        lighthouseBeam,
        rocketFlame,
        currentLift: 0,
        targetLift: 0,
      });
    }
  }

  // ==========================================================================
  // Dynamic Heatfield DataTexture Bakes (<0.25ms on CPU when year moves)
  // ==========================================================================

  private bakePopulationHeat(year: number): void {
    const data = this.popHeatTex.image.data as Uint8Array;
    const accumR = new Float32Array(HEAT_W * HEAT_H);
    const accumG = new Float32Array(HEAT_W * HEAT_H);
    const accumB = new Float32Array(HEAT_W * HEAT_H);
    const accumA = new Float32Array(HEAT_W * HEAT_H);

    for (const c of this.cities) {
      const pop = interpolateCityPopulation(c.record, year);
      if (pop <= 0) continue;
      const strength = clamp01(Math.pow(Math.log10(Math.max(1000, pop) / 500) / 4.25, 1.4));
      const [u, v] = atlasXZToUV(c.x, c.z);
      const cx = u * (HEAT_W - 1);
      const cy = v * (HEAT_H - 1);
      const rad = 2.6 + strength * 4.4;
      const inv2Sig2 = 1.0 / (2.0 * (rad * 0.46) * (rad * 0.46));

      const x0 = Math.max(0, Math.floor(cx - rad));
      const x1 = Math.min(HEAT_W - 1, Math.ceil(cx + rad));
      const y0 = Math.max(0, Math.floor(cy - rad));
      const y1 = Math.min(HEAT_H - 1, Math.ceil(cy + rad));

      // Warm amber -> champagne heat color
      const cr = 1.0;
      const cg = lerp(0.56, 0.86, strength);
      const cb = lerp(0.18, 0.45, strength);

      for (let py = y0; py <= y1; py++) {
        const dy = py - cy;
        for (let px = x0; px <= x1; px++) {
          const dx = px - cx;
          const g = Math.exp(-(dx * dx + dy * dy) * inv2Sig2) * strength * 0.92;
          const idx = py * HEAT_W + px;
          accumR[idx] += cr * g;
          accumG[idx] += cg * g;
          accumB[idx] += cb * g;
          accumA[idx] += g;
        }
      }
    }

    for (let i = 0; i < HEAT_W * HEAT_H; i++) {
      const a = accumA[i];
      const p = i * 4;
      if (a > 0.001) {
        const inv = 1 / a;
        data[p] = Math.min(255, Math.round(clamp01(accumR[i] * inv) * 255));
        data[p + 1] = Math.min(255, Math.round(clamp01(accumG[i] * inv) * 255));
        data[p + 2] = Math.min(255, Math.round(clamp01(accumB[i] * inv) * 255));
        data[p + 3] = Math.min(255, Math.round(clamp01(1 - Math.exp(-a * 1.45)) * 255));
      } else {
        data[p] = data[p + 1] = data[p + 2] = data[p + 3] = 0;
      }
    }
    this.popHeatTex.needsUpdate = true;
  }

  /**
   * Computes historical American electrification multiplier (1776..2026):
   * 1776-1840 candle/whale-oil embers -> 1840-1885 gaslamp cores ->
   * 1885-1945 AC grid & streetlights -> 1945-2026 NASA Black Marble suburban sprawl!
   */
  private computeEraElectrification(year: number): {
    brightnessMult: number;
    sprawlMult: number;
    colorTemp: number;
  } {
    const gasEra = smoothstep(1820, 1882, year);
    const elecEra = smoothstep(1882, 1948, year);
    const suburbanEra = smoothstep(1945, 2005, year);
    return {
      brightnessMult: 0.24 + gasEra * 0.20 + elecEra * 0.38 + suburbanEra * 0.22,
      sprawlMult: 0.20 + gasEra * 0.16 + elecEra * 0.34 + suburbanEra * 0.30,
      colorTemp: clamp01(gasEra * 0.22 + elecEra * 0.42 + suburbanEra * 0.36),
    };
  }

  /**
   * Updates the 64x1 GPU city-state DataTexture (<0.01ms CPU) driving all ~2,800 Black Marble nodes.
   */
  private updateBlackMarbleCityState(year: number): void {
    const data = this.cityStateTex.image.data as Uint8Array;
    const era = this.computeEraElectrification(year);
    const maxLog = Math.log10(9_000_000 / 800);

    for (const c of this.cities) {
      const pop = interpolateCityPopulation(c.record, year);
      const p = c.index * 4;
      if (pop <= 0) {
        data[p] = data[p + 1] = data[p + 2] = 0;
        data[p + 3] = 255;
        continue;
      }
      const popNorm = clamp01(Math.log10(Math.max(800, pop) / 800) / maxLog);
      const act = clamp01((0.20 + Math.pow(popNorm, 1.08) * 0.88) * era.brightnessMult);
      const reach = clamp01((0.16 + Math.pow(popNorm, 0.86) * 0.88) * era.sprawlMult);

      data[p] = Math.round(act * 255);
      data[p + 1] = Math.round(reach * 255);
      data[p + 2] = Math.round(era.colorTemp * 255);
      data[p + 3] = 255;
    }
    this.cityStateTex.needsUpdate = true;
  }

  /**
   * Bakes crisp 192x120 NASA Black Marble metropolitan glow & megalopolis corridor radiance
   * strictly masked to U.S. land (`nightLandMask`), rebaked only when scrubbed year shifts >= 0.55 yrs.
   */
  private bakeNightLightTexture(year: number): void {
    const data = this.nightLightTex.image.data as Uint8Array;
    const total = NIGHT_W * NIGHT_H;
    const accum = new Float32Array(total);
    const accumTemp = new Float32Array(total);
    const era = this.computeEraElectrification(year);
    const maxLog = Math.log10(9_000_000 / 800);

    const splatGlow = (wx: number, wz: number, radWorld: number, amp: number, tempVal: number) => {
      const [u, v] = atlasXZToUV(wx, wz);
      const cx = u * (NIGHT_W - 1);
      const cy = v * (NIGHT_H - 1);
      const radPxX = (radWorld / (US_ATLAS_X_MAX - US_ATLAS_X_MIN)) * NIGHT_W;
      const radPxY = (radWorld / (US_ATLAS_Z_MAX - US_ATLAS_Z_MIN)) * NIGHT_H;
      const rx = Math.max(1.5, radPxX);
      const ry = Math.max(1.5, radPxY);
      const inv2Rx2 = 1.0 / (2.0 * (rx * 0.44) * (rx * 0.44));
      const inv2Ry2 = 1.0 / (2.0 * (ry * 0.44) * (ry * 0.44));

      const x0 = Math.max(0, Math.floor(cx - rx * 1.45));
      const x1 = Math.min(NIGHT_W - 1, Math.ceil(cx + rx * 1.45));
      const y0 = Math.max(0, Math.floor(cy - ry * 1.45));
      const y1 = Math.min(NIGHT_H - 1, Math.ceil(cy + ry * 1.45));

      for (let py = y0; py <= y1; py++) {
        const dy = py - cy;
        const dyTerm = dy * dy * inv2Ry2;
        const rowOff = py * NIGHT_W;
        for (let px = x0; px <= x1; px++) {
          const idx = rowOff + px;
          if (this.nightLandMask[idx] === 0) continue;
          const dx = px - cx;
          const g = Math.exp(-(dx * dx * inv2Rx2 + dyTerm)) * amp;
          accum[idx] += g;
          accumTemp[idx] += g * tempVal;
        }
      }
    };

    // 1. All 34 real Census cities: bright metropolitan core + softer suburban sprawl halo
    const cityStrength = new Float32Array(this.cities.length);
    for (const c of this.cities) {
      const pop = interpolateCityPopulation(c.record, year);
      if (pop <= 0) continue;
      const popNorm = clamp01(Math.log10(Math.max(800, pop) / 800) / maxLog);
      const s = Math.pow(popNorm, 1.15) * era.brightnessMult;
      cityStrength[c.index] = s;
      // Tight bright urban core
      splatGlow(c.x, c.z, 0.55 + popNorm * 0.72 * era.sprawlMult, s * 0.92, clamp01(era.colorTemp + 0.25));
      // Broader suburban scatter envelope
      splatGlow(c.x, c.z, 1.05 + popNorm * 1.85 * era.sprawlMult, s * 0.36, era.colorTemp * 0.82);
    }

    // 2. Inter-city megalopolis corridor ribbons glowing warmly together as corridors electrify
    for (const corr of MEGALOPOLIS_CORRIDORS) {
      const corrEra = smoothstep(corr.startYear - 8, corr.peakYear, year);
      if (corrEra <= 0.02) continue;
      const cA = this.cityById.get(corr.cityA);
      const cB = this.cityById.get(corr.cityB);
      if (!cA || !cB) continue;
      const pairAmp = Math.sqrt(cityStrength[cA.index] * cityStrength[cB.index]) * corrEra;
      if (pairAmp <= 0.02) continue;

      const ptsXZ = corr.pointsLatLon.map(([lat, lon]) => latLonToAtlasXZ(lat, lon));
      for (let i = 0; i < ptsXZ.length - 1; i++) {
        const [x0, z0] = ptsXZ[i];
        const [x1, z1] = ptsXZ[i + 1];
        const segLen = Math.hypot(x1 - x0, z1 - z0);
        const steps = Math.max(2, Math.ceil(segLen / 0.65));
        for (let st = 0; st <= steps; st++) {
          const f = st / steps;
          splatGlow(
            lerp(x0, x1, f),
            lerp(z0, z1, f),
            0.55 + corr.width * 1.35 * era.sprawlMult,
            pairAmp * 0.28,
            era.colorTemp * 0.75
          );
        }
      }
    }

    for (let i = 0; i < total; i++) {
      const p = i * 4;
      const a = accum[i];
      if (a > 0.002 && this.nightLandMask[i] === 1) {
        const compressed = clamp01(1.0 - Math.exp(-a * 1.45));
        const temp = clamp01(accumTemp[i] / a);
        data[p] = 255;
        data[p + 1] = Math.round(temp * 255);
        data[p + 2] = Math.round(clamp01(a * 0.55) * 255);
        data[p + 3] = Math.round(compressed * 255);
      } else {
        data[p] = data[p + 1] = data[p + 2] = data[p + 3] = 0;
      }
    }
    this.nightLightTex.needsUpdate = true;
  }

  private evaluateBlackMarbleLights(
    year: number,
    wallTime: number,
    lighting: LightingState,
    wRelief: number,
    wTerr: number,
    wPop: number,
    wDark: number
  ): void {
    this.updateBlackMarbleCityState(year);

    const lensGain =
      wRelief * 0.88 +
      wTerr * 0.26 +
      wPop * 1.24 +
      wDark * 0.62;
    const nightVis = smoothstep(0.16, 0.46, lighting.nightFactor);

    this.blackMarbleUniforms.uTime.value = wallTime;
    this.blackMarbleUniforms.uGlobalOpacity.value = clamp01(lensGain);
    this.blackMarbleUniforms.uNightVis.value = 0.14 + 0.86 * nightVis;
    this.reliefUniforms.uNightLightGain.value = 0.84;
  }

  private bakeClusterHeat(
    tex: THREE.DataTexture,
    clusters: LensClusterNode[],
    year: number
  ): void {
    const data = tex.image.data as Uint8Array;
    const accumR = new Float32Array(HEAT_W * HEAT_H);
    const accumG = new Float32Array(HEAT_W * HEAT_H);
    const accumB = new Float32Array(HEAT_W * HEAT_H);
    const accumA = new Float32Array(HEAT_W * HEAT_H);

    for (const node of clusters) {
      const active = this.computeClusterActivity(node, year);
      if (active <= 0.01) continue;
      const [wx, wz] = latLonToAtlasXZ(node.lat, node.lon);
      const [u, v] = atlasXZToUV(wx, wz);
      const cx = u * (HEAT_W - 1);
      const cy = v * (HEAT_H - 1);
      const rad = Math.max(0.5, (node.radius / (US_ATLAS_X_MAX - US_ATLAS_X_MIN)) * HEAT_W * 1.65);
      const inv2Sig2 = 1.0 / (2.0 * (rad * 0.48) * (rad * 0.48));

      this.tmpColor.set(node.colorHex);
      const cr = this.tmpColor.r;
      const cg = this.tmpColor.g;
      const cb = this.tmpColor.b;
      const amp = active * node.intensity;

      const x0 = Math.max(0, Math.floor(cx - rad * 1.3));
      const x1 = Math.min(HEAT_W - 1, Math.ceil(cx + rad * 1.3));
      const y0 = Math.max(0, Math.floor(cy - rad * 1.3));
      const y1 = Math.min(HEAT_H - 1, Math.ceil(cy + rad * 1.3));

      for (let py = y0; py <= y1; py++) {
        const dy = py - cy;
        for (let px = x0; px <= x1; px++) {
          const dx = px - cx;
          const g = Math.exp(-(dx * dx + dy * dy) * inv2Sig2) * amp;
          const idx = py * HEAT_W + px;
          accumR[idx] += cr * g;
          accumG[idx] += cg * g;
          accumB[idx] += cb * g;
          accumA[idx] += g;
        }
      }
    }

    for (let i = 0; i < HEAT_W * HEAT_H; i++) {
      const a = accumA[i];
      const p = i * 4;
      if (a > 0.001) {
        const inv = 1 / a;
        data[p] = Math.min(255, Math.round(clamp01(accumR[i] * inv) * 255));
        data[p + 1] = Math.min(255, Math.round(clamp01(accumG[i] * inv) * 255));
        data[p + 2] = Math.min(255, Math.round(clamp01(accumB[i] * inv) * 255));
        data[p + 3] = Math.min(255, Math.round(clamp01(1 - Math.exp(-a * 1.55)) * 255));
      } else {
        data[p] = data[p + 1] = data[p + 2] = data[p + 3] = 0;
      }
    }
    tex.needsUpdate = true;
  }

  private computeClusterActivity(node: LensClusterNode, year: number): number {
    const rise = smoothstep(node.startYear - 8, node.startYear + 8, year);
    if (rise <= 0.001) return 0;
    if (node.endYear === undefined) return rise;
    const fade = 1.0 - smoothstep(node.endYear - 12, node.endYear + 18, year) * 0.72;
    return rise * fade;
  }

  // ==========================================================================
  // Main Per-Frame Evaluation (`evaluate`)
  // ==========================================================================

  public evaluate(
    year: number,
    lensId: AtlasLensId,
    wallTime: number,
    dt: number,
    overrides: StudioOverrides
  ): void {
    if (!this.initialized) return;
    const clampedYear = Math.max(1776, Math.min(2026, year));
    this.lastYear = clampedYear;

    // 1. Smooth 0.4s 9-Lens Crossfade during continuous Atlas viewing; clean instant snap on first frame,
    //    deterministic capture (dt <= 0), or when returning from an off-screen micro-diorama stay (> 0.22s gap)
    //    so Atlas enters cross-dissolves already 100% on the destination lens with zero mid-transition pop!
    const targetIdx = LENS_INDEX[lensId] ?? 0;
    const reenteredFromMicro =
      this.lastEvalWallTime >= 0 && Math.abs(wallTime - this.lastEvalWallTime) > 0.22;
    if (this.firstEvaluate || dt <= 0 || reenteredFromMicro) {
      this.firstEvaluate = false;
      for (let i = 0; i < 9; i++) this.lensWeights[i] = i === targetIdx ? 1.0 : 0.0;
    } else {
      const alpha = 1.0 - Math.exp(-dt / 0.13); // ~95% in 0.40s
      let sum = 0;
      for (let i = 0; i < 9; i++) {
        const target = i === targetIdx ? 1.0 : 0.0;
        this.lensWeights[i] = lerp(this.lensWeights[i], target, alpha);
        if (this.lensWeights[i] < 0.0005 && target === 0) this.lensWeights[i] = 0;
        sum += this.lensWeights[i];
      }
      if (sum > 0.0001) {
        const inv = 1 / sum;
        for (let i = 0; i < 9; i++) this.lensWeights[i] *= inv;
      }
    }
    this.lastEvalWallTime = wallTime;
    this.lastLensId = lensId;

    const wRelief = this.lensWeights[0];
    const wTerr = this.lensWeights[1];
    const wPop = this.lensWeights[2];
    const wArt = this.lensWeights[3];
    const wMig = this.lensWeights[4];
    const wEcon = this.lensWeights[5];
    const wEner = this.lensWeights[6];
    const wInno = this.lensWeights[7];
    const wMile = this.lensWeights[8];
    const wDark = wPop + wArt + wMig + wEcon + wEner + wInno + wMile * 0.5;

    // 2. Rebake active heatfield & NASA Black Marble DataTextures only when scrubbed year moves >= 0.35 yrs
    if (Math.abs(clampedYear - this.lastNightBakeYear) >= 0.55) {
      this.bakeNightLightTexture(clampedYear);
      this.lastNightBakeYear = clampedYear;
    }
    if (wPop > 0.01 && Math.abs(clampedYear - this.lastPopBakeYear) >= 0.35) {
      this.bakePopulationHeat(clampedYear);
      this.lastPopBakeYear = clampedYear;
    }
    if (wEcon > 0.01 && Math.abs(clampedYear - this.lastEconBakeYear) >= 0.35) {
      this.bakeClusterHeat(this.econHeatTex, ECONOMY_CLUSTERS, clampedYear);
      this.lastEconBakeYear = clampedYear;
    }
    if (wEner > 0.01 && Math.abs(clampedYear - this.lastEnergyBakeYear) >= 0.35) {
      this.bakeClusterHeat(this.energyHeatTex, ENERGY_CLUSTERS, clampedYear);
      this.lastEnergyBakeYear = clampedYear;
    }
    if (wInno > 0.01 && Math.abs(clampedYear - this.lastInnoBakeYear) >= 0.35) {
      this.bakeClusterHeat(this.innoHeatTex, INNOVATION_CLUSTERS, clampedYear);
      this.lastInnoBakeYear = clampedYear;
    }

    // 3. Update Relief Terrain, Ocean, Rivers, Coastline & State Border Uniforms
    const lighting = this.getLightingState(clampedYear, lensId, overrides);
    this.reliefUniforms.uYear.value = clampedYear;
    (this.reliefUniforms.uLensA.value as THREE.Vector4).set(wRelief, wTerr, wPop, wArt);
    (this.reliefUniforms.uLensB.value as THREE.Vector4).set(wMig, wEcon, wEner, wInno);
    this.reliefUniforms.uLensC.value = wMile;

    this.oceanUniforms.uTime.value = wallTime;
    (this.oceanUniforms.uSunDir.value as THREE.Vector3).copy(lighting.sunDirection);
    (this.oceanUniforms.uSunColor.value as THREE.Color).copy(lighting.sunColor);
    this.oceanUniforms.uNightFactor.value = lighting.nightFactor;
    this.oceanUniforms.uDarkLens.value = wDark;

    this.riverUniforms.uTime.value = wallTime;
    this.riverUniforms.uOpacity.value = 0.65 * wRelief + 0.32 * wTerr + 0.45 * wArt + 0.16 * (1 - wRelief - wTerr - wArt);
    this.coastlineUniforms.uOpacity.value = 0.56 * wRelief + 0.72 * wTerr + 0.36 * wDark;

    this.borderUniforms.uYear.value = clampedYear;
    this.borderUniforms.uTime.value = wallTime;
    this.borderUniforms.uReliefWeight.value = wRelief + wMile * 0.55;
    this.borderUniforms.uTerrWeight.value = wTerr;
    this.borderUniforms.uDarkWeight.value = wDark;

    // 4. Update 34 Interactive Real-Census City Spires, Halos & NASA Black Marble Night-Light Web
    this.evaluateCitySpires(clampedYear, wallTime, wPop, wRelief, wDark);
    this.evaluateBlackMarbleLights(clampedYear, wallTime, lighting, wRelief, wTerr, wPop, wDark);

    // 5. Update Migrating U.S. Mean Center of Population Brass Astrolabe & Trail
    this.evaluatePopCenterAstrolabe(clampedYear, wallTime, wPop, wRelief, wTerr);

    // 6. Update 13 Chronological 3D Arteries + Promontory Golden Spike Burst + Orbital Arc
    this.evaluateArteries(clampedYear, wallTime, wArt, wRelief, wInno, wMile);

    // 7. Update 6 Animated Cross-Ocean & Continental Migration Flow Streams
    this.evaluateMigrationFlows(clampedYear, wallTime, wMig);

    // 8. Update Economy / Energy / Innovation 3D Cluster Layers & 18 Milestone Brass Pins
    this.evaluateClusterLayer(this.economyLayer, clampedYear, wallTime, wEcon);
    this.evaluateClusterLayer(this.energyLayer, clampedYear, wallTime, wEner);
    this.evaluateClusterLayer(this.innovationLayer, clampedYear, wallTime, wInno);
    this.evaluateInnovationLinks(clampedYear, wallTime, wInno);
    this.evaluateMilestonePins(clampedYear, wallTime, wMile);

    // 9. Update 4 Sculpted Flagship Beacons (Pulse, Hover, Mechanical Stage Lift)
    this.evaluateFlagshipBeacons(clampedYear, wallTime, dt);
  }

  private evaluateCitySpires(
    year: number,
    wallTime: number,
    wPop: number,
    wRelief: number,
    wDark: number
  ): void {
    const lensHeightMult = 0.72 + wPop * 0.92 + wRelief * 0.18;
    const lensGlowMult = 0.78 + wPop * 0.85 + wDark * 0.14;
    this.spireUniforms.uGlobalSpireGlow.value = lensGlowMult;
    this.spireUniforms.uTime.value = wallTime;

    const glowArr = this.cityGlowAttr.array as Float32Array;
    const maxLog = Math.log10(9_000_000 / 500);

    for (const c of this.cities) {
      const pop = interpolateCityPopulation(c.record, year);
      c.currentPop = pop;
      const isSelected = c.record.id === this.selectedCityId;
      const isHovered = c.record.id === this.hoveredCityId;

      if (pop <= 0) {
        c.currentHeight = 0;
        this.dummy.position.set(c.x, -20, c.z);
        this.dummy.scale.set(0.01, 0.01, 0.01);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.cityCollarInst.setMatrixAt(c.index, this.dummy.matrix);
        this.citySpireInst.setMatrixAt(c.index, this.dummy.matrix);
        glowArr[c.index] = 0;
        continue;
      }

      const norm = clamp01(Math.log10(Math.max(500, pop) / 500) / maxLog);
      const shaped = Math.pow(norm, 1.32);
      const isFlagship = Boolean(c.record.isFlagship);
      // Flagships have sculpted mini-diorama pedestals at their exact coords; keep their spire
      // tall in Population lens and neatly tucked in Relief so sculptures never get impaled!
      const flagshipAtten = isFlagship ? lerp(0.28, 0.92, wPop) : 1.0;

      const h = Math.max(
        0.01,
        (0.24 + shaped * 2.55) * lensHeightMult * flagshipAtten * (isSelected || isHovered ? 1.15 : 1.0)
      );
      const rScale = Math.max(0.01, (0.68 + shaped * 0.72) * (isFlagship ? lerp(0.42, 0.96, wPop) : 1.0));
      c.currentHeight = h;

      const fBeacon = c.record.flagshipMapId ? this.beacons.get(c.record.flagshipMapId) : undefined;
      const sx = fBeacon ? fBeacon.x : c.x;
      const sz = fBeacon ? fBeacon.z : c.z;
      const sy = fBeacon ? fBeacon.baseY : c.baseY;

      // Pedestal collar
      this.dummy.position.set(sx, sy, sz);
      this.dummy.rotation.set(0, c.index * 0.4, 0);
      this.dummy.scale.set(rScale, 1.0, rScale);
      this.dummy.updateMatrix();
      this.cityCollarInst.setMatrixAt(c.index, this.dummy.matrix);

      // Tapered HDR spire
      this.dummy.position.set(sx, sy + 0.06, sz);
      this.dummy.scale.set(rScale, h, rScale);
      this.dummy.updateMatrix();
      this.citySpireInst.setMatrixAt(c.index, this.dummy.matrix);

      glowArr[c.index] = (0.62 + shaped * 1.45) * (isSelected ? 1.55 : isHovered ? 1.35 : 1.0);
    }

    this.cityCollarInst.instanceMatrix.needsUpdate = true;
    this.citySpireInst.instanceMatrix.needsUpdate = true;
    this.cityGlowAttr.needsUpdate = true;

    // Update crisp brass hover/selected halo rings (aligned tightly outside the refined 0.58 flagship brass plinth)
    const selCity = this.selectedCityId ? this.cityById.get(this.selectedCityId) : undefined;
    if (selCity) {
      this.selectedCityHalo.visible = true;
      const selBeacon = selCity.record.flagshipMapId ? this.beacons.get(selCity.record.flagshipMapId) : undefined;
      const hx = selBeacon ? selBeacon.x : selCity.x;
      const hz = selBeacon ? selBeacon.z : selCity.z;
      const hy = selBeacon ? selBeacon.baseY : selCity.baseY;
      this.selectedCityHalo.position.set(hx, hy + 0.08, hz);
      this.selectedCityHalo.rotation.y = wallTime * 0.65;
      const baseScale = selCity.record.isFlagship ? 1.46 : 1.0;
      const pulse = baseScale * (1.0 + Math.sin(wallTime * 3.4) * 0.06);
      this.selectedCityHalo.scale.setScalar(pulse);
    } else {
      this.selectedCityHalo.visible = false;
    }

    const hovCity =
      this.hoveredCityId && this.hoveredCityId !== this.selectedCityId
        ? this.cityById.get(this.hoveredCityId)
        : undefined;
    if (hovCity) {
      this.hoveredCityHalo.visible = true;
      const hovBeacon = hovCity.record.flagshipMapId ? this.beacons.get(hovCity.record.flagshipMapId) : undefined;
      const hx = hovBeacon ? hovBeacon.x : hovCity.x;
      const hz = hovBeacon ? hovBeacon.z : hovCity.z;
      const hy = hovBeacon ? hovBeacon.baseY : hovCity.baseY;
      this.hoveredCityHalo.position.set(hx, hy + 0.09, hz);
      this.hoveredCityHalo.rotation.y = -wallTime * 0.9;
      this.hoveredCityHalo.scale.setScalar(hovCity.record.isFlagship ? 1.62 : 1.0);
    } else {
      this.hoveredCityHalo.visible = false;
    }
  }

  private samplePopTrailU(year: number): number {
    const pts = this.popTrailYearU;
    if (pts.length === 0 || year <= pts[0].year) return 0;
    const last = pts[pts.length - 1];
    if (year >= last.year) return last.u;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (year >= a.year && year <= b.year) {
        return lerp(a.u, b.u, (year - a.year) / Math.max(1e-4, b.year - a.year));
      }
    }
    return last.u;
  }

  private evaluatePopCenterAstrolabe(
    year: number,
    wallTime: number,
    wPop: number,
    wRelief: number,
    wTerr: number
  ): void {
    const center = interpolatePopCenter(year);
    const [cx, cz] = latLonToAtlasXZ(center.lat, center.lon);
    const cy = Math.max(WATER_Y + 0.05, sampleUSReliefHeightAtXZ(cx, cz, RELIEF_HEIGHT_SCALE));

    const emphasis = 0.55 + wPop * 0.85 + wRelief * 0.30 + wTerr * 0.25;
    this.popAstrolabeGroup.position.set(cx, cy + 0.04, cz);
    this.popAstrolabeGroup.scale.setScalar(emphasis * 0.92);
    this.popAstrolabeGroup.visible = emphasis > 0.2;

    this.popOuterGimbal.rotation.y = wallTime * 0.85;
    this.popOuterGimbal.rotation.x = Math.sin(wallTime * 0.6) * 0.25;
    this.popInnerGimbal.rotation.y = -wallTime * 1.25;
    this.popInnerGimbal.rotation.z = wallTime * 0.72;
    this.popGroundRing.scale.setScalar(1.0 + Math.sin(wallTime * 3.2) * 0.14);

    // Arc-length aligned trail progress terminates right beneath the brass astrolabe
    const trailProg = this.samplePopTrailU(year);
    this.popTrailUniforms.uProgress.value = trailProg;
    this.popTrailUniforms.uTime.value = wallTime;
    this.popTrailUniforms.uOpacity.value = clamp01(0.22 + wPop * 0.85 + wRelief * 0.35 + wTerr * 0.22);

    // Update decade beads along trail
    const beadScaleBase = 0.45 + wPop * 0.65 + wRelief * 0.25;
    for (let i = 0; i < this.popDecadeCoords.length; i++) {
      const d = this.popDecadeCoords[i];
      const show = year >= d.year && (i % 3 === 0 || i === this.popDecadeCoords.length - 1 || wPop > 0.25);
      this.dummy.position.set(d.x, show ? d.y : -20, d.z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.setScalar(show ? Math.max(0.01, beadScaleBase) : 0.01);
      this.dummy.updateMatrix();
      this.popDecadeBeads.setMatrixAt(i, this.dummy.matrix);
    }
    this.popDecadeBeads.instanceMatrix.needsUpdate = true;
  }

  private evaluateArteries(
    year: number,
    wallTime: number,
    wArt: number,
    wRelief: number,
    wInno: number,
    wMile: number
  ): void {
    const lensVis = clamp01(0.18 + wArt * 0.92 + wRelief * 0.48 + wMile * 0.28 + wInno * 0.18);
    const glowMult = 0.85 + wArt * 0.82 + wRelief * 0.22;

    for (const item of this.arteries) {
      const { def, mesh, uniforms } = item;
      const growSpan = def.type === 'sea' ? 10 : def.type === 'canal' ? 8 : def.type === 'rail' ? 11 : 12;

      let grow = 0;
      if (def.id === 'atlantic_maritime') {
        grow = lerp(0.76, 1.0, smoothstep(1776, 1792, year));
      } else {
        grow = smoothstep(def.startYear - 2.0, def.startYear + growSpan, year);
      }

      if (grow <= 0.002 || lensVis <= 0.02) {
        mesh.visible = false;
        uniforms.uGrowProgress.value = 0;
        continue;
      }

      mesh.visible = true;
      // Gently mellow bygone peak arteries into nostalgic golden traces while keeping current ones luminous
      let eraVitality = 1.0;
      if (def.peakYear && year > def.peakYear + 25 && def.peakYear < 2000) {
        eraVitality = lerp(1.0, 0.46, smoothstep(def.peakYear + 25, def.peakYear + 95, year));
      }
      if (def.type === 'air_space' && wInno > 0.2) {
        eraVitality = Math.max(eraVitality, 0.85 + wInno * 0.35);
      }

      uniforms.uGrowProgress.value = grow;
      uniforms.uTime.value = wallTime;
      uniforms.uOpacity.value = clamp01(lensVis * eraVitality);
      uniforms.uGlowBoost.value = glowMult * (0.78 + eraVitality * 0.35);
    }

    // Promontory Summit Golden Spike Spark Burst (1869 Transcontinental Railroad completion!)
    if (year >= 1867.5) {
      this.goldenSpikeGroup.visible = true;
      const burstWindow = Math.exp(-Math.pow((year - 1871.5) / 14.0, 2.0));
      const steadyGlow = 0.28 * (wArt + wMile * 0.8 + wRelief * 0.4);
      const strength = clamp01(Math.max(burstWindow * 1.15, steadyGlow));
      const scale = 0.65 + strength * 0.72;
      this.goldenSpikeGroup.scale.setScalar(scale);

      const ringPulse = 1.0 + ((wallTime * 0.85) % 1.0) * 2.4;
      this.goldenSpikeRing.scale.setScalar(ringPulse);
      (this.goldenSpikeRing.material as THREE.MeshBasicMaterial).opacity =
        (1.0 - ((wallTime * 0.85) % 1.0)) * strength * 0.9;

      // Animate golden sparks erupting upward in parabolic fountain
      const posAttr = this.goldenSpikePoints.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const count = arr.length / 3;
      for (let i = 0; i < count; i++) {
        const ang = this.goldenSpikeSeeds[i * 3];
        const spd = this.goldenSpikeSeeds[i * 3 + 1];
        const phase = this.goldenSpikeSeeds[i * 3 + 2];
        const life = (wallTime * (0.55 + spd * 0.45) + phase) % 1.0;
        const r = life * (0.85 + spd * 0.95);
        const y = life * (1.85 + spd * 0.8) - life * life * 1.45 + 0.15;
        arr[i * 3] = Math.cos(ang) * r;
        arr[i * 3 + 1] = Math.max(0.05, y);
        arr[i * 3 + 2] = Math.sin(ang) * r;
      }
      posAttr.needsUpdate = true;
      this.goldenSpikeMat.opacity = strength * 0.92;
    } else {
      this.goldenSpikeGroup.visible = false;
    }

    // Cape Canaveral High Parabolic Orbital Trajectory Arc (1961–2026)
    const orbGrow = smoothstep(1959, 1970, year);
    const orbVis = orbGrow * clamp01(0.28 + wArt * 0.9 + wInno * 0.85 + wRelief * 0.55);
    if (orbVis > 0.02) {
      this.orbitalArcMesh.visible = true;
      this.orbitalArcUniforms.uGrowProgress.value = orbGrow;
      this.orbitalArcUniforms.uTime.value = wallTime;
      this.orbitalArcUniforms.uOpacity.value = orbVis;

      const uCraft = (wallTime * 0.24) % 1.0;
      if (uCraft <= orbGrow) {
        this.orbitalCraftMesh.visible = true;
        this.orbitalCurve.getPointAt(uCraft, this.orbitalCraftMesh.position);
        this.orbitalCraftMesh.rotation.y = wallTime * 2.4;
      } else {
        this.orbitalCraftMesh.visible = false;
      }
    } else {
      this.orbitalArcMesh.visible = false;
      this.orbitalCraftMesh.visible = false;
    }
  }

  private evaluateMigrationFlows(year: number, wallTime: number, wMig: number): void {
    const show = wMig > 0.015;
    for (const m of this.migrations) {
      if (!show) {
        m.tubeMesh.visible = false;
        m.particles.visible = false;
        continue;
      }
      const started = smoothstep(m.def.startYear - 5, m.def.startYear + 6, year);
      if (started <= 0.01) {
        m.tubeMesh.visible = false;
        m.particles.visible = false;
        continue;
      }
      const inEra =
        started * (1.0 - smoothstep(m.def.endYear + 2, m.def.endYear + 35, year) * 0.65);

      m.tubeMesh.visible = true;
      m.particles.visible = true;
      m.tubeUniforms.uTime.value = wallTime;
      m.tubeUniforms.uActiveWindow.value = inEra;
      m.tubeUniforms.uOpacity.value = wMig * (0.28 + inEra * 0.72);

      // Stream glowing particles smoothly along migration curve
      const posAttr = m.particles.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const pCount = arr.length / 3;
      for (let i = 0; i < pCount; i++) {
        const seedOffset = m.particleSeeds[i * 2];
        const speed = m.particleSeeds[i * 2 + 1];
        const u = (wallTime * speed + seedOffset) % 1.0;
        m.curve.getPointAt(u, this.tmpVecA);
        arr[i * 3] = this.tmpVecA.x;
        arr[i * 3 + 1] = this.tmpVecA.y + 0.06;
        arr[i * 3 + 2] = this.tmpVecA.z;
      }
      posAttr.needsUpdate = true;
      const pMat = m.particleUniforms.uMat.value as THREE.PointsMaterial;
      pMat.opacity = wMig * (0.35 + inEra * 0.65);
    }
  }

  private evaluateClusterLayer(
    layer: ClusterLayerRuntime,
    year: number,
    wallTime: number,
    weight: number
  ): void {
    if (weight <= 0.015) {
      layer.pillars.visible = false;
      layer.rings.visible = false;
      return;
    }
    layer.pillars.visible = true;
    layer.rings.visible = true;
    layer.pillarMat.opacity = clamp01(weight * 0.92);
    layer.ringMat.opacity = clamp01(weight * 0.72);

    for (let i = 0; i < layer.clusters.length; i++) {
      const node = layer.clusters[i];
      const c = layer.coords[i];
      const act = this.computeClusterActivity(node, year);
      if (act <= 0.01) {
        this.dummy.position.set(c.x, -20, c.z);
        this.dummy.scale.setScalar(0.01);
        this.dummy.updateMatrix();
        layer.pillars.setMatrixAt(i, this.dummy.matrix);
        layer.rings.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      const pulse = 0.88 + 0.12 * Math.sin(wallTime * 2.8 + i * 1.1);
      const h = Math.max(0.01, (0.45 + act * node.intensity * 1.45) * weight * pulse);
      this.dummy.position.set(c.x, c.y + 0.04, c.z);
      this.dummy.rotation.set(0, wallTime * 0.5 + i, 0);
      this.dummy.scale.set(0.85 + act * 0.35, h, 0.85 + act * 0.35);
      this.dummy.updateMatrix();
      layer.pillars.setMatrixAt(i, this.dummy.matrix);

      const ringR = Math.max(
        0.01,
        (0.42 + node.radius * 0.16) * (0.88 + 0.18 * Math.sin(wallTime * 2.2 + i * 0.9)) * act * weight
      );
      this.dummy.position.set(c.x, c.y + 0.07, c.z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.set(ringR, 1.0, ringR);
      this.dummy.updateMatrix();
      layer.rings.setMatrixAt(i, this.dummy.matrix);
    }

    layer.pillars.instanceMatrix.needsUpdate = true;
    layer.rings.instanceMatrix.needsUpdate = true;
  }

  private evaluateInnovationLinks(year: number, wallTime: number, wInno: number): void {
    const show = wInno > 0.015;
    for (let i = 0; i < this.innovationLinks.length; i++) {
      const link = this.innovationLinks[i];
      if (!show) {
        link.mesh.visible = false;
        continue;
      }
      const act = smoothstep(link.startYear - 4, link.startYear + 8, year);
      if (act <= 0.01) {
        link.mesh.visible = false;
        continue;
      }
      link.mesh.visible = true;
      const shimmer = 0.72 + 0.28 * Math.sin(wallTime * 2.6 + i * 0.85);
      link.material.opacity = wInno * act * 0.52 * shimmer;
    }
  }

  private evaluateMilestonePins(year: number, wallTime: number, wMile: number): void {
    if (wMile <= 0.015) {
      this.milestonesRoot.visible = false;
      return;
    }
    this.milestonesRoot.visible = true;

    // Identify the most recently passed turning point to emphasize with a stronger golden beacon pulse
    let latestIdx = -1;
    let latestYear = -Infinity;
    for (let i = 0; i < this.milestonePins.length; i++) {
      const y = this.milestonePins[i].def.year;
      if (y <= year + 0.5 && y >= latestYear) {
        latestYear = y;
        latestIdx = i;
      }
    }

    for (let i = 0; i < this.milestonePins.length; i++) {
      const pin = this.milestonePins[i];
      const act = smoothstep(pin.def.year - 2.0, pin.def.year + 1.5, year);
      if (act <= 0.01) {
        pin.group.visible = false;
        continue;
      }
      pin.group.visible = true;
      const isLatest = i === latestIdx;
      const scale = Math.max(0.01, act * wMile * (isLatest ? 1.24 : 0.92));
      pin.group.scale.setScalar(scale);

      const wave = (wallTime * (isLatest ? 0.9 : 0.55) + i * 0.17) % 1.0;
      pin.ring.scale.setScalar(0.85 + wave * (isLatest ? 2.6 : 1.6));
      pin.ringMat.opacity = (1.0 - wave) * act * wMile * (isLatest ? 0.95 : 0.55);
      pin.headMat.emissiveIntensity = (isLatest ? 2.75 : 1.55) * (0.85 + 0.15 * Math.sin(wallTime * 3.4 + i));
    }
  }

  private evaluateFlagshipBeacons(year: number, wallTime: number, dt: number): void {
    const liftAlpha = dt <= 0 ? 1.0 : 1.0 - Math.exp(-dt / 0.12);

    for (const b of this.beacons.values()) {
      const isHovered = this.hoveredBeaconId === b.mapId;
      b.currentLift = lerp(b.currentLift, b.targetLift, liftAlpha);
      if (Math.abs(b.currentLift) < 0.001 && b.targetLift === 0) b.currentLift = 0;

      const liftY = b.currentLift * 1.35 + (isHovered ? 0.14 : 0.0);
      b.liftGroup.position.y = liftY;

      if (liftY > 0.03) {
        b.telescopingStem.visible = true;
        b.telescopingStem.scale.y = liftY + 0.18;
      } else {
        b.telescopingStem.visible = false;
      }

      // Gentle warm beacon ripple ring
      const phase = (wallTime * 0.55 + (b.x + 30) * 0.04) % 1.0;
      b.pulseRing.scale.setScalar(0.95 + phase * (isHovered ? 1.35 : 0.85));
      (b.pulseRing.material as THREE.MeshBasicMaterial).opacity =
        (1.0 - phase) * (isHovered ? 0.92 : 0.58);

      // Crisp hover reticle ring
      const hovMat = b.hoverRing.material as THREE.MeshBasicMaterial;
      hovMat.opacity = lerp(hovMat.opacity, isHovered ? 0.95 : 0.0, liftAlpha);
      b.hoverRing.rotation.z = wallTime * 0.7;

      // Cape Canaveral live rotating lighthouse beam & Saturn V rocket plume pulse
      if (b.lighthouseBeam) {
        b.lighthouseBeam.rotation.y = wallTime * 1.65;
      }
      if (b.rocketFlame) {
        const spaceAge = smoothstep(1948, 1962, year);
        b.rocketFlame.visible = spaceAge > 0.05;
        const safeAge = Math.max(0.01, spaceAge);
        const flicker = 0.82 + 0.26 * Math.sin(wallTime * 19.0);
        b.rocketFlame.scale.set(safeAge, safeAge * flicker, safeAge);
      }
    }
  }

  // ==========================================================================
  // Picking, World Queries, Artery Parabolic Flight Curve & Lighting
  // ==========================================================================

  public setCamera(camera: THREE.Camera): void {
    this.activeCamera = camera;
  }

  public setSelectedCity(cityId: string | null): void {
    this.selectedCityId = cityId;
  }

  public setHoveredCity(cityId: string | null): void {
    this.hoveredCityId = cityId;
  }

  public setHoveredBeacon(mapId: MicroMapId | null): void {
    this.hoveredBeaconId = mapId;
  }

  public setStageLift(mapId: MicroMapId | null, amount: number): void {
    const clamped = clamp01(amount);
    for (const b of this.beacons.values()) {
      b.targetLift = b.mapId === mapId ? clamped : 0;
    }
  }

  public pickBeacon(ndc: THREE.Vector2, camera?: THREE.Camera): MicroMapId | null {
    const cam = camera ?? this.activeCamera;
    if (!cam) return null;
    this.raycaster.setFromCamera(ndc, cam);
    const { origin, direction } = this.raycaster.ray;

    let bestMap: MicroMapId | null = null;
    let bestRayT = Infinity;

    for (const b of this.beacons.values()) {
      const liftY = b.currentLift * 1.35;
      this.tmpVecA.set(b.x, b.baseY + liftY, b.z);
      this.tmpVecB.set(b.x, b.baseY + liftY + 1.55, b.z);
      const { dist, rayT } = rayDistanceToSegment(origin, direction, this.tmpVecA, this.tmpVecB);
      if (dist <= 0.90 && rayT < bestRayT) {
        bestRayT = rayT;
        bestMap = b.mapId;
      }
    }
    return bestMap;
  }

  public pickCity(ndc: THREE.Vector2, camera?: THREE.Camera): string | null {
    const cam = camera ?? this.activeCamera;
    if (!cam) return null;
    this.raycaster.setFromCamera(ndc, cam);
    const { origin, direction } = this.raycaster.ray;

    let bestId: string | null = null;
    let bestRayT = Infinity;

    for (const c of this.cities) {
      if (c.currentPop <= 0 && this.lastYear < c.record.foundedYear) continue;
      const h = Math.max(0.35, c.currentHeight);
      const fBeacon = c.record.flagshipMapId ? this.beacons.get(c.record.flagshipMapId) : undefined;
      const cx = fBeacon ? fBeacon.x : c.x;
      const cz = fBeacon ? fBeacon.z : c.z;
      const cy = fBeacon ? fBeacon.baseY : c.baseY;
      this.tmpVecA.set(cx, cy, cz);
      this.tmpVecB.set(cx, cy + h + 0.25, cz);
      const { dist, rayT } = rayDistanceToSegment(origin, direction, this.tmpVecA, this.tmpVecB);
      const hitRadius = c.record.isFlagship ? 0.78 : 0.64;
      if (dist <= hitRadius && rayT < bestRayT) {
        bestRayT = rayT;
        bestId = c.record.id;
      }
    }
    return bestId;
  }

  public getCityWorldPos(cityId: string): THREE.Vector3 | null {
    const c = this.cityById.get(cityId);
    if (!c) return null;
    return new THREE.Vector3(c.x, c.baseY + Math.max(0.28, c.currentHeight * 0.75), c.z);
  }

  private resolveStaticMapBaseXZ(mapId: MapId): [number, number] {
    if (mapId === 'atlas') {
      return latLonToAtlasXZ(39.0, -96.5);
    }
    const b = this.beacons.get(mapId);
    if (b) {
      return [b.x, b.z];
    }
    const city = getFlagshipCity(mapId);
    const [rawX, rawZ] = latLonToAtlasXZ(city.lat, city.lon);
    const [dx, dz] = FLAGSHIP_BEACON_OFFSETS[mapId];
    return [rawX + dx, rawZ + dz];
  }

  public getBeaconWorldPos(mapId: MicroMapId): THREE.Vector3 {
    const b = this.beacons.get(mapId);
    if (!b) {
      const [x, z] = this.resolveStaticMapBaseXZ(mapId);
      return new THREE.Vector3(x, sampleUSReliefHeightAtXZ(x, z, RELIEF_HEIGHT_SCALE) + 0.65, z);
    }
    // Static pedestal anchor (excludes animated currentLift so camera targets never bounce vertically)
    return new THREE.Vector3(b.x, b.baseY + 0.65, b.z);
  }

  public getArteryFlightCurve(
    fromMapId: MapId,
    toMapId: MapId,
    _year: number
  ): THREE.CatmullRomCurve3 {
    // Pure, zero-zigzag, infinitely smooth parabolic arc directly between static base endpoints
    // (5 colinear-XZ points on a pure sin(u * PI) * arcPeak vertical arch — ZERO zigzag bends, ZERO SRTM spikes)
    const [startX, startZ] = this.resolveStaticMapBaseXZ(fromMapId);
    const [endX, endZ] = this.resolveStaticMapBaseXZ(toMapId);
    const baseY = 0.75;
    const span = Math.hypot(endX - startX, endZ - startZ);
    const arcPeak = THREE.MathUtils.clamp(span * 0.24 + 2.4, 3.6, 8.8);

    const pts: THREE.Vector3[] = [];
    for (let s = 0; s <= 4; s++) {
      const u = s / 4;
      const x = lerp(startX, endX, u);
      const z = span < 1e-4 ? startZ + (u - 0.5) * 0.02 : lerp(startZ, endZ, u);
      const y = baseY + Math.sin(u * Math.PI) * arcPeak;
      pts.push(new THREE.Vector3(x, y, z));
    }

    return new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.5);
  }

  public getAllCityWorldPositions(): Array<{
    cityId: string;
    name: BilingualText;
    worldPos: THREE.Vector3;
    isFlagship: boolean;
    flagshipMapId?: MicroMapId;
    population: number;
  }> {
    // Smoothly attenuate cartographic callout offsets as the camera zooms in close so labels
    // glide directly onto their spires during inspection while remaining 100% overlap-free at overview!
    const camDist = this.activeCamera ? this.activeCamera.position.length() : 44.5;
    const zoomSpread = smoothstep(14.0, 34.0, camDist);

    return this.cities.map((c) => {
      const beacon = c.record.flagshipMapId ? this.beacons.get(c.record.flagshipMapId) : undefined;
      const anchorX = beacon ? beacon.x : c.x;
      const anchorZ = beacon ? beacon.z : c.z;
      const topY = c.record.isFlagship
        ? (beacon ? beacon.baseY : c.baseY) + 1.55
        : c.baseY + Math.max(0.32, c.currentHeight + 0.35);

      const off = CITY_LABEL_OFFSETS[c.record.id];
      const wx = off ? anchorX + off[0] * zoomSpread : anchorX;
      const wy = off ? topY + off[1] * zoomSpread : topY;
      const wz = off ? anchorZ + off[2] * zoomSpread : anchorZ;

      return {
        cityId: c.record.id,
        name: c.record.name,
        worldPos: new THREE.Vector3(wx, wy, wz),
        isFlagship: Boolean(c.record.isFlagship),
        flagshipMapId: c.record.flagshipMapId,
        population: c.currentPop,
      };
    });
  }

  public getLightingState(
    year: number,
    lensId: AtlasLensId,
    overrides: StudioOverrides
  ): LightingState {
    const clampedYear = Math.max(1776, Math.min(2026, year));
    const isBrightLensId = lensId === 'relief' || lensId === 'territories';

    // Sync lighting smoothly with live 9-lens weights when continuously active on the Atlas,
    // while remaining 100% pure/exact for direct queries on any target lensId!
    const useLiveWeights = !this.firstEvaluate && this.lastLensId === lensId;
    const wRelief = useLiveWeights ? this.lensWeights[0] : lensId === 'relief' ? 1.0 : 0.0;
    const wBrightLens = useLiveWeights
      ? clamp01(this.lensWeights[0] + this.lensWeights[1])
      : isBrightLensId
        ? 1.0
        : 0.0;
    const wAnalytical = clamp01(1.0 - wBrightLens);

    // 2026 Finale (year >= 2020 on Relief lens): smooth ramp into luminous Golden Blue-Hour (nightFactor = 0.46)
    // so BOTH snow-capped Rockies/green valleys AND all 2,800 NASA Black Marble metro clusters shine gloriously!
    const wFinale = clamp01(wRelief * smoothstep(2010, 2020, clampedYear));
    const wDaylight = clamp01(wBrightLens - wFinale);

    // Classic Smithsonian raking W-SW gallery key light (~36 deg elevation) sculpting crisp
    // sunlit/shadow mountain contrast across Rockies, Sierra Nevada, Cascades & Appalachians
    const sunDirection = new THREE.Vector3(-0.62, 0.58, 0.53).normalize();

    // 1. Bright Crisp Museum Daylight (Relief 1776-2010 & Territories): nightFactor 0.14, sunIntensity 2.75, hemi 0.96
    // 2. Analytical Lenses (Arteries/Population/Economy/Milestones/Innovation/Energy/Migration): rich twilight-cobalt 0.42
    // 3. 2026 Finale (Relief >= 2020): luminous Golden Blue-Hour 0.46
    let nightFactor = wDaylight * 0.14 + wAnalytical * 0.42 + wFinale * 0.46;
    let sunIntensity = wDaylight * 2.75 + wAnalytical * 2.05 + wFinale * 2.18;

    const cDaySun = new THREE.Color('#fff1d4');
    const cAnaSun = new THREE.Color('#d8e6ff');
    const cFinSun = new THREE.Color('#ffcf96');
    let sunColor = new THREE.Color(
      cDaySun.r * wDaylight + cAnaSun.r * wAnalytical + cFinSun.r * wFinale,
      cDaySun.g * wDaylight + cAnaSun.g * wAnalytical + cFinSun.g * wFinale,
      cDaySun.b * wDaylight + cAnaSun.b * wAnalytical + cFinSun.b * wFinale
    );

    const mix3Col = (hexDay: string, hexAna: string, hexFin: string): THREE.Color => {
      const a = new THREE.Color(hexDay);
      const b = new THREE.Color(hexAna);
      const c = new THREE.Color(hexFin);
      return new THREE.Color(
        a.r * wDaylight + b.r * wAnalytical + c.r * wFinale,
        a.g * wDaylight + b.g * wAnalytical + c.g * wFinale,
        a.b * wDaylight + b.b * wAnalytical + c.b * wFinale
      );
    };

    let hemiSkyColor = mix3Col('#9ec4eb', '#6688b8', '#6888bc');
    let hemiGroundColor = mix3Col('#5d4a38', '#322922', '#3a2d22');
    let hemiIntensity = wDaylight * 0.96 + wAnalytical * 0.76 + wFinale * 0.78;
    let ambientColor = mix3Col('#4a5f7a', '#283c5c', '#2a3e5e');
    let ambientIntensity = wDaylight * 0.44 + wAnalytical * 0.36 + wFinale * 0.36;
    let skyTopColor = mix3Col('#142642', '#0a162c', '#0b1832');
    let skyHorizonColor = mix3Col('#2a4a72', '#182f52', '#263c66');
    let fogColor = mix3Col('#223e64', '#142846', '#1d3358');
    let bloomStrength = wDaylight * 0.34 + wAnalytical * 0.50 + wFinale * 0.54;
    let bloomThreshold = wDaylight * 1.18 + wAnalytical * 1.10 + wFinale * 1.08;
    let exposure = wDaylight * 1.04 + wAnalytical * 1.10 + wFinale * 1.12;

    // Respect Studio 24h Solar Dial override so dragging sun sweeps mountain shadows across USA!
    if (overrides.timeOfDay !== null) {
      const h = overrides.timeOfDay;
      const raw = Math.sin(((h - 6) / 12) * Math.PI);
      const day = clamp01(raw * 1.15);
      const golden = Math.sin(day * Math.PI);
      const az = ((h - 6) / 12) * Math.PI;
      const el = Math.max(0.18, raw * 0.82 + 0.16);
      sunDirection
        .set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el))
        .normalize();
      nightFactor = 1.0 - day * 0.88;
      sunIntensity = 1.15 + day * 1.75 + golden * 0.36;
      sunColor = new THREE.Color('#84a8d8')
        .lerp(new THREE.Color('#fff1d4'), day)
        .lerp(new THREE.Color('#ffb166'), golden * 0.50);
      hemiSkyColor = new THREE.Color('#3b5684').lerp(new THREE.Color('#9ec4eb'), day);
      hemiGroundColor = new THREE.Color('#281d14').lerp(new THREE.Color('#5d4a38'), day);
      hemiIntensity = 0.56 + day * 0.42;
      ambientColor = new THREE.Color('#18263d').lerp(new THREE.Color('#4a5f7a'), day);
      ambientIntensity = 0.28 + day * 0.17;
      skyTopColor = new THREE.Color('#060d1c').lerp(new THREE.Color('#142642'), day);
      skyHorizonColor = new THREE.Color('#0d1b36').lerp(new THREE.Color('#2a4a72'), day);
      fogColor = skyHorizonColor.clone();
      bloomStrength = 0.56 - day * 0.22;
      bloomThreshold = 1.06 + day * 0.12;
      exposure = 1.12 - day * 0.08;
    }

    return {
      sunDirection,
      sunColor,
      sunIntensity,
      hemiSkyColor,
      hemiGroundColor,
      hemiIntensity,
      ambientColor,
      ambientIntensity,
      skyTopColor,
      skyHorizonColor,
      fogColor,
      fogDensity: 0.0034,
      nightFactor,
      wetness: 0.0,
      bloomStrength,
      bloomThreshold,
      exposure,
      gradePreset: 'atlas_walnut',
      gradeShadows: new THREE.Color('#101d34'),
      gradeHighlights: new THREE.Color('#fff2dc'),
      saturation: wDaylight * 1.06 + wAnalytical * 1.08 + wFinale * 1.09,
      contrast: 1.06,
      weather: 'clear',
      weatherIntensity: 0.0,
    };
  }
}

export function createAtlasScene(): AtlasSceneModule {
  return new MacroUSAtlasSceneImpl();
}
