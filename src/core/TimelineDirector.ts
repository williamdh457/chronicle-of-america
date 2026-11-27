import type {
  AtlasLensId,
  BilingualText,
  DirectorMode,
  EraTransitionPhase,
  MapId,
  MicroMapId,
  SagaActInfo,
  TransitionKind,
} from './contracts';

// Quintic C² smootherstep for Dove-silky zero-jerk motion
export function smootherstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export const SAGA_DURATION_SEC = 90.0;
export const SINGLE_CITY_DURATION_SEC = 44.0;

export interface SagaSegmentDef {
  actIndex: number;
  startSec: number;
  endSec: number;
  kind: 'atlas_hold' | 'atlas_to_micro' | 'micro_hold' | 'micro_to_atlas' | 'micro_to_micro' | 'micro_evolve';
  fromMap: MapId;
  toMap: MapId;
  fromYear: number;
  toYear: number;
  fromEraFloat: number;
  toEraFloat: number;
  atlasLens: AtlasLensId;
  title: BilingualText;
  corridorNote?: BilingualText;
}

export interface TimelineEvaluation {
  mode: DirectorMode;
  normalizedT: number;
  currentTimeSec: number;
  totalDurationSec: number;
  /** Primary visible map (or source map during cross-dissolve) */
  primaryMap: MapId;
  /** Destination map during cross-dissolve (equals primaryMap when not transitioning) */
  secondaryMap: MapId;
  isTransitioning: boolean;
  transitionKind: TransitionKind;
  /** 0..1 across full cross-map transition beat */
  transitionProgress: number;
  /** 0..1 linear HDR cross-dissolve mix between primaryMap and secondaryMap */
  crossBlend: number;
  /** 0..1 warm golden-indigo atmospheric mist halo during plunge peak */
  mistVeil: number;
  /** Extra Tilt-Shift bokeh blur added during scale jump */
  bokehBoost: number;
  /** Mechanical brass beacon stage lift (0..1) on the Atlas tabletop */
  stageLift: number;
  /** Radial anchor spotlight reveal radius (world units; >= 220 = fully lit) */
  revealRadius: number;
  /** Smoothly interpolated continuous historical year (1776..2026) */
  year: number;
  /** Continuous era float (0..4) for active/destination micro-diorama */
  eraFloat: number;
  /** "One Day = One Era" dawn->demolish->scaffold->build->dusk transition state */
  eraPhase: EraTransitionPhase;
  /** Recommended Atlas 3D lens during macro segments */
  suggestedAtlasLens: AtlasLensId;
  /** Camera progress inside current hold/flight segment (0..1) */
  segmentProgress: number;
  /** Current segment kind for exact continuous camera choreography */
  segmentKind: SagaSegmentDef['kind'] | 'single_city';
  /** Duration of the active segment in seconds */
  segmentDurationSec: number;
  /** Unbroken 0..1 progress across a continuous micro-diorama stay (merges adjacent hold/evolve on same map) */
  microStayProgress: number;
  /** Duration in seconds of the active or adjacent micro-diorama stay (for C² velocity matching) */
  microStayDurationSec: number;
  /** Continuous 0..1 arrival progress across dissolve-in (never freezes before u=1.0) */
  microArriveProgress: number;
  /** Duration in seconds of the arrival dissolve-in phase */
  microArriveDurationSec: number;
  /** Continuous 0..1 departure progress across micro ascent */
  microDepartProgress: number;
  /** Duration in seconds of the departure ascent phase */
  microDepartDurationSec: number;
  sagaAct: SagaActInfo | null;
  corridorNote: BilingualText | null;
}

/**
 * 10-Act Chronological Cross-Continental Saga (1776 -> 2026, 90.0 seconds).
 * Every hop uses continuous C² curves + live dual-scene HDR cross-dissolve (zero black cuts).
 */
