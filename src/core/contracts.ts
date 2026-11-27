import * as THREE from 'three';
import type { DisposableScope } from './DisposableScope';

// ============================================================================
// 1. Core Language, Map, Lens, Mode & Atmosphere Types
// ============================================================================

export type Lang = 'zh' | 'en';

export interface BilingualText {
  zh: string;
  en: string;
}

export type MapId = 'atlas' | 'nyc' | 'dc' | 'western' | 'canaveral';
export type MicroMapId = Exclude<MapId, 'atlas'>;

export type AtlasLensId =
  | 'relief'
  | 'territories'
  | 'population'
  | 'arteries'
  | 'migration'
  | 'economy'
  | 'energy'
  | 'innovation'
  | 'milestones';

export type DirectorMode = 'saga' | 'single_city' | 'explorer';

export type WeatherOverride =
  | 'auto'
  | 'clear'
  | 'mist'
  | 'rain'
  | 'snow'
  | 'fireworks'
  | 'launch_glow';

export type WeatherType = Exclude<WeatherOverride, 'auto'>;

export type PlinthMode = 'horizon' | 'plinth';

export type CameraPresetId = 'overview' | 'anchor' | 'street' | 'landmark';

export type SoundBedId =
  | 'colonial_harbor'
  | 'frontier_rail'
  | 'deco_rain_jazz'
  | 'midcentury_neon'
  | 'modern_skyline'
  | 'space_coast';

export type ColorGradePreset =
  | 'colonial_candle'
  | 'gaslamp_amber'
  | 'deco_noir'
  | 'kodachrome'
  | 'modern_sapphire'
  | 'space_amber'
  | 'atlas_walnut';

export type EconomicRole =
  | 'colonial_port'
  | 'rail_hub'
  | 'steel_industrial'
  | 'finance'
  | 'energy'
  | 'aerospace'
  | 'tech_ai'
  | 'civic_capital'
  | 'frontier_gateway'
  | 'entertainment'
  | 'maritime_trade';

// ============================================================================
// 2. Era Transitions, Lighting & Atmosphere Contracts
// ============================================================================

export interface EraTransitionPhase {
  /** True while actively inside a 4s "One Day = One Era" dawn->demolish->build->dusk beat */
  inTransition: boolean;
  /** Source era index (0..4) */
  fromEra: number;
  /** Target era index (0..4) */
  toEra: number;
  /** Normalized progress across the transition (0..1; 0 during era holds) */
  progress: number;
  /** Outward radial demolition wavefront (0..1 during early transition) */
  demolishProgress: number;
  /** 3D golden scaffolding cage visibility / extension (0..1 leading facade build) */
  scaffoldProgress: number;
  /** Floor-by-floor new architecture extrusion progress (0..1) */
  buildProgress: number;
  /** Sequential dusk window/lamp/neon light-up (0..1; 1.0 during hero night hold) */
  lightUpProgress: number;
  /** Analytic sun height (0 = deep night, 1 = high midday sun) */
  sunElevation: number;
  /** Sun azimuth in radians (sweeps east -> south -> west) */
  sunAzimuth: number;
}

export interface LightingState {
  sunDirection: THREE.Vector3;
  sunColor: THREE.Color;
  sunIntensity: number;
  hemiSkyColor: THREE.Color;
  hemiGroundColor: THREE.Color;
  hemiIntensity: number;
  ambientColor: THREE.Color;
  ambientIntensity: number;
  skyTopColor: THREE.Color;
  skyHorizonColor: THREE.Color;
  fogColor: THREE.Color;
  fogDensity: number;
  /** 0 = midday sunlight, 1 = deep night */
  nightFactor: number;
  /** 0..1 drives wet road / puddle specular reflections in rain */
  wetness: number;
  bloomStrength: number;
  bloomThreshold: number;
  exposure: number;
  gradePreset: ColorGradePreset;
  gradeShadows: THREE.Color;
  gradeHighlights: THREE.Color;
  saturation: number;
  contrast: number;
  weather: WeatherType;
  weatherIntensity: number;
}

