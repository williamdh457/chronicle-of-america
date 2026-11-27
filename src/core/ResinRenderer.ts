import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type {
  ColorGradePreset,
  EraTransitionPhase,
  LightingState,
  SplitCompareState,
  StudioOverrides,
  WeatherType,
} from './contracts';

const GRADE_PALETTES: Record<
  ColorGradePreset,
  { shadows: string; highlights: string; sat: number; con: number; nightTop: string; nightHor: string }
> = {
  colonial_candle: {
    shadows: '#09101f',
    highlights: '#ffe5b8',
    sat: 1.08,
    con: 1.09,
    nightTop: '#040814',
    nightHor: '#0a1428',
  },
  gaslamp_amber: {
    shadows: '#081020',
    highlights: '#ffe4b4',
    sat: 1.08,
    con: 1.09,
    nightTop: '#050a18',
    nightHor: '#0b152c',
  },
  deco_noir: {
    shadows: '#07111f',
    highlights: '#ffe0a4',
    sat: 1.12,
    con: 1.11,
    nightTop: '#040916',
    nightHor: '#0a162a',
  },
  kodachrome: {
    shadows: '#0a1022',
    highlights: '#ffe9ce',
    sat: 1.15,
    con: 1.10,
    nightTop: '#050918',
    nightHor: '#0d162e',
  },
  modern_sapphire: {
    shadows: '#060f20',
    highlights: '#fff3de',
    sat: 1.10,
    con: 1.09,
    nightTop: '#040816',
    nightHor: '#0a152c',
  },
  space_amber: {
    shadows: '#070f1e',
    highlights: '#ffdfa8',
    sat: 1.12,
    con: 1.10,
    nightTop: '#040814',
    nightHor: '#0b152a',
  },
  atlas_walnut: {
    shadows: '#070f20',
    highlights: '#fff1d8',
    sat: 1.08,
    con: 1.08,
    nightTop: '#040814',
    nightHor: '#0a1428',
  },
};

/**
 * Shared museum-grade era lighting synthesizer for all micro-dioramas.
 * Keeps EVERY night era locked to a deep, crisp nocturnal midnight-navy sky (#050a18 -> #0b152c)
 * so warm amber streetlights, glowing skyscraper windows, neon marquees, fireworks & rocket fire
 * pop with jewel-like hand-painted resin contrast, while One-Day transitions sweep cleanly
 * through golden sunset (#e08a52) and crisp warm museum daylight blue (#b8cde0).
 */
export function buildStandardEraLighting(params: {
  gradePreset: ColorGradePreset;
  baseNightFactor: number;
  baseWeather: WeatherType;
  baseWeatherIntensity: number;
  transitionPhase: EraTransitionPhase;
  overrides: StudioOverrides;
  bloomBase?: number;
}): LightingState {
  const pal = GRADE_PALETTES[params.gradePreset];
  const activeWeather: WeatherType =
    params.overrides.weather !== 'auto' ? params.overrides.weather : params.baseWeather;
  const weatherInt =
    params.overrides.weather !== 'auto'
      ? params.overrides.weather === 'clear'
        ? 0
        : 0.85
      : params.baseWeatherIntensity;

  // Compute live solar height & azimuth from baseNightFactor, manual 24h override, or One-Day transition
  let dayFactor = THREE.MathUtils.clamp(1.0 - params.baseNightFactor, 0, 1);
  const baseSkyMix = THREE.MathUtils.smoothstep(dayFactor, 0.24, 0.88);
  const baseGoldenPhase = THREE.MathUtils.clamp((dayFactor - 0.32) / 0.56, 0, 1);
  const baseGolden =
    Math.sin(baseGoldenPhase * Math.PI) * (1.0 - THREE.MathUtils.smoothstep(dayFactor, 0.76, 0.94));
  let sunAz = Math.PI * 0.78;
  // Crisp sculptural daylight elevation 36°..54° (0.63..0.94 rad), lower raking golden hour & moonlight
  let sunEl = Math.max(0.28, THREE.MathUtils.lerp(0.30, 0.92, baseSkyMix) - baseGolden * 0.16);

  if (params.overrides.timeOfDay !== null) {
    const h = params.overrides.timeOfDay;
    const raw = Math.sin(((h - 6) / 12) * Math.PI);
    dayFactor = Math.max(0, Math.min(1, raw * 1.15));
    sunEl = Math.max(0.18, raw * 0.84 + 0.14);
    sunAz = ((h - 6) / 12) * Math.PI;
  } else if (params.transitionPhase.inTransition && params.transitionPhase.sunElevation > 0.001) {
    // One Day = One Era solar arc (skipped cleanly when sunElevation === 0, e.g. non-strobing micro_evolve!)
    const transDay = params.transitionPhase.sunElevation;
    const transW = THREE.MathUtils.smoothstep(transDay, 0.0, 0.12);
    dayFactor = Math.max(dayFactor, transDay * 0.96);
    sunEl = THREE.MathUtils.lerp(sunEl, 0.20 + transDay * 0.74, transW);
    sunAz = THREE.MathUtils.lerp(sunAz, params.transitionPhase.sunAzimuth, transW);
  }

  const nightFactor = 1.0 - dayFactor;
  // Strictly zero golden/daylight sky wash during hero night holds (nightFactor >= 0.72)!
  const skyDayMix = THREE.MathUtils.smoothstep(dayFactor, 0.24, 0.88);
  const goldenPhase = THREE.MathUtils.clamp((dayFactor - 0.32) / 0.56, 0, 1);
  const goldenHour =
    Math.sin(goldenPhase * Math.PI) * (1.0 - THREE.MathUtils.smoothstep(dayFactor, 0.76, 0.94));

  const sunDirection = new THREE.Vector3(
    Math.cos(sunAz) * Math.cos(sunEl),
    Math.max(0.28, Math.sin(sunEl)),
    Math.sin(sunAz) * Math.cos(sunEl)
  ).normalize();

  // Cool-silver moonlight at night -> warm golden apricot afternoon -> crisp sunlit museum daylight (#fff4df)
  const nightSunCol = new THREE.Color('#a4c6f2');
  const goldenCol = new THREE.Color('#ffb266');
  const noonCol = new THREE.Color('#fff4df');
  const sunColor = nightSunCol
    .clone()
    .lerp(noonCol, skyDayMix)
    .lerp(goldenCol, goldenHour * 0.52);

  // Crisp azure zenith (#2d6fb8) -> airy bright horizon (#bddaf2) with warm apricot (#f4b478) at golden hour
  const skyTopColor = new THREE.Color(pal.nightTop).lerp(
    new THREE.Color('#2d6fb8'),
    skyDayMix * 0.98
  );
  const skyHorizonColor = new THREE.Color(pal.nightHor)
    .lerp(new THREE.Color('#bddaf2'), skyDayMix * 0.96)
    .lerp(new THREE.Color('#f4b478'), goldenHour * 0.46);

  if (activeWeather === 'rain') {
    const rainTint = new THREE.Color('#081222').lerp(new THREE.Color('#869db5'), skyDayMix);
    skyHorizonColor.lerp(rainTint, 0.40);
  } else if (activeWeather === 'snow') {
    const snowTint = new THREE.Color('#0c1a30').lerp(new THREE.Color('#c8daec'), skyDayMix);
    skyHorizonColor.lerp(snowTint, 0.32);
  } else if (activeWeather === 'launch_glow' && nightFactor > 0.52) {
    // Only tint horizon deep indigo-amber during twilight/night launches (keep sunny 1969 Florida morning crisp blue!)
    const lgW = THREE.MathUtils.smoothstep(nightFactor, 0.52, 0.78);
    skyHorizonColor.lerp(new THREE.Color('#191726'), 0.30 * lgW);
  }

  const fogColor = skyHorizonColor.clone();
  const fogDensity =
    activeWeather === 'mist'
      ? 0.0095
      : activeWeather === 'rain' || activeWeather === 'snow'
        ? 0.0068
        : THREE.MathUtils.lerp(0.0032, 0.0046, nightFactor);

  const wetness = activeWeather === 'rain' ? Math.max(0.75, weatherInt) : 0.0;

  return {
    sunDirection,
    sunColor,
    sunIntensity: 1.24 + skyDayMix * 1.56 + goldenHour * 0.22,
    hemiSkyColor: new THREE.Color('#5278b0').lerp(new THREE.Color('#9ec4eb'), skyDayMix),
    hemiGroundColor: new THREE.Color('#2a3b56').lerp(new THREE.Color('#756452'), skyDayMix),
    hemiIntensity: 0.66 + skyDayMix * 0.40,
    ambientColor: new THREE.Color('#283b59').lerp(new THREE.Color('#6b7a8c'), skyDayMix),
    ambientIntensity: 0.34 + skyDayMix * 0.10,
    skyTopColor,
    skyHorizonColor,
    fogColor,
    fogDensity,
    nightFactor,
    wetness,
    bloomStrength: (params.bloomBase ?? 0.42) * (0.26 + nightFactor * 0.74),
    bloomThreshold: 1.24 - nightFactor * 0.06,
    exposure: 1.00 + nightFactor * 0.10,
    gradePreset: params.gradePreset,
    gradeShadows: new THREE.Color(pal.shadows),
    gradeHighlights: new THREE.Color(pal.highlights),
    saturation: pal.sat,
    contrast: pal.con,
    weather: activeWeather,
    weatherIntensity: weatherInt,
  };
}