export const SAGA_SEGMENTS: readonly SagaSegmentDef[] = [
  // Act 0 (0.0 - 10.5s): 1776 Opening Atlas -> Dive into NYC 1776
  {
    actIndex: 0,
    startSec: 0.0,
    endSec: 3.4,
    kind: 'atlas_hold',
    fromMap: 'atlas',
    toMap: 'atlas',
    fromYear: 1776,
    toYear: 1776,
    fromEraFloat: 0,
    toEraFloat: 0,
    atlasLens: 'relief',
    title: { zh: '第一幕 · 独立微光', en: 'Act I · Dawn of Independence' },
  },
  {
    actIndex: 0,
    startSec: 3.4,
    endSec: 5.6,
    kind: 'atlas_to_micro',
    fromMap: 'atlas',
    toMap: 'nyc',
    fromYear: 1776,
    toYear: 1776,
    fromEraFloat: 0,
    toEraFloat: 0,
    atlasLens: 'relief',
    title: { zh: '第一幕 · 纽约港 1776', en: 'Act I · New York Harbor 1776' },
    corridorNote: { zh: '1776 · 大西洋门户 · 纽约港下潜', en: '1776 · Atlantic Gateway · Descent to New York' },
  },
  {
    actIndex: 0,
    startSec: 5.6,
    endSec: 10.5,
    kind: 'micro_hold',
    fromMap: 'nyc',
    toMap: 'nyc',
    fromYear: 1776,
    toYear: 1776,
    fromEraFloat: 0,
    toEraFloat: 0,
    atlasLens: 'relief',
    title: { zh: '第一幕 · 自由橡树与殖民海港', en: 'Act I · Liberty Oak & Colonial Harbor' },
  },

  // Act 1 (10.5 - 19.5s): 1803-1848 Louisiana Expansion -> Western Crossing 1848
  {
    actIndex: 1,
    startSec: 10.5,
    endSec: 12.2,
    kind: 'micro_to_atlas',
    fromMap: 'nyc',
    toMap: 'atlas',
    fromYear: 1776,
    toYear: 1803,
    fromEraFloat: 0,
    toEraFloat: 0,
    atlasLens: 'territories',
    title: { zh: '第二幕 · 疆域西进', en: 'Act II · Westward Expansion' },
    corridorNote: { zh: '1803 · 路易斯安那购地 · 疆域倍增', en: '1803 · Louisiana Purchase · Frontier Opens' },
  },
  {
    actIndex: 1,
    startSec: 12.2,
    endSec: 14.8,
    kind: 'atlas_to_micro',
    fromMap: 'atlas',
    toMap: 'western',
    fromYear: 1803,
    toYear: 1848,
    fromEraFloat: 0,
    toEraFloat: 0,
    atlasLens: 'territories',
    title: { zh: '第二幕 · 西部大通道 1848', en: 'Act II · Western Crossing 1848' },
    corridorNote: { zh: '1848 · 俄勒冈与圣菲古道 · 越过大陆分水岭', en: '1848 · Pioneer Trails · Crossing the Divide' },
  },
  {
    actIndex: 1,
    startSec: 14.8,
    endSec: 19.5,
    kind: 'micro_hold',
    fromMap: 'western',
    toMap: 'western',
    fromYear: 1848,
    toYear: 1848,
    fromEraFloat: 0,
    toEraFloat: 0,
    atlasLens: 'territories',
    title: { zh: '第二幕 · 红岩峡谷先驱篝火', en: 'Act II · Red-Rock Pioneer Camp' },
  },

  // Act 2 (19.5 - 27.5s): 1863 Hop East -> Washington National Mall 1863
  {
    actIndex: 2,
    startSec: 19.5,
    endSec: 22.3,
    kind: 'micro_to_micro',
    fromMap: 'western',
    toMap: 'dc',
    fromYear: 1848,
    toYear: 1863,
    fromEraFloat: 0,
    toEraFloat: 1,
    atlasLens: 'arteries',
    title: { zh: '第三幕 · 联邦危机 1863', en: 'Act III · Union Under Snow 1863' },
    corridorNote: { zh: '1863 · 东归波托马克 · 国家广场加冕穹顶', en: '1863 · East to the Potomac · Crowning the Capitol' },
  },
  {
    actIndex: 2,
    startSec: 22.3,
    endSec: 27.5,
    kind: 'micro_hold',
    fromMap: 'dc',
    toMap: 'dc',
    fromYear: 1863,
    toYear: 1863,
    fromEraFloat: 1,
    toEraFloat: 1,
    atlasLens: 'arteries',
    title: { zh: '第三幕 · 冬雪中的国会山', en: 'Act III · Capitol Dome in Winter Snow' },
  },

  // Act 3 (27.5 - 36.5s): 1869 Transcontinental Railroad Golden Spike -> Western Crossing 1869
  {
    actIndex: 3,
    startSec: 27.5,
    endSec: 30.8,
    kind: 'micro_to_micro',
    fromMap: 'dc',
    toMap: 'western',
    fromYear: 1863,
    toYear: 1869,
    fromEraFloat: 1,
    toEraFloat: 1,
    atlasLens: 'arteries',
    title: { zh: '第四幕 · 跨大陆铁路 1869', en: 'Act IV · Transcontinental Link 1869' },
    corridorNote: { zh: '1869 · 普罗蒙特里金道钉 · 钢铁动脉贯通两洋', en: '1869 · Golden Spike · Iron Spine Coast to Coast' },
  },
  {
    actIndex: 3,
    startSec: 30.8,
    endSec: 36.5,
    kind: 'micro_hold',
    fromMap: 'western',
    toMap: 'western',
    fromYear: 1869,
    toYear: 1869,
    fromEraFloat: 1,
    toEraFloat: 1,
    atlasLens: 'arteries',
    title: { zh: '第四幕 · 木构栈桥与蒸汽鸣笛', en: 'Act IV · Canyon Trestle & Steam Express' },
  },

  // Act 4 (36.5 - 45.0s): 1886 Return to Atlantic Gateway -> NYC 1886
  {
    actIndex: 4,
    startSec: 36.5,
    endSec: 39.4,
    kind: 'micro_to_micro',
    fromMap: 'western',
    toMap: 'nyc',
    fromYear: 1869,
    toYear: 1886,
    fromEraFloat: 1,
    toEraFloat: 1,
    atlasLens: 'population',
    title: { zh: '第五幕 · 黄金之门 1886', en: 'Act V · Golden Door 1886' },
    corridorNote: { zh: '1886 · 大西洋移民浪潮 · 重返纽约港', en: '1886 · Atlantic Immigration Wave · Return to NYC' },
  },
  {
    actIndex: 4,
    startSec: 39.4,
    endSec: 45.0,
    kind: 'micro_hold',
    fromMap: 'nyc',
    toMap: 'nyc',
    fromYear: 1886,
    toYear: 1886,
    fromEraFloat: 1,
    toEraFloat: 1,
    atlasLens: 'population',
    title: { zh: '第五幕 · 布鲁克林大桥与自由女神', en: 'Act V · Brooklyn Bridge & Lady Liberty' },
  },

  // Act 5 (45.0 - 55.5s): 1922 DC Cherry Blossoms -> 1931 NYC Art Deco Rain Jazz
  {
    actIndex: 5,
    startSec: 45.0,
    endSec: 47.2,
    kind: 'micro_to_micro',
    fromMap: 'nyc',
    toMap: 'dc',
    fromYear: 1886,
    toYear: 1922,
    fromEraFloat: 1,
    toEraFloat: 2,
    atlasLens: 'population',
    title: { zh: '第六幕 · 大理石圣殿 1922', en: 'Act VI · Marble Temple 1922' },
    corridorNote: { zh: '1922 · 东北走廊 · 华盛顿潮汐湖樱花季', en: '1922 · Northeast Corridor · Cherry Blossoms at the Mall' },
  },
  {
    actIndex: 5,
    startSec: 47.2,
    endSec: 50.2,
    kind: 'micro_hold',
    fromMap: 'dc',
    toMap: 'dc',
    fromYear: 1922,
    toYear: 1922,
    fromEraFloat: 2,
    toEraFloat: 2,
    atlasLens: 'population',
    title: { zh: '第六幕 · 林肯纪念堂与倒影池', en: 'Act VI · Lincoln Memorial & Blossoms' },
  },
  {
    actIndex: 5,
    startSec: 50.2,
    endSec: 52.0,
    kind: 'micro_to_micro',
    fromMap: 'dc',
    toMap: 'nyc',
    fromYear: 1922,
    toYear: 1931,
    fromEraFloat: 2,
    toEraFloat: 2,
    atlasLens: 'economy',
    title: { zh: '第六幕 · 爵士与摩天时代 1931', en: 'Act VI · Art Deco Metropolis 1931' },
    corridorNote: { zh: '1931 · 摩天楼竞赛 · 曼哈顿雨夜爵士', en: '1931 · Skyscraper Race · Art Deco Rain Night' },
  },
  {
    actIndex: 5,
    startSec: 52.0,
    endSec: 55.5,
    kind: 'micro_hold',
    fromMap: 'nyc',
    toMap: 'nyc',
    fromYear: 1931,
    toYear: 1931,
    fromEraFloat: 2,
    toEraFloat: 2,
    atlasLens: 'economy',
    title: { zh: '第六幕 · 装饰艺术尖塔与雨夜霓虹', en: 'Act VI · Art Deco Spires & Rain Neon' },
  },

  // Act 6 (55.5 - 63.5s): 1955 Route 66 Cross-Continental Sweep -> Western Crossing 1955
  {
    actIndex: 6,
    startSec: 55.5,
    endSec: 58.3,
    kind: 'micro_to_micro',
    fromMap: 'nyc',
    toMap: 'western',
    fromYear: 1931,
    toYear: 1955,
    fromEraFloat: 2,
    toEraFloat: 3,
    atlasLens: 'arteries',
    title: { zh: '第七幕 · 66 号公路 1955', en: 'Act VII · Mother Road 1955' },
    corridorNote: { zh: '1955 · 66 号公路霓虹动脉 · 驰骋大西南', en: '1955 · U.S. Route 66 · Neon Southwest Corridor' },
  },
  {
    actIndex: 6,
    startSec: 58.3,
    endSec: 63.5,
    kind: 'micro_hold',
    fromMap: 'western',
    toMap: 'western',
    fromYear: 1955,
    toYear: 1955,
    fromEraFloat: 3,
    toEraFloat: 3,
    atlasLens: 'arteries',
    title: { zh: '第七幕 · 镀铬汽车餐厅与红岩影院', en: 'Act VII · Googie Neon Diner & Drive-In' },
  },

  // Act 7 (63.5 - 70.5s): 1963 East to Washington Mall 1963
  {
    actIndex: 7,
    startSec: 63.5,
    endSec: 65.8,
    kind: 'micro_to_micro',
    fromMap: 'western',
    toMap: 'dc',
    fromYear: 1955,
    toYear: 1963,
    fromEraFloat: 3,
    toEraFloat: 3,
    atlasLens: 'milestones',
    title: { zh: '第八幕 · 良知之夏 1963', en: 'Act VIII · Summer of Conscience 1963' },
    corridorNote: { zh: '1963 · 州际公路汇流首都 · 林肯纪念堂台阶', en: '1963 · Interstates Converge on Washington' },
  },
  {
    actIndex: 7,
    startSec: 65.8,
    endSec: 70.5,
    kind: 'micro_hold',
    fromMap: 'dc',
    toMap: 'dc',
    fromYear: 1963,
    toYear: 1963,
    fromEraFloat: 3,
    toEraFloat: 3,
    atlasLens: 'milestones',
    title: { zh: '第八幕 · 夕阳下的倒影池集会', en: 'Act VIII · Golden Twilight on the Mall' },
  },

  // Act 8 (70.5 - 79.0s): 1969 Florida Aerospace Arc -> Cape Canaveral 1969 Apollo 11
  {
    actIndex: 8,
    startSec: 70.5,
    endSec: 73.0,
    kind: 'micro_to_micro',
    fromMap: 'dc',
    toMap: 'canaveral',
    fromYear: 1963,
    toYear: 1969,
    fromEraFloat: 3,
    toEraFloat: 2,
    atlasLens: 'innovation',
    title: { zh: '第九幕 · 登月圣殿 1969', en: 'Act IX · Apollo Launchpad 1969' },
    corridorNote: { zh: '1969 · 航天海岸弧线 · 肯尼迪航天中心 LC-39A', en: '1969 · Space Coast Arc · Launch Complex 39A' },
  },
  {
    actIndex: 8,
    startSec: 73.0,
    endSec: 79.0,
    kind: 'micro_hold',
    fromMap: 'canaveral',
    toMap: 'canaveral',
    fromYear: 1969,
    toYear: 1969,
    fromEraFloat: 2,
    toEraFloat: 2,
    atlasLens: 'innovation',
    title: { zh: '第九幕 · 土星五号炽金尾焰', en: 'Act IX · Saturn V Molten Liftoff' },
  },

  // Act 9 (79.0 - 90.0s): 1969 -> 2026 Reusable Rocket Evolution -> America 250 Grand Atlas Finale
  {
    actIndex: 9,
    startSec: 79.0,
    endSec: 82.0,
    kind: 'micro_evolve',
    fromMap: 'canaveral',
    toMap: 'canaveral',
    fromYear: 1969,
    toYear: 2026,
    fromEraFloat: 2,
    toEraFloat: 4,
    atlasLens: 'innovation',
    title: { zh: '第十幕 · 星辰新纪元 2026', en: 'Act X · Reusable Orbital Era 2026' },
  },
  {
    actIndex: 9,
    startSec: 82.0,
    endSec: 84.8,
    kind: 'micro_hold',
    fromMap: 'canaveral',
    toMap: 'canaveral',
    fromYear: 2026,
    toYear: 2026,
    fromEraFloat: 4,
    toEraFloat: 4,
    atlasLens: 'innovation',
    title: { zh: '第十幕 · 助推器垂直回收着陆', en: 'Act X · Retro-Propulsive Landing' },
  },
  {
    actIndex: 9,
    startSec: 84.8,
    endSec: 87.0,
    kind: 'micro_to_atlas',
    fromMap: 'canaveral',
    toMap: 'atlas',
    fromYear: 2026,
    toYear: 2026,
    fromEraFloat: 4,
    toEraFloat: 4,
    atlasLens: 'relief',
    title: { zh: '终幕 · 建国 250 周年灯海', en: 'Finale · America 250 Constellation' },
    corridorNote: { zh: '1776–2026 · 全美 50 州 250 周年全景灯海', en: '1776–2026 · 50 States Illuminated · Semiquincentennial' },
  },
  {
    actIndex: 9,
    startSec: 87.0,
    endSec: 90.0,
    kind: 'atlas_hold',
    fromMap: 'atlas',
    toMap: 'atlas',
    fromYear: 2026,
    toYear: 2026,
    fromEraFloat: 4,
    toEraFloat: 4,
    atlasLens: 'relief',
    title: { zh: '终幕 · 活体美利坚 1776–2026', en: 'Finale · Chronicle of America 1776–2026' },
  },
];