// ============================================================================
// 3. Micro-Diorama Metadata, Hotspots, Studio & Split-Compare
// ============================================================================

export interface HotspotDef {
  id: string;
  mapId: MicroMapId;
  /** 0..4 for a specific era, or -1 for the Permanent Anchor present across all eras */
  eraIndex: number;
  worldPos: [number, number, number];
  cameraOffset?: [number, number, number];
  yearLabel: string;
  title: BilingualText;
  story: BilingualText;
  lookCloser?: BilingualText;
  source: string;
  compareEraIndex?: number;
}

export interface EraMeta {
  index: number;
  year: number;
  title: BilingualText;
  subtitle: BilingualText;
  summary: BilingualText;
  weather: WeatherType;
  weatherIntensity: number;
  soundBed: SoundBedId;
  gradePreset: ColorGradePreset;
  /** Hero showcase darkness (typically 0.72..0.95 for dramatic warm-vs-indigo miniature contrast) */
  defaultNightFactor: number;
  signatureMilestone: BilingualText;
  hotspots: HotspotDef[];
}

export interface MicroMapDescriptor {
  id: MicroMapId;
  name: BilingualText;
  region: BilingualText;
  tagline: BilingualText;
  lat: number;
  lon: number;
  yearSpan: [number, number];
  anchorName: BilingualText;
  anchorDescription: BilingualText;
  anchorPos: [number, number, number];
  accentColor: string;
  /** Corresponding CityRecord.id in usCitiesData.ts */
  cityId: string;
  eras: [EraMeta, EraMeta, EraMeta, EraMeta, EraMeta];
  orbitBounds: {
    minDistance: number;
    maxDistance: number;
    minPolar: number;
    maxPolar: number;
    panRadius: number;
  };
}

export interface StudioOverrides {
  /** null = Auto director sun cycle, 0..24 = manual hour of day */
  timeOfDay: number | null;
  weather: WeatherOverride;
  /** Normalized vertical Scheimpflug focal band center (0.15..0.85) */
  tiltFocusY: number;
  /** Tilt-shift bokeh blur multiplier (0..2.0) */
  tiltBlur: number;
  /** Half-width of tack-sharp Scheimpflug focus band (0.08..0.45) */
  tiltBandWidth: number;
  /** Selective HDR bloom multiplier (0..1.6) */
  bloomStrength: number;
  /** Toggle between seamless atmospheric radial horizon fade and sculpted dark-walnut plinth */
  plinthMode: PlinthMode;
  showHotspots: boolean;
  showCityLabels: boolean;
  playbackSpeed: number;
}

export const DEFAULT_STUDIO_OVERRIDES: StudioOverrides = {
  timeOfDay: null,
  weather: 'auto',
  tiltFocusY: 0.48,
  tiltBlur: 0.95,
  tiltBandWidth: 0.21,
  bloomStrength: 0.56,
  plinthMode: 'horizon',
  showHotspots: true,
  showCityLabels: true,
  playbackSpeed: 1.0,
};

export interface SplitCompareState {
  enabled: boolean;
  /** Normalized horizontal curtain divider position (0.05..0.95) */
  dividerX: number;
  leftEraIndex: number;
  rightEraIndex: number;
}

export const DEFAULT_SPLIT_COMPARE: SplitCompareState = {
  enabled: false,
  dividerX: 0.5,
  leftEraIndex: 0,
  rightEraIndex: 4,
};

export interface ProjectedHotspot {
  hotspot: HotspotDef;
  screenX: number;
  screenY: number;
  visible: boolean;
  distance: number;
  opacity: number;
}

export interface ProjectedCityPin {
  cityId: string;
  name: BilingualText;
  screenX: number;
  screenY: number;
  visible: boolean;
  isFlagship: boolean;
  flagshipMapId?: MicroMapId;
  population: number;
  isSelected: boolean;
  isHovered: boolean;
}

