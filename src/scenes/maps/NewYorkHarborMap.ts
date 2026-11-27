import * as THREE from 'three';
import type { DisposableScope } from '../../core/DisposableScope';
import { buildStandardEraLighting } from '../../core/ResinRenderer';
import { smootherstep, lerp } from '../../core/TimelineDirector';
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
  NYC_LANDMARK_ANCHORS,
  NYC_REAL_BUILDINGS,
  NYC_REAL_POLYGONS,
  NYC_REAL_ROADS,
} from '../../data/osm/nycRealWorld';
import type {
  DroneConstellationHandle,
  FireworksRigHandle,
  ScaffoldingFootprint,
  ScaffoldingRigHandle,
  TowerCraneHandle,
  WeatherParticleRigHandle,
} from '../../core/ArchitectureKit';
import type {
  MiniatureWaterHandle,
  ReflectionLightSpec,
  SeamlessTerrainHandle,
} from '../../core/TerrainWaterKit';
import type {
  AudioCueEvent,
  CameraPresetId,
  CameraTargetPose,
  DioramaMapModule,
  EraMeta,
  EraTransitionPhase,
  LightingState,
  MicroMapDescriptor,
  SceneKits,
  StudioOverrides,
} from '../../core/contracts';

// ============================================================================
// 1. Real-OSM-Aligned Geography & Polygon-SDF Heightfield (Lower Manhattan + Harbor)
//    Coordinate system matches src/data/osm/nycRealWorld.ts:
//    origin = (40.7042, -74.0068), metersPerUnit = 40.0, rotDeg = 24.0
// ============================================================================

// Permanent Anchor: The Battery Oval / Bowling Green corridor (open Battery Park green in front-left!)
const ANCHOR_X = -16.4;
const ANCHOR_Z = 7.8;

// Liberty Island (Bedloe's Island) framed cleanly in Upper New York Bay foreground-right channel
// (14.5 units clear of Battery Park, 11.2 units clear of Brooklyn, 21.0 units clear of Governors Island)
const LIBERTY_X = 11.8;
const LIBERTY_Z = 14.5;

const PLINTH_RADIUS = 45.0;
const OUTER_RADIUS = 96.0;

// Exact sculpted coastline polygons traced from OSM NYC_REAL_COASTLINES & FDR Drive bulkhead
// (Continues smoothly past z = -42 / x = +42 so horizon landmass has zero abrupt island cutoffs!)
const MANHATTAN_POLY: ReadonlyArray<[number, number]> = [
  [-38.0, -98.0],
  [-35.5, -48.0],
  [-33.5, -35.5],
  [-35.8, -28.0],
  [-34.4, -15.5],
  [-30.8, -11.5],
  [-28.8, -5.0],
  [-27.8, 0.5],
  [-26.8, 5.8],
  [-23.8, 9.2],
  [-20.8, 11.4],
  [-16.4, 14.0],
  [-12.2, 15.8],
  [-6.6, 15.6],
  [-3.6, 10.6],
  [-0.4, 4.6],
  [3.2, -3.4],
  [6.6, -9.8],
  [10.8, -17.2],
  [15.8, -21.8],
  [23.5, -26.8],
  [31.5, -31.8],
  [38.5, -36.8],
  [46.0, -48.0],
  [54.0, -98.0],
];

const BROOKLYN_POLY: ReadonlyArray<[number, number]> = [
  [98.0, -48.0],
  [48.0, -24.5],
  [40.0, -21.5],
  [34.5, -17.8],
  [30.5, -15.8],
  [27.8, -13.2],
  [24.0, -12.0],
  [22.6, -8.5],
  [21.4, -5.0],
  [20.2, -0.5],
  [23.2, 1.5],
  [22.8, 5.5],
  [23.4, 10.5],
  [23.2, 16.5],
  [23.8, 22.0],
  [21.4, 26.5],
  [19.5, 32.0],
  [24.5, 37.5],
  [34.0, 46.0],
  [52.0, 96.0],
  [98.0, 96.0],
];

const GOV_ISLAND_POLY: ReadonlyArray<[number, number]> = [
  [-4.0, 35.3],
  [-7.5, 36.0],
  [-12.5, 38.8],
  [-13.0, 45.0],
  [6.6, 43.2],
  [4.6, 37.4],
  [-1.4, 34.9],
];

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / Math.max(1e-6, e1 - e0));
  return t * t * (3 - 2 * t);
}

/**
 * Fast exact 2D signed distance to a closed polygon (positive inside, negative outside).
 */
function polygonSignedDist(px: number, pz: number, poly: ReadonlyArray<[number, number]>): number {
  let inside = false;
  let minD2 = 1e18;
  const n = poly.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ax = poly[i][0];
    const az = poly[i][1];
    const bx = poly[j][0];
    const bz = poly[j][1];
    if (az > pz !== bz > pz) {
      if (px < ((bx - ax) * (pz - az)) / (bz - az + 1e-9) + ax) {
        inside = !inside;
      }
    }
    const vx = bx - ax;
    const vz = bz - az;
    const wx = px - ax;
    const wz = pz - az;
    const denom = vx * vx + vz * vz;
    const t = denom > 1e-9 ? clamp01((wx * vx + wz * vz) / denom) : 0;
    const dx = px - (ax + t * vx);
    const dz = pz - (az + t * vz);
    const d2 = dx * dx + dz * dz;
    if (d2 < minD2) minD2 = d2;
  }
  const d = Math.sqrt(minD2);
  return inside ? d : -d;
}

function manhattanLandSignedDist(x: number, z: number): number {
  return polygonSignedDist(x, z, MANHATTAN_POLY);
}

function brooklynShoreSignedDist(x: number, z: number): number {
  return polygonSignedDist(x, z, BROOKLYN_POLY);
}

function govIslandSignedDist(x: number, z: number): number {
  return polygonSignedDist(x, z, GOV_ISLAND_POLY);
}

function libertyIslandSignedDist(x: number, z: number): number {
  const dx = x - LIBERTY_X;
  const dz = z - LIBERTY_Z;
  const ang = Math.atan2(dz, dx);
  const organicR = 3.25 + Math.sin(ang * 3.0 + 0.5) * 0.2 + Math.cos(ang * 5.0) * 0.1;
  return organicR - Math.hypot(dx, dz);
}

/**
 * Continuous seamless elevation field for real OSM Lower Manhattan, Brooklyn Heights/DUMBO,
 * Governors Island & Liberty Island. Water surface rests at y = 0.0; seabed descends to -2.1.
 */
function nycHeightFn(x: number, z: number): number {
  const dMan = manhattanLandSignedDist(x, z);
  const dBk = brooklynShoreSignedDist(x, z);
  const dGov = govIslandSignedDist(x, z);
  const dLib = libertyIslandSignedDist(x, z);

  const microUndul =
    Math.sin(x * 0.19 + z * 0.15) * 0.055 + Math.cos(x * 0.37 - z * 0.27) * 0.03;

  // Lower Manhattan plateau: crisp granite seawall rise -> gentle rise north toward Civic Center / Broadway ridge
  const manRise = smoothstep(-1.45, 0.95, dMan);
  const northRidge = smoothstep(10.0, -30.0, z) * 0.48;
  const manDeck = 0.78 + northRidge + Math.max(0, Math.min(0.24, dMan * 0.02)) + microUndul * 0.45;
  const manY = lerp(-2.1, manDeck, manRise);

  // Brooklyn Heights sculpted bluff rising behind DUMBO / Brooklyn Bridge Park waterfront
  const bkRise = smoothstep(-1.45, 1.05, dBk);
  const bkBluff = smoothstep(0.8, 7.5, dBk) * 0.88;
  const bkY = lerp(-2.1, 0.82 + bkBluff + microUndul * 0.65, bkRise);

  // Governors Island flat colonial garrison plateau
  const govRise = smoothstep(-1.4, 0.95, dGov);
  const govY = lerp(-2.1, 0.78 + microUndul * 0.35, govRise);

  // Liberty Island Fort Wood mound
  const libRise = smoothstep(-1.55, 0.85, dLib);
  const libY = lerp(-2.1, 0.88 + smoothstep(0.0, 2.2, dLib) * 0.18, libRise);

  const seabed = -2.1 + Math.sin(x * 0.12) * Math.cos(z * 0.12) * 0.14;
  return Math.max(seabed, manY, bkY, govY, libY);
}

/**
 * Helper for buildings standing on harbor piers (Pier 17, Pier 11, Heliport, Pier 36)
 * so pier sheds rest flush on the pier deck (y = 0.42) instead of underwater!
 */
function nycBuildingGroundY(x: number, z: number): number {
  return Math.max(0.42, nycHeightFn(x, z));
}

function distToSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): number {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = px - ax;
  const wz = pz - az;
  const c1 = wx * vx + wz * vz;
  if (c1 <= 0) return Math.hypot(px - ax, pz - az);
  const c2 = vx * vx + vz * vz;
  if (c2 <= c1) return Math.hypot(px - bx, pz - bz);
  const t = c1 / c2;
  return Math.hypot(px - (ax + t * vx), pz - (az + t * vz));
}

function nycBiomeFn(x: number, z: number) {
  const dMan = manhattanLandSignedDist(x, z);
  const dBk = brooklynShoreSignedDist(x, z);
  const dGov = govIslandSignedDist(x, z);
  const dLib = libertyIslandSignedDist(x, z);
  const maxLand = Math.max(dMan, dBk, dGov, dLib);

  const shoreRock = smoothstep(-1.2, 0.35, maxLand) * (1 - smoothstep(0.45, 2.1, maxLand));
  const deepSand = 1 - smoothstep(-1.5, 0.25, maxLand);

  // Battery Park green crescent around the Permanent Liberty Oak Anchor (-16.4, 7.8)
  const distBattery = Math.hypot(x - ANCHOR_X, z - (ANCHOR_Z + 1.2));
  const batteryGreen = (1 - smoothstep(3.8, 7.8, distBattery)) * smoothstep(0.25, 1.5, dMan);

  // City Hall Park green triangle around (-8.4, -21.7)
  const cityHallGreen = (1 - smoothstep(1.8, 3.8, Math.hypot(x + 8.4, z + 21.7))) * smoothstep(0.5, 1.5, dMan);

  // Brooklyn Bridge Park waterfront green strip along Brooklyn shore edge
  const bkWaterfrontGreen =
    smoothstep(0.3, 1.6, dBk) * (1 - smoothstep(2.2, 4.8, dBk)) * smoothstep(12.0, -14.0, z) * 0.72;

  // Governors Island green park lawn
  const govGreen = smoothstep(0.5, 2.0, dGov) * 0.72;

  // Real primary corridor road masks under the 3D road network for crisp base grounding
  const dBroadway = distToSegment(x, z, -14.2, 4.2, -10.5, -36.0);
  const dWallSt = distToSegment(x, z, -14.8, -5.2, 1.2, -1.6);
  const dWaterSt = distToSegment(x, z, -6.5, 11.5, 9.5, -18.5);
  const dWestSt = distToSegment(x, z, -20.5, 7.5, -28.0, -34.0);
  const onMan = smoothstep(0.45, 1.4, dMan);
  const road =
    clamp01(
      Math.max(
        1 - smoothstep(0.55, 1.2, dBroadway),
        1 - smoothstep(0.5, 1.1, dWallSt),
        1 - smoothstep(0.55, 1.2, dWaterSt),
        1 - smoothstep(0.65, 1.35, dWestSt)
      )
    ) * onMan;

  // Dense urban stone/asphalt parcel floor across Financial District, Tribeca, Civic Center & Brooklyn blocks
  const urbanMan = smoothstep(0.5, 1.8, dMan) * (1 - Math.max(batteryGreen, cityHallGreen) * 0.92);
  const urbanBk = smoothstep(2.0, 5.2, dBk) * 0.85;
  const libPlaza = smoothstep(0.3, 1.4, dLib) * 0.7;
  const plaza = clamp01(Math.max(urbanMan * 0.9, urbanBk, libPlaza));

  const grass = clamp01(Math.max(batteryGreen, cityHallGreen, bkWaterfrontGreen, govGreen, (1 - urbanMan) * onMan * 0.45));
  const rock = clamp01(shoreRock * 0.92 + smoothstep(0.2, 2.2, dBk) * (1 - urbanBk) * 0.35);
  const sand = clamp01(deepSand * 0.92 + shoreRock * 0.16);

  return { grass, rock, sand, road, plaza };
}

// ============================================================================
// 2. Bilingual Descriptor & 15 Verified Historical Hotspots (Real OSM Coordinates!)
// ============================================================================

const NYC_ERAS: [EraMeta, EraMeta, EraMeta, EraMeta, EraMeta] = [
  {
    index: 0,
    year: 1776,
    title: { zh: '殖民海港 · 自由序幕', en: 'Colonial Seaport · Prelude of Liberty' },
    subtitle: { zh: '阶梯山墙红砖屋、老船坞与自由橡树微光', en: 'Dutch Gables, Timber Wharves & The Liberty Oak' },
    summary: {
      zh: '1776 年的纽约仍局促于曼哈顿最南端：荷兰阶梯山墙与乔治亚红砖屋挤在百老汇、珍珠街与老船坞间，火盆微光照亮巴特里自由橡树与 1771 年铁艺围栏。',
      en: 'In 1776, New York clustered at Manhattan’s southern tip—Dutch stepped gables and Georgian brick houses lining Broadway, Pearl Street, and timber merchant wharves beneath the glowing Battery Liberty Oak.',
    },
    weather: 'clear',
    weatherIntensity: 0.0,
    soundBed: 'colonial_harbor',
    gradePreset: 'colonial_candle',
    defaultNightFactor: 0.12,
    signatureMilestone: {
      zh: '1776 年 7 月 · 鲍林格林铁栏内推倒乔治三世铜像',
      en: 'July 1776 · Patriots Topple King George III Statue at Bowling Green',
    },
    hotspots: [
      {
        id: 'nyc_e0_anchor',
        mapId: 'nyc',
        eraIndex: -1, // Permanent Anchor visible across all 5 eras!
        worldPos: [ANCHOR_X, 3.2, ANCHOR_Z],
        cameraOffset: [7.2, 5.2, 8.6],
        yearLabel: '1771–2026',
        title: {
          zh: '巴特里自由橡树与 1771 铁艺围栏',
          en: 'Battery Liberty Oak & 1771 Wrought-Iron Fence',
        },
        story: {
          zh: '灵感源自纽约最古老的鲍林格林铁栏（建于 1771 年）与圣保罗见证古树。1776 年 7 月独立宣言宣读后，爱国者掰断铁柱顶端的王冠铸成弹药；跨越 250 年，这棵古树与围栏依旧守护着曼哈顿南端。',
          en: 'Inspired by NYC’s oldest surviving 1771 Bowling Green iron fence and St. Paul’s witness trees. In July 1776, Patriots snapped off the royal finials for musket balls; 250 years later, the Oak still anchors Manhattan’s harbor tip.',
        },
        lookCloser: {
          zh: '切换 1776 与 2026 对比：古树下的暖黄提灯从未熄灭',
          en: 'Compare 1776 vs. 2026: the warm lantern beneath the Oak never goes out',
        },
        source: 'NYC Landmarks Preservation Commission',
        compareEraIndex: 4,
      },
      {
        id: 'nyc_e0_stpauls',
        mapId: 'nyc',
        eraIndex: 0,
        worldPos: [-12.76, 5.2, -16.1],
        cameraOffset: [8.0, 5.8, 9.2],
        yearLabel: '1766',
        title: { zh: '圣保罗礼拜堂尖塔', en: 'St. Paul’s Chapel Spire (1766)' },
        story: {
          zh: '落成于 1766 年的曼哈顿现存最古老教堂。乔治·华盛顿于 1789 年宣誓就任首任总统后便在此礼拜，它奇迹般躲过了 1776 年纽约大火并见证了整个下城变迁。',
          en: 'Completed in 1766 and Manhattan’s oldest surviving public building. George Washington worshipped here after his 1789 inauguration; it survived both the Great Fire of 1776 and the modern skyline era.',
        },
        source: 'NYC Landmarks',
        compareEraIndex: 4,
      },
      {
        id: 'nyc_e0_oldslip',
        mapId: 'nyc',
        eraIndex: 0,
        worldPos: [-1.2, 1.8, 4.8],
        cameraOffset: [8.4, 5.4, 8.6],
        yearLabel: '1776',
        title: { zh: '老船坞殖民木码头与帆船', en: 'Old Slip Merchant Wharves' },
        story: {
          zh: '东河畔伸出的松木栈桥、木桶吊臂与双桅帆船构成大西洋贸易门户。1776 年纽约人口约 2.5 万，至 1790 年首次联邦普查已跃居全美第一大城（33,131 人）。',
          en: 'Timber merchant slips, wooden barrel cranes, and Atlantic sloops formed New York’s commercial artery. From ~25,000 residents in 1776, NYC became America’s #1 city by the 1790 Census (33,131).',
        },
        source: 'U.S. Census & Library of Congress',
        compareEraIndex: 1,
      },
    ],
  },
  {
    index: 1,
    year: 1886,
    title: { zh: '铁桥与黄金之门', en: 'Iron Harbor & Golden Door' },
    subtitle: { zh: '布鲁克林大桥、自由女神火炬与高架蒸汽铁路', en: 'Brooklyn Bridge, Lady Liberty & Elevated Steam Rail' },
    summary: {
      zh: '1883 年布鲁克林大桥钢索横跨东河连接布鲁克林高地，1886 年铜辉初绽的自由女神举起火炬照亮雪夜；蒸汽邮轮载着数百万移民驶过贝德洛岛，高架蒸汽火车穿梭于铸铁防火梯红砖街区。',
      en: 'In 1883 Brooklyn Bridge’s steel cables linked Manhattan to Brooklyn Heights; in Oct 1886 freshly burnished copper Lady Liberty lifted her torch into snowy harbor twilight beside immigrant liners and elevated “El” trains.',
    },
    weather: 'snow',
    weatherIntensity: 0.72,
    soundBed: 'frontier_rail',
    gradePreset: 'gaslamp_amber',
    defaultNightFactor: 0.16,
    signatureMilestone: {
      zh: '1886 年 10 月 28 日 · 自由女神像在纽约港落成揭幕',
      en: 'Oct 28, 1886 · Dedication of the Statue of Liberty',
    },
    hotspots: [
      {
        id: 'nyc_e1_liberty',
        mapId: 'nyc',
        eraIndex: 1,
        worldPos: [LIBERTY_X, 8.8, LIBERTY_Z],
        cameraOffset: [8.0, 5.2, 10.2],
        yearLabel: '1886',
        title: { zh: '自由女神像与星形堡垒', en: 'Statue of Liberty & Fort Wood (1886)' },
        story: {
          zh: '由巴托尔迪雕塑、埃菲尔设计内钢架，坐落于 1811 年十一角星形花岗岩堡垒之上。自 1886 年点亮金色火炬以来，它成为逾千万渡海移民望见新世界的第一道光芒。',
          en: 'Sculpted by Bartholdi with an internal iron armature by Gustave Eiffel atop 1811’s 11-point Fort Wood star bastion. Since Oct 1886, her torch has greeted millions crossing New York Bay.',
        },
        lookCloser: {
          zh: '观察水面：金色火炬在暗蓝海面投下跳动的光带',
          en: 'Notice the shimmering golden torch ribbon reflected across the dark bay',
        },
        source: 'National Park Service (NPS)',
        compareEraIndex: 0,
      },
      {
        id: 'nyc_e1_brooklyn',
        mapId: 'nyc',
        eraIndex: 1,
        worldPos: [17.4, 8.2, -13.1],
        cameraOffset: [6.0, 6.2, 15.5],
        yearLabel: '1883',
        title: { zh: '布鲁克林大桥双塔钢索', en: 'Brooklyn Bridge Steel Cables (1883)' },
        story: {
          zh: '罗布林家族历时 14 年建成的世界首座钢丝悬索大桥。新哥特花岗岩双拱塔与放射状斜拉钢索彻底改写了曼哈顿与布鲁克林的交通格局。',
          en: 'Engineered by John, Washington, and Emily Roebling over 14 years—the world’s first steel-wire suspension bridge, iconic for its Neo-Gothic stone arches and diagonal stay-cable web.',
        },
        source: 'NYC Landmarks & Library of Congress',
        compareEraIndex: 3,
      },
      {
        id: 'nyc_e1_castle',
        mapId: 'nyc',
        eraIndex: 1,
        worldPos: [-18.79, 2.5, 10.19],
        cameraOffset: [7.6, 5.2, 8.8],
        yearLabel: '1855–1890',
        title: { zh: '克林顿堡移民登岸总站', en: 'Castle Clinton Immigrant Depot' },
        story: {
          zh: '在 1892 年埃利斯岛启用前，这座巴特里圆形红砂岩炮台曾作为美国首个官方移民检验站，接纳了逾 800 万新移民，推动纽约人口飙升至 150 万以上。',
          en: 'Before Ellis Island opened in 1892, this circular red-sandstone Battery fort processed over 8 million immigrants, propelling New York past 1.5 million residents.',
        },
        source: 'NPS & U.S. Census',
        compareEraIndex: 4,
      },
    ],
  },
  {
    index: 2,
    year: 1931,
    title: { zh: '装饰艺术爵士雨夜', en: 'Art Deco Jazz & Rainy Neon' },
    subtitle: { zh: '阶梯摩天尖塔、屋顶木水塔与雨夜霓虹街谷', en: 'Stepped Deco Spires, Rooftop Water Towers & Rainy Canyons' },
    summary: {
      zh: '1930–32 年华尔街摩天楼竞赛将曼哈顿推向云端：伍尔沃斯奶油色尖顶、华尔街 40 号铜绿金字塔与松树街 70 号层叠退台耸立于数百座真实街区之中，黄色出租车与暖金街灯点亮湿润峡谷。',
      en: 'The 1930–32 skyscraper race sent Woolworth, 40 Wall Street, and 70 Pine piercing the rain clouds above hundreds of tight Financial District blocks while glowing marquees, cedar water towers, and yellow cabs lit the canyons.',
    },
    weather: 'rain',
    weatherIntensity: 0.82,
    soundBed: 'deco_rain_jazz',
    gradePreset: 'deco_noir',
    defaultNightFactor: 0.78,
    signatureMilestone: {
      zh: '1930–1932 · 曼哈顿下城 Art Deco 退台摩天楼巅峰',
      en: '1930–1932 · Lower Manhattan Art Deco Skyscraper Peak',
    },
    hotspots: [
      {
        id: 'nyc_e2_deco_race',
        mapId: 'nyc',
        eraIndex: 2,
        worldPos: [-8.61, 13.5, -3.77],
        cameraOffset: [10.5, 5.8, 12.5],
        yearLabel: '1930',
        title: { zh: '华尔街 40 号铜绿尖塔', en: '40 Wall St & Art Deco Race (1930)' },
        story: {
          zh: '仅用 11 个月建成、高 927 英尺的华尔街 40 号以标志性铜绿金字塔冠顶闻名，与 1913 年伍尔沃斯大厦和 1932 年松树街 70 号共同塑造了世界首个阶梯摩天楼天际线。',
          en: 'Erected in just 11 months in 1930 to 927 ft with its signature verdigris-copper pyramid, joining Woolworth (1913) and 70 Pine (1932) to forge the world’s archetypal stepped skyline.',
        },
        source: 'NYC Landmarks',
        compareEraIndex: 0,
      },
      {
        id: 'nyc_e2_exchange',
        mapId: 'nyc',
        eraIndex: 2,
        worldPos: [-11.72, 3.6, -2.99],
        cameraOffset: [8.0, 4.8, 9.0],
        yearLabel: '1931',
        title: { zh: '华尔街证交所柱廊与雨夜霓虹', en: 'NYSE Pediment & Wall St Canyons' },
        story: {
          zh: '1930 年普查中纽约人口突破 693 万。霓虹招牌、百老汇戏院灯箱与车流灯海在雨夜柏油街谷上投下暖金微光，成为镀金与黑色电影交织的年代记忆。',
          en: 'By the 1930 Census, NYC reached 6.93 million residents. Glowing marquees and yellow cabs traced warm ribbons through rain-dampened canyons beneath the New York Stock Exchange marble colonnade.',
        },
        source: 'U.S. Census & Library of Congress',
        compareEraIndex: 1,
      },
      {
        id: 'nyc_e2_watertower',
        mapId: 'nyc',
        eraIndex: 2,
        worldPos: [-4.03, 12.6, -4.89],
        cameraOffset: [9.0, 5.2, 10.2],
        yearLabel: '1932',
        title: { zh: '松树街 70 号冠顶与屋顶木水塔', en: '70 Pine Crown & Cedar Water Towers' },
        story: {
          zh: '自 19 世纪末起，超过一万座雪松木重力水塔耸立在曼哈顿六层以上屋顶，利用重力维持水压与消防备水，成为纽约最具烟火气的天际线细部。',
          en: 'Over 10,000 cedar-stave gravity water tanks crowned Manhattan rooftops above six stories—a handcrafted urban engineering icon silhouetted beside 70 Pine’s glowing Art Deco lantern.',
        },
        source: 'NYC Landmarks',
        compareEraIndex: 4,
      },
    ],
  },
  {
    index: 3,
    year: 1976,
    title: { zh: '两百周年与双子塔', en: 'Bicentennial & Twin Towers' },
    subtitle: { zh: '世贸双子塔、1976 帆船巡游与国庆璀璨烟火', en: 'World Trade Center, Operation Sail & July 4 Fireworks' },
    summary: {
      zh: '1976 年 7 月 4 日美国建国两百周年之夜：银铝细条纹的世贸双子塔傲立下城，西岸刚刚填海成形的巴特里公园城沙地与东河集装箱码头遥相呼应，200 余艘高桅帆船在烟火下巡游纽约港。',
      en: 'July 4, 1976—America’s Bicentennial night. Aluminum-pinstriped World Trade Center Twin Towers rose beside the newly excavated Battery Park City landfill as Operation Sail’s 200+ tall ships and fireworks illuminated the bay.',
    },
    weather: 'fireworks',
    weatherIntensity: 0.92,
    soundBed: 'midcentury_neon',
    gradePreset: 'kodachrome',
    defaultNightFactor: 0.12,
    signatureMilestone: {
      zh: '1976 年 7 月 4 日 · 建国两百周年“启航行动”高桅帆船大巡游',
      en: 'July 4, 1976 · Bicentennial Operation Sail Armada in NY Harbor',
    },
    hotspots: [
      {
        id: 'nyc_e3_twintowers',
        mapId: 'nyc',
        eraIndex: 3,
        worldPos: [-21.0, 17.5, -13.8],
        cameraOffset: [13.5, 6.8, 14.5],
        yearLabel: '1973–1976',
        title: { zh: '世贸中心双子塔与广场', en: 'World Trade Center Twin Towers (1973)' },
        story: {
          zh: '建筑师山崎实设计的 110 层套筒钢构双子塔（北塔 1,368 英尺、南塔 1,362 英尺）于 1973 年启用，精密银铝外立柱、设备层带与环绕奥斯汀·托宾广场的 4/5/6 号深铜低层建筑共同构成 1976 年独立日天际线。',
          en: 'Minoru Yamasaki’s 110-story perimeter tube-frame Twin Towers (1,368 & 1,362 ft) opened in 1973, flanked by dark-bronze WTC Buildings 4, 5 & 6 around Tobin Plaza and the bronze sphere (the North Tower mast was added later in 1978–79).',
        },
        source: 'Library of Congress',
        compareEraIndex: 4,
      },
      {
        id: 'nyc_e3_opsail',
        mapId: 'nyc',
        eraIndex: 3,
        worldPos: [3.2, 3.0, 17.8],
        cameraOffset: [9.0, 6.5, 11.2],
        yearLabel: 'July 4, 1976',
        title: { zh: '两百周年“启航行动”高桅船队', en: 'Operation Sail Bicentennial Armada' },
        story: {
          zh: '1976 年独立日当天，来自 31 个国家的逾 200 艘历史高桅帆船在纽约港盛装巡游，吸引沿岸约 600 万民众仰望夜空烟火，向 1776 年建国海洋精神致敬。',
          en: 'On July 4, 1976, over 200 tall ships from 31 nations paraded past Lady Liberty beneath multi-stage fireworks watched by an estimated 6 million spectators along the harbor.',
        },
        source: 'NPS & Library of Congress',
        compareEraIndex: 0,
      },
      {
        id: 'nyc_e3_ferry',
        mapId: 'nyc',
        eraIndex: 3,
        worldPos: [-2.8, 2.2, 18.8],
        cameraOffset: [8.5, 5.8, 10.0],
        yearLabel: '1976',
        title: { zh: '斯塔滕岛橙色渡轮与东河高架', en: 'Staten Island Ferry & FDR Drive' },
        story: {
          zh: '亮橙色斯塔滕岛渡轮日复一日穿梭于巴特里南渡口与上纽约湾，映衬着东河沿岸川流不息的 FDR 高架红白车灯长河与忙碌的集装箱吊桥。',
          en: 'Unmistakable orange Staten Island Ferries crossed Upper Bay toward South Ferry beside FDR Drive’s endless headlight-and-taillight ribbons and harbor container cranes.',
        },
        source: 'NYC Landmarks',
        compareEraIndex: 4,
      },
    ],
  },
  {
    index: 4,
    year: 2026,
    title: { zh: '玻璃尖塔与生态海港', en: 'Resilient Glass Spire & Eco-Harbor' },
    subtitle: { zh: '1776 英尺世贸一号楼、白翼眼窗与 1776 帆船无人机星阵', en: '1,776-ft One WTC, The Oculus & 1776 Sky-Ship Drones' },
    summary: {
      zh: '2026 年建国 250 周年之夜：削角晶体般的世贸中心一号楼以象征独立年份的 1,776 英尺高度矗立，900 余座真实下城与布鲁克林街区灯火辉煌，白翼眼窗、双子纪念池与葱郁生态码头环绕百年自由橡树。',
      en: 'America’s 250th Anniversary night in 2026: faceted 1,776-ft One World Trade Center, the glowing 9/11 Memorial Twin Pools, and the white-ribbed Oculus rise from 900+ real illuminated Lower Manhattan & Brooklyn blocks while a luminous drone tall-ship sails across the harbor.',
    },
    weather: 'clear',
    weatherIntensity: 0.0,
    soundBed: 'modern_skyline',
    gradePreset: 'modern_sapphire',
    defaultNightFactor: 0.46,
    signatureMilestone: {
      zh: '2026 年 7 月 4 日 · 美利坚 250 周年海港光影盛典',
      en: 'July 4, 2026 · America 250 Semiquincentennial Harbor Tribute',
    },
    hotspots: [
      {
        id: 'nyc_e4_onewtc',
        mapId: 'nyc',
        eraIndex: 4,
        worldPos: [-22.25, 21.6, -16.83],
        cameraOffset: [14.0, 6.2, 15.5],
        yearLabel: '2014–2026',
        title: { zh: '世贸中心一号楼（1,776 英尺）', en: 'One World Trade Center (1,776 ft)' },
        story: {
          zh: '八个等腰三角形玻璃切面随高度交错收敛，总高精确设定为象征《独立宣言》年份的 1,776 英尺（541 米），与身旁的纪念倒影池共同诠释曼哈顿的韧性与重生。',
          en: 'Eight tapering triangular glass facets rise to a symbolic 1,776 feet—honoring the year of the Declaration of Independence—standing beside the quiet twin memorial reflecting pools.',
        },
        source: 'NYC Landmarks',
        compareEraIndex: 3,
      },
      {
        id: 'nyc_e4_oculus',
        mapId: 'nyc',
        eraIndex: 4,
        worldPos: [-17.19, 3.8, -14.68],
        cameraOffset: [8.5, 5.4, 9.6],
        yearLabel: '2016',
        title: { zh: '眼窗交通枢纽白色羽翼', en: 'The Oculus Dove-Wing Pavilion (2016)' },
        story: {
          zh: '由圣地亚哥·卡拉特拉瓦设计的白色钢肋穹顶宛如振翅飞向海港的白鸽，内部暖光玻璃天窗连通 11 条地铁线与新泽西通勤铁路。',
          en: 'Santiago Calatrava’s sculpted white steel ribs arch like a dove taking flight toward the harbor, bathing a major transit nexus in warm architectural light.',
        },
        source: 'NYC Landmarks',
        compareEraIndex: 0,
      },
      {
        id: 'nyc_e4_drones',
        mapId: 'nyc',
        eraIndex: 4,
        worldPos: [6.5, 14.5, 8.5],
        cameraOffset: [12.0, 4.8, 17.0],
        yearLabel: '1776 → 2026',
        title: { zh: '生态海港与 1776 光影帆船星阵', en: 'Eco-Harbor & 1776 Sky-Ship Constellation' },
        story: {
          zh: '巴特里与布鲁克林大桥公园生态绿带码头与零排放电动渡轮开启绿色海港新时代（全市人口约 848 万），海湾上空百架流光无人机勾勒出 1776 年殖民帆船剪影，完成跨越 250 年的时空回响。',
          en: 'Resilient green Battery & Brooklyn Bridge Park eco-piers and cyan-wake electric ferries serve a city of 8.48 million, while a glowing 2026 sky-drone tall ship salutes the 1776 sloops across 250 years.',
        },
        lookCloser: {
          zh: '与 1776 年对比：当年驶入老船坞的帆船化作了今日海湾夜空的星阵',
          en: 'Compare with 1776: the wooden sloops of Old Slip return as starlight in the sky',
        },
        source: 'U.S. Census & NPS',
        compareEraIndex: 0,
      },
    ],
  },
];