/**
 * Pure deterministic evaluator of an EraTransitionPhase from continuous eraFloat (0..4).
 * Integer values (0, 1, 2, 3, 4) = Hero dusk/night hold.
 * Fractional values (e.g. 1.0 -> 2.0) = "One Day = One Era" dawn->demolish->scaffold->build->dusk.
 */
export function computeEraTransitionPhase(eraFloat: number): EraTransitionPhase {
  const clamped = Math.max(0, Math.min(4, eraFloat));
  const fromEra = Math.min(3, Math.floor(clamped));
  const frac = clamped - Math.floor(clamped);

  if (frac < 0.002 || frac > 0.998 || clamped >= 4) {
    const snapped = Math.round(clamped);
    return {
      inTransition: false,
      fromEra: snapped,
      toEra: snapped,
      progress: 0,
      demolishProgress: 0,
      scaffoldProgress: 0,
      buildProgress: 1,
      lightUpProgress: 1,
      sunElevation: 0.0,
      sunAzimuth: Math.PI * 1.15,
    };
  }

  const toEra = Math.min(4, fromEra + 1);
  // 4-Stage "One Day = One Era" choreography (quintic smoothed!)
  const demolishProgress = smootherstep(0.02, 0.30, frac);
  // Scaffolding leads building extrusion by +0.16 and retracts smoothly before dusk
  const scaffoldUp = smootherstep(0.16, 0.42, frac);
  const scaffoldDown = 1.0 - smootherstep(0.66, 0.84, frac);
  const scaffoldProgress = scaffoldUp * scaffoldDown;
  const buildProgress = smootherstep(0.24, 0.76, frac);
  // Old night dims at dawn (0..0.14), new era lights sequentially ignite at dusk (0.68..0.98)
  const dawnDim = 1.0 - smootherstep(0.0, 0.16, frac);
  const duskIgnite = smootherstep(0.68, 0.98, frac);
  const lightUpProgress = Math.max(dawnDim, duskIgnite);

  // Smooth daytime solar arc peaking at midday construction (frac = 0.48)
  const sunElevation = Math.sin(smootherstep(0.04, 0.92, frac) * Math.PI);
  const sunAzimuth = lerp(Math.PI * 0.15, Math.PI * 1.12, frac);

  return {
    inTransition: true,
    fromEra,
    toEra,
    progress: frac,
    demolishProgress,
    scaffoldProgress,
    buildProgress,
    lightUpProgress,
    sunElevation,
    sunAzimuth,
  };
}