// ============================================================================
// 4. Verified U.S. Historical Datasets Contracts (1776-2026)
// ============================================================================

export interface CityMilestone {
  year: number;
  title: BilingualText;
  detail: BilingualText;
}

export interface CityRoleSpan {
  fromYear: number;
  toYear: number;
  role: EconomicRole;
  label: BilingualText;
}

export interface CityRecord {
  id: string;
  name: BilingualText;
  state: string;
  region: BilingualText;
  lat: number;
  lon: number;
  foundedYear: number;
  /** Verified decennial U.S. Census population by year (1790..2025; 0 prior to founding) */
  popByYear: Record<number, number>;
  primaryRole: EconomicRole;
  rolesByEra: CityRoleSpan[];
  summary: BilingualText;
  milestones: [CityMilestone, CityMilestone, CityMilestone];
  source: string;
  isFlagship?: boolean;
  flagshipMapId?: MicroMapId;
}

export interface MacroYearPoint {
  year: number;
  population: number;
  urbanizationPct: number;
  statesCount: number;
  landAreaSqMi: number;
  railMiles: number;
  interstateMiles: number;
  agriSharePct: number;
  industrySharePct: number;
  servicesSharePct: number;
  energyWoodPct: number;
  energyCoalPct: number;
  energyOilGasPct: number;
  energyHydroNuclearPct: number;
  energyRenewablesPct: number;
  headline: BilingualText;
}

export interface TerritoryDef {
  id: string;
  /** Integer ID (1..7) stored in the US relief heightfield territory mask */
  maskId: number;
  year: number;
  name: BilingualText;
  description: BilingualText;
  areaSqMi: number;
  colorHex: string;
  centerLatLon: [number, number];
  source: string;
}

export interface PopCenterPoint {
  year: number;
  lat: number;
  lon: number;
  place: BilingualText;
}

export interface ArterySpecialMarker {
  lat: number;
  lon: number;
  year: number;
  label: BilingualText;
}

export interface ArteryDef {
  id: string;
  type: 'sea' | 'canal' | 'rail' | 'highway' | 'air_space';
  startYear: number;
  peakYear?: number;
  name: BilingualText;
  statNote: BilingualText;
  colorHex: string;
  waypointsLatLon: Array<[number, number]>;
  specialMarker?: ArterySpecialMarker;
  source: string;
}

export interface MigrationFlowDef {
  id: string;
  startYear: number;
  endYear: number;
  name: BilingualText;
  description: BilingualText;
  volumeNote: BilingualText;
  colorHex: string;
  waypointsLatLon: Array<[number, number]>;
  source: string;
}

export interface TurningPointDef {
  id: string;
  year: number;
  title: BilingualText;
  summary: BilingualText;
  lat: number;
  lon: number;
  category:
    | 'founding'
    | 'expansion'
    | 'infrastructure'
    | 'conflict'
    | 'culture'
    | 'innovation'
    | 'space';
  relatedMapId?: MicroMapId;
  relatedCityId?: string;
  source: string;
}

export interface LensLegendStop {
  color: string;
  label: BilingualText;
}

export interface LensClusterNode {
  id: string;
  lat: number;
  lon: number;
  startYear: number;
  endYear?: number;
  intensity: number;
  radius: number;
  colorHex: string;
  label: BilingualText;
  category: string;
}

export interface LensMeta {
  id: AtlasLensId;
  name: BilingualText;
  shortName: BilingualText;
  description: BilingualText;
  unitNote: BilingualText;
  legendStops: LensLegendStop[];
  source: string;
}

export interface SourceCitation {
  id: string;
  agency: BilingualText;
  dataset: BilingualText;
  coverage: string;
  notes: BilingualText;
}

// ============================================================================
// 5. Audio Synthesis & Event Bus Contracts
// ============================================================================

