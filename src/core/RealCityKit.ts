import * as THREE from 'three';
import type { DisposableScope } from './DisposableScope';
import type { SceneKits, EraTransitionPhase } from './contracts';
import type { CityFacadeArchetype } from './TextureAtlas';

// ============================================================================
// 1. Real-World OpenStreetMap (OSM) Data Contracts
//    Matches src/data/osm/{nyc,dc,western,canaveral}RealWorld.ts 100%!
// ============================================================================

export type RealBuildingKind = CityFacadeArchetype;

export interface RealFootprint {
  cx: number;
  cz: number;
  w: number;
  d: number;
  rot: number;
  h: number;
  levels: number;
  /** Historical era (0..4) when this building first appears */
  minEra: number;
  kind: RealBuildingKind;
  name?: string;
  /** Optional historical era (> minEra) when this building is demolished / replaced */
  maxEra?: number;
  /** Optional explicit albedo tint override (hex string) */
  tintHex?: string;
}

export type RealRoadKind = 'highway' | 'avenue' | 'street' | 'promenade' | 'rail';

export interface RealRoadSegment {
  pts: Array<[number, number]>;
  width: number;
  kind: RealRoadKind;
  minEra: number;
  maxEra?: number;
  name?: string;
}

export type RealPolygonKind = 'water' | 'park' | 'plaza' | 'pier' | 'land';

export interface RealPolygon {
  pts: Array<[number, number]>;
  kind: RealPolygonKind;
  minEra?: number;
  maxEra?: number;
  name?: string;
}

export interface ExcludeZone {
  x: number;
  z: number;
  radius: number;
}

export interface WorldBounds2D {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

export interface StreetlightPoint {
  x: number;
  z: number;
  /** Influence radius in diorama units (default ~4.8) */
  radius?: number;
  /** Radiance intensity weight (default ~0.85) */
  intensity?: number;
  /** Warm tungsten, sodium, or neon hue (default '#ffbd62') */
  color?: THREE.ColorRepresentation;
  /** Optional era index when this lamp turns on (default 0) */
  minEra?: number;
}

// ============================================================================
// 2. Deterministic Lightweight PRNG & Geometry Utilities
// ============================================================================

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

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / Math.max(1e-6, e1 - e0));
  return t * t * (3 - 2 * t);
}

function isInExcludeZone(x: number, z: number, zones?: ExcludeZone[]): boolean {
  if (!zones || zones.length === 0) return false;
  for (let i = 0; i < zones.length; i++) {
    const z0 = zones[i];
    const dx = x - z0.x;
    const dz = z - z0.z;
    if (dx * dx + dz * dz < z0.radius * z0.radius) return true;
  }
  return false;
}

function pointInPolygonXZ(x: number, z: number, pts: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0];
    const zi = pts[i][1];
    const xj = pts[j][0];
    const zj = pts[j][1];
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Merges an array of indexed or non-indexed BufferGeometries (position, normal, uv)
 * into a single lean BufferGeometry for minimal draw calls.
 */
function mergeSimpleGeometries(geos: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (geos.length === 0) return null;
  let totalVerts = 0;
  let totalIndices = 0;
  for (const g of geos) {
    totalVerts += g.attributes.position.count;
    totalIndices += g.index ? g.index.count : g.attributes.position.count;
  }
  if (totalVerts === 0 || totalIndices === 0) return null;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices = new Uint32Array(totalIndices);

  let vOff = 0;
  let iOff = 0;
  for (const g of geos) {
    const pos = g.attributes.position;
    let norm = g.attributes.normal;
    if (!norm) {
      g.computeVertexNormals();
      norm = g.attributes.normal;
    }
    const uv = g.attributes.uv;
    const count = pos.count;

    for (let k = 0; k < count; k++) {
      const dst3 = (vOff + k) * 3;
      positions[dst3] = pos.getX(k);
      positions[dst3 + 1] = pos.getY(k);
      positions[dst3 + 2] = pos.getZ(k);
      normals[dst3] = norm.getX(k);
      normals[dst3 + 1] = norm.getY(k);
      normals[dst3 + 2] = norm.getZ(k);
      const dst2 = (vOff + k) * 2;
      uvs[dst2] = uv ? uv.getX(k) : 0;
      uvs[dst2 + 1] = uv ? uv.getY(k) : 0;
    }

    if (g.index) {
      const idxArr = g.index.array;
      for (let k = 0; k < idxArr.length; k++) {
        indices[iOff++] = idxArr[k] + vOff;
      }
    } else {
      for (let k = 0; k < count; k++) {
        indices[iOff++] = vOff + k;
      }
    }
    vOff += count;
    g.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  out.setIndex(new THREE.BufferAttribute(indices, 1));
  return out;
}

// ============================================================================
// 3. Archetype Architectural Palettes & Facade Material Factory
// ============================================================================

const ARCHETYPE_PALETTES: Record<RealBuildingKind, string[]> = {
  historic_brick: ['#b8644c', '#a85742', '#c47658', '#964c3a', '#ba6f55'],
  brownstone: ['#8a5f48', '#78503c', '#9c6e54', '#6b4738', '#8f654e'],
  beaux_arts: ['#d6cab4', '#cbc0aa', '#dfd5c2', '#c4b69e', '#d2c8b6'],
  art_deco: ['#cfc0a2', '#bfb094', '#d8cab0', '#b2a68d', '#c7baa0'],
  modern_glass: ['#56728f', '#4b6582', '#647f9c', '#455c74', '#6e8499', '#526b7c'],
  warehouse: ['#9c5a44', '#8b513e', '#765c4f', '#a6684f', '#6b5348'],
  civic: ['#ddd6c8', '#d2cab9', '#e3ddd0', '#cbc2b0', '#d8d0c1'],
  pier_shed: ['#828a92', '#737d85', '#8c8376', '#69747c', '#7d868c'],
};

const ARCHETYPE_CORNICE_COLORS: Record<RealBuildingKind, string> = {
  historic_brick: '#766b5e',
  brownstone: '#48342a',
  beaux_arts: '#8e8679',
  art_deco: '#7d705a',
  modern_glass: '#2c3846',
  warehouse: '#433027',
  civic: '#948d82',
  pier_shed: '#454d54',
};

const ARCHETYPE_BAY_DIMS: Record<RealBuildingKind, [number, number]> = {
  // [horizontal bay width, vertical story height] in diorama units
  historic_brick: [1.35, 0.72],
  brownstone: [1.25, 0.74],
  beaux_arts: [1.65, 0.84],
  art_deco: [1.55, 0.76],
  modern_glass: [1.75, 0.74],
  warehouse: [1.80, 0.85],
  civic: [1.85, 0.90],
  pier_shed: [1.95, 0.95],
};

/**
 * Builds an ultra-fast instanced architectural facade material that:
 * 1. Computes unstretched physical world-proportioned UVs from per-instance `aBldgMeta` (w, h, d, seed)
 * 2. Maps ground floor to shopfront/lobby band & upper floors seamlessly across stories
 * 3. Renders dark tar-and-gravel roof membrane on upward roof faces (ZERO glowing roofs!)
 * 4. Injects per-pane glass reflection, resin crevice/dry-brush tooth, dusk emissive boost,
 *    and the 2D baked Streetlight Radiance Map (`uStreetLightMap`)!
 */
function createDistrictFacadeMaterial(
  archetype: RealBuildingKind,
  kits: SceneKits,
  emissiveIntensity: number,
  scope: DisposableScope
): THREE.MeshStandardMaterial {
  const facadeSet = kits.textures.getDistrictFacadeMaps(archetype);
  const roofSet = kits.textures.getRoofTexture();
  const shared = kits.materials.sharedUniforms;
  const [bayW, storyH] = ARCHETYPE_BAY_DIMS[archetype];
  const isGlassy = archetype === 'modern_glass' || archetype === 'art_deco';

  const mat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    map: facadeSet.map,
    normalMap: facadeSet.normalMap,
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughnessMap: facadeSet.roughnessMap,
    roughness: archetype === 'modern_glass' ? 0.34 : 0.82,
    metalness: archetype === 'modern_glass' ? 0.38 : archetype === 'art_deco' ? 0.14 : 0.04,
    emissive: new THREE.Color('#ffebc4'),
    emissiveMap: facadeSet.emissiveMap,
    emissiveIntensity,
  });

  mat.customProgramCacheKey = () => `real_city_facade_v1_${archetype}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRoofMap = { value: roofSet.map };
    shader.uniforms.uBayScale = { value: new THREE.Vector2(bayW, storyH) };
    shader.uniforms.uIsGlassy = { value: isGlassy ? 1.0 : 0.0 };

    shader.uniforms.uRevealCenter = shared.uRevealCenter;
    shader.uniforms.uRevealRadius = shared.uRevealRadius;
    shader.uniforms.uRevealSoftness = shared.uRevealSoftness;
    shader.uniforms.uWetness = shared.uWetness;
    shader.uniforms.uNightFactor = shared.uNightFactor;
    shader.uniforms.uEmissiveBoost = shared.uEmissiveBoost;
    shader.uniforms.uRimColor = shared.uRimColor;
    shader.uniforms.uCreviceColor = shared.uCreviceColor;
    shader.uniforms.uHorizonColor = shared.uHorizonColor;
    shader.uniforms.uCelebrationCenter = shared.uCelebrationCenter;
    shader.uniforms.uCelebrationRadius = shared.uCelebrationRadius;
    shader.uniforms.uCelebrationIntensity = shared.uCelebrationIntensity;
    shader.uniforms.uCelebrationColor = shared.uCelebrationColor;
    shader.uniforms.uStreetLightMap = shared.uStreetLightMap;
    shader.uniforms.uStreetLightBounds = shared.uStreetLightBounds;
    shader.uniforms.uStreetLightStrength = shared.uStreetLightStrength;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec4 aBldgMeta;
        varying vec3 vCityWorldPos;
        varying vec3 vCityWorldNorm;
        varying vec3 vCityLocalPos;
        varying vec3 vCityLocalNorm;
        varying vec4 vBldgMeta;`
      )
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        vCityLocalPos = position;
        vCityLocalNorm = normal;
        vBldgMeta = aBldgMeta;
        // Compute physical unstretched wall UV right in vertex shader for crisp mipmapped sampling!
        float horizSpan = abs(normal.x) > 0.5 ? aBldgMeta.z : aBldgMeta.x;
        float horizCoord = abs(normal.x) > 0.5 ? (position.z + 0.5) : (position.x + 0.5);
        float wallU = horizCoord * max(0.6, horizSpan / ${bayW.toFixed(3)}) + aBldgMeta.w * 4.37;
        float wallV = position.y * aBldgMeta.y;
        #ifdef USE_MAP
          vMapUv = vec2(wallU, wallV);
        #endif
        #ifdef USE_NORMALMAP
          vNormalMapUv = vec2(wallU, wallV);
        #endif
        #ifdef USE_ROUGHNESSMAP
          vRoughnessMapUv = vec2(wallU, wallV);
        #endif
        #ifdef USE_EMISSIVEMAP
          vEmissiveMapUv = vec2(wallU, wallV);
        #endif`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 cwp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          cwp = instanceMatrix * cwp;
        #endif
        cwp = modelMatrix * cwp;
        vCityWorldPos = cwp.xyz;
        vec3 cwn = objectNormal;
        #ifdef USE_INSTANCING
          cwn = mat3(instanceMatrix) * cwn;
        #endif
        vCityWorldNorm = normalize(mat3(modelMatrix) * cwn);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uRoofMap;
        uniform vec2 uBayScale;
        uniform float uIsGlassy;
        uniform vec3 uRevealCenter;
        uniform float uRevealRadius;
        uniform float uRevealSoftness;
        uniform float uWetness;
        uniform float uNightFactor;
        uniform float uEmissiveBoost;
        uniform vec3 uRimColor;
        uniform vec3 uCreviceColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uCelebrationCenter;
        uniform float uCelebrationRadius;
        uniform float uCelebrationIntensity;
        uniform vec3 uCelebrationColor;
        uniform sampler2D uStreetLightMap;
        uniform vec4 uStreetLightBounds;
        uniform float uStreetLightStrength;
        varying vec3 vCityWorldPos;
        varying vec3 vCityWorldNorm;
        varying vec3 vCityLocalPos;
        varying vec3 vCityLocalNorm;
        varying vec4 vBldgMeta;

        float cityHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }

        // Maps physical wall coordinate (wallU, metersY) -> facade sheet UV
        // Bottom ground-floor band [0.0..0.125] -> storefront/lobby; upper stories ping-pong seamlessly in [0.132..0.984]
        // (Continuous triangle-wave vertical wrap avoids dFdx/dFdy mipmap seam artifacts on tall towers!)
        vec2 computeFacadeUv(vec2 rawUv, float totalH, float seed) {
          float gfH = min(0.76, totalH * 0.34);
          float vOut;
          if (rawUv.y < gfH) {
            vOut = clamp(rawUv.y / max(gfH, 0.05), 0.02, 0.98) * 0.120;
          } else {
            float upperM = rawUv.y - gfH;
            float storyCoord = upperM / max(uBayScale.y * 7.0, 0.5) + seed * 0.71;
            float tri = 1.0 - abs(fract(storyCoord * 0.5) * 2.0 - 1.0);
            vOut = 0.134 + tri * 0.848;
          }
          return vec2(rawUv.x * 0.25, vOut);
        }`
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          if (vCityLocalNorm.y > 0.5) {
            // Photorealistic slate/gravel/concrete roof cap blended smoothly by uNightFactor (crisp sunlit roofs by day, dark slate by night!)
            vec2 roofUv = (vCityLocalPos.xz + 0.5) * max(vec2(1.0), vBldgMeta.xz * 0.45);
            vec4 roofTex = texture2D(uRoofMap, roofUv);
            vec3 dayRoof = mix(vec3(0.22, 0.23, 0.26), roofTex.rgb * vec3(0.74, 0.72, 0.70), 0.78);
            vec3 nightRoof = mix(vec3(0.025, 0.029, 0.038), roofTex.rgb * vec3(0.30, 0.33, 0.40), 0.72);
            float roofNightMix = smoothstep(0.22, 0.72, uNightFactor);
            diffuseColor.rgb = mix(dayRoof, nightRoof, roofNightMix);
          } else {
            vec2 fUv = computeFacadeUv(vMapUv, vBldgMeta.y, vBldgMeta.w);
            vec4 sampledDiffuseColor = texture2D(map, fUv);
            // Preserve crisp facade architectural contrast in both daylight & night without crushing brick/limestone/glass
            diffuseColor.rgb = mix(sampledDiffuseColor.rgb, sampledDiffuseColor.rgb * diffuseColor.rgb * 1.48, 0.62);
          }
        #endif`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#ifdef USE_NORMALMAP_TANGENTSPACE
          if (vCityLocalNorm.y <= 0.5) {
            vec2 nUv = computeFacadeUv(vNormalMapUv, vBldgMeta.y, vBldgMeta.w);
            vec3 mapN = texture2D(normalMap, nUv).xyz * 2.0 - 1.0;
            mapN.xy *= normalScale;
            normal = normalize(tbn * mapN);
          }
        #endif`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Per-building subtle weathering blotch + ground-base crevice wash + cornice shadow
        float bHeight = max(0.0, vCityLocalPos.y * vBldgMeta.y);
        float baseAo = 1.0 - smoothstep(0.0, 0.62, bHeight);
        float topParapetAo = smoothstep(vBldgMeta.y - 0.22, vBldgMeta.y, bHeight) * (1.0 - step(0.5, vCityLocalNorm.y));
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * uCreviceColor * 2.1, baseAo * 0.34);
        diffuseColor.rgb *= (1.0 - topParapetAo * 0.22);
        // Slightly darken flat roof interiors inside parapet for aerial depth
        if (vCityLocalNorm.y > 0.5) {
          float roofEdge = max(abs(vCityLocalPos.x), abs(vCityLocalPos.z));
          float parapetShade = smoothstep(0.36, 0.50, roofEdge);
          diffuseColor.rgb *= mix(0.86, 1.12, parapetShade);
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness;
        #ifdef USE_ROUGHNESSMAP
          if (vCityLocalNorm.y > 0.5) {
            roughnessFactor = 0.92;
          } else {
            vec2 rUv = computeFacadeUv(vRoughnessMapUv, vBldgMeta.y, vBldgMeta.w);
            roughnessFactor *= texture2D(roughnessMap, rUv).g;
          }
        #endif`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#ifdef USE_EMISSIVEMAP
          if (vCityLocalNorm.y > 0.5) {
            totalEmissiveRadiance = vec3(0.0);
          } else {
            vec2 eUv = computeFacadeUv(vEmissiveMapUv, vBldgMeta.y, vBldgMeta.w);
            vec4 emissiveColor = texture2D(emissiveMap, eUv);
            // Crisp shimmering clustered office & apartment window luminance matching real night aerials!
            vec3 winLift = pow(max(emissiveColor.rgb, vec3(0.0)), vec3(0.74)) * 1.72;
            float flrIdx = floor(vEmissiveMapUv.y / max(uBayScale.y, 0.2));
            float flrRand = cityHash(vec2(flrIdx + vBldgMeta.w * 37.0, vBldgMeta.w * 113.0));
            float isGroundFlr = 1.0 - smoothstep(0.55, 0.85, vEmissiveMapUv.y);
            float floorKeep = mix(smoothstep(0.09, 0.24, flrRand), 1.0, isGroundFlr);
            float bldgBright = 0.78 + 0.52 * fract(vBldgMeta.w * 19.37);
            // Window emissive cleanly OFF in bright daylight, shimmering crisply at twilight & night
            totalEmissiveRadiance *= winLift * floorKeep * bldgBright * uEmissiveBoost * smoothstep(0.22, 0.68, uNightFactor);
          }
        #endif`
      )
      .replace(
        '#include <dithering_fragment>',
        `vec3 cViewDir = normalize(cameraPosition - vCityWorldPos);
        vec3 cNormW = normalize(vCityWorldNorm);

        // Crisp subtle per-pane sky Fresnel on glass/Art Deco towers (azure sky gleam by day, cool sapphire by night)
        if (uIsGlassy > 0.5 && vCityLocalNorm.y < 0.5) {
          float paneShift = cityHash(floor(vCityWorldPos.xz * 2.5 + vCityWorldPos.y * 1.8)) - 0.5;
          vec3 pN = normalize(cNormW + vec3(paneShift, paneShift * 0.4, -paneShift) * 0.08);
          float gFres = pow(1.0 - max(dot(pN, cViewDir), 0.0), 3.6);
          float glassNightW = smoothstep(0.22, 0.72, uNightFactor);
          vec3 daySkyRef = mix(uHorizonColor * 0.72 + vec3(0.08, 0.16, 0.28), uRimColor * 0.22 + uHorizonColor * 0.62, 0.30);
          vec3 nightSkyRef = mix(uHorizonColor * 1.55 + vec3(0.05, 0.09, 0.16), uRimColor * 0.35 + uHorizonColor, 0.35);
          vec3 skyRef = mix(daySkyRef, nightSkyRef, glassNightW);
          gl_FragColor.rgb += skyRef * gFres * (0.26 + 0.22 * (1.0 - uNightFactor));
        }

        // Restrained ground-level Streetlight Radiance bounce (OFF in daylight; strongly blocked on roofs & upper walls!)
        vec2 slBUv = (vCityWorldPos.xz - uStreetLightBounds.xy) / max(uStreetLightBounds.zw, vec2(0.001));
        if (slBUv.x > 0.002 && slBUv.x < 0.998 && slBUv.y > 0.002 && slBUv.y < 0.998) {
          vec3 slRaw = texture2D(uStreetLightMap, slBUv).rgb;
          float slNight = smoothstep(0.24, 0.72, uNightFactor) * uEmissiveBoost * uStreetLightStrength;
          float wallY = max(0.0, vCityLocalPos.y * vBldgMeta.y);
          float roofBlock = 1.0 - smoothstep(0.45, 0.80, abs(vCityLocalNorm.y)) * 0.95;
          float slHeightFalloff = exp(-max(wallY - 0.12, 0.0) * 1.15);
          vec3 slBounce = slRaw * slNight * slHeightFalloff * roofBlock * 0.42;
          slBounce = slBounce / (1.0 + slBounce * 2.0);
          gl_FragColor.rgb += (diffuseColor.rgb * 0.85 + vec3(0.04, 0.032, 0.02)) * slBounce;
        }

        // Subtle America 250 edge shimmer (disabled on micro-dioramas where uCelebrationIntensity == 0)
        if (uCelebrationIntensity > 0.005) {
          float cDist = length(vCityWorldPos.xz - uCelebrationCenter.xz);
          float cRing = exp(-pow((cDist - uCelebrationRadius) * 0.48, 2.0));
          float cRim = pow(1.0 - max(dot(cNormW, cViewDir), 0.0), 2.4);
          gl_FragColor.rgb += uCelebrationColor * cRing * uCelebrationIntensity * cRim * 0.16;
        }

        // Radial anchor spotlight awakening (airy sky haze by day — zero dark reveal void!)
        if (uRevealRadius < 180.0) {
          float rDist = length(vCityWorldPos.xz - uRevealCenter.xz);
          float rev = 1.0 - smoothstep(max(0.0, uRevealRadius - uRevealSoftness), uRevealRadius + 0.5, rDist);
          float warmEdge = smoothstep(max(0.0, uRevealRadius - uRevealSoftness), uRevealRadius - uRevealSoftness * 0.35, rDist) * rev;
          float revNight = smoothstep(0.22, 0.72, uNightFactor);
          vec3 voidCol = uHorizonColor * mix(0.96, 0.55, revNight);
          gl_FragColor.rgb = mix(voidCol, gl_FragColor.rgb + vec3(0.22, 0.13, 0.04) * warmEdge * mix(0.35, 1.0, revNight), rev);
        }
        #include <dithering_fragment>`
      );
  };

  scope.trackMaterial(mat);
  return mat;
}