export const NYC_DESCRIPTOR: MicroMapDescriptor = {
  id: 'nyc',
  name: { zh: '纽约港 · 曼哈顿下城', en: 'New York Harbor & Lower Manhattan' },
  region: { zh: '大西洋东岸门户', en: 'Atlantic Maritime Gateway' },
  tagline: {
    zh: '从 1776 自由橡树木码头到 2026 玻璃尖塔与生态海港',
    en: 'From 1776 Liberty Oak Wharves to 2026 Glass Spires & Eco-Harbor',
  },
  lat: 40.7033,
  lon: -74.017,
  yearSpan: [1776, 2026],
  anchorName: {
    zh: '巴特里自由橡树与 1771 铁艺围栏',
    en: 'Battery Liberty Oak & 1771 Iron Fence',
  },
  anchorDescription: {
    zh: '伫立于曼哈顿最南端巴特里公园绿茵，跨越五个时代 250 年从不移位的情感锚点。',
    en: 'Standing watch at Manhattan’s curved Battery Park lawn—an unchanging emotional anchor across 250 years.',
  },
  anchorPos: [ANCHOR_X, nycHeightFn(ANCHOR_X, ANCHOR_Z), ANCHOR_Z],
  accentColor: '#e8b45a',
  cityId: 'nyc',
  eras: NYC_ERAS,
  orbitBounds: {
    minDistance: 10.5,
    maxDistance: 78.0,
    minPolar: THREE.MathUtils.degToRad(64),
    maxPolar: THREE.MathUtils.degToRad(80),
    panRadius: 34.0,
  },
};

// ============================================================================
// 3. Managed Era Object Lifecycle Helper Types
// ============================================================================

interface ManagedStructure {
  object: THREE.Object3D;
  startEra: number;
  endEra: number;
  baseY: number;
  radialNorm: number;
  animateScaleY?: boolean;
}

interface FloatingVesselSpec {
  group: THREE.Group;
  eraMin: number;
  eraMax: number;
  pathCenterX: number;
  pathCenterZ: number;
  radiusX: number;
  radiusZ: number;
  speed: number;
  phase: number;
  bobAmp: number;
  clockwise?: boolean;
  wakeMesh?: THREE.Mesh;
  paddleWheels?: THREE.Mesh[];
}

interface LinearPathMover {
  group: THREE.Group;
  eraMin: number;
  eraMax: number;
  curve: THREE.CatmullRomCurve3;
  speed: number;
  offset: number;
  yOffset: number;
  sparkMesh?: THREE.Mesh;
}

// ============================================================================
// 4. Custom Sculpted Landmark & Prop Builders (Museum Hand-Painted Craft!)
// ============================================================================

function createNeonMarqueeTexture(
  text: string,
  primaryHex: string,
  borderHex: string,
  scope: DisposableScope
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0c1018';
  ctx.fillRect(0, 0, 256, 96);

  ctx.strokeStyle = borderHex;
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, 240, 80);
  ctx.strokeStyle = primaryHex;
  ctx.lineWidth = 2.5;
  ctx.strokeRect(16, 16, 224, 64);

  ctx.fillStyle = borderHex;
  for (const cx of [14, 242]) {
    for (const cy of [14, 82]) {
      ctx.fillRect(cx - 4, cy - 4, 8, 8);
    }
  }

  ctx.shadowColor = primaryHex;
  ctx.shadowBlur = 14;
  ctx.fillStyle = primaryHex;
  ctx.font = 'bold 40px "Georgia", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 128, 50);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.sharedAsset = false;
  tex.needsUpdate = true;
  scope.trackTexture(tex);
  return tex;
}

/**
 * Permanent Anchor: 1771 Bowling Green Wrought-Iron Oval Fence, Stone Bench, Brass Plaque & Warm Brazier
 * encircling the Eternal Battery Liberty Oak glowing warmly across all 5 eras.
 */
function buildPermanentAnchorEnsemble(
  kits: SceneKits,
  scope: DisposableScope
): { group: THREE.Group; brazierFlame: THREE.Mesh; lanternGlowMat: THREE.MeshStandardMaterial } {
  const group = new THREE.Group();
  const baseY = nycHeightFn(ANCHOR_X, ANCHOR_Z);
  group.position.set(ANCHOR_X, baseY, ANCHOR_Z);

  const oak = kits.arch.createFlockedResinTree(
    {
      height: 4.5,
      canopyRadius: 2.3,
      trunkColor: '#4c3525',
      foliageColor: '#3f6335',
      tipColor: '#769a50',
      clusters: 9,
      seed: 1776,
      hasLantern: true,
    },
    scope
  );
  group.add(oak);

  const curbMat = kits.materials.createSurfaceMaterial('limestone', { color: '#9f9687' }, scope);
  const ironMat = kits.materials.createResinMaterial(
    { color: '#22262b', metalness: 0.78, roughness: 0.42, dryBrushStrength: 0.16 },
    scope
  );
  const brassMat = kits.materials.createBrassMaterial(scope);

  const fenceGroup = new THREE.Group();
  fenceGroup.scale.set(1.06, 1.0, 0.86);
  group.add(fenceGroup);

  const fenceR = 2.4;
  const gateHalf = 0.15;
  const startAng = Math.PI * 0.5 + gateHalf;
  const arcLen = Math.PI * 2.0 - gateHalf * 2.0;
  const segments = 24;

  const curbGeo = new THREE.TorusGeometry(fenceR, 0.13, 8, 36, arcLen);
  curbGeo.rotateX(Math.PI / 2);
  curbGeo.rotateY(-startAng);
  const curbMesh = new THREE.Mesh(curbGeo, curbMat);
  curbMesh.position.y = 0.08;
  curbMesh.receiveShadow = true;
  curbMesh.castShadow = true;
  fenceGroup.add(curbMesh);

  for (const ry of [0.34, 0.86]) {
    const railGeo = new THREE.TorusGeometry(fenceR, 0.026, 6, 36, arcLen);
    railGeo.rotateX(Math.PI / 2);
    railGeo.rotateY(-startAng);
    const rail = new THREE.Mesh(railGeo, ironMat);
    rail.position.y = ry;
    fenceGroup.add(rail);
  }

  const postGeo = new THREE.CylinderGeometry(0.032, 0.038, 0.94, 6);
  const picketGeo = new THREE.CylinderGeometry(0.014, 0.016, 0.8, 5);
  const shearedStubGeo = new THREE.CylinderGeometry(0.03, 0.034, 0.05, 6);
  for (let i = 0; i <= segments; i++) {
    const ang = startAng + (i / segments) * arcLen;
    const px = Math.cos(ang) * fenceR;
    const pz = Math.sin(ang) * fenceR;
    const isMajor = i % 2 === 0;
    const post = new THREE.Mesh(isMajor ? postGeo : picketGeo, ironMat);
    post.position.set(px, isMajor ? 0.55 : 0.48, pz);
    post.castShadow = true;
    fenceGroup.add(post);
    if (isMajor) {
      const stub = new THREE.Mesh(shearedStubGeo, ironMat);
      stub.position.set(px, 1.03, pz);
      stub.rotation.z = ((i % 3) - 1) * 0.14;
      fenceGroup.add(stub);
    }
  }

  const benchGroup = new THREE.Group();
  benchGroup.position.set(1.42, 0, 1.12);
  benchGroup.rotation.y = -0.68;
  const seat = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.1, 0.42), curbMat);
  seat.position.y = 0.36;
  seat.castShadow = true;
  benchGroup.add(seat);
  for (const sx of [-0.42, 0.42]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.34, 0.36), curbMat);
    leg.position.set(sx, 0.17, 0);
    benchGroup.add(leg);
  }
  group.add(benchGroup);

  const plaquePed = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.72, 0.26), curbMat);
  plaquePed.position.set(-1.32, 0.36, 1.52);
  plaquePed.castShadow = true;
  group.add(plaquePed);
  const plaquePlate = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.04, 0.22), brassMat);
  plaquePlate.position.set(-1.32, 0.74, 1.52);
  plaquePlate.rotation.x = 0.35;
  group.add(plaquePlate);

  const lanternGlowMat = kits.materials.createEmissiveMaterial('#ffae48', 3.9, scope, false);
  const brazierStand = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.18, 0.48, 8), ironMat);
  brazierStand.position.set(1.25, 0.24, -0.55);
  brazierStand.castShadow = true;
  group.add(brazierStand);

  const brazierFlame = new THREE.Mesh(new THREE.DodecahedronGeometry(0.19, 0), lanternGlowMat);
  brazierFlame.position.set(1.25, 0.56, -0.55);
  group.add(brazierFlame);

  const extraPool = kits.arch.createLightPool(5.6, '#ffbb62', 0.55, scope);
  extraPool.position.set(0.4, 0.06, 0.3);
  group.add(extraPool);

  scope.trackObject(group, { trackMaterials: true });
  return { group, brazierFlame, lanternGlowMat };
}

/**
 * Granite Seawall Bulkheads tracing the exact OSM Battery Park crescent & East River retaining edge,
 * plus Liberty Island ferry jetty.
 */
function buildPermanentWaterfrontMasonry(kits: SceneKits, scope: DisposableScope): THREE.Group {
  const group = new THREE.Group();
  const stoneMat = kits.materials.createSurfaceMaterial(
    'limestone',
    { color: '#5c5852', repeat: [3, 1], roughness: 0.9 },
    scope
  );
  const copingMat = kits.materials.createSurfaceMaterial(
    'limestone',
    { color: '#78736a', roughness: 0.88 },
    scope
  );

  // Curved Battery Park seawall & East River granite bulkhead segments matching MANHATTAN_POLY
  const seawallChain: Array<[number, number]> = [
    [-26.6, 5.8],
    [-23.8, 9.2],
    [-20.8, 11.4],
    [-16.4, 14.0],
    [-12.2, 15.7],
    [-6.6, 15.5],
    [-3.6, 10.6],
    [-0.4, 4.6],
    [3.2, -3.4],
    [6.6, -9.8],
    [10.8, -17.2],
    [15.8, -21.8],
    [23.5, -26.8],
  ];

  for (let i = 0; i < seawallChain.length - 1; i++) {
    const [ax, az] = seawallChain[i];
    const [bx, bz] = seawallChain[i + 1];
    const len = Math.hypot(bx - ax, bz - az) + 0.16;
    const yaw = Math.atan2(bx - ax, bz - az);
    const mx = (ax + bx) * 0.5;
    const mz = (az + bz) * 0.5;

    const wallBlock = new THREE.Mesh(new THREE.BoxGeometry(0.65, 1.35, len), stoneMat);
    wallBlock.position.set(mx, 0.22, mz);
    wallBlock.rotation.y = yaw;
    wallBlock.castShadow = true;
    wallBlock.receiveShadow = true;
    group.add(wallBlock);

    const coping = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.14, len + 0.04), copingMat);
    coping.position.set(mx, 0.92, mz);
    coping.rotation.y = yaw;
    coping.receiveShadow = true;
    group.add(coping);
  }

  // Brooklyn waterfront granite seawall along Brooklyn Bridge Park / DUMBO
  const bkSeawall: Array<[number, number]> = [
    [34.5, -17.8],
    [30.5, -15.8],
    [27.8, -13.2],
    [24.0, -12.0],
    [22.6, -8.5],
    [21.4, -5.0],
    [20.2, -0.5],
    [23.2, 1.5],
    [22.8, 5.5],
    [23.4, 10.5],
    [23.2, 16.5],
  ];
  for (let i = 0; i < bkSeawall.length - 1; i++) {
    const [ax, az] = bkSeawall[i];
    const [bx, bz] = bkSeawall[i + 1];
    const len = Math.hypot(bx - ax, bz - az) + 0.16;
    const yaw = Math.atan2(bx - ax, bz - az);
    const block = new THREE.Mesh(new THREE.BoxGeometry(0.65, 1.35, len), stoneMat);
    block.position.set((ax + bx) * 0.5, 0.22, (az + bz) * 0.5);
    block.rotation.y = yaw;
    block.receiveShadow = true;
    group.add(block);
  }

  // Liberty Island western ferry landing jetty
  const jetty = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.34, 0.85), stoneMat);
  jetty.position.set(LIBERTY_X - 3.0, 0.3, LIBERTY_Z - 0.25);
  jetty.castShadow = true;
  group.add(jetty);

  scope.trackObject(group, { trackMaterials: true });
  return group;
}

/**
 * Authentic 11-Point Star-Fort Bastion (Fort Wood, built 1808–1811 — Eras 1..4).
 */
function buildFortWoodStarFort(kits: SceneKits, scope: DisposableScope): THREE.Group {
  const group = new THREE.Group();
  const darkStone = kits.materials.createSurfaceMaterial('red_sandstone', { color: '#6b5c4f' }, scope);
  const trimStone = kits.materials.createSurfaceMaterial('limestone', { color: '#9c9282' }, scope);

  const starShape = new THREE.Shape();
  const points = 11;
  const rOuter = 2.45;
  const rInner = 1.78;
  for (let i = 0; i < points * 2; i++) {
    const ang = (i / (points * 2)) * Math.PI * 2;
    const r = i % 2 === 0 ? rOuter : rInner;
    const sx = Math.cos(ang) * r;
    const sy = Math.sin(ang) * r;
    if (i === 0) starShape.moveTo(sx, sy);
    else starShape.lineTo(sx, sy);
  }
  starShape.closePath();

  const starGeo = new THREE.ExtrudeGeometry(starShape, {
    depth: 1.0,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.06,
    bevelSegments: 2,
  });
  starGeo.rotateX(-Math.PI / 2);
  const starFort = new THREE.Mesh(starGeo, darkStone);
  starFort.castShadow = true;
  starFort.receiveShadow = true;
  group.add(starFort);

  const topSlab = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 1.79, 0.08, 11), trimStone);
  topSlab.position.y = 1.08;
  group.add(topSlab);

  scope.trackObject(group, { trackMaterials: true });
  return group;
}

/**
 * 1776 Bedloe's Island Colonial Quarantine Pest-House & Low Earthwork Battery (Era 0 only).
 */
function buildBedloesPestHouse(kits: SceneKits, scope: DisposableScope): THREE.Group {
  const group = new THREE.Group();
  const earthMat = kits.materials.createSurfaceMaterial('red_sandstone', { color: '#786855' }, scope);
  const turfMat = kits.materials.createResinMaterial({ color: '#4d653f', roughness: 0.9 }, scope);

  const mound = new THREE.Mesh(new THREE.CylinderGeometry(1.65, 2.1, 0.4, 8), earthMat);
  mound.position.y = 0.2;
  mound.receiveShadow = true;
  group.add(mound);

  const parapet = new THREE.Mesh(new THREE.CylinderGeometry(1.58, 1.68, 0.14, 8), turfMat);
  parapet.position.y = 0.44;
  group.add(parapet);

  const cottage = kits.arch.createColonialHouse(
    {
      width: 1.4,
      depth: 1.75,
      height: 1.2,
      roofStyle: 'gable',
      wallSurface: 'clapboard',
      wallColor: '#d4c9b4',
      seed: 1758,
    },
    scope
  );
  cottage.position.y = 0.46;
  group.add(cottage);

  scope.trackObject(group, { trackMaterials: true });
  return group;
}

/**
 * 1776 Fort George (British Star-Bastioned Stone & Earthwork Fort behind Bowling Green, demolished 1790).
 */
function buildFortGeorge(kits: SceneKits, scope: DisposableScope): THREE.Group {
  const group = new THREE.Group();
  const stoneMat = kits.materials.createSurfaceMaterial('limestone', { color: '#8e7f6d' }, scope);
  const turfMat = kits.materials.createResinMaterial({ color: '#4b663e', roughness: 0.9 }, scope);
  const brassMat = kits.materials.createBrassMaterial(scope);
  const woodMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#5c422c' }, scope);

  const fortShape = new THREE.Shape();
  const corners: Array<[number, number]> = [
    [-1.4, -1.2], [-2.05, -1.85], [-1.05, -2.05], [-0.55, -1.35],
    [0.55, -1.35], [1.05, -2.05], [2.05, -1.85], [1.4, -1.2],
    [1.4, 1.2], [2.05, 1.85], [1.05, 2.05], [0.55, 1.35],
    [-0.55, 1.35], [-1.05, 2.05], [-2.05, 1.85], [-1.4, 1.2],
  ];
  corners.forEach(([cx, cz], i) => {
    if (i === 0) fortShape.moveTo(cx, cz);
    else fortShape.lineTo(cx, cz);
  });
  fortShape.closePath();

  const wallGeo = new THREE.ExtrudeGeometry(fortShape, {
    depth: 0.82,
    bevelEnabled: true,
    bevelSize: 0.08,
    bevelThickness: 0.08,
    bevelSegments: 2,
  });
  wallGeo.rotateX(-Math.PI / 2);
  const rampart = new THREE.Mesh(wallGeo, stoneMat);
  rampart.castShadow = true;
  rampart.receiveShadow = true;
  group.add(rampart);

  const turfCap = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.14, 2.3), turfMat);
  turfCap.position.y = 0.88;
  group.add(turfCap);

  const govHouse = kits.arch.createColonialHouse(
    {
      width: 1.55,
      depth: 1.85,
      height: 1.35,
      roofStyle: 'gambrel',
      wallSurface: 'colonial_brick',
      wallColor: '#b5563e',
      seed: 1775,
    },
    scope
  );
  govHouse.position.y = 0.88;
  group.add(govHouse);

  for (let i = 0; i < 4; i++) {
    const cx = -0.9 + i * 0.6;
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.068, 0.42, 7), brassMat);
    barrel.rotation.x = Math.PI / 2 - 0.08;
    barrel.position.set(cx, 1.05, 1.52);
    group.add(barrel);
    const carriage = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.1, 0.24), woodMat);
    carriage.position.set(cx, 0.96, 1.44);
    group.add(carriage);
  }

  group.add(kits.arch.createContactShadow(4.4, 4.4, 0.56, scope));
  scope.trackObject(group, { trackMaterials: true });
  return group;
}

/**
 * Fraunces Tavern (1719, 54 Pearl St — Eras 0..4, Manhattan's oldest surviving building!).
 */
function buildFrauncesTavern(kits: SceneKits, scope: DisposableScope): THREE.Group {
  const group = new THREE.Group();
  const redBrick = kits.materials.createSurfaceMaterial('colonial_brick', { color: '#b85e42', repeat: [2, 2] }, scope);
  const yellowBrick = kits.materials.createSurfaceMaterial('colonial_brick', { color: '#c9a76a', repeat: [2, 2] }, scope);
  const whiteMat = kits.materials.createResinMaterial({ color: '#ede5d5', roughness: 0.72, dryBrushStrength: 0.16 }, scope);
  const slateMat = kits.materials.createResinMaterial({ color: '#39414a', roughness: 0.82 }, scope);
  const winMat = kits.materials.createWindowMaterial('colonial', '#fff2d8', 2.3, scope);

  const w = 1.7;
  const d = 1.35;
  const h = 1.6;

  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), redBrick);
  body.position.y = h * 0.5;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  const eastWall = new THREE.Mesh(new THREE.BoxGeometry(0.06, h, d - 0.04), yellowBrick);
  eastWall.position.set(w * 0.5 + 0.01, h * 0.5, 0);
  group.add(eastWall);

  for (const sz of [-1, 1]) {
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.76, h * 0.68), winMat);
    pane.position.set(0, h * 0.54, sz * (d * 0.5 + 0.025));
    if (sz < 0) pane.rotation.y = Math.PI;
    group.add(pane);
  }
  const eastPane = new THREE.Mesh(new THREE.PlaneGeometry(d * 0.72, h * 0.68), winMat);
  eastPane.position.set(w * 0.5 + 0.05, h * 0.54, 0);
  eastPane.rotation.y = Math.PI / 2;
  group.add(eastPane);

  const cornice = new THREE.Mesh(new THREE.BoxGeometry(w + 0.18, 0.12, d + 0.18), whiteMat);
  cornice.position.y = h + 0.05;
  group.add(cornice);

  const hipRoof = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 1.12, 0.56, 4), slateMat);
  hipRoof.rotation.y = Math.PI / 4;
  hipRoof.scale.set(w / 1.55, 1.0, d / 1.55);
  hipRoof.position.y = h + 0.38;
  hipRoof.castShadow = true;
  group.add(hipRoof);

  const balRail = new THREE.Mesh(new THREE.BoxGeometry(w * 0.56, 0.14, d * 0.52), whiteMat);
  balRail.position.y = h + 0.7;
  group.add(balRail);

  group.add(kits.arch.createContactShadow(w + 0.3, d + 0.3, 0.56, scope));
  scope.trackObject(group, { trackMaterials: true });
  return group;
}

/**
 * St. Paul's Chapel (1766) — Georgian brownstone church with classical portico & tall white wooden spire.
 */
function buildStPaulsChapel(kits: SceneKits, scope: DisposableScope): THREE.Group {
  const group = new THREE.Group();
  const stoneMat = kits.materials.createSurfaceMaterial('red_sandstone', { color: '#9e7c66' }, scope);
  const whiteMat = kits.materials.createResinMaterial(
    { color: '#efe8d8', roughness: 0.72, dryBrushStrength: 0.16 },
    scope
  );
  const slateMat = kits.materials.createResinMaterial({ color: '#3b424c', roughness: 0.82 }, scope);
  const winMat = kits.materials.createWindowMaterial('colonial', '#fff3da', 2.3, scope);

  const nave = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.55, 3.2), stoneMat);
  nave.position.y = 0.775;
  nave.castShadow = true;
  nave.receiveShadow = true;
  group.add(nave);

  const roofShape = new THREE.Shape();
  roofShape.moveTo(-1.15, 0);
  roofShape.lineTo(0, 0.76);
  roofShape.lineTo(1.15, 0);
  roofShape.closePath();
  const roofGeo = new THREE.ExtrudeGeometry(roofShape, {
    depth: 3.36,
    bevelEnabled: true,
    bevelSize: 0.03,
    bevelThickness: 0.03,
  });
  roofGeo.translate(0, 1.56, -1.68);
  const roof = new THREE.Mesh(roofGeo, slateMat);
  roof.castShadow = true;
  group.add(roof);

  for (let i = 0; i < 4; i++) {
    const cx = (i / 3 - 0.5) * 1.65;
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.08, 1.5, 8), whiteMat);
    col.position.set(cx, 0.75, 1.88);
    col.castShadow = true;
    group.add(col);
  }
  const porticoRoof = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.18, 0.62), whiteMat);
  porticoRoof.position.set(0, 1.58, 1.78);
  group.add(porticoRoof);

  for (const sx of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const wz = (i - 1.5) * 0.68;
      const wPane = new THREE.Mesh(new THREE.PlaneGeometry(0.35, 0.68), winMat);
      wPane.position.set(sx * 1.065, 0.86, wz);
      wPane.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2;
      group.add(wPane);
    }
  }

  const baseTower = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.25, 0.92), whiteMat);
  baseTower.position.set(0, 2.28, 1.05);
  baseTower.castShadow = true;
  group.add(baseTower);

  const clockDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.42, 0.88, 8), whiteMat);
  clockDrum.position.set(0, 3.28, 1.05);
  clockDrum.castShadow = true;
  group.add(clockDrum);

  const lanternBell = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.62, 8), winMat);
  lanternBell.position.set(0, 3.98, 1.05);
  group.add(lanternBell);

  const spire = new THREE.Mesh(new THREE.ConeGeometry(0.27, 1.85, 8), whiteMat);
  spire.position.set(0, 5.15, 1.05);
  spire.castShadow = true;
  group.add(spire);

  group.add(kits.arch.createContactShadow(2.6, 3.8, 0.6, scope));
  scope.trackObject(group, { trackMaterials: true });
  return group;
}

/**
 * Procedurally Sculpted Statue of Liberty (Dedicated Oct 28, 1886)
 * Richard Morris Hunt granite pedestal + draped copper->verdigris figure + 7-ray crown + blazing HDR torch.
 */
function buildStatueOfLiberty(
  kits: SceneKits,
  scope: DisposableScope
): {
  group: THREE.Group;
  torchFlame: THREE.Mesh;
  torchLight: THREE.PointLight;
  copperMat: THREE.MeshStandardMaterial;
} {
  const group = new THREE.Group();

  const graniteMat = kits.materials.createSurfaceMaterial(
    'limestone',
    { color: '#c4b8a6', roughness: 0.78 },
    scope
  );
  const copperMat = kits.materials.createResinMaterial(
    { color: '#b86a42', roughness: 0.36, metalness: 0.58, rimStrength: 0.38 },
    scope
  );
  copperMat.normalMap = kits.textures.getSurface('verdigris_copper').normalMap;
  copperMat.normalScale.set(0.55, 0.55);
  const uplightMat = kits.materials.createEmissiveMaterial('#ffdfb0', 1.65, scope);
  const torchMat = kits.materials.createEmissiveMaterial('#ffbe4a', 4.5, scope, false);

  const pedBase = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.95, 2.05), graniteMat);
  pedBase.position.y = 0.475;
  pedBase.castShadow = true;
  pedBase.receiveShadow = true;
  group.add(pedBase);

  const pedMid = new THREE.Mesh(new THREE.BoxGeometry(1.66, 2.0, 1.66), graniteMat);
  pedMid.position.y = 1.92;
  pedMid.castShadow = true;
  pedMid.receiveShadow = true;
  group.add(pedMid);

  const colonnade = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.58, 1.42), uplightMat);
  colonnade.position.y = 3.16;
  group.add(colonnade);
  for (const sx of [-0.64, -0.22, 0.22, 0.64]) {
    for (const sz of [-0.73, 0.73]) {
      const pil = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.64, 0.1), graniteMat);
      pil.position.set(sx, 3.16, sz);
      group.add(pil);
    }
  }
  for (const sz of [-0.64, -0.22, 0.22, 0.64]) {
    for (const sx of [-0.73, 0.73]) {
      const pil = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.64, 0.1), graniteMat);
      pil.position.set(sx, 3.16, sz);
      group.add(pil);
    }
  }

  const pedCap = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.32, 1.82), graniteMat);
  pedCap.position.y = 3.6;
  pedCap.castShadow = true;
  group.add(pedCap);

  const statueGroup = new THREE.Group();
  statueGroup.position.y = 3.76;
  // Bartholdi oriented Lady Liberty Southeast toward incoming Atlantic vessels!
  statueGroup.rotation.y = 0.52;
  group.add(statueGroup);

  const plinth = new THREE.Mesh(new THREE.BoxGeometry(1.08, 0.26, 1.08), copperMat);
  plinth.position.y = 0.13;
  statueGroup.add(plinth);

  const robePts = [
    new THREE.Vector2(0.01, 0.22),
    new THREE.Vector2(0.52, 0.26),
    new THREE.Vector2(0.46, 0.9),
    new THREE.Vector2(0.42, 1.65),
    new THREE.Vector2(0.37, 2.24),
    new THREE.Vector2(0.45, 2.7),
    new THREE.Vector2(0.3, 2.95),
    new THREE.Vector2(0.17, 3.06),
  ];
  const robeGeo = new THREE.LatheGeometry(robePts, 14);
  const robe = new THREE.Mesh(robeGeo, copperMat);
  robe.castShadow = true;
  robe.receiveShadow = true;
  statueGroup.add(robe);

  const sash = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.24, 1.45, 8), copperMat);
  sash.position.set(0.08, 2.12, 0.22);
  sash.rotation.z = -0.34;
  sash.rotation.x = 0.18;
  statueGroup.add(sash);

  const tablet = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.52, 0.1), copperMat);
  tablet.position.set(-0.39, 2.28, 0.26);
  tablet.rotation.z = 0.18;
  tablet.rotation.y = 0.28;
  tablet.castShadow = true;
  statueGroup.add(tablet);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 10), copperMat);
  head.scale.set(0.92, 1.14, 0.98);
  head.position.set(0, 3.26, 0.02);
  head.castShadow = true;
  statueGroup.add(head);

  const diadem = new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.038, 6, 12, Math.PI * 1.2), copperMat);
  diadem.position.set(0, 3.35, 0.05);
  diadem.rotation.x = -0.28;
  diadem.rotation.z = -Math.PI * 0.1;
  statueGroup.add(diadem);

  const spikeGeo = new THREE.ConeGeometry(0.03, 0.34, 5);
  for (let i = 0; i < 7; i++) {
    const a = lerp(-Math.PI * 0.48, Math.PI * 0.48, i / 6);
    const spike = new THREE.Mesh(spikeGeo, copperMat);
    spike.position.set(Math.sin(a) * 0.32, 3.4 + Math.cos(a) * 0.22, 0.06);
    spike.rotation.z = -a;
    statueGroup.add(spike);
  }

  const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 1.44, 8), copperMat);
  arm.position.set(0.43, 3.42, 0.08);
  arm.rotation.z = -0.14;
  arm.castShadow = true;
  statueGroup.add(arm);

  const torchHandle = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.058, 0.44, 8), copperMat);
  torchHandle.position.set(0.52, 4.22, 0.08);
  statueGroup.add(torchHandle);

  const balcony = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.15, 0.13, 10), copperMat);
  balcony.position.set(0.52, 4.46, 0.08);
  statueGroup.add(balcony);

  const torchFlame = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.54, 8), torchMat);
  torchFlame.position.set(0.52, 4.78, 0.08);
  statueGroup.add(torchFlame);

  const torchLight = new THREE.PointLight('#ffbe58', 3.4, 16, 1.6);
  torchLight.position.set(0.52, 4.92, 0.08);
  statueGroup.add(torchLight);

  scope.trackObject(group, { trackMaterials: true });
  return { group, torchFlame, torchLight, copperMat };
}

