import * as THREE from 'three';
import type { DisposableScope } from './DisposableScope';
import type { TextureAtlas } from './TextureAtlas';
import type { TextureSurfaceId } from './contracts';

export interface ResinSharedUniforms {
  uRevealCenter: { value: THREE.Vector3 };
  uRevealRadius: { value: number };
  uRevealSoftness: { value: number };
  uWetness: { value: number };
  uNightFactor: { value: number };
  uEmissiveBoost: { value: number };
  uTime: { value: number };
  uRimColor: { value: THREE.Color };
  uRimStrength: { value: number };
  uCreviceColor: { value: THREE.Color };
  uHorizonColor: { value: THREE.Color };
  uPlinthClipRadius: { value: number };
  uCelebrationCenter: { value: THREE.Vector3 };
  uCelebrationRadius: { value: number };
  uCelebrationIntensity: { value: number };
  uCelebrationColor: { value: THREE.Color };
  uSunDir: { value: THREE.Vector3 };
  /** Top-down 2D baked streetlight radiance texture (2x HDR encoded into RGBA8) */
  uStreetLightMap: { value: THREE.Texture };
  /** World XZ bounds of baked streetlight radiance map: (minX, minZ, spanX, spanZ) */
  uStreetLightBounds: { value: THREE.Vector4 };
  /** Global intensity multiplier for baked streetlight glow (auto-modulated by nightFactor) */
  uStreetLightStrength: { value: number };
}

export interface ResinMaterialOptions {
  color?: THREE.ColorRepresentation;
  surface?: TextureSurfaceId;
  repeat?: [number, number];
  roughness?: number;
  metalness?: number;
  emissive?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
  vertexColors?: boolean;
  /** World-space micro-grain amplitude (0..0.16, default 0.075 for matte cast resin) */
  resinGrain?: number;
  /** Warm umber base & crevice wash strength (0..0.55, default 0.30) */
  creviceStrength?: number;
  /** Ground-base AO wash elevation threshold in world units */
  baseY?: number;
  /** Dry-brushed warm ivory edge highlight strength (0..0.24, default 0.11) */
  dryBrushStrength?: number;
  /** Warm subsurface rim scatter strength (0..0.55, default 0.16) */
  rimStrength?: number;
  /** Whether rain wetness lowers roughness and adds ripples on upward faces */
  wettable?: boolean;
  /** Whether this material scales its emissive by global uEmissiveBoost (for dusk light-up) */
  nightEmissive?: boolean;
  /** True for ground-level road/sidewalk/plaza ribbons that should catch localized curb streetlamp pools */
  isGroundSurface?: boolean;
  side?: THREE.Side;
  transparent?: boolean;
  opacity?: number;
  flatShading?: boolean;
}

/**
 * Hand-Painted Matte Resin PBR Material Kit.
 * Injects cast-resin micro-tooth, warm umber crevice/base AO washes,
 * dry-brushed warm ivory edge highlights, warm subsurface rim scatter,
 * dynamic rain wetness, and radial anchor spotlight awakening into Three.js MeshStandardMaterial.
 */
export class ResinMaterialKit {
  public readonly textures: TextureAtlas;
  public readonly sharedUniforms: ResinSharedUniforms;
  private readonly emptyStreetLightTex: THREE.DataTexture;