// ============================================================================
// 4. buildRealCityDistrict — High-Density 1,000+ Real-Footprint City Engine
// ============================================================================

export interface RealCityDistrictOptions {
  /** Terrain elevation sampler (default () => 0) */
  heightFn?: (x: number, z: number) => number;
  /** Circular hero landmark exclusion zones where filler OSM buildings are omitted */
  excludeZones?: ExcludeZone[];
  /** Global building height multiplier (default 1.0) */
  heightScale?: number;
  /** Minimum building height clamp (default 0.48) */
  minHeight?: number;
  /** Maximum building height clamp (default 22.0) */
  maxHeight?: number;
  /** Foundation depth sunk below terrain elevation so hillside blocks never float (default 0.45) */
  baseSink?: number;
  /** Add warm ground-floor awnings on brick/brownstone/warehouse/deco blocks (default true) */
  storefrontGlow?: boolean;
  /** Add stepped setbacks, HVAC chillers, penthouses & wooden water towers (default true) */
  rooftopDetails?: boolean;
  /** Probability of miniature rooftop wooden water tank on brick/brownstone/warehouse roofs (default 0.22) */
  waterTowerChance?: number;
  /** Facade window emissive intensity (default 1.55) */
  windowEmissiveIntensity?: number;
  /** Enable shadow casting on buildings (default true) */
  castShadow?: boolean;
  /** Deterministic PRNG seed (default 1776) */
  seed?: number;
}

export interface RealCityDistrictHandle {
  group: THREE.Group;
  /** Smoothly updates all 1,000+ buildings for era growth & radial demolition (0ms no-op on steady holds!) */
  evaluate(
    eraFloat: number,
    transitionPhase?: EraTransitionPhase,
    anchorXZ?: [number, number]
  ): void;
  /** Subtle street-level storefront warm bounce hints to optionally combine into createStreetlightRadianceMap */
  lampHintPositions: StreetlightPoint[];
  stats: {
    totalBuildings: number;
    excludedCount: number;
    drawCalls: number;
    archetypeCounts: Record<RealBuildingKind, number>;
  };
}

interface PlacedBuilding {
  cx: number;
  baseY: number;
  cz: number;
  w: number;
  d: number;
  h: number;
  rot: number;
  minEra: number;
  maxEra: number;
  kind: RealBuildingKind;
  tintHex?: string;
  seed: number;
  hasSetback: boolean;
  setbackW: number;
  setbackD: number;
  setbackH: number;
  hasHvac: boolean;
  hvacOffX: number;
  hvacOffZ: number;
  hvacW: number;
  hvacH: number;
  hvacD: number;
  hasWaterTower: boolean;
  wtOffX: number;
  wtOffZ: number;
  hasAwning: boolean;
}

function buildWaterTowerUnitGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  // Wooden barrel
  const barrel = new THREE.CylinderGeometry(0.24, 0.24, 0.42, 8);
  barrel.translate(0, 0.46, 0);
  parts.push(barrel);
  // Conical steel roof
  const cap = new THREE.ConeGeometry(0.28, 0.22, 8);
  cap.translate(0, 0.78, 0);
  parts.push(cap);
  // Support frame pedestal
  const legs = new THREE.BoxGeometry(0.32, 0.28, 0.32);
  legs.translate(0, 0.14, 0);
  parts.push(legs);
  return mergeSimpleGeometries(parts)!;
}