export interface SceneAtmosphereRig {
  scene: THREE.Scene;
  sunLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  ambientLight: THREE.AmbientLight;
  anchorLight: THREE.PointLight;
  skyDome: THREE.Mesh;
  skyUniforms: Record<string, THREE.IUniform>;
  fog: THREE.FogExp2;
}

export interface CrossDissolveParams {
  /** 0 = pure primary scene, 1 = pure secondary scene */
  blend: number;
  /** 0..1 warm golden-indigo atmospheric mist halo masking scale handoff (never black!) */
  mistVeil: number;
  /** Extra creamy tilt-shift bokeh blur added across transition peak */
  bokehBoost: number;
  mistTint?: THREE.Color;
}

export interface SplitCompareRenderCallbacks {
  prepareLeft: () => LightingState;
  prepareRight: () => LightingState;
  restoreAfter: () => void;
}

// ============================================================================
// Custom GLSL Shaders
// ============================================================================

const CrossDissolveShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tSecondary: { value: null as THREE.Texture | null },
    uCrossBlend: { value: 0.0 },
    uSplitDividerX: { value: -1.0 },
    uMistVeil: { value: 0.0 },
    uMistColor: { value: new THREE.Color('#27324a') },
    uMistGlowColor: { value: new THREE.Color('#d8a65a') },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform sampler2D tSecondary;
    uniform float uCrossBlend;
    uniform float uSplitDividerX;
    uniform float uMistVeil;
    uniform vec3 uMistColor;
    uniform vec3 uMistGlowColor;
    varying vec2 vUv;

    float sanitizeChannel(float x) {
      // Positive in-range finite guard: cleanly maps NaN/-Inf/neg -> 0.0 and +Inf/>24 -> 24.0 in GLSL ES 1.00 & Apple Metal
      float finite = (x >= 0.0 && x <= 24.0) ? x : (x > 24.0 ? 24.0 : 0.0);
      return clamp(finite, 0.0, 24.0);
    }

    vec3 sanitizeHDR(vec3 c) {
      return vec3(sanitizeChannel(c.r), sanitizeChannel(c.g), sanitizeChannel(c.b));
    }

    void main() {
      vec4 colA = texture2D(tDiffuse, vUv);
      vec3 safeA = sanitizeHDR(colA.rgb);
      vec3 hdr = safeA;

      if (uSplitDividerX > 0.0 && uSplitDividerX < 1.0) {
        // Live Dual-RT Split-Screen Era Comparator (left = primaryRT, right = secondaryRT)
        vec4 colB = texture2D(tSecondary, vUv);
        vec3 safeB = sanitizeHDR(colB.rgb);
        hdr = vUv.x < uSplitDividerX ? safeA : safeB;
      } else if (uCrossBlend > 0.001) {
        vec4 colB = texture2D(tSecondary, vUv);
        vec3 safeB = sanitizeHDR(colB.rgb);
        // Smooth linear HDR cross-dissolve (zero black cut!)
        float t = clamp(uCrossBlend, 0.0, 1.0);
        hdr = mix(safeA, safeB, t);
      }

      // Silky cool midnight-indigo optical lens mist halo with delicate brass horizon glint during plunge/ascent peak
      if (uMistVeil > 0.001) {
        vec2 c = vUv - 0.5;
        float rad = length(c * vec2(1.45, 1.0));
        float centerWarm = exp(-rad * rad * 4.2);
        vec3 veilCol = mix(uMistColor, uMistGlowColor * 0.24 + uMistColor * 0.76, centerWarm);
        // Subtle luminous lift rather than opaque fog so silhouettes glide through cool indigo depth
        float mistAlpha = clamp(uMistVeil * (0.36 + 0.34 * smoothstep(0.18, 0.95, rad)), 0.0, 0.70);
        hdr = mix(hdr, veilCol, mistAlpha);
        hdr += uMistGlowColor * centerWarm * uMistVeil * 0.045;
      }

      hdr = sanitizeHDR(hdr);
      gl_FragColor = vec4(hdr, 1.0);
    }
  `,
};

/**
 * Depth-Aware 12-Tap Vogel-Disk Tilt-Shift Miniature Bokeh ShaderPass.
 * Reads 16-bit RG-packed linear view depth so the diorama heart AND tall hero spires
 * (e.g. One WTC, Capitol Dome, Saturn V) piercing high into the upper frame remain
 * 100% RAZOR SHARP while distant background ridges & near foreground edges melt into
 * creamy macro-photography bokeh.
 */
const TiltShiftBokehShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.Texture | null },
    uDepthWeight: { value: 0.0 },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uFocusY: { value: 0.48 },
    uBandWidth: { value: 0.24 },
    uBlurAmount: { value: 0.95 },
    uFocusDepth: { value: 0.35 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform sampler2D tDepth;
    uniform float uDepthWeight;
    uniform vec2 uResolution;
    uniform float uFocusY;
    uniform float uBandWidth;
    uniform float uBlurAmount;
    uniform float uFocusDepth;
    varying vec2 vUv;

    const float GOLDEN_ANGLE = 2.39996323;
    const int TAPS = 12;

    float sampleLinDepth(vec2 uv) {
      vec4 d = texture2D(tDepth, clamp(uv, 0.002, 0.998));
      return d.r + d.g * (1.0 / 255.0);
    }

    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      if (uBlurAmount < 0.015) {
        gl_FragColor = base;
        return;
      }

      // Vertical Scheimpflug focal plane band (generous razor-sharp central zone)
      float dy = abs(vUv.y - uFocusY);
      float effBand = max(uBandWidth, 0.22);
      float bandCoc = smoothstep(effBand * 0.72, effBand * 0.72 + 0.38, dy);

      float coc = bandCoc;
      float dVal = 1.0;

      if (uDepthWeight > 0.005) {
        // Sample 5-tap cross around diorama center to find true hero focal distance (ignoring sky >= 0.985)
        vec2 fc = vec2(0.5, clamp(uFocusY, 0.18, 0.82));
        float dSum = 0.0;
        float dW = 0.0;
        float d0 = sampleLinDepth(fc);
        if (d0 < 0.985) { dSum += d0 * 2.0; dW += 2.0; }
        float d1 = sampleLinDepth(fc + vec2(0.06, 0.0));
        if (d1 < 0.985) { dSum += d1; dW += 1.0; }
        float d2 = sampleLinDepth(fc - vec2(0.06, 0.0));
        if (d2 < 0.985) { dSum += d2; dW += 1.0; }
        float d3 = sampleLinDepth(fc + vec2(0.0, 0.05));
        if (d3 < 0.985) { dSum += d3; dW += 1.0; }
        float d4 = sampleLinDepth(fc - vec2(0.0, 0.05));
        if (d4 < 0.985) { dSum += d4; dW += 1.0; }
        float focusDepth = dW > 0.01 ? (dSum / max(dW, 0.01)) : uFocusDepth;

        dVal = sampleLinDepth(vUv);
        float depthAwareCoc;
        if (dVal < 0.985) {
          // Anything within +/- ~14 diorama units of diorama center (including tall spires reaching screen top!) stays 100% sharp!
          float depthDiff = abs(dVal - focusDepth);
          float depthCoc = smoothstep(0.085, 0.25, depthDiff);
          // Foreground close edges & far background horizons gently feather; center hero mass stays razor crisp
          depthAwareCoc = max(depthCoc * 0.85, bandCoc * smoothstep(0.045, 0.16, depthDiff));
        } else {
          // Open sky: gentle creamy bokeh at extreme edges without bleeding onto sharp spires
          depthAwareCoc = bandCoc * 0.40;
        }
        // Smooth continuous blend between Scheimpflug band and depth-aware CoC (ZERO binary pop!)
        coc = mix(bandCoc, depthAwareCoc, clamp(uDepthWeight, 0.0, 1.0));
      }

      float radiusPx = coc * uBlurAmount * 4.2;
      if (radiusPx < 0.25) {
        gl_FragColor = base;
        return;
      }

      vec2 invRes = 1.0 / max(uResolution, vec2(1.0));
      vec3 acc = base.rgb * 1.25;
      float wSum = 1.25;

      for (int i = 0; i < TAPS; i++) {
        float fi = float(i) + 0.5;
        float r = sqrt(max(fi / float(TAPS), 0.0)) * radiusPx;
        float theta = fi * GOLDEN_ANGLE;
        vec2 sampleUv = clamp(vUv + vec2(cos(theta), sin(theta)) * r * invRes, 0.002, 0.998);
        vec3 s = texture2D(tDiffuse, sampleUv).rgb;

        // Smoothly weighted foreground-spire halo guard (zero pop when uDepthWeight eases 0 <-> 1)
        float depthWeight = 1.0;
        if (uDepthWeight > 0.005) {
          float sDepth = sampleLinDepth(sampleUv);
          if (sDepth + 0.045 < dVal) {
            depthWeight = mix(1.0, 0.08, clamp(uDepthWeight, 0.0, 1.0));
          }
        }

        // Creamy HDR highlight bokeh weighting (distant streetlamps/headlights bloom into orbs!)
        float lum = dot(s, vec3(0.2126, 0.7152, 0.0722));
        float w = (1.0 + smoothstep(0.90, 2.5, lum) * 1.35) * depthWeight;
        acc += s * w;
        wSum += w;
      }

      gl_FragColor = vec4(acc / max(wSum, 1e-5), 1.0);
    }
  `,
};

