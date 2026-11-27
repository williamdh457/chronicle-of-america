import type {
  AudioController,
  AudioCueEvent,
  AudioUpdateState,
  SoundBedId,
  WeatherType,
} from '../core/contracts';

const SOUND_BEDS: readonly SoundBedId[] = [
  'colonial_harbor',
  'frontier_rail',
  'deco_rain_jazz',
  'midcentury_neon',
  'modern_skyline',
  'space_coast',
];

const WEATHER_LAYERS: readonly Exclude<WeatherType, 'clear'>[] = [
  'rain',
  'snow',
  'mist',
  'fireworks',
  'launch_glow',
];

type ActiveWeatherLayer = Exclude<WeatherType, 'clear'>;

const JAZZ_VOICINGS_MIDI: readonly (readonly number[])[] = [
  [50, 57, 60, 64, 65], // Dm9
  [43, 53, 59, 64, 67], // G13
  [48, 55, 59, 62, 64], // Cmaj9
  [45, 55, 61, 63, 68], // A7alt
];

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function createStereoPinkNoiseBuffer(ctx: AudioContext, seconds = 4.0): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * seconds);
  const buf = ctx.createBuffer(2, len, sr);
  const fadeSamples = Math.min(Math.floor(sr * 0.18), Math.floor(len * 0.1));

  for (let ch = 0; ch < 2; ch++) {
    const out = buf.getChannelData(ch);
    // Paul Kellet 7-pole pink noise filter
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    const raw = new Float32Array(len + fadeSamples);
    for (let i = 0; i < raw.length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      const pink = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
      b6 = white * 0.115926;
      raw[i] = pink * 0.11;
    }
    // Seamless circular crossfade at loop seam so looping never clicks
    for (let i = 0; i < len; i++) {
      if (i < fadeSamples) {
        const a = i / fadeSamples;
        const wIn = Math.sin(a * Math.PI * 0.5);
        const wOut = Math.cos(a * Math.PI * 0.5);
        out[i] = raw[i] * wIn + raw[len + i] * wOut;
      } else {
        out[i] = raw[i];
      }
    }
  }
  return buf;
}

function createStereoBrownNoiseBuffer(ctx: AudioContext, seconds = 4.0): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * seconds);
  const buf = ctx.createBuffer(2, len, sr);
  const fadeSamples = Math.min(Math.floor(sr * 0.2), Math.floor(len * 0.1));

  for (let ch = 0; ch < 2; ch++) {
    const out = buf.getChannelData(ch);
    const raw = new Float32Array(len + fadeSamples);
    let last = 0;
    let dc = 0;
    for (let i = 0; i < raw.length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.025 * white) / 1.025;
      // High-pass DC blocker (~15Hz)
      dc = dc * 0.997 + last * 0.003;
      raw[i] = clamp((last - dc) * 3.4, -1, 1);
    }
    for (let i = 0; i < len; i++) {
      if (i < fadeSamples) {
        const a = i / fadeSamples;
        const wIn = Math.sin(a * Math.PI * 0.5);
        const wOut = Math.cos(a * Math.PI * 0.5);
        out[i] = raw[i] * wIn + raw[len + i] * wOut;
      } else {
        out[i] = raw[i];
      }
    }
  }
  return buf;
}

function createWhiteNoiseBuffer(ctx: AudioContext, seconds = 2.0): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * seconds);
  const buf = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
  }
  return buf;
}

/**
 * Generates a warm 2.4s stereo museum-hall impulse response via exponentially
 * decaying pink noise filtered gently to ~2.8kHz with natural early reflections.
 */
function createWarmHallImpulse(ctx: AudioContext, durationSec = 2.4): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * durationSec);
  const buf = ctx.createBuffer(2, len, sr);
  const alpha = Math.exp((-2 * Math.PI * 2800) / sr); // 1-pole LPF ~2.8kHz
  const erTimes = [0.014, 0.023, 0.034, 0.049, 0.068];
  const erAmps = [0.28, 0.22, 0.17, 0.13, 0.09];

  for (let ch = 0; ch < 2; ch++) {
    const out = buf.getChannelData(ch);
    let b0 = 0, b1 = 0, b2 = 0;
    let lp1 = 0;
    let lp2 = 0;
    const preDelay = Math.floor((0.015 + ch * 0.0025) * sr);

    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.033;
      b2 = 0.950 * b2 + white * 0.048;
      const pink = (b0 + b1 + b2 + white * 0.02) * 2.2;

      if (i < preDelay) {
        out[i] = 0;
        continue;
      }
      const t = (i - preDelay) / sr;
      const onset = Math.min(1, t / 0.022);
      const decay = Math.exp(-3.05 * t) * onset;
      const sample = pink * decay;
      // 2-pole gentle warm hall damping at 2.8kHz
      lp1 = alpha * lp1 + (1 - alpha) * sample;
      lp2 = alpha * lp2 + (1 - alpha) * lp1;
      out[i] = lp2;
    }

    for (let k = 0; k < erTimes.length; k++) {
      const pos = Math.floor((erTimes[k] + ((k + ch) % 2 ? 0.0018 : 0)) * sr);
      if (pos < len) {
        out[pos] += erAmps[k] * 0.18;
      }
    }
  }

  return buf;
}

function createWarmSaturationCurve(drive = 1.8): Float32Array<ArrayBuffer> {
  const n = 512;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * drive) / Math.tanh(drive);
  }
  return curve;
}

/**
 * Pure Web Audio API Procedural Soundscape & Synced Foley Engine for
 * "Chronicle of America: 1776-2026".
 * Zero external audio files; Dove-smooth parameter smoothing throughout.
 */
export class SoundscapeEngine implements AudioController {
  private ctx: AudioContext | null = null;
  private initialized = false;
  private disposed = false;

  // User & lifecycle control state
  private muted = false;
  private volume = 0.72;
  private ambienceEnabled = true;
  private uiClicksEnabled = true;

  // Latest visual/director state
  private state: AudioUpdateState = {
    soundBed: 'colonial_harbor',
    weather: 'clear',
    year: 1776,
    dayLight: 0.15,
    transitionEnergy: 0,
    isAtlas: true,
  };

  // Master & shared bus nodes
  private dryWarmBus: BiquadFilterNode | null = null;
  private reverbSendBus: GainNode | null = null;
  private reverbReturnBus: GainNode | null = null;
  private masterGain: GainNode | null = null;
  private visibilityGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private ambienceBus: GainNode | null = null;
  private foleyBus: GainNode | null = null;

  // Cached reusable noise buffers & soft-clip curve
  private pinkBuf: AudioBuffer | null = null;
  private brownBuf: AudioBuffer | null = null;
  private whiteBuf: AudioBuffer | null = null;
  private satCurve: Float32Array<ArrayBuffer> | null = null;

  // Continuous stem gain nodes
  private stemGains: Partial<Record<SoundBedId, GainNode>> = {};
  private weatherGains: Partial<Record<ActiveWeatherLayer, GainNode>> = {};

  // Dynamic Atlas & Transition layers
  private atlasPadGain: GainNode | null = null;
  private atlasPadFilter: BiquadFilterNode | null = null;
  private modernPadFilter: BiquadFilterNode | null = null;
  private transitionBreezeGain: GainNode | null = null;
  private transitionBreezeFilter: BiquadFilterNode | null = null;
  private transitionHaloGain: GainNode | null = null;

  // Tracked continuous sources for deterministic disposal
  private continuousSources: AudioScheduledSourceNode[] = [];

  // Periodic musical/ambient event scheduler (lightweight 160ms tick)
  private schedulerTimer: number | null = null;
  private nextBellAt = 0;
  private nextCrackleAt = 0;
  private nextTrainChugAt = 0;
  private trainBeatIdx = 0;
  private nextWhistleAt = 0;
  private nextJazzChordAt = 0;
  private jazzChordIdx = 0;
  private nextCarAt = 0;
  private carDir = 1;
  private nextTelemetryAt = 0;
  private nextSpaceBellAt = 0;
  private nextThunderAt = 0;
  private nextFoghornAt = 0;
  private nextFireworkAmbientAt = 0;

  // Rate limiters for tactile UI & construction foley
  private lastOdometerTickMs = 0;
  private lastScaffoldClinkMs = 0;
  private lastLensClickMs = 0;

  private readonly onVisibilityChange = (): void => {
    this.applyVisibilityGain();
  };