export function buildRealCityDistrict(
  scope: DisposableScope,
  kits: SceneKits,
  footprints: RealFootprint[],
  opts: RealCityDistrictOptions = {}
): RealCityDistrictHandle {
  const heightFn = opts.heightFn ?? (() => 0);
  const heightScale = opts.heightScale ?? 1.0;
  const minH = opts.minHeight ?? 0.48;
  const maxH = opts.maxHeight ?? 22.0;
  const baseSink = opts.baseSink ?? 0.45;
  const storefrontGlow = opts.storefrontGlow ?? true;
  const rooftopDetails = opts.rooftopDetails ?? true;
  const wtChance = opts.waterTowerChance ?? 0.22;
  const winEmissive = opts.windowEmissiveIntensity ?? 1.35;
  const castShadow = opts.castShadow ?? true;
  const rng = createRng(opts.seed ?? 1776);

  const group = new THREE.Group();
  group.name = 'real_city_district';

  const archetypeCounts: Record<RealBuildingKind, number> = {
    historic_brick: 0,
    beaux_arts: 0,
    art_deco: 0,
    modern_glass: 0,
    brownstone: 0,
    warehouse: 0,
    civic: 0,
    pier_shed: 0,
  };

  const placed: PlacedBuilding[] = [];
  const byKind = new Map<RealBuildingKind, number[]>();
  const lampHintPositions: StreetlightPoint[] = [];
  let excludedCount = 0;

  for (let i = 0; i < footprints.length; i++) {
    const fp = footprints[i];
    if (isInExcludeZone(fp.cx, fp.cz, opts.excludeZones)) {
      excludedCount++;
      continue;
    }
    const w = Math.max(0.45, fp.w);
    const d = Math.max(0.45, fp.d);
    const rawH = fp.h > 0 ? fp.h : Math.max(1, fp.levels) * 0.72;
    const h = Math.max(minH, Math.min(maxH, rawH * heightScale));
    const groundY = heightFn(fp.cx, fp.cz);
    const seed = rng();

    const kind: RealBuildingKind = ARCHETYPE_PALETTES[fp.kind] ? fp.kind : 'historic_brick';
    const isTall = h >= 2.8 && (kind === 'art_deco' || kind === 'modern_glass' || kind === 'beaux_arts' || kind === 'civic');
    const hasSetback = rooftopDetails && isTall && rng() < 0.72;
    const hasHvac = rooftopDetails && w * d >= 0.75 && kind !== 'pier_shed' && rng() < 0.78;
    const hasWaterTower =
      rooftopDetails &&
      (kind === 'historic_brick' || kind === 'brownstone' || kind === 'warehouse') &&
      w >= 1.0 &&
      d >= 1.0 &&
      h >= 1.2 &&
      rng() < wtChance;
    const hasAwning =
      storefrontGlow &&
      (kind === 'historic_brick' || kind === 'brownstone' || kind === 'warehouse' || kind === 'art_deco') &&
      w >= 0.9 &&
      rng() < 0.42;

    const idx = placed.length;
    placed.push({
      cx: fp.cx,
      baseY: groundY - baseSink,
      cz: fp.cz,
      w,
      d,
      h: h + baseSink,
      rot: fp.rot,
      minEra: fp.minEra,
      maxEra: fp.maxEra ?? 99,
      kind,
      tintHex: fp.tintHex,
      seed,
      hasSetback,
      setbackW: w * (0.58 + rng() * 0.16),
      setbackD: d * (0.58 + rng() * 0.16),
      setbackH: h * (0.18 + rng() * 0.14),
      hasHvac,
      hvacOffX: (rng() - 0.5) * w * 0.34,
      hvacOffZ: (rng() - 0.5) * d * 0.34,
      hvacW: Math.min(w * 0.42, 0.28 + rng() * 0.36),
      hvacH: 0.16 + rng() * 0.26,
      hvacD: Math.min(d * 0.42, 0.26 + rng() * 0.34),
      hasWaterTower,
      wtOffX: (rng() - 0.5) * w * 0.32,
      wtOffZ: (rng() - 0.5) * d * 0.32,
      hasAwning,
    });

    archetypeCounts[kind]++;
    let arr = byKind.get(kind);
    if (!arr) {
      arr = [];
      byKind.set(kind, arr);
    }
    arr.push(idx);

    // Subtle storefront spill hints for dense commercial blocks (restrained champagne glow, never floods blocks!)
    if (i % 4 === 0 && kind !== 'pier_shed') {
      lampHintPositions.push({
        x: fp.cx,
        z: fp.cz,
        radius: Math.max(1.8, Math.min(3.0, (w + d) * 0.42)),
        intensity: 0.18,
        color: kind === 'modern_glass' ? '#fff0d2' : '#ffe0b2',
        minEra: fp.minEra,
      });
    }
  }

  // Unit Box with base sitting at y = 0 -> scaling Y grows smoothly upward from foundation!
  const unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
  unitBoxGeo.translate(0, 0.5, 0);
  scope.trackGeometry(unitBoxGeo);

  let drawCalls = 0;

  interface ArchetypeLayer {
    kind: RealBuildingKind;
    mesh: THREE.InstancedMesh;
    indices: number[];
  }
  const archetypeLayers: ArchetypeLayer[] = [];
  const tmpColor = new THREE.Color();

  // 1. Per-Archetype Instanced Facade Meshes (<= 8 draw calls!)
  for (const [kind, indices] of byKind.entries()) {
    if (indices.length === 0) continue;
    const geo = unitBoxGeo.clone();
    const meta = new Float32Array(indices.length * 4);
    for (let k = 0; k < indices.length; k++) {
      const b = placed[indices[k]];
      meta[k * 4] = b.w;
      meta[k * 4 + 1] = b.h;
      meta[k * 4 + 2] = b.d;
      meta[k * 4 + 3] = b.seed;
    }
    geo.setAttribute('aBldgMeta', new THREE.InstancedBufferAttribute(meta, 4));
    scope.trackGeometry(geo);

    const mat = createDistrictFacadeMaterial(kind, kits, winEmissive, scope);
    const mesh = new THREE.InstancedMesh(geo, mat, indices.length);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;

    const pal = ARCHETYPE_PALETTES[kind];
    for (let k = 0; k < indices.length; k++) {
      const b = placed[indices[k]];
      const hex = b.tintHex ?? pal[Math.floor(b.seed * pal.length) % pal.length];
      tmpColor.set(hex);
      // Slight subtle lightness variation so dense city blocks read rich and tactile
      const lumJit = 0.90 + fractVal(b.seed * 13.7) * 0.20;
      tmpColor.multiplyScalar(lumJit);
      mesh.setColorAt(k, tmpColor);
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

    group.add(mesh);
    archetypeLayers.push({ kind, mesh, indices });
    drawCalls++;
  }

  // 2. Shared Stepped Parapet Cornice Layer (1 draw call for ALL buildings!)
  let corniceMesh: THREE.InstancedMesh | null = null;
  if (placed.length > 0) {
    const corniceMat = kits.materials.createResinMaterial(
      { color: '#ffffff', roughness: 0.78, metalness: 0.08, dryBrushStrength: 0.16, rimStrength: 0.20 },
      scope
    );
    corniceMesh = new THREE.InstancedMesh(unitBoxGeo, corniceMat, placed.length);
    corniceMesh.castShadow = false;
    corniceMesh.receiveShadow = true;
    corniceMesh.frustumCulled = false;
    for (let i = 0; i < placed.length; i++) {
      tmpColor.set(ARCHETYPE_CORNICE_COLORS[placed[i].kind]);
      corniceMesh.setColorAt(i, tmpColor);
    }
    if (corniceMesh.instanceColor) corniceMesh.instanceColor.needsUpdate = true;
    group.add(corniceMesh);
    drawCalls++;
  }

  // 3. Shared Upper Setback / Architectural Crown Layer (1 draw call!)
  const setbackIndices = placed.map((b, i) => (b.hasSetback ? i : -1)).filter((i) => i >= 0);
  let setbackMesh: THREE.InstancedMesh | null = null;
  if (setbackIndices.length > 0) {
    const setbackGeo = unitBoxGeo.clone();
    const sMeta = new Float32Array(setbackIndices.length * 4);
    for (let k = 0; k < setbackIndices.length; k++) {
      const b = placed[setbackIndices[k]];
      sMeta[k * 4] = b.setbackW;
      sMeta[k * 4 + 1] = b.setbackH;
      sMeta[k * 4 + 2] = b.setbackD;
      sMeta[k * 4 + 3] = fractVal(b.seed + 0.37);
    }
    setbackGeo.setAttribute('aBldgMeta', new THREE.InstancedBufferAttribute(sMeta, 4));
    scope.trackGeometry(setbackGeo);

    const setbackMat = createDistrictFacadeMaterial('art_deco', kits, winEmissive * 0.85, scope);
    setbackMesh = new THREE.InstancedMesh(setbackGeo, setbackMat, setbackIndices.length);
    setbackMesh.castShadow = castShadow;
    setbackMesh.receiveShadow = true;
    setbackMesh.frustumCulled = false;
    for (let k = 0; k < setbackIndices.length; k++) {
      const b = placed[setbackIndices[k]];
      const pal = ARCHETYPE_PALETTES[b.kind];
      tmpColor.set(pal[Math.floor(b.seed * pal.length) % pal.length]).multiplyScalar(0.92);
      setbackMesh.setColorAt(k, tmpColor);
    }
    if (setbackMesh.instanceColor) setbackMesh.instanceColor.needsUpdate = true;
    group.add(setbackMesh);
    drawCalls++;
  }

  // 4. Shared Rooftop Mechanical Penthouse / HVAC Chiller Clutter Layer (1 draw call!)
  const hvacIndices = placed.map((b, i) => (b.hasHvac ? i : -1)).filter((i) => i >= 0);
  let hvacMesh: THREE.InstancedMesh | null = null;
  if (hvacIndices.length > 0) {
    const hvacMat = kits.materials.createResinMaterial(
      { color: '#6b727a', roughness: 0.72, metalness: 0.28, dryBrushStrength: 0.14 },
      scope
    );
    hvacMesh = new THREE.InstancedMesh(unitBoxGeo, hvacMat, hvacIndices.length);
    hvacMesh.castShadow = false;
    hvacMesh.receiveShadow = true;
    hvacMesh.frustumCulled = false;
    for (let k = 0; k < hvacIndices.length; k++) {
      const s = placed[hvacIndices[k]].seed;
      const g = 0.65 + fractVal(s * 7.1) * 0.35;
      tmpColor.setRGB(g * 0.96, g * 0.99, g * 1.04);
      hvacMesh.setColorAt(k, tmpColor);
    }
    if (hvacMesh.instanceColor) hvacMesh.instanceColor.needsUpdate = true;
    group.add(hvacMesh);
    drawCalls++;
  }

  // 5. Shared Miniature Cedar Rooftop Water Towers Layer (1 draw call!)
  const wtIndices = placed.map((b, i) => (b.hasWaterTower ? i : -1)).filter((i) => i >= 0);
  let wtMesh: THREE.InstancedMesh | null = null;
  if (wtIndices.length > 0) {
    const wtGeo = buildWaterTowerUnitGeometry();
    scope.trackGeometry(wtGeo);
    const wtMat = kits.materials.createSurfaceMaterial(
      'timber_plank',
      { color: '#8f6c4c', roughness: 0.86 },
      scope
    );
    wtMesh = new THREE.InstancedMesh(wtGeo, wtMat, wtIndices.length);
    wtMesh.castShadow = false;
    wtMesh.receiveShadow = true;
    wtMesh.frustumCulled = false;
    group.add(wtMesh);
    drawCalls++;
  }

  // 6. Shared Ground-Floor Shopfront Awnings Layer (1 draw call!)
  const awningIndices = placed.map((b, i) => (b.hasAwning ? i : -1)).filter((i) => i >= 0);
  let awningMesh: THREE.InstancedMesh | null = null;
  if (awningIndices.length > 0) {
    const awMat = kits.materials.createResinMaterial(
      { color: '#ffffff', roughness: 0.82, dryBrushStrength: 0.10 },
      scope
    );
    awningMesh = new THREE.InstancedMesh(unitBoxGeo, awMat, awningIndices.length);
    awningMesh.castShadow = false;
    awningMesh.receiveShadow = true;
    awningMesh.frustumCulled = false;
    const awColors = ['#8a2e26', '#24523b', '#2b4466', '#9a682a', '#6e323c'];
    for (let k = 0; k < awningIndices.length; k++) {
      tmpColor.set(awColors[k % awColors.length]);
      awningMesh.setColorAt(k, tmpColor);
    }
    if (awningMesh.instanceColor) awningMesh.instanceColor.needsUpdate = true;
    group.add(awningMesh);
    drawCalls++;
  }

  // Evaluation State & Zero-Allocation Scratch Objects
  const dummy = new THREE.Object3D();
  const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
  const scales = new Float32Array(placed.length);
  let lastEraKey = -999;
  let lastBuildKey = -999;
  let lastDemoKey = -999;

  const evaluate = (
    eraFloat: number,
    transitionPhase?: EraTransitionPhase,
    anchorXZ: [number, number] = [0, 0]
  ) => {
    const inTrans = Boolean(transitionPhase?.inTransition);
    const buildP = inTrans ? transitionPhase!.buildProgress : 1.0;
    const demoP = inTrans ? transitionPhase!.demolishProgress : 0.0;

    if (
      Math.abs(eraFloat - lastEraKey) < 0.002 &&
      Math.abs(buildP - lastBuildKey) < 0.002 &&
      Math.abs(demoP - lastDemoKey) < 0.002
    ) {
      return;
    }
    lastEraKey = eraFloat;
    lastBuildKey = buildP;
    lastDemoKey = demoP;

    const toEra = inTrans ? transitionPhase!.toEra : Math.round(eraFloat);
    const ax = anchorXZ[0];
    const az = anchorXZ[1];

    // Compute smooth growth & radial demolition scale per building
    for (let i = 0; i < placed.length; i++) {
      const b = placed[i];
      const stagger = b.seed * 0.22;
      let s = 1.0;

      if (inTrans && transitionPhase) {
        const fromEra = transitionPhase.fromEra;
        const aliveBefore = fromEra >= b.minEra && fromEra < b.maxEra;
        const aliveAfter = toEra >= b.minEra && toEra < b.maxEra;

        if (!aliveBefore && !aliveAfter) {
          s = 0;
        } else if (!aliveBefore && aliveAfter) {
          // Floor-by-floor rise driven by One-Day buildProgress
          const localBuild = clamp01((buildP - stagger * 0.7) / (1 - stagger * 0.7));
          s = smoothstep(0, 1, localBuild);
        } else if (aliveBefore && !aliveAfter) {
          // Outward radial demolition wavefront from anchorXZ
          const dist = Math.hypot(b.cx - ax, b.cz - az);
          const waveDelay = clamp01(dist / 42.0) * 0.35;
          const localDemo = clamp01((demoP - waveDelay) / Math.max(0.15, 1 - waveDelay));
          s = 1.0 - smoothstep(0, 1, localDemo);
        } else {
          s = 1.0;
        }
      } else {
        // Direct deterministic era scrubbing
        const appear = smoothstep(b.minEra - 0.35 + stagger * 0.4, b.minEra + 0.08 + stagger * 0.2, eraFloat);
        const vanish =
          b.maxEra < 50
            ? 1.0 - smoothstep(b.maxEra - 0.35, b.maxEra + 0.05, eraFloat)
            : 1.0;
        s = appear * vanish;
      }

      scales[i] = s;
    }

    // 1. Update Main Facade Archetype Meshes
    for (let l = 0; l < archetypeLayers.length; l++) {
      const layer = archetypeLayers[l];
      const { mesh, indices } = layer;
      for (let k = 0; k < indices.length; k++) {
        const idx = indices[k];
        const s = scales[idx];
        if (s <= 0.01) {
          mesh.setMatrixAt(k, zeroMat);
          continue;
        }
        const b = placed[idx];
        dummy.position.set(b.cx, b.baseY, b.cz);
        dummy.rotation.set(0, b.rot, 0);
        dummy.scale.set(b.w, b.h * s, b.d);
        dummy.updateMatrix();
        mesh.setMatrixAt(k, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }

    // 2. Update Cornices
    if (corniceMesh) {
      for (let i = 0; i < placed.length; i++) {
        const s = scales[i];
        if (s <= 0.12) {
          corniceMesh.setMatrixAt(i, zeroMat);
          continue;
        }
        const b = placed[i];
        const topY = b.baseY + b.h * s;
        dummy.position.set(b.cx, topY - 0.06, b.cz);
        dummy.rotation.set(0, b.rot, 0);
        dummy.scale.set(b.w + 0.14, 0.13, b.d + 0.14);
        dummy.updateMatrix();
        corniceMesh.setMatrixAt(i, dummy.matrix);
      }
      corniceMesh.instanceMatrix.needsUpdate = true;
    }

    // 3. Update Upper Setbacks
    if (setbackMesh) {
      for (let k = 0; k < setbackIndices.length; k++) {
        const idx = setbackIndices[k];
        const s = scales[idx];
        if (s <= 0.45) {
          setbackMesh.setMatrixAt(k, zeroMat);
          continue;
        }
        const b = placed[idx];
        const sbScale = smoothstep(0.45, 1.0, s);
        const topY = b.baseY + b.h * s;
        dummy.position.set(b.cx, topY, b.cz);
        dummy.rotation.set(0, b.rot, 0);
        dummy.scale.set(b.setbackW, b.setbackH * sbScale, b.setbackD);
        dummy.updateMatrix();
        setbackMesh.setMatrixAt(k, dummy.matrix);
      }
      setbackMesh.instanceMatrix.needsUpdate = true;
    }

    // 4. Update Rooftop HVAC Clutter
    if (hvacMesh) {
      for (let k = 0; k < hvacIndices.length; k++) {
        const idx = hvacIndices[k];
        const s = scales[idx];
        if (s <= 0.80) {
          hvacMesh.setMatrixAt(k, zeroMat);
          continue;
        }
        const b = placed[idx];
        const cs = Math.cos(b.rot);
        const sn = Math.sin(b.rot);
        const wx = b.cx + b.hvacOffX * cs + b.hvacOffZ * sn;
        const wz = b.cz - b.hvacOffX * sn + b.hvacOffZ * cs;
        const roofY = b.baseY + b.h * s + (b.hasSetback ? b.setbackH * smoothstep(0.45, 1.0, s) : 0.04);
        dummy.position.set(wx, roofY, wz);
        dummy.rotation.set(0, b.rot, 0);
        dummy.scale.set(b.hvacW, b.hvacH, b.hvacD);
        dummy.updateMatrix();
        hvacMesh.setMatrixAt(k, dummy.matrix);
      }
      hvacMesh.instanceMatrix.needsUpdate = true;
    }

    // 5. Update Rooftop Water Towers
    if (wtMesh) {
      for (let k = 0; k < wtIndices.length; k++) {
        const idx = wtIndices[k];
        const s = scales[idx];
        if (s <= 0.85) {
          wtMesh.setMatrixAt(k, zeroMat);
          continue;
        }
        const b = placed[idx];
        const cs = Math.cos(b.rot);
        const sn = Math.sin(b.rot);
        const wx = b.cx + b.wtOffX * cs + b.wtOffZ * sn;
        const wz = b.cz - b.wtOffX * sn + b.wtOffZ * cs;
        const roofY = b.baseY + b.h * s + 0.05;
        dummy.position.set(wx, roofY, wz);
        dummy.rotation.set(0, b.rot, 0);
        dummy.scale.setScalar(0.85);
        dummy.updateMatrix();
        wtMesh.setMatrixAt(k, dummy.matrix);
      }
      wtMesh.instanceMatrix.needsUpdate = true;
    }

    // 6. Update Ground-Floor Awnings
    if (awningMesh) {
      for (let k = 0; k < awningIndices.length; k++) {
        const idx = awningIndices[k];
        const s = scales[idx];
        if (s <= 0.25) {
          awningMesh.setMatrixAt(k, zeroMat);
          continue;
        }
        const b = placed[idx];
        const cs = Math.cos(b.rot);
        const sn = Math.sin(b.rot);
        const frontOff = b.d * 0.5 + 0.14;
        const wx = b.cx + frontOff * sn;
        const wz = b.cz + frontOff * cs;
        const groundY = b.baseY + baseSink;
        dummy.position.set(wx, groundY + 0.42, wz);
        dummy.rotation.set(0.24, b.rot, 0);
        dummy.scale.set(b.w * 0.82, 0.07, 0.30);
        dummy.updateMatrix();
        awningMesh.setMatrixAt(k, dummy.matrix);
      }
      awningMesh.instanceMatrix.needsUpdate = true;
    }
  };

  // Initial pose evaluation at era 4 so bounds/buffers are valid immediately
  evaluate(4.0);

  return {
    group,
    evaluate,
    lampHintPositions,
    stats: {
      totalBuildings: placed.length,
      excludedCount,
      drawCalls,
      archetypeCounts,
    },
  };
}

function fractVal(x: number): number {
  return x - Math.floor(x);
}

// ============================================================================
// 5. buildRealRoadNetwork — Curbs, Sidewalks, Lanes, Streetlamps & Traffic
// ============================================================================

export interface RealRoadNetworkOptions {
  heightFn?: (x: number, z: number) => number;
  excludeZones?: ExcludeZone[];
  /** Road width multiplier (default 1.0) */
  widthScale?: number;
  /** Extra concrete sidewalk width on EACH side of urban avenues & streets (default 0.38) */
  sidewalkExtra?: number;
  /** Spacing between streetlamps along road curbs in diorama units (default 4.4) */
  lampSpacing?: number;
  /** Lamp color (default '#ffbe66') */
  lampColor?: THREE.ColorRepresentation;
  /** Baked streetlight radiance radius per lamp (default 4.8) */
  lampRadius?: number;
  /** Baked streetlight radiance intensity per lamp (default 0.85) */
  lampIntensity?: number;
  /** Number of continuous animated instanced miniature traffic vehicles (default 110) */
  trafficCount?: number;
  /** Era when motorized traffic begins flowing (default 1.5) */
  minTrafficEra?: number;
  /** Custom vehicle body palette (defaults to NYC cabs + classic sedans + buses) */
  vehiclePalette?: string[];
  /** Vertical clearance above terrain heightFn (default 0.055) */
  yOffset?: number;
  /** Deterministic PRNG seed (default 1931) */
  seed?: number;
}

export interface RealRoadNetworkHandle {
  group: THREE.Group;
  /** All generated curb streetlamp positions — pass straight into createStreetlightRadianceMap! */
  lampPositions: StreetlightPoint[];
  /** Updates road layer & streetlamp visibility for current eraFloat */
  evaluate(eraFloat: number): void;
  /** Smoothly updates continuous instanced traffic bodies + headlights + taillights */
  updateTraffic(wallTime: number, eraFloat: number): void;
  stats: {
    roadSegments: number;
    lampCount: number;
    trafficCount: number;
  };
}

/**
 * Extrudes a 2D polyline into a crisp, terrain-following flat ribbon with smooth miter joins
 * and clean arc-length UVs (u ∈ [0..1] across road width, v = distance along road).
 */
function buildPolylineRibbonGeometry(
  pts: Array<[number, number]>,
  width: number,
  heightFn: (x: number, z: number) => number,
  yOff: number,
  uvScaleV: number,
  curbDrop = 0
): THREE.BufferGeometry | null {
  if (pts.length < 2) return null;
  const hw = width * 0.5;
  const n = pts.length;

  // Compute unit normals per vertex via average of adjacent segment tangents
  const leftPts: Array<[number, number, number]> = [];
  const rightPts: Array<[number, number, number]> = [];
  const dists: number[] = [0];

  for (let i = 1; i < n; i++) {
    dists.push(dists[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }

  for (let i = 0; i < n; i++) {
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(n - 1, i + 1)];
    let tx = next[0] - prev[0];
    let tz = next[1] - prev[1];
    const len = Math.hypot(tx, tz);
    if (len < 1e-5) {
      tx = 1;
      tz = 0;
    } else {
      tx /= len;
      tz /= len;
    }
    const nx = -tz;
    const nz = tx;

    const lx = pts[i][0] + nx * hw;
    const lz = pts[i][1] + nz * hw;
    const rx = pts[i][0] - nx * hw;
    const rz = pts[i][1] - nz * hw;
    const cy = heightFn(pts[i][0], pts[i][1]);
    const ly = Math.max(cy - 0.15, heightFn(lx, lz)) + yOff;
    const ry = Math.max(cy - 0.15, heightFn(rx, rz)) + yOff;

    leftPts.push([lx, ly, lz]);
    rightPts.push([rx, ry, rz]);
  }

  const hasSkirt = curbDrop > 0.005;
  const vertsPerRow = hasSkirt ? 4 : 2;
  const positions = new Float32Array(n * vertsPerRow * 3);
  const normals = new Float32Array(n * vertsPerRow * 3);
  const uvs = new Float32Array(n * vertsPerRow * 2);
  const indices: number[] = [];

  for (let i = 0; i < n; i++) {
    const vCoord = dists[i] * uvScaleV;
    const base = i * vertsPerRow;

    if (hasSkirt) {
      // 0: left bottom skirt, 1: left top, 2: right top, 3: right bottom skirt
      const l = leftPts[i];
      const r = rightPts[i];
      const rowData: Array<[number, number, number, number, number, number, number, number]> = [
        [l[0], l[1] - curbDrop, l[2], 0, 0.4, 0, 0.0, vCoord],
        [l[0], l[1], l[2], 0, 1, 0, 0.0, vCoord],
        [r[0], r[1], r[2], 0, 1, 0, 1.0, vCoord],
        [r[0], r[1] - curbDrop, r[2], 0, 0.4, 0, 1.0, vCoord],
      ];
      for (let k = 0; k < 4; k++) {
        const vi = base + k;
        positions[vi * 3] = rowData[k][0];
        positions[vi * 3 + 1] = rowData[k][1];
        positions[vi * 3 + 2] = rowData[k][2];
        normals[vi * 3] = rowData[k][3];
        normals[vi * 3 + 1] = rowData[k][4];
        normals[vi * 3 + 2] = rowData[k][5];
        uvs[vi * 2] = rowData[k][6];
        uvs[vi * 2 + 1] = rowData[k][7];
      }
      if (i < n - 1) {
        const nxt = (i + 1) * 4;
        // Top strip (1-2)
        indices.push(base + 1, nxt + 1, nxt + 2, base + 1, nxt + 2, base + 2);
        // Left curb face (0-1)
        indices.push(base + 0, nxt + 0, nxt + 1, base + 0, nxt + 1, base + 1);
        // Right curb face (2-3)
        indices.push(base + 2, nxt + 2, nxt + 3, base + 2, nxt + 3, base + 3);
      }
    } else {
      const l = leftPts[i];
      const r = rightPts[i];
      positions[base * 3] = l[0];
      positions[base * 3 + 1] = l[1];
      positions[base * 3 + 2] = l[2];
      normals[base * 3] = 0;
      normals[base * 3 + 1] = 1;
      normals[base * 3 + 2] = 0;
      uvs[base * 2] = 0;
      uvs[base * 2 + 1] = vCoord;

      positions[(base + 1) * 3] = r[0];
      positions[(base + 1) * 3 + 1] = r[1];
      positions[(base + 1) * 3 + 2] = r[2];
      normals[(base + 1) * 3] = 0;
      normals[(base + 1) * 3 + 1] = 1;
      normals[(base + 1) * 3 + 2] = 0;
      uvs[(base + 1) * 2] = 1;
      uvs[(base + 1) * 2 + 1] = vCoord;

      if (i < n - 1) {
        const nxt = (i + 1) * 2;
        indices.push(base, nxt, nxt + 1, base, nxt + 1, base + 1);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

interface TrafficLane {
  pts: Array<[number, number]>;
  segLengths: number[];
  totalLen: number;
  laneOffset: number;
  speedMult: number;
  minEra: number;
}

interface TrafficAgent {
  laneIdx: number;
  phase: number;
  speed: number;
  direction: 1 | -1;
  length: number;
  width: number;
  height: number;
  isBus: boolean;
}

export function buildRealRoadNetwork(
  scope: DisposableScope,
  kits: SceneKits,
  roads: RealRoadSegment[],
  opts: RealRoadNetworkOptions = {}
): RealRoadNetworkHandle {
  const heightFn = opts.heightFn ?? (() => 0);
  const widthScale = opts.widthScale ?? 1.0;
  const sidewalkExtra = opts.sidewalkExtra ?? 0.36;
  const lampSpacing = opts.lampSpacing ?? 4.4;
  const lampColor = opts.lampColor ?? '#ffe0b2';
  const lampRadius = opts.lampRadius ?? 4.2;
  const lampIntensity = opts.lampIntensity ?? 0.72;
  const trafficCount = opts.trafficCount ?? 110;
  const minTrafficEra = opts.minTrafficEra ?? 1.5;
  const yOffset = opts.yOffset ?? 0.055;
  const rng = createRng(opts.seed ?? 1931);

  const group = new THREE.Group();
  group.name = 'real_road_network';

  const roadTex = kits.textures.getRoadSurfaceTextures();

  // Shared tactile Resin materials for sidewalks, roadways, crosswalks, promenades & rail beds
  const sidewalkMat = kits.materials.createResinMaterial(
    {
      color: '#b6b0a5',
      roughness: 0.88,
      metalness: 0.02,
      resinGrain: 0.05,
      creviceStrength: 0.16,
      dryBrushStrength: 0.10,
      wettable: true,
      isGroundSurface: true,
    },
    scope
  );
  sidewalkMat.map = roadTex.sidewalk.map;
  sidewalkMat.normalMap = roadTex.sidewalk.normalMap;
  sidewalkMat.roughnessMap = roadTex.sidewalk.roughnessMap;

  const asphaltMat = kits.materials.createResinMaterial(
    {
      color: '#cfd5dd',
      roughness: 0.84,
      metalness: 0.03,
      resinGrain: 0.04,
      creviceStrength: 0.14,
      dryBrushStrength: 0.05,
      wettable: true,
      isGroundSurface: true,
    },
    scope
  );
  asphaltMat.map = roadTex.asphaltRoad.map;
  asphaltMat.normalMap = roadTex.asphaltRoad.normalMap;
  asphaltMat.roughnessMap = roadTex.asphaltRoad.roughnessMap;

  const promenadeMat = kits.materials.createSurfaceMaterial(
    'limestone',
    { color: '#b8ae9e', roughness: 0.90, repeat: [2, 2], creviceStrength: 0.16, isGroundSurface: true },
    scope
  );

  const railMat = kits.materials.createResinMaterial(
    {
      color: '#c8c3bc',
      roughness: 0.78,
      metalness: 0.22,
      resinGrain: 0.04,
      wettable: true,
      isGroundSurface: true,
    },
    scope
  );
  railMat.map = roadTex.railBed.map;
  railMat.normalMap = roadTex.railBed.normalMap;
  railMat.roughnessMap = roadTex.railBed.roughnessMap;

  const crosswalkMat = kits.materials.createResinMaterial(
    { color: '#d8d4ca', roughness: 0.82, creviceStrength: 0.10, wettable: true, isGroundSurface: true },
    scope
  );

  // Bucket merged road geometries by minEra (0..4) for zero-cost era toggling
  const eraBuckets = new Map<
    number,
    {
      sidewalkGeos: THREE.BufferGeometry[];
      asphaltGeos: THREE.BufferGeometry[];
      promenadeGeos: THREE.BufferGeometry[];
      railGeos: THREE.BufferGeometry[];
      crosswalkGeos: THREE.BufferGeometry[];
    }
  >();

  const getBucket = (era: number) => {
    const e = Math.max(0, Math.min(4, Math.floor(era)));
    let b = eraBuckets.get(e);
    if (!b) {
      b = { sidewalkGeos: [], asphaltGeos: [], promenadeGeos: [], railGeos: [], crosswalkGeos: [] };
      eraBuckets.set(e, b);
    }
    return b;
  };

  // Spatial deduplication grid for curb streetlamps
  const lampGrid = new Set<string>();
  const lampPositions: StreetlightPoint[] = [];
  const lampPlacements: Array<{ x: number; y: number; z: number; rotY: number; isCobra: boolean; minEra: number }> = [];
  const trafficLanes: TrafficLane[] = [];
  let validSegments = 0;

  for (let i = 0; i < roads.length; i++) {
    const seg = roads[i];
    if (seg.pts.length < 2) continue;

    // Filter out segments whose midpoint lies strictly inside an exclude zone
    const mid = seg.pts[Math.floor(seg.pts.length / 2)];
    if (isInExcludeZone(mid[0], mid[1], opts.excludeZones)) continue;

    validSegments++;
    const w = Math.max(0.32, seg.width * widthScale);
    const bucket = getBucket(seg.minEra);

    if (seg.kind === 'rail') {
      const g = buildPolylineRibbonGeometry(seg.pts, w, heightFn, yOffset + 0.02, 0.85, 0.06);
      if (g) bucket.railGeos.push(g);
      continue;
    }

    if (seg.kind === 'promenade') {
      const g = buildPolylineRibbonGeometry(seg.pts, w, heightFn, yOffset + 0.01, 0.5, 0.05);
      if (g) bucket.promenadeGeos.push(g);
    } else {
      // Sidewalks + raised granite curbs flanking every urban street & avenue!
      if (seg.kind === 'avenue' || seg.kind === 'street') {
        const swGeo = buildPolylineRibbonGeometry(
          seg.pts,
          w + sidewalkExtra * 2,
          heightFn,
          yOffset - 0.015,
          0.55,
          0.075
        );
        if (swGeo) bucket.sidewalkGeos.push(swGeo);
      }

      // Dark aggregate asphalt roadway sitting cleanly atop sidewalk slab
      const roadYOff = seg.kind === 'highway' ? yOffset + 0.032 : yOffset + 0.016;
      const roadGeo = buildPolylineRibbonGeometry(seg.pts, w, heightFn, roadYOff, 0.32, seg.kind === 'highway' ? 0.09 : 0);
      if (roadGeo) bucket.asphaltGeos.push(roadGeo);

      // Subtle zebra crosswalk bars at start & end of urban streets/avenues
      if ((seg.kind === 'avenue' || seg.kind === 'street') && seg.pts.length >= 2) {
        for (const endIdx of [0, seg.pts.length - 1]) {
          const pA = seg.pts[endIdx];
          const pB = seg.pts[endIdx === 0 ? 1 : seg.pts.length - 2];
          const dx = pB[0] - pA[0];
          const dz = pB[1] - pA[1];
          const len = Math.hypot(dx, dz);
          if (len > 1.6) {
            const tx = dx / len;
            const tz = dz / len;
            const nx = -tz;
            const nz = tx;
            const cx = pA[0] + tx * 0.42;
            const cz = pA[1] + tz * 0.42;
            const cy = heightFn(cx, cz) + roadYOff + 0.012;
            const stripes = Math.max(3, Math.min(6, Math.round(w * 2.5)));
            for (let s = 0; s < stripes; s++) {
              const frac = ((s + 0.5) / stripes - 0.5) * (w * 0.78);
              const sx = cx + nx * frac;
              const sz = cz + nz * frac;
              const stripeGeo = new THREE.BoxGeometry(0.11, 0.012, 0.34);
              stripeGeo.rotateY(Math.atan2(tx, tz));
              stripeGeo.translate(sx, cy, sz);
              bucket.crosswalkGeos.push(stripeGeo);
            }
          }
        }
      }

      // Register traffic lane for continuous animated vehicle streams!
      let totalLen = 0;
      const segLengths: number[] = [];
      for (let k = 0; k < seg.pts.length - 1; k++) {
        const l = Math.hypot(seg.pts[k + 1][0] - seg.pts[k][0], seg.pts[k + 1][1] - seg.pts[k][1]);
        segLengths.push(l);
        totalLen += l;
      }
      if (totalLen >= 3.2) {
        trafficLanes.push({
          pts: seg.pts,
          segLengths,
          totalLen,
          laneOffset: Math.min(w * 0.24, 0.34),
          speedMult: seg.kind === 'highway' ? 1.55 : seg.kind === 'avenue' ? 1.15 : 0.78,
          minEra: seg.minEra,
        });
      }
    }

    // Place regular curb streetlamps along every road & promenade (deduplicated spatially!)
    let accum = lampSpacing * 0.5;
    const curbDist = w * 0.5 + (seg.kind === 'promenade' ? 0.14 : sidewalkExtra * 0.42);
    const stepSpacing =
      seg.kind === 'highway' ? lampSpacing * 1.25 : seg.kind === 'promenade' ? lampSpacing * 1.1 : lampSpacing;

    for (let k = 0; k < seg.pts.length - 1; k++) {
      const ax = seg.pts[k][0];
      const az = seg.pts[k][1];
      const bx = seg.pts[k + 1][0];
      const bz = seg.pts[k + 1][1];
      const segLen = Math.hypot(bx - ax, bz - az);
      if (segLen < 0.25) continue;
      const tx = (bx - ax) / segLen;
      const tz = (bz - az) / segLen;
      const nx = -tz;
      const nz = tx;

      let dCursor = accum;
      while (dCursor <= segLen) {
        const px = ax + tx * dCursor;
        const pz = az + tz * dCursor;
        // Alternate sides on narrow streets/promenades; both sides on wide avenues/highways
        const sides = seg.kind === 'avenue' || seg.kind === 'highway' ? [-1, 1] : [lampPlacements.length % 2 === 0 ? 1 : -1];
        for (const side of sides) {
          const lx = px + nx * curbDist * side;
          const lz = pz + nz * curbDist * side;
          if (isInExcludeZone(lx, lz, opts.excludeZones)) continue;
          const cellKey = `${Math.round(lx * 0.45)},${Math.round(lz * 0.45)}`;
          if (lampGrid.has(cellKey)) continue;
          lampGrid.add(cellKey);

          const ly = heightFn(lx, lz) + yOffset;
          lampPlacements.push({
            x: lx,
            y: ly,
            z: lz,
            rotY: Math.atan2(-nx * side, -nz * side),
            isCobra: seg.kind === 'highway',
            minEra: seg.minEra,
          });
          lampPositions.push({
            x: lx,
            z: lz,
            radius: seg.kind === 'highway' ? lampRadius * 1.22 : lampRadius,
            intensity: seg.kind === 'avenue' || seg.kind === 'highway' ? lampIntensity : lampIntensity * 0.78,
            color: lampColor,
            minEra: seg.minEra,
          });
        }
        dCursor += stepSpacing;
      }
      accum = dCursor - segLen;
    }
  }

  // Finalize Merged Road Era Layer Groups
  const eraRoadGroups: Array<{ minEra: number; group: THREE.Group }> = [];
  for (const [minEra, b] of eraBuckets.entries()) {
    const eg = new THREE.Group();
    eg.name = `roads_era_${minEra}`;

    const addMerged = (geos: THREE.BufferGeometry[], mat: THREE.Material, order: number) => {
      const merged = mergeSimpleGeometries(geos);
      if (!merged) return;
      scope.trackGeometry(merged);
      const m = new THREE.Mesh(merged, mat);
      m.receiveShadow = true;
      m.castShadow = false;
      m.renderOrder = order;
      eg.add(m);
    };

    addMerged(b.sidewalkGeos, sidewalkMat, 1);
    addMerged(b.asphaltGeos, asphaltMat, 2);
    addMerged(b.promenadeGeos, promenadeMat, 2);
    addMerged(b.railGeos, railMat, 2);
    addMerged(b.crosswalkGeos, crosswalkMat, 3);

    group.add(eg);
    eraRoadGroups.push({ minEra, group: eg });
  }

  // Build Instanced Curb Streetlamps (2 draw calls total: poles + glowing bulbs!)
  let poleMesh: THREE.InstancedMesh | null = null;
  let bulbMesh: THREE.InstancedMesh | null = null;
  if (lampPlacements.length > 0) {
    const poleGeo = new THREE.CylinderGeometry(0.022, 0.038, 1.0, 6);
    poleGeo.translate(0, 0.5, 0);
    scope.trackGeometry(poleGeo);

    const bulbGeo = new THREE.SphereGeometry(0.088, 7, 6);
    scope.trackGeometry(bulbGeo);

    const poleMat = kits.materials.createResinMaterial(
      { color: '#2b3036', roughness: 0.45, metalness: 0.72, wettable: false },
      scope
    );
    const bulbMat = kits.materials.createEmissiveMaterial(lampColor, 2.85, scope, true);

    poleMesh = new THREE.InstancedMesh(poleGeo, poleMat, lampPlacements.length);
    poleMesh.frustumCulled = false;
    bulbMesh = new THREE.InstancedMesh(bulbGeo, bulbMat, lampPlacements.length);
    bulbMesh.frustumCulled = false;
    group.add(poleMesh, bulbMesh);
  }

  // Build Continuous Instanced Miniature Traffic Streams (3 draw calls: bodies + headlights + taillights!)
  const defaultVehicleColors = [
    '#e6b42c', // NYC Yellow Cab
    '#e6b42c',
    '#2a3648', // Deep Navy Sedan
    '#8c322e', // Burgundy Coupe
    '#d6d1c4', // Cream Classic
    '#3c5a6e', // Teal Cruiser
    '#282c32', // Charcoal Town Car
    '#c8ccd2', // Silver Sedan
    '#3e6b89', // Transit Bus Blue
  ];
  const palette = opts.vehiclePalette && opts.vehiclePalette.length > 0 ? opts.vehiclePalette : defaultVehicleColors;

  const actualTrafficCount = trafficLanes.length > 0 ? Math.max(0, trafficCount) : 0;
  const trafficAgents: TrafficAgent[] = [];
  let carBodyMesh: THREE.InstancedMesh | null = null;
  let headMesh: THREE.InstancedMesh | null = null;
  let tailMesh: THREE.InstancedMesh | null = null;

  if (actualTrafficCount > 0) {
    // Weighted lane selection proportional to road length so longer avenues carry more traffic
    const cumLens: number[] = [];
    let sumLen = 0;
    for (const lane of trafficLanes) {
      sumLen += lane.totalLen;
      cumLens.push(sumLen);
    }

    // Sculpted miniature car unit geometry (chassis + stepped cabin)
    const chassis = new THREE.BoxGeometry(1.0, 0.54, 1.0);
    chassis.translate(0, 0.34, 0);
    const cabin = new THREE.BoxGeometry(0.84, 0.46, 0.54);
    cabin.translate(0, 0.76, -0.04);
    const carGeo = mergeSimpleGeometries([chassis, cabin])!;
    scope.trackGeometry(carGeo);

    const lampUnitGeo = new THREE.BoxGeometry(1, 1, 1);
    scope.trackGeometry(lampUnitGeo);

    const bodyMat = kits.materials.createResinMaterial(
      { color: '#ffffff', roughness: 0.42, metalness: 0.24, wettable: true },
      scope
    );
    const headMat = kits.materials.createEmissiveMaterial('#fff2d2', 2.8, scope, true);
    const tailMat = kits.materials.createEmissiveMaterial('#ff2f26', 2.5, scope, true);

    carBodyMesh = new THREE.InstancedMesh(carGeo, bodyMat, actualTrafficCount);
    carBodyMesh.castShadow = false;
    carBodyMesh.receiveShadow = true;
    carBodyMesh.frustumCulled = false;

    headMesh = new THREE.InstancedMesh(lampUnitGeo, headMat, actualTrafficCount);
    headMesh.frustumCulled = false;
    tailMesh = new THREE.InstancedMesh(lampUnitGeo, tailMat, actualTrafficCount);
    tailMesh.frustumCulled = false;

    const cTmp = new THREE.Color();
    for (let i = 0; i < actualTrafficCount; i++) {
      const pick = rng() * sumLen;
      let laneIdx = 0;
      for (let j = 0; j < cumLens.length; j++) {
        if (pick <= cumLens[j]) {
          laneIdx = j;
          break;
        }
      }
      const isBus = rng() < 0.14;
      trafficAgents.push({
        laneIdx,
        phase: rng(),
        speed: (1.8 + rng() * 1.6) * trafficLanes[laneIdx].speedMult,
        direction: rng() < 0.5 ? 1 : -1,
        length: isBus ? 0.92 : 0.46 + rng() * 0.10,
        width: isBus ? 0.30 : 0.23 + rng() * 0.04,
        height: isBus ? 0.32 : 0.19 + rng() * 0.04,
        isBus,
      });

      cTmp.set(palette[Math.floor(rng() * palette.length)]);
      carBodyMesh.setColorAt(i, cTmp);
    }
    if (carBodyMesh.instanceColor) carBodyMesh.instanceColor.needsUpdate = true;
    group.add(carBodyMesh, headMesh, tailMesh);
  }

  const dummy = new THREE.Object3D();
  const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
  let lastRoadEra = -999;

  const evaluate = (eraFloat: number) => {
    if (Math.abs(eraFloat - lastRoadEra) < 0.005) return;
    lastRoadEra = eraFloat;

    for (let i = 0; i < eraRoadGroups.length; i++) {
      eraRoadGroups[i].group.visible = eraFloat >= eraRoadGroups[i].minEra - 0.18;
    }

    if (poleMesh && bulbMesh) {
      for (let i = 0; i < lampPlacements.length; i++) {
        const lp = lampPlacements[i];
        const active = eraFloat >= lp.minEra - 0.15;
        if (!active) {
          poleMesh.setMatrixAt(i, zeroMat);
          bulbMesh.setMatrixAt(i, zeroMat);
          continue;
        }
        const h = lp.isCobra ? 1.55 : 1.08;
        dummy.position.set(lp.x, lp.y, lp.z);
        dummy.rotation.set(0, lp.rotY, 0);
        dummy.scale.set(1, h, 1);
        dummy.updateMatrix();
        poleMesh.setMatrixAt(i, dummy.matrix);

        const armOff = lp.isCobra ? 0.24 : 0.0;
        dummy.position.set(
          lp.x + Math.sin(lp.rotY) * armOff,
          lp.y + h + 0.04,
          lp.z + Math.cos(lp.rotY) * armOff
        );
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(lp.isCobra ? 1.15 : 0.92);
        dummy.updateMatrix();
        bulbMesh.setMatrixAt(i, dummy.matrix);
      }
      poleMesh.instanceMatrix.needsUpdate = true;
      bulbMesh.instanceMatrix.needsUpdate = true;
    }
  };

  const updateTraffic = (wallTime: number, eraFloat: number) => {
    if (!carBodyMesh || !headMesh || !tailMesh) return;
    const activeTraffic = eraFloat >= minTrafficEra - 0.1;
    carBodyMesh.visible = activeTraffic;
    headMesh.visible = activeTraffic;
    tailMesh.visible = activeTraffic;
    if (!activeTraffic) return;

    const trafficRamp = smoothstep(minTrafficEra - 0.1, minTrafficEra + 0.65, eraFloat);
    const activeCap = Math.floor(trafficAgents.length * trafficRamp);

    for (let i = 0; i < trafficAgents.length; i++) {
      const ag = trafficAgents[i];
      const lane = trafficLanes[ag.laneIdx];
      if (i >= activeCap || eraFloat < lane.minEra - 0.1) {
        carBodyMesh.setMatrixAt(i, zeroMat);
        headMesh.setMatrixAt(i, zeroMat);
        tailMesh.setMatrixAt(i, zeroMat);
        continue;
      }

      const rawDist = (ag.phase * lane.totalLen + wallTime * ag.speed * ag.direction) % lane.totalLen;
      const dist = rawDist < 0 ? rawDist + lane.totalLen : rawDist;

      // Walk segment cumulative distance
      let acc = 0;
      let segIdx = 0;
      let localT = 0;
      for (let s = 0; s < lane.segLengths.length; s++) {
        const sl = lane.segLengths[s];
        if (acc + sl >= dist || s === lane.segLengths.length - 1) {
          segIdx = s;
          localT = sl > 1e-4 ? clamp01((dist - acc) / sl) : 0;
          break;
        }
        acc += sl;
      }

      const p0 = lane.pts[segIdx];
      const p1 = lane.pts[segIdx + 1];
      const dx = p1[0] - p0[0];
      const dz = p1[1] - p0[1];
      const sl = Math.max(1e-4, lane.segLengths[segIdx]);
      const tx = (dx / sl) * ag.direction;
      const tz = (dz / sl) * ag.direction;
      // Right-hand lane lateral offset
      const rx = -tz;
      const rz = tx;

      const x = p0[0] + dx * localT + rx * lane.laneOffset;
      const z = p0[1] + dz * localT + rz * lane.laneOffset;
      const y = heightFn(x, z) + yOffset + 0.04;
      const yaw = Math.atan2(tx, tz);

      dummy.position.set(x, y, z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(ag.width, ag.height, ag.length);
      dummy.updateMatrix();
      carBodyMesh.setMatrixAt(i, dummy.matrix);

      // Front warm headlights bar
      const halfL = ag.length * 0.51;
      dummy.position.set(x + tx * halfL, y + ag.height * 0.42, z + tz * halfL);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(ag.width * 0.78, 0.048, 0.048);
      dummy.updateMatrix();
      headMesh.setMatrixAt(i, dummy.matrix);

      // Rear ruby taillights bar
      dummy.position.set(x - tx * halfL, y + ag.height * 0.44, z - tz * halfL);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(ag.width * 0.76, 0.045, 0.045);
      dummy.updateMatrix();
      tailMesh.setMatrixAt(i, dummy.matrix);
    }

    carBodyMesh.instanceMatrix.needsUpdate = true;
    headMesh.instanceMatrix.needsUpdate = true;
    tailMesh.instanceMatrix.needsUpdate = true;
  };

  evaluate(4.0);
  updateTraffic(0, 4.0);

  return {
    group,
    lampPositions,
    evaluate,
    updateTraffic,
    stats: {
      roadSegments: validSegments,
      lampCount: lampPlacements.length,
      trafficCount: actualTrafficCount,
    },
  };
}

// ============================================================================
// 6. buildRealWaterAndParks — OSM Parks, Trees, Plazas, Piers & Bulkheads
// ============================================================================

export interface RealWaterAndParksOptions {
  heightFn?: (x: number, z: number) => number;
  excludeZones?: ExcludeZone[];
  waterLevel?: number;
  pierElevation?: number;
  /** Trees scattered per 10 sq diorama units of park area (default 0.90) */
  parkTreeDensity?: number;
  /** Hard cap on instanced park trees (default 320) */
  maxParkTrees?: number;
  /** Nocturnal botanical foliage palette (defaults to rich matte dark greens!) */
  treePalette?: string[];
  /** Park lawn color (default '#32482c') */
  parkColor?: THREE.ColorRepresentation;
  /** Public plaza stone color (default '#928a7e') */
  plazaColor?: THREE.ColorRepresentation;
  /** Pier surface style (default 'timber') */
  pierStyle?: 'timber' | 'concrete';
  /** Build sculpted seawall bulkhead edges along pier/land/park borders (default true) */
  buildBulkheads?: boolean;
  /** Park pathway lamp spacing along park perimeters (default 6.5) */
  parkLampSpacing?: number;
  /** Extra explicit tree positions to add to the smooth-normal instanced canopy mesh */
  extraTrees?: Array<{ x: number; z: number; scale?: number; colorHex?: string }>;
  seed?: number;
}

export interface RealWaterAndParksHandle {
  group: THREE.Group;
  /** All park pathway & harbor pier lamp positions — merge into createStreetlightRadianceMap! */
  lampPositions: StreetlightPoint[];
  evaluate(eraFloat: number): void;
  stats: {
    parkCount: number;
    plazaCount: number;
    pierCount: number;
    treeCount: number;
    lampCount: number;
  };
}

/**
 * Triangulates a 2D XZ polygon into a terrain-conforming horizontal mesh with crisp UV scale.
 */
function buildPolygonPatchGeometry(
  pts: Array<[number, number]>,
  yEval: (x: number, z: number) => number,
  uvScale = 0.25
): THREE.BufferGeometry | null {
  if (pts.length < 3) return null;
  const contour = pts.map(([x, z]) => new THREE.Vector2(x, z));
  const faces = THREE.ShapeUtils.triangulateShape(contour, []);
  if (faces.length === 0) return null;

  const positions = new Float32Array(pts.length * 3);
  const normals = new Float32Array(pts.length * 3);
  const uvs = new Float32Array(pts.length * 2);

  for (let i = 0; i < pts.length; i++) {
    const [x, z] = pts[i];
    positions[i * 3] = x;
    positions[i * 3 + 1] = yEval(x, z);
    positions[i * 3 + 2] = z;
    normals[i * 3] = 0;
    normals[i * 3 + 1] = 1;
    normals[i * 3 + 2] = 0;
    uvs[i * 2] = x * uvScale;
    uvs[i * 2 + 1] = z * uvScale;
  }

  const indices: number[] = [];
  for (let f = 0; f < faces.length; f++) {
    const [a, b, c] = faces[f];
    // Ensure upward-facing winding (+Y normal) in XZ plane
    const ax = pts[a][0];
    const az = pts[a][1];
    const bx = pts[b][0];
    const bz = pts[b][1];
    const cx = pts[c][0];
    const cz = pts[c][1];
    const crossY = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    if (crossY >= 0) {
      indices.push(a, b, c);
    } else {
      indices.push(a, c, b);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Builds a smooth-normal organic multi-puff resin tree canopy geometry (ZERO crystal icosahedron faceting!)
 */
function buildSmoothMultiPuffCanopyGeometry(): THREE.BufferGeometry {
  const puffs = [
    { x: 0, y: 1.05, z: 0, r: 0.56 },
    { x: 0.36, y: 0.80, z: 0.24, r: 0.42 },
    { x: -0.34, y: 0.82, z: 0.28, r: 0.40 },
    { x: 0.14, y: 0.78, z: -0.38, r: 0.42 },
    { x: -0.28, y: 0.74, z: -0.24, r: 0.38 },
  ];

  const geos: THREE.BufferGeometry[] = [];
  for (let p = 0; p < puffs.length; p++) {
    const pf = puffs[p];
    const g = new THREE.SphereGeometry(pf.r, 10, 8);
    const pos = g.attributes.position;
    const norm = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const bump = 1.0 + 0.10 * Math.sin(vx * 6.0 + p * 1.9) * Math.cos(vz * 5.6 + vy * 4.1);
      const px = vx * bump;
      const py = vy * 0.84 * bump;
      const pz = vz * bump;
      pos.setXYZ(i, px + pf.x, py + pf.y, pz + pf.z);

      const invL = 1.0 / Math.max(1e-5, Math.hypot(px, py * 1.18, pz));
      norm[i * 3] = px * invL;
      norm[i * 3 + 1] = py * 1.18 * invL;
      norm[i * 3 + 2] = pz * invL;
    }
    g.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
    geos.push(g);
  }
  return mergeSimpleGeometries(geos)!;
}

export function buildRealWaterAndParks(
  scope: DisposableScope,
  kits: SceneKits,
  polygons: RealPolygon[],
  opts: RealWaterAndParksOptions = {}
): RealWaterAndParksHandle {
  const heightFn = opts.heightFn ?? (() => 0);
  const waterLevel = opts.waterLevel ?? 0.0;
  const pierElev = opts.pierElevation ?? 0.42;
  const treeDensity = opts.parkTreeDensity ?? 0.9;
  const maxTrees = opts.maxParkTrees ?? 320;
  const parkLampSpacing = opts.parkLampSpacing ?? 6.5;
  const buildBulkheads = opts.buildBulkheads ?? true;
  const rng = createRng(opts.seed ?? 1886);

  const treePalette = opts.treePalette ?? ['#2a4225', '#334d2c', '#243a20', '#3d5832', '#2f4829'];

  const group = new THREE.Group();
  group.name = 'real_water_and_parks';

  const parkMat = kits.materials.createResinMaterial(
    {
      color: opts.parkColor ?? '#324a2b',
      roughness: 0.92,
      metalness: 0.0,
      resinGrain: 0.09,
      creviceStrength: 0.24,
      dryBrushStrength: 0.05,
      rimStrength: 0.14,
      wettable: true,
    },
    scope
  );
  const plazaMat = kits.materials.createSurfaceMaterial(
    'limestone',
    {
      color: opts.plazaColor ?? '#8b8478',
      roughness: 0.88,
      repeat: [4, 4],
      creviceStrength: 0.22,
      dryBrushStrength: 0.08,
      isGroundSurface: true,
    },
    scope
  );
  const pierMat = kits.materials.createSurfaceMaterial(
    opts.pierStyle === 'concrete' ? 'limestone' : 'timber_plank',
    {
      color: opts.pierStyle === 'concrete' ? '#8c8880' : '#7a5c42',
      roughness: 0.88,
      repeat: [2, 2],
      creviceStrength: 0.28,
      isGroundSurface: true,
    },
    scope
  );
  const bulkheadMat = kits.materials.createSurfaceMaterial(
    'limestone',
    { color: '#6b675f', roughness: 0.88, creviceStrength: 0.34, dryBrushStrength: 0.14 },
    scope
  );

  const parkGeos: THREE.BufferGeometry[] = [];
  const plazaGeos: THREE.BufferGeometry[] = [];
  const pierGeos: THREE.BufferGeometry[] = [];
  const bulkheadGeos: THREE.BufferGeometry[] = [];

  const treePlacements: Array<{ x: number; y: number; z: number; scale: number; rotY: number; colorHex: string }> = [];
  const bollardPlacements: Array<{ x: number; y: number; z: number }> = [];
  const pilingPlacements: Array<{ x: number; y: number; z: number }> = [];
  const lampPlacements: Array<{ x: number; y: number; z: number; minEra: number }> = [];
  const lampPositions: StreetlightPoint[] = [];

  let parkCount = 0;
  let plazaCount = 0;
  let pierCount = 0;

  for (let i = 0; i < polygons.length; i++) {
    const poly = polygons[i];
    if (poly.pts.length < 3) continue;

    // Bounding box & area estimation
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let area2 = 0;
    for (let k = 0; k < poly.pts.length; k++) {
      const [px, pz] = poly.pts[k];
      const [nx, nz] = poly.pts[(k + 1) % poly.pts.length];
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (pz < minZ) minZ = pz;
      if (pz > maxZ) maxZ = pz;
      area2 += px * nz - nx * pz;
    }
    const area = Math.abs(area2) * 0.5;
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;

    if (poly.kind === 'park') {
      parkCount++;
      const g = buildPolygonPatchGeometry(poly.pts, (x, z) => heightFn(x, z) + 0.045, 0.25);
      if (g) parkGeos.push(g);

      // Scatter dense smooth-normal botanical trees inside park bounds!
      const targetTrees = Math.min(maxTrees - treePlacements.length, Math.max(3, Math.round((area / 10.0) * treeDensity)));
      let placedHere = 0;
      let tries = 0;
      while (placedHere < targetTrees && tries < targetTrees * 7 && treePlacements.length < maxTrees) {
        tries++;
        const tx = minX + rng() * (maxX - minX);
        const tz = minZ + rng() * (maxZ - minZ);
        if (!pointInPolygonXZ(tx, tz, poly.pts)) continue;
        if (isInExcludeZone(tx, tz, opts.excludeZones)) continue;
        const ty = heightFn(tx, tz);
        if (ty < waterLevel + 0.05) continue;
        treePlacements.push({
          x: tx,
          y: ty + 0.02,
          z: tz,
          scale: 0.72 + rng() * 0.58,
          rotY: rng() * Math.PI * 2,
          colorHex: treePalette[Math.floor(rng() * treePalette.length)],
        });
        placedHere++;
      }

      // Warm park pathway lamps tracing park perimeter
      let acc = parkLampSpacing * 0.5;
      for (let k = 0; k < poly.pts.length; k++) {
        const a = poly.pts[k];
        const b = poly.pts[(k + 1) % poly.pts.length];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        let cur = acc;
        while (cur < len) {
          const t = cur / Math.max(1e-4, len);
          const lx = a[0] + (b[0] - a[0]) * t;
          const lz = a[1] + (b[1] - a[1]) * t;
          const ly = heightFn(lx, lz);
          if (ly > waterLevel + 0.05 && !isInExcludeZone(lx, lz, opts.excludeZones)) {
            lampPlacements.push({ x: lx, y: ly + 0.04, z: lz, minEra: poly.minEra ?? 0 });
            lampPositions.push({
              x: lx,
              z: lz,
              radius: 4.2,
              intensity: 0.68,
              color: '#ffbe68',
              minEra: poly.minEra ?? 0,
            });
          }
          cur += parkLampSpacing;
        }
        acc = cur - len;
      }
    } else if (poly.kind === 'plaza') {
      if (isInExcludeZone(cx, cz, opts.excludeZones)) continue;
      plazaCount++;
      const g = buildPolygonPatchGeometry(poly.pts, (x, z) => heightFn(x, z) + 0.055, 0.35);
      if (g) plazaGeos.push(g);
    } else if (poly.kind === 'pier') {
      pierCount++;
      const pierY = waterLevel + pierElev;
      const g = buildPolygonPatchGeometry(poly.pts, () => pierY, 0.45);
      if (g) pierGeos.push(g);

      // Perimeter pier skirt, pilings, bollards & harbor corner lanterns!
      const closed = [...poly.pts, poly.pts[0]];
      if (buildBulkheads) {
        const rim = buildPolylineRibbonGeometry(closed, 0.24, () => pierY, 0.01, 0.5, pierElev + 0.65);
        if (rim) bulkheadGeos.push(rim);
      }

      for (let k = 0; k < poly.pts.length; k++) {
        const a = poly.pts[k];
        const b = poly.pts[(k + 1) % poly.pts.length];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const steps = Math.max(1, Math.floor(len / 1.8));
        for (let s = 0; s < steps; s++) {
          const t = s / steps;
          const px = a[0] + (b[0] - a[0]) * t;
          const pz = a[1] + (b[1] - a[1]) * t;
          pilingPlacements.push({ x: px, y: pierY - 0.55, z: pz });
          if (s % 2 === 0) {
            bollardPlacements.push({ x: px, y: pierY + 0.08, z: pz });
          }
        }
        // Harbor corner lantern at every other pier vertex
        if (k % 2 === 0 && !isInExcludeZone(a[0], a[1], opts.excludeZones)) {
          lampPlacements.push({ x: a[0], y: pierY + 0.02, z: a[1], minEra: poly.minEra ?? 0 });
          lampPositions.push({
            x: a[0],
            z: a[1],
            radius: 4.5,
            intensity: 0.78,
            color: '#ffb454',
            minEra: poly.minEra ?? 0,
          });
        }
      }
    } else if (poly.kind === 'land' && buildBulkheads) {
      // Sculpted granite coastal seawall bulkhead tracing real shoreline!
      const closed = [...poly.pts, poly.pts[0]];
      const wall = buildPolylineRibbonGeometry(
        closed,
        0.28,
        (x, z) => Math.max(waterLevel + 0.22, heightFn(x, z)),
        0.04,
        0.5,
        0.72
      );
      if (wall) bulkheadGeos.push(wall);
    }
  }

  // Merge Extra Caller-Requested Trees
  if (opts.extraTrees) {
    for (const et of opts.extraTrees) {
      treePlacements.push({
        x: et.x,
        y: heightFn(et.x, et.z) + 0.02,
        z: et.z,
        scale: et.scale ?? 0.9,
        rotY: rng() * Math.PI * 2,
        colorHex: et.colorHex ?? treePalette[Math.floor(rng() * treePalette.length)],
      });
    }
  }

  const addLayer = (geos: THREE.BufferGeometry[], mat: THREE.Material, order: number) => {
    const merged = mergeSimpleGeometries(geos);
    if (!merged) return;
    scope.trackGeometry(merged);
    const m = new THREE.Mesh(merged, mat);
    m.receiveShadow = true;
    m.castShadow = false;
    m.renderOrder = order;
    group.add(m);
  };

  addLayer(parkGeos, parkMat, 1);
  addLayer(plazaGeos, plazaMat, 1);
  addLayer(pierGeos, pierMat, 2);
  addLayer(bulkheadGeos, bulkheadMat, 2);

  const dummy = new THREE.Object3D();

  // Instanced Smooth-Normal Botanical Trees (2 draw calls total for hundreds of trees!)
  if (treePlacements.length > 0) {
    const trunkGeo = new THREE.CylinderGeometry(0.06, 0.11, 0.72, 6);
    trunkGeo.translate(0, 0.36, 0);
    scope.trackGeometry(trunkGeo);

    const canopyGeo = buildSmoothMultiPuffCanopyGeometry();
    scope.trackGeometry(canopyGeo);

    const trunkMat = kits.materials.createResinMaterial(
      { color: '#4d3828', roughness: 0.92, creviceStrength: 0.35 },
      scope
    );
    const canopyMat = kits.materials.createResinMaterial(
      {
        color: '#ffffff',
        roughness: 0.92,
        metalness: 0.0,
        resinGrain: 0.09,
        creviceStrength: 0.28,
        dryBrushStrength: 0.04,
        rimStrength: 0.14,
        wettable: true,
      },
      scope
    );

    const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, treePlacements.length);
    const canopyMesh = new THREE.InstancedMesh(canopyGeo, canopyMat, treePlacements.length);
    trunkMesh.castShadow = false;
    canopyMesh.castShadow = true;
    canopyMesh.receiveShadow = true;
    trunkMesh.frustumCulled = false;
    canopyMesh.frustumCulled = false;

    const cTmp = new THREE.Color();
    for (let i = 0; i < treePlacements.length; i++) {
      const t = treePlacements[i];
      dummy.position.set(t.x, t.y, t.z);
      dummy.rotation.set(0, t.rotY, 0);
      dummy.scale.setScalar(t.scale);
      dummy.updateMatrix();
      trunkMesh.setMatrixAt(i, dummy.matrix);
      canopyMesh.setMatrixAt(i, dummy.matrix);
      cTmp.set(t.colorHex);
      canopyMesh.setColorAt(i, cTmp);
    }
    trunkMesh.instanceMatrix.needsUpdate = true;
    canopyMesh.instanceMatrix.needsUpdate = true;
    if (canopyMesh.instanceColor) canopyMesh.instanceColor.needsUpdate = true;
    group.add(trunkMesh, canopyMesh);
  }

  // Instanced Pier Pilings & Bollards (1 draw call each!)
  if (pilingPlacements.length > 0) {
    const pileGeo = new THREE.CylinderGeometry(0.075, 0.085, 1.4, 6);
    scope.trackGeometry(pileGeo);
    const pileMat = kits.materials.createResinMaterial({ color: '#3b2e24', roughness: 0.92 }, scope);
    const pileMesh = new THREE.InstancedMesh(pileGeo, pileMat, pilingPlacements.length);
    for (let i = 0; i < pilingPlacements.length; i++) {
      const p = pilingPlacements[i];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      pileMesh.setMatrixAt(i, dummy.matrix);
    }
    pileMesh.instanceMatrix.needsUpdate = true;
    group.add(pileMesh);
  }

  if (bollardPlacements.length > 0) {
    const bolGeo = new THREE.CylinderGeometry(0.06, 0.075, 0.18, 6);
    scope.trackGeometry(bolGeo);
    const bolMat = kits.materials.createResinMaterial({ color: '#2b2e33', roughness: 0.65, metalness: 0.45 }, scope);
    const bolMesh = new THREE.InstancedMesh(bolGeo, bolMat, bollardPlacements.length);
    for (let i = 0; i < bollardPlacements.length; i++) {
      const p = bollardPlacements[i];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bolMesh.setMatrixAt(i, dummy.matrix);
    }
    bolMesh.instanceMatrix.needsUpdate = true;
    group.add(bolMesh);
  }

  // Instanced Park & Pier Lamps (2 draw calls!)
  if (lampPlacements.length > 0) {
    const pGeo = new THREE.CylinderGeometry(0.02, 0.032, 0.92, 6);
    pGeo.translate(0, 0.46, 0);
    scope.trackGeometry(pGeo);
    const gGeo = new THREE.SphereGeometry(0.075, 6, 6);
    scope.trackGeometry(gGeo);
    const pMat = kits.materials.createResinMaterial({ color: '#282d32', metalness: 0.65, roughness: 0.45 }, scope);
    const gMat = kits.materials.createEmissiveMaterial('#ffbe64', 2.75, scope, true);

    const pMesh = new THREE.InstancedMesh(pGeo, pMat, lampPlacements.length);
    const gMesh = new THREE.InstancedMesh(gGeo, gMat, lampPlacements.length);
    for (let i = 0; i < lampPlacements.length; i++) {
      const lp = lampPlacements[i];
      dummy.position.set(lp.x, lp.y, lp.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      pMesh.setMatrixAt(i, dummy.matrix);

      dummy.position.set(lp.x, lp.y + 0.96, lp.z);
      dummy.updateMatrix();
      gMesh.setMatrixAt(i, dummy.matrix);
    }
    pMesh.instanceMatrix.needsUpdate = true;
    gMesh.instanceMatrix.needsUpdate = true;
    group.add(pMesh, gMesh);
  }

  const evaluate = (_eraFloat: number) => {
    // Parks, piers & coastal bulkheads stay gracefully grounded across eras;
    // lamp radiance automatically tracks ResinMaterialKit uNightFactor & uEmissiveBoost!
  };

  return {
    group,
    lampPositions,
    evaluate,
    stats: {
      parkCount,
      plazaCount,
      pierCount,
      treeCount: treePlacements.length,
      lampCount: lampPlacements.length,
    },
  };
}

// ============================================================================
// 7. createStreetlightRadianceMap — Top-Down 2D Baked Radiance Texture
//    Directly inspired by @servasyy_ai's `bakeStreetLight` with l / (1 + 0.55*l)
//    overlap compression so dense intersections glow richly without blowing out!
// ============================================================================

export interface StreetlightRadianceOptions {
  /** Texture resolution (default 512) */
  resolution?: number;
  /** Default lamp influence radius in diorama units (default 4.8) */
  defaultRadius?: number;
  /** Default warm tungsten lamp color (default '#ffbe62') */
  defaultColor?: THREE.ColorRepresentation;
  /** Overlap soft-compression coefficient k in l / (1 + k * l) (default 0.55) */
  compression?: number;
  /** Optional filter: only bake lamps with minEra <= maxEra */
  maxEra?: number;
}

export interface StreetlightRadianceHandle {
  texture: THREE.DataTexture;
  bounds: WorldBounds2D;
  lampCount: number;
  /** Binds this baked radiance map onto kits.materials (feeds buildings, roads, terrain & water!) */
  apply(kits: SceneKits, strength?: number): void;
}

export function createStreetlightRadianceMap(
  scope: DisposableScope,
  lampPositions: StreetlightPoint[],
  worldBounds: WorldBounds2D = { minX: -44, minZ: -44, maxX: 44, maxZ: 44 },
  opts: StreetlightRadianceOptions = {}
): StreetlightRadianceHandle {
  const res = opts.resolution ?? 512;
  const defRadius = opts.defaultRadius ?? 4.2;
  const champagneSodium = new THREE.Color('#ffe0b2');
  const defColor = new THREE.Color(opts.defaultColor ?? '#ffe0b2');
  const compK = opts.compression ?? 0.72;
  const maxEra = opts.maxEra ?? 99;

  const spanX = Math.max(1e-3, worldBounds.maxX - worldBounds.minX);
  const spanZ = Math.max(1e-3, worldBounds.maxZ - worldBounds.minZ);
  const invSpanX = 1.0 / spanX;
  const invSpanZ = 1.0 / spanZ;
  const pxPerUnitX = res * invSpanX;
  const pxPerUnitZ = res * invSpanZ;

  // Linear float accumulation buffer (RGB)
  const accum = new Float32Array(res * res * 3);
  const cTmp = new THREE.Color();
  let bakedCount = 0;

  for (let i = 0; i < lampPositions.length; i++) {
    const lp = lampPositions[i];
    if ((lp.minEra ?? 0) > maxEra) continue;

    const u = (lp.x - worldBounds.minX) * invSpanX;
    const v = (lp.z - worldBounds.minZ) * invSpanZ;
    if (u < -0.15 || u > 1.15 || v < -0.15 || v > 1.15) continue;

    bakedCount++;
    // Tighten lamp radius by 55% (x0.45) for crisp localized curb pools — ZERO wide orange halos!
    const rad = Math.max(0.65, (lp.radius ?? defRadius) * 0.45);
    // Cut per-lamp baked energy by 75% (x0.25) so asphalt stays dark & lamps sparkle like jewels
    const inten = (lp.intensity ?? 0.85) * 0.25;
    if (lp.color !== undefined) {
      cTmp.set(lp.color);
    } else {
      cTmp.copy(defColor);
    }
    // Gently desaturate harsh orange-yellow lamp hues toward realistic soft champagne-sodium (#ffe0b2)
    cTmp.lerp(champagneSodium, 0.52);

    const lr = cTmp.r * inten;
    const lg = cTmp.g * inten;
    const lb = cTmp.b * inten;

    const cx = u * res;
    const cz = v * res;
    const rxPx = Math.ceil(rad * pxPerUnitX);
    const rzPx = Math.ceil(rad * pxPerUnitZ);

    const x0 = Math.max(0, Math.floor(cx - rxPx));
    const x1 = Math.min(res - 1, Math.ceil(cx + rxPx));
    const z0 = Math.max(0, Math.floor(cz - rzPx));
    const z1 = Math.min(res - 1, Math.ceil(cz + rzPx));

    const invR2 = 1.0 / Math.max(1e-4, rad * rad);
    // Tight Gaussian core (0.34*R) for realistic streetlamp pools right under poles
    const sigmaInv = 1.0 / (2.0 * (rad * 0.34) * (rad * 0.34));

    for (let pz = z0; pz <= z1; pz++) {
      const wz = worldBounds.minZ + ((pz + 0.5) / res) * spanZ;
      const dz = wz - lp.z;
      const dz2 = dz * dz;
      const rowOff = pz * res;

      for (let px = x0; px <= x1; px++) {
        const wx = worldBounds.minX + ((px + 0.5) / res) * spanX;
        const dx = wx - lp.x;
        const d2 = dx * dx + dz2;
        if (d2 >= rad * rad) continue;

        const normD = Math.sqrt(d2 * invR2);
        const edgeWin = 1.0 - smoothstep(0.58, 1.0, normD);
        const falloff = Math.exp(-d2 * sigmaInv) * edgeWin;
        const idx3 = (rowOff + px) * 3;
        accum[idx3] += lr * falloff;
        accum[idx3 + 1] += lg * falloff;
        accum[idx3 + 2] += lb * falloff;
      }
    }
  }

  // Smooth overlap compression `l / (1 + compK * l)` packed cleanly 1:1 linear [0..1.0] into RGBA8
  const pixels = new Uint8Array(res * res * 4);
  for (let i = 0; i < res * res; i++) {
    const r = accum[i * 3];
    const g = accum[i * 3 + 1];
    const b = accum[i * 3 + 2];
    const peak = Math.max(r, g, b);
    const comp = peak > 1e-5 ? 1.0 / (1.0 + compK * peak) : 1.0;

    const er = Math.min(255, Math.max(0, Math.round(r * comp * 255)));
    const eg = Math.min(255, Math.max(0, Math.round(g * comp * 255)));
    const eb = Math.min(255, Math.max(0, Math.round(b * comp * 255)));
    pixels[i * 4] = er;
    pixels[i * 4 + 1] = eg;
    pixels[i * 4 + 2] = eb;
    pixels[i * 4 + 3] = 255;
  }

  const texture = new THREE.DataTexture(pixels, res, res, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.flipY = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  scope.trackTexture(texture);

  const bounds: WorldBounds2D = { ...worldBounds };

  return {
    texture,
    bounds,
    lampCount: bakedCount,
    apply(kits: SceneKits, strength = 1.0) {
      kits.materials.setStreetLightMap(texture, bounds, strength);
    },
  };
}