/**
 * Iconic Brooklyn Bridge (1883) aligned to EXACT real OSM Manhattan & Brooklyn anchorages!
 * Pointed Neo-Gothic double-arch Maine granite towers, catenary steel cables, Roebling diagonal stay web,
 * amber cable necklace lights & real sloped masonry approach ramps plunging straight into Manhattan & Brooklyn streets.
 */
function buildBrooklynBridge(
  kits: SceneKits,
  scope: DisposableScope
): { group: THREE.Group; deckCurve: THREE.CatmullRomCurve3 } {
  const group = new THREE.Group();
  // Exact OSM anchorages from NYC_REAL_ROADS ("Brooklyn Bridge"):
  // Manhattan anchorage (6.2, -17.76) -> Brooklyn anchorage (30.62, -7.76)
  const axM = 6.2;
  const azM = -17.76;
  const axB = 30.62;
  const azB = -7.76;
  const dx = axB - axM;
  const dz = azB - azM;
  const length = Math.hypot(dx, dz); // ~26.4 units!
  const width = 2.05;
  const deckH = 3.15;
  const towerH = 8.4;

  const baseSpan = kits.arch.createBridgeSpan(
    {
      style: 'suspension',
      length,
      width,
      deckHeight: deckH,
      towerHeight: towerH,
      color: '#a3998a',
      lightColor: '#ffd482',
    },
    scope
  );
  group.add(baseSpan);

  const stayMat = kits.materials.createResinMaterial(
    { color: '#6a747e', metalness: 0.72, roughness: 0.36 },
    scope
  );
  const graniteMat = kits.materials.createSurfaceMaterial('limestone', { color: '#9d9486' }, scope);
  const corniceMat = kits.materials.createSurfaceMaterial('limestone', { color: '#b5ac9d' }, scope);

  const buildGothicSpandrelGeo = (): THREE.ExtrudeGeometry => {
    const bayW = width * 0.42;
    const hSpandrel = 1.55;
    const s = new THREE.Shape();
    s.moveTo(-bayW * 0.5, 0);
    s.quadraticCurveTo(-bayW * 0.46, hSpandrel * 0.62, 0, hSpandrel * 0.92);
    s.quadraticCurveTo(bayW * 0.46, hSpandrel * 0.62, bayW * 0.5, 0);
    s.lineTo(bayW * 0.5, hSpandrel);
    s.lineTo(-bayW * 0.5, hSpandrel);
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, {
      depth: 0.86,
      bevelEnabled: true,
      bevelSize: 0.03,
      bevelThickness: 0.03,
      bevelSegments: 1,
    });
    g.rotateY(Math.PI / 2);
    g.translate(-0.43, 0, 0);
    return g;
  };
  const spandrelGeo = buildGothicSpandrelGeo();

  const towerXs = [-length * 0.24, length * 0.24];
  for (const tx of towerXs) {
    for (const bayZ of [-width * 0.21, width * 0.21]) {
      const spandrel = new THREE.Mesh(spandrelGeo, graniteMat);
      spandrel.position.set(tx, towerH * 0.61, bayZ);
      spandrel.castShadow = true;
      group.add(spandrel);
    }

    for (const pz of [-width * 0.46, 0, width * 0.46]) {
      const buttress = new THREE.Mesh(new THREE.BoxGeometry(1.06, deckH + 1.15, 0.32), graniteMat);
      buttress.position.set(tx, (deckH + 1.15) * 0.5, pz);
      buttress.castShadow = true;
      group.add(buttress);
    }
    const midLedge = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.16, width * 1.1), corniceMat);
    midLedge.position.set(tx, towerH * 0.78, 0);
    group.add(midLedge);

    const gothicCrown = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.24, width * 1.18), corniceMat);
    gothicCrown.position.set(tx, towerH + 0.24, 0);
    gothicCrown.castShadow = true;
    group.add(gothicCrown);

    for (const sz of [-width * 0.45, width * 0.45]) {
      for (const dir of [-1, 1]) {
        for (let k = 1; k <= 5; k++) {
          const deckX = tx + dir * k * 1.18;
          if (Math.abs(deckX) > length * 0.48) continue;
          const pTop = new THREE.Vector3(tx, towerH - 0.5, sz);
          const pBot = new THREE.Vector3(deckX, deckH + 0.12, sz);
          const dist = pTop.distanceTo(pBot);
          const mid = pTop.clone().add(pBot).multiplyScalar(0.5);
          const stay = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, dist, 4), stayMat);
          stay.position.copy(mid);
          stay.quaternion.setFromUnitVectors(
            new THREE.Vector3(0, 1, 0),
            pTop.clone().sub(pBot).normalize()
          );
          group.add(stay);
        }
      }
    }
  }

  // Monumental stone masonry anchorages + sloped approach viaduct ramps tying cleanly into Manhattan & Brooklyn streets!
  for (const side of [-1, 1]) {
    const ax = side * length * 0.51;
    const anch = new THREE.Mesh(new THREE.BoxGeometry(2.1, deckH + 0.45, width + 0.9), graniteMat);
    anch.position.set(ax, (deckH + 0.45) * 0.5 - 0.25, 0);
    anch.castShadow = true;
    anch.receiveShadow = true;
    group.add(anch);

    const rampLen = 5.4;
    const ramp = new THREE.Mesh(new THREE.BoxGeometry(rampLen, 0.36, width * 0.88), graniteMat);
    ramp.position.set(side * (length * 0.51 + 0.9 + rampLen * 0.48), deckH * 0.66, 0);
    ramp.rotation.z = -side * 0.28;
    ramp.castShadow = true;
    group.add(ramp);

    for (const off of [2.1, 4.1]) {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(0.55, deckH * 0.62, width * 0.82), graniteMat);
      pier.position.set(side * (length * 0.51 + off), deckH * 0.3, 0);
      group.add(pier);
    }
  }

  const midX = (axM + axB) * 0.5;
  const midZ = (azM + azB) * 0.5;
  const yaw = -Math.atan2(dz, dx);
  group.position.set(midX, 0, midZ);
  group.rotation.y = yaw;

  // Bridge deck curve in world space for animated vehicle traffic!
  const ux = dx / length;
  const uz = dz / length;
  const deckCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(axM - ux * 5.2, nycHeightFn(axM - ux * 5.2, azM - uz * 5.2) + 0.32, azM - uz * 5.2),
    new THREE.Vector3(axM, deckH + 0.22, azM),
    new THREE.Vector3(midX, deckH + 0.42, midZ),
    new THREE.Vector3(axB, deckH + 0.22, azB),
    new THREE.Vector3(axB + ux * 5.2, nycHeightFn(axB + ux * 5.2, azB + uz * 5.2) + 0.32, azB + uz * 5.2),
  ]);

  scope.trackObject(group, { trackMaterials: true });
  return { group, deckCurve };
}

/**
 * Manhattan Bridge (1909, Eras 2..4) — Distinct blue-steel Beaux-Arts suspension bridge just north
 * of Brooklyn Bridge matching nyc_2026_brooklyn_bridge_aerial.jpg, nyc_1976_wtc.jpg & nyc_2026_aerial_night.jpg!
 */
function buildManhattanBridge(
  kits: SceneKits,
  scope: DisposableScope
): { group: THREE.Group; deckCurve: THREE.CatmullRomCurve3 } {
  const group = new THREE.Group();
  // Exact OSM alignment from NYC_REAL_ROADS ("Manhattan Bridge"): (13.85, -34.6) -> (33.28, -16.47)
  const axM = 13.85;
  const azM = -34.6;
  const axB = 33.28;
  const azB = -16.47;
  const dx = axB - axM;
  const dz = azB - azM;
  const length = Math.hypot(dx, dz); // ~26.6 units
  const width = 2.0;
  const deckH = 3.35;
  const towerH = 8.7;

  const baseSpan = kits.arch.createBridgeSpan(
    {
      style: 'suspension',
      length,
      width,
      deckHeight: deckH,
      towerHeight: towerH,
      color: '#5a738a', // Signature Manhattan Bridge steel blue-grey!
      lightColor: '#ffe098',
    },
    scope
  );
  group.add(baseSpan);

  const steelMat = kits.materials.createResinMaterial(
    { color: '#5c7891', metalness: 0.62, roughness: 0.42 },
    scope
  );
  for (const side of [-1, 1]) {
    const ramp = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.36, width * 0.9), steelMat);
    ramp.position.set(side * (length * 0.5 + 2.2), deckH * 0.68, 0);
    ramp.rotation.z = -side * 0.28;
    group.add(ramp);
  }

  const midX = (axM + axB) * 0.5;
  const midZ = (azM + azB) * 0.5;
  group.position.set(midX, 0, midZ);
  group.rotation.y = -Math.atan2(dz, dx);

  const deckCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(axM, deckH + 0.22, azM),
    new THREE.Vector3(midX, deckH + 0.42, midZ),
    new THREE.Vector3(axB, deckH + 0.22, azB),
  ]);

  scope.trackObject(group, { trackMaterials: true });
  return { group, deckCurve };
}

/**
 * Castle Clinton (1811 / 1855 Immigrant Landing Depot) — circular red-sandstone Battery fort.
 */
function buildCastleClinton(kits: SceneKits, scope: DisposableScope): THREE.Group {
  const group = new THREE.Group();
  const stoneMat = kits.materials.createSurfaceMaterial(
    'red_sandstone',
    { color: '#9c5f48', repeat: [3, 1] },
    scope
  );
  const trimMat = kits.materials.createSurfaceMaterial('limestone', { color: '#bfb5a4' }, scope);
  const glowMat = kits.materials.createEmissiveMaterial('#ffc97a', 2.4, scope);

  const outer = new THREE.Mesh(new THREE.CylinderGeometry(1.65, 1.78, 1.1, 20, 1, true), stoneMat);
  outer.position.y = 0.55;
  outer.castShadow = true;
  outer.receiveShadow = true;
  group.add(outer);

  const rim = new THREE.Mesh(new THREE.TorusGeometry(1.65, 0.12, 8, 22), trimMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 1.12;
  group.add(rim);

  const floor = new THREE.Mesh(new THREE.CylinderGeometry(1.58, 1.58, 0.22, 18), trimMat);
  floor.position.y = 0.11;
  group.add(floor);

  const gate = new THREE.Mesh(new THREE.BoxGeometry(0.82, 1.32, 0.58), stoneMat);
  gate.position.set(1.48, 0.66, 0);
  gate.castShadow = true;
  group.add(gate);

  const portalGlow = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.64, 0.62), glowMat);
  portalGlow.position.set(1.48, 0.4, 0);
  group.add(portalGlow);

  const centerLantern = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), glowMat);
  centerLantern.position.y = 0.58;
  group.add(centerLantern);

  group.add(kits.arch.createContactShadow(3.7, 3.7, 0.58, scope));
  scope.trackObject(group, { trackMaterials: true });
  return group;
}

/**
 * Trinity Church (1846) — Dark brownstone Neo-Gothic nave & slender spire facing Wall Street.
 */
function buildTrinityChurch(kits: SceneKits, scope: DisposableScope): THREE.Group {
  const group = new THREE.Group();
  const brownMat = kits.materials.createSurfaceMaterial(
    'red_sandstone',
    { color: '#58443a', roughness: 0.86 },
    scope
  );
  const roofMat = kits.materials.createResinMaterial({ color: '#2b323a', roughness: 0.8 }, scope);
  const winMat = kits.materials.createWindowMaterial('colonial', '#ffd898', 2.4, scope);

  const nave = new THREE.Mesh(new THREE.BoxGeometry(1.65, 1.65, 2.85), brownMat);
  nave.position.y = 0.825;
  nave.castShadow = true;
  nave.receiveShadow = true;
  group.add(nave);

  const roofGeo = new THREE.CylinderGeometry(0.04, 1.25, 2.95, 3);
  roofGeo.rotateX(Math.PI / 2);
  roofGeo.scale(0.85, 0.8, 1);
  const roof = new THREE.Mesh(roofGeo, roofMat);
  roof.position.y = 2.0;
  roof.castShadow = true;
  group.add(roof);

  const tower = new THREE.Mesh(new THREE.BoxGeometry(0.95, 3.4, 0.95), brownMat);
  tower.position.set(0, 1.7, 1.15);
  tower.castShadow = true;
  group.add(tower);

  const roseWin = new THREE.Mesh(new THREE.CircleGeometry(0.26, 10), winMat);
  roseWin.position.set(0, 2.1, 1.64);
  group.add(roseWin);

  for (const sx of [-0.38, 0.38]) {
    for (const sz of [-0.38, 0.38]) {
      const pin = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.62, 4), brownMat);
      pin.position.set(sx, 3.68, 1.15 + sz);
      group.add(pin);
    }
  }

  const spire = new THREE.Mesh(new THREE.ConeGeometry(0.38, 2.85, 8), brownMat);
  spire.position.set(0, 4.82, 1.15);
  spire.castShadow = true;
  group.add(spire);

  group.add(kits.arch.createContactShadow(2.2, 3.4, 0.6, scope));
  scope.trackObject(group, { trackMaterials: true });
  return group;
}

/**
 * The Oculus Transportation Hub (2016) — White Curved Ribbed Dove-Wing Pavilion & Glowing Skylight Spine.
 */
function buildOculusPavilion(kits: SceneKits, scope: DisposableScope): THREE.Group {
  const group = new THREE.Group();
  const whiteSteel = kits.materials.createResinMaterial(
    { color: '#f2f5f8', roughness: 0.42, metalness: 0.18, dryBrushStrength: 0.12, rimStrength: 0.28 },
    scope
  );
  const marbleBase = kits.materials.createSurfaceMaterial('marble', { color: '#e6e2d8' }, scope);
  const spineGlow = kits.materials.createEmissiveMaterial('#fff0d2', 2.45, scope);

  const base = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.62, 0.24, 24), marbleBase);
  base.scale.set(1.52, 1.0, 0.78);
  base.position.y = 0.12;
  base.receiveShadow = true;
  group.add(base);

  const innerCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.95, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.52),
    spineGlow
  );
  innerCore.scale.set(2.0, 1.05, 0.85);
  innerCore.position.y = 0.2;
  group.add(innerCore);

  const ribCount = 11;
  for (let i = 0; i < ribCount; i++) {
    const u = i / (ribCount - 1) - 0.5;
    const xPos = u * 3.6;
    const archScale = 1.0 - u * u * 1.45;
    const wingH = 1.32 + archScale * 1.55;
    const wingSpan = 0.92 + archScale * 0.95;

    for (const side of [-1, 1]) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(xPos, 0.2, side * 0.28),
        new THREE.Vector3(xPos, wingH * 0.48, side * wingSpan * 0.72),
        new THREE.Vector3(xPos, wingH, side * wingSpan),
      ]);
      const ribGeo = new THREE.TubeGeometry(curve, 8, 0.048, 5, false);
      const rib = new THREE.Mesh(ribGeo, whiteSteel);
      rib.castShadow = true;
      group.add(rib);
    }
  }

  group.add(kits.arch.createContactShadow(4.4, 2.6, 0.52, scope));
  scope.trackObject(group, { trackMaterials: true });
  return group;
}

/**
 * 9/11 Memorial Twin Reflecting Pools & Formal Swamp White Oak Grove (2011, Era 4).
 * Crisp white-warm perimeter waterfall edge illumination directly matching nyc_2026_aerial_night.jpg!
 */
function buildMemorialPools(kits: SceneKits, scope: DisposableScope): THREE.Group {
  const group = new THREE.Group();
  const plazaMat = kits.materials.createSurfaceMaterial('limestone', { color: '#c4bdb0' }, scope);
  const parapetMat = kits.materials.createResinMaterial({ color: '#1b2026', roughness: 0.42, metalness: 0.34 }, scope);
  const voidMat = kits.materials.createResinMaterial({ color: '#040810', roughness: 0.1, metalness: 0.28 }, scope);
  // Crisp luminous white-ivory waterfall rim matching nyc_2026_aerial_night.jpg!
  const poolEdgeGlowMat = kits.materials.createEmissiveMaterial('#fff4e0', 2.6, scope);

  const slab = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.16, 5.2), plazaMat);
  slab.position.y = 0.08;
  slab.receiveShadow = true;
  group.add(slab);

  // Two authentic square reflecting pools aligned to OSM Memorial North & South Pools
  for (const [px, pz] of [
    [-0.55, -1.45],
    [0.55, 1.45],
  ] as Array<[number, number]>) {
    const rim = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.2, 1.62), parapetMat);
    rim.position.set(px, 0.18, pz);
    rim.castShadow = true;
    group.add(rim);

    const glowStrip = new THREE.Mesh(new THREE.BoxGeometry(1.44, 0.05, 1.44), poolEdgeGlowMat);
    glowStrip.position.set(px, 0.285, pz);
    group.add(glowStrip);

    const outerWater = new THREE.Mesh(new THREE.BoxGeometry(1.26, 0.06, 1.26), voidMat);
    outerWater.position.set(px, 0.295, pz);
    group.add(outerWater);

    const innerVoid = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.08, 0.62), voidMat);
    innerVoid.position.set(px, 0.28, pz);
    group.add(innerVoid);
  }

  const oakOffsets: Array<[number, number]> = [
    [-1.45, -2.1], [-1.45, -0.4], [-1.45, 0.9], [-1.45, 2.1],
    [1.45, -2.1], [1.45, -0.9], [1.45, 0.4], [1.45, 2.1],
    [0.85, -1.5], [-0.85, 1.5], [0.0, 0.0],
  ];
  for (let i = 0; i < oakOffsets.length; i++) {
    const [ox, oz] = oakOffsets[i];
    const oak = kits.arch.createFlockedResinTree(
      {
        height: 1.05 + (i % 3) * 0.06,
        canopyRadius: 0.42,
        trunkColor: '#4e3c2e',
        foliageColor: '#365830',
        tipColor: '#5c8446',
        clusters: 4,
        seed: 2011 + i * 17,
      },
      scope
    );
    oak.position.set(ox, 0.16, oz);
    group.add(oak);
  }

  scope.trackObject(group, { trackMaterials: true });
  return group;
}

/**
 * Pier A Harbor House (1886–2026, Eras 1..4) — patinated green copper mansard + 4-sided illuminated WWI clock.
 */
function createPierAClockTexture(scope: DisposableScope): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size * 0.5;
  const r = size * 0.45;

  ctx.fillStyle = '#24201c';
  ctx.fillRect(0, 0, size, size);

  const grad = ctx.createRadialGradient(c, c, r * 0.08, c, c, r);
  grad.addColorStop(0.0, '#fff7dc');
  grad.addColorStop(0.68, '#ffe3a3');
  grad.addColorStop(1.0, '#d8a658');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(c, c, r, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#2d241b';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(c, c, r * 0.94, 0, Math.PI * 2);
  ctx.stroke();

  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 - Math.PI / 2;
    const inner = i % 3 === 0 ? r * 0.68 : r * 0.76;
    ctx.lineWidth = i % 3 === 0 ? 4 : 2.5;
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(a) * inner, c + Math.sin(a) * inner);
    ctx.lineTo(c + Math.cos(a) * (r * 0.89), c + Math.sin(a) * (r * 0.89));
    ctx.stroke();
  }

  ctx.lineCap = 'round';
  ctx.lineWidth = 4.5;
  ctx.beginPath();
  ctx.moveTo(c, c);
  ctx.lineTo(c - r * 0.42, c - r * 0.24);
  ctx.stroke();
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.moveTo(c, c);
  ctx.lineTo(c + r * 0.56, c - r * 0.34);
  ctx.stroke();
  ctx.fillStyle = '#261e16';
  ctx.beginPath();
  ctx.arc(c, c, 4.5, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.sharedAsset = false;
  tex.needsUpdate = true;
  scope.trackTexture(tex);
  return tex;
}

function buildPierAHarborHouse(
  kits: SceneKits,
  scope: DisposableScope
): { group: THREE.Group; clockGlowMat: THREE.MeshStandardMaterial } {
  const group = new THREE.Group();
  const pileMat = kits.materials.createResinMaterial({ color: '#453528', roughness: 0.9 }, scope);
  const deckMat = kits.materials.createSurfaceMaterial('limestone', { color: '#9c968b' }, scope);
  const wallMat = kits.materials.createSurfaceMaterial('limestone', { color: '#dfd6c4' }, scope);
  const copperMat = kits.materials.createSurfaceMaterial(
    'verdigris_copper',
    {
      color: '#56a389',
      roughness: 0.5,
      metalness: 0.28,
      emissive: '#224c3e',
      emissiveIntensity: 0.36,
      nightEmissive: true,
      dryBrushStrength: 0.16,
      rimStrength: 0.2,
    },
    scope
  );
  const bronzeBezelMat = kits.materials.createResinMaterial(
    { color: '#2b241d', metalness: 0.72, roughness: 0.38 },
    scope
  );
  const winMat = kits.materials.createWindowMaterial('colonial', '#ffe8be', 2.05, scope);
  const clockTex = createPierAClockTexture(scope);
  const clockGlowMat = new THREE.MeshStandardMaterial({
    map: clockTex,
    emissive: new THREE.Color('#ffe9b2'),
    emissiveMap: clockTex,
    emissiveIntensity: 2.35,
    roughness: 0.28,
    metalness: 0.08,
  });
  scope.trackMaterial(clockGlowMat);

  const len = 3.2;
  const wid = 1.28;

  const deck = new THREE.Mesh(new THREE.BoxGeometry(wid, 0.24, len), deckMat);
  deck.position.set(0, 0.42, len * 0.5);
  deck.castShadow = true;
  deck.receiveShadow = true;
  group.add(deck);

  for (let i = 0; i <= 4; i++) {
    const pz = (i / 4) * (len - 0.2) + 0.1;
    for (const sx of [-wid * 0.42, wid * 0.42]) {
      const pile = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 1.8, 6), pileMat);
      pile.position.set(sx, -0.45, pz);
      group.add(pile);
    }
  }

  const shed = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.88, 1.08, len * 0.82), wallMat);
  shed.position.set(0, 0.54 + 0.54, len * 0.46);
  shed.castShadow = true;
  shed.receiveShadow = true;
  group.add(shed);

  for (const sx of [-1, 1]) {
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(len * 0.72, 0.68), winMat);
    pane.position.set(sx * (wid * 0.44 + 0.02), 1.08, len * 0.46);
    pane.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2;
    group.add(pane);
  }

  const mansard = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.84, 0.5, 4), copperMat);
  mansard.rotation.y = Math.PI / 4;
  mansard.scale.set(wid * 0.8, 1.0, len * 0.58);
  mansard.position.set(0, 1.84, len * 0.46);
  mansard.castShadow = true;
  group.add(mansard);

  const tower = new THREE.Mesh(new THREE.BoxGeometry(0.86, 1.55, 0.86), wallMat);
  tower.position.set(0, 1.32, len - 0.48);
  tower.castShadow = true;
  group.add(tower);

  const towerCornice = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.11, 0.96), copperMat);
  towerCornice.position.set(0, 2.1, len - 0.48);
  group.add(towerCornice);

  const spire = new THREE.Mesh(new THREE.ConeGeometry(0.68, 0.86, 4), copperMat);
  spire.rotation.y = Math.PI / 4;
  spire.position.set(0, 2.58, len - 0.48);
  spire.castShadow = true;
  group.add(spire);

  for (const [ox, oz, ry] of [
    [0, 0.442, 0],
    [0, -0.442, Math.PI],
    [0.442, 0, Math.PI / 2],
    [-0.442, 0, -Math.PI / 2],
  ] as Array<[number, number, number]>) {
    const bezel = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.03, 6, 16), bronzeBezelMat);
    bezel.position.set(ox, 1.72, len - 0.48 + oz);
    bezel.rotation.y = ry;
    group.add(bezel);

    const face = new THREE.Mesh(new THREE.CircleGeometry(0.23, 16), clockGlowMat);
    face.position.set(ox * 1.01, 1.72, len - 0.48 + oz * 1.01);
    face.rotation.y = ry;
    group.add(face);
  }

  const pierGlow = kits.arch.createLightPool(3.2, '#ffd488', 0.44, scope);
  pierGlow.position.set(0, 0.56, len * 0.65);
  group.add(pierGlow);

  scope.trackObject(group, { trackMaterials: true });
  return { group, clockGlowMat };
}

/**
 * Battery Maritime Building (1909, Eras 2..4) — Beaux-Arts verdigris cast-iron ferry terminal.
 */
function buildBatteryMaritimeBuilding(kits: SceneKits, scope: DisposableScope): THREE.Group {
  const group = new THREE.Group();
  const verdigrisMat = kits.materials.createSurfaceMaterial(
    'verdigris_copper',
    { color: '#598e7b', roughness: 0.54, metalness: 0.26 },
    scope
  );
  const darkIron = kits.materials.createResinMaterial(
    { color: '#374449', metalness: 0.62, roughness: 0.46 },
    scope
  );
  const glowMat = kits.materials.createEmissiveMaterial('#ffe0a2', 2.2, scope);

  const w = 3.4;
  const d = 1.65;
  const h = 1.48;

  const deck = new THREE.Mesh(new THREE.BoxGeometry(w + 0.25, 0.34, d + 0.45), darkIron);
  deck.position.y = 0.24;
  group.add(deck);

  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), verdigrisMat);
  body.position.y = 0.4 + h * 0.5;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  for (let i = 0; i < 5; i++) {
    const sx = ((i + 0.5) / 5 - 0.5) * (w * 0.86);
    const archGlow = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.78, 0.12), glowMat);
    archGlow.position.set(sx, 0.86, d * 0.5 + 0.02);
    group.add(archGlow);
    const pil = new THREE.Mesh(new THREE.BoxGeometry(0.12, h + 0.1, 0.2), darkIron);
    pil.position.set(sx + 0.28, 0.4 + h * 0.5, d * 0.5 + 0.03);
    group.add(pil);
  }

  const cornice = new THREE.Mesh(new THREE.BoxGeometry(w + 0.2, 0.16, d + 0.2), darkIron);
  cornice.position.y = 0.4 + h + 0.08;
  group.add(cornice);

  const roofVault = new THREE.Mesh(
    new THREE.CylinderGeometry(d * 0.46, d * 0.46, w * 0.92, 12, 1, false, 0, Math.PI),
    verdigrisMat
  );
  roofVault.rotation.z = Math.PI / 2;
  roofVault.position.y = 0.4 + h + 0.12;
  roofVault.scale.set(1, 0.62, 1);
  roofVault.castShadow = true;
  group.add(roofVault);

  scope.trackObject(group, { trackMaterials: true });
  return group;
}

/**
 * 1886 Victorian Timber South Ferry Slip Headhouse (Era 1 predecessor to Battery Maritime).
 */
function buildVictorianFerrySlips(kits: SceneKits, scope: DisposableScope): THREE.Group {
  const group = new THREE.Group();
  const woodMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#7a5c44' }, scope);
  const roofMat = kits.materials.createResinMaterial({ color: '#42474e', roughness: 0.82 }, scope);
  const glowMat = kits.materials.createEmissiveMaterial('#ffd58a', 2.2, scope);

  const deck = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.28, 1.6), woodMat);
  deck.position.y = 0.28;
  group.add(deck);
  const shed = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.0, 1.2), woodMat);
  shed.position.y = 0.9;
  shed.castShadow = true;
  group.add(shed);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.16, 1.42), roofMat);
  roof.position.y = 1.46;
  group.add(roof);
  for (const sx of [-0.8, 0.8]) {
    const portal = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.65, 0.12), glowMat);
    portal.position.set(sx, 0.78, 0.61);
    group.add(portal);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.5, 1.5), woodMat);
    arm.position.set(sx * 1.5, 0.3, 1.4);
    group.add(arm);
  }
  scope.trackObject(group, { trackMaterials: true });
  return group;
}

/**
 * Sleek Glazed-Steel Whitehall Ferry Terminal (2005, Era 4) serving the Orange Staten Island Ferries.
 */
function buildWhitehallTerminal2005(kits: SceneKits, scope: DisposableScope): THREE.Group {
  const group = new THREE.Group();
  const steelMat = kits.materials.createResinMaterial(
    { color: '#bdd2e2', metalness: 0.58, roughness: 0.34 },
    scope
  );
  const glassMat = kits.materials.createWindowMaterial('modern', '#c8e4f6', 1.75, scope);
  const deckMat = kits.materials.createSurfaceMaterial('limestone', { color: '#8f969e' }, scope);

  const deck = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.34, 1.9), deckMat);
  deck.position.y = 0.25;
  group.add(deck);
  const hall = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.25, 1.45), glassMat);
  hall.position.y = 1.0;
  hall.castShadow = true;
  group.add(hall);
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(3.15, 0.15, 2.05), steelMat);
  canopy.position.set(0, 1.72, 0.16);
  canopy.rotation.x = -0.1;
  canopy.castShadow = true;
  group.add(canopy);

  scope.trackObject(group, { trackMaterials: true });
  return group;
}

/**
 * Alexander Hamilton U.S. Custom House (1907, Eras 2..4) at Bowling Green.
 */