  constructor() {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }
  }

  public isUnlocked(): boolean {
    return this.initialized && this.ctx !== null && this.ctx.state === 'running';
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public getVolume(): number {
    return this.volume;
  }

  public setAmbienceEnabled(enabled: boolean): void {
    this.ambienceEnabled = enabled;
    if (!this.ctx || !this.ambienceBus) return;
    this.ambienceBus.gain.setTargetAtTime(enabled ? 1.0 : 0.0, this.ctx.currentTime, 0.18);
  }

  public setUiClicksEnabled(enabled: boolean): void {
    this.uiClicksEnabled = enabled;
  }

  /**
   * Autoplay-safe lazy unlock. Call on first pointer/key gesture or audio toggle.
   */
  public unlock(): void {
    if (this.disposed) return;

    if (!this.ctx) {
      const AudioCtx =
        typeof window !== 'undefined'
          ? window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext })
              .webkitAudioContext
          : undefined;
      if (!AudioCtx) return;

      try {
        this.ctx = new AudioCtx();
      } catch {
        return;
      }
    }

    if (!this.initialized) {
      try {
        this.buildAudioGraph(this.ctx);
        this.initialized = true;
      } catch {
        return;
      }
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {
        // Browser may require another user gesture; next unlock() retries cleanly.
      });
    }

    // Smooth Dove-like fade-in on unlock (zero abrupt jump)
    this.applyMasterGain(0.45);
    this.applyVisibilityGain();
    this.applyStateSmooth(this.state, 0.35);
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyMasterGain(0.11);
  }

  public setVolume(volume: number): void {
    this.volume = clamp(volume, 0, 1);
    this.applyMasterGain(0.08);
  }

  public update(state: AudioUpdateState): void {
    this.state = { ...state };
    if (!this.initialized || !this.ctx || this.disposed) return;
    this.applyStateSmooth(state, 0.48);
  }

  public triggerCue(event: AudioCueEvent): void {
    if (this.disposed || !this.initialized || !this.ctx || this.ctx.state !== 'running') {
      return;
    }
    if (this.muted || (typeof document !== 'undefined' && document.hidden)) {
      return;
    }

    const intensity = clamp(event.intensity ?? 1.0, 0.05, 1.5);
    const pan = clamp(event.pan ?? 0, -0.95, 0.95);
    const pitch = clamp(event.pitch ?? 1.0, 0.5, 2.0);
    const nowMs = performance.now();

    switch (event.type) {
      case 'odometer_tick': {
        if (!this.uiClicksEnabled) return;
        // Strict <= 18Hz rate limit (min 56ms between escapement ticks)
        if (nowMs - this.lastOdometerTickMs < 56) return;
        this.lastOdometerTickMs = nowMs;
        this.playOdometerTick(intensity, pan, pitch);
        break;
      }
      case 'lens_click': {
        if (!this.uiClicksEnabled) return;
        if (nowMs - this.lastLensClickMs < 45) return;
        this.lastLensClickMs = nowMs;
        this.playLensClick(intensity, pan, pitch);
        break;
      }
      case 'map_hop': {
        this.playMapHop(intensity, pan);
        break;
      }
      case 'firework_burst': {
        this.playFireworkBurst(intensity, pan);
        break;
      }
      case 'rocket_ignition': {
        this.playRocketIgnition(intensity, pan);
        break;
      }
      case 'scaffold_clink': {
        if (nowMs - this.lastScaffoldClinkMs < 82) return;
        this.lastScaffoldClinkMs = nowMs;
        this.playScaffoldClink(intensity, pan, pitch);
        break;
      }
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    if (this.schedulerTimer !== null) {
      window.clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    for (const src of this.continuousSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already-stopped nodes
      }
    }
    this.continuousSources = [];

    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      ctx.close().catch(() => {
        // Ignore close error
      });
    }
    this.initialized = false;
  }

  // ===========================================================================
  // Audio Graph Construction (Unified Warm Museum Hall Bus)
  // ===========================================================================

  private buildAudioGraph(ctx: AudioContext): void {
    const now = ctx.currentTime;

    this.pinkBuf = createStereoPinkNoiseBuffer(ctx, 4.0);
    this.brownBuf = createStereoBrownNoiseBuffer(ctx, 4.0);
    this.whiteBuf = createWhiteNoiseBuffer(ctx, 2.0);
    this.satCurve = createWarmSaturationCurve(1.8);

    // Master limiter / dynamics compressor (zero harsh clipping)
    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.setValueAtTime(-14, now);
    this.compressor.knee.setValueAtTime(18, now);
    this.compressor.ratio.setValueAtTime(4.5, now);
    this.compressor.attack.setValueAtTime(0.006, now);
    this.compressor.release.setValueAtTime(0.18, now);
    this.compressor.connect(ctx.destination);

    // Visibility auto-mute gain
    this.visibilityGain = ctx.createGain();
    this.visibilityGain.gain.setValueAtTime(
      typeof document !== 'undefined' && document.hidden ? 0 : 1,
      now
    );
    this.visibilityGain.connect(this.compressor);

    // Master volume + mute gain (starts at 0 and fades in smoothly on unlock)
    this.masterGain = ctx.createGain();
    this.masterGain.gain.setValueAtTime(0, now);
    this.masterGain.connect(this.visibilityGain);

    // Dry Warm Bus (LPF 6.5kHz)
    this.dryWarmBus = ctx.createBiquadFilter();
    this.dryWarmBus.type = 'lowpass';
    this.dryWarmBus.frequency.setValueAtTime(6500, now);
    this.dryWarmBus.Q.setValueAtTime(0.55, now);
    this.dryWarmBus.connect(this.masterGain);

    // Shared Warm Hall Convolver (2.4s stereo pink-noise IR, LPF 2.8kHz)
    this.reverbSendBus = ctx.createGain();
    this.reverbSendBus.gain.setValueAtTime(1.0, now);

    const convolver = ctx.createConvolver();
    convolver.normalize = true;
    convolver.buffer = createWarmHallImpulse(ctx, 2.4);

    const reverbLpf = ctx.createBiquadFilter();
    reverbLpf.type = 'lowpass';
    reverbLpf.frequency.setValueAtTime(2800, now);
    reverbLpf.Q.setValueAtTime(0.5, now);

    const reverbHpf = ctx.createBiquadFilter();
    reverbHpf.type = 'highpass';
    reverbHpf.frequency.setValueAtTime(95, now);

    this.reverbReturnBus = ctx.createGain();
    this.reverbReturnBus.gain.setValueAtTime(0.52, now);

    this.reverbSendBus.connect(convolver);
    convolver.connect(reverbHpf);
    reverbHpf.connect(reverbLpf);
    reverbLpf.connect(this.reverbReturnBus);
    this.reverbReturnBus.connect(this.masterGain);

    // Ambience & Foley sub-buses
    this.ambienceBus = ctx.createGain();
    this.ambienceBus.gain.setValueAtTime(this.ambienceEnabled ? 1.0 : 0.0, now);
    this.ambienceBus.connect(this.dryWarmBus);

    this.foleyBus = ctx.createGain();
    this.foleyBus.gain.setValueAtTime(1.0, now);
    this.foleyBus.connect(this.dryWarmBus);

    // Build all 6 continuous procedural era stems
    for (const bed of SOUND_BEDS) {
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, now);
      g.connect(this.ambienceBus);
      this.stemGains[bed] = g;
    }
    this.buildColonialHarborStem(ctx, this.stemGains.colonial_harbor!);
    this.buildFrontierRailStem(ctx, this.stemGains.frontier_rail!);
    this.buildDecoRainJazzStem(ctx, this.stemGains.deco_rain_jazz!);
    this.buildMidcenturyNeonStem(ctx, this.stemGains.midcentury_neon!);
    this.buildModernSkylineStem(ctx, this.stemGains.modern_skyline!);
    this.buildSpaceCoastStem(ctx, this.stemGains.space_coast!);

    // Build all 5 continuous weather layers
    for (const w of WEATHER_LAYERS) {
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, now);
      g.connect(this.ambienceBus);
      this.weatherGains[w] = g;
    }
    this.buildWeatherLayers(ctx);

    // Build Grand Atlas contemplative museum resonance + Silky Transition Breeze Halo
    this.buildAtlasResonancePad(ctx);
    this.buildTransitionBreezeHalo(ctx);

    // Prime event scheduler clocks
    this.nextBellAt = now + 2.4;
    this.nextCrackleAt = now + 0.3;
    this.nextTrainChugAt = now + 0.2;
    this.nextWhistleAt = now + 4.5;
    this.nextJazzChordAt = now + 0.5;
    this.nextCarAt = now + 2.2;
    this.nextTelemetryAt = now + 1.8;
    this.nextSpaceBellAt = now + 5.0;
    this.nextThunderAt = now + 7.5;
    this.nextFoghornAt = now + 4.0;
    this.nextFireworkAmbientAt = now + 1.2;

    this.schedulerTimer = window.setInterval(() => this.tickScheduler(), 140);
  }

  private createLoopingNoise(ctx: AudioContext, buf: AudioBuffer, offset = 0): AudioBufferSourceNode {
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.start(ctx.currentTime, offset % buf.duration);
    this.continuousSources.push(src);
    return src;
  }

  private createContinuousOsc(
    ctx: AudioContext,
    type: OscillatorType,
    freq: number
  ): OscillatorNode {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    osc.start(ctx.currentTime);
    this.continuousSources.push(osc);
    return osc;
  }

  // --- Stem 1: colonial_harbor (stereo LFO-swept ocean surf + crackle + bronze bell)
  private buildColonialHarborStem(ctx: AudioContext, out: GainNode): void {
    const now = ctx.currentTime;
    const revSend = ctx.createGain();
    revSend.gain.setValueAtTime(0.32, now);
    out.connect(revSend);
    revSend.connect(this.reverbSendBus!);

    // Dual unsynchronized stereo surf waves (left & right swept independently)
    const surfConfigs = [
      { pan: -0.62, lfoHz: 0.135, baseHz: 290, depthHz: 155, offset: 0.2 },
      { pan: 0.62, lfoHz: 0.108, baseHz: 330, depthHz: 165, offset: 1.9 },
    ];
    for (const cfg of surfConfigs) {
      const src = this.createLoopingNoise(ctx, this.pinkBuf!, cfg.offset);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(cfg.baseHz, now);
      bp.Q.setValueAtTime(0.75, now);

      const lfo = this.createContinuousOsc(ctx, 'sine', cfg.lfoHz);
      const lfoGain = ctx.createGain();
      lfoGain.gain.setValueAtTime(cfg.depthHz, now);
      lfo.connect(lfoGain);
      lfoGain.connect(bp.frequency);

      const ampLfoGain = ctx.createGain();
      ampLfoGain.gain.setValueAtTime(0.06, now);
      lfo.connect(ampLfoGain);

      const voiceGain = ctx.createGain();
      voiceGain.gain.setValueAtTime(0.18, now);
      ampLfoGain.connect(voiceGain.gain);

      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(cfg.pan, now);

      src.connect(bp);
      bp.connect(voiceGain);
      voiceGain.connect(panner);
      panner.connect(out);
    }

    // Warm low tidal body
    const bodySrc = this.createLoopingNoise(ctx, this.brownBuf!, 0.7);
    const bodyLp = ctx.createBiquadFilter();
    bodyLp.type = 'lowpass';
    bodyLp.frequency.setValueAtTime(160, now);
    const bodyGain = ctx.createGain();
    bodyGain.gain.setValueAtTime(0.14, now);
    bodySrc.connect(bodyLp);
    bodyLp.connect(bodyGain);
    bodyGain.connect(out);
  }

  // --- Stem 2: frontier_rail (prairie canyon air + scheduled chug + 3-voice steam whistle)
  private buildFrontierRailStem(ctx: AudioContext, out: GainNode): void {
    const now = ctx.currentTime;
    const revSend = ctx.createGain();
    revSend.gain.setValueAtTime(0.36, now);
    out.connect(revSend);
    revSend.connect(this.reverbSendBus!);

    // Wide red-rock canyon breeze underneath the steam locomotive
    const src = this.createLoopingNoise(ctx, this.pinkBuf!, 1.3);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(420, now);
    bp.Q.setValueAtTime(1.1, now);

    const lfo = this.createContinuousOsc(ctx, 'sine', 0.16);
    const lfoAmt = ctx.createGain();
    lfoAmt.gain.setValueAtTime(180, now);
    lfo.connect(lfoAmt);
    lfoAmt.connect(bp.frequency);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.11, now);
    src.connect(bp);
    bp.connect(g);
    g.connect(out);
  }

  // --- Stem 3: deco_rain_jazz (warm vinyl bed + scheduled muted Rhodes 9th chords)
  private buildDecoRainJazzStem(ctx: AudioContext, out: GainNode): void {
    const now = ctx.currentTime;
    const revSend = ctx.createGain();
    revSend.gain.setValueAtTime(0.55, now);
    out.connect(revSend);
    revSend.connect(this.reverbSendBus!);

    // Subtle warm vinyl / city supper-club ambience bed
    const vinylSrc = this.createLoopingNoise(ctx, this.pinkBuf!, 2.4);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1400, now);
    bp.Q.setValueAtTime(0.65, now);

    const tapeFlutter = this.createContinuousOsc(ctx, 'sine', 0.28);
    const flutterDepth = ctx.createGain();
    flutterDepth.gain.setValueAtTime(0.008, now);
    tapeFlutter.connect(flutterDepth);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.036, now);
    flutterDepth.connect(g.gain);

    vinylSrc.connect(bp);
    bp.connect(g);
    g.connect(out);
  }

  // --- Stem 4: midcentury_neon (warm 120/240Hz ballast hum + soft organ drone + Doppler cars)
  private buildMidcenturyNeonStem(ctx: AudioContext, out: GainNode): void {
    const now = ctx.currentTime;
    const revSend = ctx.createGain();
    revSend.gain.setValueAtTime(0.38, now);
    out.connect(revSend);
    revSend.connect(this.reverbSendBus!);

    // Subtle warm neon transformer ballast hum (120Hz + 240Hz)
    const hum1 = this.createContinuousOsc(ctx, 'sine', 120);
    const hum2 = this.createContinuousOsc(ctx, 'sine', 240);
    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.022, now);
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.009, now);

    const humMix = ctx.createGain();
    humMix.gain.setValueAtTime(1.0, now);
    // Gentle slow ballast shimmer
    const flick = this.createContinuousOsc(ctx, 'sine', 0.43);
    const flickG = ctx.createGain();
    flickG.gain.setValueAtTime(0.14, now);
    flick.connect(flickG);
    flickG.connect(humMix.gain);

    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(0.24, now);
    hum1.connect(g1);
    hum2.connect(g2);
    g1.connect(humMix);
    g2.connect(humMix);
    humMix.connect(panner);
    panner.connect(out);

    // Warm Route 66 twilight organ fifths pad (A2-E3-B3)
    const padLp = ctx.createBiquadFilter();
    padLp.type = 'lowpass';
    padLp.frequency.setValueAtTime(860, now);
    padLp.connect(out);

    const notes = [45, 52, 59];
    for (let i = 0; i < notes.length; i++) {
      const o = this.createContinuousOsc(ctx, 'triangle', midiToHz(notes[i]));
      const og = ctx.createGain();
      og.gain.setValueAtTime(0.032, now);
      const p = ctx.createStereoPanner();
      p.pan.setValueAtTime(-0.3 + i * 0.3, now);
      o.connect(og);
      og.connect(p);
      p.connect(padLp);
    }
  }

  // --- Stem 5: modern_skyline (lush evolving warm polyphonic 5th/9th shimmer pad)
  private buildModernSkylineStem(ctx: AudioContext, out: GainNode): void {
    const now = ctx.currentTime;
    const revSend = ctx.createGain();
    revSend.gain.setValueAtTime(0.68, now);
    out.connect(revSend);
    revSend.connect(this.reverbSendBus!);

    this.modernPadFilter = ctx.createBiquadFilter();
    this.modernPadFilter.type = 'lowpass';
    this.modernPadFilter.frequency.setValueAtTime(1550, now);
    this.modernPadFilter.Q.setValueAtTime(0.65, now);
    this.modernPadFilter.connect(out);

    // Lush open fifth / ninth chord: C3, G3, D4, E4, B4
    const chord = [
      { midi: 48, pan: -0.45, lfoHz: 0.07, amp: 0.055, type: 'triangle' as OscillatorType },
      { midi: 55, pan: 0.42, lfoHz: 0.09, amp: 0.048, type: 'sine' as OscillatorType },
      { midi: 62, pan: -0.22, lfoHz: 0.11, amp: 0.038, type: 'sine' as OscillatorType },
      { midi: 64, pan: 0.25, lfoHz: 0.08, amp: 0.034, type: 'triangle' as OscillatorType },
      { midi: 71, pan: 0.0, lfoHz: 0.13, amp: 0.022, type: 'sine' as OscillatorType },
    ];

    for (const v of chord) {
      const f = midiToHz(v.midi);
      const oscA = this.createContinuousOsc(ctx, v.type, f * 0.9985);
      const oscB = this.createContinuousOsc(ctx, 'sine', f * 1.0018);

      const vg = ctx.createGain();
      vg.gain.setValueAtTime(v.amp, now);

      const breathe = this.createContinuousOsc(ctx, 'sine', v.lfoHz);
      const breatheG = ctx.createGain();
      breatheG.gain.setValueAtTime(v.amp * 0.32, now);
      breathe.connect(breatheG);
      breatheG.connect(vg.gain);

      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(v.pan, now);

      oscA.connect(vg);
      oscB.connect(vg);
      vg.connect(panner);
      panner.connect(this.modernPadFilter);
    }
  }

  // --- Stem 6: space_coast (Atlantic coastal breeze + low launchpad tension + telemetry/bell)
  private buildSpaceCoastStem(ctx: AudioContext, out: GainNode): void {
    const now = ctx.currentTime;
    const revSend = ctx.createGain();
    revSend.gain.setValueAtTime(0.58, now);
    out.connect(revSend);
    revSend.connect(this.reverbSendBus!);

    // Warm wide Atlantic coastal breeze
    const breeze = this.createLoopingNoise(ctx, this.pinkBuf!, 0.4);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(480, now);
    bp.Q.setValueAtTime(0.65, now);

    const lfo = this.createContinuousOsc(ctx, 'sine', 0.12);
    const lfoAmt = ctx.createGain();
    lfoAmt.gain.setValueAtTime(210, now);
    lfo.connect(lfoAmt);
    lfoAmt.connect(bp.frequency);

    const bg = ctx.createGain();
    bg.gain.setValueAtTime(0.15, now);
    breeze.connect(bp);
    bp.connect(bg);
    bg.connect(out);

    // Subtle low launchpad tension harmonic (A1=55Hz + E2=82.4Hz + A2=110Hz)
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(280, now);
    lp.connect(out);

    for (const [hz, amp] of [
      [55, 0.052],
      [82.41, 0.036],
      [110, 0.024],
    ] as const) {
      const o = this.createContinuousOsc(ctx, 'sine', hz);
      const og = ctx.createGain();
      og.gain.setValueAtTime(amp, now);
      o.connect(og);
      og.connect(lp);
    }
  }

  // --- 5 Continuous Dynamic Weather Layers ---
  private buildWeatherLayers(ctx: AudioContext): void {
    const now = ctx.currentTime;

    // 1. Rain: dual-band rainfall (sheet 1.9kHz + droplet shimmer 5.0kHz)
    const rainOut = this.weatherGains.rain!;
    const rainRev = ctx.createGain();
    rainRev.gain.setValueAtTime(0.28, now);
    rainOut.connect(rainRev);
    rainRev.connect(this.reverbSendBus!);

    const rainSrc1 = this.createLoopingNoise(ctx, this.pinkBuf!, 0.9);
    const rainBp1 = ctx.createBiquadFilter();
    rainBp1.type = 'bandpass';
    rainBp1.frequency.setValueAtTime(1850, now);
    rainBp1.Q.setValueAtTime(0.65, now);
    const rainG1 = ctx.createGain();
    rainG1.gain.setValueAtTime(0.19, now);
    rainSrc1.connect(rainBp1);
    rainBp1.connect(rainG1);
    rainG1.connect(rainOut);

    const rainSrc2 = this.createLoopingNoise(ctx, this.whiteBuf!, 0.3);
    const rainBp2 = ctx.createBiquadFilter();
    rainBp2.type = 'bandpass';
    rainBp2.frequency.setValueAtTime(4900, now);
    rainBp2.Q.setValueAtTime(0.95, now);
    const rainG2 = ctx.createGain();
    rainG2.gain.setValueAtTime(0.055, now);
    rainSrc2.connect(rainBp2);
    rainBp2.connect(rainG2);
    rainG2.connect(rainOut);

    // 2. Snow: hushed airy winter wind
    const snowOut = this.weatherGains.snow!;
    const snowRev = ctx.createGain();
    snowRev.gain.setValueAtTime(0.42, now);
    snowOut.connect(snowRev);
    snowRev.connect(this.reverbSendBus!);

    const snowSrc = this.createLoopingNoise(ctx, this.pinkBuf!, 1.7);
    const snowBp = ctx.createBiquadFilter();
    snowBp.type = 'bandpass';
    snowBp.frequency.setValueAtTime(760, now);
    snowBp.Q.setValueAtTime(1.3, now);
    const snowLfo = this.createContinuousOsc(ctx, 'sine', 0.14);
    const snowLfoAmt = ctx.createGain();
    snowLfoAmt.gain.setValueAtTime(320, now);
    snowLfo.connect(snowLfoAmt);
    snowLfoAmt.connect(snowBp.frequency);
    const snowG = ctx.createGain();
    snowG.gain.setValueAtTime(0.15, now);
    snowSrc.connect(snowBp);
    snowBp.connect(snowG);
    snowG.connect(snowOut);

    // 3. Mist: muffled low haze (plus periodic foghorn swell in scheduler)
    const mistOut = this.weatherGains.mist!;
    const mistRev = ctx.createGain();
    mistRev.gain.setValueAtTime(0.55, now);
    mistOut.connect(mistRev);
    mistRev.connect(this.reverbSendBus!);

    const mistSrc = this.createLoopingNoise(ctx, this.brownBuf!, 0.5);
    const mistLp = ctx.createBiquadFilter();
    mistLp.type = 'lowpass';
    mistLp.frequency.setValueAtTime(290, now);
    const mistG = ctx.createGain();
    mistG.gain.setValueAtTime(0.12, now);
    mistSrc.connect(mistLp);
    mistLp.connect(mistG);
    mistG.connect(mistOut);

    // 4. Fireworks: festive warm night-air murmur (+ subtle crackles in scheduler)
    const fwOut = this.weatherGains.fireworks!;
    const fwSrc = this.createLoopingNoise(ctx, this.pinkBuf!, 2.8);
    const fwBp = ctx.createBiquadFilter();
    fwBp.type = 'bandpass';
    fwBp.frequency.setValueAtTime(620, now);
    fwBp.Q.setValueAtTime(0.6, now);
    const fwG = ctx.createGain();
    fwG.gain.setValueAtTime(0.06, now);
    fwSrc.connect(fwBp);
    fwBp.connect(fwG);
    fwG.connect(fwOut);

    // 5. Launch glow: deep warm sub-bass cryogenic vent & launchpad rumble bed
    const lgOut = this.weatherGains.launch_glow!;
    const lgRev = ctx.createGain();
    lgRev.gain.setValueAtTime(0.35, now);
    lgOut.connect(lgRev);
    lgRev.connect(this.reverbSendBus!);

    const lgSrc = this.createLoopingNoise(ctx, this.brownBuf!, 1.1);
    const lgLp = ctx.createBiquadFilter();
    lgLp.type = 'lowpass';
    lgLp.frequency.setValueAtTime(125, now);
    const lgG = ctx.createGain();
    lgG.gain.setValueAtTime(0.28, now);
    lgSrc.connect(lgLp);
    lgLp.connect(lgG);
    lgG.connect(lgOut);

    const lgSub = this.createContinuousOsc(ctx, 'sine', 46);
    const lgSubG = ctx.createGain();
    lgSubG.gain.setValueAtTime(0.055, now);
    lgSub.connect(lgSubG);
    lgSubG.connect(lgOut);
  }

  // --- Grand Atlas Contemplative Museum Gallery Pad ---
  private buildAtlasResonancePad(ctx: AudioContext): void {
    const now = ctx.currentTime;
    this.atlasPadGain = ctx.createGain();
    this.atlasPadGain.gain.setValueAtTime(0, now);
    this.atlasPadGain.connect(this.ambienceBus!);

    const revSend = ctx.createGain();
    revSend.gain.setValueAtTime(0.72, now);
    this.atlasPadGain.connect(revSend);
    revSend.connect(this.reverbSendBus!);

    this.atlasPadFilter = ctx.createBiquadFilter();
    this.atlasPadFilter.type = 'lowpass';
    this.atlasPadFilter.frequency.setValueAtTime(720, now);
    this.atlasPadFilter.Q.setValueAtTime(0.55, now);
    this.atlasPadFilter.connect(this.atlasPadGain);

    // Contemplative warm walnut-gallery fifths (C2, G2, D3, A3)
    const freqs = [65.41, 98.0, 146.83, 220.0];
    for (let i = 0; i < freqs.length; i++) {
      const o = this.createContinuousOsc(ctx, i < 2 ? 'triangle' : 'sine', freqs[i]);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.036 - i * 0.005, now);
      const p = ctx.createStereoPanner();
      p.pan.setValueAtTime(-0.35 + i * 0.23, now);
      o.connect(g);
      g.connect(p);
      p.connect(this.atlasPadFilter);
    }
  }

  // --- Silky Continuous Transition Breeze & Harmonic Halo (driven by transitionEnergy) ---
  private buildTransitionBreezeHalo(ctx: AudioContext): void {
    const now = ctx.currentTime;

    this.transitionBreezeGain = ctx.createGain();
    this.transitionBreezeGain.gain.setValueAtTime(0, now);
    this.transitionBreezeGain.connect(this.ambienceBus!);

    const breezeRev = ctx.createGain();
    breezeRev.gain.setValueAtTime(0.55, now);
    this.transitionBreezeGain.connect(breezeRev);
    breezeRev.connect(this.reverbSendBus!);

    const src = this.createLoopingNoise(ctx, this.pinkBuf!, 3.1);
    this.transitionBreezeFilter = ctx.createBiquadFilter();
    this.transitionBreezeFilter.type = 'bandpass';
    this.transitionBreezeFilter.frequency.setValueAtTime(340, now);
    this.transitionBreezeFilter.Q.setValueAtTime(1.15, now);
    src.connect(this.transitionBreezeFilter);
    this.transitionBreezeFilter.connect(this.transitionBreezeGain);

    // Translucent fifths halo gliding gently through Dove-smooth cross-dissolves
    this.transitionHaloGain = ctx.createGain();
    this.transitionHaloGain.gain.setValueAtTime(0, now);
    this.transitionHaloGain.connect(this.reverbSendBus!);
    for (const hz of [261.63, 392.0, 587.33]) {
      const o = this.createContinuousOsc(ctx, 'sine', hz);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.022, now);
      o.connect(g);
      g.connect(this.transitionHaloGain);
    }
  }

  // ===========================================================================
  // Silky Parameter Smoothing (Zero Clicks, Zero Snaps)
  // ===========================================================================

  private applyMasterGain(tau = 0.1): void {
    if (!this.ctx || !this.masterGain) return;
    const target = this.muted ? 0 : Math.pow(this.volume, 1.35) * 0.88;
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, tau);
  }

  private applyVisibilityGain(): void {
    if (!this.ctx || !this.visibilityGain) return;
    const hidden = typeof document !== 'undefined' && document.hidden;
    this.visibilityGain.gain.setTargetAtTime(
      hidden ? 0 : 1,
      this.ctx.currentTime,
      hidden ? 0.1 : 0.28
    );
  }

  private applyStateSmooth(state: AudioUpdateState, tau = 0.48): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const day = clamp(state.dayLight, 0, 1);
    const trans = clamp(state.transitionEnergy, 0, 1);
    const yearNorm = clamp((state.year - 1776) / 250, 0, 1);

    // Atlas view softly pulls back close city stems and illuminates the contemplative museum pad
    const bedScale = (state.isAtlas ? 0.46 : 1.0) * (1.0 - 0.18 * trans);
    for (const bed of SOUND_BEDS) {
      const g = this.stemGains[bed];
      if (!g) continue;
      const target = bed === state.soundBed ? bedScale : 0.0;
      g.gain.setTargetAtTime(target, now, tau);
    }

    // Smooth weather crossfade (dimmed gently when high up on the Grand Atlas)
    const weatherScale = state.isAtlas ? 0.25 : 1.0;
    for (const w of WEATHER_LAYERS) {
      const g = this.weatherGains[w];
      if (!g) continue;
      const target = state.weather === w ? weatherScale : 0.0;
      g.gain.setTargetAtTime(target, now, tau * 1.1);
    }

    // Atlas resonance pad swells warmly when viewing the 3D US tabletop
    if (this.atlasPadGain && this.atlasPadFilter) {
      this.atlasPadGain.gain.setTargetAtTime(state.isAtlas ? 0.72 : 0.0, now, 0.55);
      // Evolves subtly brighter as America grows from 1776 to 2026
      this.atlasPadFilter.frequency.setTargetAtTime(520 + yearNorm * 580, now, 0.45);
    }

    // Subtle spectral response to dayLight & Atlas perspective on Dry Warm Bus
    if (this.dryWarmBus) {
      const baseCut = state.isAtlas ? 4600 : 5800;
      const dayShift = day * 900;
      this.dryWarmBus.frequency.setTargetAtTime(clamp(baseCut + dayShift, 3600, 6800), now, 0.4);
    }

    if (this.modernPadFilter) {
      this.modernPadFilter.frequency.setTargetAtTime(1150 + day * 680 + yearNorm * 240, now, 0.5);
    }

    // Silky continuous stratospheric breeze + halo mapped smoothly to transitionEnergy
    if (this.transitionBreezeGain && this.transitionBreezeFilter && this.transitionHaloGain) {
      const smoothTrans = trans * trans * (3 - 2 * trans);
      this.transitionBreezeGain.gain.setTargetAtTime(smoothTrans * 0.22, now, 0.14);
      this.transitionBreezeFilter.frequency.setTargetAtTime(320 + smoothTrans * 860, now, 0.14);
      this.transitionHaloGain.gain.setTargetAtTime(smoothTrans * 0.55, now, 0.18);
    }
  }

  // ===========================================================================
  // Periodic Procedural Musical & Environmental Scheduler
  // ===========================================================================

  private tickScheduler(): void {
    if (
      this.disposed ||
      !this.initialized ||
      !this.ctx ||
      this.ctx.state !== 'running' ||
      this.muted ||
      !this.ambienceEnabled ||
      (typeof document !== 'undefined' && document.hidden)
    ) {
      return;
    }

    const now = this.ctx.currentTime;
    const { soundBed, weather, isAtlas } = this.state;

    // 1. Colonial Harbor: distant bronze harbor bell + soft campfire crackles
    if (soundBed === 'colonial_harbor') {
      if (now >= this.nextBellAt) {
        this.scheduleBronzeBell(now + 0.05, 310, isAtlas ? 0.08 : 0.14, -0.35 + Math.random() * 0.7);
        this.nextBellAt = now + 8.5 + Math.random() * 5.5;
      }
      if (!isAtlas && now >= this.nextCrackleAt) {
        this.scheduleCampfireCrackle(now + 0.02);
        this.nextCrackleAt = now + 0.18 + Math.random() * 0.42;
      }
    }

    // 2. Frontier Rail: rhythmic 4/4 gated brown-noise steam chug + 3-voice brass whistle
    if (soundBed === 'frontier_rail') {
      if (!isAtlas && now >= this.nextTrainChugAt) {
        // Schedule next 2 beats cleanly on audio clock
        const beatDur = 0.31; // ~3.2 Hz authentic steam cadence
        let t = Math.max(now + 0.02, this.nextTrainChugAt);
        while (t < now + 0.34) {
          this.scheduleSteamChug(t, this.trainBeatIdx % 4);
          this.trainBeatIdx++;
          t += beatDur;
        }
        this.nextTrainChugAt = t;
      }
      if (now >= this.nextWhistleAt) {
        this.scheduleSteamWhistle(now + 0.08, isAtlas ? 0.09 : 0.18);
        this.nextWhistleAt = now + 10.5 + Math.random() * 6.5;
      }
    }

    // 3. Deco Rain Jazz: slow drifting muted Rhodes/vibraphone 9th voicings
    if (soundBed === 'deco_rain_jazz' && now >= this.nextJazzChordAt) {
      const voicing = JAZZ_VOICINGS_MIDI[this.jazzChordIdx % JAZZ_VOICINGS_MIDI.length];
      this.jazzChordIdx++;
      this.scheduleRhodesChord(now + 0.06, voicing, 4.3, isAtlas ? 0.08 : 0.16);
      this.nextJazzChordAt = now + 4.2 + Math.random() * 0.7;
    }

    // 4. Mid-Century Neon: Doppler passing highway breeze
    if (soundBed === 'midcentury_neon' && !isAtlas && now >= this.nextCarAt) {
      this.scheduleDopplerCar(now + 0.06, this.carDir);
      this.carDir *= -1;
      this.nextCarAt = now + 4.8 + Math.random() * 4.2;
    }

    // 5. Space Coast: subtle mission-control telemetry shimmer + distant lighthouse fog-bell
    if (soundBed === 'space_coast') {
      if (now >= this.nextTelemetryAt) {
        this.scheduleTelemetryShimmer(now + 0.04, isAtlas ? 0.04 : 0.08);
        this.nextTelemetryAt = now + 3.6 + Math.random() * 3.8;
      }
      if (now >= this.nextSpaceBellAt) {
        this.scheduleBronzeBell(now + 0.08, 246.94, isAtlas ? 0.07 : 0.12, -0.48);
        this.nextSpaceBellAt = now + 11.5 + Math.random() * 5.5;
      }
    }

    // 6. Dynamic weather accent events
    if (!isAtlas && weather === 'rain' && now >= this.nextThunderAt) {
      this.scheduleDistantThunder(now + 0.1);
      this.nextThunderAt = now + 11.5 + Math.random() * 8.5;
    }
    if (weather === 'mist' && now >= this.nextFoghornAt) {
      this.scheduleFoghornSwell(now + 0.1, isAtlas ? 0.06 : 0.13);
      this.nextFoghornAt = now + 10.0 + Math.random() * 6.5;
    }
    if (!isAtlas && weather === 'fireworks' && now >= this.nextFireworkAmbientAt) {
      this.scheduleAmbientSparkle(now + 0.04);
      this.nextFireworkAmbientAt = now + 0.35 + Math.random() * 0.85;
    }
  }

  // ===========================================================================
  // Procedural Ambient Voice Generators
  // ===========================================================================

  private scheduleBronzeBell(t0: number, f0: number, gain: number, pan: number): void {
    const ctx = this.ctx!;
    const out = this.stemGains[this.state.soundBed] ?? this.ambienceBus!;
    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(pan, t0);
    panner.connect(out);

    const wet = ctx.createGain();
    wet.gain.setValueAtTime(0.75, t0);
    panner.connect(wet);
    wet.connect(this.reverbSendBus!);

    // Inharmonic bronze partials (prime, octave, minor 3rd 2.41x, upper 3.85x)
    const partials: Array<[number, number, number]> = [
      [1.0, 1.0, 3.2],
      [2.0, 0.42, 1.9],
      [2.41, 0.34, 1.35],
      [3.85, 0.12, 0.65],
    ];
    for (const [ratio, amp, decay] of partials) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f0 * ratio, t0);
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t0);
      env.gain.linearRampToValueAtTime(gain * amp * 0.45, t0 + 0.012);
      env.gain.exponentialRampToValueAtTime(0.0001, t0 + decay);
      osc.connect(env);
      env.connect(panner);
      osc.start(t0);
      osc.stop(t0 + decay + 0.05);
    }
  }

  private scheduleCampfireCrackle(t0: number): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.whiteBuf!;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1800 + Math.random() * 2600, t0);
    bp.Q.setValueAtTime(2.6, t0);

    const dur = 0.008 + Math.random() * 0.014;
    const env = ctx.createGain();
    const peak = 0.025 + Math.random() * 0.055;
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(peak, t0 + 0.0018);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(-0.45 + Math.random() * 0.9, t0);

    src.connect(bp);
    bp.connect(env);
    env.connect(panner);
    panner.connect(this.stemGains.colonial_harbor!);

    src.start(t0, Math.random() * 1.4, dur + 0.02);
  }

  private scheduleSteamChug(t0: number, beat: number): void {
    const ctx = this.ctx!;
    const accent = beat === 0 ? 1.25 : beat === 2 ? 0.95 : 0.68;
    const stem = this.stemGains.frontier_rail!;

    // Bandpass brown-noise chug body (450Hz)
    const src = ctx.createBufferSource();
    src.buffer = this.brownBuf!;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(440 + (beat === 0 ? 75 : 0), t0);
    bp.Q.setValueAtTime(1.15, t0);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(0.17 * accent, t0 + 0.018);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.21);

    src.connect(bp);
    bp.connect(env);
    env.connect(stem);
    src.start(t0, Math.random() * 3.0, 0.24);

    // Warm 75Hz piston thump
    const thump = ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(84, t0);
    thump.frequency.exponentialRampToValueAtTime(52, t0 + 0.09);
    const tEnv = ctx.createGain();
    tEnv.gain.setValueAtTime(0.0001, t0);
    tEnv.gain.linearRampToValueAtTime(0.065 * accent, t0 + 0.01);
    tEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.11);
    thump.connect(tEnv);
    tEnv.connect(stem);
    thump.start(t0);
    thump.stop(t0 + 0.13);
  }

  private scheduleSteamWhistle(t0: number, level: number): void {
    const ctx = this.ctx!;
    const dur = 1.9;
    const stem = this.stemGains.frontier_rail!;

    const lpf = ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.setValueAtTime(1400, t0);
    lpf.Q.setValueAtTime(0.7, t0);

    const masterEnv = ctx.createGain();
    masterEnv.gain.setValueAtTime(0.0001, t0);
    masterEnv.gain.linearRampToValueAtTime(level, t0 + 0.2);
    masterEnv.gain.setValueAtTime(level * 0.92, t0 + dur - 0.52);
    masterEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(-0.22 + Math.random() * 0.44, t0);

    lpf.connect(masterEnv);
    masterEnv.connect(panner);
    panner.connect(stem);
    const rev = ctx.createGain();
    rev.gain.setValueAtTime(0.68, t0);
    panner.connect(rev);
    rev.connect(this.reverbSendBus!);

    // Warm 3-voice detuned American brass steam whistle chord: F4-Ab4-C5 with pitch-droop release
    const notes = [65, 68.03, 71.97];
    for (const mn of notes) {
      const f0 = midiToHz(mn);
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f0 * 0.985, t0);
      osc.frequency.linearRampToValueAtTime(f0, t0 + 0.18);
      osc.frequency.setValueAtTime(f0, t0 + dur - 0.5);
      osc.frequency.exponentialRampToValueAtTime(f0 * 0.942, t0 + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.32, t0);
      osc.connect(g);
      g.connect(lpf);
      osc.start(t0);
      osc.stop(t0 + dur + 0.06);
    }

    // Breathy steam hiss
    const hiss = ctx.createBufferSource();
    hiss.buffer = this.pinkBuf!;
    const hbp = ctx.createBiquadFilter();
    hbp.type = 'bandpass';
    hbp.frequency.setValueAtTime(1600, t0);
    hbp.Q.setValueAtTime(1.1, t0);
    const hg = ctx.createGain();
    hg.gain.setValueAtTime(0.14, t0);
    hiss.connect(hbp);
    hbp.connect(hg);
    hg.connect(lpf);
    hiss.start(t0, Math.random() * 2.0, dur + 0.08);
  }

  private scheduleRhodesChord(
    t0: number,
    midiNotes: readonly number[],
    dur: number,
    level: number
  ): void {
    const ctx = this.ctx!;
    const stem = this.stemGains.deco_rain_jazz!;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2150, t0);
    lp.Q.setValueAtTime(0.55, t0);
    lp.connect(stem);

    // Subtle 0.32Hz vinyl/tape pitch wow shared across chord
    const wow = ctx.createOscillator();
    wow.type = 'sine';
    wow.frequency.setValueAtTime(0.32, t0);
    wow.start(t0);
    wow.stop(t0 + dur + 0.25);

    midiNotes.forEach((mn, idx) => {
      const start = t0 + idx * 0.045;
      const f0 = midiToHz(mn);
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(-0.36 + (idx / Math.max(1, midiNotes.length - 1)) * 0.72, start);
      panner.connect(lp);

      // Fundamental mellow sine
      const o1 = ctx.createOscillator();
      o1.type = 'sine';
      o1.frequency.setValueAtTime(f0, start);
      const wowGain = ctx.createGain();
      wowGain.gain.setValueAtTime(f0 * 0.0022, start);
      wow.connect(wowGain);
      wowGain.connect(o1.frequency);

      const e1 = ctx.createGain();
      e1.gain.setValueAtTime(0.0001, start);
      e1.gain.linearRampToValueAtTime(level * 0.34, start + 0.025);
      e1.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      o1.connect(e1);
      e1.connect(panner);
      o1.start(start);
      o1.stop(start + dur + 0.06);

      // Warm bell-tine 3rd harmonic sparkle (short decay like vintage Rhodes/vibraphone)
      const o3 = ctx.createOscillator();
      o3.type = 'sine';
      o3.frequency.setValueAtTime(f0 * 3.0, start);
      const e3 = ctx.createGain();
      e3.gain.setValueAtTime(0.0001, start);
      e3.gain.linearRampToValueAtTime(level * 0.085, start + 0.012);
      e3.gain.exponentialRampToValueAtTime(0.0001, start + 0.42);
      o3.connect(e3);
      e3.connect(panner);
      o3.start(start);
      o3.stop(start + 0.46);
    });
  }

  private scheduleDopplerCar(t0: number, dir: number): void {
    const ctx = this.ctx!;
    const dur = 2.6;
    const stem = this.stemGains.midcentury_neon!;

    const src = ctx.createBufferSource();
    src.buffer = this.pinkBuf!;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(560, t0);
    lp.frequency.exponentialRampToValueAtTime(195, t0 + dur);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(0.14, t0 + dur * 0.48);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(-0.82 * dir, t0);
    panner.pan.linearRampToValueAtTime(0.82 * dir, t0 + dur);

    src.connect(lp);
    lp.connect(env);
    env.connect(panner);
    panner.connect(stem);
    src.start(t0, Math.random() * 1.2, dur + 0.08);
  }

  private scheduleTelemetryShimmer(t0: number, level: number): void {
    const ctx = this.ctx!;
    const freqs = [880, 1174.66, 1318.5, 1760];
    const f = freqs[Math.floor(Math.random() * freqs.length)];
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(f, t0);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(level * 0.35, t0 + 0.04);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.72);

    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(-0.45 + Math.random() * 0.9, t0);

    osc.connect(env);
    env.connect(panner);
    panner.connect(this.stemGains.space_coast!);
    panner.connect(this.reverbSendBus!);
    osc.start(t0);
    osc.stop(t0 + 0.76);
  }

  private scheduleDistantThunder(t0: number): void {
    const ctx = this.ctx!;
    const dur = 3.2;
    const src = ctx.createBufferSource();
    src.buffer = this.brownBuf!;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(88, t0);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(0.17, t0 + 0.75);
    env.gain.linearRampToValueAtTime(0.11, t0 + 1.55);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    src.connect(lp);
    lp.connect(env);
    env.connect(this.weatherGains.rain!);
    src.start(t0, Math.random() * 0.8, dur + 0.1);
  }

  private scheduleFoghornSwell(t0: number, level: number): void {
    const ctx = this.ctx!;
    const dur = 2.9;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(240, t0);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(level, t0 + 0.65);
    env.gain.setValueAtTime(level * 0.88, t0 + 1.75);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    lp.connect(env);
    env.connect(this.weatherGains.mist!);
    env.connect(this.reverbSendBus!);

    for (const [hz, amp] of [
      [116.54, 0.75],
      [174.61, 0.32],
    ] as const) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(hz, t0);
      const g = ctx.createGain();
      g.gain.setValueAtTime(amp * 0.35, t0);
      o.connect(g);
      g.connect(lp);
      o.start(t0);
      o.stop(t0 + dur + 0.08);
    }
  }

  private scheduleAmbientSparkle(t0: number): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.whiteBuf!;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2800 + Math.random() * 2800, t0);
    bp.Q.setValueAtTime(2.0, t0);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(0.032, t0 + 0.003);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.025);
    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(-0.65 + Math.random() * 1.3, t0);
    src.connect(bp);
    bp.connect(env);
    env.connect(panner);
    panner.connect(this.weatherGains.fireworks!);
    src.start(t0, Math.random() * 1.5, 0.035);
  }

  // ===========================================================================
  // Synced One-Shot Tactile & Cinematic Cues (triggerCue)
  // ===========================================================================

  private playOdometerTick(intensity: number, pan: number, pitch: number): void {
    const ctx = this.ctx!;
    const t0 = ctx.currentTime;

    // Crisp watchmaker escapement impulse (1.6ms noise snap + resonant 2.8kHz micro-ping)
    const src = ctx.createBufferSource();
    src.buffer = this.whiteBuf!;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2800 * pitch, t0);
    bp.Q.setValueAtTime(3.2, t0);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(0.11 * intensity, t0 + 0.0009);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.011);

    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(pan, t0);

    src.connect(bp);
    bp.connect(env);
    env.connect(panner);
    panner.connect(this.foleyBus!);
    src.start(t0, Math.random() * 1.4, 0.016);

    const ping = ctx.createOscillator();
    ping.type = 'sine';
    ping.frequency.setValueAtTime(2650 * pitch, t0);
    const pEnv = ctx.createGain();
    pEnv.gain.setValueAtTime(0.0001, t0);
    pEnv.gain.linearRampToValueAtTime(0.032 * intensity, t0 + 0.0008);
    pEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.009);
    ping.connect(pEnv);
    pEnv.connect(panner);
    ping.start(t0);
    ping.stop(t0 + 0.014);
  }

  private playLensClick(intensity: number, pan: number, pitch: number): void {
    const ctx = this.ctx!;
    const t0 = ctx.currentTime;

    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(pan, t0);
    panner.connect(this.foleyBus!);

    // Tactile antique brass detent click
    const clickSrc = ctx.createBufferSource();
    clickSrc.buffer = this.whiteBuf!;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2150 * pitch, t0);
    bp.Q.setValueAtTime(4.0, t0);
    const cEnv = ctx.createGain();
    cEnv.gain.setValueAtTime(0.0001, t0);
    cEnv.gain.linearRampToValueAtTime(0.14 * intensity, t0 + 0.0015);
    cEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.018);
    clickSrc.connect(bp);
    bp.connect(cEnv);
    cEnv.connect(panner);
    clickSrc.start(t0, Math.random() * 1.2, 0.025);

    // Solid brass detent body thock
    const body = ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.setValueAtTime(440 * pitch, t0);
    body.frequency.exponentialRampToValueAtTime(195 * pitch, t0 + 0.026);
    const bEnv = ctx.createGain();
    bEnv.gain.setValueAtTime(0.0001, t0);
    bEnv.gain.linearRampToValueAtTime(0.09 * intensity, t0 + 0.002);
    bEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.032);
    body.connect(bEnv);
    bEnv.connect(panner);
    body.start(t0);
    body.stop(t0 + 0.04);

    // Subtle warm 220ms harmonic wash into hall reverb
    for (const hz of [523.25 * pitch, 783.99 * pitch]) {
      const wash = ctx.createOscillator();
      wash.type = 'sine';
      wash.frequency.setValueAtTime(hz, t0);
      const wEnv = ctx.createGain();
      wEnv.gain.setValueAtTime(0.0001, t0);
      wEnv.gain.linearRampToValueAtTime(0.026 * intensity, t0 + 0.028);
      wEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.24);
      wash.connect(wEnv);
      wEnv.connect(this.reverbSendBus!);
      wEnv.connect(panner);
      wash.start(t0);
      wash.stop(t0 + 0.27);
    }
  }

  private playMapHop(intensity: number, pan: number): void {
    const ctx = this.ctx!;
    const t0 = ctx.currentTime;
    const dur = 1.65;

    // 1. Airy parabolic flight whoosh (280 -> 1120 -> 340Hz bandpass arch)
    const src = ctx.createBufferSource();
    src.buffer = this.pinkBuf!;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.setValueAtTime(1.1, t0);
    bp.frequency.setValueAtTime(280, t0);
    bp.frequency.exponentialRampToValueAtTime(1120, t0 + dur * 0.48);
    bp.frequency.exponentialRampToValueAtTime(320, t0 + dur);

    const wEnv = ctx.createGain();
    wEnv.gain.setValueAtTime(0.0001, t0);
    wEnv.gain.linearRampToValueAtTime(0.22 * intensity, t0 + dur * 0.45);
    wEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(clamp(-pan * 0.65 - 0.2, -0.8, 0.8), t0);
    panner.pan.linearRampToValueAtTime(clamp(pan * 0.65 + 0.2, -0.8, 0.8), t0 + dur);

    src.connect(bp);
    bp.connect(wEnv);
    wEnv.connect(panner);
    panner.connect(this.foleyBus!);
    const rev = ctx.createGain();
    rev.gain.setValueAtTime(0.55, t0);
    panner.connect(rev);
    rev.connect(this.reverbSendBus!);
    src.start(t0, Math.random() * 1.5, dur + 0.1);

    // 2. Soft mechanical velvet stage-lift latch thump (synced toward touchdown)
    const thT = t0 + 0.92;
    const thump = ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(180, thT);
    thump.frequency.exponentialRampToValueAtTime(56, thT + 0.13);
    const thEnv = ctx.createGain();
    thEnv.gain.setValueAtTime(0.0001, thT);
    thEnv.gain.linearRampToValueAtTime(0.16 * intensity, thT + 0.012);
    thEnv.gain.exponentialRampToValueAtTime(0.0001, thT + 0.19);
    thump.connect(thEnv);
    thEnv.connect(this.foleyBus!);
    thEnv.connect(this.reverbSendBus!);
    thump.start(thT);
    thump.stop(thT + 0.22);
  }

  private playFireworkBurst(intensity: number, pan: number): void {
    const ctx = this.ctx!;
    const t0 = ctx.currentTime;

    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(pan, t0);
    panner.connect(this.foleyBus!);
    const rev = ctx.createGain();
    rev.gain.setValueAtTime(0.65, t0);
    panner.connect(rev);
    rev.connect(this.reverbSendBus!);

    // 1. Delicate rising launch whistle
    const wh = ctx.createOscillator();
    wh.type = 'sine';
    wh.frequency.setValueAtTime(560, t0);
    wh.frequency.exponentialRampToValueAtTime(1680, t0 + 0.34);
    const whEnv = ctx.createGain();
    whEnv.gain.setValueAtTime(0.0001, t0);
    whEnv.gain.linearRampToValueAtTime(0.032 * intensity, t0 + 0.14);
    whEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.36);
    wh.connect(whEnv);
    whEnv.connect(panner);
    wh.start(t0);
    wh.stop(t0 + 0.38);

    // 2. Airy shell boom at t0 + 0.38s
    const boomT = t0 + 0.38;
    const boomSrc = ctx.createBufferSource();
    boomSrc.buffer = this.brownBuf!;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(340, boomT);
    lp.frequency.exponentialRampToValueAtTime(85, boomT + 0.55);
    const bEnv = ctx.createGain();
    bEnv.gain.setValueAtTime(0.0001, boomT);
    bEnv.gain.linearRampToValueAtTime(0.32 * intensity, boomT + 0.012);
    bEnv.gain.exponentialRampToValueAtTime(0.0001, boomT + 0.62);
    boomSrc.connect(lp);
    lp.connect(bEnv);
    bEnv.connect(panner);
    boomSrc.start(boomT, Math.random() * 2.0, 0.68);

    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(92, boomT);
    sub.frequency.exponentialRampToValueAtTime(42, boomT + 0.24);
    const sEnv = ctx.createGain();
    sEnv.gain.setValueAtTime(0.0001, boomT);
    sEnv.gain.linearRampToValueAtTime(0.18 * intensity, boomT + 0.008);
    sEnv.gain.exponentialRampToValueAtTime(0.0001, boomT + 0.28);
    sub.connect(sEnv);
    sEnv.connect(panner);
    sub.start(boomT);
    sub.stop(boomT + 0.32);

    // 3. Radiating high sparkle crackles
    for (let i = 0; i < 12; i++) {
      const st = boomT + 0.08 + Math.random() * 0.95;
      const sp = ctx.createBufferSource();
      sp.buffer = this.whiteBuf!;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2600 + Math.random() * 3400, st);
      bp.Q.setValueAtTime(2.2, st);
      const decay = Math.exp(-(st - boomT) * 1.4);
      const spEnv = ctx.createGain();
      spEnv.gain.setValueAtTime(0.0001, st);
      spEnv.gain.linearRampToValueAtTime((0.04 + Math.random() * 0.06) * intensity * decay, st + 0.002);
      spEnv.gain.exponentialRampToValueAtTime(0.0001, st + 0.022);
      const spPan = ctx.createStereoPanner();
      spPan.pan.setValueAtTime(clamp(pan + (Math.random() - 0.5) * 0.6, -0.95, 0.95), st);
      sp.connect(bp);
      bp.connect(spEnv);
      spEnv.connect(spPan);
      spPan.connect(this.foleyBus!);
      spPan.connect(this.reverbSendBus!);
      sp.start(st, Math.random() * 1.4, 0.032);
    }
  }

  private playRocketIgnition(intensity: number, pan: number): void {
    const ctx = this.ctx!;
    const t0 = ctx.currentTime;
    const dur = 2.9;

    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(pan * 0.5, t0);
    panner.connect(this.foleyBus!);
    const rev = ctx.createGain();
    rev.gain.setValueAtTime(0.45, t0);
    panner.connect(rev);
    rev.connect(this.reverbSendBus!);

    // 1. Sub-bass Saturn V / booster roar (38-140Hz)
    const subSrc = ctx.createBufferSource();
    subSrc.buffer = this.brownBuf!;
    const subLp = ctx.createBiquadFilter();
    subLp.type = 'lowpass';
    subLp.frequency.setValueAtTime(135, t0);
    subLp.frequency.linearRampToValueAtTime(165, t0 + 1.1);
    subLp.frequency.exponentialRampToValueAtTime(72, t0 + dur);

    const subEnv = ctx.createGain();
    subEnv.gain.setValueAtTime(0.0001, t0);
    subEnv.gain.linearRampToValueAtTime(0.46 * intensity, t0 + 0.42);
    subEnv.gain.setValueAtTime(0.42 * intensity, t0 + 1.65);
    subEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    subSrc.connect(subLp);
    subLp.connect(subEnv);
    subEnv.connect(panner);
    subSrc.start(t0, Math.random() * 1.0, dur + 0.1);

    // 2. Waveshaped rocket exhaust crackle (400-2400Hz)
    const crkSrc = ctx.createBufferSource();
    crkSrc.buffer = this.pinkBuf!;
    const crkBp = ctx.createBiquadFilter();
    crkBp.type = 'bandpass';
    crkBp.frequency.setValueAtTime(720, t0);
    crkBp.frequency.linearRampToValueAtTime(1350, t0 + 1.1);
    crkBp.frequency.exponentialRampToValueAtTime(520, t0 + dur);
    crkBp.Q.setValueAtTime(0.75, t0);

    const shaper = ctx.createWaveShaper();
    shaper.curve = this.satCurve!;
    shaper.oversample = '2x';

    const crkEnv = ctx.createGain();
    crkEnv.gain.setValueAtTime(0.0001, t0);
    crkEnv.gain.linearRampToValueAtTime(0.22 * intensity, t0 + 0.5);
    crkEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    crkSrc.connect(crkBp);
    crkBp.connect(shaper);
    shaper.connect(crkEnv);
    crkEnv.connect(panner);
    crkSrc.start(t0, Math.random() * 1.0, dur + 0.1);

    // 3. Seismic 42Hz turbine chest-rumble
    const rumble = ctx.createOscillator();
    rumble.type = 'sine';
    rumble.frequency.setValueAtTime(42, t0);
    rumble.frequency.linearRampToValueAtTime(56, t0 + 1.8);
    const rEnv = ctx.createGain();
    rEnv.gain.setValueAtTime(0.0001, t0);
    rEnv.gain.linearRampToValueAtTime(0.16 * intensity, t0 + 0.45);
    rEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    rumble.connect(rEnv);
    rEnv.connect(panner);
    rumble.start(t0);
    rumble.stop(t0 + dur + 0.08);
  }

  private playScaffoldClink(intensity: number, pan: number, pitch: number): void {
    const ctx = this.ctx!;
    const t0 = ctx.currentTime;
    const isBrass = Math.random() > 0.45;

    const osc = ctx.createOscillator();
    osc.type = isBrass ? 'sine' : 'triangle';
    const baseHz = isBrass
      ? (1850 + Math.random() * 750) * pitch
      : (640 + Math.random() * 340) * pitch;
    osc.frequency.setValueAtTime(baseHz, t0);
    if (!isBrass) {
      osc.frequency.exponentialRampToValueAtTime(baseHz * 0.78, t0 + 0.032);
    }

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime((isBrass ? 0.038 : 0.062) * intensity, t0 + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + (isBrass ? 0.095 : 0.042));

    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(pan || (-0.5 + Math.random()), t0);

    osc.connect(env);
    env.connect(panner);
    panner.connect(this.foleyBus!);
    const rev = ctx.createGain();
    rev.gain.setValueAtTime(0.32, t0);
    panner.connect(rev);
    rev.connect(this.reverbSendBus!);
    osc.start(t0);
    osc.stop(t0 + 0.12);
  }
}
