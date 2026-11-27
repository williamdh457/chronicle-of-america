import * as THREE from 'three';
import type { DisposableScope } from './DisposableScope';
import type { ResinMaterialKit } from './ResinMaterialKit';
import type { PlinthMode } from './contracts';

export interface BiomeWeights {
  /** Base terrain: grass / meadow / dune (0..1) */
  grass: number;
  /** Rock / sandstone cliff / exposed granite (0..1) */
  rock: number;
  /** Sand / shoreline / desert floor (0..1) */
  sand: number;
  /** Cobblestone / dirt road / highway corridor (0..1) */
  road: number;
  /** Stone plaza / urban parcel / concrete pad (0..1) */
  plaza: number;
}

export interface SeamlessTerrainConfig {
  /** Total outer radial mesh radius for seamless horizon feathering (default 76) */
  outerRadius?: number;
  /** Radius of the sculpted dark-walnut museum plinth when plinthMode === 'plinth' (default 33) */
  plinthRadius?: number;
  radialRings?: number;
  angularSegments?: number;
  heightFn: (x: number, z: number) => number;
  biomeFn: (x: number, z: number) => BiomeWeights;
  palette?: {
    grass?: THREE.ColorRepresentation;
    rock?: THREE.ColorRepresentation;
    sand?: THREE.ColorRepresentation;
    roadEarly?: THREE.ColorRepresentation;
    roadModern?: THREE.ColorRepresentation;
    plaza?: THREE.ColorRepresentation;
    soilStrata?: THREE.ColorRepresentation;
  };
}

export interface SeamlessTerrainHandle {
  group: THREE.Group;
  terrainMesh: THREE.Mesh;
  plinthGroup: THREE.Group;
  uniforms: Record<string, THREE.IUniform>;
  setPlinthMode(mode: PlinthMode, dt?: number): void;
  setEraPaving(pavingMix: number): void;
  setHorizonColor(color: THREE.Color): void;
}

export interface MiniatureWaterConfig {
  outerRadius?: number;
  plinthRadius?: number;
  waterLevel?: number;
  heightFn: (x: number, z: number) => number;
  shallowColor?: THREE.ColorRepresentation;
  deepColor?: THREE.ColorRepresentation;
  foamColor?: THREE.ColorRepresentation;
}

export interface ReflectionLightSpec {
  position: THREE.Vector3;
  color: THREE.Color;
  intensity: number;
}

export interface MiniatureWaterHandle {
  mesh: THREE.Mesh;
  uniforms: Record<string, THREE.IUniform>;
  setPlinthMix(mix: number): void;
  setHorizonColor(color: THREE.Color): void;
  setSun(direction: THREE.Vector3, color: THREE.Color, nightFactor: number): void;
  setReflectionLights(lights: ReflectionLightSpec[]): void;
  update(wallTime: number): void;
}

const MAX_REFLECT_LIGHTS = 12;

/**
 * Seamless Radial Continuous Terrain + Museum Walnut Cutaway Plinth +
 * Beer-Lambert Miniature Water Shader with Multi-Light Waterfront Reflection Ribbons.
 */
export class TerrainWaterKit {
  public readonly materials: ResinMaterialKit;

  constructor(materials: ResinMaterialKit) {
    this.materials = materials;
  }

