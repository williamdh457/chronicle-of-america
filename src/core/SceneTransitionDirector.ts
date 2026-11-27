import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { DisposableScope } from './DisposableScope';
import { TextureAtlas } from './TextureAtlas';
import { ResinMaterialKit } from './ResinMaterialKit';
import { ArchitectureKit } from './ArchitectureKit';
import { TerrainWaterKit } from './TerrainWaterKit';
import { ResinRenderer, type SceneAtmosphereRig } from './ResinRenderer';
import {
  TimelineDirector,
  SAGA_DURATION_SEC,
  SINGLE_CITY_DURATION_SEC,
  computeEraTransitionPhase,
  smootherstep,
  lerp,
} from './TimelineDirector';
import {
  DEFAULT_SPLIT_COMPARE,
  DEFAULT_STUDIO_OVERRIDES,
  type AtlasLensId,
  type AtlasSceneFactory,
  type AtlasSceneModule,
  type AudioController,
  type AudioCueEvent,
  type BilingualText,
  type CameraPresetId,
  type DioramaMapModule,
  type DirectorMode,
  type EngineSnapshot,
  type Lang,
  type LightingState,
  type MapFactoryRegistry,
  type MapId,
  type MicroMapDescriptor,
  type MicroMapId,
  type ProjectedCityPin,
  type ProjectedHotspot,
  type RouteTelemetry,
  type SceneKits,
  type SoundBedId,
  type SplitCompareState,
  type StudioOverrides,
  type TransitionKind,
  type WeatherType,
} from './contracts';

export interface DirectorOptions {
  container: HTMLElement;
  atlasFactory: AtlasSceneFactory;
  microRegistry: MapFactoryRegistry;
  audio?: AudioController | null;
  onSnapshot?: (snapshot: EngineSnapshot) => void;
  onCinemaCleanRequest?: (clean: boolean) => void;
  onLangRequest?: (lang: Lang) => void;
}

interface MountedMicroSlot {
  id: MicroMapId;
  module: DioramaMapModule;
  scope: DisposableScope;
  rig: SceneAtmosphereRig;
}

interface InteractiveHopState {
  active: boolean;
  kind: TransitionKind;
  fromMap: MapId;
  toMap: MapId;
  elapsed: number;
  duration: number;
  fromYear: number;
  toYear: number;
  targetEraFloat: number;
  startCamPos: THREE.Vector3;
  startCamTarget: THREE.Vector3;
  startFov: number;
  corridorNote: BilingualText;
}

interface CameraGlideState {
  active: boolean;
  elapsed: number;
  duration: number;
  fromPos: THREE.Vector3;
  fromTarget: THREE.Vector3;
  fromFov: number;
  toPos: THREE.Vector3;
  toTarget: THREE.Vector3;
  toFov: number;
}

const MAP_ORDER: readonly MapId[] = ['atlas', 'nyc', 'dc', 'western', 'canaveral'];
const LENS_ORDER: readonly AtlasLensId[] = [
  'relief',
  'territories',
  'population',
  'arteries',
  'migration',
  'economy',
  'energy',
  'innovation',
  'milestones',
];

const ATLAS_DEFAULT_CAM = {
  position: new THREE.Vector3(0, 31, 32),
  target: new THREE.Vector3(0, 0, 1.5),
  fov: 42,
};

const ATLAS_WAYPOINT_1803 = {
  position: new THREE.Vector3(0, 29.5, 31.5),
  target: new THREE.Vector3(0, 0, 1.5),
  fov: 42,
  /** Smooth westward cruise velocity (units/sec) matched across the 12.2s handoff */
  tangentVel: new THREE.Vector3(-4.2, 0, 0),
};

const OPENING_ATLAS_HOLD_SEC = 3.4;
const FINALE_ATLAS_HOLD_SEC = 3.0;

/**
 * Single source-of-truth evaluator for Saga Opening (0.0..3.4s) and Finale (87.0..90.0s)
 * Atlas tabletop hold poses, returning exact position + analytic world velocity (units/sec)
 * so every adjacent dive/rise matches C¹/C² continuity with ZERO camera snap!
 */
function evaluateAtlasHoldPose(
  isFinale: boolean,
  segU: number
): { position: THREE.Vector3; velocity: THREE.Vector3; target: THREE.Vector3; fov: number } {
  const u = Math.max(0, Math.min(1, segU));
  const dist = isFinale ? 34.0 : 30.5;
  if (!isFinale) {
    // Opening 1776 hold: linear steady glide (-0.10 -> +0.10 rad, y: 29.0 -> 26.8) flowing into 3.4s NYC dive
    const ang = lerp(-0.10, 0.10, u);
    const y = lerp(29.0, 26.8, u);
    const dAngDt = 0.20 / OPENING_ATLAS_HOLD_SEC;
    const dYDt = -2.2 / OPENING_ATLAS_HOLD_SEC;
    return {
      position: new THREE.Vector3(Math.sin(ang) * dist, y, Math.cos(ang) * dist),
      velocity: new THREE.Vector3(Math.cos(ang) * dist * dAngDt, dYDt, -Math.sin(ang) * dist * dAngDt),
      target: ATLAS_DEFAULT_CAM.target.clone(),
      fov: 42,
    };
  }
  // Finale 2026 hold: C² eased glide from rest at 87.0s (exact C² match to micro_to_atlas!) settling at 90.0s
  const uEase = smootherstep(0, 1, u);
  const dEaseDu = 30 * u * u * (1 - u) * (1 - u);
  const ang = lerp(-0.10, 0.10, uEase);
  const y = lerp(29.0, 26.8, uEase);
  const dAngDt = (0.20 * dEaseDu) / FINALE_ATLAS_HOLD_SEC;
  const dYDt = (-2.2 * dEaseDu) / FINALE_ATLAS_HOLD_SEC;
  return {
    position: new THREE.Vector3(Math.sin(ang) * dist, y, Math.cos(ang) * dist),
    velocity: new THREE.Vector3(Math.cos(ang) * dist * dAngDt, dYDt, -Math.sin(ang) * dist * dAngDt),
    target: ATLAS_DEFAULT_CAM.target.clone(),
    fov: 42,
  };
}

/** Exact Cubic Hermite spline evaluation matching endpoint positions AND tangents (m0 = v0*D, m1 = v1*D) */
function evalCubicHermite(
  p0: THREE.Vector3,
  m0: THREE.Vector3,
  p1: THREE.Vector3,
  m1: THREE.Vector3,
  u: number,
  out: THREE.Vector3
): THREE.Vector3 {
  const t = Math.max(0, Math.min(1, u));
  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;
  return out.set(
    h00 * p0.x + h10 * m0.x + h01 * p1.x + h11 * m1.x,
    h00 * p0.y + h10 * m0.y + h01 * p1.y + h11 * m1.y,
    h00 * p0.z + h10 * m0.z + h01 * p1.z + h11 * m1.z
  );
}

const ATLAS_TITLE: BilingualText = {
  zh: '美国全景立体沙盘',
  en: 'Grand United States Relief Atlas',
};

function createDefaultAtlasLighting(): LightingState {
  return {
    sunDirection: new THREE.Vector3(0.52, 0.74, 0.42).normalize(),
    sunColor: new THREE.Color('#ffd9a8'),
    sunIntensity: 2.05,
    hemiSkyColor: new THREE.Color('#3b5a84'),
    hemiGroundColor: new THREE.Color('#1f1814'),
    hemiIntensity: 0.66,
    ambientColor: new THREE.Color('#141e32'),
    ambientIntensity: 0.30,
    skyTopColor: new THREE.Color('#040814'),
    skyHorizonColor: new THREE.Color('#0a1428'),
    fogColor: new THREE.Color('#091224'),
    fogDensity: 0.0036,
    nightFactor: 0.78,
    wetness: 0.0,
    bloomStrength: 0.42,
    bloomThreshold: 1.18,
    exposure: 1.10,
    gradePreset: 'atlas_walnut',
    gradeShadows: new THREE.Color('#070f20'),
    gradeHighlights: new THREE.Color('#fff1d8'),
    saturation: 1.08,
    contrast: 1.08,
    weather: 'clear',
    weatherIntensity: 0.0,
  };
}

/**
 * Dual-Scale 3D Scene & Silky Transition Director.
 * Coordinates:
 * - Permanently resident MacroUSAtlasScene + DisposableScope-swapped MicroMapModules
 * - Zero-stutter pre-warming (`renderer.compile` prior to dive)
 * - True Live Dual-Scene HDR Cross-Dissolve (ZERO fade-to-black)
 * - Rock-steady level-horizon (0° roll) pure parabolic aerial glides & subtle FOV breathing
 * - Constrained Tilt-Shift OrbitControls in Explorer mode with zero-cut live handoff
 * - Hotspot/city screen projection, synced WebAudio hooks, and `window.__AMERICA_CAPTURE__`
 */
export class SceneTransitionDirector {
  public readonly renderer: ResinRenderer;
  public readonly kits: SceneKits;
  public readonly timeline = new TimelineDirector();

  private readonly atlasFactory: AtlasSceneFactory;
  private readonly microRegistry: MapFactoryRegistry;
  private readonly audio: AudioController | null;
  private readonly onSnapshot?: (snapshot: EngineSnapshot) => void;
  private readonly onCinemaCleanRequest?: (clean: boolean) => void;
  private readonly onLangRequest?: (lang: Lang) => void;

  private readonly atlasScope = new DisposableScope();
  private readonly atlasRig: SceneAtmosphereRig;
  private readonly atlasScene: AtlasSceneModule;

  private readonly allDescriptors: Record<MicroMapId, MicroMapDescriptor>;

  // Two micro slots allow simultaneous live rendering during micro->micro transitions & pre-warming!
  private primaryMicro: MountedMicroSlot | null = null;
  private stagingMicro: MountedMicroSlot | null = null;

  private readonly primaryCamera: THREE.PerspectiveCamera;
  private readonly secondaryCamera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;

  // Core Engine State
  private mode: DirectorMode = 'saga';
  private activeMap: MapId = 'atlas';
  private activeMicroForSingleCity: MicroMapId = 'nyc';
  private activeLens: AtlasLensId = 'relief';
  private activePreset: CameraPresetId = 'overview';
  private playing = true;
  private normalizedT = 0;
  private wallTime = 0;
  private explorerYear = 1776;
  private explorerEraFloat = 0;

  private overrides: StudioOverrides = { ...DEFAULT_STUDIO_OVERRIDES };
  private splitCompare: SplitCompareState = { ...DEFAULT_SPLIT_COMPARE };

  private selectedCityId: string | null = null;
  private hoveredCityId: string | null = null;
  private hoveredBeaconId: MicroMapId | null = null;
  private selectedHotspotId: string | null = null;

  private interactiveHop: InteractiveHopState | null = null;
  private cameraGlide: CameraGlideState | null = null;

  private deterministicCapture = false;
  private disposed = false;
  private rafId = 0;
  private lastPerfTime = 0;
  private lastSnapshotEmit = 0;
  private lastDisplayYear = 1776;
  private lastOdometerTickTime = 0;
  private lastScaffoldClinkTime = 0;
  private lastSnapshot: EngineSnapshot | null = null;

  // Pointer picking & user interaction tracking
  private readonly pointerNdc = new THREE.Vector2();
  private pointerDownPos = { x: 0, y: 0 };
  private isPointerDown = false;
  private resizeObserver: ResizeObserver | null = null;