/**
 * Pure deterministic Timeline Director supporting:
 * 1. `saga` (90s 10-act Chronological Cross-Continental Film 1776 -> 2026)
 * 2. `single_city` (44s 5-Era "One Day = One Era" One-Take for any micro-diorama)
 * 3. `explorer` (free scrubbing of Atlas year or Micro eraFloat)
 */
export class TimelineDirector {
  /**
   * Computes the unbroken continuous time span [startSec, endSec] of a micro-diorama stay
   * starting from segment index `segIdx` (merging contiguous `micro_hold` + `micro_evolve`
   * segments on the same map, e.g. Cape Canaveral 73.0s -> 84.8s = 11.8s).
   */
  private getMicroStaySpan(segIdx: number): { startSec: number; endSec: number; duration: number } {
    const idx = Math.max(0, Math.min(SAGA_SEGMENTS.length - 1, segIdx));
    const anchor = SAGA_SEGMENTS[idx];
    const isStay = (s: SagaSegmentDef, mapId: MapId) =>
      (s.kind === 'micro_hold' || s.kind === 'micro_evolve') &&
      s.fromMap === mapId &&
      s.toMap === mapId;

    if (!isStay(anchor, anchor.toMap)) {
      const dur = Math.max(0.001, anchor.endSec - anchor.startSec);
      return { startSec: anchor.startSec, endSec: anchor.endSec, duration: dur };
    }

    let first = idx;
    while (first > 0 && isStay(SAGA_SEGMENTS[first - 1], anchor.toMap)) {
      first--;
    }
    let last = idx;
    while (last < SAGA_SEGMENTS.length - 1 && isStay(SAGA_SEGMENTS[last + 1], anchor.toMap)) {
      last++;
    }
    const startSec = SAGA_SEGMENTS[first].startSec;
    const endSec = SAGA_SEGMENTS[last].endSec;
    return { startSec, endSec, duration: Math.max(0.001, endSec - startSec) };
  }