  constructor(textures: TextureAtlas) {
    this.textures = textures;
    // Shared 1x1 black fallback streetlight radiance texture (zero GPU cost when unused)
    const emptyData = new Uint8Array([0, 0, 0, 255]);
    this.emptyStreetLightTex = new THREE.DataTexture(emptyData, 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.emptyStreetLightTex.minFilter = THREE.LinearFilter;
    this.emptyStreetLightTex.magFilter = THREE.LinearFilter;
    this.emptyStreetLightTex.generateMipmaps = false;
    this.emptyStreetLightTex.userData.sharedAsset = true;
    this.emptyStreetLightTex.needsUpdate = true;

    this.sharedUniforms = {
      uRevealCenter: { value: new THREE.Vector3(0, 0, 0) },
      uRevealRadius: { value: 260.0 },
      uRevealSoftness: { value: 12.0 },
      uWetness: { value: 0.0 },
      uNightFactor: { value: 0.8 },
      uEmissiveBoost: { value: 1.0 },
      uTime: { value: 0.0 },
      uRimColor: { value: new THREE.Color('#ffd39b') },
      uRimStrength: { value: 1.0 },
      uCreviceColor: { value: new THREE.Color('#24170f') },
      uHorizonColor: { value: new THREE.Color('#0a152c') },
      uPlinthClipRadius: { value: 999.0 },
      uCelebrationCenter: { value: new THREE.Vector3(0, 0, 0) },
      uCelebrationRadius: { value: -10.0 },
      uCelebrationIntensity: { value: 0.0 },
      uCelebrationColor: { value: new THREE.Color('#ffcb77') },
      uSunDir: { value: new THREE.Vector3(0.45, 0.72, 0.52).normalize() },
      uStreetLightMap: { value: this.emptyStreetLightTex },
      uStreetLightBounds: { value: new THREE.Vector4(-44, -44, 88, 88) },
      uStreetLightStrength: { value: 1.0 },
    };
  }

  public setStreetLightMap(
    texture: THREE.Texture | null,
    bounds?: { minX: number; minZ: number; maxX: number; maxZ: number },
    strength = 1.0
  ): void {
    this.sharedUniforms.uStreetLightMap.value = texture ?? this.emptyStreetLightTex;
    if (bounds) {
      const spanX = Math.max(1e-3, bounds.maxX - bounds.minX);
      const spanZ = Math.max(1e-3, bounds.maxZ - bounds.minZ);
      this.sharedUniforms.uStreetLightBounds.value.set(bounds.minX, bounds.minZ, spanX, spanZ);
    }
    this.sharedUniforms.uStreetLightStrength.value = texture ? strength : 0.0;
  }

  public clearStreetLightMap(): void {
    this.sharedUniforms.uStreetLightMap.value = this.emptyStreetLightTex;
    this.sharedUniforms.uStreetLightStrength.value = 0.0;
  }

  public dispose(): void {
    this.emptyStreetLightTex.dispose();
  }

  public updateSharedUniforms(params: {
    revealCenter?: THREE.Vector3;
    revealRadius?: number;
    revealSoftness?: number;
    wetness?: number;
    nightFactor?: number;
    emissiveBoost?: number;
    time?: number;
    rimColor?: THREE.Color;
    horizonColor?: THREE.Color;
    plinthClipRadius?: number;
    celebrationCenter?: THREE.Vector3;
    celebrationRadius?: number;
    celebrationIntensity?: number;
    celebrationColor?: THREE.Color;
    sunDirection?: THREE.Vector3;
    streetLightMap?: THREE.Texture | null;
    streetLightBounds?: { minX: number; minZ: number; maxX: number; maxZ: number };
    streetLightStrength?: number;
  }): void {
    if (params.revealCenter) this.sharedUniforms.uRevealCenter.value.copy(params.revealCenter);
    if (params.revealRadius !== undefined) this.sharedUniforms.uRevealRadius.value = params.revealRadius;
    if (params.revealSoftness !== undefined) this.sharedUniforms.uRevealSoftness.value = params.revealSoftness;
    if (params.wetness !== undefined) this.sharedUniforms.uWetness.value = params.wetness;
    if (params.nightFactor !== undefined) this.sharedUniforms.uNightFactor.value = params.nightFactor;
    if (params.emissiveBoost !== undefined) this.sharedUniforms.uEmissiveBoost.value = params.emissiveBoost;
    if (params.time !== undefined) this.sharedUniforms.uTime.value = params.time;
    if (params.rimColor) this.sharedUniforms.uRimColor.value.copy(params.rimColor);
    if (params.horizonColor) this.sharedUniforms.uHorizonColor.value.copy(params.horizonColor);
    if (params.plinthClipRadius !== undefined) {
      this.sharedUniforms.uPlinthClipRadius.value = params.plinthClipRadius;
    }
    if (params.celebrationCenter) {
      this.sharedUniforms.uCelebrationCenter.value.copy(params.celebrationCenter);
    }
    if (params.celebrationRadius !== undefined) {
      this.sharedUniforms.uCelebrationRadius.value = params.celebrationRadius;
    }
    if (params.celebrationIntensity !== undefined) {
      this.sharedUniforms.uCelebrationIntensity.value = params.celebrationIntensity;
    }
    if (params.celebrationColor) {
      this.sharedUniforms.uCelebrationColor.value.copy(params.celebrationColor);
    }
    if (params.sunDirection) {
      this.sharedUniforms.uSunDir.value.copy(params.sunDirection).normalize();
    }
    if (params.streetLightMap !== undefined) {
      this.sharedUniforms.uStreetLightMap.value = params.streetLightMap ?? this.emptyStreetLightTex;
    }
    if (params.streetLightBounds) {
      const b = params.streetLightBounds;
      this.sharedUniforms.uStreetLightBounds.value.set(
        b.minX,
        b.minZ,
        Math.max(1e-3, b.maxX - b.minX),
        Math.max(1e-3, b.maxZ - b.minZ)
      );
    }
    if (params.streetLightStrength !== undefined) {
      this.sharedUniforms.uStreetLightStrength.value = params.streetLightStrength;
    }
  }

  public createResinMaterial(
    opts: ResinMaterialOptions = {},
    scope?: DisposableScope
  ): THREE.MeshStandardMaterial {
    const surfaceSet = opts.surface ? this.textures.getSurface(opts.surface) : undefined;
    const grainSet = !surfaceSet ? this.textures.getSurface('resin_grain') : undefined;

    let map = surfaceSet?.map;
    let normalMap = surfaceSet?.normalMap ?? grainSet?.normalMap;
    let roughnessMap = surfaceSet?.roughnessMap;
    let emissiveMap = surfaceSet?.emissiveMap;

    // Clone only when custom UV repeat is requested so shared cached textures stay untouched
    if (opts.repeat && (opts.repeat[0] !== 1 || opts.repeat[1] !== 1)) {
      const cloneRepeat = (tex: THREE.CanvasTexture | undefined): THREE.CanvasTexture | undefined => {
        if (!tex) return undefined;
        const c = tex.clone();
        c.repeat.set(opts.repeat![0], opts.repeat![1]);
        c.needsUpdate = true;
        c.userData.sharedAsset = false;
        scope?.trackTexture(c);
        return c;
      };
      map = cloneRepeat(map);
      normalMap = cloneRepeat(normalMap);
      roughnessMap = cloneRepeat(roughnessMap);
      emissiveMap = cloneRepeat(emissiveMap);
    }

    const matParams: THREE.MeshStandardMaterialParameters = {
      color: opts.color ?? '#ddd4c4',
      normalScale: new THREE.Vector2(surfaceSet ? 0.72 : 0.28, surfaceSet ? 0.72 : 0.28),
      roughness: opts.roughness ?? (surfaceSet ? 0.84 : 0.80),
      metalness: opts.metalness ?? 0.04,
      emissive: opts.emissive ? new THREE.Color(opts.emissive) : new THREE.Color('#000000'),
      emissiveIntensity: opts.emissiveIntensity ?? (emissiveMap ? 1.8 : 0.0),
      vertexColors: opts.vertexColors ?? false,
      side: opts.side ?? THREE.FrontSide,
      transparent: opts.transparent ?? false,
      opacity: opts.opacity ?? 1.0,
      flatShading: opts.flatShading ?? false,
    };
    if (map) matParams.map = map;
    if (normalMap) matParams.normalMap = normalMap;
    if (roughnessMap) matParams.roughnessMap = roughnessMap;
    if (emissiveMap) matParams.emissiveMap = emissiveMap;

    const mat = new THREE.MeshStandardMaterial(matParams);

    this.injectResinShader(mat, {
      resinGrain: opts.resinGrain ?? 0.075,
      creviceStrength: opts.creviceStrength ?? 0.30,
      baseY: opts.baseY ?? 0.0,
      dryBrushStrength: opts.dryBrushStrength ?? 0.11,
      rimStrength: opts.rimStrength ?? 0.18,
      wettable: opts.wettable ?? true,
      nightEmissive: opts.nightEmissive ?? Boolean(opts.emissive || emissiveMap),
      isGroundSurface: opts.isGroundSurface ?? false,
    });

    scope?.trackMaterial(mat);
    return mat;
  }

  public createSurfaceMaterial(
    surface: TextureSurfaceId,
    opts: Partial<ResinMaterialOptions> = {},
    scope?: DisposableScope
  ): THREE.MeshStandardMaterial {
    return this.createResinMaterial({ ...opts, surface }, scope);
  }

  public createWindowMaterial(
    style: 'colonial' | 'deco' | 'modern',
    tint: THREE.ColorRepresentation = '#ffffff',
    emissiveIntensity = 1.65,
    scope?: DisposableScope
  ): THREE.MeshStandardMaterial {
    const maps = this.textures.getWindowMaps(style);
    const mat = new THREE.MeshStandardMaterial({
      color: tint,
      map: maps.map,
      roughnessMap: maps.roughnessMap,
      roughness: style === 'modern' ? 0.28 : 0.38,
      metalness: style === 'modern' ? 0.42 : 0.14,
      emissive: new THREE.Color('#ffebc8'),
      emissiveMap: maps.emissiveMap,
      emissiveIntensity,
    });
    this.injectResinShader(mat, {
      resinGrain: 0.02,
      creviceStrength: 0.20,
      baseY: 0.0,
      dryBrushStrength: 0.04,
      rimStrength: 0.08,
      wettable: false,
      nightEmissive: true,
      isWindow: true,
      isFoliage: false,
    });
    scope?.trackMaterial(mat);
    return mat;
  }

  public createEmissiveMaterial(
    color: THREE.ColorRepresentation,
    intensity = 2.6,
    scope?: DisposableScope,
    nightReactive = true
  ): THREE.MeshStandardMaterial {
    const c = new THREE.Color(color);
    const mat = new THREE.MeshStandardMaterial({
      color: c.clone().multiplyScalar(0.35),
      emissive: c,
      emissiveIntensity: intensity,
      roughness: 0.32,
      metalness: 0.05,
    });
    this.injectResinShader(mat, {
      resinGrain: 0.01,
      creviceStrength: 0.0,
      baseY: 0.0,
      dryBrushStrength: 0.0,
      rimStrength: 0.0,
      wettable: false,
      nightEmissive: nightReactive,
    });
    scope?.trackMaterial(mat);
    return mat;
  }

  public createBrassMaterial(scope?: DisposableScope): THREE.MeshStandardMaterial {
    return this.createResinMaterial(
      {
        surface: 'brushed_brass',
        color: '#e5bc73',
        roughness: 0.32,
        metalness: 0.86,
        resinGrain: 0.02,
        creviceStrength: 0.22,
        dryBrushStrength: 0.14,
        rimStrength: 0.18,
        wettable: false,
      },
      scope
    );
  }

  public createWalnutMaterial(scope?: DisposableScope): THREE.MeshStandardMaterial {
    return this.createResinMaterial(
      {
        surface: 'walnut_wood',
        color: '#8e684c',
        roughness: 0.48,
        metalness: 0.06,
        resinGrain: 0.03,
        creviceStrength: 0.18,
        dryBrushStrength: 0.06,
        rimStrength: 0.10,
        wettable: false,
      },
      scope
    );
  }

  public createFoliageMaterial(
    color: THREE.ColorRepresentation = '#557347',
    scope?: DisposableScope
  ): THREE.MeshStandardMaterial {
    const grainSet = this.textures.getSurface('resin_grain');
    const mat = new THREE.MeshStandardMaterial({
      color,
      normalMap: grainSet.normalMap,
      normalScale: new THREE.Vector2(0.24, 0.24),
      roughness: 0.88,
      metalness: 0.0,
      vertexColors: true,
    });
    this.injectResinShader(mat, {
      resinGrain: 0.09,
      creviceStrength: 0.30,
      baseY: 0.0,
      dryBrushStrength: 0.06,
      rimStrength: 0.38,
      wettable: true,
      nightEmissive: false,
      isWindow: false,
      isFoliage: true,
    });
    scope?.trackMaterial(mat);
    return mat;
  }

  public createContactAOMaterial(
    opacity = 0.62,
    scope?: DisposableScope
  ): THREE.MeshBasicMaterial {
    const mat = new THREE.MeshBasicMaterial({
      map: this.textures.getContactAOTexture(),
      transparent: true,
      opacity,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    scope?.trackMaterial(mat);
    return mat;
  }

  public createLightPoolMaterial(
    color: THREE.ColorRepresentation = '#ffc875',
    opacity = 0.34,
    scope?: DisposableScope
  ): THREE.MeshBasicMaterial {
    const mat = new THREE.MeshBasicMaterial({
      color,
      map: this.textures.getLightPoolTexture(),
      transparent: true,
      opacity: Math.min(0.46, opacity * 0.72),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    scope?.trackMaterial(mat);
    return mat;
  }

  private injectResinShader(
    mat: THREE.MeshStandardMaterial,
    cfg: {
      resinGrain: number;
      creviceStrength: number;
      baseY: number;
      dryBrushStrength: number;
      rimStrength: number;
      wettable: boolean;
      nightEmissive: boolean;
      isWindow?: boolean;
      isFoliage?: boolean;
      isGroundSurface?: boolean;
    }
  ): void {
    const shared = this.sharedUniforms;
    const isWindow = Boolean(cfg.isWindow);
    const isFoliage = Boolean(cfg.isFoliage);
    const isGroundSurface = Boolean(cfg.isGroundSurface);
    const cacheKey = `resin_v4_${cfg.wettable ? 1 : 0}_${cfg.nightEmissive ? 1 : 0}_${isWindow ? 1 : 0}_${isFoliage ? 1 : 0}_${isGroundSurface ? 1 : 0}`;
    mat.customProgramCacheKey = () => cacheKey;

    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uRevealCenter = shared.uRevealCenter;
      shader.uniforms.uRevealRadius = shared.uRevealRadius;
      shader.uniforms.uRevealSoftness = shared.uRevealSoftness;
      shader.uniforms.uWetness = shared.uWetness;
      shader.uniforms.uNightFactor = shared.uNightFactor;
      shader.uniforms.uEmissiveBoost = shared.uEmissiveBoost;
      shader.uniforms.uTime = shared.uTime;
      shader.uniforms.uRimColor = shared.uRimColor;
      shader.uniforms.uRimStrength = shared.uRimStrength;
      shader.uniforms.uCreviceColor = shared.uCreviceColor;
      shader.uniforms.uHorizonColor = shared.uHorizonColor;
      shader.uniforms.uCelebrationCenter = shared.uCelebrationCenter;
      shader.uniforms.uCelebrationRadius = shared.uCelebrationRadius;
      shader.uniforms.uCelebrationIntensity = shared.uCelebrationIntensity;
      shader.uniforms.uCelebrationColor = shared.uCelebrationColor;
      shader.uniforms.uSunDir = shared.uSunDir;
      shader.uniforms.uStreetLightMap = shared.uStreetLightMap;
      shader.uniforms.uStreetLightBounds = shared.uStreetLightBounds;
      shader.uniforms.uStreetLightStrength = shared.uStreetLightStrength;

      shader.uniforms.uMatResinGrain = { value: cfg.resinGrain };
      shader.uniforms.uMatCrevice = { value: cfg.creviceStrength };
      shader.uniforms.uMatBaseY = { value: cfg.baseY };
      shader.uniforms.uMatDryBrush = { value: cfg.dryBrushStrength };
      shader.uniforms.uMatRim = { value: cfg.rimStrength };
      shader.uniforms.uMatWettable = { value: cfg.wettable ? 1.0 : 0.0 };
      shader.uniforms.uMatNightEmissive = { value: cfg.nightEmissive ? 1.0 : 0.0 };
      shader.uniforms.uMatIsWindow = { value: isWindow ? 1.0 : 0.0 };
      shader.uniforms.uMatIsFoliage = { value: isFoliage ? 1.0 : 0.0 };
      shader.uniforms.uMatIsGround = { value: isGroundSurface ? 1.0 : 0.0 };

      // Vertex shader: pass world position and world normal for triplanar grain, base AO & dry-brush
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vResinWorldPos;
          varying vec3 vResinWorldNormal;`
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
          vec4 resinWp = vec4( transformed, 1.0 );
          #ifdef USE_INSTANCING
            resinWp = instanceMatrix * resinWp;
          #endif
          resinWp = modelMatrix * resinWp;
          vResinWorldPos = resinWp.xyz;
          vec3 resinWn = objectNormal;
          #ifdef USE_INSTANCING
            resinWn = mat3( instanceMatrix ) * resinWn;
          #endif
          vResinWorldNormal = normalize( mat3( modelMatrix ) * resinWn );`
        );

      // Fragment shader: uniforms + lightweight 3D hash grain
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vResinWorldPos;
          varying vec3 vResinWorldNormal;
          uniform vec3 uRevealCenter;
          uniform float uRevealRadius;
          uniform float uRevealSoftness;
          uniform float uWetness;
          uniform float uNightFactor;
          uniform float uEmissiveBoost;
          uniform float uTime;
          uniform vec3 uRimColor;
          uniform float uRimStrength;
          uniform vec3 uCreviceColor;
          uniform vec3 uHorizonColor;
          uniform vec3 uCelebrationCenter;
          uniform float uCelebrationRadius;
          uniform float uCelebrationIntensity;
          uniform vec3 uCelebrationColor;
          uniform vec3 uSunDir;
          uniform sampler2D uStreetLightMap;
          uniform vec4 uStreetLightBounds;
          uniform float uStreetLightStrength;
          uniform float uMatResinGrain;
          uniform float uMatCrevice;
          uniform float uMatBaseY;
          uniform float uMatDryBrush;
          uniform float uMatRim;
          uniform float uMatWettable;
          uniform float uMatNightEmissive;
          uniform float uMatIsWindow;
          uniform float uMatIsFoliage;
          uniform float uMatIsGround;

          float resinHash3(vec3 p) {
            p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.23));
            p *= 17.0;
            return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
          }
          float resinMicroNoise(vec3 p) {
            vec3 i = floor(p);
            vec3 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            float n000 = resinHash3(i);
            float n100 = resinHash3(i + vec3(1.0, 0.0, 0.0));
            float n010 = resinHash3(i + vec3(0.0, 1.0, 0.0));
            float n110 = resinHash3(i + vec3(1.0, 1.0, 0.0));
            float n001 = resinHash3(i + vec3(0.0, 0.0, 1.0));
            float n101 = resinHash3(i + vec3(1.0, 0.0, 1.0));
            float n011 = resinHash3(i + vec3(0.0, 1.0, 1.0));
            float n111 = resinHash3(i + vec3(1.0, 1.0, 1.0));
            return mix(
              mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
              mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
              f.z
            );
          }`
        )
        // Albedo hand-painted resin wash + anti-plastic low-freq weathering + dry-brushed bevels
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          vec3 wnResin = normalize(vResinWorldNormal);
          float resinGrainVal = resinMicroNoise(vResinWorldPos * 14.0);
          float weatherBlotch = resinMicroNoise(vResinWorldPos * 0.45);
          float rainStreak = resinMicroNoise(vec3(vResinWorldPos.x * 2.4, vResinWorldPos.y * 0.38, vResinWorldPos.z * 2.4));
          diffuseColor.rgb *= (1.0 + (resinGrainVal - 0.5) * uMatResinGrain * 1.45);
          // Break uniform plastic sheen with subtle low-frequency architectural weathering
          float wallMask = (1.0 - abs(wnResin.y)) * smoothstep(0.015, 0.04, uMatResinGrain);
          diffuseColor.rgb *= (0.93 + weatherBlotch * 0.14 - (1.0 - rainStreak) * wallMask * 0.06);

          // Recessed shadow reveal on window panes near cell borders
          if (uMatIsWindow > 0.5) {
            vec3 paneLocal = fract(vResinWorldPos * 2.2);
            float topReveal = smoothstep(0.0, 0.22, 1.0 - paneLocal.y);
            diffuseColor.rgb *= (0.76 + 0.24 * topReveal);
          }

          // Warm umber crevice & ground-base wash (slightly lighter in bright sunlight so white marble stays crisp!)
          float baseHeight = max(0.0, vResinWorldPos.y - uMatBaseY);
          float baseWash = 1.0 - smoothstep(0.0, 0.65, baseHeight);
          float underWash = clamp(-wnResin.y * 0.5 + 0.15, 0.0, 0.5);
          float washDayScale = mix(0.84, 1.0, smoothstep(0.22, 0.72, uNightFactor));
          float washMask = clamp((baseWash * 0.85 + underWash * 0.5) * uMatCrevice * washDayScale, 0.0, 0.55);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * uCreviceColor * 2.2, washMask);

          // Dry-brushed warm chalk edge highlight on sharp ridges / cornices
          float curv = clamp(length(fwidth(wnResin)) * 1.65, 0.0, 1.0);
          float upwardEdge = smoothstep(0.05, 0.85, wnResin.y + 0.35);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0, 0.955, 0.865), curv * upwardEdge * uMatDryBrush);

          // Dynamic rain wetness darkens upward porous surfaces gently
          float wetMask = uWetness * uMatWettable * smoothstep(0.45, 0.82, wnResin.y);
          diffuseColor.rgb *= (1.0 - wetMask * 0.22);`
        )
        // Restrained rain roughness floor (0.36 instead of fake mirror 0.13) + resin tooth
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          float wetRoughMask = uWetness * uMatWettable * smoothstep(0.45, 0.82, normalize(vResinWorldNormal).y);
          float puddlePatch = resinMicroNoise(vResinWorldPos * 0.55);
          float wetAmount = wetRoughMask * smoothstep(0.38, 0.78, puddlePatch);
          roughnessFactor = mix(roughnessFactor, 0.36, wetAmount * 0.82);
          float blotchRough = (resinMicroNoise(vResinWorldPos * 0.45) - 0.5) * 0.10;
          roughnessFactor = clamp(roughnessFactor + blotchRough + (resinMicroNoise(vResinWorldPos * 18.0) - 0.5) * uMatResinGrain * 0.85, 0.16, 0.98);`
        )
        // Dusk sequential emissive modulation (windows cleanly OFF in daylight, lamps/neon muted by day & full at twilight/night!)
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          if (uMatNightEmissive > 0.5) {
            float dayMute = uMatIsWindow > 0.5
              ? smoothstep(0.22, 0.68, uNightFactor)
              : mix(0.06, 1.0, smoothstep(0.18, 0.56, uNightFactor));
            totalEmissiveRadiance *= uEmissiveBoost * dayMute;
          }`
        )
        // Per-pane window Fresnel sky reflection, foliage backlit transmission, rim & reveal
        .replace(
          '#include <dithering_fragment>',
          `vec3 viewDirW = normalize(cameraPosition - vResinWorldPos);
          vec3 wnFinal = normalize(vResinWorldNormal);

          // Per-pane hash normal tilt (+/- 0.045) + crisp Fresnel sky reflection on window facades
          if (uMatIsWindow > 0.5) {
            vec3 paneCell = floor(vResinWorldPos * 2.2);
            float hA = resinHash3(paneCell) - 0.5;
            float hB = resinHash3(paneCell + vec3(7.3, 3.1, 11.7)) - 0.5;
            vec3 paneN = normalize(wnFinal + vec3(hA, hB * 0.7, -hA) * 0.09);
            float glassFresnel = pow(1.0 - max(dot(paneN, viewDirW), 0.0), 3.6);
            float winNightW = smoothstep(0.22, 0.72, uNightFactor);
            vec3 daySkyTint = mix(uHorizonColor * 0.68 + vec3(0.06, 0.14, 0.26), uRimColor * 0.22 + uHorizonColor * 0.62, 0.30 + hA * 0.25);
            vec3 nightSkyTint = mix(uHorizonColor * 1.45 + vec3(0.05, 0.08, 0.14), uRimColor * 0.38 + uHorizonColor * 0.85, 0.35 + hA * 0.3);
            vec3 skyTint = mix(daySkyTint, nightSkyTint, winNightW);
            gl_FragColor.rgb += skyTint * glassFresnel * (0.28 + 0.24 * (1.0 - uNightFactor));
          }

          // Subtle backlit warm sun transmission on organic resin foliage
          if (uMatIsFoliage > 0.5) {
            vec3 sDir = normalize(uSunDir);
            float backTrans = pow(max(0.0, -dot(wnFinal, sDir)), 2.0) * max(0.0, dot(viewDirW, -sDir) * 0.5 + 0.5);
            gl_FragColor.rgb += uRimColor * backTrans * (0.14 + 0.24 * (1.0 - uNightFactor));
          }

          float rimF = pow(1.0 - max(dot(wnFinal, viewDirW), 0.0), 3.0);
          gl_FragColor.rgb += uRimColor * rimF * uMatRim * uRimStrength * (0.18 + 0.34 * (1.0 - uNightFactor * 0.45));

          // Baked 2D top-down Streetlight Radiance Map — crisp ground-level pools at dusk/night, OFF in daylight!
          vec2 slUv = (vResinWorldPos.xz - uStreetLightBounds.xy) / max(uStreetLightBounds.zw, vec2(0.001));
          if (slUv.x > 0.002 && slUv.x < 0.998 && slUv.y > 0.002 && slUv.y < 0.998) {
            vec3 slRaw = texture2D(uStreetLightMap, slUv).rgb;
            float slNight = smoothstep(0.24, 0.72, uNightFactor) * uEmissiveBoost * uStreetLightStrength;
            if (uMatIsGround > 0.5) {
              // Crisp localized curb streetlamp pools on dark asphalt roads, sidewalks & plazas (capped safely below butter-yellow!)
              vec3 slPool = slRaw * slNight * 2.8;
              slPool = slPool / (1.0 + slPool * 2.6);
              gl_FragColor.rgb += (diffuseColor.rgb * 0.85 + vec3(0.24, 0.20, 0.14)) * slPool;
            } else if (uMatIsFoliage > 0.5) {
              // Whisper of warm bounce on lower canopy undersides only (never glowing treetops!)
              float canopyFade = exp(-max(vResinWorldPos.y - uMatBaseY - 0.15, 0.0) * 0.90);
              float underTerm = clamp(0.55 - 0.45 * wnFinal.y, 0.0, 0.85);
              vec3 slLeaf = slRaw * slNight * canopyFade * underTerm * 0.36;
              slLeaf = slLeaf / (1.0 + slLeaf * 2.4);
              gl_FragColor.rgb += (diffuseColor.rgb * 0.80 + vec3(0.02)) * slLeaf;
            } else {
              // Strict upward-roof block + tight vertical height decay so building roofs NEVER glow yellow!
              float streetUpBlock = 1.0 - smoothstep(0.45, 0.80, abs(wnFinal.y)) * 0.94;
              float streetHeightFade = exp(-max(vResinWorldPos.y - uMatBaseY - 0.12, 0.0) * 1.15);
              vec3 slWall = slRaw * slNight * streetUpBlock * streetHeightFade * 0.60;
              slWall = slWall / (1.0 + slWall * 2.5);
              gl_FragColor.rgb += (diffuseColor.rgb * 0.90 + vec3(0.04, 0.032, 0.022)) * slWall;
            }
          }

          // Subtle America 250 radial rim shimmer (active ONLY on Macro US Atlas; zero additive roof/ground wash!)
          if (uCelebrationIntensity > 0.005) {
            float cDist = length(vResinWorldPos.xz - uCelebrationCenter.xz);
            float cRing = exp(-pow((cDist - uCelebrationRadius) * 0.45, 2.0));
            float cRim = pow(1.0 - max(dot(wnFinal, viewDirW), 0.0), 2.2);
            gl_FragColor.rgb += uCelebrationColor * cRing * uCelebrationIntensity * (0.08 + 0.24 * cRim);
          }

          // Radial anchor spotlight awakening during opening prelude (airy sky haze by day — zero dark reveal void!)
          if (uRevealRadius < 180.0) {
            float rDist = length(vResinWorldPos.xz - uRevealCenter.xz);
            float revealMask = 1.0 - smoothstep(max(0.0, uRevealRadius - uRevealSoftness), uRevealRadius + 0.5, rDist);
            float warmEdge = smoothstep(max(0.0, uRevealRadius - uRevealSoftness), uRevealRadius - uRevealSoftness * 0.35, rDist) * revealMask;
            float revNight = smoothstep(0.22, 0.72, uNightFactor);
            vec3 voidCol = uHorizonColor * mix(0.96, 0.55, revNight);
            gl_FragColor.rgb = mix(voidCol, gl_FragColor.rgb + vec3(0.22, 0.13, 0.04) * warmEdge * mix(0.35, 1.0, revNight), revealMask);
          }
          #include <dithering_fragment>`
        );
    };
  }
}