function buildUSCustomHouse(kits: SceneKits, scope: DisposableScope): THREE.Group {
  const group = new THREE.Group();
  const granMat = kits.materials.createSurfaceMaterial('limestone', { color: '#dbd2c3' }, scope);
  const marbleMat = kits.materials.createSurfaceMaterial('marble', { color: '#f0ebe0' }, scope);
  const copperMat = kits.materials.createSurfaceMaterial('verdigris_copper', { color: '#5e9b86' }, scope);
  const winMat = kits.materials.createWindowMaterial('deco', '#ffebb8', 1.8, scope);

  const w = 2.75;
  const d = 1.9;
  const h = 1.75;

  const base = new THREE.Mesh(new THREE.BoxGeometry(w + 0.2, 0.32, d + 0.24), granMat);
  base.position.y = 0.16;
  base.receiveShadow = true;
  group.add(base);

  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), granMat);
  body.position.y = 0.32 + h * 0.5;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  const frontWin = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.84, h * 0.68), winMat);
  frontWin.position.set(0, 0.32 + h * 0.52, d * 0.5 + 0.02);
  group.add(frontWin);

  for (let i = 0; i < 7; i++) {
    const cx = (i / 6 - 0.5) * (w * 0.86);
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.068, h * 0.88, 8), granMat);
    col.position.set(cx, 0.32 + h * 0.44, d * 0.5 + 0.12);
    col.castShadow = true;
    group.add(col);
  }

  const cornice = new THREE.Mesh(new THREE.BoxGeometry(w + 0.24, 0.16, d + 0.3), granMat);
  cornice.position.y = 0.32 + h + 0.07;
  group.add(cornice);

  const mansard = new THREE.Mesh(new THREE.CylinderGeometry(0.74, 1.0, 0.46, 4), copperMat);
  mansard.rotation.y = Math.PI / 4;
  mansard.scale.set(w * 0.6, 1.0, d * 0.6);
  mansard.position.y = 0.32 + h + 0.38;
  mansard.castShadow = true;
  group.add(mansard);

  for (const sx of [-0.95, -0.38, 0.38, 0.95]) {
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.34, 0.22), marbleMat);
    plinth.position.set(sx, 0.17, d * 0.5 + 0.32);
    group.add(plinth);
    const fig = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.24, 6), marbleMat);
    fig.position.set(sx, 0.44, d * 0.5 + 0.32);
    group.add(fig);
  }

  group.add(kits.arch.createContactShadow(w + 0.45, d + 0.55, 0.56, scope));
  scope.trackObject(group, { trackMaterials: true });
  return group;
}

/**
 * 1886–1931 Corrugated Grey-Green Hudson River Pier Shed (Eras 1..2).
 */
function buildHudsonPierShed(length: number, width: number, kits: SceneKits, scope: DisposableScope): THREE.Group {
  const group = new THREE.Group();
  const deckMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#6b5642' }, scope);
  const shedMat = kits.materials.createResinMaterial({ color: '#687872', roughness: 0.72, metalness: 0.24 }, scope);
  const roofMat = kits.materials.createResinMaterial({ color: '#475450', roughness: 0.78 }, scope);
  const glowMat = kits.materials.createEmissiveMaterial('#ffd58c', 1.9, scope);

  const deck = new THREE.Mesh(new THREE.BoxGeometry(width, 0.22, length), deckMat);
  deck.position.set(0, 0.36, length * 0.5);
  deck.castShadow = true;
  group.add(deck);

  const shed = new THREE.Mesh(new THREE.BoxGeometry(width * 0.86, 0.85, length * 0.88), shedMat);
  shed.position.set(0, 0.86, length * 0.48);
  shed.castShadow = true;
  group.add(shed);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(width * 0.92, 0.15, length * 0.9), roofMat);
  roof.position.set(0, 1.34, length * 0.48);
  group.add(roof);

  const endDoor = new THREE.Mesh(new THREE.PlaneGeometry(width * 0.55, 0.52), glowMat);
  endDoor.position.set(0, 0.78, length * 0.93);
  group.add(endDoor);

  scope.trackObject(group, { trackMaterials: true });
  return group;
}

/**
 * 1976 Battery Park City Landfill (Era 3) — sandy-tan excavated WTC "bathtub" lot matching nyc_1976_wtc.jpg!
 */
function buildBatteryParkCityLandfill(kits: SceneKits, scope: DisposableScope): THREE.Group {
  const group = new THREE.Group();
  const sandMat = kits.materials.createSurfaceMaterial('red_sandstone', { color: '#baa98f', repeat: [3, 6] }, scope);
  const concMat = kits.materials.createSurfaceMaterial('limestone', { color: '#8a8c8a' }, scope);

  const w = 5.4;
  const d = 17.5;
  const lot = new THREE.Mesh(new THREE.BoxGeometry(w, 0.88, d), sandMat);
  lot.position.y = 0.08;
  lot.receiveShadow = true;
  lot.castShadow = true;
  group.add(lot);

  const westWall = new THREE.Mesh(new THREE.BoxGeometry(0.32, 1.05, d + 0.2), concMat);
  westWall.position.set(-w * 0.5, 0.12, 0);
  group.add(westWall);
  for (const sz of [-d * 0.5, d * 0.5]) {
    const capWall = new THREE.Mesh(new THREE.BoxGeometry(w + 0.2, 1.05, 0.32), concMat);
    capWall.position.set(0, 0.12, sz);
    group.add(capWall);
  }
  for (let i = 0; i < 5; i++) {
    const mound = new THREE.Mesh(new THREE.ConeGeometry(1.15 + (i % 2) * 0.35, 0.34, 7), sandMat);
    mound.position.set(i % 2 === 0 ? -0.8 : 0.85, 0.62, -6.2 + i * 3.1);
    group.add(mound);
  }

  scope.trackObject(group, { trackMaterials: true });
  return group;
}

/**
 * 2026 Brookfield Place (World Financial Center, 1988) & Winter Garden Atrium (Era 4).
 * Matches nyc_2026_aerial_day.jpg (3 César Pelli rose-granite verdigris-copper-crowned towers)
 * AND nyc_2026_aerial_night.jpg (subtle cool-sapphire illuminated roof crown outlines)!
 */
function buildBrookfieldPlaceBPC(kits: SceneKits, scope: DisposableScope): THREE.Group {
  const group = new THREE.Group();
  const concMat = kits.materials.createSurfaceMaterial('limestone', { color: '#9c9992' }, scope);
  const graniteMat = kits.materials.createSurfaceMaterial('red_sandstone', { color: '#a88e82', repeat: [2, 3] }, scope);
  const copperMat = kits.materials.createSurfaceMaterial(
    'verdigris_copper',
    {
      color: '#5fa18b',
      roughness: 0.48,
      metalness: 0.3,
      emissive: '#254a3e',
      emissiveIntensity: 0.32,
      nightEmissive: true,
    },
    scope
  );
  const crownLineMat = kits.materials.createEmissiveMaterial('#88ccff', 1.85, scope, true);
  const winMat = kits.materials.createWindowMaterial('modern', '#e8d8cc', 1.6, scope);
  const atriumGlow = kits.materials.createEmissiveMaterial('#ffe3a8', 2.25, scope);
  const archFrameMat = kits.materials.createResinMaterial(
    { color: '#e6e9ee', roughness: 0.36, metalness: 0.45 },
    scope
  );

  const w = 4.6;
  const d = 13.8;

  const base = new THREE.Mesh(new THREE.BoxGeometry(w, 0.72, d), concMat);
  base.position.y = 0.08;
  base.receiveShadow = true;
  group.add(base);

  const pelliSpecs: Array<{ z: number; h: number; crown: 'pyramid' | 'dome' | 'vault' }> = [
    { z: -4.2, h: 8.4, crown: 'pyramid' }, // 200 Vesey (3 WFC)
    { z: -0.6, h: 7.0, crown: 'dome' }, // 225 Liberty (2 WFC)
    { z: 3.6, h: 7.2, crown: 'vault' }, // 200 Liberty (1 WFC)
  ];
  for (const p of pelliSpecs) {
    const tw = 2.05;
    const td = 2.05;
    const tower = new THREE.Mesh(new THREE.BoxGeometry(tw, p.h, td), graniteMat);
    tower.position.set(0.4, 0.44 + p.h * 0.5, p.z);
    tower.castShadow = true;
    tower.receiveShadow = true;
    group.add(tower);

    const winCore = new THREE.Mesh(new THREE.BoxGeometry(tw + 0.04, p.h * 0.86, td + 0.04), winMat);
    winCore.position.set(0.4, 0.44 + p.h * 0.5, p.z);
    group.add(winCore);

    const topY = 0.44 + p.h;
    // Subtle luminous roof crown edge ring matching nyc_2026_aerial_night.jpg!
    const crownEdge = new THREE.Mesh(new THREE.BoxGeometry(tw + 0.08, 0.08, td + 0.08), crownLineMat);
    crownEdge.position.set(0.4, topY + 0.02, p.z);
    group.add(crownEdge);

    if (p.crown === 'pyramid') {
      const cap = new THREE.Mesh(new THREE.ConeGeometry(1.36, 1.6, 4), copperMat);
      cap.rotation.y = Math.PI / 4;
      cap.position.set(0.4, topY + 0.8, p.z);
      cap.castShadow = true;
      group.add(cap);
    } else if (p.crown === 'dome') {
      const cap = new THREE.Mesh(
        new THREE.SphereGeometry(1.02, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55),
        copperMat
      );
      cap.position.set(0.4, topY, p.z);
      cap.castShadow = true;
      group.add(cap);
    } else {
      const step1 = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.48, 1.68), copperMat);
      step1.position.set(0.4, topY + 0.24, p.z);
      group.add(step1);
      const step2 = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.48, 1.12), copperMat);
      step2.position.set(0.4, topY + 0.72, p.z);
      group.add(step2);
    }
  }

  // 10-Story Arched-Glass Winter Garden Atrium between 2 WFC & 1 WFC facing the Hudson River!
  const wgGroup = new THREE.Group();
  wgGroup.position.set(-0.5, 0.44, 1.5);
  const wgLen = 2.4;
  const wgRad = 1.08;

  const wgLower = new THREE.Mesh(new THREE.BoxGeometry(wgLen, 0.78, wgRad * 1.94), atriumGlow);
  wgLower.position.y = 0.39;
  wgGroup.add(wgLower);

  const vault = new THREE.Mesh(
    new THREE.CylinderGeometry(wgRad, wgRad, wgLen, 18, 1, false, 0, Math.PI),
    atriumGlow
  );
  vault.rotation.z = Math.PI / 2;
  vault.position.y = 0.78;
  wgGroup.add(vault);

  const endArchGeo = new THREE.CircleGeometry(wgRad * 0.99, 18, 0, Math.PI);
  for (const sx of [-1, 1]) {
    const endFace = new THREE.Mesh(endArchGeo, atriumGlow);
    endFace.position.set(sx * (wgLen * 0.5 + 0.015), 0.78, 0);
    endFace.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2;
    wgGroup.add(endFace);
  }
  const ribGeo = new THREE.TorusGeometry(wgRad + 0.02, 0.038, 6, 18, Math.PI);
  for (let r = 0; r < 5; r++) {
    const rx = lerp(-wgLen * 0.48, wgLen * 0.48, r / 4);
    const rib = new THREE.Mesh(ribGeo, archFrameMat);
    rib.rotation.y = Math.PI / 2;
    rib.position.set(rx, 0.78, 0);
    wgGroup.add(rib);
  }
  group.add(wgGroup);

  const wgPool = kits.arch.createLightPool(4.8, '#ffd894', 0.5, scope);
  wgPool.position.set(-1.35, 0.48, 1.5);
  group.add(wgPool);

  for (let i = 0; i < 6; i++) {
    const tz = -5.2 + i * 2.1;
    const tree = kits.arch.createFlockedResinTree(
      {
        height: 1.4,
        canopyRadius: 0.55,
        foliageColor: '#2d4629',
        tipColor: '#48683e',
        clusters: 4,
        seed: 1988 + i * 13,
      },
      scope
    );
    tree.position.set(-1.55, 0.44, tz);
    group.add(tree);
  }

  scope.trackObject(group, { trackMaterials: true });
  return group;
}

/**
 * 1976 WTC Plaza Low-Rise New Formalist Building (4 WTC, 5 WTC, 6 WTC — Era 3).
 */
function buildWtcPlazaLowRise(
  w: number,
  d: number,
  h: number,
  kits: SceneKits,
  scope: DisposableScope
): THREE.Group {
  const group = new THREE.Group();
  const darkAlum = kits.materials.createResinMaterial(
    { color: '#2a2d33', metalness: 0.65, roughness: 0.42 },
    scope
  );
  const winMat = kits.materials.createWindowMaterial('modern', '#ffdba8', 1.55, scope);

  const core = new THREE.Mesh(new THREE.BoxGeometry(w * 0.94, h * 0.94, d * 0.94), winMat);
  core.position.y = h * 0.5;
  group.add(core);

  const finN = 6;
  for (let i = 0; i < finN; i++) {
    const f = (i / (finN - 1) - 0.5) * (w * 0.94);
    for (const sz of [-d * 0.5, d * 0.5]) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.07, h, 0.07), darkAlum);
      fin.position.set(f, h * 0.5, sz);
      group.add(fin);
    }
  }
  const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, 0.16, d + 0.08), darkAlum);
  roof.position.y = h + 0.04;
  roof.castShadow = true;
  group.add(roof);

  group.add(kits.arch.createContactShadow(w + 0.25, d + 0.25, 0.55, scope));
  scope.trackObject(group, { trackMaterials: true });
  return group;
}

function toneDownSupportingTowerCrown(tower: THREE.Group, maxEmissive = 0.65): void {
  tower.traverse((child) => {
    if (child instanceof THREE.Mesh && child.material instanceof THREE.MeshStandardMaterial) {
      if (!child.material.emissiveMap && child.material.emissiveIntensity > 1.5) {
        child.material.emissiveIntensity = maxEmissive;
      }
    }
  });
}

/**
 * Bespoke reflective sapphire-silver curtain-wall facade textures for 1,776-ft One World Trade Center.
 */
function createOneWtcFacadeMaps(scope: DisposableScope): {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const cAlb = document.createElement('canvas');
  cAlb.width = size;
  cAlb.height = size;
  const ctxA = cAlb.getContext('2d')!;

  const cEm = document.createElement('canvas');
  cEm.width = size;
  cEm.height = size;
  const ctxE = cEm.getContext('2d')!;

  const cR = document.createElement('canvas');
  cR.width = size;
  cR.height = size;
  const ctxR = cR.getContext('2d')!;

  let seed = 20141776;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const albGrad = ctxA.createLinearGradient(0, 0, 0, size);
  albGrad.addColorStop(0.0, '#789cc0');
  albGrad.addColorStop(0.45, '#5a7898');
  albGrad.addColorStop(1.0, '#45607c');
  ctxA.fillStyle = albGrad;
  ctxA.fillRect(0, 0, size, size);

  const emBase = ctxE.createLinearGradient(0, 0, 0, size);
  emBase.addColorStop(0.0, '#365474');
  emBase.addColorStop(0.5, '#253d58');
  emBase.addColorStop(1.0, '#1a2d44');
  ctxE.fillStyle = emBase;
  ctxE.fillRect(0, 0, size, size);

  ctxR.fillStyle = '#484848';
  ctxR.fillRect(0, 0, size, size);

  const cols = 10;
  const rows = 18;
  const cellW = size / cols;
  const cellH = size / rows;

  for (let r = 0; r < rows; r++) {
    const isMech = r === 1 || r === 9 || r === 16;
    const floorWarm = rand();

    ctxA.fillStyle = 'rgba(186, 210, 232, 0.34)';
    ctxA.fillRect(0, r * cellH, size, Math.max(2, cellH * 0.14));
    ctxR.fillStyle = '#888888';
    ctxR.fillRect(0, r * cellH, size, Math.max(2, cellH * 0.14));

    if (isMech) {
      ctxA.fillStyle = 'rgba(26, 40, 58, 0.58)';
      ctxA.fillRect(0, r * cellH + cellH * 0.14, size, cellH * 0.86);
      ctxE.fillStyle = '#152438';
      ctxE.fillRect(0, r * cellH, size, cellH);
      continue;
    }

    let c = 0;
    while (c < cols) {
      const litCluster = rand() < 0.42;
      if (litCluster) {
        const runLen = 2 + Math.floor(rand() * 3);
        const coolOffice = floorWarm < 0.65;
        const suiteLum = 0.7 + rand() * 0.3;
        for (let k = 0; k < runLen && c + k < cols; k++) {
          const x = (c + k) * cellW + 2;
          const y = r * cellH + cellH * 0.2;
          const w = cellW - 4;
          const h = cellH * 0.68;

          ctxA.fillStyle = coolOffice ? '#8eb4d6' : '#c2b69e';
          ctxA.fillRect(x, y, w, h);

          const eGrad = ctxE.createLinearGradient(x, y, x, y + h);
          if (coolOffice) {
            eGrad.addColorStop(0.0, `rgba(176, 218, 255, ${(0.84 * suiteLum).toFixed(2)})`);
            eGrad.addColorStop(0.6, `rgba(214, 238, 255, ${(0.96 * suiteLum).toFixed(2)})`);
            eGrad.addColorStop(1.0, `rgba(148, 198, 240, ${(0.74 * suiteLum).toFixed(2)})`);
          } else {
            eGrad.addColorStop(0.0, `rgba(255, 224, 168, ${(0.84 * suiteLum).toFixed(2)})`);
            eGrad.addColorStop(0.6, `rgba(255, 238, 200, ${(0.95 * suiteLum).toFixed(2)})`);
            eGrad.addColorStop(1.0, `rgba(220, 186, 130, ${(0.72 * suiteLum).toFixed(2)})`);
          }
          ctxE.fillStyle = eGrad;
          ctxE.fillRect(x, y, w, h);
        }
        c += runLen + 1;
      } else {
        const x = c * cellW + 2;
        const y = r * cellH + cellH * 0.2;
        const w = cellW - 4;
        const h = cellH * 0.68;
        const shift = Math.floor((rand() - 0.5) * 20);
        ctxA.fillStyle = `rgb(${84 + shift},${116 + shift},${150 + shift})`;
        ctxA.fillRect(x, y, w, h);
        c += 1;
      }
    }
  }

  ctxA.fillStyle = 'rgba(182, 206, 228, 0.28)';
  ctxR.fillStyle = '#929292';
  for (let c = 0; c < cols; c++) {
    ctxA.fillRect(c * cellW, 0, 2, size);
    ctxR.fillRect(c * cellW, 0, 2, size);
  }

  const makeTex = (canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    if (isColor) t.colorSpace = THREE.SRGBColorSpace;
    t.userData.sharedAsset = false;
    t.needsUpdate = true;
    scope.trackTexture(t);
    return t;
  };

  return {
    map: makeTex(cAlb, true),
    emissiveMap: makeTex(cEm, true),
    roughnessMap: makeTex(cR, false),
  };
}

/**
 * Museum-grade bespoke One World Trade Center (1,776 ft, Era 4 / 2026).
 * Sculpted SOM 8-facet tapering sapphire-silver glass antiprism scaled harmoniously to real OSM NYC!
 */
function buildOneWorldTradeCenter(
  kits: SceneKits,
  scope: DisposableScope
): {
  group: THREE.Group;
  glassMat: THREE.MeshStandardMaterial;
  redBeaconMat: THREE.MeshStandardMaterial;
} {
  const group = new THREE.Group();

  const baseH = 2.15;
  const shaftH = 14.75;
  const parapetY = baseH + shaftH; // 16.9
  const rBot = 1.65; // ~2.33 unit square base matching real One WTC prominence in OSM scale
  const rTop = 1.04; // graceful tapering 45°-rotated square parapet

  const facadeMaps = createOneWtcFacadeMaps(scope);

  const glassMat = new THREE.MeshStandardMaterial({
    color: '#d4e8fa',
    map: facadeMaps.map,
    roughnessMap: facadeMaps.roughnessMap,
    roughness: 0.28,
    metalness: 0.56,
    emissive: new THREE.Color('#ffffff'),
    emissiveMap: facadeMaps.emissiveMap,
    emissiveIntensity: 1.0,
  });
  glassMat.customProgramCacheKey = () => 'one_wtc_sapphire_fresnel_v2';
  glassMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWtcWorldPos;\nvarying vec3 vWtcWorldNormal;')
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vWtcWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWtcWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWtcWorldPos;\nvarying vec3 vWtcWorldNormal;')
      .replace(
        '#include <dithering_fragment>',
        `vec3 wtcV = normalize(cameraPosition - vWtcWorldPos);
        vec3 wtcN = normalize(vWtcWorldNormal);
        float wtcFresnel = pow(1.0 - max(dot(wtcN, wtcV), 0.0), 2.8);
        gl_FragColor.rgb += vec3(0.38, 0.66, 0.94) * wtcFresnel * 0.44;
        #include <dithering_fragment>`
      );
  };
  scope.trackMaterial(glassMat);

  const silverChamferMat = new THREE.MeshStandardMaterial({
    color: '#d8e8f6',
    roughness: 0.24,
    metalness: 0.82,
    emissive: new THREE.Color('#7eb4de'),
    emissiveIntensity: 0.52,
  });
  scope.trackMaterial(silverChamferMat);

  const podiumMat = new THREE.MeshStandardMaterial({
    color: '#6b87a4',
    roughness: 0.34,
    metalness: 0.54,
    emissive: new THREE.Color('#28425e'),
    emissiveIntensity: 0.36,
  });
  scope.trackMaterial(podiumMat);

  const lobbyGlowMat = kits.materials.createEmissiveMaterial('#ffebc4', 2.2, scope);
  const parapetGlowMat = kits.materials.createEmissiveMaterial('#a6e2ff', 1.85, scope);
  const spireWhiteMat = kits.materials.createEmissiveMaterial('#e4f5ff', 3.2, scope);
  const redBeaconMat = kits.materials.createEmissiveMaterial('#ff3b30', 3.6, scope);

  const podW = rBot * Math.SQRT2;
  const podium = new THREE.Mesh(new THREE.BoxGeometry(podW, baseH, podW), podiumMat);
  podium.position.y = baseH * 0.5;
  podium.castShadow = true;
  podium.receiveShadow = true;
  group.add(podium);

  for (let f = 1; f <= 4; f++) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(podW + 0.07, 0.055, podW + 0.07), silverChamferMat);
    fin.position.y = (f / 5) * baseH;
    group.add(fin);
  }
  const lobbyBand = new THREE.Mesh(new THREE.BoxGeometry(podW + 0.04, 0.46, podW * 0.62), lobbyGlowMat);
  lobbyBand.position.y = 0.32;
  group.add(lobbyBand);
  const lobbyBandZ = new THREE.Mesh(new THREE.BoxGeometry(podW * 0.62, 0.46, podW + 0.04), lobbyGlowMat);
  lobbyBandZ.position.y = 0.32;
  group.add(lobbyBandZ);

  const botCorners: THREE.Vector3[] = [];
  const topCorners: THREE.Vector3[] = [];
  for (let i = 0; i < 4; i++) {
    const aBot = Math.PI * 0.25 + i * (Math.PI * 0.5);
    const aTop = i * (Math.PI * 0.5);
    botCorners.push(new THREE.Vector3(Math.cos(aBot) * rBot, baseH, Math.sin(aBot) * rBot));
    topCorners.push(new THREE.Vector3(Math.cos(aTop) * rTop, parapetY, Math.sin(aTop) * rTop));
  }

  const positions: number[] = [];
  const uvs: number[] = [];
  const pushTri = (
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    ua: [number, number],
    ub: [number, number],
    uc: [number, number]
  ) => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    uvs.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
  };

  for (let i = 0; i < 4; i++) {
    const b0 = botCorners[i];
    const b1 = botCorners[(i + 1) % 4];
    const t0 = topCorners[i];
    const t1 = topCorners[(i + 1) % 4];
    pushTri(b0, t1, b1, [0.0, 0.0], [0.65, 3.2], [1.3, 0.0]);
    pushTri(t0, t1, b0, [0.0, 3.2], [1.0, 3.2], [0.5, 0.0]);
  }

  const shaftGeo = new THREE.BufferGeometry();
  shaftGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  shaftGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  shaftGeo.computeVertexNormals();
  scope.trackGeometry(shaftGeo);

  const shaftMesh = new THREE.Mesh(shaftGeo, glassMat);
  shaftMesh.castShadow = true;
  shaftMesh.receiveShadow = true;
  group.add(shaftMesh);

  const upVec = new THREE.Vector3(0, 1, 0);
  const addEdgeBar = (p0: THREE.Vector3, p1: THREE.Vector3, radius: number) => {
    const len = p0.distanceTo(p1);
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 6), silverChamferMat);
    bar.position.copy(p0).add(p1).multiplyScalar(0.5);
    bar.quaternion.setFromUnitVectors(upVec, p1.clone().sub(p0).normalize());
    group.add(bar);
  };
  for (let i = 0; i < 4; i++) {
    addEdgeBar(botCorners[i], topCorners[i], 0.036);
    addEdgeBar(botCorners[i], topCorners[(i + 1) % 4], 0.036);
    addEdgeBar(topCorners[i], topCorners[(i + 1) % 4], 0.042);
  }

  const roofCap = new THREE.Mesh(new THREE.CylinderGeometry(rTop * 0.98, rTop * 1.0, 0.24, 4), silverChamferMat);
  roofCap.position.y = parapetY + 0.1;
  group.add(roofCap);

  const parapetRing = new THREE.Mesh(new THREE.TorusGeometry(rTop * 0.66, 0.06, 8, 20), parapetGlowMat);
  parapetRing.rotation.x = Math.PI / 2;
  parapetRing.position.y = parapetY + 0.3;
  group.add(parapetRing);

  const commRing = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.72, 0.36, 12), silverChamferMat);
  commRing.position.y = parapetY + 0.38;
  group.add(commRing);

  const spireH = 4.65;
  const spireBaseY = parapetY + 0.54;
  const spireShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.14, spireH, 10), silverChamferMat);
  spireShaft.position.y = spireBaseY + spireH * 0.5;
  group.add(spireShaft);

  const spireGlowSleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.092, 1.2, 10), spireWhiteMat);
  spireGlowSleeve.position.y = spireBaseY + spireH * 0.64;
  group.add(spireGlowSleeve);

  for (const frac of [0.22, 0.48, 0.8]) {
    const collar = new THREE.Mesh(
      new THREE.TorusGeometry(lerp(0.15, 0.068, frac), 0.022, 6, 12),
      silverChamferMat
    );
    collar.rotation.x = Math.PI / 2;
    collar.position.y = spireBaseY + spireH * frac;
    group.add(collar);
  }

  const whiteTip = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 10), spireWhiteMat);
  whiteTip.position.y = spireBaseY + spireH + 0.04;
  group.add(whiteTip);

  const redTip = new THREE.Mesh(new THREE.SphereGeometry(0.095, 10, 10), redBeaconMat);
  redTip.position.y = spireBaseY + spireH + 0.22;
  group.add(redTip);

  group.add(kits.arch.createContactShadow(podW + 0.55, podW + 0.55, 0.6, scope));
  scope.trackObject(group, { trackMaterials: true });
  return { group, glassMat, redBeaconMat };
}

/**
 * 1976 Industrial Container Pier & Red-Orange Gantry Crane.
 */
function buildContainerPierCrane(kits: SceneKits, scope: DisposableScope): THREE.Group {
  const group = new THREE.Group();
  const concMat = kits.materials.createSurfaceMaterial('limestone', { color: '#7d8084' }, scope);
  const craneMat = kits.materials.createResinMaterial(
    { color: '#c44c34', metalness: 0.45, roughness: 0.46, dryBrushStrength: 0.14 },
    scope
  );
  const lampMat = kits.materials.createEmissiveMaterial('#ffe4a8', 3.0, scope);

  const deck = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.42, 5.8), concMat);
  deck.position.set(0, 0.38, 2.9);
  deck.castShadow = true;
  deck.receiveShadow = true;
  group.add(deck);

  for (const sx of [-1.1, 1.1]) {
    for (const sz of [1.6, 3.6]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 3.3, 0.16), craneMat);
      leg.position.set(sx, 2.2, sz);
      leg.castShadow = true;
      group.add(leg);
    }
  }
  const boom = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.26, 5.6), craneMat);
  boom.position.set(0, 3.85, 4.0);
  boom.castShadow = true;
  group.add(boom);

  const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.22, 2.2), craneMat);
  crossBeam.position.set(0, 3.55, 2.6);
  group.add(crossBeam);

  const flood = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.12, 0.2), lampMat);
  flood.position.set(0, 3.68, 4.9);
  group.add(flood);

  const colors = ['#9e4032', '#33577a', '#c9933c', '#3c6e58'];
  for (let i = 0; i < 6; i++) {
    const cMat = kits.materials.createResinMaterial({ color: colors[i % colors.length], roughness: 0.65 }, scope);
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.4, 1.2), cMat);
    box.position.set(i % 2 === 0 ? -0.78 : 0.66, 0.8 + Math.floor(i / 4) * 0.41, 0.9 + (i % 3) * 1.38);
    box.castShadow = true;
    group.add(box);
  }

  scope.trackObject(group, { trackMaterials: true });
  return group;
}

/**
 * 2026 Terraced Lush Green Battery & Brooklyn Bridge Park Eco-Pier with Timber Decking & Solar Bollards.
 */
function buildEcoPier(length: number, width: number, kits: SceneKits, scope: DisposableScope): THREE.Group {
  const group = new THREE.Group();
  const deckMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#78624a' }, scope);
  const granMat = kits.materials.createSurfaceMaterial('limestone', { color: '#6b6d6a' }, scope);
  const turfMat = kits.materials.createFoliageMaterial('#2d4d2b', scope);
  const bollardGlow = kits.materials.createEmissiveMaterial('#66d8ce', 1.25, scope);
  const warmGlow = kits.materials.createEmissiveMaterial('#ffd58c', 1.85, scope);

  const base = new THREE.Mesh(new THREE.BoxGeometry(width, 0.42, length), granMat);
  base.position.set(0, 0.35, length * 0.5);
  base.castShadow = true;
  base.receiveShadow = true;
  group.add(base);

  const board = new THREE.Mesh(new THREE.BoxGeometry(width * 0.92, 0.09, length * 0.96), deckMat);
  board.position.set(0, 0.59, length * 0.5);
  board.receiveShadow = true;
  group.add(board);

  for (let i = 0; i < 2; i++) {
    const moundGeo = new THREE.CylinderGeometry(width * 0.28, width * 0.36, 0.22, 12);
    const pos = moundGeo.attributes.position;
    const cols = new Float32Array(pos.count * 3);
    for (let k = 0; k < pos.count; k++) {
      cols[k * 3] = 0.85;
      cols[k * 3 + 1] = 1.0;
      cols[k * 3 + 2] = 0.82;
    }
    moundGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    const mound = new THREE.Mesh(moundGeo, turfMat);
    mound.position.set(0, 0.72, length * (0.28 + i * 0.42));
    mound.scale.set(1, 1, 1.75);
    group.add(mound);

    const miniTree = kits.arch.createFlockedResinTree(
      {
        height: 1.4,
        canopyRadius: 0.62,
        foliageColor: '#3d6639',
        tipColor: '#6f9c58',
        clusters: 5,
        seed: 2026 + i * 19,
      },
      scope
    );
    miniTree.position.set(0, 0.78, length * (0.28 + i * 0.42));
    group.add(miniTree);
  }

  for (let i = 0; i <= 4; i++) {
    const bz = (i / 4) * (length - 0.5) + 0.25;
    for (const sx of [-1, 1]) {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.24, 6), warmGlow);
      b.position.set(sx * width * 0.42, 0.74, bz);
      group.add(b);
    }
  }
  const cyanEdge = new THREE.Mesh(new THREE.BoxGeometry(width + 0.05, 0.07, length), bollardGlow);
  cyanEdge.position.set(0, 0.5, length * 0.5);
  group.add(cyanEdge);

  scope.trackObject(group, { trackMaterials: true });
  return group;
}