  public createSeamlessTerrain(
    cfg: SeamlessTerrainConfig,
    scope?: DisposableScope
  ): SeamlessTerrainHandle {
    const outerR = cfg.outerRadius ?? 76;
    const plinthR = cfg.plinthRadius ?? 33;
    const rings = cfg.radialRings ?? 76;
    const segs = cfg.angularSegments ?? 112;

    const group = new THREE.Group();

    // Build continuous polar radial disc (denser inside plinthR for crisp miniature details!)
    const vertCount = 1 + rings * segs;
    const positions = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const biomeA = new Float32Array(vertCount * 3); // grass, rock, sand
    const biomeB = new Float32Array(vertCount * 3); // road, plaza, radialDist

    const setVert = (idx: number, x: number, z: number) => {
      const y = cfg.heightFn(x, z);
      const b = cfg.biomeFn(x, z);
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;
      uvs[idx * 2] = x * 0.08;
      uvs[idx * 2 + 1] = z * 0.08;
      biomeA[idx * 3] = b.grass;
      biomeA[idx * 3 + 1] = b.rock;
      biomeA[idx * 3 + 2] = b.sand;
      biomeB[idx * 3] = b.road;
      biomeB[idx * 3 + 1] = b.plaza;
      biomeB[idx * 3 + 2] = Math.hypot(x, z);
    };

    setVert(0, 0, 0);
    let vi = 1;
    for (let r = 1; r <= rings; r++) {
      // Nonlinear radial distribution: 70% of rings inside plinthR for high micro-detail
      const frac = r / rings;
      const rad =
        frac <= 0.72
          ? (frac / 0.72) * plinthR
          : plinthR + Math.pow((frac - 0.72) / 0.28, 1.35) * (outerR - plinthR);
      for (let s = 0; s < segs; s++) {
        const theta = (s / segs) * Math.PI * 2;
        setVert(vi++, Math.cos(theta) * rad, Math.sin(theta) * rad);
      }
    }

    const indices: number[] = [];
    // Center fan
    for (let s = 0; s < segs; s++) {
      const next = (s + 1) % segs;
      indices.push(0, 1 + next, 1 + s);
    }
    // Concentric quads
    for (let r = 1; r < rings; r++) {
      const rowA = 1 + (r - 1) * segs;
      const rowB = 1 + r * segs;
      for (let s = 0; s < segs; s++) {
        const next = (s + 1) % segs;
        const a0 = rowA + s;
        const a1 = rowA + next;
        const b0 = rowB + s;
        const b1 = rowB + next;
        indices.push(a0, a1, b1);
        indices.push(a0, b1, b0);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setAttribute('aBiomeA', new THREE.BufferAttribute(biomeA, 3));
    geo.setAttribute('aBiomeB', new THREE.BufferAttribute(biomeB, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    scope?.trackGeometry(geo);

    const pal = cfg.palette ?? {};
    const terrainUniforms: Record<string, THREE.IUniform> = {
      uGrassColor: { value: new THREE.Color(pal.grass ?? '#4e6340') },
      uRockColor: { value: new THREE.Color(pal.rock ?? '#7f6c58') },
      uSandColor: { value: new THREE.Color(pal.sand ?? '#b89f78') },
      uRoadEarlyColor: { value: new THREE.Color(pal.roadEarly ?? '#7b6852') },
      uRoadModernColor: { value: new THREE.Color(pal.roadModern ?? '#373c44') },
      uPlazaColor: { value: new THREE.Color(pal.plaza ?? '#8f877b') },
      uEraPaving: { value: 0.0 },
      uPlinthMix: { value: 0.0 },
      uPlinthRadius: { value: plinthR },
      uOuterRadius: { value: outerR },
      uTerrainHorizonColor: { value: new THREE.Color('#070c17') },
    };

    const mat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.86,
      metalness: 0.02,
      normalMap: this.materials.textures.getSurface('resin_grain').normalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
    });

    const shared = this.materials.sharedUniforms;
    mat.customProgramCacheKey = () => 'seamless_resin_terrain_v2';
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, terrainUniforms, {
        uRevealCenter: shared.uRevealCenter,
        uRevealRadius: shared.uRevealRadius,
        uRevealSoftness: shared.uRevealSoftness,
        uWetness: shared.uWetness,
        uNightFactor: shared.uNightFactor,
        uEmissiveBoost: shared.uEmissiveBoost,
        uTime: shared.uTime,
        uCreviceColor: shared.uCreviceColor,
        uStreetLightMap: shared.uStreetLightMap,
        uStreetLightBounds: shared.uStreetLightBounds,
        uStreetLightStrength: shared.uStreetLightStrength,
      });

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute vec3 aBiomeA;
          attribute vec3 aBiomeB;
          varying vec3 vTerrWorldPos;
          varying vec3 vTerrWorldNorm;
          varying vec3 vBiomeA;
          varying vec3 vBiomeB;`
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
          vec4 twp = modelMatrix * vec4(transformed, 1.0);
          vTerrWorldPos = twp.xyz;
          vTerrWorldNorm = normalize(mat3(modelMatrix) * objectNormal);
          vBiomeA = aBiomeA;
          vBiomeB = aBiomeB;`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vTerrWorldPos;
          varying vec3 vTerrWorldNorm;
          varying vec3 vBiomeA;
          varying vec3 vBiomeB;
          uniform vec3 uGrassColor;
          uniform vec3 uRockColor;
          uniform vec3 uSandColor;
          uniform vec3 uRoadEarlyColor;
          uniform vec3 uRoadModernColor;
          uniform vec3 uPlazaColor;
          uniform float uEraPaving;
          uniform float uPlinthMix;
          uniform float uPlinthRadius;
          uniform float uOuterRadius;
          uniform vec3 uTerrainHorizonColor;
          uniform vec3 uRevealCenter;
          uniform float uRevealRadius;
          uniform float uRevealSoftness;
          uniform float uWetness;
          uniform float uNightFactor;
          uniform float uEmissiveBoost;
          uniform float uTime;
          uniform vec3 uCreviceColor;
          uniform sampler2D uStreetLightMap;
          uniform vec4 uStreetLightBounds;
          uniform float uStreetLightStrength;

          float tHash(vec2 p) {
            return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
          }
          float tNoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(tHash(i), tHash(i + vec2(1.0, 0.0)), f.x),
              mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), f.x),
              f.y
            );
          }
          float tFbm(vec2 p) {
            float v = 0.0;
            float a = 0.5;
            for (int i = 0; i < 4; i++) {
              v += a * tNoise(p);
              p = p * 2.03 + vec2(17.1, 31.7);
              a *= 0.5;
            }
            return v;
          }`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float radDist = length(vTerrWorldPos.xz);
          if (uPlinthMix > 0.5 && radDist > uPlinthRadius + 0.08) {
            discard;
          }

          vec2 wp = vTerrWorldPos.xz;
          float nMacro = tFbm(wp * 0.09);
          float nMid = tFbm(wp * 0.34);
          float nMicro = tNoise(wp * 2.8);

          // Organic FBM-feathered biome weights (ZERO rectangular seams!)
          float edgeJitter = (nMid - 0.5) * 0.24;
          float wGrass = max(0.001, vBiomeA.x + edgeJitter * 0.6);
          float wRock = max(0.0, vBiomeA.y + (1.0 - clamp(vTerrWorldNorm.y, 0.0, 1.0)) * 0.65 + edgeJitter * 0.5);
          float wSand = max(0.0, vBiomeA.z - edgeJitter * 0.4);
          float wRoad = smoothstep(0.18, 0.72, vBiomeB.x + edgeJitter * 0.35);
          float wPlaza = smoothstep(0.18, 0.72, vBiomeB.y + edgeJitter * 0.35);

          float natSum = wGrass + wRock + wSand;
          vec3 natCol = (uGrassColor * wGrass + uRockColor * wRock + uSandColor * wSand) / natSum;
          float camDist = length(cameraPosition - vTerrWorldPos);
          float detailFade = 1.0 - smoothstep(22.0, 58.0, camDist);

          // Hand-painted mottled acrylic variation, mowed turf grain & geological strata
          float strata = sin(vTerrWorldPos.y * 4.5 + nMacro * 3.0) * 0.5 + 0.5;
          float grassRatio = clamp(wGrass / natSum, 0.0, 1.0);
          float mowStripe = sin(wp.x * 1.45 + nMacro * 1.4) * 0.5 + 0.5;
          float cloverMottle = tFbm(wp * 0.85);
          natCol *= (0.86 + nMacro * 0.24 + (nMicro - 0.5) * 0.08);
          natCol *= mix(1.0, 0.93 + mowStripe * 0.07 + (cloverMottle - 0.5) * 0.14, grassRatio * detailFade);
          natCol = mix(natCol, natCol * (0.85 + strata * 0.32), clamp(wRock / natSum, 0.0, 1.0));

          // Road: dirt/cobble -> matte aggregate asphalt with fwidth-safe tar crack seams
          vec3 roadCol = mix(uRoadEarlyColor, uRoadModernColor, uEraPaving);
          float aggGrain = (tNoise(wp * 7.5) - 0.5) * 0.14 * detailFade;
          float tarCrack = smoothstep(0.955, 0.992, 1.0 - abs(tFbm(wp * 0.58) - 0.5) * 2.0) * uEraPaving * detailFade;
          roadCol *= (0.91 + nMicro * 0.14 + aggGrain);
          roadCol *= (1.0 - tarCrack * 0.24);

          // Plaza: fwidth anti-aliased flagstone joints & per-slab warm tonal variation
          vec2 slabUv = wp * 1.15;
          vec2 slabId = floor(slabUv);
          vec2 slabF = fract(slabUv);
          vec2 slabFw = max(fwidth(slabUv), vec2(0.002));
          vec2 jointEdge = smoothstep(vec2(0.0), slabFw * 1.8 + 0.025, min(slabF, 1.0 - slabF));
          float jointMask = 1.0 - min(jointEdge.x, jointEdge.y);
          float slabTone = 0.93 + tHash(slabId) * 0.14;
          vec3 plazaCol = uPlazaColor * (0.89 + nMid * 0.18) * mix(1.0, slabTone * (1.0 - jointMask * 0.26), detailFade);

          vec3 col = mix(natCol, plazaCol, wPlaza);
          col = mix(col, roadCol, wRoad);

          // Dry-brushed subtle ridge highlight on cliffs & curbs
          float ridge = clamp(length(fwidth(vTerrWorldNorm)) * 1.4, 0.0, 1.0);
          col = mix(col, vec3(0.98, 0.94, 0.85), ridge * 0.10);

          // Dynamic rain wetness gently darkens roads & plazas without turning them black
          float wetSurface = uWetness * (0.30 + 0.70 * max(wRoad, wPlaza));
          col *= (1.0 - wetSurface * 0.24);

          diffuseColor.rgb = col;`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          float roadPlaza = max(smoothstep(0.2, 0.7, vBiomeB.x), smoothstep(0.2, 0.7, vBiomeB.y));
          float puddle = smoothstep(0.42, 0.80, tFbm(vTerrWorldPos.xz * 0.45));
          float wetSmooth = uWetness * (0.25 + 0.75 * roadPlaza) * puddle;
          // Restrained 0.38 rain roughness floor preserves asphalt/brick texture tooth (zero mirror-wet trap!)
          roughnessFactor = mix(0.88, 0.38, wetSmooth * 0.84);`
        )
        .replace(
          '#include <dithering_fragment>',
          `// Baked 2D top-down Streetlight Radiance Map — restrained tight pools on roads/plazas, OFF in daylight!
          vec2 slTerrUv = (vTerrWorldPos.xz - uStreetLightBounds.xy) / max(uStreetLightBounds.zw, vec2(0.001));
          if (slTerrUv.x > 0.002 && slTerrUv.x < 0.998 && slTerrUv.y > 0.002 && slTerrUv.y < 0.998) {
            vec3 slRaw = texture2D(uStreetLightMap, slTerrUv).rgb;
            float slNight = smoothstep(0.24, 0.72, uNightFactor) * uEmissiveBoost * uStreetLightStrength;
            // Keep National Mall lawns, parks & riverbanks deep nocturnal green/stone while road corridors glow crisply
            float roadSurfaceMask = max(smoothstep(0.24, 0.70, vBiomeB.x), smoothstep(0.30, 0.76, vBiomeB.y) * 0.48);
            float surfaceGate = mix(0.09, 1.0, roadSurfaceMask);
            vec3 slPool = slRaw * slNight * surfaceGate * 1.85;
            slPool = slPool / (1.0 + slPool * 2.6);
            float upFacing = 0.45 + 0.55 * clamp(vTerrWorldNorm.y, 0.0, 1.0);
            gl_FragColor.rgb += (diffuseColor.rgb * 0.78 + vec3(0.14, 0.115, 0.08)) * slPool * upFacing;
          }

          // Live GPU nocturnal horizon guard (immune to stale CPU sharedUniforms across dual-rig dissolves!)
          vec3 effTerrHor = uTerrainHorizonColor;
          if (uNightFactor > 0.65) {
            float hg = smoothstep(0.65, 0.84, uNightFactor);
            float hLum = dot(effTerrHor, vec3(0.2126, 0.7152, 0.0722));
            float maxHLum = mix(0.14, 0.015, hg);
            if (hLum > maxHLum) {
              effTerrHor *= mix(1.0, maxHLum / max(hLum, 0.0001), hg);
            }
            if (effTerrHor.r > effTerrHor.b * 1.12) {
              effTerrHor = mix(effTerrHor, vec3(0.003, 0.007, 0.025), hg * 0.78);
            }
          }

          // Seamless radial horizon atmospheric feathering in Horizon Cinema mode
          float rDist = length(vTerrWorldPos.xz);
          float featherNoise = (tFbm(vTerrWorldPos.xz * 0.065) - 0.5) * 6.5;
          float hFade = smoothstep(uPlinthRadius * 1.06, uOuterRadius * 0.92, rDist + featherNoise);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, effTerrHor, hFade * (1.0 - uPlinthMix));

          // Anchor Spotlight radial awakening (airy sky haze by day — zero dark reveal void!)
          if (uRevealRadius < 180.0) {
            float aDist = length(vTerrWorldPos.xz - uRevealCenter.xz);
            float rev = 1.0 - smoothstep(max(0.0, uRevealRadius - uRevealSoftness), uRevealRadius + 0.5, aDist);
            float warmRing = smoothstep(max(0.0, uRevealRadius - uRevealSoftness), uRevealRadius - uRevealSoftness * 0.3, aDist) * rev;
            float revNight = smoothstep(0.22, 0.72, uNightFactor);
            vec3 revVoid = effTerrHor * mix(0.96, 0.52, revNight);
            gl_FragColor.rgb = mix(revVoid, gl_FragColor.rgb + vec3(0.20, 0.11, 0.03) * warmRing * mix(0.35, 1.0, revNight), rev);
          }
          #include <dithering_fragment>`
        );
    };

    scope?.trackMaterial(mat);
    const terrainMesh = new THREE.Mesh(geo, mat);
    terrainMesh.receiveShadow = true;
    terrainMesh.castShadow = false;
    group.add(terrainMesh);

    // Sculpted Smithsonian Dark-Walnut & Soil-Strata Museum Cutaway Plinth (toggled via plinthMode)
    const plinthGroup = this.buildMuseumPlinth(plinthR, cfg.heightFn, pal.soilStrata ?? '#4c382b', scope);
    plinthGroup.visible = false;
    group.add(plinthGroup);

    let curPlinthMix = 0;
    const setPlinthMode = (mode: PlinthMode, dt?: number) => {
      const target = mode === 'plinth' ? 1 : 0;
      if (dt === undefined) {
        curPlinthMix = target;
      } else {
        curPlinthMix += (target - curPlinthMix) * Math.min(1, dt * 7.5);
      }
      terrainUniforms.uPlinthMix.value = curPlinthMix;
      plinthGroup.visible = curPlinthMix > 0.02;
      plinthGroup.position.y = (1 - curPlinthMix) * -3.5;
    };

    return {
      group,
      terrainMesh,
      plinthGroup,
      uniforms: terrainUniforms,
      setPlinthMode,
      setEraPaving(pavingMix: number) {
        terrainUniforms.uEraPaving.value = Math.max(0, Math.min(1, pavingMix));
      },
      setHorizonColor(color: THREE.Color) {
        (terrainUniforms.uTerrainHorizonColor.value as THREE.Color).copy(color);
      },
    };
  }

  private buildMuseumPlinth(
    radius: number,
    heightFn: (x: number, z: number) => number,
    soilColor: THREE.ColorRepresentation,
    scope?: DisposableScope
  ): THREE.Group {
    const group = new THREE.Group();
    const segs = 96;
    const baseY = -4.2;

    // 1. Cutaway earth-strata skirt matching exact perimeter terrain elevation
    const skirtPos = new Float32Array((segs + 1) * 2 * 3);
    const skirtUv = new Float32Array((segs + 1) * 2 * 2);
    const skirtIdx: number[] = [];

    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const theta = u * Math.PI * 2;
      const x = Math.cos(theta) * radius;
      const z = Math.sin(theta) * radius;
      const topY = Math.max(-1.6, heightFn(x, z));

      const topI = i * 2;
      const botI = i * 2 + 1;
      skirtPos[topI * 3] = x;
      skirtPos[topI * 3 + 1] = topY;
      skirtPos[topI * 3 + 2] = z;
      skirtPos[botI * 3] = x;
      skirtPos[botI * 3 + 1] = baseY + 1.1;
      skirtPos[botI * 3 + 2] = z;

      skirtUv[topI * 2] = u * 12;
      skirtUv[topI * 2 + 1] = 1;
      skirtUv[botI * 2] = u * 12;
      skirtUv[botI * 2 + 1] = 0;

      if (i < segs) {
        skirtIdx.push(topI, botI, botI + 2);
        skirtIdx.push(topI, botI + 2, topI + 2);
      }
    }

    const skirtGeo = new THREE.BufferGeometry();
    skirtGeo.setAttribute('position', new THREE.BufferAttribute(skirtPos, 3));
    skirtGeo.setAttribute('uv', new THREE.BufferAttribute(skirtUv, 2));
    skirtGeo.setIndex(skirtIdx);
    skirtGeo.computeVertexNormals();
    scope?.trackGeometry(skirtGeo);

    const soilMat = this.materials.createSurfaceMaterial(
      'red_sandstone',
      { color: soilColor, roughness: 0.92, side: THREE.DoubleSide },
      scope
    );
    const skirtMesh = new THREE.Mesh(skirtGeo, soilMat);
    group.add(skirtMesh);

    // 2. Beveled Smithsonian Dark-Walnut Exhibition Base
    const walnutMat = this.materials.createWalnutMaterial(scope);
    const brassMat = this.materials.createBrassMaterial(scope);

    const upperBevel = new THREE.Mesh(
      new THREE.CylinderGeometry(radius + 0.35, radius + 1.05, 1.25, 72),
      walnutMat
    );
    upperBevel.position.y = baseY + 0.55;
    group.add(upperBevel);

    const lowerBase = new THREE.Mesh(
      new THREE.CylinderGeometry(radius + 1.05, radius + 1.55, 1.3, 72),
      walnutMat
    );
    lowerBase.position.y = baseY - 0.72;
    group.add(lowerBase);

    // 3. Recessed Brushed Antique-Brass Trim Ring
    const brassRing = new THREE.Mesh(
      new THREE.TorusGeometry(radius + 0.92, 0.09, 10, 96),
      brassMat
    );
    brassRing.rotation.x = Math.PI / 2;
    brassRing.position.y = baseY + 0.05;
    group.add(brassRing);

    const lowerBrass = new THREE.Mesh(
      new THREE.TorusGeometry(radius + 1.48, 0.07, 10, 96),
      brassMat
    );
    lowerBrass.rotation.x = Math.PI / 2;
    lowerBrass.position.y = baseY - 1.32;
    group.add(lowerBrass);

    scope?.trackObject(group, { trackMaterials: true });
    return group;
  }

  // --------------------------------------------------------------------------
  // Beer-Lambert Miniature Water Shader with Multi-Light Waterfront Ribbons
  // --------------------------------------------------------------------------

  public createMiniatureWater(
    cfg: MiniatureWaterConfig,
    scope?: DisposableScope
  ): MiniatureWaterHandle {
    const outerR = cfg.outerRadius ?? 76;
    const plinthR = cfg.plinthRadius ?? 33;
    const waterLevel = cfg.waterLevel ?? 0.0;
    const rings = 56;
    const segs = 96;

    const vertCount = 1 + rings * segs;
    const positions = new Float32Array(vertCount * 3);
    const depths = new Float32Array(vertCount);

    const setV = (idx: number, x: number, z: number) => {
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = waterLevel;
      positions[idx * 3 + 2] = z;
      depths[idx] = waterLevel - cfg.heightFn(x, z);
    };

    setV(0, 0, 0);
    let vi = 1;
    for (let r = 1; r <= rings; r++) {
      const f = r / rings;
      const rad = f <= 0.7 ? (f / 0.7) * plinthR : plinthR + ((f - 0.7) / 0.3) * (outerR - plinthR);
      for (let s = 0; s < segs; s++) {
        const th = (s / segs) * Math.PI * 2;
        setV(vi++, Math.cos(th) * rad, Math.sin(th) * rad);
      }
    }

    const indices: number[] = [];
    for (let s = 0; s < segs; s++) {
      const next = (s + 1) % segs;
      indices.push(0, 1 + next, 1 + s);
    }
    for (let r = 1; r < rings; r++) {
      const a = 1 + (r - 1) * segs;
      const b = 1 + r * segs;
      for (let s = 0; s < segs; s++) {
        const next = (s + 1) % segs;
        indices.push(a + s, a + next, b + next);
        indices.push(a + s, b + next, b + s);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aWaterDepth', new THREE.BufferAttribute(depths, 1));
    geo.setIndex(indices);
    scope?.trackGeometry(geo);

    const reflectLightPos: THREE.Vector4[] = Array.from(
      { length: MAX_REFLECT_LIGHTS },
      () => new THREE.Vector4(0, 5, 0, 0)
    );
    const reflectLightCol: THREE.Color[] = Array.from(
      { length: MAX_REFLECT_LIGHTS },
      () => new THREE.Color('#ffbe6b')
    );

    const shared = this.materials.sharedUniforms;
    const uniforms: Record<string, THREE.IUniform> = {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.4, 0.7, 0.5).normalize() },
      uSunColor: { value: new THREE.Color('#ffd8a6') },
      uNightFactor: { value: 0.82 },
      uShallowColor: { value: new THREE.Color(cfg.shallowColor ?? '#28646e') },
      uDeepColor: { value: new THREE.Color(cfg.deepColor ?? '#08182e') },
      uFoamColor: { value: new THREE.Color(cfg.foamColor ?? '#dfd8cc') },
      uHorizonColor: { value: new THREE.Color('#070c17') },
      uPlinthMix: { value: 0.0 },
      uPlinthRadius: { value: plinthR },
      uOuterRadius: { value: outerR },
      uRevealCenter: shared.uRevealCenter,
      uRevealRadius: shared.uRevealRadius,
      uRevealSoftness: shared.uRevealSoftness,
      uWetness: shared.uWetness,
      uEmissiveBoost: shared.uEmissiveBoost,
      uStreetLightMap: shared.uStreetLightMap,
      uStreetLightBounds: shared.uStreetLightBounds,
      uStreetLightStrength: shared.uStreetLightStrength,
      uReflectCount: { value: 0 },
      uReflectPos: { value: reflectLightPos },
      uReflectCol: { value: reflectLightCol },
    };

    const mat = new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute float aWaterDepth;
        varying vec3 vWorldPos;
        varying float vDepth;
        uniform float uTime;

        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          // Subtle miniature surface breathing near open water
          float waveAmp = smoothstep(0.0, 1.2, aWaterDepth) * 0.045;
          wp.y += sin(wp.x * 0.55 + uTime * 1.4) * cos(wp.z * 0.48 - uTime * 1.1) * waveAmp;
          vWorldPos = wp.xyz;
          vDepth = aWaterDepth;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vWorldPos;
        varying float vDepth;
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform float uNightFactor;
        uniform vec3 uShallowColor;
        uniform vec3 uDeepColor;
        uniform vec3 uFoamColor;
        uniform vec3 uHorizonColor;
        uniform float uPlinthMix;
        uniform float uPlinthRadius;
        uniform float uOuterRadius;
        uniform vec3 uRevealCenter;
        uniform float uRevealRadius;
        uniform float uRevealSoftness;
        uniform float uWetness;
        uniform float uEmissiveBoost;
        uniform sampler2D uStreetLightMap;
        uniform vec4 uStreetLightBounds;
        uniform float uStreetLightStrength;
        uniform int uReflectCount;
        uniform vec4 uReflectPos[${MAX_REFLECT_LIGHTS}];
        uniform vec3 uReflectCol[${MAX_REFLECT_LIGHTS}];

        float wHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float wNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(wHash(i), wHash(i + vec2(1.0, 0.0)), f.x),
            mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }
        float wFbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
          for (int i = 0; i < 3; i++) {
            v += a * wNoise(p);
            p = rot * p * 2.05 + vec2(13.7, 29.3);
            a *= 0.5;
          }
          return v;
        }

        void main() {
          if (vDepth < -0.14) discard;
          float rDist = length(vWorldPos.xz);
          if (uPlinthMix > 0.5 && rDist > uPlinthRadius) discard;

          // Organic multi-octave tabletop capillary micro-ripples (ZERO diagonal sine striping!)
          vec2 uvA = vWorldPos.xz * 0.44 + vec2(uTime * 0.14, uTime * 0.09);
          vec2 uvB = vWorldPos.xz * 0.96 + vec2(-uTime * 0.11, uTime * 0.15);
          vec2 uvC = vWorldPos.xz * 2.15 + vec2(uTime * 0.19, -uTime * 0.13);
          float fA = wFbm(uvA);
          float fB = wFbm(uvB);
          float fC = wNoise(uvC);

          // Localized organic raindrop rings only during active rain
          vec2 rainCell = fract(vWorldPos.xz * 0.72) - 0.5;
          float rainSeed = wHash(floor(vWorldPos.xz * 0.72));
          float rainPhase = fract(uTime * 1.15 + rainSeed);
          float rainRing = exp(-pow((length(rainCell) - rainPhase * 0.44) * 18.0, 2.0)) * (1.0 - rainPhase);
          float rainRipple = uWetness * rainRing * 0.085;

          vec3 N = normalize(vec3(
            (fA - 0.5) * 0.24 + (fB - 0.5) * 0.16 + (fC - 0.5) * 0.08 + rainRipple,
            1.0,
            (fB - 0.5) * 0.24 + (fC - 0.5) * 0.14 - (fA - 0.5) * 0.08 - rainRipple
          ));
          vec3 V = normalize(cameraPosition - vWorldPos);
          vec2 viewDirXZ = normalize(vWorldPos.xz - cameraPosition.xz + vec2(1e-5));

          // Beer-Lambert depth absorption tint:
          // Sunlit coastal cerulean-turquoise / deep sapphire by day -> rich jewel midnight indigo by night!
          float orgDepth = vDepth + (fA - 0.5) * 0.24 + (fB - 0.5) * 0.12;
          float absorb = 1.0 - exp(-max(0.0, orgDepth) * 0.78);
          float dayAmt = 1.0 - smoothstep(0.18, 0.68, uNightFactor);
          vec3 dayShallow = mix(vec3(0.045, 0.22, 0.28), uShallowColor * 2.1 + vec3(0.02, 0.08, 0.10), 0.52);
          vec3 dayDeep = mix(vec3(0.014, 0.068, 0.145), uDeepColor * 2.4 + vec3(0.012, 0.052, 0.115), 0.45);
          vec3 nightShallow = uShallowColor * 0.28;
          vec3 nightDeep = uDeepColor * 0.78;
          vec3 shallowTint = mix(nightShallow, dayShallow, dayAmt);
          vec3 deepTint = mix(nightDeep, dayDeep, dayAmt);
          vec3 waterCol = mix(shallowTint, deepTint, absorb);

          // Live GPU nocturnal horizon guard using water's own synced uNightFactor (immune to stale CPU sharedUniforms!)
          vec3 effHor = uHorizonColor;
          if (uNightFactor > 0.65) {
            float whg = smoothstep(0.65, 0.84, uNightFactor);
            float whLum = dot(effHor, vec3(0.2126, 0.7152, 0.0722));
            float wMaxLum = mix(0.14, 0.015, whg);
            if (whLum > wMaxLum) {
              effHor *= mix(1.0, wMaxLum / max(whLum, 0.0001), whg);
            }
            if (effHor.r > effHor.b * 1.12) {
              effHor = mix(effHor, vec3(0.003, 0.007, 0.025), whg * 0.78);
            }
          }

          // Fresnel sky reflection: airy azure reflection by day, restrained dark jewel-indigo by night
          float fresnel = pow(1.0 - max(dot(N, V), 0.0), 4.2);
          vec3 nightSkyRefl = effHor * 0.75 + vec3(0.015, 0.030, 0.058);
          vec3 daySkyRefl = mix(
            effHor * 0.62 + vec3(0.04, 0.12, 0.22),
            uSunColor * 0.28 + effHor * 0.52,
            0.28
          );
          vec3 skyRefl = mix(nightSkyRefl, daySkyRefl, dayAmt);
          waterCol = mix(
            waterCol,
            skyRefl,
            clamp(fresnel * mix(0.62, 0.74, dayAmt) + mix(0.05, 0.10, dayAmt), 0.0, 0.76)
          );

          // Crisp directional sun / moon specular glint + silky daytime micro-wave sheen
          vec3 L = normalize(uSunDir);
          vec3 H = normalize(L + V);
          float ndh = max(dot(N, H), 0.0);
          float specSharp = pow(ndh, mix(68.0, 140.0, dayAmt)) * mix(0.38, 0.92, dayAmt);
          float specBroad = pow(ndh, 24.0) * 0.16 * dayAmt;
          waterCol += uSunColor * (specSharp + specBroad);

          // Directional vertical-column waterfront reflection ribbons (strong at night/twilight, subtle by day)
          vec3 reflSum = vec3(0.0);
          float shimmerOrganic = smoothstep(0.24, 0.84, fB * 0.55 + fC * 0.45);
          for (int i = 0; i < ${MAX_REFLECT_LIGHTS}; i++) {
            if (i >= uReflectCount) break;
            vec3 lp = uReflectPos[i].xyz;
            float lInt = min(uReflectPos[i].w, 2.2);
            if (lInt <= 0.001) continue;

            vec3 toLight = lp - vWorldPos;
            float distXZ = length(toLight.xz);
            vec2 lightDirXZ = toLight.xz / max(distXZ, 0.001);

            // Narrow reflection column strictly along camera-to-light alignment + subtle shoreline kiss
            float align = max(0.0, dot(viewDirXZ, lightDirXZ));
            float colStreak = pow(align, 12.0) * exp(-distXZ * 0.13);
            float nearKiss = exp(-distXZ * 0.42) * 0.24;

            vec3 lDir = normalize(toLight);
            vec3 rH = normalize(lDir + V);
            float glint = pow(max(dot(N, rH), 0.0), 42.0) * exp(-distXZ * 0.09);

            float contrib = (colStreak * (0.45 + 1.15 * shimmerOrganic) + glint * 1.1 + nearKiss) * lInt * 0.28;
            reflSum += uReflectCol[i] * contrib;
          }
          // Soft energy shoulder keeps dark harbors jewel-indigo while daytime stays clean coastal blue
          reflSum *= mix(1.0, 0.22, dayAmt);
          waterCol += reflSum / (1.0 + reflSum * 0.78);

          // Baked 2D Streetlight Radiance shoreline kiss (OFF in daylight, restrained shimmer on dark navy water)
          vec2 slWUv = (vWorldPos.xz - uStreetLightBounds.xy) / max(uStreetLightBounds.zw, vec2(0.001));
          if (slWUv.x > 0.002 && slWUv.x < 0.998 && slWUv.y > 0.002 && slWUv.y < 0.998) {
            vec3 slW = texture2D(uStreetLightMap, slWUv).rgb;
            float slNight = smoothstep(0.24, 0.72, uNightFactor) * uEmissiveBoost * uStreetLightStrength;
            float shoreKiss = smoothstep(1.35, 0.0, orgDepth);
            vec3 slWaterGlow = slW * shoreKiss * slNight * 0.22;
            slWaterGlow = slWaterGlow / (1.0 + slWaterGlow * 2.0);
            waterCol += slWaterGlow * (0.45 + 0.55 * shimmerOrganic);
          }

          // Delicate organic shoreline foam lace (crisp sunlit surf by day, soft nocturnal lace by night)
          float foamMask = smoothstep(-0.02, 0.09, orgDepth) * (1.0 - smoothstep(0.09, 0.36, orgDepth));
          float foamLace = smoothstep(0.38, 0.78, fA * 0.52 + fB * 0.48);
          float wavePulse = 0.72 + 0.28 * sin(orgDepth * 9.0 - uTime * 1.6 + fA * 5.0);
          vec3 foamLit = uFoamColor * mix(0.20, 0.86, dayAmt);
          float foamWeight = mix(0.46, 0.64, dayAmt);
          waterCol = mix(waterCol, foamLit, clamp(foamMask * foamLace * wavePulse * foamWeight, 0.0, foamWeight));

          // Smooth radial horizon feathering (Horizon mode)
          float fNoise = (wFbm(vWorldPos.xz * 0.065) - 0.5) * 6.0;
          float hFade = smoothstep(uPlinthRadius * 1.06, uOuterRadius * 0.92, rDist + fNoise);
          waterCol = mix(waterCol, effHor, hFade * (1.0 - uPlinthMix));

          // Anchor spotlight radial reveal (airy sky mist by day — zero dark void!)
          if (uRevealRadius < 180.0) {
            float aDist = length(vWorldPos.xz - uRevealCenter.xz);
            float rev = 1.0 - smoothstep(max(0.0, uRevealRadius - uRevealSoftness), uRevealRadius + 0.5, aDist);
            float revNight = smoothstep(0.22, 0.72, uNightFactor);
            waterCol = mix(effHor * mix(0.96, 0.52, revNight), waterCol, rev);
          }

          float shoreAlpha = smoothstep(-0.08, 0.18, orgDepth);
          gl_FragColor = vec4(waterCol, shoreAlpha * 0.96);
        }
      `,
    });
    scope?.trackMaterial(mat);

    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 3;

    return {
      mesh,
      uniforms,
      setPlinthMix(mix: number) {
        uniforms.uPlinthMix.value = mix;
      },
      setHorizonColor(color: THREE.Color) {
        (uniforms.uHorizonColor.value as THREE.Color).copy(color);
      },
      setSun(direction: THREE.Vector3, color: THREE.Color, nightFactor: number) {
        (uniforms.uSunDir.value as THREE.Vector3).copy(direction).normalize();
        (uniforms.uSunColor.value as THREE.Color).copy(color);
        uniforms.uNightFactor.value = nightFactor;
      },
      setReflectionLights(lights: ReflectionLightSpec[]) {
        const count = Math.min(MAX_REFLECT_LIGHTS, lights.length);
        uniforms.uReflectCount.value = count;
        for (let i = 0; i < count; i++) {
          const l = lights[i];
          reflectLightPos[i].set(l.position.x, l.position.y, l.position.z, l.intensity);
          reflectLightCol[i].copy(l.color);
        }
      },
      update(wallTime: number) {
        uniforms.uTime.value = wallTime;
      },
    };
  }
}