export type AudioCueType =
  | 'odometer_tick'
  | 'lens_click'
  | 'map_hop'
  | 'firework_burst'
  | 'rocket_ignition'
  | 'scaffold_clink';

export interface AudioCueEvent {
  type: AudioCueType;
  intensity?: number;
  pan?: number;
  pitch?: number;
  year?: number;
}

export interface AudioUpdateState {
  soundBed: SoundBedId;
  weather: WeatherType;
  year: number;
  dayLight: number;
  transitionEnergy: number;
  isAtlas: boolean;
}

export interface AudioController {
  unlock(): void;
  setMuted(muted: boolean): void;
  setVolume(volume: number): void;
  update(state: AudioUpdateState): void;
  triggerCue(event: AudioCueEvent): void;
  dispose(): void;
}

// ============================================================================
// 6. Scene Kits & Dual-Scale 3D World Module Contracts
// ============================================================================

export type TextureSurfaceId =
  | 'colonial_brick'
  | 'clapboard'
  | 'limestone'
  | 'marble'
  | 'deco_terracotta'
  | 'verdigris_copper'
  | 'timber_plank'
  | 'red_sandstone'
  | 'cobblestone'
  | 'asphalt'
  | 'glass_curtain'
  | 'resin_grain'
  | 'walnut_wood'
  | 'brushed_brass';

export interface PBRTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  emissiveMap?: THREE.CanvasTexture;
}

/**
 * Shared boot-cached procedural kits injected into Atlas and Micro-Diorama scenes.
 * Concrete classes in TextureAtlas.ts, ResinMaterialKit.ts, ArchitectureKit.ts,
 * and TerrainWaterKit.ts implement these interfaces (and expose additional helpers).
 */
export interface SceneKits {
  textures: import('./TextureAtlas').TextureAtlas;
  materials: import('./ResinMaterialKit').ResinMaterialKit;
  arch: import('./ArchitectureKit').ArchitectureKit;
  terrain: import('./TerrainWaterKit').TerrainWaterKit;
}

export interface CameraTargetPose {
  position: THREE.Vector3;
  target: THREE.Vector3;
  fov: number;
  tiltFocusY?: number;
  tiltBlur?: number;
}

export interface DioramaMapModule {
  readonly descriptor: MicroMapDescriptor;
  readonly group: THREE.Group;
  init(scope: DisposableScope, kits: SceneKits): void;
  /** Pure deterministic architectural & lighting state — safe for scrubbing & live split-compare */
  evaluatePose(
    eraFloat: number,
    transitionPhase: EraTransitionPhase,
    overrides: StudioOverrides,
    revealRadius: number
  ): void;
  /** Continuous closed-form micro-life (water, vehicles, trains, boats, smoke, rain, fireworks, rockets) */
  evaluateMicroLife(
    wallTime: number,
    dt: number,
    eraFloat: number,
    overrides: StudioOverrides
  ): void;
  getCameraTarget(preset: CameraPresetId, eraFloat: number): CameraTargetPose;
  getWaterUniforms?(): Record<string, THREE.IUniform>;
  getEraLightProfile(
    eraFloat: number,
    transitionPhase: EraTransitionPhase,
    overrides: StudioOverrides
  ): LightingState;
  setAudioCueCallback?(cb: (event: AudioCueEvent) => void): void;
}