/**
 * Custom Harbor Vessels: Steam Immigrant Liner, Wooden Skiff, Paddle-Wheel Ferry,
 * Harbor Tugboat, Orange Staten Island Ferry & Sightseeing Helicopter.
 */
function buildSteamImmigrantLiner(kits: SceneKits, scope: DisposableScope): THREE.Group {
  const group = new THREE.Group();
  const hullMat = kits.materials.createResinMaterial({ color: '#1f252c', roughness: 0.65 }, scope);
  const deckMat = kits.materials.createResinMaterial({ color: '#ebe4d6', roughness: 0.72 }, scope);
  const funnelMat = kits.materials.createResinMaterial({ color: '#b83c2e', roughness: 0.65 }, scope);
  const portholeMat = kits.materials.createEmissiveMaterial('#ffd588', 2.4, scope);

  const hull = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.48, 3.2), hullMat);
  hull.position.y = 0.22;
  hull.castShadow = true;
  group.add(hull);

  const bow = new THREE.Mesh(new THREE.ConeGeometry(0.5, 0.9, 4), hullMat);
  bow.rotation.x = Math.PI / 2;
  bow.rotation.y = Math.PI / 4;
  bow.position.set(0, 0.24, 2.02);
  group.add(bow);

  const superStruct = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.36, 2.15), deckMat);
  superStruct.position.y = 0.62;
  superStruct.castShadow = true;
  group.add(superStruct);

  const glowStrip = new THREE.Mesh(new THREE.BoxGeometry(0.81, 0.11, 1.95), portholeMat);
  glowStrip.position.y = 0.64;
  group.add(glowStrip);

  for (const fz of [-0.45, 0.42]) {
    const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.15, 0.85, 8), funnelMat);
    stack.position.set(0, 1.12, fz);
    stack.rotation.x = -0.14;
    group.add(stack);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.145, 0.18, 8), hullMat);
    cap.position.set(0, 1.48, fz - 0.05);
    cap.rotation.x = -0.14;
    group.add(cap);
  }

  scope.trackObject(group, { trackMaterials: true });
  return group;
}

function buildWoodenSkiff(kits: SceneKits, scope: DisposableScope): THREE.Group {
  const group = new THREE.Group();
  const woodMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#7b5535' }, scope);
  const lanternMat = kits.materials.createEmissiveMaterial('#ffb758', 3.0, scope);

  const hull = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.16, 0.92), woodMat);
  hull.position.y = 0.08;
  group.add(hull);
  const bow = new THREE.Mesh(new THREE.ConeGeometry(0.19, 0.34, 4), woodMat);
  bow.rotation.x = Math.PI / 2;
  bow.rotation.y = Math.PI / 4;
  bow.position.set(0, 0.09, 0.62);
  group.add(bow);
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.055, 6, 6), lanternMat);
  lamp.position.set(0, 0.24, 0.36);
  group.add(lamp);

  scope.trackObject(group, { trackMaterials: true });
  return group;
}

function buildPaddleWheelFerry(
  kits: SceneKits,
  scope: DisposableScope
): { group: THREE.Group; wheels: THREE.Mesh[] } {
  const group = new THREE.Group();
  const hullMat = kits.materials.createResinMaterial({ color: '#473326', roughness: 0.78 }, scope);
  const whiteMat = kits.materials.createResinMaterial({ color: '#ece4d4', roughness: 0.68 }, scope);
  const wheelMat = kits.materials.createResinMaterial({ color: '#b84834', roughness: 0.65 }, scope);
  const stackMat = kits.materials.createResinMaterial({ color: '#24272c', roughness: 0.55 }, scope);
  const winMat = kits.materials.createEmissiveMaterial('#ffd582', 2.4, scope);

  const hull = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.28, 2.45), hullMat);
  hull.position.y = 0.12;
  hull.castShadow = true;
  group.add(hull);

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.42, 1.85), whiteMat);
  cabin.position.y = 0.46;
  cabin.castShadow = true;
  group.add(cabin);

  const wins = new THREE.Mesh(new THREE.BoxGeometry(0.79, 0.16, 1.56), winMat);
  wins.position.y = 0.48;
  group.add(wins);

  const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, 0.72, 8), stackMat);
  stack.position.set(0, 0.96, 0.1);
  group.add(stack);

  const wheels: THREE.Mesh[] = [];
  for (const sx of [-0.54, 0.54]) {
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.14, 10), wheelMat);
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(sx, 0.26, 0);
    group.add(wheel);
    wheels.push(wheel);
  }

  scope.trackObject(group, { trackMaterials: true });
  return { group, wheels };
}

function buildHarborTugboat(kits: SceneKits, scope: DisposableScope): THREE.Group {
  const group = new THREE.Group();
  const hullMat = kits.materials.createResinMaterial({ color: '#8f2e24', roughness: 0.68 }, scope);
  const deckMat = kits.materials.createResinMaterial({ color: '#e6dfd0', roughness: 0.7 }, scope);
  const stackMat = kits.materials.createResinMaterial({ color: '#26292e', roughness: 0.55 }, scope);
  const glowMat = kits.materials.createEmissiveMaterial('#ffe2a0', 2.6, scope);

  const hull = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.3, 1.58), hullMat);
  hull.position.y = 0.14;
  hull.castShadow = true;
  group.add(hull);

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.42, 0.74), deckMat);
  cabin.position.set(0, 0.46, 0.15);
  cabin.castShadow = true;
  group.add(cabin);

  const win = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.14, 0.56), glowMat);
  win.position.set(0, 0.52, 0.18);
  group.add(win);

  const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, 0.56, 8), stackMat);
  stack.position.set(0, 0.72, -0.34);
  group.add(stack);

  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.14, 8), hullMat);
  band.position.set(0, 0.84, -0.34);
  group.add(band);

  scope.trackObject(group, { trackMaterials: true });
  return group;
}

function buildStatenIslandFerry(kits: SceneKits, scope: DisposableScope): THREE.Group {
  const group = new THREE.Group();
  const orangeMat = kits.materials.createResinMaterial(
    { color: '#e66c24', roughness: 0.52, dryBrushStrength: 0.12 },
    scope
  );
  const darkMat = kits.materials.createResinMaterial({ color: '#24292e', roughness: 0.7 }, scope);
  const winMat = kits.materials.createEmissiveMaterial('#ffe8b6', 2.4, scope);

  const hull = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.32, 2.7), darkMat);
  hull.position.y = 0.14;
  group.add(hull);

  const deck1 = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.34, 2.35), orangeMat);
  deck1.position.y = 0.46;
  deck1.castShadow = true;
  group.add(deck1);

  const deck2 = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.28, 1.85), orangeMat);
  deck2.position.y = 0.76;
  group.add(deck2);

  const windows = new THREE.Mesh(new THREE.BoxGeometry(1.01, 0.14, 2.05), winMat);
  windows.position.y = 0.5;
  group.add(windows);

  const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.24, 0.6), orangeMat);
  bridge.position.y = 1.02;
  group.add(bridge);

  scope.trackObject(group, { trackMaterials: true });
  return group;
}

function buildRiverHelicopter(
  kits: SceneKits,
  scope: DisposableScope
): { group: THREE.Group; rotor: THREE.Mesh; strobe: THREE.Mesh } {
  const group = new THREE.Group();
  const bodyMat = kits.materials.createResinMaterial({ color: '#dce4ec', roughness: 0.42 }, scope);
  const accentMat = kits.materials.createResinMaterial({ color: '#c43e34', roughness: 0.45 }, scope);
  const strobeMat = kits.materials.createEmissiveMaterial('#ff3b30', 4.0, scope, false);
  const beamMat = new THREE.MeshBasicMaterial({
    color: '#ffeec6',
    transparent: true,
    opacity: 0.22,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  scope.trackMaterial(beamMat);

  const fuse = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 8), bodyMat);
  fuse.scale.set(0.85, 0.78, 1.65);
  group.add(fuse);

  const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.08, 1.05, 6), accentMat);
  tail.rotation.x = Math.PI / 2;
  tail.position.z = -0.82;
  group.add(tail);

  const rotor = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.025, 0.09), accentMat);
  rotor.position.y = 0.32;
  group.add(rotor);

  const strobe = new THREE.Mesh(new THREE.SphereGeometry(0.075, 6, 6), strobeMat);
  strobe.position.set(0, -0.22, -0.1);
  group.add(strobe);

  const searchCone = new THREE.Mesh(new THREE.ConeGeometry(1.4, 5.2, 12, 1, true), beamMat);
  searchCone.position.set(0, -2.6, 0.45);
  searchCone.rotation.x = 0.2;
  group.add(searchCone);

  scope.trackObject(group, { trackMaterials: true });
  return { group, rotor, strobe };
}

/**
 * Generates 98 sculpted 3D sky-drone points shaped like a 1776 Three-Masted Tall Sailing Ship
 * hovering serenely above the East River / Upper New York Bay in Era 4 (2026 America 250 tribute!).
 */
function generate1776TallShipDronePoints(): Array<{ x: number; y: number; z: number; colorHex: string }> {
  const pts: Array<{ x: number; y: number; z: number; colorHex: string }> = [];
  const cx = 6.5;
  const cy = 14.2;
  const cz = 8.5;
  const yaw = -0.28;
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);

  const pushShipPt = (lx: number, ly: number, lz: number, colorHex: string) => {
    pts.push({
      x: cx + lx * cosY - lz * sinY,
      y: cy + ly,
      z: cz + lx * sinY + lz * cosY,
      colorHex,
    });
  };

  for (let i = 0; i <= 14; i++) {
    const u = i / 14 - 0.5;
    const hx = u * 9.2;
    const deckY = Math.abs(u) * Math.abs(u) * 2.0 + (u < 0 ? 0.35 : 0.1);
    const keelY = -1.15 + u * u * 3.8;
    pushShipPt(hx, deckY, 0, '#ffd478');
    if (i > 1 && i < 13) {
      pushShipPt(hx, keelY, 0, '#ffae4d');
    }
  }
  for (let i = 1; i <= 4; i++) {
    pushShipPt(4.6 + i * 0.55, 0.65 + i * 0.25, 0, '#ffe8aa');
  }

  const masts = [
    { mx: -2.5, h: 4.5, sailW: 1.5 },
    { mx: 0.1, h: 5.8, sailW: 2.1 },
    { mx: 2.6, h: 4.9, sailW: 1.7 },
  ];

  for (const m of masts) {
    for (let k = 1; k <= 5; k++) {
      pushShipPt(m.mx, (k / 5) * m.h, 0, '#fff2cf');
    }
    for (const tier of [0.38, 0.72]) {
      const sy = tier * m.h;
      const w = m.sailW * (tier < 0.5 ? 1.0 : 0.76);
      for (let s = -2; s <= 2; s++) {
        const billowZ = (1 - (s * s) / 6.0) * 0.52;
        const sx = m.mx + (s / 2) * w * 0.5;
        const col = Math.abs(s) === 2 ? '#7ad4ff' : '#ffd884';
        pushShipPt(sx, sy + 0.35, billowZ, col);
        pushShipPt(sx, sy - 0.35, billowZ * 0.85, col);
      }
    }
    pushShipPt(m.mx - 0.35, m.h + 0.32, 0.08, '#8ae0ff');
  }

  for (let i = 0; i <= 10; i++) {
    const u = i / 10 - 0.5;
    pushShipPt(u * 11.4, -2.0 + Math.sin(u * Math.PI * 4) * 0.22, 0, '#62c4ff');
  }

  return pts;
}

// ============================================================================
// 5. OSM Dataset Preprocessing (Historical Era Accuracy & Hero Exclusion Zones)
// ============================================================================

/**
 * Circular exclusion zones around our custom sculpted museum-grade hero landmarks
 * so zero OSM proxy boxes ever Z-fight with custom heroes!
 */
const HERO_EXCLUDE_ZONES: ExcludeZone[] = [
  { x: ANCHOR_X, z: ANCHOR_Z, radius: 3.1 }, // Battery Liberty Oak & 1771 Oval Fence
  { x: -18.79, z: 10.19, radius: 2.0 }, // Castle Clinton
  { x: -21.35, z: 8.85, radius: 1.85 }, // Pier A Harbor House
  { x: -13.41, z: 5.67, radius: 1.9 }, // U.S. Custom House / 1776 Fort George
  { x: -7.96, z: 5.98, radius: 1.25 }, // Fraunces Tavern
  { x: -9.06, z: 12.85, radius: 1.85 }, // Whitehall Ferry Terminal
  { x: -5.25, z: 12.06, radius: 2.15 }, // Battery Maritime Building
  { x: -14.81, z: -5.26, radius: 1.55 }, // Trinity Church
  { x: -10.25, z: -4.86, radius: 1.3 }, // Federal Hall
  { x: -11.72, z: -2.99, radius: 1.65 }, // New York Stock Exchange
  { x: -8.61, z: -3.77, radius: 1.55 }, // 40 Wall Street
  { x: -4.03, z: -4.89, radius: 1.45 }, // 70 Pine Street
  { x: -12.76, z: -16.1, radius: 1.45 }, // St. Paul's Chapel
  { x: -12.28, z: -19.62, radius: 1.85 }, // Woolworth Building
  { x: -22.25, z: -16.83, radius: 2.25 }, // One World Trade Center
  { x: -20.58, z: -13.02, radius: 2.55 }, // 9/11 Memorial Twin Pools & Museum Plaza
  { x: -17.19, z: -14.68, radius: 1.95 }, // The Oculus
  { x: -17.09, z: -13.01, radius: 1.55 }, // 3 WTC (custom K-braced hero)
  { x: -26.8, z: -16.5, radius: 2.3 }, // Brookfield Place 3 WFC
  { x: -26.5, z: -13.0, radius: 2.3 }, // Brookfield Place Winter Garden & 2 WFC
  { x: -26.1, z: -9.8, radius: 2.1 }, // Brookfield Place 1 WFC
  { x: 12.85, z: -15.05, radius: 2.2 }, // Brooklyn Bridge Manhattan Tower OSM placeholder
  { x: 22.26, z: -11.73, radius: 2.2 }, // Brooklyn Bridge Brooklyn Tower
];

function prepareHistoricalOsmBuildings(): RealFootprint[] {
  const out: RealFootprint[] = [];
  for (let i = 0; i < NYC_REAL_BUILDINGS.length; i++) {
    const b = NYC_REAL_BUILDINGS[i];
    // Omit unbuilt proposed 2 WTC skyscraper (which OSM tagged h=13.59 despite only a 1-story podium existing in 2026!)
    if (b.name && b.name.includes('2 World Trade Center')) continue;

    // Historical Era Refinement:
    // 1. Battery Park City residential/office strip west of West St (x < -21.8, z in [-24, 9]) was built post-1980 on WTC landfill!
    const isBpcLandfillZone = b.cx < -21.8 && b.cz > -24.5 && b.cz < 9.5;
    // 2. WTC Twin Towers Superblock (1973-2001): keep 2026 towers strictly Era 4 so 1976 Twin Towers & Tobin Plaza read clearly!
    const isWtcSuperblock = b.cx > -24.8 && b.cx < -15.2 && b.cz > -19.2 && b.cz < -9.5;
    // 3. Historic southern tip colonial footprints (south of Wall St z > -4, x in [-16, 0]) get authentic Era 0/1 foundation
    let minEra = b.minEra;
    let maxEra: number | undefined;

    if (isBpcLandfillZone) {
      minEra = 4;
    } else if (isWtcSuperblock && minEra < 3) {
      // Pre-WTC Radio Row blocks demolished cleanly before 1973 Twin Towers!
      maxEra = 3;
    }

    out.push({
      cx: b.cx,
      cz: b.cz,
      w: b.w,
      d: b.d,
      rot: b.rot,
      h: b.h,
      levels: b.levels,
      minEra,
      maxEra,
      kind: b.kind,
      name: b.name,
    });
  }
  return out;
}

function prepareHistoricalOsmRoads(): RealRoadSegment[] {
  const out: RealRoadSegment[] = [];
  for (let i = 0; i < NYC_REAL_ROADS.length; i++) {
    const r = NYC_REAL_ROADS[i];
    const name = r.name ?? '';
    // Keep sculpted Brooklyn Bridge & Manhattan Bridge spans above the East River (skip over-water flat road ribbons!)
    const isSuspensionBridge =
      name === 'Brooklyn Bridge' ||
      name === 'Brooklyn Bridge Promenade' ||
      name === 'Manhattan Bridge';
    if (isSuspensionBridge) {
      const anyWater = r.pts.some(([px, pz]) => nycHeightFn(px, pz) < 0.25);
      if (anyWater) continue;
    }

    // Filter out any stray road polyline whose midpoint falls underwater
    const mid = r.pts[Math.floor(r.pts.length / 2)];
    if (nycHeightFn(mid[0], mid[1]) < 0.15) continue;

    // Push Battery Park City streets to Era 4 so roads never float on water before the landfill
    let minEra = r.minEra;
    if (mid[0] < -22.2 && mid[1] > -24.0 && mid[1] < 9.5) {
      minEra = 4;
    }

    out.push({
      pts: r.pts,
      width: r.width,
      kind: r.kind,
      minEra,
      name: r.name,
    });
  }
  return out;
}

function prepareHistoricalOsmPolygons(): RealPolygon[] {
  const out: RealPolygon[] = [];
  for (let i = 0; i < NYC_REAL_POLYGONS.length; i++) {
    const p = NYC_REAL_POLYGONS[i];
    // Custom sculpted 9/11 Memorial Twin Reflecting Pools replace OSM water polygons at WTC
    if (p.kind === 'water') continue;
    // Skip OSM City Pier A polygon (replaced by our sculpted Pier A Harbor House!)
    if (p.name === 'City Pier A') continue;
    out.push({
      pts: p.pts,
      kind: p.kind,
      minEra: p.minEra,
      name: p.name,
    });
  }
  return out;
}

interface DistantHorizonHandle {
  group: THREE.Group;
  update(eraFloat: number, nightFactor: number, wallTime: number, plinthMode: StudioOverrides['plinthMode']): void;
}

/**
 * Ultra-lean 2-draw-call receding distant metropolis (Northern Midtown + Empire State spire,
 * Western Jersey City / Hoboken across the dark Hudson, Eastern Brooklyn/Queens sea of lights)
 * so Lower Manhattan dissolves organically into a sparkling Tri-State night horizon like nyc_2026_aerial_night.jpg!
 */
function buildDistantHorizonMetropolis(
  kits: SceneKits,
  scope: DisposableScope
): DistantHorizonHandle {
  const group = new THREE.Group();
  group.name = 'nyc_distant_horizon_metropolis';

  let rngSeed = 20261776;
  const rand = () => {
    rngSeed = (rngSeed * 1664525 + 1013904223) >>> 0;
    return rngSeed / 4294967296;
  };

  interface DistTower {
    x: number;
    z: number;
    w: number;
    d: number;
    h: number;
    rot: number;
    minEra: number;
    tint: string;
  }
  const towers: DistTower[] = [];
  const towerPalette = ['#475b75', '#526782', '#3f526b', '#5b708c', '#4c607a'];

  // Grounded low distant shoreline embankments (y = -0.55..+0.35) under NJ, Midtown & Outer Brooklyn
  // so distant skyline silhouettes sit solidly on coastal land and melt into harbor fog (ZERO floating boxes!)
  const shared = kits.materials.sharedUniforms;
  const applyAtmosphericHorizonMelt = (mat: THREE.MeshStandardMaterial, cacheKey: string, meltStart: number) => {
    mat.customProgramCacheKey = () => cacheKey;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uHorizonColor = shared.uHorizonColor;
      shader.uniforms.uMeltStart = { value: meltStart };
      shader.uniforms.uMeltEnd = { value: OUTER_RADIUS - 2.0 };
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vDistWorldPos;`
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
          vec4 dwp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            dwp = instanceMatrix * dwp;
          #endif
          vDistWorldPos = (modelMatrix * dwp).xyz;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform vec3 uHorizonColor;
          uniform float uMeltStart;
          uniform float uMeltEnd;
          varying vec3 vDistWorldPos;`
        )
        .replace(
          '#include <dithering_fragment>',
          `float distR = length(vDistWorldPos.xz);
          float hMelt = smoothstep(uMeltStart, uMeltEnd, distR);
          float lowHaze = (1.0 - smoothstep(-0.3, 3.8, vDistWorldPos.y)) * 0.28;
          gl_FragColor.rgb = mix(gl_FragColor.rgb, uHorizonColor, clamp(hMelt * 0.84 + lowHaze, 0.0, 0.92));
          #include <dithering_fragment>`
        );
    };
  };

  const shoreShelfMat = new THREE.MeshStandardMaterial({
    color: '#465870',
    roughness: 0.96,
    metalness: 0.02,
    fog: true,
  });
  applyAtmosphericHorizonMelt(shoreShelfMat, 'nyc_distant_shore_shelf_v1', 44.0);
  scope.trackMaterial(shoreShelfMat);

  const shoreSpecs: Array<[number, number, number, number]> = [
    [-64.0, -19.0, 36.0, 76.0], // Western NJ / Hoboken / Exchange Place Hudson embankment (x: -82..-46)
    [4.0, -64.0, 78.0, 40.0], // Northern Midtown / Upper Manhattan continuation (z: -84..-44)
    [62.0, -8.0, 36.0, 68.0], // Eastern Outer Brooklyn / Queens embankment (x: +44..+80)
  ];
  for (const [sx, sz, sw, sd] of shoreSpecs) {
    const shelfGeo = new THREE.BoxGeometry(sw, 0.9, sd);
    scope.trackGeometry(shelfGeo);
    const shelf = new THREE.Mesh(shelfGeo, shoreShelfMat);
    shelf.position.set(sx, -0.20, sz); // top sits cleanly at y = +0.25, bottom solidly below water at y = -0.65
    shelf.castShadow = false;
    shelf.receiveShadow = false;
    group.add(shelf);
  }

  // 1. Northern Midtown / Lower East Side / Hudson Yards receding Manhattan silhouette (z: -44..-86)
  for (let gx = -32; gx <= 40; gx += 4.2) {
    for (let gz = -45; gz >= -82; gz -= 4.4) {
      const x = gx + (rand() - 0.5) * 1.8;
      const z = gz + (rand() - 0.5) * 1.8;
      if (Math.hypot(x, z) > OUTER_RADIUS - 6) continue;
      // Follow Manhattan's northern peninsula width across East River / Hudson
      if (x < -34 || x > 44) continue;
      const midtownPeak = Math.exp(-Math.pow((x + 6) / 14, 2) - Math.pow((z + 70) / 11, 2));
      const baseH = 1.6 + rand() * 3.4 + midtownPeak * (6.5 + rand() * 5.5);
      towers.push({
        x,
        z,
        w: 1.4 + rand() * 1.5,
        d: 1.4 + rand() * 1.5,
        h: baseH,
        rot: 0.1 + (rand() - 0.5) * 0.25,
        minEra: midtownPeak > 0.35 ? 2 : 1,
        tint: towerPalette[Math.floor(rand() * towerPalette.length)],
      });
    }
  }
  // Iconic distant Empire State Building + Chrysler Midtown spire silhouettes on the northern horizon!
  towers.push(
    { x: -8.5, z: -72.0, w: 2.6, d: 2.2, h: 14.5, rot: 0.08, minEra: 2, tint: '#344156' },
    { x: -8.5, z: -72.0, w: 1.2, d: 1.2, h: 19.2, rot: 0.08, minEra: 2, tint: '#3d4d66' },
    { x: -8.5, z: -72.0, w: 0.22, d: 0.22, h: 23.0, rot: 0.08, minEra: 2, tint: '#8cb4de' },
    { x: 4.5, z: -69.5, w: 2.2, d: 2.2, h: 12.8, rot: 0.1, minEra: 2, tint: '#364458' },
    { x: 4.5, z: -69.5, w: 0.9, d: 0.9, h: 16.8, rot: 0.1, minEra: 2, tint: '#4b5c74' },
    { x: -20.5, z: -65.0, w: 2.2, d: 2.2, h: 13.4, rot: 0.05, minEra: 4, tint: '#384c66' } // Hudson Yards
  );

  // 2. Western Jersey City / Exchange Place / Hoboken waterfront across the dark Hudson (x: -46..-84)
  for (let gx = -47; gx >= -80; gx -= 4.6) {
    for (let gz = -58; gz <= 20; gz += 4.6) {
      const x = gx + (rand() - 0.5) * 1.8;
      const z = gz + (rand() - 0.5) * 1.8;
      if (Math.hypot(x, z) > OUTER_RADIUS - 6) continue;
      const jcCluster = Math.exp(-Math.pow((x + 51) / 8, 2) - Math.pow((z + 12) / 14, 2));
      const baseH = 1.1 + rand() * 2.2 + jcCluster * (4.5 + rand() * 4.8);
      towers.push({
        x,
        z,
        w: 1.3 + rand() * 1.4,
        d: 1.3 + rand() * 1.4,
        h: baseH,
        rot: -0.15 + (rand() - 0.5) * 0.2,
        minEra: jcCluster > 0.35 ? 3 : 1,
        tint: towerPalette[Math.floor(rand() * towerPalette.length)],
      });
    }
  }

  // 3. Outer Brooklyn / Queens receding neighborhood skyline behind DUMBO (x: 44..80)
  for (let gx = 45; gx <= 78; gx += 4.8) {
    for (let gz = -42; gz <= 26; gz += 4.8) {
      const x = gx + (rand() - 0.5) * 1.8;
      const z = gz + (rand() - 0.5) * 1.8;
      if (Math.hypot(x, z) > OUTER_RADIUS - 6) continue;
      const dtBk = Math.exp(-Math.pow((x - 50) / 10, 2) - Math.pow((z - 2) / 12, 2));
      const baseH = 1.1 + rand() * 2.0 + dtBk * (3.8 + rand() * 4.2);
      towers.push({
        x,
        z,
        w: 1.4 + rand() * 1.5,
        d: 1.4 + rand() * 1.5,
        h: baseH,
        rot: -0.25 + (rand() - 0.5) * 0.22,
        minEra: dtBk > 0.38 ? 3 : 1,
        tint: towerPalette[Math.floor(rand() * towerPalette.length)],
      });
    }
  }

  // Build 1-draw-call InstancedMesh of receding silhouette towers with shimmering clustered windows!
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  boxGeo.translate(0, 0.5, 0);
  scope.trackGeometry(boxGeo);

  const winMaps = kits.textures.getWindowMaps('modern');
  const emClone = winMaps.emissiveMap.clone();
  emClone.wrapS = THREE.RepeatWrapping;
  emClone.wrapT = THREE.RepeatWrapping;
  emClone.repeat.set(1.2, 2.2);
  emClone.userData.sharedAsset = false;
  emClone.needsUpdate = true;
  scope.trackTexture(emClone);

  const towerMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness: 0.90,
    metalness: 0.06,
    fog: true,
    emissive: new THREE.Color('#e2d4bc'),
    emissiveMap: emClone,
    emissiveIntensity: 0.55,
  });
  applyAtmosphericHorizonMelt(towerMat, 'nyc_distant_skyline_melt_v1', 46.0);
  scope.trackMaterial(towerMat);

  const towerMesh = new THREE.InstancedMesh(boxGeo, towerMat, Math.max(1, towers.length));
  towerMesh.frustumCulled = false;
  towerMesh.castShadow = false;
  towerMesh.receiveShadow = false;

  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();
  for (let i = 0; i < towers.length; i++) {
    const t = towers[i];
    cTmp.set(t.tint);
    towerMesh.setColorAt(i, cTmp);
  }
  if (towerMesh.instanceColor) towerMesh.instanceColor.needsUpdate = true;
  group.add(towerMesh);

  // Build 1-draw-call 1,800-spark distant Tri-State street-grid & skyline night-light sea!
  const sparkPos: number[] = [];
  const sparkCol: number[] = [];
  const sparkSize: number[] = [];
  const sparkPhase: number[] = [];

  const pushSpark = (x: number, y: number, z: number, hex: string, size: number) => {
    const r = Math.hypot(x, z);
    if (r > OUTER_RADIUS - 3.0) return;
    cTmp.set(hex);
    sparkPos.push(x, y, z);
    sparkCol.push(cTmp.r, cTmp.g, cTmp.b);
    sparkSize.push(size);
    sparkPhase.push(rand() * Math.PI * 2);
  };

  // A. Midtown & Upper Manhattan glowing N-S avenue ribbons & crosstown street sparkles
  for (let av = -28; av <= 36; av += 5.0) {
    for (let z = -43; z >= -86; z -= 1.85) {
      const jitterX = (rand() - 0.5) * 0.9;
      const isWarm = rand() < 0.78;
      pushSpark(
        av + jitterX,
        0.55 + rand() * 0.4,
        z + (rand() - 0.5) * 0.6,
        isWarm ? '#ffb654' : '#e6f0ff',
        1.5 + rand() * 1.4
      );
      if (rand() < 0.25) {
        // Elevated skyline window sparkle
        pushSpark(
          av + (rand() - 0.5) * 2.4,
          2.2 + rand() * 8.5,
          z,
          rand() < 0.55 ? '#ffdf9e' : '#a8d6ff',
          1.3 + rand() * 1.1
        );
      }
    }
  }

  // B. Western Jersey City / Hoboken glowing Hudson waterfront ribbon & grid
  for (let z = -62; z <= 24; z += 1.9) {
    // Crisp bright waterfront promenade edge across the dark Hudson!
    pushSpark(-45.5 + (rand() - 0.5) * 1.2, 0.35, z, '#ffbe62', 1.8 + rand() * 1.3);
    for (let gx = -49; gx >= -84; gx -= 4.8) {
      if (rand() < 0.55) {
        pushSpark(
          gx + (rand() - 0.5) * 2.2,
          0.35 + (rand() < 0.2 ? rand() * 4.2 : 0),
          z + (rand() - 0.5) * 1.4,
          rand() < 0.8 ? '#ffa948' : '#d8ebff',
          1.3 + rand() * 1.2
        );
      }
    }
  }

  // C. Eastern Brooklyn / Queens receding warm arterial web
  for (let gx = 43; gx <= 84; gx += 4.2) {
    for (let z = -48; z <= 32; z += 2.3) {
      if (rand() < 0.62) {
        pushSpark(
          gx + (rand() - 0.5) * 2.0,
          0.65 + (rand() < 0.16 ? rand() * 3.5 : 0),
          z + (rand() - 0.5) * 1.6,
          rand() < 0.82 ? '#ffb452' : '#ffdfaa',
          1.3 + rand() * 1.2
        );
      }
    }
  }

  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.Float32BufferAttribute(sparkPos, 3));
  sparkGeo.setAttribute('color', new THREE.Float32BufferAttribute(sparkCol, 3));
  sparkGeo.setAttribute('aSparkSize', new THREE.Float32BufferAttribute(sparkSize, 1));
  sparkGeo.setAttribute('aSparkPhase', new THREE.Float32BufferAttribute(sparkPhase, 1));
  scope.trackGeometry(sparkGeo);

  const sparkUniforms = {
    uEraGlow: { value: 1.0 },
    uTime: { value: 0.0 },
    uOuterFade: { value: OUTER_RADIUS - 4.0 },
  };
  const sparkMat = new THREE.ShaderMaterial({
    uniforms: sparkUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexColors: true,
    vertexShader: /* glsl */ `
      attribute float aSparkSize;
      attribute float aSparkPhase;
      uniform float uTime;
      uniform float uOuterFade;
      varying vec3 vSparkCol;
      varying float vSparkVis;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vec4 mv = viewMatrix * wp;
        float distR = length(wp.xz);
        float edgeFade = 1.0 - smoothstep(uOuterFade * 0.72, uOuterFade, distR);
        float twinkle = 0.84 + 0.16 * sin(uTime * 1.8 + aSparkPhase);
        vSparkCol = color;
        vSparkVis = edgeFade * twinkle;
        gl_PointSize = clamp(aSparkSize * (220.0 / max(12.0, -mv.z)), 1.2, 6.2);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uEraGlow;
      varying vec3 vSparkCol;
      varying float vSparkVis;
      void main() {
        vec2 c = gl_PointCoord - vec2(0.5);
        float r2 = dot(c, c);
        if (r2 > 0.25) discard;
        float halo = exp(-r2 * 14.0);
        gl_FragColor = vec4(vSparkCol * halo * uEraGlow * vSparkVis * 1.15, halo * uEraGlow * vSparkVis);
      }
    `,
  });
  scope.trackMaterial(sparkMat);

  const sparkPoints = new THREE.Points(sparkGeo, sparkMat);
  sparkPoints.frustumCulled = false;
  group.add(sparkPoints);

  const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
  const horizonDayCol = new THREE.Color('#8ca2be');
  const horizonNightCol = new THREE.Color('#7084a0');
  let lastBuiltEra = -999;

  return {
    group,
    update(eraFloat, nightFactor, wallTime, plinthMode) {
      const visible = plinthMode !== 'plinth' && eraFloat > 0.45;
      group.visible = visible;
      if (!visible) return;

      const eraStrength = smoothstep(0.5, 3.6, eraFloat);
      const nightVis = smoothstep(0.24, 0.76, nightFactor);
      sparkUniforms.uEraGlow.value = eraStrength * nightVis * 0.85;
      sparkUniforms.uTime.value = wallTime;
      towerMat.color.copy(horizonDayCol).lerp(horizonNightCol, nightVis);
      towerMat.emissiveIntensity = eraStrength * nightVis * 0.62;

      if (Math.abs(eraFloat - lastBuiltEra) > 0.08) {
        lastBuiltEra = eraFloat;
        for (let i = 0; i < towers.length; i++) {
          const t = towers[i];
          const s = smoothstep(t.minEra - 0.35, t.minEra + 0.15, eraFloat);
          if (s <= 0.02) {
            towerMesh.setMatrixAt(i, zeroMat);
            continue;
          }
          // Ground distant skyline bases solidly below water/terrain (-0.55) into the shoreline shelf (ZERO floating boxes!)
          const gy = Math.max(-0.55, nycHeightFn(t.x, t.z) - 0.55);
          const sinkPad = 0.55;
          dummy.position.set(t.x, gy, t.z);
          dummy.rotation.set(0, t.rot, 0);
          dummy.scale.set(t.w, t.h * s + sinkPad, t.d);
          dummy.updateMatrix();
          towerMesh.setMatrixAt(i, dummy.matrix);
        }
        towerMesh.instanceMatrix.needsUpdate = true;
      }
    },
  };
}