  public evaluateSaga(normalizedT: number): TimelineEvaluation {
    const t = Math.max(0, Math.min(1, normalizedT));
    const sec = t * SAGA_DURATION_SEC;

    let segIdx = SAGA_SEGMENTS.length - 1;
    let seg = SAGA_SEGMENTS[segIdx];
    for (let i = 0; i < SAGA_SEGMENTS.length; i++) {
      if (sec <= SAGA_SEGMENTS[i].endSec || i === SAGA_SEGMENTS.length - 1) {
        segIdx = i;
        seg = SAGA_SEGMENTS[i];
        break;
      }
    }

    const segDur = Math.max(0.001, seg.endSec - seg.startSec);
    const u = Math.max(0, Math.min(1, (sec - seg.startSec) / segDur));
    const uSmooth = smootherstep(0, 1, u);

    const year = lerp(seg.fromYear, seg.toYear, uSmooth);
    const sagaAct: SagaActInfo = {
      actIndex: seg.actIndex,
      totalActs: 10,
      title: seg.title,
      corridorNote: seg.corridorNote,
      fromMap: seg.fromMap,
      toMap: seg.toMap,
      targetYear: seg.toYear,
    };

    if (seg.kind === 'atlas_hold') {
      return {
        mode: 'saga',
        normalizedT: t,
        currentTimeSec: sec,
        totalDurationSec: SAGA_DURATION_SEC,
        primaryMap: 'atlas',
        secondaryMap: 'atlas',
        isTransitioning: false,
        transitionKind: 'none',
        transitionProgress: 0,
        crossBlend: 0,
        mistVeil: 0,
        bokehBoost: 0,
        stageLift: 0,
        revealRadius: 260,
        year,
        eraFloat: 0,
        eraPhase: computeEraTransitionPhase(0),
        suggestedAtlasLens: seg.atlasLens,
        segmentProgress: u,
        segmentKind: seg.kind,
        segmentDurationSec: segDur,
        microStayProgress: 0,
        microStayDurationSec: segDur,
        microArriveProgress: 0,
        microArriveDurationSec: 1,
        microDepartProgress: 0,
        microDepartDurationSec: 1,
        sagaAct,
        corridorNote: null,
      };
    }

    if (seg.kind === 'micro_hold') {
      const stay = this.getMicroStaySpan(segIdx);
      const stayU = Math.max(0, Math.min(1, (sec - stay.startSec) / stay.duration));
      const eraFloat = seg.toEraFloat;
      return {
        mode: 'saga',
        normalizedT: t,
        currentTimeSec: sec,
        totalDurationSec: SAGA_DURATION_SEC,
        primaryMap: seg.toMap,
        secondaryMap: seg.toMap,
        isTransitioning: false,
        transitionKind: 'none',
        transitionProgress: 0,
        crossBlend: 0,
        mistVeil: 0,
        bokehBoost: 0,
        stageLift: 0,
        revealRadius: 260,
        year,
        eraFloat,
        eraPhase: computeEraTransitionPhase(eraFloat),
        suggestedAtlasLens: seg.atlasLens,
        segmentProgress: u,
        segmentKind: seg.kind,
        segmentDurationSec: segDur,
        microStayProgress: stayU,
        microStayDurationSec: stay.duration,
        microArriveProgress: 1,
        microArriveDurationSec: 1,
        microDepartProgress: 0,
        microDepartDurationSec: 1,
        sagaAct,
        corridorNote: null,
      };
    }

    if (seg.kind === 'micro_evolve') {
      const stay = this.getMicroStaySpan(segIdx);
      const stayU = Math.max(0, Math.min(1, (sec - stay.startSec) / stay.duration));
      const eraFloat = lerp(seg.fromEraFloat, seg.toEraFloat, uSmooth);
      // Single silky non-strobing architectural metamorphosis across multi-era span (zero midday flash & C¹ continuous lightUp!)
      const scaffoldUp = smootherstep(0.12, 0.40, uSmooth);
      const scaffoldDown = 1.0 - smootherstep(0.62, 0.88, uSmooth);
      const dawnDim = 1.0 - smootherstep(0.0, 0.22, uSmooth);
      const duskIgnite = smootherstep(0.42, 0.96, uSmooth);
      const evolvePhase: EraTransitionPhase = {
        inTransition: true,
        fromEra: Math.round(seg.fromEraFloat),
        toEra: Math.round(seg.toEraFloat),
        progress: uSmooth,
        demolishProgress: smootherstep(0.04, 0.38, uSmooth),
        scaffoldProgress: scaffoldUp * scaffoldDown,
        buildProgress: smootherstep(0.22, 0.86, uSmooth),
        lightUpProgress: Math.max(dawnDim, duskIgnite),
        sunElevation: 0.0,
        sunAzimuth: lerp(Math.PI * 0.45, Math.PI * 1.05, uSmooth),
      };
      return {
        mode: 'saga',
        normalizedT: t,
        currentTimeSec: sec,
        totalDurationSec: SAGA_DURATION_SEC,
        primaryMap: seg.toMap,
        secondaryMap: seg.toMap,
        isTransitioning: false,
        transitionKind: 'none',
        transitionProgress: 0,
        crossBlend: 0,
        mistVeil: 0,
        bokehBoost: 0,
        stageLift: 0,
        revealRadius: 260,
        year,
        eraFloat,
        eraPhase: evolvePhase,
        suggestedAtlasLens: seg.atlasLens,
        segmentProgress: u,
        segmentKind: seg.kind,
        segmentDurationSec: segDur,
        microStayProgress: stayU,
        microStayDurationSec: stay.duration,
        microArriveProgress: 1,
        microArriveDurationSec: 1,
        microDepartProgress: 0,
        microDepartDurationSec: 1,
        sagaAct,
        corridorNote: null,
      };
    }

    if (seg.kind === 'atlas_to_micro') {
      // Silky Atlas beacon lift -> dive -> live HDR cross-dissolve -> continuous C² arrival!
      const crossBlend = smootherstep(0.28, 0.96, u);
      const pulse = Math.pow(Math.sin(u * Math.PI), 2.0);
      const mistVeil = pulse * 0.32;
      const bokehBoost = pulse * 1.18;
      const stageLift = smootherstep(0.10, 0.58, u);
      const nextStay = this.getMicroStaySpan(Math.min(SAGA_SEGMENTS.length - 1, segIdx + 1));
      const arriveU = Math.max(0, Math.min(1, (u - 0.28) / 0.72));
      const arriveDur = 0.72 * segDur;
      return {
        mode: 'saga',
        normalizedT: t,
        currentTimeSec: sec,
        totalDurationSec: SAGA_DURATION_SEC,
        primaryMap: 'atlas',
        secondaryMap: seg.toMap,
        isTransitioning: true,
        transitionKind: 'atlas_dive',
        transitionProgress: u,
        crossBlend,
        mistVeil,
        bokehBoost,
        stageLift,
        revealRadius: 260,
        year,
        eraFloat: seg.toEraFloat,
        eraPhase: computeEraTransitionPhase(seg.toEraFloat),
        suggestedAtlasLens: seg.atlasLens,
        segmentProgress: u,
        segmentKind: seg.kind,
        segmentDurationSec: segDur,
        microStayProgress: 0,
        microStayDurationSec: nextStay.duration,
        microArriveProgress: arriveU,
        microArriveDurationSec: arriveDur,
        microDepartProgress: 0,
        microDepartDurationSec: 1,
        sagaAct,
        corridorNote: seg.corridorNote ?? null,
      };
    }

    if (seg.kind === 'micro_to_atlas') {
      const crossBlend = smootherstep(0.08, 0.86, u);
      const pulse = Math.pow(Math.sin(u * Math.PI), 2.0);
      const mistVeil = pulse * 0.32;
      const bokehBoost = pulse * 1.12;
      const stageLift = 1.0 - smootherstep(0.35, 0.85, u);
      const prevStay = this.getMicroStaySpan(Math.max(0, segIdx - 1));
      return {
        mode: 'saga',
        normalizedT: t,
        currentTimeSec: sec,
        totalDurationSec: SAGA_DURATION_SEC,
        primaryMap: seg.fromMap,
        secondaryMap: 'atlas',
        isTransitioning: true,
        transitionKind: 'atlas_rise',
        transitionProgress: u,
        crossBlend,
        mistVeil,
        bokehBoost,
        stageLift,
        revealRadius: 260,
        year,
        eraFloat: seg.fromEraFloat,
        eraPhase: computeEraTransitionPhase(seg.fromEraFloat),
        suggestedAtlasLens: seg.atlasLens,
        segmentProgress: u,
        segmentKind: seg.kind,
        segmentDurationSec: segDur,
        microStayProgress: 1,
        microStayDurationSec: prevStay.duration,
        microArriveProgress: 0,
        microArriveDurationSec: 1,
        microDepartProgress: u,
        microDepartDurationSec: segDur,
        sagaAct,
        corridorNote: seg.corridorNote ?? null,
      };
    }

    // `micro_to_micro`: 3-beat Parabolic Cross-Continental Artery Flight via live Grand Atlas!
    // Beat A (0.00..0.28): Micro A ascends & dissolves into Macro Atlas (C¹ continuous mist/bokeh!)
    // Beat B (0.28..0.72): Parabolic artery ride across glowing sculpted USA relief
    // Beat C (0.72..1.00): Mechanical beacon lift + plunge & dissolve into Micro B (C¹ continuous!)
    if (u < 0.28) {
      const p = u / 0.28;
      const pulse = Math.pow(Math.sin(p * Math.PI), 2.0);
      const rampIn = smootherstep(0.0, 1.0, p);
      const prevStay = this.getMicroStaySpan(Math.max(0, segIdx - 1));
      return {
        mode: 'saga',
        normalizedT: t,
        currentTimeSec: sec,
        totalDurationSec: SAGA_DURATION_SEC,
        primaryMap: seg.fromMap,
        secondaryMap: 'atlas',
        isTransitioning: true,
        transitionKind: 'parabolic_hop',
        transitionProgress: u,
        crossBlend: smootherstep(0.06, 0.96, p),
        mistVeil: pulse * 0.30 + rampIn * 0.03,
        bokehBoost: pulse * 1.05 + rampIn * 0.12,
        stageLift: 1.0 - smootherstep(0.2, 0.9, p),
        revealRadius: 260,
        year,
        eraFloat: seg.fromEraFloat,
        eraPhase: computeEraTransitionPhase(seg.fromEraFloat),
        suggestedAtlasLens: seg.atlasLens,
        segmentProgress: u,
        segmentKind: seg.kind,
        segmentDurationSec: segDur,
        microStayProgress: 1,
        microStayDurationSec: prevStay.duration,
        microArriveProgress: 0,
        microArriveDurationSec: 1,
        microDepartProgress: p,
        microDepartDurationSec: 0.28 * segDur,
        sagaAct,
        corridorNote: seg.corridorNote ?? null,
      };
    } else if (u < 0.72) {
      const p = (u - 0.28) / 0.44;
      return {
        mode: 'saga',
        normalizedT: t,
        currentTimeSec: sec,
        totalDurationSec: SAGA_DURATION_SEC,
        primaryMap: 'atlas',
        secondaryMap: 'atlas',
        isTransitioning: true,
        transitionKind: 'parabolic_hop',
        transitionProgress: u,
        crossBlend: 0,
        mistVeil: 0.03,
        bokehBoost: 0.12,
        stageLift: smootherstep(0.65, 1.0, p) * 0.65,
        revealRadius: 260,
        year,
        eraFloat: seg.toEraFloat,
        eraPhase: computeEraTransitionPhase(seg.toEraFloat),
        suggestedAtlasLens: seg.atlasLens,
        segmentProgress: u,
        segmentKind: seg.kind,
        segmentDurationSec: segDur,
        microStayProgress: 0,
        microStayDurationSec: 1,
        microArriveProgress: 0,
        microArriveDurationSec: 1,
        microDepartProgress: 0,
        microDepartDurationSec: 1,
        sagaAct,
        corridorNote: seg.corridorNote ?? null,
      };
    } else {
      const p = (u - 0.72) / 0.28;
      const pulse = Math.pow(Math.sin(p * Math.PI), 2.0);
      const rampOut = 1.0 - smootherstep(0.0, 1.0, p);
      const nextStay = this.getMicroStaySpan(Math.min(SAGA_SEGMENTS.length - 1, segIdx + 1));
      const arriveU = Math.max(0, Math.min(1, (p - 0.06) / 0.94));
      const arriveDur = 0.94 * 0.28 * segDur;
      return {
        mode: 'saga',
        normalizedT: t,
        currentTimeSec: sec,
        totalDurationSec: SAGA_DURATION_SEC,
        primaryMap: 'atlas',
        secondaryMap: seg.toMap,
        isTransitioning: true,
        transitionKind: 'parabolic_hop',
        transitionProgress: u,
        crossBlend: smootherstep(0.06, 0.96, p),
        mistVeil: pulse * 0.30 + rampOut * 0.03,
        bokehBoost: pulse * 1.14 + rampOut * 0.12,
        stageLift: 0.65 + smootherstep(0.0, 0.55, p) * 0.35,
        revealRadius: 260,
        year,
        eraFloat: seg.toEraFloat,
        eraPhase: computeEraTransitionPhase(seg.toEraFloat),
        suggestedAtlasLens: seg.atlasLens,
        segmentProgress: u,
        segmentKind: seg.kind,
        segmentDurationSec: segDur,
        microStayProgress: 0,
        microStayDurationSec: nextStay.duration,
        microArriveProgress: arriveU,
        microArriveDurationSec: arriveDur,
        microDepartProgress: 0,
        microDepartDurationSec: 1,
        sagaAct,
        corridorNote: seg.corridorNote ?? null,
      };
    }
  }