  // Scratch vectors to avoid per-frame GC allocations
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpVecC = new THREE.Vector3();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpSide = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);

  constructor(options: DirectorOptions) {
    this.atlasFactory = options.atlasFactory;
    this.microRegistry = options.microRegistry;
    this.audio = options.audio ?? null;
    this.onSnapshot = options.onSnapshot;
    this.onCinemaCleanRequest = options.onCinemaCleanRequest;
    this.onLangRequest = options.onLangRequest;

    // 1. Renderer & Boot-Cached Procedural Kits
    this.renderer = new ResinRenderer(options.container);
    const textures = new TextureAtlas(this.renderer.getMaxAnisotropy());
    textures.prewarmCoreSurfaces();
    const materials = new ResinMaterialKit(textures);
    const arch = new ArchitectureKit(materials);
    const terrain = new TerrainWaterKit(materials);
    this.kits = { textures, materials, arch, terrain };

    // 2. Collect static MicroMapDescriptors once (lightweight metadata, never mounted yet!)
    const mapIds: MicroMapId[] = ['nyc', 'dc', 'western', 'canaveral'];
    const descs = {} as Record<MicroMapId, MicroMapDescriptor>;
    for (const id of mapIds) {
      const probe = this.microRegistry[id]();
      descs[id] = probe.descriptor;
    }
    this.allDescriptors = descs;

    // 3. Cameras & Constrained Tilt-Shift OrbitControls
    const { width, height } = this.renderer.getSize();
    const aspect = width / Math.max(1, height);
    this.primaryCamera = new THREE.PerspectiveCamera(42, aspect, 0.25, 360);
    this.primaryCamera.position.copy(ATLAS_DEFAULT_CAM.position);
    this.primaryCamera.lookAt(ATLAS_DEFAULT_CAM.target);

    this.secondaryCamera = new THREE.PerspectiveCamera(42, aspect, 0.25, 360);
    this.secondaryCamera.position.copy(ATLAS_DEFAULT_CAM.position);
    this.secondaryCamera.lookAt(ATLAS_DEFAULT_CAM.target);

    this.controls = new OrbitControls(this.primaryCamera, this.renderer.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.068;
    this.controls.rotateSpeed = 0.72;
    this.controls.zoomSpeed = 0.85;
    this.controls.panSpeed = 0.75;
    this.controls.minPolarAngle = THREE.MathUtils.degToRad(20);
    this.controls.maxPolarAngle = THREE.MathUtils.degToRad(70);
    this.controls.minDistance = 12;
    this.controls.maxDistance = 68;
    this.controls.target.copy(ATLAS_DEFAULT_CAM.target);
    this.controls.enabled = false;

    // Zero-cut live handoff: grabbing/zooming canvas during playback smoothly enters Explorer!
    this.controls.addEventListener('start', () => {
      if (this.mode !== 'explorer') {
        this.enterExplorerAtCurrentState();
      }
      this.cameraGlide = null;
    });

    // 4. Permanently Resident Macro US Atlas Scene
    this.atlasRig = this.renderer.createAtmosphereRig(44);
    this.atlasScene = this.atlasFactory();
    this.atlasScene.init(this.atlasScope, this.kits);
    this.atlasRig.scene.add(this.atlasScene.group);
    this.atlasScene.setCamera?.(this.primaryCamera);
    this.renderer.prewarmScene(this.atlasRig.scene, this.primaryCamera);

    // 5. Bind DOM pointer & resize listeners
    this.bindEvents(options.container);
    this.registerCaptureAPI();

    // 6. Start main animation loop
    this.lastPerfTime = performance.now();
    this.stepFrame(0);
    this.loop();
  }

  // ==========================================================================
  // Public Control API (Called by Museum HUD & Keyboard Shortcuts)
  // ==========================================================================

  public setMode(mode: DirectorMode, targetMap?: MapId): void {
    this.audio?.unlock();
    this.interactiveHop = null;
    this.cameraGlide = null;

    if (mode === 'saga') {
      this.mode = 'saga';
      this.playing = true;
      this.splitCompare = { ...this.splitCompare, enabled: false };
      this.controls.enabled = false;
      if (targetMap === 'atlas') {
        this.normalizedT = 0;
      }
      this.emitSnapshot(true);
      return;
    }

    if (mode === 'single_city') {
      const microId: MicroMapId =
        targetMap && targetMap !== 'atlas'
          ? targetMap
          : this.activeMap !== 'atlas'
            ? this.activeMap
            : this.activeMicroForSingleCity;
      this.activeMicroForSingleCity = microId;
      this.mode = 'single_city';
      this.playing = true;
      this.splitCompare = { ...this.splitCompare, enabled: false };
      this.controls.enabled = false;
      this.normalizedT = 0;
      this.ensurePrimaryMicro(microId);
      this.activeMap = microId;
      this.emitSnapshot(true);
      return;
    }

    // Explorer Mode
    this.mode = 'explorer';
    this.playing = false;
    this.controls.enabled = true;
    if (targetMap && targetMap !== this.activeMap) {
      this.hopToMap(targetMap);
    } else {
      this.applyOrbitBounds(this.activeMap);
    }
    this.emitSnapshot(true);
  }

  public setPlaying(playing: boolean): void {
    this.audio?.unlock();
    this.playing = playing;
    this.emitSnapshot(true);
  }

  public togglePlay(): void {
    this.setPlaying(!this.playing);
  }

  public setNormalizedT(t: number): void {
    this.normalizedT = Math.max(0, Math.min(1, t));
    if (this.mode === 'explorer') {
      if (this.activeMap === 'atlas') {
        this.explorerYear = lerp(1776, 2026, this.normalizedT);
      } else {
        this.explorerEraFloat = this.normalizedT * 4.0;
        const desc = this.allDescriptors[this.activeMap];
        this.explorerYear = this.timeline.interpolateEraYear(
          this.explorerEraFloat,
          desc.eras.map((e) => e.year) as [number, number, number, number, number]
        );
      }
    }
    this.emitSnapshot(true);
  }

  public setYear(year: number): void {
    const clamped = Math.max(1776, Math.min(2026, year));
    this.explorerYear = clamped;

    if (this.mode !== 'explorer') {
      this.mode = 'explorer';
      this.playing = false;
      this.controls.enabled = true;
      this.applyOrbitBounds(this.activeMap);
    }

    if (this.activeMap === 'atlas') {
      this.normalizedT = (clamped - 1776) / 250;
    } else {
      const desc = this.allDescriptors[this.activeMap];
      const years = desc.eras.map((e) => e.year) as [number, number, number, number, number];
      this.explorerEraFloat = this.timeline.yearToEraFloat(clamped, years);
      this.normalizedT = this.explorerEraFloat / 4.0;
    }
    this.emitSnapshot(true);
  }

  public setEraFloat(eraFloat: number): void {
    const clamped = Math.max(0, Math.min(4, eraFloat));
    if (this.mode === 'single_city') {
      this.mode = 'explorer';
      this.playing = false;
      this.controls.enabled = true;
    }
    this.explorerEraFloat = clamped;
    this.normalizedT = clamped / 4.0;
    if (this.activeMap !== 'atlas') {
      const desc = this.allDescriptors[this.activeMap];
      const years = desc.eras.map((e) => e.year) as [number, number, number, number, number];
      this.explorerYear = this.timeline.interpolateEraYear(clamped, years);
    }
    this.emitSnapshot(true);
  }

  public jumpToEra(eraIndex: number): void {
    const idx = Math.max(0, Math.min(4, Math.round(eraIndex)));
    if (this.mode === 'single_city') {
      this.normalizedT = this.timeline.eraIndexToSingleCityT(idx);
      this.emitSnapshot(true);
      return;
    }
    this.setEraFloat(idx);
  }

  public setAtlasLens(lensId: AtlasLensId): void {
    if (this.activeLens === lensId) return;
    this.audio?.unlock();
    this.activeLens = lensId;
    this.audio?.triggerCue({ type: 'lens_click', intensity: 0.75 });
    this.emitSnapshot(true);
  }

  public cycleAtlasLens(delta = 1): void {
    const idx = LENS_ORDER.indexOf(this.activeLens);
    const next = LENS_ORDER[(idx + delta + LENS_ORDER.length) % LENS_ORDER.length];
    this.setAtlasLens(next);
  }

  public hopToNextMap(): void {
    const idx = MAP_ORDER.indexOf(this.activeMap);
    const next = MAP_ORDER[(idx + 1) % MAP_ORDER.length];
    this.hopToMap(next);
  }

  public hopToPrevMap(): void {
    const idx = MAP_ORDER.indexOf(this.activeMap);
    const prev = MAP_ORDER[(idx - 1 + MAP_ORDER.length) % MAP_ORDER.length];
    this.hopToMap(prev);
  }

  public focusAtlasWorldPos(x: number, z: number): void {
    if (this.activeMap !== 'atlas') return;
    if (this.mode !== 'explorer') this.enterExplorerAtCurrentState();
    this.startCameraGlide(
      new THREE.Vector3(x * 0.65, 19.5, z + 18.5),
      new THREE.Vector3(x, 0.6, z),
      39,
      0.9
    );
  }

  public setStudioOverrides(partial: Partial<StudioOverrides>): void {
    this.overrides = { ...this.overrides, ...partial };
    this.emitSnapshot(true);
  }

  public setSplitCompare(partial: Partial<SplitCompareState>): void {
    this.splitCompare = { ...this.splitCompare, ...partial };
    if (this.splitCompare.enabled && this.activeMap === 'atlas') {
      this.splitCompare.enabled = false;
    }
    if (this.splitCompare.enabled && this.mode !== 'explorer') {
      this.enterExplorerAtCurrentState();
    }
    this.emitSnapshot(true);
  }

  public selectCity(cityId: string | null, focusCamera = true): void {
    this.selectedCityId = cityId;
    this.atlasScene.setSelectedCity?.(cityId);
    if (cityId && focusCamera && this.activeMap === 'atlas') {
      const pos = this.atlasScene.getCityWorldPos(cityId);
      if (pos) {
        if (this.mode !== 'explorer') this.enterExplorerAtCurrentState();
        this.startCameraGlide(
          new THREE.Vector3(pos.x * 0.65, 19.5, pos.z + 18.5),
          new THREE.Vector3(pos.x, pos.y + 0.4, pos.z),
          39,
          0.9
        );
      }
    }
    this.emitSnapshot(true);
  }

  public selectHotspot(hotspotId: string | null): void {
    this.selectedHotspotId = hotspotId;
    if (!hotspotId || this.activeMap === 'atlas' || !this.primaryMicro) {
      this.emitSnapshot(true);
      return;
    }
    const desc = this.primaryMicro.module.descriptor;
    let found = null;
    for (const era of desc.eras) {
      for (const hs of era.hotspots) {
        if (hs.id === hotspotId) {
          found = hs;
          break;
        }
      }
      if (found) break;
    }
    if (found) {
      if (this.mode !== 'explorer') this.enterExplorerAtCurrentState();
      const wp = new THREE.Vector3(...found.worldPos);
      const off = found.cameraOffset
        ? new THREE.Vector3(...found.cameraOffset)
        : new THREE.Vector3(8.5, 7.2, 10.5);
      this.startCameraGlide(wp.clone().add(off), wp, 36, 0.9);
    }
    this.emitSnapshot(true);
  }

  public setCameraPreset(preset: CameraPresetId): void {
    this.activePreset = preset;
    if (this.mode !== 'explorer') {
      this.enterExplorerAtCurrentState();
    }
    if (this.activeMap === 'atlas') {
      this.startCameraGlide(
        ATLAS_DEFAULT_CAM.position.clone(),
        ATLAS_DEFAULT_CAM.target.clone(),
        ATLAS_DEFAULT_CAM.fov,
        0.95
      );
    } else if (this.primaryMicro) {
      const pose = this.primaryMicro.module.getCameraTarget(preset, this.explorerEraFloat);
      this.startCameraGlide(pose.position, pose.target, pose.fov, 0.95);
    }
    this.emitSnapshot(true);
  }

  /**
   * Triggers a silky, Dove-smooth 3D Map-Hop between Atlas <-> Micro or Micro <-> Micro!
   * Zero hard cuts: pre-warms destination shaders before plunge & blends live in HDR linear space.
   */
  public hopToMap(targetMap: MapId, options?: { targetEra?: number; targetYear?: number }): void {
    this.audio?.unlock();
    if (targetMap === this.activeMap && !this.interactiveHop) {
      if (options?.targetEra !== undefined && targetMap !== 'atlas') {
        this.jumpToEra(options.targetEra);
      }
      return;
    }

    // Switch cleanly into Explorer for interactive hopping
    this.mode = 'explorer';
    this.playing = false;
    this.splitCompare = { ...this.splitCompare, enabled: false };
    this.selectedHotspotId = null;
    this.cameraGlide = null;

    const fromMap = this.activeMap;
    const fromYear = this.explorerYear;
    let targetEraFloat = options?.targetEra ?? this.explorerEraFloat;
    let toYear = options?.targetYear ?? fromYear;

    if (targetMap !== 'atlas') {
      this.activeMicroForSingleCity = targetMap;
      const desc = this.allDescriptors[targetMap];
      const years = desc.eras.map((e) => e.year) as [number, number, number, number, number];
      if (options?.targetEra !== undefined) {
        targetEraFloat = Math.max(0, Math.min(4, options.targetEra));
        toYear = this.timeline.interpolateEraYear(targetEraFloat, years);
      } else {
        targetEraFloat = this.timeline.yearToEraFloat(toYear, years);
      }
      // ZERO-STUTTER PRE-WARMING: instantiate & compile target diorama right now!
      this.prewarmMicro(targetMap, targetEraFloat);
    }

    const kind: TransitionKind =
      fromMap === 'atlas'
        ? 'atlas_dive'
        : targetMap === 'atlas'
          ? 'atlas_rise'
          : 'parabolic_hop';
    const duration = kind === 'parabolic_hop' ? 2.95 : kind === 'atlas_dive' ? 2.25 : 1.85;

    const toName = targetMap === 'atlas' ? ATLAS_TITLE : this.allDescriptors[targetMap].name;
    this.interactiveHop = {
      active: true,
      kind,
      fromMap,
      toMap: targetMap,
      elapsed: 0,
      duration,
      fromYear,
      toYear,
      targetEraFloat,
      startCamPos: this.primaryCamera.position.clone(),
      startCamTarget: this.controls.target.clone(),
      startFov: this.primaryCamera.fov,
      corridorNote: {
        zh: `${Math.round(toYear)} · 跨洲航路 → ${toName.zh}`,
        en: `${Math.round(toYear)} · Continental Corridor → ${toName.en}`,
      },
    };

    this.controls.enabled = false;
    this.audio?.triggerCue({ type: 'map_hop', intensity: 0.85, year: Math.round(toYear) });
    this.emitSnapshot(true);
  }

  public getSnapshot(): EngineSnapshot {
    if (!this.lastSnapshot) {
      this.stepFrame(0);
    }
    return this.lastSnapshot!;
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.resizeObserver?.disconnect();
    this.unbindEvents();
    this.disposeMicroSlot(this.primaryMicro);
    this.disposeMicroSlot(this.stagingMicro);
    this.primaryMicro = null;
    this.stagingMicro = null;
    this.atlasScope.dispose();
    this.kits.materials.dispose();
    this.kits.textures.dispose();
    this.controls.dispose();
    this.renderer.dispose();
    if (window.__AMERICA_CAPTURE__) {
      delete window.__AMERICA_CAPTURE__;
    }
  }

  // ==========================================================================
  // Main Loop & Deterministic Frame Evaluation
  // ==========================================================================

  private loop = (): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const now = performance.now();
    const rawDt = Math.min(0.05, Math.max(0, (now - this.lastPerfTime) / 1000));
    this.lastPerfTime = now;

    if (!this.deterministicCapture) {
      this.wallTime += rawDt;
      this.stepFrame(rawDt);
    }
  };

  private stepFrame(dt: number): void {
    // Advance playback clock when playing
    if (this.playing && !this.deterministicCapture && this.mode !== 'explorer') {
      const dur = this.mode === 'saga' ? SAGA_DURATION_SEC : SINGLE_CITY_DURATION_SEC;
      const speed = this.overrides.playbackSpeed || 1.0;
      this.normalizedT = (this.normalizedT + (dt * speed) / dur) % 1.0;
    }

    if (this.mode === 'saga') {
      this.renderSagaFrame(dt);
    } else if (this.mode === 'single_city') {
      this.renderSingleCityFrame(dt);
    } else {
      this.renderExplorerFrame(dt);
    }
  }

  // --------------------------------------------------------------------------
  // Mode 1: 90s Chronological Cross-Continental Saga
  // --------------------------------------------------------------------------

  private renderSagaFrame(dt: number): void {
    const ev = this.timeline.evaluateSaga(this.normalizedT);
    this.activeLens = ev.suggestedAtlasLens;
    this.explorerYear = ev.year;
    this.explorerEraFloat = ev.eraFloat;

    // Look ahead slightly in Saga to pre-warm upcoming micro-diorama BEFORE dive starts!
    const lookAheadT = Math.min(1, this.normalizedT + 1.4 / SAGA_DURATION_SEC);
    const futureEv = this.timeline.evaluateSaga(lookAheadT);
    const neededMicro: MicroMapId | null =
      ev.secondaryMap !== 'atlas'
        ? ev.secondaryMap
        : ev.primaryMap !== 'atlas'
          ? ev.primaryMap
          : futureEv.secondaryMap !== 'atlas'
            ? futureEv.secondaryMap
            : null;

    if (neededMicro) {
      if (this.primaryMicro?.id !== neededMicro && this.stagingMicro?.id !== neededMicro) {
        if (!this.primaryMicro) {
          this.ensurePrimaryMicro(neededMicro);
        } else {
          this.prewarmMicro(neededMicro, futureEv.eraFloat);
        }
      }
    }

    // Promote staging micro if it is now the sole primary micro
    if (ev.primaryMap !== 'atlas' && ev.primaryMap === ev.secondaryMap) {
      this.ensurePrimaryMicro(ev.primaryMap);
      if (this.stagingMicro && this.stagingMicro.id !== ev.primaryMap) {
        this.disposeMicroSlot(this.stagingMicro);
        this.stagingMicro = null;
      }
    }

    this.activeMap = ev.crossBlend > 0.5 ? ev.secondaryMap : ev.primaryMap;

    // Determine primary & secondary scene rigs + cameras
    const primaryIsAtlas = ev.primaryMap === 'atlas';
    const secondaryIsAtlas = ev.secondaryMap === 'atlas';
    const isDual = ev.crossBlend > 0.001 && ev.primaryMap !== ev.secondaryMap;

    // Stage lift on Atlas beacon during approach/departure (keep destination beacon live through Beat B!)
    const liftTarget: MicroMapId | null =
      ev.secondaryMap !== 'atlas'
        ? ev.secondaryMap
        : ev.primaryMap !== 'atlas'
          ? ev.primaryMap
          : ev.transitionKind === 'parabolic_hop' && ev.sagaAct && ev.sagaAct.toMap !== 'atlas'
            ? ev.sagaAct.toMap
            : null;
    this.atlasScene.setStageLift?.(liftTarget, ev.stageLift);

    // Evaluate Atlas whenever Atlas is primary, secondary, or during parabolic hop
    if (primaryIsAtlas || secondaryIsAtlas) {
      if (primaryIsAtlas && !isDual) {
        this.kits.materials.clearStreetLightMap();
      }
      this.atlasScene.evaluate(ev.year, this.activeLens, this.wallTime, dt, this.overrides);
    }

    // Evaluate active micro diorama(s)
    const primarySlot = !primaryIsAtlas ? this.getOrMountSlot(ev.primaryMap as MicroMapId) : null;
    const secondarySlot =
      isDual && !secondaryIsAtlas ? this.getOrMountSlot(ev.secondaryMap as MicroMapId) : null;

    // Position Cameras with C¹/C² continuous momentum, locked level horizon (0° roll), and gentle FOV breathing!
    const { postLighting, primaryRigLight, secondaryRigLight } = this.positionSagaCamerasAndEvaluate({
      ev,
      primaryIsAtlas,
      secondaryIsAtlas,
      isDual,
      primarySlot,
      secondarySlot,
      dt,
    });

    // Per-rig sharedUniforms synchronization (ZERO daylight<->night flicker & ZERO micro streetlight bleed onto Atlas during isDual!)
    const primaryAnchor = primarySlot
      ? new THREE.Vector3(...primarySlot.module.descriptor.anchorPos)
      : new THREE.Vector3(0, 0, 0);
    const secondaryAnchor = secondarySlot
      ? new THREE.Vector3(...secondarySlot.module.descriptor.anchorPos)
      : new THREE.Vector3(0, 0, 0);

    const isAmerica250 = ev.year >= 2024.5;
    const microStreetLightStrength = this.kits.materials.sharedUniforms.uStreetLightStrength.value;

    const syncRigSharedUniforms = (
      isAtlasRig: boolean,
      rigAnchor: THREE.Vector3,
      rigLight: LightingState
    ) => {
      const celebW =
        isAtlasRig && isAmerica250
          ? ev.segmentKind === 'micro_to_atlas'
            ? smootherstep(0.25, 1.0, ev.crossBlend)
            : 1.0
          : 0.0;
      this.kits.materials.updateSharedUniforms({
        revealCenter: rigAnchor,
        revealRadius: isAtlasRig ? 260 : ev.revealRadius,
        wetness: rigLight.wetness,
        nightFactor: rigLight.nightFactor,
        emissiveBoost: isAtlasRig ? 1.0 : ev.eraPhase.lightUpProgress,
        time: this.wallTime,
        horizonColor: rigLight.skyHorizonColor,
        sunDirection: rigLight.sunDirection,
        celebrationCenter: rigAnchor,
        celebrationRadius: celebW > 0.005 ? (this.wallTime * 11.0) % 42.0 : -10.0,
        celebrationIntensity: 0.30 * celebW,
        streetLightStrength: isAtlasRig ? 0.0 : microStreetLightStrength,
      });
    };

    const pRig = primaryIsAtlas ? this.atlasRig : primarySlot!.rig;
    const sRig = isDual ? (secondaryIsAtlas ? this.atlasRig : secondarySlot!.rig) : null;

    this.renderer.applyLightingToRig(pRig, primaryRigLight, this.wallTime, primaryAnchor);
    if (sRig && isDual && secondaryRigLight) {
      this.renderer.applyLightingToRig(sRig, secondaryRigLight, this.wallTime, secondaryAnchor);
    }

    this.renderer.renderFrame({
      primaryRig: pRig,
      primaryCamera: this.primaryCamera,
      primaryLighting: postLighting,
      secondaryRig: sRig,
      secondaryCamera: isDual ? this.secondaryCamera : null,
      cross: {
        blend: isDual ? ev.crossBlend : 0,
        mistVeil: ev.mistVeil,
        bokehBoost: ev.bokehBoost,
      },
      overrides: this.overrides,
      wallTime: this.wallTime,
      onBeforePrimaryRender: () => syncRigSharedUniforms(primaryIsAtlas, primaryAnchor, primaryRigLight),
      onBeforeSecondaryRender:
        sRig && isDual && secondaryRigLight
          ? () => syncRigSharedUniforms(secondaryIsAtlas, secondaryAnchor, secondaryRigLight)
          : undefined,
    });

    this.syncAudioAndCues({
      year: ev.year,
      lighting: postLighting,
      isAtlas: this.activeMap === 'atlas',
      transitionEnergy: Math.max(ev.mistVeil * 1.4, ev.eraPhase.scaffoldProgress * 0.7),
      inScaffolding: ev.eraPhase.scaffoldProgress > 0.25,
      soundBed: this.resolveSoundBed(this.activeMap, ev.eraFloat),
    });

    this.buildAndEmitSnapshot({
      year: ev.year,
      eraFloat: ev.eraFloat,
      currentTimeSec: ev.currentTimeSec,
      totalDurationSec: ev.totalDurationSec,
      isTransitioning: ev.isTransitioning,
      transitionKind: ev.transitionKind,
      transitionProgress: ev.transitionProgress,
      routeTelemetry: ev.corridorNote
        ? {
            active: true,
            year: Math.round(ev.year),
            corridor: ev.corridorNote,
            fromMap: ev.sagaAct?.fromMap ?? ev.primaryMap,
            toMap: ev.sagaAct?.toMap ?? ev.secondaryMap,
          }
        : null,
      lighting: postLighting,
      sagaAct: ev.sagaAct,
    });
  }

  private positionSagaCamerasAndEvaluate(args: {
    ev: ReturnType<TimelineDirector['evaluateSaga']>;
    primaryIsAtlas: boolean;
    secondaryIsAtlas: boolean;
    isDual: boolean;
    primarySlot: MountedMicroSlot | null;
    secondarySlot: MountedMicroSlot | null;
    dt: number;
  }): {
    postLighting: LightingState;
    primaryRigLight: LightingState;
    secondaryRigLight: LightingState | null;
  } {
    const { ev, primaryIsAtlas, secondaryIsAtlas, isDual, primarySlot, secondarySlot, dt } = args;

    // Helper: compute C² continuous cinematic orbital camera inside a micro diorama
    const setMicroCinemaCam = (
      cam: THREE.PerspectiveCamera,
      slot: MountedMicroSlot,
      eraFloat: number,
      params: {
        sweep: number;
        radiusScale: number;
        elevOffset: number;
        fovOffset: number;
      }
    ) => {
      const base = slot.module.getCameraTarget('overview', eraFloat);
      const offset = base.position.clone().sub(base.target);
      const radius = offset.length();
      const baseAngle = Math.atan2(offset.x, offset.z);
      const curR = radius * params.radiusScale;
      const elev = offset.y + params.elevOffset;
      cam.position.set(
        base.target.x + Math.sin(baseAngle + params.sweep) * curR,
        base.target.y + elev,
        base.target.z + Math.cos(baseAngle + params.sweep) * curR
      );
      cam.fov = base.fov + params.fovOffset;
      cam.updateProjectionMatrix();
      cam.up.set(0, 1, 0);
      cam.lookAt(base.target);
    };

    // Helper: compute C¹/C² continuous Atlas camera (pure level-horizon parabolic glide, dive, rise, or tabletop hold)
    const setAtlasSagaCam = (cam: THREE.PerspectiveCamera) => {
      if (ev.transitionKind === 'parabolic_hop' && ev.sagaAct) {
        const fromId = ev.sagaAct.fromMap;
        const toId = ev.sagaAct.toMap;
        // Rock-steady Google-Earth / Smithsonian pure parabolic aerial glide (0° roll, 100% monotonic XZ!)
        const curve = this.atlasScene.getArteryFlightCurve(fromId, toId, ev.sagaAct.targetYear);
        const startPt = curve.getPoint(0);
        const endPt = curve.getPoint(1);
        const uFlight = smootherstep(0.0, 1.0, ev.transitionProgress);
        const arcSin = Math.sin(uFlight * Math.PI);
        const arcBell = arcSin * arcSin;

        const focusX = lerp(startPt.x, endPt.x, uFlight);
        const focusZ = lerp(startPt.z, endPt.z, uFlight);
        const focusY = 0.75;

        const span = Math.hypot(endPt.x - startPt.x, endPt.z - startPt.z);
        const apexH = THREE.MathUtils.clamp(15.0 + span * 0.44, 17.5, 28.0);
        const apexZ = THREE.MathUtils.clamp(15.5 + span * 0.46, 18.0, 29.5);
        const camH = lerp(4.8, apexH, arcSin);
        const camBackZ = lerp(5.6, apexZ, arcSin);

        cam.position.set(focusX, focusY + camH, focusZ + camBackZ);
        cam.fov = lerp(42, 48, arcBell);
        cam.updateProjectionMatrix();
        cam.up.set(0, 1, 0);
        cam.lookAt(focusX, focusY, focusZ);
      } else if (ev.transitionKind === 'atlas_dive' && ev.secondaryMap !== 'atlas') {
        const bPos = this.atlasScene.getBeaconWorldPos(ev.secondaryMap);
        bPos.y = 0.85;
        const u = ev.transitionProgress;
        const p = smootherstep(0, 1, u);
        const dur = Math.max(0.1, ev.segmentDurationSec);
        const isAct0Opening = ev.sagaAct?.actIndex === 0;
        const openEnd = evaluateAtlasHoldPose(false, 1.0);
        const startPos = isAct0Opening ? openEnd.position : ATLAS_WAYPOINT_1803.position;
        const startVel = isAct0Opening ? openEnd.velocity : ATLAS_WAYPOINT_1803.tangentVel;
        const startTarget = isAct0Opening ? openEnd.target : ATLAS_WAYPOINT_1803.target;
        const endPos = this.tmpVecB.set(bPos.x + 1.8, bPos.y + 4.2, bPos.z + 4.8);
        const m0 = this.tmpVecA.copy(startVel).multiplyScalar(dur);
        const zeroVel = this.tmpSide.set(0, 0, 0);

        evalCubicHermite(startPos, m0, endPos, zeroVel, u, cam.position);
        this.tmpVecC.lerpVectors(startTarget, bPos, smootherstep(0, 0.85, p));
        const pulse = Math.pow(Math.sin(p * Math.PI), 2);
        cam.fov = 42 + 12 * pulse;
        cam.updateProjectionMatrix();
        cam.up.set(0, 1, 0);
        cam.lookAt(this.tmpVecC);
      } else if (ev.transitionKind === 'atlas_rise' && ev.primaryMap !== 'atlas') {
        const bPos = this.atlasScene.getBeaconWorldPos(ev.primaryMap);
        bPos.y = 0.85;
        const u = ev.transitionProgress;
        const p = smootherstep(0, 1, u);
        const dur = Math.max(0.1, ev.segmentDurationSec);
        const isFinaleRise = ev.year > 2000;
        const startPos = this.tmpVecB.set(bPos.x + 2.2, bPos.y + 5.2, bPos.z + 5.5);

        if (isFinaleRise) {
          // Exact C² arrival into Finale atlas_hold (87.0s): matches position, zero velocity & zero acceleration!
          const finaleStart = evaluateAtlasHoldPose(true, 0.0);
          cam.position.lerpVectors(startPos, finaleStart.position, p);
          this.tmpVecC.lerpVectors(bPos, finaleStart.target, p);
          cam.fov = lerp(52, finaleStart.fov, p);
        } else {
          // Exact C¹ pass-through into Act 1 atlas_to_micro (12.2s) via ATLAS_WAYPOINT_1803!
          const zeroVel = this.tmpSide.set(0, 0, 0);
          const m1 = this.tmpVecA.copy(ATLAS_WAYPOINT_1803.tangentVel).multiplyScalar(dur);
          evalCubicHermite(startPos, zeroVel, ATLAS_WAYPOINT_1803.position, m1, u, cam.position);
          this.tmpVecC.lerpVectors(bPos, ATLAS_WAYPOINT_1803.target, p);
          cam.fov = lerp(52, ATLAS_WAYPOINT_1803.fov, p);
        }
        cam.updateProjectionMatrix();
        cam.up.set(0, 1, 0);
        cam.lookAt(this.tmpVecC);
      } else {
        // Opening 1776 (0.0..3.4s) or Finale 2026 (87.0..90.0s) tabletop hold from single source of truth
        const isFinale = ev.year > 2000;
        const pose = evaluateAtlasHoldPose(isFinale, ev.segmentProgress);
        cam.position.copy(pose.position);
        cam.fov = pose.fov;
        cam.updateProjectionMatrix();
        cam.up.set(0, 1, 0);
        cam.lookAt(pose.target);
      }
    };

    // Position primary camera
    if (primaryIsAtlas) {
      setAtlasSagaCam(this.primaryCamera);
      this.atlasScene.setCamera?.(this.primaryCamera);
    } else if (primarySlot) {
      primarySlot.module.evaluatePose(ev.eraFloat, ev.eraPhase, this.overrides, ev.revealRadius);
      primarySlot.module.evaluateMicroLife(this.wallTime, dt, ev.eraFloat, this.overrides);
      const isDeparting = ev.transitionKind === 'atlas_rise' || ev.transitionKind === 'parabolic_hop';
      if (isDeparting) {
        // Departing: start at EXACT end state of preceding hold (+0.21 rad, 0.94*R) with exact C² velocity match!
        const departU = ev.microDepartProgress;
        const departLift = smootherstep(0, 1, departU);
        const rateScale = ev.microDepartDurationSec / Math.max(0.1, ev.microStayDurationSec);
        const sweep = 0.21 + 0.42 * rateScale * departU;
        const baseR = 0.94 - 0.06 * rateScale * departU;
        setMicroCinemaCam(this.primaryCamera, primarySlot, ev.eraFloat, {
          sweep,
          radiusScale: baseR * (1.0 + departLift * 0.28),
          elevOffset: departLift * 10.0,
          fovOffset: departLift * 10.0,
        });
      } else {
        // Holding (or unbroken Cape Canaveral 73.0..84.8s multi-segment stay): smooth -0.21 -> +0.21 rad arc!
        const uStay = ev.microStayProgress;
        setMicroCinemaCam(this.primaryCamera, primarySlot, ev.eraFloat, {
          sweep: -0.21 + 0.42 * uStay,
          radiusScale: 1.0 - 0.06 * uStay,
          elevOffset: 0,
          fovOffset: 0,
        });
      }
    }

    // Position secondary camera during live HDR cross-dissolve
    if (isDual) {
      if (secondaryIsAtlas) {
        setAtlasSagaCam(this.secondaryCamera);
        if (ev.crossBlend > 0.5) {
          this.atlasScene.setCamera?.(this.secondaryCamera);
        }
      } else if (secondarySlot) {
        // Arriving: continuous arriveU across entire dissolve-in ending at EXACT C² match into hold (-0.21 rad, 1.00*R)!
        const arriveU = ev.microArriveProgress;
        const arriveDip = Math.pow(1.0 - smootherstep(0, 1, arriveU), 2);
        const rateScale = ev.microArriveDurationSec / Math.max(0.1, ev.microStayDurationSec);
        const sweep = -0.21 - 0.42 * rateScale * (1.0 - arriveU);
        const radiusScale = 1.0 + 0.06 * rateScale * (1.0 - arriveU) + arriveDip * 0.32;
        secondarySlot.module.evaluatePose(ev.eraFloat, ev.eraPhase, this.overrides, ev.revealRadius);
        secondarySlot.module.evaluateMicroLife(this.wallTime, dt, ev.eraFloat, this.overrides);
        setMicroCinemaCam(this.secondaryCamera, secondarySlot, ev.eraFloat, {
          sweep,
          radiusScale,
          elevOffset: arriveDip * 11.0,
          fovOffset: arriveDip * 12.0,
        });
      }
    }

    const pLight = primaryIsAtlas
      ? this.getAtlasLighting(ev.year, this.activeLens)
      : primarySlot!.module.getEraLightProfile(ev.eraFloat, ev.eraPhase, this.overrides);

    if (isDual) {
      const sLight = secondaryIsAtlas
        ? this.getAtlasLighting(ev.year, this.activeLens)
        : secondarySlot!.module.getEraLightProfile(ev.eraFloat, ev.eraPhase, this.overrides);
      return {
        postLighting: this.blendLighting(pLight, sLight, ev.crossBlend),
        primaryRigLight: pLight,
        secondaryRigLight: sLight,
      };
    }
    return {
      postLighting: pLight,
      primaryRigLight: pLight,
      secondaryRigLight: null,
    };
  }

  // --------------------------------------------------------------------------
  // Mode 2: 44s Single-City 5-Era "One Day = One Era" One-Take
  // --------------------------------------------------------------------------

  private renderSingleCityFrame(dt: number): void {
    const mapId = this.activeMicroForSingleCity;
    this.activeMap = mapId;
    const slot = this.ensurePrimaryMicro(mapId);
    const desc = slot.module.descriptor;
    const years = desc.eras.map((e) => e.year) as [number, number, number, number, number];
    const ev = this.timeline.evaluateSingleCity(this.normalizedT, mapId, years);

    this.explorerYear = ev.year;
    this.explorerEraFloat = ev.eraFloat;

    slot.module.evaluatePose(ev.eraFloat, ev.eraPhase, this.overrides, ev.revealRadius);
    slot.module.evaluateMicroLife(this.wallTime, dt, ev.eraFloat, this.overrides);

    // Unbroken single-take orbital camera gracefully expanding from tight Anchor prelude -> wide 2026 finale
    const base = slot.module.getCameraTarget('overview', ev.eraFloat);
    const anchor = new THREE.Vector3(...desc.anchorPos);
    const preludeMix = smootherstep(0.0, 0.08, this.normalizedT);
    const orbitAngle = Math.atan2(base.position.x - base.target.x, base.position.z - base.target.z) +
      (this.normalizedT - 0.15) * 0.85;
    const baseRadius = base.position.distanceTo(base.target);
    const curRadius = lerp(baseRadius * 0.42, baseRadius * 1.06, preludeMix);
    const curHeight = lerp(7.5, base.position.y, preludeMix);

    this.tmpVecA.lerpVectors(anchor, base.target, preludeMix);
    this.primaryCamera.position.set(
      this.tmpVecA.x + Math.sin(orbitAngle) * curRadius,
      this.tmpVecA.y + curHeight,
      this.tmpVecA.z + Math.cos(orbitAngle) * curRadius
    );
    this.primaryCamera.fov = lerp(34, base.fov, preludeMix);
    this.primaryCamera.updateProjectionMatrix();
    this.primaryCamera.up.set(0, 1, 0);
    this.primaryCamera.lookAt(this.tmpVecA);

    const lighting = slot.module.getEraLightProfile(ev.eraFloat, ev.eraPhase, this.overrides);
    this.kits.materials.updateSharedUniforms({
      revealCenter: anchor,
      revealRadius: ev.revealRadius,
      wetness: lighting.wetness,
      nightFactor: lighting.nightFactor,
      emissiveBoost: ev.eraPhase.lightUpProgress,
      time: this.wallTime,
      horizonColor: lighting.skyHorizonColor,
      sunDirection: lighting.sunDirection,
      celebrationCenter: anchor,
      celebrationRadius: -10.0,
      celebrationIntensity: 0.0,
    });

    this.renderer.applyLightingToRig(slot.rig, lighting, this.wallTime, anchor);
    this.renderer.renderFrame({
      primaryRig: slot.rig,
      primaryCamera: this.primaryCamera,
      primaryLighting: lighting,
      overrides: this.overrides,
      wallTime: this.wallTime,
    });

    this.syncAudioAndCues({
      year: ev.year,
      lighting,
      isAtlas: false,
      transitionEnergy: ev.eraPhase.scaffoldProgress * 0.8,
      inScaffolding: ev.eraPhase.scaffoldProgress > 0.22,
      soundBed: this.resolveSoundBed(mapId, ev.eraFloat),
    });

    this.buildAndEmitSnapshot({
      year: ev.year,
      eraFloat: ev.eraFloat,
      currentTimeSec: ev.currentTimeSec,
      totalDurationSec: ev.totalDurationSec,
      isTransitioning: false,
      transitionKind: 'none',
      transitionProgress: 0,
      routeTelemetry: null,
      lighting,
      sagaAct: null,
    });
  }

  // --------------------------------------------------------------------------
  // Mode 3: Interactive Museum Explorer (with Silky Map-Hops & Live Split Compare!)
  // --------------------------------------------------------------------------

  private renderExplorerFrame(dt: number): void {
    // Handle active silky interactive Map-Hop transition
    if (this.interactiveHop && this.interactiveHop.active) {
      this.renderInteractiveHopFrame(dt);
      return;
    }

    // Smooth camera preset / hotspot glide
    if (this.cameraGlide && this.cameraGlide.active) {
      this.cameraGlide.elapsed += dt;
      const u = smootherstep(0, 1, this.cameraGlide.elapsed / this.cameraGlide.duration);
      this.primaryCamera.position.lerpVectors(this.cameraGlide.fromPos, this.cameraGlide.toPos, u);
      this.controls.target.lerpVectors(this.cameraGlide.fromTarget, this.cameraGlide.toTarget, u);
      this.primaryCamera.fov = lerp(this.cameraGlide.fromFov, this.cameraGlide.toFov, u);
      this.primaryCamera.updateProjectionMatrix();
      if (this.cameraGlide.elapsed >= this.cameraGlide.duration) {
        this.cameraGlide = null;
      }
    }

    this.controls.enabled = true;
    this.controls.update();
    this.clampPanRadius(this.activeMap);

    // Auto-track Scheimpflug focus Y to OrbitControls target for creamy macro sharpness!
    const projectedTarget = this.controls.target.clone().project(this.primaryCamera);
    const autoFocusY = THREE.MathUtils.clamp(projectedTarget.y * 0.5 + 0.5, 0.25, 0.72);
    const focusY =
      Math.abs(this.overrides.tiltFocusY - DEFAULT_STUDIO_OVERRIDES.tiltFocusY) < 0.005
        ? autoFocusY
        : this.overrides.tiltFocusY;

    if (this.activeMap === 'atlas') {
      this.kits.materials.clearStreetLightMap();
      this.atlasScene.setStageLift?.(null, 0);
      this.atlasScene.setCamera?.(this.primaryCamera);
      this.atlasScene.evaluate(this.explorerYear, this.activeLens, this.wallTime, dt, this.overrides);

      const lighting = this.getAtlasLighting(this.explorerYear, this.activeLens);
      const is250 = this.explorerYear >= 2024;
      this.kits.materials.updateSharedUniforms({
        revealRadius: 260,
        wetness: lighting.wetness,
        nightFactor: lighting.nightFactor,
        emissiveBoost: 1.0,
        time: this.wallTime,
        horizonColor: lighting.skyHorizonColor,
        sunDirection: lighting.sunDirection,
        celebrationCenter: new THREE.Vector3(0, 0, 0),
        celebrationRadius: is250 ? (this.wallTime * 11.0) % 45.0 : -10.0,
        celebrationIntensity: is250 ? 0.45 : 0.0,
      });

      this.renderer.applyLightingToRig(this.atlasRig, lighting, this.wallTime);
      this.renderer.renderFrame({
        primaryRig: this.atlasRig,
        primaryCamera: this.primaryCamera,
        primaryLighting: lighting,
        overrides: this.overrides,
        wallTime: this.wallTime,
        focusYOverride: focusY,
      });

      this.syncAudioAndCues({
        year: this.explorerYear,
        lighting,
        isAtlas: true,
        transitionEnergy: 0,
        inScaffolding: false,
        soundBed: 'colonial_harbor',
      });

      this.buildAndEmitSnapshot({
        year: this.explorerYear,
        eraFloat: 0,
        currentTimeSec: ((this.explorerYear - 1776) / 250) * SAGA_DURATION_SEC,
        totalDurationSec: SAGA_DURATION_SEC,
        isTransitioning: false,
        transitionKind: 'none',
        transitionProgress: 0,
        routeTelemetry: null,
        lighting,
        sagaAct: null,
      });
      return;
    }

    // Active Micro-Diorama in Explorer Mode (supports Live Dual-Pass Split-Screen Era Comparator!)
    const slot = this.ensurePrimaryMicro(this.activeMap);
    const desc = slot.module.descriptor;
    const eraPhase = computeEraTransitionPhase(this.explorerEraFloat);
    const anchor = new THREE.Vector3(...desc.anchorPos);

    slot.module.evaluatePose(this.explorerEraFloat, eraPhase, this.overrides, 260);
    slot.module.evaluateMicroLife(this.wallTime, dt, this.explorerEraFloat, this.overrides);

    const lighting = slot.module.getEraLightProfile(this.explorerEraFloat, eraPhase, this.overrides);
    this.kits.materials.updateSharedUniforms({
      revealCenter: anchor,
      revealRadius: 260,
      wetness: lighting.wetness,
      nightFactor: lighting.nightFactor,
      emissiveBoost: eraPhase.lightUpProgress,
      time: this.wallTime,
      horizonColor: lighting.skyHorizonColor,
      sunDirection: lighting.sunDirection,
      celebrationCenter: anchor,
      celebrationRadius: -10.0,
      celebrationIntensity: 0.0,
    });

    this.renderer.applyLightingToRig(slot.rig, lighting, this.wallTime, anchor);

    const splitCallbacks = this.splitCompare.enabled
      ? {
          prepareLeft: () => {
            const pA = computeEraTransitionPhase(this.splitCompare.leftEraIndex);
            slot.module.evaluatePose(this.splitCompare.leftEraIndex, pA, this.overrides, 260);
            slot.module.evaluateMicroLife(this.wallTime, 0, this.splitCompare.leftEraIndex, this.overrides);
            const lA = slot.module.getEraLightProfile(this.splitCompare.leftEraIndex, pA, this.overrides);
            this.kits.materials.updateSharedUniforms({
              wetness: lA.wetness,
              nightFactor: lA.nightFactor,
              emissiveBoost: 1.0,
              horizonColor: lA.skyHorizonColor,
              sunDirection: lA.sunDirection,
            });
            return lA;
          },
          prepareRight: () => {
            const pB = computeEraTransitionPhase(this.splitCompare.rightEraIndex);
            slot.module.evaluatePose(this.splitCompare.rightEraIndex, pB, this.overrides, 260);
            slot.module.evaluateMicroLife(this.wallTime, 0, this.splitCompare.rightEraIndex, this.overrides);
            const lB = slot.module.getEraLightProfile(this.splitCompare.rightEraIndex, pB, this.overrides);
            this.kits.materials.updateSharedUniforms({
              wetness: lB.wetness,
              nightFactor: lB.nightFactor,
              emissiveBoost: 1.0,
              horizonColor: lB.skyHorizonColor,
              sunDirection: lB.sunDirection,
            });
            return lB;
          },
          restoreAfter: () => {
            slot.module.evaluatePose(this.explorerEraFloat, eraPhase, this.overrides, 260);
            slot.module.evaluateMicroLife(this.wallTime, 0, this.explorerEraFloat, this.overrides);
            this.kits.materials.updateSharedUniforms({
              wetness: lighting.wetness,
              nightFactor: lighting.nightFactor,
              emissiveBoost: eraPhase.lightUpProgress,
              horizonColor: lighting.skyHorizonColor,
              sunDirection: lighting.sunDirection,
            });
          },
        }
      : undefined;

    this.renderer.renderFrame({
      primaryRig: slot.rig,
      primaryCamera: this.primaryCamera,
      primaryLighting: lighting,
      overrides: this.overrides,
      splitCompare: this.splitCompare,
      splitCallbacks,
      wallTime: this.wallTime,
      focusYOverride: focusY,
    });

    this.syncAudioAndCues({
      year: this.explorerYear,
      lighting,
      isAtlas: false,
      transitionEnergy: eraPhase.scaffoldProgress * 0.75,
      inScaffolding: eraPhase.scaffoldProgress > 0.22,
      soundBed: this.resolveSoundBed(this.activeMap, this.explorerEraFloat),
    });

    this.buildAndEmitSnapshot({
      year: this.explorerYear,
      eraFloat: this.explorerEraFloat,
      currentTimeSec: (this.explorerEraFloat / 4.0) * SINGLE_CITY_DURATION_SEC,
      totalDurationSec: SINGLE_CITY_DURATION_SEC,
      isTransitioning: false,
      transitionKind: 'none',
      transitionProgress: 0,
      routeTelemetry: null,
      lighting,
      sagaAct: null,
    });
  }

  private renderInteractiveHopFrame(dt: number): void {
    const hop = this.interactiveHop!;
    hop.elapsed += dt;
    const u = Math.min(1, hop.elapsed / hop.duration);
    const uSmooth = smootherstep(0, 1, u);
    const curYear = lerp(hop.fromYear, hop.toYear, uSmooth);
    this.explorerYear = curYear;

    // Evaluate Atlas continuously
    this.atlasScene.evaluate(curYear, this.activeLens, this.wallTime, dt, this.overrides);

    let pRig: SceneAtmosphereRig = this.atlasRig;
    let sRig: SceneAtmosphereRig | null = null;
    let crossBlend = 0;
    let mistVeil = 0;
    let bokehBoost = 0;
    const revealRadius = 260;
    const atlasLight = this.getAtlasLighting(curYear, this.activeLens);
    let primaryLight = atlasLight;
    let onBeforePrimaryRender: (() => void) | undefined;
    let onBeforeSecondaryRender: (() => void) | undefined;

    const zeroAnchor = new THREE.Vector3(0, 0, 0);
    const makeHopSharedSync = (
      isAtlasRig: boolean,
      rigAnchor: THREE.Vector3,
      rigLight: LightingState,
      microSlStrength: number
    ) => () => {
      this.kits.materials.updateSharedUniforms({
        revealCenter: rigAnchor,
        revealRadius,
        wetness: rigLight.wetness,
        nightFactor: rigLight.nightFactor,
        emissiveBoost: 1.0,
        time: this.wallTime,
        horizonColor: rigLight.skyHorizonColor,
        sunDirection: rigLight.sunDirection,
        celebrationCenter: rigAnchor,
        celebrationRadius: -10.0,
        celebrationIntensity: 0.0,
        streetLightStrength: isAtlasRig ? 0.0 : microSlStrength,
      });
    };

    if (hop.kind === 'atlas_dive' && hop.toMap !== 'atlas') {
      const destSlot = this.getOrMountSlot(hop.toMap);
      const bPos = this.atlasScene.getBeaconWorldPos(hop.toMap);
      bPos.y = 0.85;
      const destPose = destSlot.module.getCameraTarget('overview', hop.targetEraFloat);
      const eraPhase = computeEraTransitionPhase(hop.targetEraFloat);

      this.atlasScene.setStageLift?.(hop.toMap, smootherstep(0.08, 0.56, u));
      crossBlend = smootherstep(0.42, 0.78, u);
      const divePulse = Math.pow(Math.sin(u * Math.PI), 2.0);
      mistVeil = divePulse * 0.32;
      bokehBoost = divePulse * 1.18;

      // Atlas plunging camera with locked level horizon (0° roll) + gentle FOV breathe
      const plungeEnd = new THREE.Vector3(bPos.x + 1.8, bPos.y + 4.4, bPos.z + 5.2);
      this.primaryCamera.position.lerpVectors(hop.startCamPos, plungeEnd, uSmooth);
      this.tmpVecA.lerpVectors(hop.startCamTarget, bPos, smootherstep(0, 0.85, u));
      this.primaryCamera.fov = lerp(hop.startFov, 55, divePulse);
      this.primaryCamera.updateProjectionMatrix();
      this.primaryCamera.up.set(0, 1, 0);
      this.primaryCamera.lookAt(this.tmpVecA);

      // Emerging Micro diorama camera gliding down to overview pose
      const dip = 1.0 - crossBlend;
      this.secondaryCamera.position.set(
        destPose.position.x,
        destPose.position.y + dip * 11.5,
        destPose.position.z + dip * 6.5
      );
      this.secondaryCamera.fov = lerp(destPose.fov, destPose.fov + 10, dip);
      this.secondaryCamera.updateProjectionMatrix();
      this.secondaryCamera.up.set(0, 1, 0);
      this.secondaryCamera.lookAt(destPose.target);

      destSlot.module.evaluatePose(hop.targetEraFloat, eraPhase, this.overrides, revealRadius);
      destSlot.module.evaluateMicroLife(this.wallTime, dt, hop.targetEraFloat, this.overrides);
      const destLight = destSlot.module.getEraLightProfile(hop.targetEraFloat, eraPhase, this.overrides);
      const microSl = this.kits.materials.sharedUniforms.uStreetLightStrength.value;
      const anchor = new THREE.Vector3(...destSlot.module.descriptor.anchorPos);

      this.renderer.applyLightingToRig(this.atlasRig, atlasLight, this.wallTime);
      this.renderer.applyLightingToRig(destSlot.rig, destLight, this.wallTime, anchor);

      pRig = this.atlasRig;
      sRig = destSlot.rig;
      onBeforePrimaryRender = makeHopSharedSync(true, zeroAnchor, atlasLight, microSl);
      onBeforeSecondaryRender = makeHopSharedSync(false, anchor, destLight, microSl);
      primaryLight = this.blendLighting(atlasLight, destLight, crossBlend);
    } else if (hop.kind === 'atlas_rise' && hop.fromMap !== 'atlas') {
      const fromSlot = this.getOrMountSlot(hop.fromMap);
      const bPos = this.atlasScene.getBeaconWorldPos(hop.fromMap);
      bPos.y = 0.85;
      const eraPhase = computeEraTransitionPhase(this.explorerEraFloat);

      this.atlasScene.setStageLift?.(hop.fromMap, 1.0 - smootherstep(0.3, 0.85, u));
      crossBlend = smootherstep(0.22, 0.66, u);
      const risePulse = Math.pow(Math.sin(u * Math.PI), 2.0);
      mistVeil = risePulse * 0.32;
      bokehBoost = risePulse * 1.12;

      // Micro camera pulls upward & widens
      this.primaryCamera.position.set(
        hop.startCamPos.x,
        hop.startCamPos.y + uSmooth * 14.0,
        hop.startCamPos.z + uSmooth * 8.0
      );
      this.primaryCamera.fov = lerp(hop.startFov, 56, uSmooth);
      this.primaryCamera.updateProjectionMatrix();
      this.primaryCamera.up.set(0, 1, 0);
      this.primaryCamera.lookAt(hop.startCamTarget);

      // Atlas camera ascends smoothly from beacon to continental overview
      const atlasStart = new THREE.Vector3(bPos.x + 2.0, bPos.y + 5.0, bPos.z + 5.5);
      this.secondaryCamera.position.lerpVectors(atlasStart, ATLAS_DEFAULT_CAM.position, uSmooth);
      this.tmpVecA.lerpVectors(bPos, ATLAS_DEFAULT_CAM.target, uSmooth);
      this.secondaryCamera.fov = lerp(52, ATLAS_DEFAULT_CAM.fov, uSmooth);
      this.secondaryCamera.updateProjectionMatrix();
      this.secondaryCamera.up.set(0, 1, 0);
      this.secondaryCamera.lookAt(this.tmpVecA);

      fromSlot.module.evaluatePose(this.explorerEraFloat, eraPhase, this.overrides, 260);
      fromSlot.module.evaluateMicroLife(this.wallTime, dt, this.explorerEraFloat, this.overrides);
      const fromLight = fromSlot.module.getEraLightProfile(this.explorerEraFloat, eraPhase, this.overrides);
      const microSl = this.kits.materials.sharedUniforms.uStreetLightStrength.value;
      const fromAnchor = new THREE.Vector3(...fromSlot.module.descriptor.anchorPos);

      this.renderer.applyLightingToRig(fromSlot.rig, fromLight, this.wallTime, fromAnchor);
      this.renderer.applyLightingToRig(this.atlasRig, atlasLight, this.wallTime);

      pRig = fromSlot.rig;
      sRig = this.atlasRig;
      onBeforePrimaryRender = makeHopSharedSync(false, fromAnchor, fromLight, microSl);
      onBeforeSecondaryRender = makeHopSharedSync(true, zeroAnchor, atlasLight, microSl);
      primaryLight = this.blendLighting(fromLight, atlasLight, crossBlend);
    } else if (hop.fromMap !== 'atlas' && hop.toMap !== 'atlas') {
      // 3-Beat Rock-Steady Pure Parabolic Aerial Glide: Micro A -> Atlas Level-Horizon Arc -> Micro B!
      const curve = this.atlasScene.getArteryFlightCurve(hop.fromMap, hop.toMap, hop.toYear);
      const startPt = curve.getPoint(0);
      const endPt = curve.getPoint(1);
      const uFlight = smootherstep(0.0, 1.0, u);
      const arcSin = Math.sin(uFlight * Math.PI);
      const arcBell = arcSin * arcSin;

      const focusX = lerp(startPt.x, endPt.x, uFlight);
      const focusZ = lerp(startPt.z, endPt.z, uFlight);
      const focusY = 0.75;

      const span = Math.hypot(endPt.x - startPt.x, endPt.z - startPt.z);
      const apexH = THREE.MathUtils.clamp(15.0 + span * 0.44, 17.5, 28.0);
      const apexZ = THREE.MathUtils.clamp(15.5 + span * 0.46, 18.0, 29.5);
      const camH = lerp(4.8, apexH, arcSin);
      const camBackZ = lerp(5.6, apexZ, arcSin);

      const atlasCamPos = new THREE.Vector3(focusX, focusY + camH, focusZ + camBackZ);
      const atlasFov = lerp(42, 48, arcBell);

      if (u < 0.28) {
        const p = u / 0.28;
        const fromSlot = this.getOrMountSlot(hop.fromMap);
        const eraP = computeEraTransitionPhase(this.explorerEraFloat);
        fromSlot.module.evaluatePose(this.explorerEraFloat, eraP, this.overrides, 260);
        fromSlot.module.evaluateMicroLife(this.wallTime, dt, this.explorerEraFloat, this.overrides);
        const fromL = fromSlot.module.getEraLightProfile(this.explorerEraFloat, eraP, this.overrides);
        const microSl = this.kits.materials.sharedUniforms.uStreetLightStrength.value;
        const fromAnchor = new THREE.Vector3(...fromSlot.module.descriptor.anchorPos);

        const pEase = smootherstep(0, 1, p);
        this.primaryCamera.position.set(
          hop.startCamPos.x,
          hop.startCamPos.y + pEase * 12.0,
          hop.startCamPos.z + pEase * 6.0
        );
        this.primaryCamera.up.set(0, 1, 0);
        this.primaryCamera.lookAt(hop.startCamTarget);

        this.secondaryCamera.position.copy(atlasCamPos);
        this.secondaryCamera.fov = atlasFov;
        this.secondaryCamera.updateProjectionMatrix();
        this.secondaryCamera.up.set(0, 1, 0);
        this.secondaryCamera.lookAt(focusX, focusY, focusZ);

        crossBlend = smootherstep(0.06, 0.96, p);
        const pulse = Math.pow(Math.sin(p * Math.PI), 2.0);
        mistVeil = pulse * 0.30 + pEase * 0.03;
        bokehBoost = pulse * 1.05 + pEase * 0.12;
        this.renderer.applyLightingToRig(fromSlot.rig, fromL, this.wallTime, fromAnchor);
        this.renderer.applyLightingToRig(this.atlasRig, atlasLight, this.wallTime);
        pRig = fromSlot.rig;
        sRig = this.atlasRig;
        onBeforePrimaryRender = makeHopSharedSync(false, fromAnchor, fromL, microSl);
        onBeforeSecondaryRender = makeHopSharedSync(true, zeroAnchor, atlasLight, microSl);
        primaryLight = this.blendLighting(fromL, atlasLight, crossBlend);
      } else if (u < 0.72) {
        this.atlasScene.setStageLift?.(hop.toMap, smootherstep(0.55, 0.72, u) * 0.7);
        this.primaryCamera.position.copy(atlasCamPos);
        this.primaryCamera.fov = atlasFov;
        this.primaryCamera.updateProjectionMatrix();
        this.primaryCamera.up.set(0, 1, 0);
        this.primaryCamera.lookAt(focusX, focusY, focusZ);
        this.renderer.applyLightingToRig(this.atlasRig, atlasLight, this.wallTime);
        pRig = this.atlasRig;
        sRig = null;
        onBeforePrimaryRender = makeHopSharedSync(true, zeroAnchor, atlasLight, 0.0);
        mistVeil = 0.03;
        bokehBoost = 0.12;
      } else {
        const p = (u - 0.72) / 0.28;
        const pEase = smootherstep(0, 1, p);
        const destSlot = this.getOrMountSlot(hop.toMap);
        const eraP = computeEraTransitionPhase(hop.targetEraFloat);
        const destPose = destSlot.module.getCameraTarget('overview', hop.targetEraFloat);

        this.atlasScene.setStageLift?.(hop.toMap, 0.7 + pEase * 0.3);
        crossBlend = smootherstep(0.06, 0.96, p);
        const pulse = Math.pow(Math.sin(p * Math.PI), 2.0);
        mistVeil = pulse * 0.30 + (1.0 - pEase) * 0.03;
        bokehBoost = pulse * 1.14 + (1.0 - pEase) * 0.12;

        this.primaryCamera.position.copy(atlasCamPos);
        this.primaryCamera.fov = atlasFov;
        this.primaryCamera.updateProjectionMatrix();
        this.primaryCamera.up.set(0, 1, 0);
        this.primaryCamera.lookAt(focusX, focusY, focusZ);

        const dip = Math.pow(1.0 - pEase, 2);
        this.secondaryCamera.position.set(
          destPose.position.x,
          destPose.position.y + dip * 11.0,
          destPose.position.z + dip * 6.0
        );
        this.secondaryCamera.fov = lerp(destPose.fov, destPose.fov + 9, dip);
        this.secondaryCamera.updateProjectionMatrix();
        this.secondaryCamera.up.set(0, 1, 0);
        this.secondaryCamera.lookAt(destPose.target);

        destSlot.module.evaluatePose(hop.targetEraFloat, eraP, this.overrides, revealRadius);
        destSlot.module.evaluateMicroLife(this.wallTime, dt, hop.targetEraFloat, this.overrides);
        const destL = destSlot.module.getEraLightProfile(hop.targetEraFloat, eraP, this.overrides);
        const microSl = this.kits.materials.sharedUniforms.uStreetLightStrength.value;
        const anchor = new THREE.Vector3(...destSlot.module.descriptor.anchorPos);

        this.renderer.applyLightingToRig(this.atlasRig, atlasLight, this.wallTime);
        this.renderer.applyLightingToRig(destSlot.rig, destL, this.wallTime, anchor);
        pRig = this.atlasRig;
        sRig = destSlot.rig;
        onBeforePrimaryRender = makeHopSharedSync(true, zeroAnchor, atlasLight, microSl);
        onBeforeSecondaryRender = makeHopSharedSync(false, anchor, destL, microSl);
        primaryLight = this.blendLighting(atlasLight, destL, crossBlend);
      }
    }

    this.renderer.renderFrame({
      primaryRig: pRig,
      primaryCamera: this.primaryCamera,
      primaryLighting: primaryLight,
      secondaryRig: sRig,
      secondaryCamera: sRig ? this.secondaryCamera : null,
      cross: { blend: crossBlend, mistVeil, bokehBoost },
      overrides: this.overrides,
      wallTime: this.wallTime,
      onBeforePrimaryRender,
      onBeforeSecondaryRender,
    });

    this.syncAudioAndCues({
      year: curYear,
      lighting: primaryLight,
      isAtlas: hop.toMap === 'atlas' && u > 0.5,
      transitionEnergy: Math.max(0.35, mistVeil * 1.5),
      inScaffolding: false,
      soundBed: this.resolveSoundBed(u > 0.5 ? hop.toMap : hop.fromMap, hop.targetEraFloat),
    });

    // Complete hop cleanly: commit camera to destination, dispose old micro scope!
    if (u >= 1.0) {
      this.activeMap = hop.toMap;
      this.explorerYear = hop.toYear;
      this.explorerEraFloat = hop.targetEraFloat;
      this.atlasScene.setStageLift?.(null, 0);

      if (hop.toMap === 'atlas') {
        this.primaryCamera.position.copy(ATLAS_DEFAULT_CAM.position);
        this.controls.target.copy(ATLAS_DEFAULT_CAM.target);
        this.primaryCamera.fov = ATLAS_DEFAULT_CAM.fov;
        this.primaryCamera.up.set(0, 1, 0);
        this.primaryCamera.updateProjectionMatrix();
        this.disposeMicroSlot(this.primaryMicro);
        this.disposeMicroSlot(this.stagingMicro);
        this.primaryMicro = null;
        this.stagingMicro = null;
        this.normalizedT = (this.explorerYear - 1776) / 250;
      } else {
        const landed = this.ensurePrimaryMicro(hop.toMap);
        const pose = landed.module.getCameraTarget('overview', hop.targetEraFloat);
        this.primaryCamera.position.copy(pose.position);
        this.controls.target.copy(pose.target);
        this.primaryCamera.fov = pose.fov;
        this.primaryCamera.up.set(0, 1, 0);
        this.primaryCamera.updateProjectionMatrix();
        this.normalizedT = hop.targetEraFloat / 4.0;
      }

      this.interactiveHop = null;
      this.applyOrbitBounds(this.activeMap);
      this.controls.enabled = true;
      this.controls.update();
    }

    this.buildAndEmitSnapshot({
      year: curYear,
      eraFloat: hop.targetEraFloat,
      currentTimeSec: 0,
      totalDurationSec: hop.toMap === 'atlas' ? SAGA_DURATION_SEC : SINGLE_CITY_DURATION_SEC,
      isTransitioning: Boolean(this.interactiveHop),
      transitionKind: this.interactiveHop ? hop.kind : 'none',
      transitionProgress: u,
      routeTelemetry: this.interactiveHop
        ? {
            active: true,
            year: Math.round(curYear),
            corridor: hop.corridorNote,
            fromMap: hop.fromMap,
            toMap: hop.toMap,
          }
        : null,
      lighting: primaryLight,
      sagaAct: null,
    });
  }

  // ==========================================================================
  // Zero-Leak Micro-Diorama GPU Lifecycle & Pre-Warming
  // ==========================================================================

  private createMicroSlot(id: MicroMapId): MountedMicroSlot {
    const scope = new DisposableScope();
    const rig = this.renderer.createAtmosphereRig(36);
    const module = this.microRegistry[id]();
    module.init(scope, this.kits);
    module.setAudioCueCallback?.((ev: AudioCueEvent) => {
      this.audio?.triggerCue(ev);
    });
    rig.scene.add(module.group);
    return { id, module, scope, rig };
  }

  private prewarmMicro(id: MicroMapId, initialEraFloat = 0): MountedMicroSlot {
    if (this.primaryMicro?.id === id) return this.primaryMicro;
    if (this.stagingMicro?.id === id) return this.stagingMicro;

    this.disposeMicroSlot(this.stagingMicro);
    const slot = this.createMicroSlot(id);
    const phase = computeEraTransitionPhase(initialEraFloat);
    slot.module.evaluatePose(initialEraFloat, phase, this.overrides, 260);
    // Pre-compile all WebGL shaders BEFORE dive begins so touchdown has zero frame drop!
    this.renderer.prewarmScene(slot.rig.scene, this.secondaryCamera);
    this.stagingMicro = slot;
    return slot;
  }

  private ensurePrimaryMicro(id: MicroMapId): MountedMicroSlot {
    if (this.primaryMicro?.id === id) return this.primaryMicro;
    if (this.stagingMicro?.id === id) {
      const old = this.primaryMicro;
      this.primaryMicro = this.stagingMicro;
      this.stagingMicro = null;
      this.disposeMicroSlot(old);
      return this.primaryMicro;
    }
    const old = this.primaryMicro;
    this.primaryMicro = this.createMicroSlot(id);
    this.renderer.prewarmScene(this.primaryMicro.rig.scene, this.primaryCamera);
    this.disposeMicroSlot(old);
    return this.primaryMicro;
  }

  private getOrMountSlot(id: MicroMapId): MountedMicroSlot {
    if (this.primaryMicro?.id === id) return this.primaryMicro;
    if (this.stagingMicro?.id === id) return this.stagingMicro;
    if (!this.primaryMicro) {
      return this.ensurePrimaryMicro(id);
    }
    return this.prewarmMicro(id, this.explorerEraFloat);
  }

  private disposeMicroSlot(slot: MountedMicroSlot | null): void {
    if (!slot) return;
    if (slot === this.primaryMicro) {
      this.kits.materials.clearStreetLightMap();
    }
    slot.rig.scene.remove(slot.module.group);
    slot.scope.dispose();
    slot.rig.sunLight.shadow.map?.dispose();
    slot.rig.sunLight.shadow.map = null;
    slot.rig.sunLight.shadow.mapPass?.dispose();
    slot.rig.sunLight.shadow.mapPass = null;
    slot.rig.sunLight.dispose();
    slot.rig.hemiLight.dispose();
    slot.rig.ambientLight.dispose();
    slot.rig.anchorLight.dispose();
    slot.rig.skyDome.geometry.dispose();
    (slot.rig.skyDome.material as THREE.Material).dispose();
  }

  // ==========================================================================
  // Helpers: Orbit Bounds, Camera Glide, Lighting, Audio, Projection
  // ==========================================================================

  private enterExplorerAtCurrentState(): void {
    this.mode = 'explorer';
    this.playing = false;
    this.interactiveHop = null;
    this.controls.enabled = true;
    this.primaryCamera.up.set(0, 1, 0);
    // Sync OrbitControls target along camera forward ray so handoff has zero jump
    this.primaryCamera.getWorldDirection(this.tmpForward);
    const dist = this.activeMap === 'atlas' ? 32 : 24;
    this.controls.target.copy(this.primaryCamera.position).addScaledVector(this.tmpForward, dist);
    this.controls.target.y = Math.max(0, Math.min(4, this.controls.target.y));
    this.applyOrbitBounds(this.activeMap);
    this.controls.update();
    this.emitSnapshot(true);
  }

  private applyOrbitBounds(mapId: MapId): void {
    if (mapId === 'atlas') {
      this.controls.minDistance = 12;
      this.controls.maxDistance = 62;
      this.controls.minPolarAngle = THREE.MathUtils.degToRad(16);
      this.controls.maxPolarAngle = THREE.MathUtils.degToRad(68);
    } else {
      const b = this.allDescriptors[mapId].orbitBounds;
      this.controls.minDistance = b.minDistance;
      this.controls.maxDistance = b.maxDistance;
      this.controls.minPolarAngle = b.minPolar;
      this.controls.maxPolarAngle = b.maxPolar;
    }
  }

  private clampPanRadius(mapId: MapId): void {
    const maxR = mapId === 'atlas' ? 24 : this.allDescriptors[mapId].orbitBounds.panRadius;
    const len = Math.hypot(this.controls.target.x, this.controls.target.z);
    if (len > maxR) {
      const s = maxR / len;
      this.controls.target.x *= s;
      this.controls.target.z *= s;
    }
    this.controls.target.y = THREE.MathUtils.clamp(this.controls.target.y, -1, 10);
  }

  private startCameraGlide(
    toPos: THREE.Vector3,
    toTarget: THREE.Vector3,
    toFov: number,
    duration = 0.9
  ): void {
    this.cameraGlide = {
      active: true,
      elapsed: 0,
      duration,
      fromPos: this.primaryCamera.position.clone(),
      fromTarget: this.controls.target.clone(),
      fromFov: this.primaryCamera.fov,
      toPos: toPos.clone(),
      toTarget: toTarget.clone(),
      toFov,
    };
  }

  private getAtlasLighting(year: number, lens: AtlasLensId): LightingState {
    const custom = this.atlasScene.getLightingState?.(year, lens, this.overrides);
    if (custom) return custom;
    const base = createDefaultAtlasLighting();
    if (this.overrides.timeOfDay !== null) {
      const h = this.overrides.timeOfDay;
      const day = Math.max(0, Math.sin(((h - 6) / 12) * Math.PI));
      base.nightFactor = 1 - day * 0.85;
      base.sunIntensity = 1.2 + day * 1.8;
      base.sunDirection.set(Math.cos(((h - 6) / 12) * Math.PI), 0.25 + day * 0.72, 0.35).normalize();
    }
    return base;
  }

  private blendLighting(a: LightingState, b: LightingState, t: number): LightingState {
    return {
      sunDirection: a.sunDirection.clone().lerp(b.sunDirection, t).normalize(),
      sunColor: a.sunColor.clone().lerp(b.sunColor, t),
      sunIntensity: lerp(a.sunIntensity, b.sunIntensity, t),
      hemiSkyColor: a.hemiSkyColor.clone().lerp(b.hemiSkyColor, t),
      hemiGroundColor: a.hemiGroundColor.clone().lerp(b.hemiGroundColor, t),
      hemiIntensity: lerp(a.hemiIntensity, b.hemiIntensity, t),
      ambientColor: a.ambientColor.clone().lerp(b.ambientColor, t),
      ambientIntensity: lerp(a.ambientIntensity, b.ambientIntensity, t),
      skyTopColor: a.skyTopColor.clone().lerp(b.skyTopColor, t),
      skyHorizonColor: a.skyHorizonColor.clone().lerp(b.skyHorizonColor, t),
      fogColor: a.fogColor.clone().lerp(b.fogColor, t),
      fogDensity: lerp(a.fogDensity, b.fogDensity, t),
      nightFactor: lerp(a.nightFactor, b.nightFactor, t),
      wetness: lerp(a.wetness, b.wetness, t),
      bloomStrength: lerp(a.bloomStrength, b.bloomStrength, t),
      bloomThreshold: lerp(a.bloomThreshold, b.bloomThreshold, t),
      exposure: lerp(a.exposure, b.exposure, t),
      gradePreset: t < 0.5 ? a.gradePreset : b.gradePreset,
      gradeShadows: a.gradeShadows.clone().lerp(b.gradeShadows, t),
      gradeHighlights: a.gradeHighlights.clone().lerp(b.gradeHighlights, t),
      saturation: lerp(a.saturation, b.saturation, t),
      contrast: lerp(a.contrast, b.contrast, t),
      weather: t < 0.5 ? a.weather : b.weather,
      weatherIntensity: lerp(a.weatherIntensity, b.weatherIntensity, t),
    };
  }

  private resolveSoundBed(mapId: MapId, eraFloat: number): SoundBedId {
    if (mapId === 'atlas') return 'colonial_harbor';
    const desc = this.allDescriptors[mapId];
    const idx = Math.max(0, Math.min(4, Math.round(eraFloat)));
    return desc.eras[idx].soundBed;
  }

  private syncAudioAndCues(params: {
    year: number;
    lighting: LightingState;
    isAtlas: boolean;
    transitionEnergy: number;
    inScaffolding: boolean;
    soundBed: SoundBedId;
  }): void {
    if (!this.audio) return;
    const weather: WeatherType =
      this.overrides.weather !== 'auto' ? this.overrides.weather : params.lighting.weather;

    this.audio.update({
      soundBed: params.soundBed,
      weather,
      year: params.year,
      dayLight: 1.0 - params.lighting.nightFactor,
      transitionEnergy: params.transitionEnergy,
      isAtlas: params.isAtlas,
    });

    const intYear = Math.round(params.year);
    if (intYear !== this.lastDisplayYear) {
      this.lastDisplayYear = intYear;
      const now = performance.now();
      if (now - this.lastOdometerTickTime > 65) {
        this.lastOdometerTickTime = now;
        this.audio.triggerCue({ type: 'odometer_tick', intensity: 0.45, year: intYear });
      }
    }

    if (params.inScaffolding) {
      const now = performance.now();
      if (now - this.lastScaffoldClinkTime > 260) {
        this.lastScaffoldClinkTime = now;
        this.audio.triggerCue({ type: 'scaffold_clink', intensity: 0.4 });
      }
    }
  }

  private projectMicroHotspots(eraFloat: number): ProjectedHotspot[] {
    if (this.activeMap === 'atlas' || !this.primaryMicro || !this.overrides.showHotspots) {
      return [];
    }
    const desc = this.primaryMicro.module.descriptor;
    const activeEraIdx = Math.max(0, Math.min(4, Math.round(eraFloat)));
    const results: ProjectedHotspot[] = [];

    // Include Permanent Anchor hotspots (eraIndex === -1) + active era hotspots
    const seen = new Set<string>();
    const candidates = [
      ...desc.eras[0].hotspots.filter((h) => h.eraIndex === -1),
      ...desc.eras[activeEraIdx].hotspots,
    ];

    for (const hs of candidates) {
      if (seen.has(hs.id)) continue;
      seen.add(hs.id);
      this.tmpVecA.set(...hs.worldPos);
      const dist = this.primaryCamera.position.distanceTo(this.tmpVecA);
      this.tmpVecA.project(this.primaryCamera);
      const inFront = this.tmpVecA.z > -1 && this.tmpVecA.z < 1;
      const sx = this.tmpVecA.x * 0.5 + 0.5;
      const sy = -this.tmpVecA.y * 0.5 + 0.5;
      const onScreen = inFront && sx > 0.03 && sx < 0.97 && sy > 0.06 && sy < 0.94;
      const edgeFade =
        Math.min(sx / 0.1, (1 - sx) / 0.1, sy / 0.12, (1 - sy) / 0.12, 1.0);
      results.push({
        hotspot: hs,
        screenX: sx,
        screenY: sy,
        visible: onScreen,
        distance: dist,
        opacity: onScreen ? Math.max(0, Math.min(1, edgeFade)) : 0,
      });
    }
    return results;
  }

  private projectAtlasCities(): ProjectedCityPin[] {
    if (this.activeMap !== 'atlas' || !this.overrides.showCityLabels) return [];
    const list = this.atlasScene.getAllCityWorldPositions?.();
    if (!list) return [];

    const out: ProjectedCityPin[] = [];
    for (const item of list) {
      this.tmpVecA.copy(item.worldPos).project(this.primaryCamera);
      const inFront = this.tmpVecA.z > -1 && this.tmpVecA.z < 1;
      const sx = this.tmpVecA.x * 0.5 + 0.5;
      const sy = -this.tmpVecA.y * 0.5 + 0.5;
      const visible = inFront && sx > 0.04 && sx < 0.96 && sy > 0.08 && sy < 0.92;
      out.push({
        cityId: item.cityId,
        name: item.name,
        screenX: sx,
        screenY: sy,
        visible,
        isFlagship: item.isFlagship,
        flagshipMapId: item.flagshipMapId,
        population: item.population,
        isSelected: item.cityId === this.selectedCityId,
        isHovered: item.cityId === this.hoveredCityId,
      });
    }
    return out;
  }

  private buildAndEmitSnapshot(params: {
    year: number;
    eraFloat: number;
    currentTimeSec: number;
    totalDurationSec: number;
    isTransitioning: boolean;
    transitionKind: TransitionKind;
    transitionProgress: number;
    routeTelemetry: RouteTelemetry | null;
    lighting: LightingState;
    sagaAct: EngineSnapshot['sagaAct'];
  }): void {
    const desc = this.activeMap === 'atlas' ? null : this.allDescriptors[this.activeMap];
    const eraIndex = Math.max(0, Math.min(4, Math.round(params.eraFloat)));
    const eraMeta = desc ? desc.eras[eraIndex] : null;

    const snapshot: EngineSnapshot = {
      mode: this.mode,
      activeMap: this.activeMap,
      targetMap: this.interactiveHop?.toMap ?? this.activeMap,
      isTransitioning: params.isTransitioning,
      transitionKind: params.transitionKind,
      transitionProgress: params.transitionProgress,
      routeTelemetry: params.routeTelemetry,
      playing: this.playing,
      normalizedT: this.normalizedT,
      currentTimeSec: params.currentTimeSec,
      totalDurationSec: params.totalDurationSec,
      year: params.year,
      displayYear: Math.round(params.year),
      eraFloat: params.eraFloat,
      eraIndex,
      eraTitle: eraMeta
        ? eraMeta.title
        : params.sagaAct?.title ?? { zh: '活体美利坚全景', en: 'Living United States Atlas' },
      eraSubtitle: eraMeta
        ? eraMeta.subtitle
        : { zh: '真实史料驱动 3D 立体历史沙盘', en: 'Real-Data 3D Living Historical Relief' },
      activeMapName: desc ? desc.name : ATLAS_TITLE,
      activeDescriptor: desc,
      allDescriptors: this.allDescriptors,
      activeLens: this.activeLens,
      activePreset: this.activePreset,
      soundBed: this.resolveSoundBed(this.activeMap, params.eraFloat),
      activeWeather:
        this.overrides.weather !== 'auto' ? this.overrides.weather : params.lighting.weather,
      dayLight: 1.0 - params.lighting.nightFactor,
      overrides: this.overrides,
      splitCompare: this.splitCompare,
      projectedHotspots: this.projectMicroHotspots(params.eraFloat),
      projectedCities: this.projectAtlasCities(),
      selectedCityId: this.selectedCityId,
      hoveredCityId: this.hoveredCityId,
      hoveredBeaconId: this.hoveredBeaconId,
      selectedHotspotId: this.selectedHotspotId,
      sagaAct: params.sagaAct,
      memoryStats: this.renderer.getMemoryStats(),
    };

    this.lastSnapshot = snapshot;
    const now = performance.now();
    if (this.deterministicCapture || now - this.lastSnapshotEmit >= 33) {
      this.lastSnapshotEmit = now;
      this.onSnapshot?.(snapshot);
    }
  }

  private emitSnapshot(force = false): void {
    if (force) {
      this.lastSnapshotEmit = 0;
      if (this.lastSnapshot) {
        this.onSnapshot?.(this.lastSnapshot);
      }
    }
  }

  // ==========================================================================
  // DOM Event Binding (Hover/Click City Spires & Flagship Beacons + Resize)
  // ==========================================================================

  private readonly handlePointerMove = (e: PointerEvent): void => {
    if (this.activeMap !== 'atlas' || this.interactiveHop) return;
    const rect = this.renderer.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

    const beacon = this.atlasScene.pickBeacon(this.pointerNdc, this.primaryCamera);
    const city = beacon ? null : this.atlasScene.pickCity(this.pointerNdc, this.primaryCamera);

    if (beacon !== this.hoveredBeaconId || city !== this.hoveredCityId) {
      this.hoveredBeaconId = beacon;
      this.hoveredCityId = city;
      this.atlasScene.setHoveredBeacon?.(beacon);
      this.atlasScene.setHoveredCity?.(city);
      this.renderer.renderer.domElement.style.cursor = beacon || city ? 'pointer' : 'grab';
    }
  };

  private readonly handlePointerDown = (e: PointerEvent): void => {
    this.audio?.unlock();
    this.isPointerDown = true;
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
  };

  private readonly handlePointerUp = (e: PointerEvent): void => {
    if (!this.isPointerDown) return;
    this.isPointerDown = false;
    const moveDist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
    if (moveDist > 6 || this.activeMap !== 'atlas' || this.interactiveHop) return;

    const rect = this.renderer.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

    const beacon = this.atlasScene.pickBeacon(this.pointerNdc, this.primaryCamera);
    if (beacon) {
      this.hopToMap(beacon);
      return;
    }
    const city = this.atlasScene.pickCity(this.pointerNdc, this.primaryCamera);
    if (city) {
      this.selectCity(city, true);
    }
  };

  private bindEvents(container: HTMLElement): void {
    const dom = this.renderer.renderer.domElement;
    dom.addEventListener('pointermove', this.handlePointerMove);
    dom.addEventListener('pointerdown', this.handlePointerDown);
    dom.addEventListener('pointerup', this.handlePointerUp);

    this.resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(1, entry.contentRect.width);
        const h = Math.max(1, entry.contentRect.height);
        this.renderer.resize(w, h);
        const aspect = w / h;
        this.primaryCamera.aspect = aspect;
        this.primaryCamera.updateProjectionMatrix();
        this.secondaryCamera.aspect = aspect;
        this.secondaryCamera.updateProjectionMatrix();
      }
    });
    this.resizeObserver.observe(container);
  }

  private unbindEvents(): void {
    const dom = this.renderer.renderer.domElement;
    dom.removeEventListener('pointermove', this.handlePointerMove);
    dom.removeEventListener('pointerdown', this.handlePointerDown);
    dom.removeEventListener('pointerup', this.handlePointerUp);
  }

  // ==========================================================================
  // Deterministic 1080p Offline Film Capture API (`window.__AMERICA_CAPTURE__`)
  // ==========================================================================

  private registerCaptureAPI(): void {
    window.__AMERICA_CAPTURE__ = {
      setDeterministic: (enabled: boolean) => {
        this.deterministicCapture = enabled;
        if (enabled) {
          this.renderer.setPixelRatio(1.0);
        }
      },
      setMode: (mode: DirectorMode, mapId?: MapId) => {
        this.setMode(mode, mapId);
        this.playing = false;
      },
      setAtlasLens: (lensId: AtlasLensId) => {
        this.activeLens = lensId;
      },
      setYear: (year: number) => {
        this.setYear(year);
      },
      setStudioOverrides: (partial: Partial<StudioOverrides>) => {
        this.overrides = { ...this.overrides, ...partial };
      },
      setSplitCompare: (partial: Partial<SplitCompareState>) => {
        this.setSplitCompare(partial);
      },
      setCinemaClean: (clean: boolean) => {
        this.onCinemaCleanRequest?.(clean);
      },
      setLang: (lang: Lang) => {
        this.onLangRequest?.(lang);
      },
      setTime: (normalizedT: number, wallTime: number) => {
        this.normalizedT = Math.max(0, Math.min(1, normalizedT));
        this.wallTime = wallTime;
      },
      seekSeconds: (seconds: number, wallTime?: number) => {
        const dur = this.mode === 'single_city' ? SINGLE_CITY_DURATION_SEC : SAGA_DURATION_SEC;
        this.normalizedT = Math.max(0, Math.min(1, seconds / dur));
        this.wallTime = wallTime ?? seconds;
      },
      renderFrame: () => {
        this.stepFrame(1 / 30);
      },
      getDuration: () =>
        this.mode === 'single_city' ? SINGLE_CITY_DURATION_SEC : SAGA_DURATION_SEC,
      getSnapshot: () => this.getSnapshot(),
    };
  }
}