// ============================================================================
// 6. Main DioramaMapModule Factory: New York Harbor & Lower Manhattan
// ============================================================================

export function createNewYorkHarborMap(): DioramaMapModule {
  const rootGroup = new THREE.Group();
  rootGroup.name = 'NewYorkHarborDiorama';

  let kitsRef: SceneKits | null = null;
  let terrainHandle: SeamlessTerrainHandle | null = null;
  let waterHandle: MiniatureWaterHandle | null = null;
  let realCityHandle: RealCityDistrictHandle | null = null;
  let realRoadHandle: RealRoadNetworkHandle | null = null;
  let realParksHandle: RealWaterAndParksHandle | null = null;
  let streetlightRadiance: StreetlightRadianceHandle | null = null;
  let distantHorizon: DistantHorizonHandle | null = null;
  let weatherRig: WeatherParticleRigHandle | null = null;
  let fireworksRig: FireworksRigHandle | null = null;
  let droneRig: DroneConstellationHandle | null = null;

  const scaffoldRigs: Partial<Record<number, ScaffoldingRigHandle>> = {};
  const transitionCranes: TowerCraneHandle[] = [];
  let decoNorthCrane: TowerCraneHandle | null = null;

  const managedStructures: ManagedStructure[] = [];
  const vessels: FloatingVesselSpec[] = [];
  const movers: LinearPathMover[] = [];
  const neonSignMats: THREE.MeshStandardMaterial[] = [];
  const lightPoolRecords: Array<{ mat: THREE.MeshBasicMaterial; baseOpacity: number }> = [];

  let anchorFlameMesh: THREE.Mesh | null = null;
  let libertyTorchMesh: THREE.Mesh | null = null;
  let libertyTorchLight: THREE.PointLight | null = null;
  let libertyCopperMat: THREE.MeshStandardMaterial | null = null;
  let pierAClockMat: THREE.MeshStandardMaterial | null = null;
  let oneWtcGlassMat: THREE.MeshStandardMaterial | null = null;
  let oneWtcRedBeaconMat: THREE.MeshStandardMaterial | null = null;
  let helicopterRig: { group: THREE.Group; rotor: THREE.Mesh; strobe: THREE.Mesh } | null = null;

  const LIBERTY_FRESH_COPPER = new THREE.Color('#b86a42');
  const LIBERTY_VERDIGRIS = new THREE.Color('#79bca8');

  let audioCueCallback: ((event: AudioCueEvent) => void) | null = null;
  let currentEraFloat = 0;
  let currentNightFactor = 0.12;
  let currentWeather: LightingState['weather'] = 'clear';
  let currentWeatherIntensity = 0;
  let lastScaffoldProgress = 0;
  let lastPlinthMode: StudioOverrides['plinthMode'] | null = null;
  let fireworkFlashBoost = 0;

  const tmpPos = new THREE.Vector3();
  const tmpAhead = new THREE.Vector3();
  const tmpHorizonCol = new THREE.Color();
  const reflectPool: ReflectionLightSpec[] = Array.from({ length: 12 }, () => ({
    position: new THREE.Vector3(),
    color: new THREE.Color(),
    intensity: 0,
  }));

  const registerStructure = (
    object: THREE.Object3D,
    startEra: number,
    endEra: number,
    worldX: number,
    worldZ: number,
    yOverride?: number,
    animateScaleY = true
  ) => {
    const baseY = yOverride !== undefined ? yOverride : nycHeightFn(worldX, worldZ);
    object.position.set(worldX, baseY, worldZ);
    const dist = Math.hypot(worldX - ANCHOR_X, worldZ - ANCHOR_Z);
    managedStructures.push({
      object,
      startEra,
      endEra,
      baseY,
      radialNorm: clamp01(dist / 36.0),
      animateScaleY,
    });
    rootGroup.add(object);
  };

  const init = (scope: DisposableScope, kits: SceneKits): void => {
    kitsRef = kits;

    // ------------------------------------------------------------------------
    // A. Seamless Real-OSM-Coastline Terrain & Deep Harbor Miniature Water
    // ------------------------------------------------------------------------
    terrainHandle = kits.terrain.createSeamlessTerrain(
      {
        outerRadius: OUTER_RADIUS,
        plinthRadius: PLINTH_RADIUS,
        radialRings: 108,
        angularSegments: 144,
        heightFn: nycHeightFn,
        biomeFn: nycBiomeFn,
        palette: {
          grass: '#253921',
          rock: '#474440',
          sand: '#585146',
          roadEarly: '#54483a',
          roadModern: '#1e222b',
          plaza: '#383b43',
          soilStrata: '#342820',
        },
      },
      scope
    );
    rootGroup.add(terrainHandle.group);

    waterHandle = kits.terrain.createMiniatureWater(
      {
        outerRadius: OUTER_RADIUS,
        plinthRadius: PLINTH_RADIUS,
        waterLevel: 0.0,
        heightFn: nycHeightFn,
        shallowColor: '#133748',
        deepColor: '#030b1a',
        foamColor: '#9fb0bd',
      },
      scope
    );
    rootGroup.add(waterHandle.mesh);

    // Receding Northern Midtown, Western Jersey City & Outer Brooklyn Horizon Night-Light Metropolis!
    distantHorizon = buildDistantHorizonMetropolis(kits, scope);
    rootGroup.add(distantHorizon.group);

    // ------------------------------------------------------------------------
    // B. Real OSM City Fabric (~863 Real Lower Manhattan, Civic Center, Tribeca,
    //    Battery Park City, Brooklyn Heights, DUMBO & Governors Island Buildings!)
    // ------------------------------------------------------------------------
    const osmBuildings = prepareHistoricalOsmBuildings();
    realCityHandle = buildRealCityDistrict(scope, kits, osmBuildings, {
      heightFn: nycBuildingGroundY,
      excludeZones: HERO_EXCLUDE_ZONES,
      heightScale: 1.08,
      minHeight: 0.45,
      maxHeight: 16.5,
      baseSink: 0.55,
      storefrontGlow: true,
      rooftopDetails: true,
      waterTowerChance: 0.26,
      windowEmissiveIntensity: 1.55,
      castShadow: true,
      seed: 17762026,
    });
    rootGroup.add(realCityHandle.group);

    // ------------------------------------------------------------------------
    // C. Real OSM Street Grid, Curbs, Sidewalks, Streetlamps & Continuous Traffic
    // ------------------------------------------------------------------------
    const osmRoads = prepareHistoricalOsmRoads();
    realRoadHandle = buildRealRoadNetwork(scope, kits, osmRoads, {
      heightFn: nycHeightFn,
      excludeZones: [{ x: ANCHOR_X, z: ANCHOR_Z, radius: 2.5 }],
      widthScale: 1.05,
      sidewalkExtra: 0.34,
      lampSpacing: 3.9,
      lampColor: '#ffd294',
      lampRadius: 3.4,
      lampIntensity: 0.72,
      trafficCount: 165,
      minTrafficEra: 1.6,
      yOffset: 0.055,
      seed: 19312026,
    });
    rootGroup.add(realRoadHandle.group);

    // ------------------------------------------------------------------------
    // D. Real OSM Parks, Trees, Plazas, Piers & Harbor Lanterns
    // ------------------------------------------------------------------------
    const osmPolygons = prepareHistoricalOsmPolygons();
    realParksHandle = buildRealWaterAndParks(scope, kits, osmPolygons, {
      heightFn: nycHeightFn,
      excludeZones: [
        { x: ANCHOR_X, z: ANCHOR_Z, radius: 2.8 },
        { x: -18.79, z: 10.19, radius: 2.0 },
        { x: -20.58, z: -13.02, radius: 2.5 },
        { x: -17.19, z: -14.68, radius: 1.9 },
      ],
      waterLevel: 0.0,
      pierElevation: 0.42,
      parkTreeDensity: 1.25,
      maxParkTrees: 340,
      treePalette: ['#20361d', '#284023', '#1c2f19', '#304929', '#243b20'],
      parkColor: '#22361f',
      plazaColor: '#4c4d54',
      pierStyle: 'timber',
      buildBulkheads: true,
      parkLampSpacing: 6.2,
      extraTrees: [
        { x: -14.2, z: 9.8, scale: 1.15 },
        { x: -19.2, z: 7.4, scale: 1.1 },
        { x: -13.0, z: 10.8, scale: 1.05 },
        { x: -15.6, z: 11.4, scale: 1.1 },
        { x: -17.8, z: 12.2, scale: 1.0 },
        { x: 24.4, z: -6.0, scale: 1.2 },
        { x: 25.0, z: -2.2, scale: 1.15 },
        { x: 25.4, z: 2.8, scale: 1.15 },
      ],
      seed: 18862026,
    });
    rootGroup.add(realParksHandle.group);

    // ------------------------------------------------------------------------
    // E. Top-Down Baked 2D Streetlight Radiance Map (Restrained Warm Canyons!)
    // ------------------------------------------------------------------------
    const heroRadianceLamps: StreetlightPoint[] = [
      // Battery Liberty Oak permanent sanctuary lantern & Battery Park waterfront
      { x: ANCHOR_X, z: ANCHOR_Z, radius: 4.2, intensity: 0.82, color: '#ffd08e', minEra: 0 },
      { x: -14.28, z: 4.23, radius: 3.6, intensity: 0.68, color: '#ffd496', minEra: 0 }, // Bowling Green
      { x: -13.41, z: 5.67, radius: 3.4, intensity: 0.62, color: '#ffd69a', minEra: 0 }, // Custom House
      { x: -18.79, z: 10.19, radius: 3.2, intensity: 0.55, color: '#ffd294', minEra: 1 }, // Castle Clinton
      { x: -21.35, z: 8.85, radius: 3.4, intensity: 0.65, color: '#ffd89c', minEra: 1 }, // Pier A
      { x: -7.96, z: 5.98, radius: 3.2, intensity: 0.58, color: '#ffd08e', minEra: 0 }, // Fraunces Tavern
      { x: -9.06, z: 12.85, radius: 3.8, intensity: 0.68, color: '#ffdaa4', minEra: 1 }, // Whitehall Ferry
      { x: -5.25, z: 12.06, radius: 3.6, intensity: 0.68, color: '#ffd69a', minEra: 2 }, // Battery Maritime
      // Wall Street & Broadway canyons
      { x: -11.72, z: -2.99, radius: 3.8, intensity: 0.74, color: '#ffd698', minEra: 1 }, // NYSE
      { x: -8.61, z: -3.77, radius: 3.6, intensity: 0.72, color: '#ffd698', minEra: 2 }, // 40 Wall St
      { x: -4.03, z: -4.89, radius: 3.6, intensity: 0.7, color: '#ffd496', minEra: 2 }, // 70 Pine
      { x: -12.28, z: -19.62, radius: 3.8, intensity: 0.72, color: '#ffdba2', minEra: 2 }, // Woolworth
      // WTC / Oculus / 9/11 Memorial / Brookfield Place glowing civic heart
      { x: -22.25, z: -16.83, radius: 4.2, intensity: 0.78, color: '#d6ecff', minEra: 3 }, // One WTC
      { x: -20.58, z: -13.02, radius: 4.0, intensity: 0.85, color: '#fff2dc', minEra: 4 }, // 9/11 Memorial Pools
      { x: -17.19, z: -14.68, radius: 3.8, intensity: 0.78, color: '#ffe8c4', minEra: 4 }, // Oculus
      { x: -26.8, z: -13.5, radius: 4.2, intensity: 0.74, color: '#ffdfa8', minEra: 4 }, // Brookfield Winter Garden
      // Brooklyn Bridge & DUMBO waterfront golden ribbons
      { x: 12.3, z: -14.9, radius: 3.6, intensity: 0.68, color: '#ffd494', minEra: 1 },
      { x: 22.26, z: -11.73, radius: 3.6, intensity: 0.68, color: '#ffd494', minEra: 1 },
      { x: 29.0, z: -10.5, radius: 4.0, intensity: 0.64, color: '#ffd08e', minEra: 1 }, // DUMBO
      { x: 27.5, z: 4.0, radius: 3.8, intensity: 0.6, color: '#ffd08e', minEra: 1 }, // Brooklyn Heights Promenade
    ];

    const allLamps: StreetlightPoint[] = [
      ...realRoadHandle.lampPositions,
      ...realParksHandle.lampPositions,
      ...realCityHandle.lampHintPositions,
      ...heroRadianceLamps,
    ];
    streetlightRadiance = createStreetlightRadianceMap(
      scope,
      allLamps,
      { minX: -46, minZ: -46, maxX: 46, maxZ: 46 },
      {
        resolution: 512,
        defaultRadius: 3.4,
        defaultColor: '#ffd496',
        compression: 0.55,
      }
    );
    streetlightRadiance.apply(kits, 0.34);

    // ------------------------------------------------------------------------
    // F. Permanent Anchor & Waterfront Masonry (ALL ERAS 1776–2026)
    // ------------------------------------------------------------------------
    const anchorEns = buildPermanentAnchorEnsemble(kits, scope);
    anchorFlameMesh = anchorEns.brazierFlame;
    rootGroup.add(anchorEns.group);

    const masonry = buildPermanentWaterfrontMasonry(kits, scope);
    rootGroup.add(masonry);

    // Track scaffolding footprints per target era (1..4) for "One Day = One Era" transitions!
    const footprintsByTargetEra: Record<number, ScaffoldingFootprint[]> = { 1: [], 2: [], 3: [], 4: [] };
    const pushFootprint = (
      targetEra: number,
      x: number,
      z: number,
      width: number,
      depth: number,
      height: number,
      y?: number
    ) => {
      footprintsByTargetEra[targetEra]?.push({
        x,
        y: y ?? nycHeightFn(x, z),
        z,
        width,
        depth,
        height,
        eraTrigger: targetEra,
      });
    };

    // ------------------------------------------------------------------------
    // G. ERA 0 · 1776 Colonial Seaport (St. Paul's & Fraunces Tavern endure 0..4!)
    // ------------------------------------------------------------------------
    const stPauls = buildStPaulsChapel(kits, scope);
    stPauls.rotation.y = 0.2;
    registerStructure(stPauls, 0, 4, -12.76, -16.1);

    const frauncesTavern = buildFrauncesTavern(kits, scope);
    frauncesTavern.rotation.y = 0.42;
    registerStructure(frauncesTavern, 0, 4, NYC_LANDMARK_ANCHORS.frauncesTavern[0], NYC_LANDMARK_ANCHORS.frauncesTavern[1]);

    // Fort George (British star-bastioned fort behind Bowling Green, demolished 1790 -> replaced by Custom House!)
    const fortGeorge = buildFortGeorge(kits, scope);
    fortGeorge.rotation.y = 0.25;
    registerStructure(fortGeorge, 0, 0, NYC_LANDMARK_ANCHORS.customHouse[0], NYC_LANDMARK_ANCHORS.customHouse[1]);

    // 1776 Bedloe's Island Colonial Quarantine Pest-House (Era 0 before 1811 Fort Wood!)
    const bedloesPestHouse = buildBedloesPestHouse(kits, scope);
    registerStructure(bedloesPestHouse, 0, 0, LIBERTY_X, LIBERTY_Z);

    // 1776 Brooklyn Ferry House on Fulton Ferry Landing (DUMBO shore)
    const bkFerryHouse = kits.arch.createColonialHouse(
      {
        width: 1.6,
        depth: 2.0,
        height: 1.35,
        roofStyle: 'gambrel',
        wallSurface: 'clapboard',
        wallColor: '#d9ceb9',
        seed: 177602,
      },
      scope
    );
    bkFerryHouse.rotation.y = -1.15;
    registerStructure(bkFerryHouse, 0, 0, 23.8, -9.8);

    // Bowling Green Liberty Pole (1776) right at real OSM Bowling Green (-14.28, 4.23)
    const poleGroup = new THREE.Group();
    const poleMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#785436' }, scope);
    const capMat = kits.materials.createResinMaterial({ color: '#b83c2c', roughness: 0.72 }, scope);
    const poleShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.085, 3.4, 8), poleMat);
    poleShaft.position.y = 1.7;
    poleShaft.castShadow = true;
    poleGroup.add(poleShaft);
    const phrygianCap = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.32, 8), capMat);
    phrygianCap.position.y = 3.52;
    poleGroup.add(phrygianCap);
    scope.trackObject(poleGroup, { trackMaterials: true });
    registerStructure(poleGroup, 0, 0, NYC_LANDMARK_ANCHORS.bowlingGreen[0], NYC_LANDMARK_ANCHORS.bowlingGreen[1]);

    // 26 Hand-Crafted 1776 Dutch Stepped-Gable & Georgian Brick Townhouses lining historic Lower Manhattan streets
    const colonialSpecs: Array<{
      x: number;
      z: number;
      rot: number;
      w: number;
      d: number;
      h: number;
      roof: 'dutch_stepped' | 'gable' | 'gambrel';
      surface: 'colonial_brick' | 'clapboard';
      wall: string;
      awning?: string;
      seed: number;
    }> = [
      { x: -11.4, z: 6.2, rot: 0.35, w: 1.45, d: 1.85, h: 1.45, roof: 'dutch_stepped', surface: 'colonial_brick', wall: '#c26549', awning: '#9c3a2d', seed: 11 },
      { x: -9.8, z: 7.4, rot: 0.42, w: 1.35, d: 1.7, h: 1.35, roof: 'gable', surface: 'clapboard', wall: '#dfd5c3', seed: 12 },
      { x: -6.4, z: 7.6, rot: 0.45, w: 1.5, d: 1.9, h: 1.5, roof: 'dutch_stepped', surface: 'colonial_brick', wall: '#b85c42', awning: '#3c6173', seed: 13 },
      { x: -12.6, z: 2.2, rot: 0.14, w: 1.45, d: 1.8, h: 1.5, roof: 'gambrel', surface: 'colonial_brick', wall: '#cc7456', seed: 14 },
      { x: -10.2, z: 2.6, rot: 0.22, w: 1.55, d: 1.9, h: 1.55, roof: 'dutch_stepped', surface: 'colonial_brick', wall: '#ba5e45', awning: '#a87d32', seed: 15 },
      { x: -7.4, z: 3.1, rot: 0.35, w: 1.4, d: 1.75, h: 1.4, roof: 'gable', surface: 'clapboard', wall: '#d6cbb8', seed: 16 },
      { x: -4.8, z: 3.4, rot: 0.4, w: 1.5, d: 1.85, h: 1.5, roof: 'dutch_stepped', surface: 'colonial_brick', wall: '#c46a4e', seed: 17 },
      { x: -16.2, z: 1.2, rot: -0.14, w: 1.4, d: 1.75, h: 1.4, roof: 'gambrel', surface: 'clapboard', wall: '#d8ceb9', seed: 18 },
      { x: -13.6, z: -0.4, rot: 0.1, w: 1.5, d: 1.85, h: 1.5, roof: 'gable', surface: 'colonial_brick', wall: '#b65b42', seed: 19 },
      { x: -10.4, z: -0.6, rot: 0.2, w: 1.55, d: 1.9, h: 1.55, roof: 'dutch_stepped', surface: 'colonial_brick', wall: '#c96f52', seed: 20 },
      { x: -7.6, z: -0.5, rot: 0.28, w: 1.45, d: 1.75, h: 1.45, roof: 'gable', surface: 'clapboard', wall: '#e2d8c5', awning: '#874334', seed: 21 },
      { x: -4.8, z: -0.8, rot: 0.36, w: 1.5, d: 1.85, h: 1.5, roof: 'dutch_stepped', surface: 'colonial_brick', wall: '#b5593f', seed: 22 },
      { x: -2.4, z: -1.4, rot: 0.42, w: 1.4, d: 1.75, h: 1.4, roof: 'gambrel', surface: 'colonial_brick', wall: '#c76d50', seed: 23 },
      { x: -13.2, z: -3.6, rot: 0.12, w: 1.45, d: 1.8, h: 1.45, roof: 'gable', surface: 'colonial_brick', wall: '#ba6148', seed: 24 },
      { x: -6.4, z: -4.2, rot: 0.25, w: 1.5, d: 1.85, h: 1.5, roof: 'dutch_stepped', surface: 'clapboard', wall: '#d9ceb8', seed: 25 },
      { x: -16.8, z: -3.2, rot: -0.08, w: 1.4, d: 1.75, h: 1.4, roof: 'gable', surface: 'colonial_brick', wall: '#bf6549', seed: 26 },
      { x: -11.6, z: -7.4, rot: 0.15, w: 1.5, d: 1.8, h: 1.5, roof: 'dutch_stepped', surface: 'colonial_brick', wall: '#b65b42', seed: 27 },
      { x: -8.2, z: -7.8, rot: 0.22, w: 1.45, d: 1.75, h: 1.45, roof: 'gable', surface: 'clapboard', wall: '#dcd1be', seed: 28 },
      { x: -5.2, z: -8.2, rot: 0.32, w: 1.5, d: 1.85, h: 1.5, roof: 'gambrel', surface: 'colonial_brick', wall: '#c46a4e', seed: 29 },
      { x: -1.8, z: -6.8, rot: 0.4, w: 1.45, d: 1.75, h: 1.45, roof: 'dutch_stepped', surface: 'colonial_brick', wall: '#aa513b', seed: 30 },
      { x: 1.4, z: -7.4, rot: 0.44, w: 1.4, d: 1.7, h: 1.4, roof: 'gable', surface: 'clapboard', wall: '#d7ccb8', seed: 31 },
      { x: -13.6, z: -10.8, rot: 0.14, w: 1.45, d: 1.8, h: 1.45, roof: 'dutch_stepped', surface: 'colonial_brick', wall: '#be6248', seed: 32 },
      { x: -9.8, z: -11.4, rot: 0.2, w: 1.5, d: 1.85, h: 1.5, roof: 'gambrel', surface: 'colonial_brick', wall: '#b25840', seed: 33 },
      { x: -5.8, z: -12.2, rot: 0.28, w: 1.45, d: 1.75, h: 1.45, roof: 'gable', surface: 'clapboard', wall: '#e0d6c4', seed: 34 },
      { x: -2.2, z: -11.6, rot: 0.36, w: 1.5, d: 1.85, h: 1.5, roof: 'dutch_stepped', surface: 'colonial_brick', wall: '#c0654a', seed: 35 },
      { x: -10.6, z: -15.4, rot: 0.16, w: 1.45, d: 1.8, h: 1.45, roof: 'gable', surface: 'colonial_brick', wall: '#b85c42', seed: 36 },
    ];
    for (const c of colonialSpecs) {
      const h = kits.arch.createColonialHouse(
        {
          width: c.w,
          depth: c.d,
          height: c.h,
          roofStyle: c.roof,
          wallSurface: c.surface,
          wallColor: c.wall,
          awningColor: c.awning,
          seed: c.seed,
        },
        scope
      );
      h.rotation.y = c.rot;
      registerStructure(h, 0, 0, c.x, c.z);
    }

    // 1776 Colonial Timber Merchant Wharves & Wooden Cargo Barrel Cranes jutting into the East River & Hudson!
    const barrelMat = kits.materials.createSurfaceMaterial('timber_plank', { color: '#7a5434' }, scope);
    const eastWharves: Array<[number, number, number, number]> = [
      [-2.8, 9.2, 4.6, 1.08],
      [-0.6, 4.2, 5.2, 1.08],
      [1.8, -0.6, 5.2, 1.08],
      [4.2, -5.6, 5.0, 1.08],
      [6.8, -10.5, 4.8, 1.08],
    ];
    for (const [px, pz, len, rot] of eastWharves) {
      const pier = kits.arch.createWoodenPier(len, 1.55, scope);
      pier.rotation.y = rot;
      const mast = new THREE.Mesh(new THREE.BoxGeometry(0.13, 1.4, 0.13), barrelMat);
      mast.position.set(-0.4, 1.2, len * 0.65);
      pier.add(mast);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 1.1), barrelMat);
      arm.position.set(-0.4, 1.82, len * 0.65 + 0.42);
      arm.rotation.x = -0.32;
      pier.add(arm);
      for (let b = 0; b < 3; b++) {
        const cask = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.32, 8), barrelMat);
        cask.position.set(0.32 + (b % 2) * 0.25, 0.68, len * 0.42 + Math.floor(b / 2) * 0.28);
        pier.add(cask);
      }
      scope.trackObject(pier, { trackMaterials: true });
      registerStructure(pier, 0, 0, px, pz, 0.0);
    }

    for (const wz of [3.5, -2.5, -8.5, -14.5]) {
      const wPier = kits.arch.createWoodenPier(4.2, 1.35, scope);
      wPier.rotation.y = -Math.PI / 2 - 0.12;
      registerStructure(wPier, 0, 0, -21.8, wz, 0.0);
    }

    // Colonial street lanterns & townsfolk gathered around the Battery Liberty Oak & Old Slip
    for (const [lx, lz] of [
      [-14.2, 6.2],
      [-11.8, 7.6],
      [-10.4, 2.2],
      [-7.2, 4.4],
      [-12.2, -1.5],
      [-4.2, 2.8],
    ] as Array<[number, number]>) {
      const lamp = kits.arch.createStreetLamp('colonial_lantern', scope);
      registerStructure(lamp, 0, 0, lx, lz);
    }

    const colonists = kits.arch.createMiniatureFigurineInstanced(
      [
        { x: ANCHOR_X + 1.2, y: nycHeightFn(ANCHOR_X + 1.2, ANCHOR_Z + 1.4), z: ANCHOR_Z + 1.4, colorHex: '#c48f56' },
        { x: ANCHOR_X - 1.1, y: nycHeightFn(ANCHOR_X - 1.1, ANCHOR_Z + 1.8), z: ANCHOR_Z + 1.8, colorHex: '#5a738a' },
        { x: ANCHOR_X + 1.8, y: nycHeightFn(ANCHOR_X + 1.8, ANCHOR_Z - 0.4), z: ANCHOR_Z - 0.4, colorHex: '#a85242' },
        { x: -13.6, y: nycHeightFn(-13.6, 4.8), z: 4.8, colorHex: '#d4c6a8' },
        { x: -8.4, y: nycHeightFn(-8.4, 6.4), z: 6.4, colorHex: '#4f6454' },
        { x: -1.8, y: nycHeightFn(-1.8, 4.6), z: 4.6, colorHex: '#b38052' },
      ],
      scope
    );
    registerStructure(colonists, 0, 0, 0, 0, 0, false);

    // ------------------------------------------------------------------------
    // H. ERA 1 · 1886 Iron Harbor & Golden Door (Brooklyn Bridge, Liberty, Pier A, Castle Clinton!)
    // ------------------------------------------------------------------------
    const brooklynBridgeBuild = buildBrooklynBridge(kits, scope);
    registerStructure(
      brooklynBridgeBuild.group,
      1,
      4,
      brooklynBridgeBuild.group.position.x,
      brooklynBridgeBuild.group.position.z,
      0.0
    );
    pushFootprint(1, 12.3, -14.9, 2.2, 2.8, 8.4, 0.0);
    pushFootprint(1, 22.26, -11.73, 2.2, 2.8, 8.4, 0.0);

    // Fort Wood 11-Point Star-Fort Bastion (built 1808–1811, Eras 1..4)
    const fortWood = buildFortWoodStarFort(kits, scope);
    registerStructure(fortWood, 1, 4, LIBERTY_X, LIBERTY_Z, nycHeightFn(LIBERTY_X, LIBERTY_Z) - 0.14);

    // Statue of Liberty (1886 burnished copper -> verdigris, facing SE!)
    const libertyBuild = buildStatueOfLiberty(kits, scope);
    libertyTorchMesh = libertyBuild.torchFlame;
    libertyTorchLight = libertyBuild.torchLight;
    libertyCopperMat = libertyBuild.copperMat;
    const libTopY = nycHeightFn(LIBERTY_X, LIBERTY_Z) + 0.88;
    registerStructure(libertyBuild.group, 1, 4, LIBERTY_X, LIBERTY_Z, libTopY);
    pushFootprint(1, LIBERTY_X, LIBERTY_Z, 2.2, 2.2, 8.8, libTopY);

    const castleClinton = buildCastleClinton(kits, scope);
    registerStructure(
      castleClinton,
      1,
      4,
      NYC_LANDMARK_ANCHORS.castleClinton[0],
      NYC_LANDMARK_ANCHORS.castleClinton[1]
    );
    pushFootprint(1, NYC_LANDMARK_ANCHORS.castleClinton[0], NYC_LANDMARK_ANCHORS.castleClinton[1], 3.5, 3.5, 1.4);

    // Pier A Harbor House (1886–2026) protruding SW off Battery Park
    const pierABuild = buildPierAHarborHouse(kits, scope);
    pierAClockMat = pierABuild.clockGlowMat;
    pierABuild.group.rotation.y = -2.15;
    registerStructure(pierABuild.group, 1, 4, -20.6, 8.4, 0.0);
    pushFootprint(1, -21.8, 9.2, 3.0, 1.5, 2.6, 0.0);

    // 1886 Victorian Timber South Ferry Slip Headhouse (replaced by 1909 Battery Maritime in Era 2!)
    const vicSlips = buildVictorianFerrySlips(kits, scope);
    vicSlips.rotation.y = 0.45;
    registerStructure(vicSlips, 1, 1, NYC_LANDMARK_ANCHORS.batteryMaritime[0], NYC_LANDMARK_ANCHORS.batteryMaritime[1], 0.0);

    // Trinity Church (1846) oriented EAST looking straight down Wall Street toward NYSE & Federal Hall!
    const trinityChurch = buildTrinityChurch(kits, scope);
    trinityChurch.rotation.y = 1.38;
    registerStructure(
      trinityChurch,
      1,
      4,
      NYC_LANDMARK_ANCHORS.trinityChurch[0],
      NYC_LANDMARK_ANCHORS.trinityChurch[1]
    );
    pushFootprint(1, NYC_LANDMARK_ANCHORS.trinityChurch[0], NYC_LANDMARK_ANCHORS.trinityChurch[1], 2.0, 3.0, 6.2);

    // Federal Hall National Memorial (1842, Eras 1..4) with bronze George Washington statue on steps
    const federalHall = kits.arch.createClassicalMonument(
      {
        width: 1.85,
        depth: 2.05,
        height: 1.55,
        columnsX: 6,
        columnsZ: 4,
        hasDome: false,
        hasPediment: true,
        marbleColor: '#ede8de',
      },
      scope
    );
    const washMat = kits.materials.createResinMaterial({ color: '#4d4638', metalness: 0.72, roughness: 0.42 }, scope);
    const washStat = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.072, 0.3, 6), washMat);
    washStat.position.set(0, 0.74, 1.28);
    federalHall.add(washStat);
    federalHall.rotation.y = 0.25;
    scope.trackObject(federalHall, { trackMaterials: true });
    registerStructure(
      federalHall,
      1,
      4,
      NYC_LANDMARK_ANCHORS.federalHall[0],
      NYC_LANDMARK_ANCHORS.federalHall[1]
    );
    pushFootprint(1, NYC_LANDMARK_ANCHORS.federalHall[0], NYC_LANDMARK_ANCHORS.federalHall[1], 2.0, 2.2, 2.2);

    // Hudson River West Shoreline Corrugated Pier Sheds (1886–1931, Eras 1..2 — replaced by BPC Landfill in 1976!)
    for (const wz of [2.5, -2.5, -7.8, -13.2, -18.5]) {
      const shed = buildHudsonPierShed(4.5, 1.75, kits, scope);
      shed.rotation.y = -Math.PI / 2 - 0.14;
      registerStructure(shed, 1, 2, -23.0, wz, 0.0);
    }

    // Elevated Iron-Trestle Steam Railway ("The El") along Water/Pearl St + South Ferry Loop Canopy (Eras 1..2!)
    const elCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-6.2, 2.4, 11.4),
      new THREE.Vector3(-2.6, 2.4, 5.8),
      new THREE.Vector3(0.4, 2.4, -0.5),
      new THREE.Vector3(3.8, 2.4, -7.2),
      new THREE.Vector3(7.4, 2.4, -14.2),
      new THREE.Vector3(11.6, 2.4, -20.8),
    ]);
    const elGroup = new THREE.Group();
    const ironMat = kits.materials.createResinMaterial(
      { color: '#2b3036', metalness: 0.72, roughness: 0.44 },
      scope
    );
    const canopyGlassMat = kits.materials.createEmissiveMaterial('#ffdfa4', 1.75, scope);
    const elDeckGeo = new THREE.TubeGeometry(elCurve, 32, 0.32, 6, false);
    elDeckGeo.scale(1, 0.36, 1);
    const elDeck = new THREE.Mesh(elDeckGeo, ironMat);
    elDeck.position.y = 1.54;
    elDeck.castShadow = true;
    elGroup.add(elDeck);
    for (let i = 0; i <= 12; i++) {
      const p = elCurve.getPoint(i / 12);
      const gy = nycHeightFn(p.x, p.z);
      const colH = Math.max(1.1, 2.35 - gy);
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.16, colH, 0.16), ironMat);
      col.position.set(p.x, gy + colH * 0.5, p.z);
      col.castShadow = true;
      elGroup.add(col);
    }
    const sfCanopy = new THREE.Mesh(
      new THREE.CylinderGeometry(0.72, 0.72, 2.2, 10, 1, false, 0, Math.PI),
      ironMat
    );
    sfCanopy.rotation.z = Math.PI / 2;
    sfCanopy.rotation.y = 0.48;
    sfCanopy.position.set(-6.1, 3.0, 11.2);
    sfCanopy.castShadow = true;
    elGroup.add(sfCanopy);
    const sfSkylight = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.22, 1.75), canopyGlassMat);
    sfSkylight.rotation.y = 0.48;
    sfSkylight.position.set(-6.1, 2.88, 11.2);
    elGroup.add(sfSkylight);
    scope.trackObject(elGroup, { trackMaterials: true });
    registerStructure(elGroup, 1, 2, 0, 0, 0, true);

    // ------------------------------------------------------------------------
    // I. ERA 2 · 1931 Art Deco Jazz & Rainy Neon (Manhattan Bridge + Deco Icons endure 2..4!)
    // ------------------------------------------------------------------------
    const manhattanBridgeBuild = buildManhattanBridge(kits, scope);
    registerStructure(
      manhattanBridgeBuild.group,
      2,
      4,
      manhattanBridgeBuild.group.position.x,
      manhattanBridgeBuild.group.position.z,
      0.0
    );

    const bmb = buildBatteryMaritimeBuilding(kits, scope);
    bmb.rotation.y = 0.45;
    registerStructure(bmb, 2, 4, NYC_LANDMARK_ANCHORS.batteryMaritime[0], NYC_LANDMARK_ANCHORS.batteryMaritime[1], 0.0);
    pushFootprint(2, NYC_LANDMARK_ANCHORS.batteryMaritime[0], NYC_LANDMARK_ANCHORS.batteryMaritime[1], 3.6, 2.0, 2.2, 0.0);

    const customHouse = buildUSCustomHouse(kits, scope);
    customHouse.rotation.y = 0.24;
    registerStructure(
      customHouse,
      2,
      4,
      NYC_LANDMARK_ANCHORS.customHouse[0],
      NYC_LANDMARK_ANCHORS.customHouse[1]
    );
    pushFootprint(2, NYC_LANDMARK_ANCHORS.customHouse[0], NYC_LANDMARK_ANCHORS.customHouse[1], 2.9, 2.1, 2.5);

    // 1. Woolworth Building (1913) at exact OSM (-12.28, -19.62) — Neo-Gothic cream terracotta + verdigris copper spire!
    const woolworth = kits.arch.createArtDecoTower(
      {
        width: 2.35,
        depth: 2.35,
        height: 10.6,
        tiers: 3,
        surface: 'deco_terracotta',
        color: '#ede4d2',
        crownColor: '#ffe8b2',
        hasSpire: false,
        hasWaterTower: false,
        seed: 1913,
      },
      scope
    );
    const woolCopperMat = kits.materials.createSurfaceMaterial(
      'verdigris_copper',
      { color: '#63a690', roughness: 0.54 },
      scope
    );
    const woolTerraMat = kits.materials.createSurfaceMaterial('limestone', { color: '#ede4d2' }, scope);
    const woolPyram = new THREE.Mesh(new THREE.ConeGeometry(0.76, 2.45, 4), woolCopperMat);
    woolPyram.rotation.y = Math.PI / 4;
    woolPyram.position.y = 11.9;
    woolPyram.castShadow = true;
    woolworth.add(woolPyram);
    for (const sx of [-0.54, 0.54]) {
      for (const sz of [-0.54, 0.54]) {
        const pinShaft = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.15, 0.18), woolTerraMat);
        pinShaft.position.set(sx, 11.15, sz);
        woolworth.add(pinShaft);
        const pinTip = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.58, 4), woolCopperMat);
        pinTip.rotation.y = Math.PI / 4;
        pinTip.position.set(sx, 11.98, sz);
        woolworth.add(pinTip);
      }
    }
    scope.trackObject(woolworth, { trackMaterials: true });
    registerStructure(woolworth, 2, 4, -12.28, -19.62);
    pushFootprint(2, -12.28, -19.62, 2.45, 2.45, 12.6);

    // 2. 40 Wall Street (1930) at exact OSM (-8.61, -3.77) — Steep verdigris-copper pyramid crown!
    const wall40 = kits.arch.createArtDecoTower(
      {
        width: 2.35,
        depth: 2.35,
        height: 11.2,
        tiers: 3,
        surface: 'limestone',
        color: '#d8cbb4',
        crownColor: '#8ae8c8',
        hasSpire: true,
        hasWaterTower: false,
        seed: 1930,
      },
      scope
    );
    const copperPyrMat = kits.materials.createSurfaceMaterial(
      'verdigris_copper',
      { color: '#6cb8a0', roughness: 0.55 },
      scope
    );
    const pyramid = new THREE.Mesh(new THREE.ConeGeometry(0.92, 2.65, 4), copperPyrMat);
    pyramid.rotation.y = Math.PI / 4;
    pyramid.position.y = 11.95;
    pyramid.castShadow = true;
    wall40.add(pyramid);
    scope.trackObject(wall40, { trackMaterials: true });
    registerStructure(wall40, 2, 4, NYC_LANDMARK_ANCHORS.wall40[0], NYC_LANDMARK_ANCHORS.wall40[1]);
    pushFootprint(2, NYC_LANDMARK_ANCHORS.wall40[0], NYC_LANDMARK_ANCHORS.wall40[1], 2.5, 2.5, 13.4);

    // 3. 70 Pine Street (1932) at exact OSM (-4.03, -4.89) — Stepped Deco spire + glowing lantern + cedar water tower!
    const pine70 = kits.arch.createArtDecoTower(
      {
        width: 2.25,
        depth: 2.25,
        height: 10.8,
        tiers: 3,
        surface: 'deco_terracotta',
        color: '#ded0b6',
        crownColor: '#ffd478',
        hasSpire: true,
        hasWaterTower: true,
        seed: 1932,
      },
      scope
    );
    registerStructure(pine70, 2, 4, NYC_LANDMARK_ANCHORS.pine70[0], NYC_LANDMARK_ANCHORS.pine70[1]);
    pushFootprint(2, NYC_LANDMARK_ANCHORS.pine70[0], NYC_LANDMARK_ANCHORS.pine70[1], 2.35, 2.35, 12.2);

    // 4. New York Stock Exchange Classical Marble Pediment (exact OSM -11.72, -2.99)
    const exchange = kits.arch.createClassicalMonument(
      {
        width: 2.45,
        depth: 2.0,
        height: 1.9,
        columnsX: 6,
        columnsZ: 4,
        hasDome: false,
        hasPediment: true,
        marbleColor: '#e6dfd0',
      },
      scope
    );
    exchange.rotation.y = 0.25;
    registerStructure(exchange, 2, 4, NYC_LANDMARK_ANCHORS.nyse[0], NYC_LANDMARK_ANCHORS.nyse[1]);
    pushFootprint(2, NYC_LANDMARK_ANCHORS.nyse[0], NYC_LANDMARK_ANCHORS.nyse[1], 2.6, 2.1, 2.8);

    // 5. Period-Authentic 1931 Lower Manhattan Neon Marquees mounted flush on Wall St / Broadway / South Ferry corners
    const marqueeDefs: Array<{
      x: number;
      z: number;
      rot: number;
      label: string;
      primary: string;
      border: string;
    }> = [
      { x: -13.2, z: 1.8, rot: 0.2, label: 'BROADWAY', primary: '#34f2aa', border: '#ffd478' },
      { x: -6.4, z: 10.6, rot: 0.42, label: 'SOUTH FERRY', primary: '#ff4872', border: '#ffd166' },
      { x: -10.8, z: -1.8, rot: 0.25, label: 'EXCHANGE', primary: '#ffd166', border: '#ff5c7c' },
      { x: -6.5, z: -3.4, rot: 0.22, label: 'WALL ST', primary: '#4ce6ff', border: '#ffd478' },
    ];
    for (const m of marqueeDefs) {
      const mGroup = new THREE.Group();
      const tex = createNeonMarqueeTexture(m.label, m.primary, m.border, scope);
      const signMat = new THREE.MeshStandardMaterial({
        map: tex,
        emissive: new THREE.Color('#ffffff'),
        emissiveMap: tex,
        emissiveIntensity: 2.5,
        roughness: 0.32,
        metalness: 0.1,
      });
      scope.trackMaterial(signMat);
      neonSignMats.push(signMat);

      const frameMat = kits.materials.createResinMaterial({ color: '#1b2028', metalness: 0.7, roughness: 0.4 }, scope);
      const box = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.62, 0.24), frameMat);
      box.position.y = 2.25;
      mGroup.add(box);

      const frontFace = new THREE.Mesh(new THREE.PlaneGeometry(1.48, 0.54), signMat);
      frontFace.position.set(0, 2.25, 0.13);
      mGroup.add(frontFace);
      const backFace = new THREE.Mesh(new THREE.PlaneGeometry(1.48, 0.54), signMat);
      backFace.position.set(0, 2.25, -0.13);
      backFace.rotation.y = Math.PI;
      mGroup.add(backFace);

      const pool = kits.arch.createLightPool(2.6, m.primary, 0.48, scope);
      mGroup.add(pool);

      mGroup.rotation.y = m.rot;
      scope.trackObject(mGroup, { trackMaterials: true });
      registerStructure(mGroup, 2, 2, m.x, m.z);
    }

    // 6. 1931 Northern Skyscraper Boom Steel Frame & Slewing Construction Crane (Era 2)
    const steelFrameGroup = new THREE.Group();
    const girderMat = kits.materials.createResinMaterial(
      { color: '#6b3a2e', metalness: 0.58, roughness: 0.45 },
      scope
    );
    for (const sx of [-0.9, 0, 0.9]) {
      for (const sz of [-0.9, 0.9]) {
        const col = new THREE.Mesh(new THREE.BoxGeometry(0.11, 5.8, 0.11), girderMat);
        col.position.set(sx, 2.9, sz);
        steelFrameGroup.add(col);
      }
    }
    for (let fl = 1; fl <= 4; fl++) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.1, 1.9), girderMat);
      beam.position.y = fl * 1.35;
      steelFrameGroup.add(beam);
    }
    scope.trackObject(steelFrameGroup, { trackMaterials: true });
    registerStructure(steelFrameGroup, 2, 2, -6.2, -16.8);

    decoNorthCrane = kits.arch.createTowerCrane(7.2, 4.8, scope);
    decoNorthCrane.group.position.set(-6.2, nycHeightFn(-6.2, -16.8) + 1.0, -16.8);
    rootGroup.add(decoNorthCrane.group);

    // ------------------------------------------------------------------------
    // J. ERA 3 · 1976 Bicentennial & World Trade Center Twin Towers
    // ------------------------------------------------------------------------
    const wtcNorth = kits.arch.createModernSkyscraper(
      {
        width: 2.35,
        depth: 2.35,
        height: 16.4,
        style: 'twin_fluted',
        glassTint: '#b9cad8',
        frameColor: '#c6d0da',
        spireHeight: 0, // Authentic July 4, 1976 flat roof (360-ft antenna mast added 1978–79!)
        seed: 19731,
      },
      scope
    );
    const roofTrackMat = kits.materials.createResinMaterial({ color: '#7a848e', metalness: 0.6, roughness: 0.42 }, scope);
    const nTrack = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.16, 1.92), roofTrackMat);
    nTrack.position.y = 16.5;
    wtcNorth.add(nTrack);
    scope.trackObject(wtcNorth, { trackMaterials: true });
    registerStructure(wtcNorth, 3, 3, -21.5, -15.4);
    pushFootprint(3, -21.5, -15.4, 2.5, 2.5, 16.6);

    const wtcSouth = kits.arch.createModernSkyscraper(
      {
        width: 2.35,
        depth: 2.35,
        height: 16.2,
        style: 'twin_fluted',
        glassTint: '#b4c6d4',
        frameColor: '#c2ccd6',
        spireHeight: 0,
        seed: 19732,
      },
      scope
    );
    const sDeck = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.14, 1.85), roofTrackMat);
    sDeck.position.y = 16.3;
    wtcSouth.add(sDeck);
    scope.trackObject(wtcSouth, { trackMaterials: true });
    registerStructure(wtcSouth, 3, 3, -20.1, -11.6);
    pushFootprint(3, -20.1, -11.6, 2.5, 2.5, 16.4);

    // Austin J. Tobin Plaza + Fritz Koenig Bronze Sphere + WTC Plaza Low-Rises 4, 5 & 6 (1976!)
    const wtcPlaza = new THREE.Group();
    const plazaMat = kits.materials.createSurfaceMaterial('limestone', { color: '#9c9a95' }, scope);
    const sphereMat = kits.materials.createBrassMaterial(scope);
    const slab = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.22, 6.8), plazaMat);
    slab.position.y = 0.11;
    wtcPlaza.add(slab);
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.38, 12, 10), sphereMat);
    sphere.position.set(1.25, 0.65, 0);
    wtcPlaza.add(sphere);
    scope.trackObject(wtcPlaza, { trackMaterials: true });
    registerStructure(wtcPlaza, 3, 3, -20.2, -13.5);

    registerStructure(buildWtcPlazaLowRise(1.8, 1.9, 2.2, kits, scope), 3, 3, -17.6, -12.2); // 4 WTC
    registerStructure(buildWtcPlazaLowRise(1.9, 1.9, 2.2, kits, scope), 3, 3, -17.8, -16.2); // 5 WTC
    registerStructure(buildWtcPlazaLowRise(1.9, 2.0, 2.1, kits, scope), 3, 3, -23.0, -17.4); // 6 WTC

    // 1976 Battery Park City Sandy Excavation Landfill along Hudson West Shore (matching nyc_1976_wtc.jpg!)
    const bpcLandfill = buildBatteryParkCityLandfill(kits, scope);
    registerStructure(bpcLandfill, 3, 3, -26.8, -9.8, 0.48);
    pushFootprint(3, -26.8, -9.8, 5.4, 17.5, 1.2, 0.48);

    // East River Container Shipping Pier & Red-Orange Gantry Crane (Era 3)
    const containerPier = buildContainerPierCrane(kits, scope);
    containerPier.rotation.y = 1.08;
    registerStructure(containerPier, 3, 3, 2.5, -1.6, 0.0);
    pushFootprint(3, 5.0, -0.4, 3.4, 3.4, 4.2, 0.0);

    // ------------------------------------------------------------------------
    // K. ERA 4 · 2026 Resilient Glass Spire, Oculus, 9/11 Memorial & Eco-Harbor
    // ------------------------------------------------------------------------

    // 1. Bespoke 8-Facet Sapphire-Silver One World Trade Center (1,776 ft at exact OSM -22.25, -16.83!)
    const oneWtcBuild = buildOneWorldTradeCenter(kits, scope);
    oneWtcGlassMat = oneWtcBuild.glassMat;
    oneWtcRedBeaconMat = oneWtcBuild.redBeaconMat;
    registerStructure(oneWtcBuild.group, 4, 4, -22.25, -16.83);
    pushFootprint(4, -22.25, -16.83, 2.6, 2.6, 18.0);

    // 2. The Oculus White Ribbed Dove-Wing Pavilion (2016 at exact OSM -17.19, -14.68!)
    const oculus = buildOculusPavilion(kits, scope);
    oculus.rotation.y = 0.24;
    registerStructure(oculus, 4, 4, -17.19, -14.68);
    pushFootprint(4, -17.19, -14.68, 3.8, 2.4, 3.4);

    // 3. 9/11 Memorial Twin Reflecting Pools & Swamp White Oak Grove (exact OSM -20.58, -13.02!)
    const memPools = buildMemorialPools(kits, scope);
    registerStructure(memPools, 4, 4, NYC_LANDMARK_ANCHORS.wtcMemorial[0], NYC_LANDMARK_ANCHORS.wtcMemorial[1]);

    // 4. 3 World Trade Center with Rogers Stirk Harbour exposed diagonal steel K-bracing (exact OSM -17.09, -13.01!)
    const wtc3 = kits.arch.createModernSkyscraper(
      {
        width: 2.15,
        depth: 2.15,
        height: 12.2,
        style: 'stepped_glass',
        glassTint: '#9cc6e4',
        frameColor: '#b4c8da',
        seed: 2018,
      },
      scope
    );
    toneDownSupportingTowerCrown(wtc3, 0.52);
    const kBraceMat = kits.materials.createResinMaterial(
      { color: '#cfdbe6', metalness: 0.72, roughness: 0.32 },
      scope
    );
    for (let tier = 0; tier < 3; tier++) {
      const ty = 2.4 + tier * 2.15;
      for (const sz of [-1.1, 1.1]) {
        for (const sx of [-0.46, 0.46]) {
          const diag = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.95, 0.07), kBraceMat);
          diag.position.set(sx, ty, sz);
          diag.rotation.z = sx < 0 ? -0.44 : 0.44;
          wtc3.add(diag);
        }
      }
    }
    scope.trackObject(wtc3, { trackMaterials: true });
    registerStructure(wtc3, 4, 4, -17.09, -13.01);
    pushFootprint(4, -17.09, -13.01, 2.25, 2.25, 12.2);

    // 5. Brookfield Place (World Financial Center) & Arched Winter Garden Atrium (exact OSM Hudson shore!)
    const brookfield = buildBrookfieldPlaceBPC(kits, scope);
    brookfield.rotation.y = 0.14;
    registerStructure(brookfield, 4, 4, -26.8, -13.5, 0.48);
    pushFootprint(4, -26.8, -13.5, 4.6, 13.8, 8.8, 0.48);

    // 6. Sleek Glazed-Steel Whitehall Ferry Terminal (2005, Era 4 at exact OSM -9.06, 12.85!)
    const whitehall = buildWhitehallTerminal2005(kits, scope);
    whitehall.rotation.y = 0.25;
    registerStructure(
      whitehall,
      4,
      4,
      NYC_LANDMARK_ANCHORS.whitehallFerry[0],
      NYC_LANDMARK_ANCHORS.whitehallFerry[1],
      0.0
    );

    // 7. Lush Green Terraced Battery & Brooklyn Bridge Park Eco-Piers (Era 4!)
    const ecoPierBattery = buildEcoPier(4.2, 2.0, kits, scope);
    ecoPierBattery.rotation.y = 0.22;
    registerStructure(ecoPierBattery, 4, 4, -14.5, 14.5, 0.0);

    const ecoPierEast = buildEcoPier(5.4, 2.1, kits, scope);
    ecoPierEast.rotation.y = 1.08;
    registerStructure(ecoPierEast, 4, 4, 1.2, 1.4, 0.0);

    const bkEcoPierA = buildEcoPier(4.8, 2.15, kits, scope);
    bkEcoPierA.rotation.y = -1.68;
    registerStructure(bkEcoPierA, 4, 4, 21.8, -3.6, 0.0);

    const bkEcoPierB = buildEcoPier(4.6, 2.05, kits, scope);
    bkEcoPierB.rotation.y = -1.68;
    registerStructure(bkEcoPierB, 4, 4, 23.0, 5.2, 0.0);

    // ------------------------------------------------------------------------
    // L. Instanced 3D Golden Scaffolding Rigs & Transition Tower Cranes
    // ------------------------------------------------------------------------
    for (const targetEra of [1, 2, 3, 4]) {
      const rig = kits.arch.createInstancedScaffoldingRig(footprintsByTargetEra[targetEra], scope);
      scaffoldRigs[targetEra] = rig;
      rootGroup.add(rig.group);
    }

    const craneCoords: Array<[number, number, number, number]> = [
      [-9.5, -4.5, 11.2, 5.4],
      [-21.2, -14.5, 14.2, 5.8],
      [-5.5, 4.5, 9.2, 4.8],
    ];
    for (const [cx, cz, ch, jib] of craneCoords) {
      const crane = kits.arch.createTowerCrane(ch, jib, scope);
      crane.group.position.set(cx, nycHeightFn(cx, cz), cz);
      crane.group.visible = false;
      transitionCranes.push(crane);
      rootGroup.add(crane.group);
    }

    // ------------------------------------------------------------------------
    // M. Continuous Micro-Life: Harbor Vessels, Bridge Traffic, El Train, Cabs & Cyclists
    // ------------------------------------------------------------------------

    // Era 0 (1776): Colonial Sloops & Wooden Rowing Skiffs in Upper Bay & East River
    const sloopConfigs: Array<[number, number, number, number, number, number, string]> = [
      [8.5, 5.5, 4.6, 2.8, 0.16, 0.2, '#6b472d'],
      [3.5, 22.5, 6.2, 3.4, 0.13, 2.1, '#7c5234'],
      [11.5, -3.5, 3.8, 2.5, 0.18, 4.2, '#5e3f28'],
      [-8.5, 24.5, 5.4, 2.8, 0.15, 5.4, '#734d32'],
    ];
    for (const [cx, cz, rx, rz, spd, ph, col] of sloopConfigs) {
      const ship = kits.arch.createMiniatureVehicle('sailing_ship', col, scope);
      rootGroup.add(ship);
      vessels.push({
        group: ship,
        eraMin: 0,
        eraMax: 0,
        pathCenterX: cx,
        pathCenterZ: cz,
        radiusX: rx,
        radiusZ: rz,
        speed: spd,
        phase: ph,
        bobAmp: 0.08,
      });
    }

    for (let i = 0; i < 3; i++) {
      const skiff = buildWoodenSkiff(kits, scope);
      rootGroup.add(skiff);
      vessels.push({
        group: skiff,
        eraMin: 0,
        eraMax: 0,
        pathCenterX: 3.0 + i * 3.8,
        pathCenterZ: 15.5 - i * 4.2,
        radiusX: 2.2,
        radiusZ: 1.6,
        speed: 0.24 + i * 0.03,
        phase: i * 1.9,
        bobAmp: 0.05,
        clockwise: i % 2 === 0,
      });
    }

    // Era 0 Horse-Drawn Wagons rolling along real Broadway / Pearl St corridor
    const broadwayCurve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(-14.2, 0, 4.2),
        new THREE.Vector3(-13.8, 0, -2.5),
        new THREE.Vector3(-12.6, 0, -12.0),
        new THREE.Vector3(-10.5, 0, -20.0),
        new THREE.Vector3(-6.2, 0, -14.5),
        new THREE.Vector3(-3.8, 0, -4.5),
        new THREE.Vector3(-5.8, 0, 5.2),
        new THREE.Vector3(-10.4, 0, 7.2),
      ],
      true
    );

    for (let i = 0; i < 3; i++) {
      const wagon = kits.arch.createMiniatureVehicle('wagon', undefined, scope);
      wagon.scale.setScalar(0.8);
      rootGroup.add(wagon);
      movers.push({
        group: wagon,
        eraMin: 0,
        eraMax: 0,
        curve: broadwayCurve,
        speed: 0.028,
        offset: i / 3,
        yOffset: 0.04,
      });
    }

    // Era 1–2 (1886–1931): Transatlantic Steam Immigrant Liners + Paddle-Wheel Ferries + Tugboats
    for (let i = 0; i < 2; i++) {
      const liner = buildSteamImmigrantLiner(kits, scope);
      rootGroup.add(liner);
      vessels.push({
        group: liner,
        eraMin: 1,
        eraMax: 2,
        pathCenterX: 2.5 + i * 3.5,
        pathCenterZ: 23.0 + i * 2.5,
        radiusX: 7.2,
        radiusZ: 3.4,
        speed: 0.13 + i * 0.025,
        phase: i * Math.PI,
        bobAmp: 0.06,
      });
    }

    for (let i = 0; i < 2; i++) {
      const pf = buildPaddleWheelFerry(kits, scope);
      rootGroup.add(pf.group);
      vessels.push({
        group: pf.group,
        eraMin: 1,
        eraMax: 1,
        pathCenterX: 9.5 + i * 2.6,
        pathCenterZ: -2.0 + i * 6.8,
        radiusX: 4.0,
        radiusZ: 2.6,
        speed: 0.19,
        phase: i * 2.4 + 0.6,
        bobAmp: 0.05,
        clockwise: i === 1,
        paddleWheels: pf.wheels,
      });
    }

    for (let i = 0; i < 2; i++) {
      const tug = buildHarborTugboat(kits, scope);
      rootGroup.add(tug);
      vessels.push({
        group: tug,
        eraMin: 2,
        eraMax: 2,
        pathCenterX: 8.5 + i * 3.4,
        pathCenterZ: 1.5 + i * 5.8,
        radiusX: 4.2,
        radiusZ: 2.8,
        speed: 0.21,
        phase: i * 3.0 + 1.1,
        bobAmp: 0.055,
      });
    }

    // Elevated Steam Locomotive ("The El") gliding along Pearl St iron trestle (Eras 1..2)
    const elTrain = new THREE.Group();
    const loco = kits.arch.createMiniatureVehicle('steam_locomotive', '#22262c', scope);
    loco.scale.setScalar(0.78);
    elTrain.add(loco);
    const coachMat = kits.materials.createResinMaterial({ color: '#7a3f2d', roughness: 0.7 }, scope);
    const coachWin = kits.materials.createEmissiveMaterial('#ffe19e', 2.4, scope);
    for (let c = 1; c <= 2; c++) {
      const car = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.48, 1.28), coachMat);
      car.position.set(0, 0.34, -c * 1.44);
      elTrain.add(car);
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.15, 1.1), coachWin);
      win.position.set(0, 0.4, -c * 1.44);
      elTrain.add(win);
    }
    const sparkMat = kits.materials.createEmissiveMaterial('#88e0ff', 4.4, scope, false);
    const railSpark = new THREE.Mesh(new THREE.SphereGeometry(0.13, 6, 6), sparkMat);
    railSpark.position.set(0.24, 0.08, -0.38);
    elTrain.add(railSpark);
    scope.trackObject(elTrain, { trackMaterials: true });
    rootGroup.add(elTrain);
    movers.push({
      group: elTrain,
      eraMin: 1,
      eraMax: 2,
      curve: elCurve,
      speed: 0.11,
      offset: 0.15,
      yOffset: 0.02,
      sparkMesh: railSpark,
    });

    // Dedicated Bridge Deck Traffic Streams across sculpted Brooklyn Bridge & Manhattan Bridge (Eras 2..4)!
    for (let i = 0; i < 8; i++) {
      const cab = kits.arch.createMiniatureVehicle(
        i % 2 === 0 ? 'yellow_cab' : 'streamliner_car',
        i % 2 === 0 ? '#ebb62d' : '#cad4de',
        scope
      );
      cab.scale.setScalar(0.72);
      rootGroup.add(cab);
      movers.push({
        group: cab,
        eraMin: 2,
        eraMax: 4,
        curve: brooklynBridgeBuild.deckCurve,
        speed: 0.11 + (i % 3) * 0.015,
        offset: i / 8,
        yOffset: 0.04,
      });
    }
    for (let i = 0; i < 6; i++) {
      const car = kits.arch.createMiniatureVehicle(
        i % 2 === 0 ? 'streamliner_car' : 'yellow_cab',
        i % 2 === 0 ? '#cad4de' : '#eab634',
        scope
      );
      car.scale.setScalar(0.72);
      rootGroup.add(car);
      movers.push({
        group: car,
        eraMin: 2,
        eraMax: 4,
        curve: manhattanBridgeBuild.deckCurve,
        speed: 0.12 + (i % 2) * 0.02,
        offset: i / 6,
        yOffset: 0.04,
      });
    }

    // Era 3–4 (1976–2026): Iconic Orange Staten Island Ferries departing Whitehall Terminal across Upper Bay!
    for (let i = 0; i < 2; i++) {
      const ferry = buildStatenIslandFerry(kits, scope);
      rootGroup.add(ferry);
      vessels.push({
        group: ferry,
        eraMin: 3,
        eraMax: 4,
        pathCenterX: -3.5 + i * 6.5,
        pathCenterZ: 22.8 - i * 2.5,
        radiusX: 6.2,
        radiusZ: 2.8,
        speed: 0.15,
        phase: i * 2.8,
        bobAmp: 0.05,
      });
    }

    // Operation Sail 1976 Bicentennial Tall Ships Armada parading past Lady Liberty & Battery Park!
    for (let i = 0; i < 5; i++) {
      const opShip = kits.arch.createMiniatureVehicle('sailing_ship', '#e6ded0', scope);
      opShip.scale.setScalar(1.08);
      rootGroup.add(opShip);
      vessels.push({
        group: opShip,
        eraMin: 3,
        eraMax: 3,
        pathCenterX: 3.5,
        pathCenterZ: 17.5,
        radiusX: 6.0 + (i % 2) * 2.2,
        radiusZ: 3.5 + (i % 2) * 1.2,
        speed: 0.12,
        phase: (i / 5) * Math.PI * 2,
        bobAmp: 0.07,
      });
    }

    helicopterRig = buildRiverHelicopter(kits, scope);
    helicopterRig.group.visible = false;
    rootGroup.add(helicopterRig.group);

    // Era 4 (2026): Sleek Cyan-Wake Electric NYC Ferries & Battery Waterfront Greenway Cyclists!
    const wakeMat = new THREE.MeshBasicMaterial({
      color: '#52e8ff',
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    scope.trackMaterial(wakeMat);

    for (let i = 0; i < 3; i++) {
      const eFerry = kits.arch.createMiniatureVehicle('electric_ferry', '#eff4f8', scope);
      const wakeGeo = new THREE.PlaneGeometry(1.1, 3.0);
      wakeGeo.rotateX(-Math.PI / 2);
      scope.trackGeometry(wakeGeo);
      const wakeMesh = new THREE.Mesh(wakeGeo, wakeMat);
      wakeMesh.position.set(0, 0.06, -2.45);
      eFerry.add(wakeMesh);
      rootGroup.add(eFerry);
      vessels.push({
        group: eFerry,
        eraMin: 4,
        eraMax: 4,
        pathCenterX: 9.5 + i * 1.4,
        pathCenterZ: -1.5 + i * 4.5,
        radiusX: 4.8,
        radiusZ: 3.2,
        speed: 0.21 + i * 0.025,
        phase: i * 2.1,
        bobAmp: 0.04,
        wakeMesh,
      });
    }

    const greenwayCurve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(-21.2, 0, 10.6),
        new THREE.Vector3(-17.2, 0, 12.8),
        new THREE.Vector3(-12.2, 0, 13.8),
        new THREE.Vector3(-11.2, 0, 9.2),
        new THREE.Vector3(-14.2, 0, 6.4),
        new THREE.Vector3(-19.5, 0, 7.6),
      ],
      true
    );
    const bikeGlowMat = kits.materials.createEmissiveMaterial('#88f4ff', 2.6, scope);
    for (let i = 0; i < 4; i++) {
      const cyc = new THREE.Group();
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.26, 0.46), bikeGlowMat);
      frame.position.y = 0.2;
      cyc.add(frame);
      scope.trackObject(cyc, { trackMaterials: false });
      rootGroup.add(cyc);
      movers.push({
        group: cyc,
        eraMin: 4,
        eraMax: 4,
        curve: greenwayCurve,
        speed: 0.11,
        offset: i / 4,
        yOffset: 0.05,
      });
    }

    // ------------------------------------------------------------------------
    // N. Atmospheric Rigs: Weather (Snow / Rain), 1976 Fireworks & 2026 Sky Drones
    // ------------------------------------------------------------------------
    weatherRig = kits.arch.createWeatherParticleRig(scope);
    rootGroup.add(weatherRig.group);

    fireworksRig = kits.arch.createFireworksRig(
      [
        [7.5, 13.5, 12.5],
        [14.5, 15.2, 4.5],
        [13.5, 14.2, -5.5],
        [-2.5, 15.8, 19.5],
        [17.5, 16.5, 11.5],
        [4.5, 13.0, 2.5],
      ],
      scope
    );
    fireworksRig.group.visible = false;
    rootGroup.add(fireworksRig.group);

    droneRig = kits.arch.createDroneConstellation(generate1776TallShipDronePoints(), scope);
    droneRig.group.visible = false;
    rootGroup.add(droneRig.group);

    // Collect every additive ground light-pool decal once so daytime eras cleanly hide nocturnal ground puddles!
    lightPoolRecords.length = 0;
    const poolTex = kits.textures.getLightPoolTexture();
    const seenPools = new Set<THREE.MeshBasicMaterial>();
    rootGroup.traverse((obj) => {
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
  };

  // ==========================================================================
  // 7. Lighting Profile Synthesizer (Daylight-Majority + Smooth Era Interpolation!)
  // ==========================================================================

  const getEraLightProfile = (
    eraFloat: number,
    transitionPhase: EraTransitionPhase,
    overrides: StudioOverrides
  ): LightingState => {
    const clamped = Math.max(0, Math.min(4, eraFloat));
    const idxA = Math.min(4, Math.floor(clamped));
    const idxB = Math.min(4, Math.ceil(clamped));
    const mixT = smootherstep(0, 1, clamped - idxA);

    const eraA = NYC_ERAS[idxA];
    const eraB = NYC_ERAS[idxB];
    const domEra = mixT < 0.5 ? eraA : eraB;

    // Smooth continuous interpolation across eraFloat (NEVER snaps at Math.round!)
    const baseNight = lerp(eraA.defaultNightFactor, eraB.defaultNightFactor, mixT);
    const baseWeatherInt = lerp(eraA.weatherIntensity, eraB.weatherIntensity, mixT);
    const bloomFor = (i: number) => (i === 3 ? 0.56 : i === 2 ? 0.58 : i === 4 ? 0.54 : 0.44);
    const bloomBase = lerp(bloomFor(idxA), bloomFor(idxB), mixT);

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

    // Smooth era-specific photographic accents (zero binary cutoffs!)
    const e1W = 1.0 - smoothstep(0.0, 0.85, Math.abs(clamped - 1.0));
    const e4W = 1.0 - smoothstep(0.0, 0.85, Math.abs(clamped - 4.0));
    const dayAmt = 1.0 - smoothstep(0.18, 0.55, state.nightFactor);

    // 1886 Golden Afternoon Harbor Sunlight matching nyc_1886_harbor.jpg
    if (e1W > 0.01 && dayAmt > 0.01 && overrides.timeOfDay === null) {
      const w = e1W * dayAmt;
      state.sunColor.lerp(new THREE.Color('#ffdca4'), w * 0.28);
      state.skyHorizonColor.lerp(new THREE.Color('#e6c9a4'), w * 0.24);
      state.fogColor.copy(state.skyHorizonColor);
    }

    // 2026 Crisp Sunset-Cobalt Blue Hour: sunlit sapphire One WTC + 863 OSM rooftops AND sparkling skyline windows!
    if (e4W > 0.01 && overrides.timeOfDay === null) {
      const duskW = e4W * smoothstep(0.28, 0.55, state.nightFactor) * (1.0 - smoothstep(0.68, 0.90, state.nightFactor));
      if (duskW > 0.01) {
        state.skyTopColor.lerp(new THREE.Color('#102348'), duskW * 0.55);
        state.skyHorizonColor.lerp(new THREE.Color('#355284'), duskW * 0.48);
        state.fogColor.copy(state.skyHorizonColor);
        state.hemiSkyColor.lerp(new THREE.Color('#6f94c8'), duskW * 0.42);
      }
    }

    // Smooth nocturnal contrast dampening for rainy 1931 jazz night / dark manual overrides
    const nightDamp = smoothstep(0.54, 0.82, state.nightFactor);
    state.ambientIntensity *= lerp(1.0, 0.88, nightDamp);
    state.hemiIntensity *= lerp(1.0, 0.93, nightDamp);
    return state;
  };

  // ==========================================================================
  // 8. Pure Deterministic Pose Evaluator (Scrubbing + Split-Screen Safe!)
  // ==========================================================================

  const updateWaterReflectionLights = (eraFloat: number, nightFactor: number) => {
    if (!waterHandle) return;
    const nBoost = smoothstep(0.18, 0.72, nightFactor) * 1.18;
    let count = 0;

    const addLight = (x: number, y: number, z: number, hex: string, intensity: number) => {
      if (count >= 12) return;
      reflectPool[count].position.set(x, y, z);
      reflectPool[count].color.set(hex);
      reflectPool[count].intensity = intensity * nBoost;
      count++;
    };

    // Permanent Battery Liberty Oak & Battery Park waterfront golden spill
    addLight(ANCHOR_X, 2.8, ANCHOR_Z + 4.5, '#ffb758', 0.95);

    if (eraFloat < 0.85) {
      addLight(-1.0, 1.8, 5.5, '#ffae4d', 0.85);
      addLight(2.4, 1.8, -1.2, '#ffae4d', 0.78);
      addLight(-6.5, 1.8, 12.2, '#ffb85e', 0.72);
      addLight(8.5, 1.5, 6.2, '#ffd086', 0.52);
    }

    if (eraFloat >= 0.55) {
      const e1In = clamp01((eraFloat - 0.55) / 0.45);
      // Lady Liberty blazing golden torch reflection ribbon in Upper Bay!
      addLight(LIBERTY_X, 9.2, LIBERTY_Z, '#ffc252', 1.65 * e1In);
      // Brooklyn Bridge warm amber necklace across the East River!
      addLight(12.3, 6.0, -14.9, '#ffd480', 1.15 * e1In);
      addLight(22.26, 6.0, -11.73, '#ffd480', 1.15 * e1In);
      addLight(17.4, 4.2, -13.1, '#ffcb6e', 1.0 * e1In);
    }

    if (eraFloat >= 1.55 && eraFloat < 2.65) {
      const m = clamp01(1 - Math.abs(eraFloat - 2.0) * 1.1);
      addLight(-6.4, 3.5, 11.2, '#ff4872', 1.0 * m);
      addLight(-8.6, 12.0, -3.8, '#7ce8c4', 0.92 * m);
      addLight(-4.0, 11.5, -4.9, '#ffd478', 0.95 * m);
      addLight(23.5, 5.2, -25.5, '#ffe098', 0.88 * m);
    }

    if (eraFloat >= 2.55 && eraFloat < 3.65) {
      const m = clamp01(1 - Math.abs(eraFloat - 3.0) * 1.1);
      const fw = 0.85 + fireworkFlashBoost * 1.2;
      addLight(-21.0, 16.0, -13.8, '#d8e8ff', 0.95 * m);
      addLight(2.5, 2.8, -1.5, '#ff8e42', 0.95 * m);
      addLight(7.5, 13.5, 12.5, '#ffd872', 1.25 * m * fw);
      addLight(14.5, 14.5, 4.5, '#ff6e7e', 1.15 * m * fw);
      addLight(-2.5, 14.0, 19.5, '#74c8ff', 1.15 * m * fw);
    }

    if (eraFloat >= 3.55) {
      const m = clamp01((eraFloat - 3.55) / 0.45);
      addLight(-22.25, 18.0, -16.83, '#88d4ff', 1.2 * m);
      addLight(-28.0, 2.6, -12.0, '#ffdfa0', 0.9 * m);
      addLight(-21.5, 2.2, 9.2, '#ffd286', 0.85 * m);
      addLight(-5.25, 1.8, 12.6, '#62f0e4', 0.95 * m);
      addLight(6.5, 14.2, 8.5, '#ffd67c', 1.35 * m);
      addLight(24.0, 3.0, -4.0, '#ffbe64', 0.92 * m);
    }

    waterHandle.setReflectionLights(reflectPool.slice(0, count));
  };

  const evaluatePose = (
    eraFloat: number,
    transitionPhase: EraTransitionPhase,
    overrides: StudioOverrides,
    _revealRadius: number
  ): void => {
    currentEraFloat = Math.max(0, Math.min(4, eraFloat));
    const lighting = getEraLightProfile(currentEraFloat, transitionPhase, overrides);
    currentNightFactor = lighting.nightFactor;
    currentWeather = lighting.weather;
    currentWeatherIntensity = lighting.weatherIntensity;
    lastScaffoldProgress = transitionPhase.inTransition ? transitionPhase.scaffoldProgress : 0;

    // Bind baked top-down streetlight radiance map strictly scaled by nightFactor (ZERO daytime yellow puddles!)
    const nightLampWeight =
      smoothstep(0.20, 0.70, lighting.nightFactor) * transitionPhase.lightUpProgress;
    if (streetlightRadiance && kitsRef) {
      const eraLampScale = lerp(0.24, 0.38, smoothstep(0.0, 3.6, currentEraFloat)) * nightLampWeight;
      streetlightRadiance.apply(kitsRef, eraLampScale);
    }

    // Dial additive harbor & streetlamp ground spotlight puddles cleanly off in daylight!
    const nightPoolScale =
      smoothstep(0.18, 0.68, lighting.nightFactor) * transitionPhase.lightUpProgress;
    for (let i = 0; i < lightPoolRecords.length; i++) {
      const rec = lightPoolRecords[i];
      rec.mat.opacity = rec.baseOpacity * nightPoolScale;
      rec.mat.visible = nightPoolScale > 0.005;
    }

    // Update distant Midtown, Jersey City & Outer Brooklyn horizon metropolis
    distantHorizon?.update(currentEraFloat, lighting.nightFactor, 0, overrides.plinthMode);

    // Evaluate Real OSM City Fabric, Street Grid & Parks deterministically!
    realCityHandle?.evaluate(currentEraFloat, transitionPhase, [ANCHOR_X, ANCHOR_Z]);
    realRoadHandle?.evaluate(currentEraFloat);
    realParksHandle?.evaluate(currentEraFloat);

    const neonNight = smoothstep(0.20, 0.76, lighting.nightFactor);
    const neonInt = (0.14 + neonNight * 2.56) * transitionPhase.lightUpProgress;
    for (let i = 0; i < neonSignMats.length; i++) {
      neonSignMats[i].emissiveIntensity = neonInt;
    }

    // Authentic Statue of Liberty copper oxidation chemistry (1886 burnished copper -> 1920+ seafoam verdigris!)
    if (libertyCopperMat) {
      const patinaT = clamp01((currentEraFloat - 1.0) / 1.0);
      libertyCopperMat.color.copy(LIBERTY_FRESH_COPPER).lerp(LIBERTY_VERDIGRIS, patinaT);
      libertyCopperMat.metalness = lerp(0.58, 0.24, patinaT);
      libertyCopperMat.roughness = lerp(0.36, 0.62, patinaT);
    }

    if (pierAClockMat) {
      const clockActive = clamp01((currentEraFloat - 1.4) / 0.5);
      pierAClockMat.emissiveIntensity =
        (0.12 + clockActive * 2.25 * smoothstep(0.18, 0.72, lighting.nightFactor)) *
        transitionPhase.lightUpProgress;
    }

    const duskWindowMult =
      smoothstep(0.22, 0.72, lighting.nightFactor) * transitionPhase.lightUpProgress;
    if (oneWtcGlassMat) {
      oneWtcGlassMat.emissiveIntensity = 0.08 + duskWindowMult * 0.92;
    }

    if (terrainHandle) {
      terrainHandle.setEraPaving(clamp01((currentEraFloat - 0.6) / 1.8));
      terrainHandle.setHorizonColor(lighting.skyHorizonColor);
      if (lastPlinthMode !== overrides.plinthMode) {
        terrainHandle.setPlinthMode(overrides.plinthMode);
        lastPlinthMode = overrides.plinthMode;
      }
    }
    if (waterHandle) {
      waterHandle.setPlinthMix(overrides.plinthMode === 'plinth' ? 1.0 : 0.0);
      waterHandle.setHorizonColor(lighting.skyHorizonColor);
      waterHandle.setSun(lighting.sunDirection, lighting.sunColor, lighting.nightFactor);
      updateWaterReflectionLights(currentEraFloat, lighting.nightFactor);
    }

    // Evaluate EVERY sculpted hero structure deterministically
    const inTrans = transitionPhase.inTransition;
    const fromEra = transitionPhase.fromEra;
    const toEra = transitionPhase.toEra;
    const snappedEra = Math.round(currentEraFloat);

    for (let i = 0; i < managedStructures.length; i++) {
      const s = managedStructures[i];

      if (!inTrans) {
        const active = snappedEra >= s.startEra && snappedEra <= s.endEra;
        s.object.visible = active;
        if (active) {
          s.object.scale.set(1, 1, 1);
          s.object.position.y = s.baseY;
        }
        continue;
      }

      const aliveInFrom = fromEra >= s.startEra && fromEra <= s.endEra;
      const aliveInTo = toEra >= s.startEra && toEra <= s.endEra;

      if (aliveInFrom && aliveInTo) {
        s.object.visible = true;
        s.object.scale.set(1, 1, 1);
        s.object.position.y = s.baseY;
      } else if (aliveInFrom && !aliveInTo) {
        const localDem = clamp01((transitionPhase.demolishProgress - s.radialNorm * 0.32) / 0.68);
        const eased = smootherstep(0, 1, localDem);
        if (eased >= 0.985) {
          s.object.visible = false;
        } else {
          s.object.visible = true;
          if (s.animateScaleY) {
            s.object.scale.set(1, Math.max(0.01, 1 - eased), 1);
            s.object.position.y = s.baseY - eased * 0.25;
          } else {
            s.object.scale.setScalar(Math.max(0.01, 1 - eased));
          }
        }
      } else if (!aliveInFrom && aliveInTo) {
        const localBuild = clamp01((transitionPhase.buildProgress - s.radialNorm * 0.28) / 0.72);
        const eased = smootherstep(0, 1, localBuild);
        if (eased <= 0.01) {
          s.object.visible = false;
        } else {
          s.object.visible = true;
          if (s.animateScaleY) {
            s.object.scale.set(1, Math.max(0.01, eased), 1);
            s.object.position.y = s.baseY;
          } else {
            s.object.scale.setScalar(Math.max(0.01, eased));
          }
        }
      } else {
        s.object.visible = false;
      }
    }

    for (const eraKey of [1, 2, 3, 4]) {
      const rig = scaffoldRigs[eraKey];
      if (!rig) continue;
      if (inTrans && toEra === eraKey && transitionPhase.scaffoldProgress > 0.01) {
        rig.update(transitionPhase.scaffoldProgress, transitionPhase.buildProgress, 1.0);
      } else {
        rig.update(0, 0, 0);
      }
    }

    const activeRoundEra = inTrans
      ? transitionPhase.progress < 0.45
        ? fromEra
        : toEra
      : snappedEra;

    for (let i = 0; i < vessels.length; i++) {
      const v = vessels[i];
      v.group.visible = activeRoundEra >= v.eraMin && activeRoundEra <= v.eraMax;
    }
    for (let i = 0; i < movers.length; i++) {
      const m = movers[i];
      m.group.visible = activeRoundEra >= m.eraMin && activeRoundEra <= m.eraMax;
    }
    if (helicopterRig) {
      helicopterRig.group.visible = activeRoundEra === 3;
    }
    if (libertyTorchLight) {
      const libAppear = clamp01((currentEraFloat - 0.5) * 2);
      const torchNight = smoothstep(0.18, 0.76, lighting.nightFactor);
      libertyTorchLight.visible = libAppear > 0.01;
      libertyTorchLight.intensity = (0.32 + torchNight * 3.85) * libAppear;
    }

    if (fireworksRig) {
      const fwActive = lighting.weather === 'fireworks' && lighting.weatherIntensity > 0.05;
      fireworksRig.group.visible = fwActive;
    }
    if (droneRig) {
      const droneVis = clamp01((currentEraFloat - 3.65) / 0.32);
      droneRig.group.visible = droneVis > 0.02;
    }

    if (decoNorthCrane) {
      decoNorthCrane.group.visible = activeRoundEra === 2;
    }
    for (let i = 0; i < transitionCranes.length; i++) {
      const cr = transitionCranes[i];
      const activeFactor = inTrans ? transitionPhase.scaffoldProgress : 0;
      cr.group.visible = activeFactor > 0.03;
    }

    tmpHorizonCol.copy(lighting.skyHorizonColor);
  };

  // ==========================================================================
  // 9. Continuous Closed-Form Micro-Life (Real OSM Traffic, Boats, Trains, Drones, Fireworks)
  // ==========================================================================

  const evaluateMicroLife = (
    wallTime: number,
    dt: number,
    eraFloat: number,
    overrides: StudioOverrides
  ): void => {
    waterHandle?.update(wallTime);

    // 1. Continuous 165-vehicle animated street traffic & subtle horizon city twinkle!
    realRoadHandle?.updateTraffic(wallTime, eraFloat);
    distantHorizon?.update(eraFloat, currentNightFactor, wallTime, overrides.plinthMode);

    // 2. Permanent Liberty Oak ember brazier gentle organic flicker
    if (anchorFlameMesh) {
      const flick = 0.92 + Math.sin(wallTime * 8.4) * 0.08 + Math.cos(wallTime * 13.7) * 0.05;
      anchorFlameMesh.scale.set(flick, 1.0 + (flick - 0.92) * 1.4, flick);
      anchorFlameMesh.rotation.y = wallTime * 1.6;
    }

    // 3. Statue of Liberty torch pulse & One WTC 1,776-ft aviation-red beacon pulse
    if (libertyTorchMesh) {
      const tFlick = 0.94 + Math.sin(wallTime * 7.2) * 0.06;
      libertyTorchMesh.scale.set(tFlick, 1.0 + Math.sin(wallTime * 11.0) * 0.08, tFlick);
    }
    if (oneWtcRedBeaconMat) {
      const pulse = 0.65 + 0.35 * Math.sin(wallTime * 3.6);
      const beaconNight = smoothstep(0.20, 0.72, currentNightFactor);
      oneWtcRedBeaconMat.emissiveIntensity = 0.85 + beaconNight * (1.85 + pulse * 1.35);
    }

    // 4. Construction Tower Cranes
    for (let i = 0; i < transitionCranes.length; i++) {
      transitionCranes[i].update(wallTime + i * 2.1, lastScaffoldProgress);
    }
    if (decoNorthCrane && decoNorthCrane.group.visible) {
      decoNorthCrane.update(wallTime + 1.4, 1.0);
    }

    // 5. Harbor Vessels
    for (let i = 0; i < vessels.length; i++) {
      const v = vessels[i];
      if (!v.group.visible) continue;
      const dir = v.clockwise ? -1 : 1;
      const theta = wallTime * v.speed * dir + v.phase;
      const x = v.pathCenterX + Math.cos(theta) * v.radiusX;
      const z = v.pathCenterZ + Math.sin(theta) * v.radiusZ;
      const dx = -Math.sin(theta) * v.radiusX * dir;
      const dz = Math.cos(theta) * v.radiusZ * dir;

      v.group.position.set(x, 0.02 + Math.sin(wallTime * 2.2 + v.phase) * v.bobAmp, z);
      v.group.rotation.y = Math.atan2(dx, dz);
      v.group.rotation.z = Math.sin(wallTime * 1.9 + v.phase) * 0.045;
      v.group.rotation.x = Math.cos(wallTime * 1.5 + v.phase) * 0.03;

      if (v.wakeMesh) {
        const pulse = 0.88 + Math.sin(wallTime * 4.5 + i) * 0.14;
        v.wakeMesh.scale.set(pulse, 1, 0.92 + Math.cos(wallTime * 3.8 + i) * 0.1);
      }
      if (v.paddleWheels) {
        for (let pw = 0; pw < v.paddleWheels.length; pw++) {
          v.paddleWheels[pw].rotation.x = wallTime * 5.2;
        }
      }
    }

    // 6. Wagons, Elevated El Train, Bridge Deck Traffic & Greenway Cyclists
    for (let i = 0; i < movers.length; i++) {
      const m = movers[i];
      if (!m.group.visible) continue;
      const u = (wallTime * m.speed + m.offset) % 1.0;
      const uNext = (u + 0.015) % 1.0;
      m.curve.getPointAt(u, tmpPos);
      m.curve.getPointAt(uNext, tmpAhead);

      const y = tmpPos.y > 0.5 ? tmpPos.y + m.yOffset : nycHeightFn(tmpPos.x, tmpPos.z) + m.yOffset;
      m.group.position.set(tmpPos.x, y, tmpPos.z);
      m.group.rotation.y = Math.atan2(tmpAhead.x - tmpPos.x, tmpAhead.z - tmpPos.z);

      if (m.sparkMesh) {
        const sparkGate = Math.sin(wallTime * 17.5 + i * 3.1) * Math.sin(wallTime * 5.7);
        m.sparkMesh.visible = eraFloat >= 1.5 && sparkGate > 0.72;
      }
    }

    // 7. 1976 East River Sightseeing Helicopter
    if (helicopterRig && helicopterRig.group.visible) {
      const ang = wallTime * 0.34;
      const hx = 10.5 + Math.cos(ang) * 9.5;
      const hz = 1.5 + Math.sin(ang) * 8.2;
      const hy = 10.2 + Math.sin(wallTime * 1.2) * 0.65;
      helicopterRig.group.position.set(hx, hy, hz);
      helicopterRig.group.rotation.y = Math.atan2(-Math.sin(ang) * 9.5, Math.cos(ang) * 8.2);
      helicopterRig.rotor.rotation.y = wallTime * 28.0;
      helicopterRig.strobe.visible = Math.sin(wallTime * 9.0) > 0.25;
    }

    // 8. Weather Particles (1886 Snow / 1931 Rain)
    if (weatherRig) {
      const mode =
        currentWeather === 'rain' ? 'rain' : currentWeather === 'snow' ? 'snow' : 'none';
      weatherRig.update(wallTime, dt, mode, currentWeatherIntensity);
    }

    // 9. 1976 Bicentennial Fireworks
    fireworkFlashBoost = Math.max(0, fireworkFlashBoost - dt * 2.2);
    if (fireworksRig) {
      const fwInt =
        currentWeather === 'fireworks'
          ? currentWeatherIntensity
          : overrides.weather === 'fireworks'
            ? 0.9
            : 0;
      fireworksRig.update(wallTime, fwInt, (burstInt) => {
        fireworkFlashBoost = 1.0;
        audioCueCallback?.({ type: 'firework_burst', intensity: burstInt * 0.85, year: 1976 });
      });
    }

    // 10. 2026 Luminous Sky Drone Constellation (1776 Tall Sailing Ship!)
    if (droneRig) {
      const droneVis = clamp01((eraFloat - 3.65) / 0.32);
      droneRig.update(wallTime, droneVis);
    }
  };

  // ==========================================================================
  // 10. 4 Golden-Ratio Real-Photo-Matched Camera Presets (`overview`, `anchor`, `street`, `landmark`)
  // ==========================================================================

  const getCameraTarget = (preset: CameraPresetId, eraFloat: number): CameraTargetPose => {
    const t = clamp01(eraFloat / 4.0);

    if (preset === 'anchor') {
      // Cozy close-up on the Battery Liberty Oak & 1771 Wrought-Iron Oval Fence with Custom House & FiDi behind
      return {
        position: new THREE.Vector3(-9.2, 6.4, 16.5),
        target: new THREE.Vector3(ANCHOR_X, 2.2, ANCHOR_Z),
        fov: 35,
        tiltFocusY: 0.48,
        tiltBlur: 1.1,
      };
    }

    if (preset === 'street') {
      // Dramatic low street-canyon look straight up Broadway / Wall St toward 40 Wall, 70 Pine & One WTC!
      return {
        position: new THREE.Vector3(-4.5, 6.2, 14.5),
        target: new THREE.Vector3(-12.5, lerp(3.4, 8.2, t), -6.8),
        fov: 40,
        tiltFocusY: 0.5,
        tiltBlur: 0.95,
      };
    }

    if (preset === 'landmark') {
      // Iconic harbor silhouette: Lady Liberty foreground + Brooklyn Bridge + Lower Manhattan / One WTC skyline!
      return {
        position: new THREE.Vector3(24.0, lerp(10.5, 14.2, t), 36.5),
        target: new THREE.Vector3(-3.0, lerp(4.8, 7.2, t), -4.0),
        fov: 42,
        tiltFocusY: 0.48,
        tiltBlur: 0.85,
      };
    }

    // Default `overview`: Sweeping helicopter 3/4 aerial view (phi ~70deg so Explorer Split-Screen handoff
    // also preserves the full Lower Manhattan, Battery Liberty Oak, One WTC, Brooklyn Bridge & Midtown skyline!)
    return {
      position: new THREE.Vector3(
        lerp(4.8, 7.5, t),
        lerp(18.8, 22.0, t),
        lerp(35.0, 45.0, t)
      ),
      target: new THREE.Vector3(
        lerp(-7.2, -4.0, t),
        lerp(2.4, 6.2, t),
        lerp(0.6, -5.5, t)
      ),
      fov: lerp(41, 45, t),
      tiltFocusY: 0.48,
      tiltBlur: 0.78,
    };
  };

  return {
    descriptor: NYC_DESCRIPTOR,
    group: rootGroup,
    init,
    evaluatePose,
    evaluateMicroLife,
    getCameraTarget,
    getWaterUniforms: () => waterHandle?.uniforms ?? {},
    getEraLightProfile,
    setAudioCueCallback: (cb) => {
      audioCueCallback = cb;
    },
  };
}