export interface AtlasSceneModule {
  readonly group: THREE.Group;
  init(scope: DisposableScope, kits: SceneKits): void;
  evaluate(
    year: number,
    lensId: AtlasLensId,
    wallTime: number,
    dt: number,
    overrides: StudioOverrides
  ): void;
  pickCity(ndc: THREE.Vector2, camera?: THREE.Camera): string | null;
  pickBeacon(ndc: THREE.Vector2, camera?: THREE.Camera): MicroMapId | null;
  getCityWorldPos(cityId: string): THREE.Vector3 | null;
  getBeaconWorldPos(mapId: MicroMapId): THREE.Vector3;
  getArteryFlightCurve(
    fromMapId: MapId,
    toMapId: MapId,
    year: number
  ): THREE.CatmullRomCurve3;
  setCamera?(camera: THREE.Camera): void;
  setSelectedCity?(cityId: string | null): void;
  setHoveredCity?(cityId: string | null): void;
  setHoveredBeacon?(mapId: MicroMapId | null): void;
  setStageLift?(mapId: MicroMapId | null, amount: number): void;
  getLightingState?(year: number, lensId: AtlasLensId, overrides: StudioOverrides): LightingState;
  getAllCityWorldPositions?(): Array<{
    cityId: string;
    name: BilingualText;
    worldPos: THREE.Vector3;
    isFlagship: boolean;
    flagshipMapId?: MicroMapId;
    population: number;
  }>;
}

export type MicroMapFactory = () => DioramaMapModule;
export type MapFactoryRegistry = Record<MicroMapId, MicroMapFactory>;
export type AtlasSceneFactory = () => AtlasSceneModule;

// ============================================================================
// 7. Engine Snapshot & Offline Film Capture Contracts
// ============================================================================

export type TransitionKind =
  | 'none'
  | 'atlas_dive'
  | 'atlas_rise'
  | 'parabolic_hop'
  | 'direct_pivot';

export interface RouteTelemetry {
  active: boolean;
  year: number;
  corridor: BilingualText;
  fromMap: MapId;
  toMap: MapId;
}

export interface SagaActInfo {
  actIndex: number;
  totalActs: number;
  title: BilingualText;
  corridorNote?: BilingualText;
  fromMap: MapId;
  toMap: MapId;
  targetYear: number;
}

export interface EngineSnapshot {
  mode: DirectorMode;
  activeMap: MapId;
  targetMap: MapId;
  isTransitioning: boolean;
  transitionKind: TransitionKind;
  transitionProgress: number;
  routeTelemetry: RouteTelemetry | null;
  playing: boolean;
  normalizedT: number;
  currentTimeSec: number;
  totalDurationSec: number;
  year: number;
  displayYear: number;
  eraFloat: number;
  eraIndex: number;
  eraTitle: BilingualText;
  eraSubtitle: BilingualText;
  activeMapName: BilingualText;
  activeDescriptor: MicroMapDescriptor | null;
  allDescriptors: Record<MicroMapId, MicroMapDescriptor>;
  activeLens: AtlasLensId;
  activePreset: CameraPresetId;
  soundBed: SoundBedId;
  activeWeather: WeatherType;
  dayLight: number;
  overrides: StudioOverrides;
  splitCompare: SplitCompareState;
  projectedHotspots: ProjectedHotspot[];
  projectedCities: ProjectedCityPin[];
  selectedCityId: string | null;
  hoveredCityId: string | null;
  hoveredBeaconId: MicroMapId | null;
  selectedHotspotId: string | null;
  sagaAct: SagaActInfo | null;
  memoryStats: {
    geometries: number;
    textures: number;
    drawCalls: number;
    triangles: number;
  };
}

export interface AmericaCaptureAPI {
  setDeterministic(enabled: boolean): void;
  setMode(mode: DirectorMode, mapId?: MapId): void;
  setAtlasLens(lensId: AtlasLensId): void;
  setYear(year: number): void;
  setStudioOverrides(partial: Partial<StudioOverrides>): void;
  setSplitCompare(partial: Partial<SplitCompareState>): void;
  setCinemaClean(clean: boolean): void;
  setLang(lang: Lang): void;
  setTime(normalizedT: number, wallTime: number): void;
  seekSeconds(seconds: number, wallTime?: number): void;
  renderFrame(): void;
  getDuration(): number;
  getSnapshot(): EngineSnapshot;
}

declare global {
  interface Window {
    __AMERICA_CAPTURE__?: AmericaCaptureAPI;
  }
}