/**
 * Era Color Grading + Soft Highlight Shoulder + ACESFilmic Tone Mapping +
 * Subtle Cinema Film Grain + Studio Vignette.
 */
const EraGradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uExposure: { value: 1.08 },
    uSaturation: { value: 1.08 },
    uContrast: { value: 1.08 },
    uShadowsTint: { value: new THREE.Color('#070f20') },
    uHighlightsTint: { value: new THREE.Color('#fff2dc') },
    uGrainAmount: { value: 0.008 },
    uVignetteStrength: { value: 0.30 },
    uTime: { value: 0.0 },
    uSplitDividerX: { value: -1.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uExposure;
    uniform float uSaturation;
    uniform float uContrast;
    uniform vec3 uShadowsTint;
    uniform vec3 uHighlightsTint;
    uniform float uGrainAmount;
    uniform float uVignetteStrength;
    uniform float uTime;
    uniform float uSplitDividerX;
    varying vec2 vUv;

    float sanitizeChannel(float x) {
      float finite = (x >= 0.0 && x <= 24.0) ? x : (x > 24.0 ? 24.0 : 0.0);
      return clamp(finite, 0.0, 24.0);
    }

    vec3 sanitizeHDR(vec3 c) {
      return vec3(sanitizeChannel(c.r), sanitizeChannel(c.g), sanitizeChannel(c.b));
    }

    vec3 acesFilm(vec3 x) {
      const float a = 2.51;
      const float b = 0.03;
      const float c = 2.43;
      const float d = 0.59;
      const float e = 0.14;
      vec3 denom = max(x * (c * x + d) + e, vec3(1e-5));
      return clamp((x * (a * x + b)) / denom, 0.0, 1.0);
    }

    float filmHash(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec3 rawCol = sanitizeHDR(texture2D(tDiffuse, vUv).rgb);
      vec3 col = sanitizeHDR(rawCol * max(uExposure, 0.0));

      // Soft highlight shoulder roll-off BEFORE ACES so HDR fireworks/domes never clip to flat white
      float lumaHdr = dot(col, vec3(0.2126, 0.7152, 0.0722));
      if (lumaHdr > 1.35) {
        float targetLuma = 1.35 + (lumaHdr - 1.35) / (1.0 + (lumaHdr - 1.35) * 0.42);
        col *= targetLuma / max(lumaHdr, 0.0001);
      }

      // ACESFilmic tone mapping
      col = acesFilm(col);

      // Clean chromatic split-toning that NEVER lifts deep nocturnal shadows to muddy grey
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float sTintLum = max(0.06, dot(uShadowsTint, vec3(0.2126, 0.7152, 0.0722)));
      vec3 shadowHue = clamp(uShadowsTint / sTintLum, vec3(0.76), vec3(1.24));
      vec3 shadowShift = mix(vec3(1.0), shadowHue, 0.24 * (1.0 - smoothstep(0.015, 0.40, lum)));
      vec3 highShift = mix(vec3(1.0), uHighlightsTint, 0.22 * smoothstep(0.38, 0.95, lum));
      col *= shadowShift * highShift;

      // Contrast & saturation anchored softly around mid-tone without lifting deep blacks
      col = max(vec3(0.0), (col - 0.46) * uContrast + 0.46);
      float gray = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(gray), col, uSaturation);

      // Subtle museum studio vignette
      vec2 vc = (vUv - 0.5) * vec2(1.30, 1.0);
      float vig = 1.0 - smoothstep(0.42, 1.08, dot(vc, vc)) * uVignetteStrength;
      col *= vig;

      // Subtle silky analog film grain (suppressed in deep obsidian night skies to prevent dark-sky speckle!)
      float grainGate = smoothstep(0.014, 0.12, lum);
      float grain = (filmHash(vUv * 960.0 + fract(uTime * 17.3)) - 0.5) * uGrainAmount * grainGate;
      col += grain;

      // Crisp brushed-brass hairline when Split-Screen Comparator is active
      if (uSplitDividerX > 0.0 && uSplitDividerX < 1.0) {
        float distLine = abs(vUv.x - uSplitDividerX);
        if (distLine < 0.0014) {
          col = mix(col, vec3(0.88, 0.68, 0.36), 0.92);
        }
      }

      vec3 outCol = sanitizeHDR(col);
      gl_FragColor = vec4(clamp(outCol, 0.0, 1.0), 1.0);
    }
  `,
};

/**
 * WebGL2 HalfFloat + 4x MSAA HDR Post-Processing Renderer.
 * Supports:
 * 1. Live Dual-Scene HDR Cross-Dissolve (zero fade-to-black during Macro <-> Micro hops)
 * 2. Live Dual-Pass Scissor Split-Screen Era Comparator
 * 3. Selective HDR UnrealBloomPass (threshold 1.05)
 * 4. Depth-Aware 12-Tap Vogel-Disk Tilt-Shift Bokeh
 * 5. Era Split-Tone Color Grading + Soft Highlight Shoulder + ACESFilmic + Film Grain + Vignette
 */
export class ResinRenderer {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly container: HTMLElement;

  private readonly composer: EffectComposer;
  private readonly primaryRT: THREE.WebGLRenderTarget;
  private readonly secondaryRT: THREE.WebGLRenderTarget;
  private readonly depthRT: THREE.WebGLRenderTarget;
  private readonly depthOverrideMaterial: THREE.ShaderMaterial;
  private readonly tmpClearColor = new THREE.Color();
  private readonly tmpNightGuardHor = new THREE.Color('#0b152c');
  private readonly tmpNightGuardTop = new THREE.Color('#050a18');
  private readonly tmpMoonHemi = new THREE.Color('#5278b0');
  private readonly tmpMoonAmb = new THREE.Color('#283b59');
  private readonly tmpNightMist = new THREE.Color('#050c1d');
  private readonly tmpNightMistGlow = new THREE.Color('#7f98c2');
  private readonly tmpEffTop = new THREE.Color();
  private readonly tmpEffHor = new THREE.Color();
  private readonly tmpEffFog = new THREE.Color();

  private readonly blitPass: ShaderPass;
  private readonly bloomPass: UnrealBloomPass;
  private readonly tiltShiftPass: ShaderPass;
  private readonly gradePass: ShaderPass;
  private readonly outputPass: OutputPass;

  private width = 1280;
  private height = 720;
  private dpr = 1.5;

  constructor(container: HTMLElement, maxDpr = 2) {
    this.container = container;
    this.width = Math.max(1, container.clientWidth || window.innerWidth);
    this.height = Math.max(1, container.clientHeight || window.innerHeight);
    this.dpr = Math.min(window.devicePixelRatio || 1, maxDpr);

    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
      alpha: false,
    });
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(this.width, this.height);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.autoClear = true;

    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    const isWebGL2 = this.renderer.capabilities.isWebGL2;
    const msaaSamples = isWebGL2 ? 4 : 0;
    const rw = Math.max(1, Math.floor(this.width * this.dpr));
    const rh = Math.max(1, Math.floor(this.height * this.dpr));

    // HDR Linear Primary & Secondary RenderTargets
    this.primaryRT = new THREE.WebGLRenderTarget(rw, rh, {
      type: THREE.HalfFloatType,
      samples: msaaSamples,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.secondaryRT = new THREE.WebGLRenderTarget(rw, rh, {
      type: THREE.HalfFloatType,
      samples: msaaSamples,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });

    // Lightweight half-res 16-bit RG-packed linear depth target (zero MSAA-depth WebGL2 conflicts across all GPUs)
    this.depthRT = new THREE.WebGLRenderTarget(Math.max(1, Math.floor(rw * 0.5)), Math.max(1, Math.floor(rh * 0.5)), {
      type: THREE.UnsignedByteType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      generateMipmaps: false,
    });
    this.depthOverrideMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uDepthFar: { value: 150.0 },
      },
      vertexShader: /* glsl */ `
        varying float vLinDepth;
        uniform float uDepthFar;
        void main() {
          vec4 pos = vec4(position, 1.0);
          #ifdef USE_INSTANCING
            pos = instanceMatrix * pos;
          #endif
          vec4 mv = modelViewMatrix * pos;
          vLinDepth = clamp(-mv.z / max(uDepthFar, 1e-4), 0.0, 0.999);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vLinDepth;
        void main() {
          float scaled = clamp(vLinDepth, 0.0, 0.999) * 255.0;
          float hi = floor(scaled);
          float lo = fract(scaled);
          gl_FragColor = vec4(hi / 255.0, lo, 0.0, 1.0);
        }
      `,
    });

    // Composer natively allocates HalfFloatType read/write targets sized by (width * dpr, height * dpr)
    this.composer = new EffectComposer(this.renderer);
    this.composer.setPixelRatio(this.dpr);
    this.composer.setSize(this.width, this.height);

    // Stage 1: HDR Blit + Live Dual-Scene Cross-Dissolve + Split-Screen Era Composite + Optical Mist Veil
    const customBlitMat = new THREE.ShaderMaterial({
      uniforms: {
        tPrimary: { value: this.primaryRT.texture },
        tSecondary: { value: this.secondaryRT.texture },
        uCrossBlend: { value: 0.0 },
        uSplitDividerX: { value: -1.0 },
        uMistVeil: { value: 0.0 },
        uMistColor: { value: new THREE.Color('#050c1d') },
        uMistGlowColor: { value: new THREE.Color('#7f98c2') },
      },
      vertexShader: CrossDissolveShader.vertexShader,
      fragmentShader: CrossDissolveShader.fragmentShader
        .replace('uniform sampler2D tDiffuse;', 'uniform sampler2D tPrimary;')
        .replace('texture2D(tDiffuse, vUv)', 'texture2D(tPrimary, vUv)'),
    });
    this.blitPass = new ShaderPass(customBlitMat, 'tUnused');
    this.blitPass.needsSwap = true;
    this.composer.addPass(this.blitPass);

    // Stage 2: Crisp Non-Milky Selective HDR UnrealBloomPass (threshold 1.20)
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(this.width, this.height),
      0.40,
      0.46,
      1.20
    );
    this.composer.addPass(this.bloomPass);

    // Stage 3: Depth-Aware 12-Tap Vogel-Disk Tilt-Shift Bokeh
    this.tiltShiftPass = new ShaderPass(TiltShiftBokehShader);
    this.tiltShiftPass.uniforms.tDepth.value = this.depthRT.texture;
    this.tiltShiftPass.uniforms.uResolution.value.set(rw, rh);
    this.composer.addPass(this.tiltShiftPass);

    // Stage 4: Era Color Grading + Highlight Shoulder + ACESFilmic + Grain + Vignette
    this.gradePass = new ShaderPass(EraGradeShader);
    this.composer.addPass(this.gradePass);

    // Stage 5: Final Linear -> sRGB Output
    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);

    // Keep unused RenderPass import referenced cleanly for TS strictness
    void RenderPass;
  }

  public getMaxAnisotropy(): number {
    return this.renderer.capabilities.getMaxAnisotropy();
  }

  public getSize(): { width: number; height: number; dpr: number } {
    return { width: this.width, height: this.height, dpr: this.dpr };
  }

  public setPixelRatio(dpr: number): void {
    this.dpr = Math.max(0.5, Math.min(2.0, dpr));
    this.renderer.setPixelRatio(this.dpr);
    this.composer.setPixelRatio(this.dpr);
    this.resize(this.width, this.height);
  }

  public resize(width: number, height: number): void {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    const rw = Math.max(1, Math.floor(this.width * this.dpr));
    const rh = Math.max(1, Math.floor(this.height * this.dpr));

    this.renderer.setSize(this.width, this.height, false);
    this.primaryRT.setSize(rw, rh);
    this.secondaryRT.setSize(rw, rh);
    this.depthRT.setSize(Math.max(1, Math.floor(rw * 0.5)), Math.max(1, Math.floor(rh * 0.5)));
    this.composer.setSize(this.width, this.height);
    this.bloomPass.setSize(rw, rh);
    this.tiltShiftPass.uniforms.uResolution.value.set(rw, rh);
  }

  /**
   * Creates a unified Smithsonian atmosphere + lighting + procedural sky dome rig
   * for either the Macro US Atlas or a Micro Diorama Scene.
   */
  public createAtmosphereRig(shadowExtent = 38): SceneAtmosphereRig {
    const scene = new THREE.Scene();
    const fog = new THREE.FogExp2('#070c17', 0.0085);
    scene.fog = fog;
    scene.background = new THREE.Color('#070c17');

    const sunLight = new THREE.DirectionalLight('#ffd7a4', 2.2);
    sunLight.position.set(22, 32, 18);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.near = 2;
    sunLight.shadow.camera.far = 135;
    sunLight.shadow.camera.left = -shadowExtent;
    sunLight.shadow.camera.right = shadowExtent;
    sunLight.shadow.camera.top = shadowExtent;
    sunLight.shadow.camera.bottom = -shadowExtent;
    sunLight.shadow.bias = -0.00045;
    sunLight.shadow.normalBias = 0.035;
    scene.add(sunLight);
    scene.add(sunLight.target);

    const hemiLight = new THREE.HemisphereLight('#56739c', '#291f17', 0.65);
    scene.add(hemiLight);

    const ambientLight = new THREE.AmbientLight('#1f283c', 0.32);
    scene.add(ambientLight);

    // Warm miniature accent light anchored near the permanent anchor landmark
    const anchorLight = new THREE.PointLight('#ffbb66', 2.4, 24, 1.6);
    anchorLight.position.set(0, 4.5, 0);
    scene.add(anchorLight);

    // Unified procedural gradient + starfield sky dome reading exact atmosphere state
    const skyUniforms: Record<string, THREE.IUniform> = {
      uTopColor: { value: new THREE.Color('#050914') },
      uHorizonColor: { value: new THREE.Color('#0f1a2d') },
      uSunDir: { value: new THREE.Vector3(0.4, 0.6, 0.5).normalize() },
      uSunColor: { value: new THREE.Color('#ffcb85') },
      uNightFactor: { value: 0.85 },
      uTime: { value: 0 },
    };

    const skyGeo = new THREE.SphereGeometry(210, 32, 20);
    const skyMat = new THREE.ShaderMaterial({
      uniforms: skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = position / max(length(position), 1e-5);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vWorldDir;
        uniform vec3 uTopColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform float uNightFactor;
        uniform float uTime;

        float starHash(vec3 p) {
          p = fract(p * 0.3183099 + 0.1);
          p *= 17.0;
          return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
        }

        void main() {
          vec3 d = vWorldDir / max(length(vWorldDir), 1e-5);
          vec3 sunD = uSunDir / max(length(uSunDir), 1e-5);
          float h = clamp(d.y * 1.35 + 0.04, 0.0, 1.0);
          vec3 sky = mix(uHorizonColor, uTopColor, pow(max(h, 0.0001), 0.62));

          // Warm solar horizon glow strictly during daylight & golden-hour transitions (ZERO smog at night!)
          float sunDot = clamp(dot(d, sunD), 0.0, 1.0);
          float safeSunDot = max(sunDot, 0.0001);
          float dayGlowScale = 1.0 - smoothstep(0.35, 0.72, uNightFactor);
          float glow = pow(safeSunDot, 16.0) * 0.34 * dayGlowScale;
          float horizonBand = exp(-abs(d.y) * 9.0) * pow(safeSunDot, 3.0) * 0.24 * dayGlowScale;
          sky += uSunColor * (glow + horizonBand);

          // Crisp delicate nocturnal sapphire-silver moonlight aura
          float moonAura = pow(safeSunDot, 42.0) * 0.055 * smoothstep(0.62, 0.90, uNightFactor) * smoothstep(-0.02, 0.16, d.y);
          sky += vec3(0.45, 0.64, 0.95) * moonAura;

          // Restrained jewel-like twilight / midnight starfield
          if (uNightFactor > 0.45 && d.y > 0.04) {
            vec3 cell = floor(d * 185.0);
            float rnd = starHash(cell);
            if (rnd > 0.9942) {
              float twinkle = 0.65 + 0.35 * sin(uTime * 2.2 + rnd * 60.0);
              float starBright = smoothstep(0.45, 0.85, uNightFactor) * smoothstep(0.04, 0.32, d.y) * twinkle;
              sky += vec3(0.95, 0.91, 0.82) * starBright * 0.95;
            }
          }

          gl_FragColor = vec4(sky, 1.0);
        }
      `,
    });

    const skyDome = new THREE.Mesh(skyGeo, skyMat);
    skyDome.frustumCulled = false;
    scene.add(skyDome);

    return {
      scene,
      sunLight,
      hemiLight,
      ambientLight,
      anchorLight,
      skyDome,
      skyUniforms,
      fog,
    };
  }

  public applyLightingToRig(
    rig: SceneAtmosphereRig,
    light: LightingState,
    wallTime: number,
    anchorPos?: THREE.Vector3
  ): void {
    rig.sunLight.position.copy(light.sunDirection).normalize().multiplyScalar(52);
    rig.sunLight.color.copy(light.sunColor);

    // Ensure sculptural nocturnal cool-indigo moonlight relief even when a scene clamps light intensities
    if (light.nightFactor > 0.55) {
      const nW = THREE.MathUtils.smoothstep(light.nightFactor, 0.55, 0.78);
      rig.sunLight.intensity = Math.max(light.sunIntensity, 1.18 * nW);
      rig.hemiLight.color.copy(light.hemiSkyColor);
      const hLum =
        rig.hemiLight.color.r * 0.2126 +
        rig.hemiLight.color.g * 0.7152 +
        rig.hemiLight.color.b * 0.0722;
      if (hLum < 0.14) {
        rig.hemiLight.color.lerp(this.tmpMoonHemi, 0.55 * nW);
      }
      rig.hemiLight.groundColor.copy(light.hemiGroundColor);
      rig.hemiLight.intensity = Math.max(light.hemiIntensity, 0.62 * nW);
      rig.ambientLight.color.copy(light.ambientColor);
      const aLum =
        rig.ambientLight.color.r * 0.2126 +
        rig.ambientLight.color.g * 0.7152 +
        rig.ambientLight.color.b * 0.0722;
      if (aLum < 0.045) {
        rig.ambientLight.color.lerp(this.tmpMoonAmb, 0.60 * nW);
      }
      rig.ambientLight.intensity = Math.max(light.ambientIntensity, 0.32 * nW);
    } else {
      rig.sunLight.intensity = light.sunIntensity;
      rig.hemiLight.color.copy(light.hemiSkyColor);
      rig.hemiLight.groundColor.copy(light.hemiGroundColor);
      rig.hemiLight.intensity = light.hemiIntensity;
      rig.ambientLight.color.copy(light.ambientColor);
      rig.ambientLight.intensity = light.ambientIntensity;
    }

    if (anchorPos) {
      rig.anchorLight.position.set(anchorPos.x, anchorPos.y + 4.2, anchorPos.z);
    }
    rig.anchorLight.intensity = 0.25 + light.nightFactor * 2.8;

    // Enforce deep, crisp nocturnal midnight-navy sky & fog on night holds (kills rose-beige smog!)
    this.tmpEffTop.copy(light.skyTopColor);
    this.tmpEffHor.copy(light.skyHorizonColor);
    this.tmpEffFog.copy(light.fogColor);
    if (light.nightFactor > 0.65) {
      const guard = THREE.MathUtils.smoothstep(light.nightFactor, 0.65, 0.84);
      const maxHorLum = THREE.MathUtils.lerp(0.14, 0.014, guard);
      const horLum = this.tmpEffHor.r * 0.2126 + this.tmpEffHor.g * 0.7152 + this.tmpEffHor.b * 0.0722;
      if (horLum > maxHorLum) {
        this.tmpEffHor.multiplyScalar(THREE.MathUtils.lerp(1.0, maxHorLum / Math.max(horLum, 1e-4), guard));
      }
      if (this.tmpEffHor.r > this.tmpEffHor.b * 1.12) {
        this.tmpEffHor.lerp(this.tmpNightGuardHor, guard * (light.weather === 'launch_glow' ? 0.45 : 0.82));
      }
      const maxTopLum = THREE.MathUtils.lerp(0.06, 0.005, guard);
      const topLum = this.tmpEffTop.r * 0.2126 + this.tmpEffTop.g * 0.7152 + this.tmpEffTop.b * 0.0722;
      if (topLum > maxTopLum) {
        this.tmpEffTop.multiplyScalar(THREE.MathUtils.lerp(1.0, maxTopLum / Math.max(topLum, 1e-4), guard));
      }
      if (this.tmpEffTop.r > this.tmpEffTop.b * 1.15) {
        this.tmpEffTop.lerp(this.tmpNightGuardTop, guard * 0.85);
      }
      this.tmpEffFog.lerp(this.tmpEffHor, guard);
    }

    rig.fog.color.copy(this.tmpEffFog);
    rig.fog.density = light.fogDensity;
    (rig.scene.background as THREE.Color).copy(this.tmpEffHor);

    (rig.skyUniforms.uTopColor.value as THREE.Color).copy(this.tmpEffTop);
    (rig.skyUniforms.uHorizonColor.value as THREE.Color).copy(this.tmpEffHor);
    (rig.skyUniforms.uSunDir.value as THREE.Vector3).copy(light.sunDirection).normalize();
    (rig.skyUniforms.uSunColor.value as THREE.Color).copy(light.sunColor);
    rig.skyUniforms.uNightFactor.value = light.nightFactor;
    rig.skyUniforms.uTime.value = wallTime;
  }

  /**
   * Pre-compiles shaders for an upcoming destination scene BEFORE a transition plunge
   * so touchdown has ZERO shader-compilation hitch!
   */
  public prewarmScene(scene: THREE.Scene, camera: THREE.Camera): void {
    this.renderer.compile(scene, camera);
  }

  public renderFrame(params: {
    primaryRig: SceneAtmosphereRig;
    primaryCamera: THREE.Camera;
    primaryLighting: LightingState;
    secondaryRig?: SceneAtmosphereRig | null;
    secondaryCamera?: THREE.Camera | null;
    cross?: CrossDissolveParams;
    overrides: StudioOverrides;
    splitCompare?: SplitCompareState;
    splitCallbacks?: SplitCompareRenderCallbacks;
    wallTime: number;
    focusYOverride?: number;
    /** Optional per-pass hook called right before rendering primaryRig (prevents sharedUniforms flicker during dual-rig dissolves) */
    onBeforePrimaryRender?: () => void;
    /** Optional per-pass hook called right before rendering secondaryRig (isolates sharedUniforms per rig!) */
    onBeforeSecondaryRender?: () => void;
  }): void {
    const {
      primaryRig,
      primaryCamera,
      primaryLighting,
      secondaryRig,
      secondaryCamera,
      cross,
      overrides,
      splitCompare,
      splitCallbacks,
      wallTime,
      focusYOverride,
      onBeforePrimaryRender,
      onBeforeSecondaryRender,
    } = params;

    const rw = this.primaryRT.width;
    const rh = this.primaryRT.height;
    const blend = cross?.blend ?? 0;
    const mistVeil = cross?.mistVeil ?? 0;
    const bokehBoost = cross?.bokehBoost ?? 0;

    // 1. Render Primary Scene (or Dual-RT Split-Screen Era Comparator!)
    // Render Left Era -> primaryRT and Right Era -> secondaryRT with zero MSAA/shadowMap scissor conflicts!
    this.primaryRT.scissorTest = false;
    this.primaryRT.viewport.set(0, 0, rw, rh);
    this.secondaryRT.scissorTest = false;
    this.secondaryRT.viewport.set(0, 0, rw, rh);

    const doSplit =
      Boolean(splitCompare?.enabled && splitCallbacks && blend < 0.001 && mistVeil < 0.05);

    if (doSplit && splitCompare && splitCallbacks) {
      // Pass 1: Left Era cleanly into primaryRT
      const leftLight = splitCallbacks.prepareLeft();
      this.applyLightingToRig(primaryRig, leftLight, wallTime);
      this.renderer.setRenderTarget(this.primaryRT);
      this.renderer.clear(true, true, true);
      this.renderer.render(primaryRig.scene, primaryCamera);

      // Pass 2: Right Era cleanly into secondaryRT
      const rightLight = splitCallbacks.prepareRight();
      this.applyLightingToRig(primaryRig, rightLight, wallTime);
      this.renderer.setRenderTarget(this.secondaryRT);
      this.renderer.clear(true, true, true);
      this.renderer.render(primaryRig.scene, primaryCamera);

      splitCallbacks.restoreAfter();
    } else {
      onBeforePrimaryRender?.();
      this.renderer.setRenderTarget(this.primaryRT);
      this.renderer.clear(true, true, true);
      this.renderer.render(primaryRig.scene, primaryCamera);
    }

    // 2. Render Symmetric Continuous Depth-Aware Tilt-Shift Pass (ZERO binary pop at blend entry OR exit!)
    const activeBlur = overrides.tiltBlur + bokehBoost;
    const useSecondaryDepth = Boolean(!doSplit && secondaryRig && secondaryCamera && blend > 0.5);
    const depthWeight =
      activeBlur > 0.05
        ? useSecondaryDepth
          ? THREE.MathUtils.smoothstep(blend, 0.65, 1.0)
          : 1.0 - THREE.MathUtils.smoothstep(blend, 0.0, 0.35)
        : 0.0;

    if (depthWeight > 0.004) {
      const depthRig = useSecondaryDepth ? secondaryRig! : primaryRig;
      const depthCam = useSecondaryDepth ? secondaryCamera! : primaryCamera;
      const prevOverride = depthRig.scene.overrideMaterial;
      const prevBg = depthRig.scene.background;
      const prevSkyVis = depthRig.skyDome.visible;
      this.renderer.getClearColor(this.tmpClearColor);
      const prevClearAlpha = this.renderer.getClearAlpha();

      depthRig.skyDome.visible = false;
      depthRig.scene.background = null;
      depthRig.scene.overrideMaterial = this.depthOverrideMaterial;
      this.depthRT.viewport.set(0, 0, this.depthRT.width, this.depthRT.height);
      this.renderer.setRenderTarget(this.depthRT);
      this.renderer.setClearColor('#ffffff', 1.0);
      this.renderer.clear(true, true, true);
      this.renderer.render(depthRig.scene, depthCam);

      this.renderer.setClearColor(this.tmpClearColor, prevClearAlpha);
      depthRig.scene.overrideMaterial = prevOverride;
      depthRig.scene.background = prevBg;
      depthRig.skyDome.visible = prevSkyVis;
    }
    this.tiltShiftPass.uniforms.uDepthWeight.value = depthWeight > 0.004 ? depthWeight : 0.0;

    // 3. Render Secondary Live Scene when cross-dissolving (ZERO fade-to-black!)
    if (!doSplit && secondaryRig && secondaryCamera && blend > 0.001) {
      onBeforeSecondaryRender?.();
      this.secondaryRT.viewport.set(0, 0, rw, rh);
      this.renderer.setRenderTarget(this.secondaryRT);
      this.renderer.clear(true, true, true);
      this.renderer.render(secondaryRig.scene, secondaryCamera);
    }

    // Explicitly restore full-frame default framebuffer viewport & scissor (CSS units) before composer!
    this.renderer.setRenderTarget(null);
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, this.width, this.height);

    // 4. Update Post-Processing Pass Uniforms
    this.blitPass.uniforms.uCrossBlend.value = !doSplit && secondaryRig && secondaryCamera ? blend : 0.0;
    this.blitPass.uniforms.uSplitDividerX.value = doSplit && splitCompare ? splitCompare.dividerX : -1.0;
    this.blitPass.uniforms.uMistVeil.value = mistVeil;
    const mistColUniform = this.blitPass.uniforms.uMistColor.value as THREE.Color;
    const mistGlowUniform = this.blitPass.uniforms.uMistGlowColor.value as THREE.Color;
    const dayMistW = 1.0 - THREE.MathUtils.smoothstep(primaryLighting.nightFactor, 0.25, 0.72);
    if (cross?.mistTint) {
      mistColUniform.copy(cross.mistTint);
    } else {
      // Glide through bright airy sky haze in daylight & crisp midnight-indigo at night!
      mistColUniform
        .copy(this.tmpNightMist)
        .lerp(primaryLighting.skyHorizonColor, 0.40 + 0.58 * dayMistW);
    }
    mistGlowUniform
      .copy(this.tmpNightMistGlow)
      .lerp(primaryLighting.sunColor, dayMistW * 0.85);

    // Selective HDR Bloom (tight threshold >= 1.18..1.24 & restrained daylight strength so sunny marble never blows out!)
    this.bloomPass.threshold = Math.max(1.18, primaryLighting.bloomThreshold);
    this.bloomPass.strength = Math.max(
      0,
      Math.min(0.85, primaryLighting.bloomStrength * (overrides.bloomStrength / 0.56) * 0.82)
    );

    // Depth-Aware Tilt-Shift Bokeh
    this.tiltShiftPass.uniforms.uFocusY.value = focusYOverride ?? overrides.tiltFocusY;
    this.tiltShiftPass.uniforms.uBandWidth.value = Math.max(
      0.06,
      overrides.tiltBandWidth * (1.0 - Math.min(0.65, bokehBoost * 0.35))
    );
    this.tiltShiftPass.uniforms.uBlurAmount.value = activeBlur;

    // Era Color Grading + Film Grain + Daylight-Balanced Vignette + Split Divider Line
    this.gradePass.uniforms.uExposure.value = primaryLighting.exposure;
    this.gradePass.uniforms.uSaturation.value = primaryLighting.saturation;
    this.gradePass.uniforms.uContrast.value = primaryLighting.contrast;
    this.gradePass.uniforms.uVignetteStrength.value = THREE.MathUtils.lerp(
      0.18,
      0.30,
      THREE.MathUtils.smoothstep(primaryLighting.nightFactor, 0.25, 0.75)
    );
    (this.gradePass.uniforms.uShadowsTint.value as THREE.Color).copy(primaryLighting.gradeShadows);
    (this.gradePass.uniforms.uHighlightsTint.value as THREE.Color).copy(primaryLighting.gradeHighlights);
    this.gradePass.uniforms.uTime.value = wallTime;
    this.gradePass.uniforms.uSplitDividerX.value = doSplit && splitCompare ? splitCompare.dividerX : -1.0;

    // 5. Execute Full HDR Composer Pipeline -> Screen
    this.composer.render();
  }

  public getMemoryStats(): {
    geometries: number;
    textures: number;
    drawCalls: number;
    triangles: number;
  } {
    return {
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures,
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
    };
  }

  public dispose(): void {
    this.primaryRT.dispose();
    this.secondaryRT.dispose();
    this.depthRT.dispose();
    this.depthOverrideMaterial.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