  /**
   * 44-second Single-City 5-Era "One Day = One Era" Unbroken One-Take Evaluator.
   * Schedule:
   * - 0.0..2.6s: Midnight Anchor Spotlight Prelude (revealRadius expands from anchor)
   * - 5 Era Holds (~4.8s each) interleaved with 4 x 4.0s One-Day Transitions
   * - Final 5.4s Era 5 hero orbit
   */
  public evaluateSingleCity(
    normalizedT: number,
    mapId: MicroMapId,
    eraYears: readonly [number, number, number, number, number]
  ): TimelineEvaluation {
    const t = Math.max(0, Math.min(1, normalizedT));
    const sec = t * SINGLE_CITY_DURATION_SEC;

    // Keyframe table: [startSec, endSec, fromEra, toEra]
    const timeline: Array<[number, number, number, number]> = [
      [0.0, 2.6, 0, 0], // Prelude reveal
      [2.6, 7.2, 0, 0], // Era 0 hold
      [7.2, 11.2, 0, 1], // One Day 0->1
      [11.2, 16.0, 1, 1], // Era 1 hold
      [16.0, 20.0, 1, 2], // One Day 1->2
      [20.0, 24.8, 2, 2], // Era 2 hold
      [24.8, 28.8, 2, 3], // One Day 2->3
      [28.8, 33.6, 3, 3], // Era 3 hold
      [33.6, 37.6, 3, 4], // One Day 3->4
      [37.6, 44.0, 4, 4], // Era 4 Finale hold
    ];

    let eraFloat = 4;
    let segU = 0;
    for (const [s0, s1, e0, e1] of timeline) {
      if (sec <= s1 || s1 === 44.0) {
        segU = Math.max(0, Math.min(1, (sec - s0) / Math.max(0.001, s1 - s0)));
        eraFloat = e0 === e1 ? e0 : lerp(e0, e1, segU);
        break;
      }
    }

    const revealRadius = sec < 2.6 ? lerp(2.2, 190, smootherstep(0.0, 1.0, sec / 2.6)) : 260;
    const year = this.interpolateEraYear(eraFloat, eraYears);

    return {
      mode: 'single_city',
      normalizedT: t,
      currentTimeSec: sec,
      totalDurationSec: SINGLE_CITY_DURATION_SEC,
      primaryMap: mapId,
      secondaryMap: mapId,
      isTransitioning: false,
      transitionKind: 'none',
      transitionProgress: 0,
      crossBlend: 0,
      mistVeil: 0,
      bokehBoost: 0,
      stageLift: 0,
      revealRadius,
      year,
      eraFloat,
      eraPhase: computeEraTransitionPhase(eraFloat),
      suggestedAtlasLens: 'relief',
      segmentProgress: segU,
      segmentKind: 'single_city',
      segmentDurationSec: SINGLE_CITY_DURATION_SEC,
      microStayProgress: t,
      microStayDurationSec: SINGLE_CITY_DURATION_SEC,
      microArriveProgress: 1,
      microArriveDurationSec: 1,
      microDepartProgress: 0,
      microDepartDurationSec: 1,
      sagaAct: null,
      corridorNote: null,
    };
  }

  public interpolateEraYear(
    eraFloat: number,
    eraYears: readonly [number, number, number, number, number]
  ): number {
    const c = Math.max(0, Math.min(4, eraFloat));
    const i0 = Math.floor(c);
    const i1 = Math.min(4, i0 + 1);
    const f = c - i0;
    return lerp(eraYears[i0], eraYears[i1], smootherstep(0, 1, f));
  }

  public yearToEraFloat(
    year: number,
    eraYears: readonly [number, number, number, number, number]
  ): number {
    if (year <= eraYears[0]) return 0;
    if (year >= eraYears[4]) return 4;
    for (let i = 0; i < 4; i++) {
      if (year >= eraYears[i] && year <= eraYears[i + 1]) {
        return i + (year - eraYears[i]) / Math.max(1, eraYears[i + 1] - eraYears[i]);
      }
    }
    return 4;
  }

  public eraIndexToSingleCityT(eraIndex: number): number {
    const centers = [4.9, 13.6, 22.4, 31.2, 40.5];
    const idx = Math.max(0, Math.min(4, Math.round(eraIndex)));
    return centers[idx] / SINGLE_CITY_DURATION_SEC;
  }
}
