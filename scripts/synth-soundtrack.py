#!/usr/bin/env python3
"""
Chronicle of America: 1776-2026 — Procedural Cinema Soundtrack Synthesizer
Zero external audio assets. Synthesizes a 48kHz 16-bit stereo WAV soundtrack
aligned to the 10-act Chronological Cross-Continental Saga (default 90s).

Usage:
    python3 scripts/synth-soundtrack.py --duration 90 --out dist-video/soundtrack.wav
"""

from __future__ import annotations

import argparse
import math
import os
import struct
import sys
import wave
from typing import Iterable, Sequence, Tuple

try:
    import numpy as np  # type: ignore

    HAS_NUMPY = True
except ImportError:
    HAS_NUMPY = False

SAMPLE_RATE = 48000


def midi_to_hz(midi: float) -> float:
    return 440.0 * (2.0 ** ((midi - 69.0) / 12.0))


# =============================================================================
# NumPy High-Fidelity Procedural Synthesis Engine
# =============================================================================

if HAS_NUMPY:

    def _fft_filter(
        sig: np.ndarray,
        sr: int,
        low_hz: float | None = None,
        high_hz: float | None = None,
        order: int = 3,
    ) -> np.ndarray:
        """Zero-phase Butterworth-magnitude filter in frequency domain (1D or 2xN)."""
        n = sig.shape[-1]
        if n < 8:
            return sig.copy()
        n_fft = 1 << (n - 1).bit_length()
        freqs = np.fft.rfftfreq(n_fft, d=1.0 / sr)
        gain = np.ones_like(freqs, dtype=np.float64)
        if low_hz is not None and low_hz > 0.0:
            ratio = np.where(freqs > 0.0, low_hz / np.maximum(freqs, 1e-6), 1e9)
            gain /= np.sqrt(1.0 + np.power(np.minimum(ratio, 1e4), 2 * order))
            gain[0] = 0.0
        if high_hz is not None and high_hz > 0.0:
            ratio = freqs / high_hz
            gain /= np.sqrt(1.0 + np.power(np.minimum(ratio, 1e4), 2 * order))
        spec = np.fft.rfft(sig, n=n_fft, axis=-1)
        out = np.fft.irfft(spec * gain, n=n_fft, axis=-1)
        return out[..., :n]

    def _pink_noise(n: int, rng: np.random.Generator) -> np.ndarray:
        """Accurate 1/f pink noise via spectral shaping."""
        n_fft = 1 << (n - 1).bit_length()
        white = rng.standard_normal(n_fft)
        spec = np.fft.rfft(white)
        freqs = np.fft.rfftfreq(n_fft, d=1.0 / SAMPLE_RATE)
        scale = np.zeros_like(freqs)
        scale[1:] = 1.0 / np.sqrt(freqs[1:])
        pink = np.fft.irfft(spec * scale, n=n_fft)[:n]
        std = float(np.std(pink)) + 1e-9
        return pink / std

    def _brown_noise(n: int, rng: np.random.Generator) -> np.ndarray:
        """Warm 1/f^2 brown noise with sub-20Hz DC drift removed."""
        n_fft = 1 << (n - 1).bit_length()
        white = rng.standard_normal(n_fft)
        spec = np.fft.rfft(white)
        freqs = np.fft.rfftfreq(n_fft, d=1.0 / SAMPLE_RATE)
        scale = np.zeros_like(freqs)
        valid = freqs >= 18.0
        scale[valid] = 1.0 / freqs[valid]
        brown = np.fft.irfft(spec * scale, n=n_fft)[:n]
        std = float(np.std(brown)) + 1e-9
        return brown / std

    def _smooth_window(
        t: np.ndarray, t0: float, t1: float, fade_in: float, fade_out: float
    ) -> np.ndarray:
        """Raised-cosine window active on [t0, t1]."""
        env = np.zeros_like(t, dtype=np.float64)
        mask = (t >= t0) & (t <= t1)
        if not np.any(mask):
            return env
        tm = t[mask]
        e = np.ones_like(tm)
        fi = max(fade_in, 1e-4)
        fo = max(fade_out, 1e-4)
        in_m = tm < (t0 + fi)
        if np.any(in_m):
            x = np.clip((tm[in_m] - t0) / fi, 0.0, 1.0)
            e[in_m] *= 0.5 - 0.5 * np.cos(math.pi * x)
        out_m = tm > (t1 - fo)
        if np.any(out_m):
            x = np.clip((t1 - tm[out_m]) / fo, 0.0, 1.0)
            e[out_m] *= 0.5 - 0.5 * np.cos(math.pi * x)
        env[mask] = e
        return env

    def _pan_gains(pan: float) -> Tuple[float, float]:
        """Constant-power stereo pan in [-1, 1]."""
        p = max(-1.0, min(1.0, pan))
        angle = (p + 1.0) * 0.25 * math.pi
        return math.cos(angle), math.sin(angle)

    class StereoMixer:
        """Dual-bus stereo mixer: dry warm bus + wet hall reverb send bus."""

        def __init__(self, n_samples: int, sr: int = SAMPLE_RATE) -> None:
            self.n = n_samples
            self.sr = sr
            self.dry = np.zeros((2, n_samples), dtype=np.float64)
            self.wet = np.zeros((2, n_samples), dtype=np.float64)

        def add_stereo(
            self,
            start_s: float,
            left: np.ndarray,
            right: np.ndarray,
            gain: float = 1.0,
            reverb_send: float = 0.35,
        ) -> None:
            i0 = int(round(start_s * self.sr))
            length = min(len(left), len(right))
            if i0 >= self.n or i0 + length <= 0 or length <= 0:
                return
            src_start = max(0, -i0)
            dst_start = max(0, i0)
            dst_end = min(self.n, i0 + length)
            count = dst_end - dst_start
            if count <= 0:
                return
            l_seg = left[src_start : src_start + count] * gain
            r_seg = right[src_start : src_start + count] * gain
            self.dry[0, dst_start:dst_end] += l_seg
            self.dry[1, dst_start:dst_end] += r_seg
            if reverb_send > 0.0:
                self.wet[0, dst_start:dst_end] += l_seg * reverb_send
                self.wet[1, dst_start:dst_end] += r_seg * reverb_send

        def add_mono(
            self,
            start_s: float,
            mono: np.ndarray,
            gain: float = 1.0,
            pan: float = 0.0,
            reverb_send: float = 0.35,
        ) -> None:
            gl, gr = _pan_gains(pan)
            self.add_stereo(
                start_s,
                mono * gl,
                mono * gr,
                gain=gain,
                reverb_send=reverb_send,
            )

        def render_master(self, rng: np.random.Generator) -> np.ndarray:
            """Apply warm hall convolution reverb, gentle EQ, dynamics & limiting."""
            # 1. Generate warm 2.4s stereo museum hall IR
            ir_dur = min(2.4, max(0.8, self.n / self.sr * 0.45))
            ir_n = int(ir_dur * self.sr)
            t_ir = np.arange(ir_n, dtype=np.float64) / self.sr
            ir = np.zeros((2, ir_n), dtype=np.float64)

            for ch in range(2):
                p = _pink_noise(ir_n, rng)
                # Exponential decay with soft 18ms pre-delay bloom
                pre_s = 0.016 + ch * 0.003
                decay = np.where(
                    t_ir >= pre_s,
                    np.exp(-3.1 * (t_ir - pre_s)),
                    0.0,
                )
                # Smooth fade-in after pre-delay
                onset = np.clip((t_ir - pre_s) / 0.025, 0.0, 1.0)
                tail = p * decay * onset
                # Frequency damping: warm low-pass at 2.6kHz + remove sub-90Hz mud
                tail = _fft_filter(tail, self.sr, low_hz=95.0, high_hz=2650.0, order=2)
                # Add subtle early reflections for warm wood/stone hall width
                er_times = [0.014, 0.023, 0.034, 0.049, 0.068]
                er_amps = [0.32, 0.24, 0.19, 0.14, 0.10]
                for idx_er, (et, ea) in enumerate(zip(er_times, er_amps)):
                    pos = int((et + (0.0020 if (idx_er + ch) % 2 else 0.0)) * self.sr)
                    if pos < ir_n:
                        tail[pos] += ea
                ir[ch] = tail

            # Normalize IR L2 energy cleanly to ~0.46 so hall tail sits behind instruments
            ir_l2 = math.sqrt(float(np.mean(ir * ir)) * ir_n + 1e-12)
            ir *= 0.46 / ir_l2

            # 2. FFT stereo convolution of wet bus
            conv_n = 1 << (self.n + ir_n - 2).bit_length()
            wet_out = np.zeros_like(self.dry)
            for ch in range(2):
                spec_w = np.fft.rfft(self.wet[ch], n=conv_n)
                spec_ir = np.fft.rfft(ir[ch], n=conv_n)
                c = np.fft.irfft(spec_w * spec_ir, n=conv_n)[: self.n]
                wet_out[ch] = c

            # Cross-blend 24% stereo reverb width for warm mono-compatible hall cohesion
            wet_l = wet_out[0] * 0.76 + wet_out[1] * 0.24
            wet_r = wet_out[1] * 0.76 + wet_out[0] * 0.24
            wet_out[0], wet_out[1] = wet_l, wet_r

            # 3. Dry warm polish: remove DC/infrasonic rumble, gentle cinema top-end polish
            dry_warm = _fft_filter(self.dry, self.sr, low_hz=28.0, high_hz=11800.0, order=2)
            mix = dry_warm + wet_out * 0.78

            # 4. Smooth RMS-based bus glue compressor + soft-knee peak limiter
            mono_abs = np.maximum(np.abs(mix[0]), np.abs(mix[1]))
            # Smooth 120ms RMS envelope via FFT Gaussian smoothing (fast, zero-ripple)
            env_n = 1 << (self.n - 1).bit_length()
            freqs = np.fft.rfftfreq(env_n, d=1.0 / self.sr)
            # Slow RMS follower (~4Hz cutoff) for musical bus leveling
            lpf_slow = np.exp(-0.5 * (freqs / 3.5) ** 2)
            rms_sq = np.fft.irfft(np.fft.rfft(mono_abs * mono_abs, n=env_n) * lpf_slow, n=env_n)[
                : self.n
            ]
            rms_env = np.sqrt(np.maximum(rms_sq, 1e-10))

            # Gentle upward/downward leveling toward musical target (~0.18 RMS)
            thresh = 0.24
            ratio = 2.6
            over = np.maximum(rms_env / thresh, 1.0)
            comp_gain = np.power(over, (1.0 / ratio) - 1.0)
            mix *= comp_gain[None, :]

            # Fast lookahead peak envelope (~22Hz cutoff) to catch firework/rocket peaks smoothly
            mono_post = np.maximum(np.abs(mix[0]), np.abs(mix[1]))
            lpf_fast = np.exp(-0.5 * (freqs / 24.0) ** 2)
            peak_env = np.fft.irfft(np.fft.rfft(mono_post, n=env_n) * lpf_fast, n=env_n)[: self.n]
            peak_env = np.maximum(peak_env, mono_post * 0.72)

            ceiling = 0.86
            lim_gain = np.where(peak_env > ceiling, ceiling / (peak_env + 1e-9), 1.0)
            mix *= lim_gain[None, :]

            # Final warm analog soft-clip safety net at -0.8 dBFS (~0.91)
            mix = 0.91 * np.tanh(mix / 0.91)

            # 5. Clean master fade-in and fade-out
            fi_n = min(int(0.35 * self.sr), self.n // 6)
            fo_n = min(int(1.6 * self.sr), self.n // 4)
            if fi_n > 1:
                ramp = 0.5 - 0.5 * np.cos(np.linspace(0.0, math.pi, fi_n))
                mix[:, :fi_n] *= ramp[None, :]
            if fo_n > 1:
                ramp = 0.5 + 0.5 * np.cos(np.linspace(0.0, math.pi, fo_n))
                mix[:, -fo_n:] *= ramp[None, :]

            return mix

    # -------------------------------------------------------------------------
    # Musical Instrument & Foley Synthesizers (Vectorized NumPy)
    # -------------------------------------------------------------------------

    def synth_warm_pad_chord(
        midi_notes: Sequence[float],
        dur: float,
        sr: int = SAMPLE_RATE,
        attack: float = 0.8,
        release: float = 1.4,
        brightness: float = 1.0,
        vibrato_hz: float = 4.6,
        vibrato_depth: float = 0.0022,
        voicing: str = "strings",
    ) -> Tuple[np.ndarray, np.ndarray]:
        """Rich detuned stereo ensemble pad (strings / brass / organ / cosmic)."""
        n = max(16, int(round(dur * sr)))
        t = np.arange(n, dtype=np.float64) / sr
        left = np.zeros(n, dtype=np.float64)
        right = np.zeros(n, dtype=np.float64)

        att = min(attack, dur * 0.45)
        rel = min(release, dur * 0.45)
        env = np.ones(n, dtype=np.float64)
        if att > 0.001:
            m = t < att
            env[m] *= 0.5 - 0.5 * np.cos(math.pi * t[m] / att)
        if rel > 0.001:
            m = t > (dur - rel)
            env[m] *= 0.5 - 0.5 * np.cos(math.pi * (dur - t[m]) / rel)

        if voicing == "strings":
            harmonics = [(1, 1.0), (2, 0.52), (3, 0.30), (4, 0.16), (5, 0.09), (6, 0.04)]
            detunes = (-0.0032, 0.0, 0.0034)
        elif voicing == "brass":
            harmonics = [(1, 1.0), (2, 0.78), (3, 0.55), (4, 0.34), (5, 0.18), (6, 0.08)]
            detunes = (-0.0022, 0.0024)
        elif voicing == "organ":
            harmonics = [(1, 1.0), (2, 0.62), (3, 0.36), (4, 0.28), (6, 0.12), (8, 0.06)]
            detunes = (-0.0018, 0.0019)
        else:  # cosmic shimmer
            harmonics = [(1, 1.0), (2, 0.44), (3, 0.22), (4, 0.14)]
            detunes = (-0.0042, 0.0045)

        norm_voices = max(1.0, math.sqrt(len(midi_notes) * len(detunes)))
        for idx, mnote in enumerate(midi_notes):
            f0 = midi_to_hz(mnote)
            pan = -0.58 + 1.16 * (idx / max(1, len(midi_notes) - 1)) if len(midi_notes) > 1 else 0.0
            gl, gr = _pan_gains(pan * 0.75)
            # Slow bloom for upper harmonics on brass/strings
            bloom = np.clip(t / max(att * 1.15, 0.25), 0.0, 1.0)
            bloom = 0.35 + 0.65 * (0.5 - 0.5 * np.cos(math.pi * bloom))

            voice = np.zeros(n, dtype=np.float64)
            for d_i, det in enumerate(detunes):
                freq = f0 * (1.0 + det)
                vib_phase = 2.0 * math.pi * (vibrato_hz + 0.17 * idx + 0.11 * d_i) * t + idx * 0.7
                phase_mod = (vibrato_depth * freq / max(vibrato_hz, 0.5)) * np.sin(vib_phase)
                base_phase = 2.0 * math.pi * freq * t + phase_mod + (idx * 1.13 + d_i * 2.07)
                for h_num, h_amp in harmonics:
                    if freq * h_num > sr * 0.42:
                        continue
                    h_scale = h_amp * (brightness ** (h_num - 1))
                    if h_num >= 3 and voicing in ("brass", "strings"):
                        voice += h_scale * bloom * np.sin(h_num * base_phase)
                    else:
                        voice += h_scale * np.sin(h_num * base_phase)

            voice *= env / norm_voices
            left += voice * gl
            right += voice * gr

        if voicing == "brass":
            left = np.tanh(left * 1.25) * 0.85
            right = np.tanh(right * 1.25) * 0.85
        return left, right

    def synth_rhodes_chord(
        midi_notes: Sequence[float],
        dur: float,
        sr: int = SAMPLE_RATE,
        strum_s: float = 0.045,
        tremolo_hz: float = 3.2,
    ) -> Tuple[np.ndarray, np.ndarray]:
        """Warm vintage Rhodes / vibraphone jazz 9th voicing with tape wow & bell tine."""
        n = max(16, int(round(dur * sr)))
        t = np.arange(n, dtype=np.float64) / sr
        left = np.zeros(n, dtype=np.float64)
        right = np.zeros(n, dtype=np.float64)

        # Subtle warm vinyl/tape wow (~0.32Hz)
        wow = 1.0 + 0.0018 * np.sin(2.0 * math.pi * 0.32 * t + 0.4)
        phase_t = np.cumsum(wow) / sr

        for idx, mnote in enumerate(midi_notes):
            onset = idx * strum_s
            dt = np.maximum(0.0, t - onset)
            active = t >= onset
            f0 = midi_to_hz(mnote)

            # Warm bell tine decay + mellow woody fundamental sustain
            att = np.clip(dt / 0.012, 0.0, 1.0)
            fund_env = att * np.exp(-dt / max(dur * 0.58, 0.6))
            tine_env = att * np.exp(-dt / 0.28)
            h2_env = att * np.exp(-dt / 0.95)

            p = 2.0 * math.pi * f0 * phase_t
            sig = (
                1.00 * fund_env * np.sin(p)
                + 0.26 * h2_env * np.sin(2.0 * p + 0.2)
                + 0.14 * tine_env * np.sin(3.0 * p)
                + 0.07 * tine_env * np.sin(7.0 * p)  # subtle Rhodes tine sparkle
            )
            sig = np.where(active, sig, 0.0)
            # Gentle warm stereo Rhodes autopan / tremolo
            pan = -0.38 + 0.76 * (idx / max(1, len(midi_notes) - 1))
            pan_mod = 0.18 * np.sin(2.0 * math.pi * tremolo_hz * t + idx * 0.5)
            gl, gr = _pan_gains(pan)
            left += sig * gl * (0.9 + pan_mod)
            right += sig * gr * (0.9 - pan_mod)

        norm = max(1.0, math.sqrt(len(midi_notes))) * 1.4
        return np.tanh(left / norm * 1.15) * 0.85, np.tanh(right / norm * 1.15) * 0.85

    def synth_plucked_note(
        midi_note: float,
        dur: float,
        sr: int = SAMPLE_RATE,
        timbre: str = "harp",
    ) -> np.ndarray:
        """Warm acoustic harp / frontier guitar / winter celesta chime."""
        n = max(16, int(round(dur * sr)))
        t = np.arange(n, dtype=np.float64) / sr
        f0 = midi_to_hz(midi_note)
        att = np.clip(t / 0.006, 0.0, 1.0)

        if timbre == "chime":
            # Crystalline celesta / winter chime with gentle bell overtones
            partials = [(1.0, 1.0, 1.8), (2.0, 0.35, 1.1), (3.01, 0.16, 0.65), (5.42, 0.07, 0.32)]
        elif timbre == "guitar":
            partials = [(1.0, 1.0, 1.45), (2.0, 0.55, 0.95), (3.0, 0.32, 0.65), (4.0, 0.16, 0.40), (5.0, 0.08, 0.25)]
        else:  # harp
            partials = [(1.0, 1.0, 2.2), (2.0, 0.45, 1.35), (3.0, 0.20, 0.85), (4.0, 0.09, 0.45)]

        sig = np.zeros(n, dtype=np.float64)
        for mult, amp, tau in partials:
            if f0 * mult < sr * 0.44:
                sig += amp * np.exp(-t / tau) * np.sin(2.0 * math.pi * f0 * mult * t)
        sig *= att
        # Smooth release fade
        rel = min(int(0.08 * sr), n // 3)
        if rel > 1:
            sig[-rel:] *= np.linspace(1.0, 0.0, rel)
        return sig * 0.55

    def synth_bronze_bell(
        f0: float,
        dur: float,
        sr: int = SAMPLE_RATE,
    ) -> np.ndarray:
        """Distant resonant bronze harbor bell (inharmonic strike partials)."""
        n = max(16, int(round(dur * sr)))
        t = np.arange(n, dtype=np.float64) / sr
        att = np.clip(t / 0.008, 0.0, 1.0)
        # Classic bronze bell partial ratios: hum, prime, minor 3rd (2.41x), fifth, nominal
        partials = [
            (0.5, 0.38, 3.8),
            (1.0, 1.00, 2.9),
            (1.19, 0.32, 2.1),
            (1.50, 0.25, 1.7),
            (2.00, 0.46, 1.5),
            (2.41, 0.34, 1.1),
            (3.01, 0.16, 0.72),
            (3.85, 0.08, 0.42),
        ]
        sig = np.zeros(n, dtype=np.float64)
        for ratio, amp, tau in partials:
            f = f0 * ratio
            if f < sr * 0.42:
                # Slight beating shimmer on prime & tierce
                sig += amp * np.exp(-t / tau) * (
                    0.7 * np.sin(2.0 * math.pi * f * t)
                    + 0.3 * np.sin(2.0 * math.pi * (f + 0.65) * t)
                )
        sig *= att
        rel = min(int(0.15 * sr), n // 4)
        if rel > 1:
            sig[-rel:] *= np.linspace(1.0, 0.0, rel)
        return sig * 0.42

    def synth_steam_whistle(
        dur: float,
        sr: int = SAMPLE_RATE,
        rng: np.random.Generator | None = None,
    ) -> Tuple[np.ndarray, np.ndarray]:
        """Warm 3-voice detuned brass steam locomotive whistle (F4-Ab4-C5) with pitch droop."""
        if rng is None:
            rng = np.random.default_rng(1869)
        n = max(16, int(round(dur * sr)))
        t = np.arange(n, dtype=np.float64) / sr

        # Pressure curve: gentle swell, hold, authentic pitch-droop release
        env = np.ones(n, dtype=np.float64)
        att_s = min(0.16, dur * 0.2)
        rel_s = min(0.45, dur * 0.35)
        m_a = t < att_s
        env[m_a] = 0.5 - 0.5 * np.cos(math.pi * t[m_a] / att_s)
        m_r = t > (dur - rel_s)
        env[m_r] = 0.5 - 0.5 * np.cos(math.pi * (dur - t[m_r]) / rel_s)

        # Pitch droop on attack (-1.5%) and release (-5.5%)
        pitch_mult = np.ones(n, dtype=np.float64)
        pitch_mult[m_a] -= 0.016 * (1.0 - t[m_a] / att_s)
        pitch_mult[m_r] -= 0.055 * np.power((t[m_r] - (dur - rel_s)) / rel_s, 1.6)
        pitch_mult += 0.003 * np.sin(2.0 * math.pi * 5.2 * t)
        phase_t = np.cumsum(pitch_mult) / sr

        # Classic American 3-chime steam whistle chord: F4 (65), Ab4 (68), C5 (72)
        notes = [65.0, 68.02, 71.97]
        mono = np.zeros(n, dtype=np.float64)
        for mnote in notes:
            f0 = midi_to_hz(mnote)
            p = 2.0 * math.pi * f0 * phase_t
            mono += 0.65 * np.sin(p) + 0.25 * np.sin(2.0 * p) + 0.11 * np.sin(3.0 * p)

        # Breathy steam hiss layer
        hiss = _fft_filter(rng.standard_normal(n), sr, low_hz=900.0, high_hz=3200.0, order=2)
        hiss /= float(np.std(hiss)) + 1e-9
        mono = mono * 0.42 + hiss * 0.11
        mono *= env
        mono = _fft_filter(mono, sr, low_hz=180.0, high_hz=1550.0, order=2)
        mono = np.tanh(mono * 1.4) * 0.65
        # Slight stereo width
        gl, gr = _pan_gains(-0.18)
        return mono * gl, mono * gr

    def synth_ocean_surf(
        dur: float,
        sr: int,
        rng: np.random.Generator,
    ) -> Tuple[np.ndarray, np.ndarray]:
        """Stereo unsynchronized LFO-swept pink-noise ocean waves (160-560Hz)."""
        n = max(16, int(round(dur * sr)))
        t = np.arange(n, dtype=np.float64) / sr
        out = []
        for ch, rate, ph in [(0, 0.145, 0.2), (1, 0.122, 2.1)]:
            pn = _pink_noise(n, rng)
            low_b = _fft_filter(pn, sr, low_hz=70.0, high_hz=230.0, order=2)
            mid_b = _fft_filter(pn, sr, low_hz=210.0, high_hz=640.0, order=2)
            foam_b = _fft_filter(pn, sr, low_hz=620.0, high_hz=1800.0, order=2)
            swell = 0.5 + 0.5 * np.sin(2.0 * math.pi * rate * t + ph)
            swell2 = 0.5 + 0.5 * np.sin(2.0 * math.pi * (rate * 0.53) * t + ph * 1.7)
            wave_env = 0.35 + 0.65 * (swell * 0.72 + swell2 * 0.28)
            surf = low_b * 0.65 + mid_b * (0.28 + 0.72 * wave_env) + foam_b * (0.16 * wave_env ** 2)
            out.append(surf * 0.36)
        return out[0], out[1]

    def synth_campfire_crackle(
        dur: float,
        sr: int,
        rng: np.random.Generator,
        density: float = 16.0,
    ) -> Tuple[np.ndarray, np.ndarray]:
        """Intimate wood-fire crackle bursts + gentle warm ember rumble."""
        n = max(16, int(round(dur * sr)))
        left = np.zeros(n, dtype=np.float64)
        right = np.zeros(n, dtype=np.float64)

        # Warm hearth ember low-end
        ember = _fft_filter(_brown_noise(n, rng), sr, low_hz=55.0, high_hz=210.0, order=2) * 0.08
        left += ember
        right += ember

        # Poisson pops & crackles (1.6-4.8kHz)
        count = max(4, int(dur * density))
        times = rng.uniform(0.02, max(0.05, dur - 0.05), size=count)
        for ct in times:
            i0 = int(ct * sr)
            plen = int(rng.uniform(0.004, 0.018) * sr)
            if i0 + plen >= n:
                continue
            pt = np.arange(plen, dtype=np.float64) / sr
            burst = rng.standard_normal(plen) * np.exp(-pt / rng.uniform(0.0012, 0.0045))
            # Resonant tiny wood snap
            f_snap = rng.uniform(1700.0, 4600.0)
            burst = burst * 0.55 + np.sin(2.0 * math.pi * f_snap * pt) * np.exp(-pt / 0.0022) * 0.45
            amp = rng.uniform(0.08, 0.36) ** 1.4
            gl, gr = _pan_gains(float(rng.uniform(-0.45, 0.45)))
            left[i0 : i0 + plen] += burst * amp * gl
            right[i0 : i0 + plen] += burst * amp * gr

        return left, right

    def synth_wind_bed(
        dur: float,
        sr: int,
        rng: np.random.Generator,
        winter: bool = False,
    ) -> Tuple[np.ndarray, np.ndarray]:
        """Organic sweeping prairie canyon or hushed winter wind."""
        n = max(16, int(round(dur * sr)))
        t = np.arange(n, dtype=np.float64) / sr
        res = []
        for ch, ph in [(0, 0.0), (1, 1.9)]:
            pn = _pink_noise(n, rng)
            if winter:
                b1 = _fft_filter(pn, sr, low_hz=240.0, high_hz=680.0, order=2)
                b2 = _fft_filter(pn, sr, low_hz=680.0, high_hz=1900.0, order=2)
                b3 = _fft_filter(pn, sr, low_hz=1900.0, high_hz=4400.0, order=2)
            else:
                b1 = _fft_filter(pn, sr, low_hz=120.0, high_hz=420.0, order=2)
                b2 = _fft_filter(pn, sr, low_hz=380.0, high_hz=1050.0, order=2)
                b3 = _fft_filter(pn, sr, low_hz=950.0, high_hz=2300.0, order=2)
            g1 = 0.5 + 0.5 * np.sin(2.0 * math.pi * 0.16 * t + ph)
            g2 = 0.5 + 0.5 * np.sin(2.0 * math.pi * 0.27 * t + ph + 1.1)
            res.append((b1 * (0.45 + 0.4 * g1) + b2 * (0.25 + 0.55 * g2) + b3 * (0.14 * g1 * g2)) * 0.28)
        return res[0], res[1]

    def synth_steam_train(
        dur: float,
        sr: int,
        rng: np.random.Generator,
    ) -> Tuple[np.ndarray, np.ndarray]:
        """Rhythmic 4/4 velocity-accented steam locomotive chug + rail clack."""
        n = max(16, int(round(dur * sr)))
        t = np.arange(n, dtype=np.float64) / sr
        bn = _brown_noise(n, rng)
        pn = _pink_noise(n, rng)

        chuff_body = _fft_filter(bn, sr, low_hz=190.0, high_hz=760.0, order=2)
        chuff_hiss = _fft_filter(pn, sr, low_hz=950.0, high_hz=3400.0, order=2)
        piston_thump = _fft_filter(bn, sr, low_hz=48.0, high_hz=115.0, order=2)

        # Gentle acceleration from 2.2Hz to 3.8Hz chuff rate (4 strokes/rev)
        rate = 2.2 + 1.6 * np.clip(t / max(dur * 0.75, 1.0), 0.0, 1.0)
        cycles = np.cumsum(rate) / sr  # number of chuffs
        phase = cycles % 1.0
        beat_idx = np.floor(cycles).astype(np.int64) % 4
        accent = np.where(beat_idx == 0, 1.25, np.where(beat_idx == 2, 0.95, 0.72))

        # Crisp steam exhaust envelope per stroke
        chug_env = accent * np.exp(-phase * 5.8) * np.clip(phase / 0.07, 0.0, 1.0)
        thump_env = accent * np.exp(-phase * 11.0)

        sig = chuff_body * chug_env * 0.72 + chuff_hiss * chug_env * 0.28 + piston_thump * thump_env * 0.65
        # Subtle stereo rail sweep left-to-right across the canyon trestle
        pan_curve = -0.32 + 0.64 * (t / max(dur, 1e-4))
        angle = (pan_curve + 1.0) * 0.25 * math.pi
        return sig * np.cos(angle) * 0.45, sig * np.sin(angle) * 0.45

    def synth_rain_bed(
        dur: float,
        sr: int,
        rng: np.random.Generator,
    ) -> Tuple[np.ndarray, np.ndarray]:
        """Dual-band warm rainfall + soft distant 58Hz thunder swell."""
        n = max(16, int(round(dur * sr)))
        t = np.arange(n, dtype=np.float64) / sr
        left = np.zeros(n, dtype=np.float64)
        right = np.zeros(n, dtype=np.float64)

        for ch in range(2):
            pn = _pink_noise(n, rng)
            sheet = _fft_filter(pn, sr, low_hz=750.0, high_hz=2800.0, order=2)
            shimmer = _fft_filter(pn, sr, low_hz=3200.0, high_hz=7200.0, order=2)
            mod = 0.85 + 0.15 * np.sin(2.0 * math.pi * (0.19 + ch * 0.05) * t + ch * 1.4)
            bed = (sheet * 0.34 + shimmer * 0.16) * mod
            if ch == 0:
                left += bed
            else:
                right += bed

        # Soft distant rolling thunder near middle of rain scene
        if dur >= 1.5:
            th_t0 = dur * 0.48
            th_dur = min(3.0, dur * 0.42)
            i0 = int(th_t0 * sr)
            tn = min(int(th_dur * sr), n - i0)
            if tn > 64:
                tt = np.arange(tn, dtype=np.float64) / sr
                rumble = _fft_filter(_brown_noise(tn, rng), sr, low_hz=32.0, high_hz=92.0, order=2)
                renv = np.sin(math.pi * np.clip(tt / th_dur, 0.0, 1.0)) ** 1.4
                renv *= 0.65 + 0.35 * np.sin(2.0 * math.pi * 1.4 * tt) ** 2
                left[i0 : i0 + tn] += rumble * renv * 0.24
                right[i0 : i0 + tn] += rumble * renv * 0.22

        return left, right

    def synth_doppler_car(
        dur: float,
        sr: int,
        rng: np.random.Generator,
        direction: int = 1,
    ) -> Tuple[np.ndarray, np.ndarray]:
        """Smooth stereo Doppler-panned highway cruiser breeze on Route 66."""
        n = max(16, int(round(dur * sr)))
        t = np.arange(n, dtype=np.float64) / sr
        u = (t / max(dur, 1e-4)) * 2.0 - 1.0  # -1..+1
        dist_gain = 1.0 / (1.0 + 4.8 * u * u)

        pn = _pink_noise(n, rng)
        low_b = _fft_filter(pn, sr, low_hz=90.0, high_hz=340.0, order=2)
        high_b = _fft_filter(pn, sr, low_hz=300.0, high_hz=1100.0, order=2)
        # Approaching brighter -> receding darker (Doppler shift illusion)
        bright = 0.5 - 0.5 * np.tanh(u * 2.2)
        # Subtle warm V8 engine purr shifting down in pitch as it passes
        f_eng = 98.0 - 24.0 * np.tanh(u * 2.0)
        eng_phase = 2.0 * math.pi * np.cumsum(f_eng) / sr
        eng = 0.16 * np.sin(eng_phase) + 0.08 * np.sin(2.0 * eng_phase)

        mono = (low_b * (0.45 + 0.55 * (1.0 - bright)) + high_b * (0.55 * bright) + eng) * dist_gain
        pan = np.clip(direction * np.tanh(u * 1.8), -0.92, 0.92)
        angle = (pan + 1.0) * 0.25 * math.pi
        return mono * np.cos(angle) * 0.34, mono * np.sin(angle) * 0.34

    def synth_map_hop_whoosh(
        dur: float,
        sr: int,
        rng: np.random.Generator,
        direction: int = 1,
    ) -> Tuple[np.ndarray, np.ndarray]:
        """Airy parabolic cross-continent flight whoosh + soft velvet stage-lift thump."""
        n = max(16, int(round(dur * sr)))
        t = np.arange(n, dtype=np.float64) / sr
        u = t / max(dur, 1e-4)
        arch = np.sin(math.pi * u) ** 1.35

        pn = _pink_noise(n, rng)
        b_low = _fft_filter(pn, sr, low_hz=180.0, high_hz=480.0, order=2)
        b_mid = _fft_filter(pn, sr, low_hz=450.0, high_hz=1250.0, order=2)
        b_air = _fft_filter(pn, sr, low_hz=1150.0, high_hz=2800.0, order=2)

        # Frequency sweeps up to zenith then gently descends
        whoosh = (
            b_low * (1.0 - 0.5 * arch)
            + b_mid * arch
            + b_air * (arch ** 2) * 0.65
        ) * arch * 0.26

        # Soft velvet mechanical stage-lift thump near landing (u ≈ 0.84)
        thump_t = t - dur * 0.84
        thump_m = (thump_t >= 0.0) & (thump_t < 0.22)
        thump = np.zeros(n, dtype=np.float64)
        if np.any(thump_m):
            dt = thump_t[thump_m]
            f_th = 165.0 * np.exp(-dt * 12.0) + 55.0
            ph = 2.0 * math.pi * np.cumsum(f_th) / sr
            thump[thump_m] = np.sin(ph) * np.exp(-dt / 0.048) * 0.22

        pan = direction * np.sin(math.pi * (u - 0.5)) * 0.65
        angle = (pan + 1.0) * 0.25 * math.pi
        sig = whoosh + thump
        return sig * np.cos(angle), sig * np.sin(angle)

    def synth_saturn_v_launch(
        dur: float,
        sr: int,
        rng: np.random.Generator,
    ) -> Tuple[np.ndarray, np.ndarray]:
        """Thunderous Saturn V sub-bass ignition roar (36-140Hz) + rocket exhaust crackle."""
        n = max(16, int(round(dur * sr)))
        t = np.arange(n, dtype=np.float64) / sr
        u = t / max(dur, 1e-4)

        # Ignition swell -> full thunder -> rising into stratospheric distance
        env = np.clip(u / 0.16, 0.0, 1.0) ** 1.3 * np.clip((1.0 - u) / 0.28, 0.0, 1.0) ** 1.1

        left = np.zeros(n, dtype=np.float64)
        right = np.zeros(n, dtype=np.float64)
        for ch in range(2):
            bn = _brown_noise(n, rng)
            pn = _pink_noise(n, rng)
            sub = _fft_filter(bn, sr, low_hz=34.0, high_hz=118.0, order=2)
            body = _fft_filter(pn, sr, low_hz=110.0, high_hz=440.0, order=2)
            crackle_raw = _fft_filter(pn, sr, low_hz=420.0, high_hz=2600.0, order=2)
            # Authentic rocket supersonic shock crackle via asymmetrical soft waveshaping
            crackle_mod = 0.55 + 0.45 * np.sin(2.0 * math.pi * (9.5 + ch * 1.7) * t)
            crackle = np.tanh(crackle_raw * 3.2 * crackle_mod) * 0.35

            # Sub-bass 42Hz turbine throb
            throb = 0.18 * np.sin(2.0 * math.pi * (41.0 + 18.0 * u) * t + ch * 0.35)
            # Gradually brightens slightly as vehicle clears tower, then mellows at altitude
            mid_curve = np.sin(math.pi * np.clip(u * 1.1, 0.0, 1.0))
            roar = (sub * 0.85 + body * (0.38 + 0.32 * mid_curve) + crackle * mid_curve + throb) * env
            roar = np.tanh(roar * 1.35) * 0.62
            if ch == 0:
                left = roar
            else:
                right = roar

        return left, right

    def synth_booster_landing(
        dur: float,
        sr: int,
        rng: np.random.Generator,
    ) -> Tuple[np.ndarray, np.ndarray]:
        """2026 reusable booster vertical retro-thruster landing whoosh + touchdown cushion."""
        n = max(16, int(round(dur * sr)))
        t = np.arange(n, dtype=np.float64) / sr
        u = t / max(dur, 1e-4)

        # Descending burn intensity peaking right before touchdown (u ≈ 0.82) then cutting cleanly
        burn_env = np.where(
            u < 0.84,
            np.power(np.clip(u / 0.84, 0.0, 1.0), 1.45),
            np.exp(-(u - 0.84) * 32.0),
        )
        # Subtle high-to-low Doppler sweep as booster brakes
        pn_l = _pink_noise(n, rng)
        pn_r = _pink_noise(n, rng)
        sub_l = _fft_filter(pn_l, sr, low_hz=42.0, high_hz=150.0, order=2)
        sub_r = _fft_filter(pn_r, sr, low_hz=42.0, high_hz=150.0, order=2)
        jet_l = _fft_filter(pn_l, sr, low_hz=220.0, high_hz=1850.0, order=2)
        jet_r = _fft_filter(pn_r, sr, low_hz=220.0, high_hz=1850.0, order=2)

        # Clean futuristic whine descending in pitch
        f_jet = 540.0 * np.exp(-1.55 * u) + 88.0
        ph = 2.0 * math.pi * np.cumsum(f_jet) / sr
        whine = 0.09 * np.sin(ph)

        left = (sub_l * 0.68 + jet_l * (0.45 * (1.0 - 0.45 * u)) + whine) * burn_env * 0.56
        right = (sub_r * 0.68 + jet_r * (0.45 * (1.0 - 0.45 * u)) + whine) * burn_env * 0.56

        # Crisp landing leg hydraulic lock & pad thump at u = 0.85
        i_touch = int(0.85 * dur * sr)
        tlen = min(int(0.26 * sr), n - i_touch)
        if tlen > 16:
            dt = np.arange(tlen, dtype=np.float64) / sr
            th = np.sin(2.0 * math.pi * (95.0 * np.exp(-dt * 14.0) + 46.0) * dt) * np.exp(-dt / 0.065)
            left[i_touch : i_touch + tlen] += th * 0.34
            right[i_touch : i_touch + tlen] += th * 0.34

        return left, right

    def synth_firework_burst(
        sr: int,
        rng: np.random.Generator,
        pan: float = 0.0,
    ) -> Tuple[np.ndarray, np.ndarray]:
        """Celebratory firework: delicate rising whistle + airy low boom + stereo sparkle crackles."""
        dur = 2.35
        n = int(dur * sr)
        t = np.arange(n, dtype=np.float64) / sr
        left = np.zeros(n, dtype=np.float64)
        right = np.zeros(n, dtype=np.float64)
        gl, gr = _pan_gains(pan)

        # 1. Rising whistle (0.00 -> 0.52s)
        w_n = int(0.52 * sr)
        tw = t[:w_n]
        f_w = 520.0 + 1150.0 * np.power(tw / 0.52, 1.35) + 45.0 * np.sin(2.0 * math.pi * 24.0 * tw)
        ph_w = 2.0 * math.pi * np.cumsum(f_w) / sr
        w_env = np.sin(math.pi * tw / 0.52) ** 0.9
        whistle = np.sin(ph_w) * w_env * 0.065
        left[:w_n] += whistle * gl
        right[:w_n] += whistle * gr

        # 2. Airy shell boom at t = 0.56s
        b0 = int(0.56 * sr)
        bn = min(int(0.95 * sr), n - b0)
        tb = np.arange(bn, dtype=np.float64) / sr
        boom_noise = _fft_filter(_brown_noise(bn, rng), sr, low_hz=42.0, high_hz=320.0, order=2)
        boom_thump = np.sin(2.0 * math.pi * (88.0 * np.exp(-tb * 10.0) + 44.0) * tb)
        boom = (boom_noise * 0.72 + boom_thump * 0.45) * np.exp(-tb / 0.16) * np.clip(tb / 0.006, 0.0, 1.0)
        left[b0 : b0 + bn] += boom * 0.48 * gl
        right[b0 : b0 + bn] += boom * 0.48 * gr

        # 3. Shimmering high sparkle crackles radiating outward (0.64 -> 2.15s)
        n_sparkles = 34
        for _ in range(n_sparkles):
            st = float(rng.uniform(0.64, 2.05))
            si = int(st * sr)
            sl = int(rng.uniform(0.008, 0.028) * sr)
            if si + sl >= n:
                continue
            ts = np.arange(sl, dtype=np.float64) / sr
            f_sp = rng.uniform(2400.0, 6800.0)
            pop = (
                rng.standard_normal(sl) * 0.55
                + np.sin(2.0 * math.pi * f_sp * ts) * 0.45
            ) * np.exp(-ts / rng.uniform(0.002, 0.007))
            decay_cluster = math.exp(-(st - 0.64) / 0.62)
            sp_pan = max(-0.95, min(0.95, pan + float(rng.uniform(-0.38, 0.38))))
            sgl, sgr = _pan_gains(sp_pan)
            amp = rng.uniform(0.06, 0.22) * decay_cluster
            left[si : si + sl] += pop * amp * sgl
            right[si : si + sl] += pop * amp * sgr

        return left, right

    def synth_golden_spike_strike(sr: int) -> np.ndarray:
        """Resonant steel-on-iron railroad spike ring (1869 Promontory Summit)."""
        dur = 1.15
        n = int(dur * sr)
        t = np.arange(n, dtype=np.float64) / sr
        partials = [(980.0, 0.6, 0.55), (1540.0, 0.9, 0.48), (2420.0, 0.55, 0.34), (3890.0, 0.32, 0.18)]
        sig = np.zeros(n, dtype=np.float64)
        for f, amp, tau in partials:
            sig += amp * np.exp(-t / tau) * np.sin(2.0 * math.pi * f * t)
        sig *= np.clip(t / 0.002, 0.0, 1.0)
        return sig * 0.28

    # -------------------------------------------------------------------------
    # 10-Act Chronological Cross-Continental Saga Composition (1776 -> 2026)
    # -------------------------------------------------------------------------

    def compose_saga_numpy(duration: float, seed: int = 1776) -> np.ndarray:
        rng = np.random.default_rng(seed)
        n_total = max(SAMPLE_RATE, int(round(duration * SAMPLE_RATE)))
        mixer = StereoMixer(n_total, SAMPLE_RATE)

        def ts(u: float) -> float:
            return u * duration

        def td(du: float) -> float:
            return max(0.18, du * duration)

        # =====================================================================
        # ACT 1 (0.00 - 0.10): 1776 NYC Colonial Harbor & Atlantic Dawn
        # Warm solitary resonant chord + ocean surf + campfire + bronze harbor bell
        # =====================================================================
        a1_start, a1_dur = ts(0.00), td(0.115)
        l_pad, r_pad = synth_warm_pad_chord(
            [48, 55, 62, 64, 67],  # Cmaj9 open fifths solitary resonance
            dur=a1_dur,
            attack=min(1.6, a1_dur * 0.3),
            release=min(1.8, a1_dur * 0.28),
            brightness=0.72,
            voicing="strings",
        )
        mixer.add_stereo(a1_start, l_pad, r_pad, gain=0.28, reverb_send=0.62)

        l_surf, r_surf = synth_ocean_surf(a1_dur, SAMPLE_RATE, rng)
        t_env = _smooth_window(
            np.arange(len(l_surf)) / SAMPLE_RATE,
            0.0,
            a1_dur,
            min(1.2, a1_dur * 0.2),
            min(1.4, a1_dur * 0.22),
        )
        mixer.add_stereo(a1_start, l_surf * t_env, r_surf * t_env, gain=0.42, reverb_send=0.25)

        l_fire, r_fire = synth_campfire_crackle(td(0.085), SAMPLE_RATE, rng, density=11.0)
        mixer.add_stereo(ts(0.012), l_fire, r_fire, gain=0.26, reverb_send=0.18)

        # Distant bronze harbor bell ringing across Upper New York Bay
        bell1 = synth_bronze_bell(310.0, min(4.2, td(0.065)), SAMPLE_RATE)
        mixer.add_mono(ts(0.022), bell1, gain=0.28, pan=-0.38, reverb_send=0.72)
        if duration >= 20.0:
            bell2 = synth_bronze_bell(310.0, min(3.8, td(0.055)), SAMPLE_RATE)
            mixer.add_mono(ts(0.068), bell2, gain=0.20, pan=-0.32, reverb_send=0.75)

        # Hop 1 -> West
        lw, rw = synth_map_hop_whoosh(min(1.8, td(0.025)), SAMPLE_RATE, rng, direction=-1)
        mixer.add_stereo(ts(0.092), lw, rw, gain=0.52, reverb_send=0.45)

        # =====================================================================
        # ACT 2 (0.10 - 0.19): 1803-1848 Western Frontier & Campfire
        # Prairie canyon wind + acoustic folk fifths + intimate hearth campfire
        # =====================================================================
        a2_start, a2_dur = ts(0.095), td(0.105)
        l_wind, r_wind = synth_wind_bed(a2_dur, SAMPLE_RATE, rng, winter=False)
        w_env = _smooth_window(
            np.arange(len(l_wind)) / SAMPLE_RATE,
            0.0,
            a2_dur,
            min(1.0, a2_dur * 0.2),
            min(1.2, a2_dur * 0.22),
        )
        mixer.add_stereo(a2_start, l_wind * w_env, r_wind * w_env, gain=0.48, reverb_send=0.35)

        l_camp, r_camp = synth_campfire_crackle(td(0.092), SAMPLE_RATE, rng, density=18.0)
        mixer.add_stereo(ts(0.102), l_camp, r_camp, gain=0.44, reverb_send=0.22)

        # Warm Americana open-fifth drone + gentle frontier acoustic guitar motif (D-A-D-E-F#-A)
        l_fpad, r_fpad = synth_warm_pad_chord(
            [50, 57, 62, 69],
            dur=a2_dur,
            attack=min(1.2, a2_dur * 0.25),
            release=min(1.4, a2_dur * 0.25),
            brightness=0.75,
            voicing="strings",
        )
        mixer.add_stereo(a2_start, l_fpad, r_fpad, gain=0.22, reverb_send=0.55)

        folk_notes = [50, 57, 62, 64, 66, 69, 64, 62, 57, 62]
        for i, mn in enumerate(folk_notes):
            u_note = 0.108 + (i / len(folk_notes)) * 0.075
            pl = synth_plucked_note(mn, min(2.0, td(0.03)), SAMPLE_RATE, timbre="guitar")
            mixer.add_mono(ts(u_note), pl, gain=0.23, pan=-0.25 + 0.06 * (i % 5), reverb_send=0.48)

        # Hop 2 -> DC East
        lw, rw = synth_map_hop_whoosh(min(1.7, td(0.024)), SAMPLE_RATE, rng, direction=1)
        mixer.add_stereo(ts(0.184), lw, rw, gain=0.50, reverb_send=0.45)

        # =====================================================================
        # ACT 3 (0.19 - 0.28): 1863 Washington DC Civil War Winter Snow
        # Poignant winter strings + crystalline chimes + hushed snow wind
        # =====================================================================
        a3_start, a3_dur = ts(0.188), td(0.102)
        l_swind, r_swind = synth_wind_bed(a3_dur, SAMPLE_RATE, rng, winter=True)
        sw_env = _smooth_window(
            np.arange(len(l_swind)) / SAMPLE_RATE,
            0.0,
            a3_dur,
            min(1.0, a3_dur * 0.2),
            min(1.0, a3_dur * 0.2),
        )
        mixer.add_stereo(a3_start, l_swind * sw_env, r_swind * sw_env, gain=0.42, reverb_send=0.45)

        # Elegiac winter chord progression: Dm9 -> Bbmaj7 -> A7sus4
        chords_1863 = [
            (0.190, 0.042, [50, 57, 60, 64, 65]),  # Dm9
            (0.224, 0.038, [46, 53, 58, 62, 65]),  # Bbmaj7
            (0.254, 0.036, [45, 52, 57, 62, 64]),  # A7sus4
        ]
        for cu, cdu, cnotes in chords_1863:
            lc, rc = synth_warm_pad_chord(
                cnotes,
                dur=td(cdu),
                attack=min(0.85, td(cdu) * 0.3),
                release=min(1.1, td(cdu) * 0.35),
                brightness=0.78,
                voicing="strings",
            )
            mixer.add_stereo(ts(cu), lc, rc, gain=0.31, reverb_send=0.68)

        # Delicate winter glass chimes
        chime_notes = [74, 81, 77, 76, 81, 86, 79]
        for i, cn in enumerate(chime_notes):
            u_ch = 0.200 + (i / len(chime_notes)) * 0.072
            ch_sig = synth_plucked_note(cn, min(2.2, td(0.035)), SAMPLE_RATE, timbre="chime")
            mixer.add_mono(ts(u_ch), ch_sig, gain=0.16, pan=-0.5 + 1.0 * (i / max(1, len(chime_notes) - 1)), reverb_send=0.78)

        # Hop 3 -> West 1869
        lw, rw = synth_map_hop_whoosh(min(1.7, td(0.024)), SAMPLE_RATE, rng, direction=-1)
        mixer.add_stereo(ts(0.275), lw, rw, gain=0.52, reverb_send=0.45)

        # =====================================================================
        # ACT 4 (0.28 - 0.38): 1869 Golden Spike & Transcontinental Steam Rail
        # Rhythmic steam train + golden spike anvil rings + 3-voice brass steam whistle
        # =====================================================================
        a4_start, a4_dur = ts(0.280), td(0.105)
        l_tr, r_tr = synth_steam_train(a4_dur, SAMPLE_RATE, rng)
        tr_env = _smooth_window(
            np.arange(len(l_tr)) / SAMPLE_RATE,
            0.0,
            a4_dur,
            min(0.9, a4_dur * 0.16),
            min(1.1, a4_dur * 0.2),
        )
        mixer.add_stereo(a4_start, l_tr * tr_env, r_tr * tr_env, gain=0.68, reverb_send=0.32)

        # Driving frontier brass-string cadence (F major / C / Bb heroic westward momentum)
        l_rail_p, r_rail_p = synth_warm_pad_chord(
            [41, 48, 53, 57, 60, 65],
            dur=a4_dur,
            attack=min(0.9, a4_dur * 0.2),
            release=min(1.2, a4_dur * 0.22),
            brightness=0.88,
            voicing="brass",
        )
        mixer.add_stereo(a4_start, l_rail_p, r_rail_p, gain=0.25, reverb_send=0.52)

        # Golden Spike metallic hammer rings!
        spike = synth_golden_spike_strike(SAMPLE_RATE)
        for k, du_sp in enumerate([0.296, 0.304, 0.312]):
            mixer.add_mono(ts(du_sp), spike, gain=0.32 + 0.06 * k, pan=0.12 * (k - 1), reverb_send=0.60)

        # Warm 3-voice detuned brass steam whistle (two authentic blasts!)
        lw1, rw1 = synth_steam_whistle(min(2.3, td(0.032)), SAMPLE_RATE, rng)
        mixer.add_stereo(ts(0.326), lw1, rw1, gain=0.46, reverb_send=0.62)
        if duration >= 25.0:
            lw2, rw2 = synth_steam_whistle(min(1.4, td(0.020)), SAMPLE_RATE, rng)
            mixer.add_stereo(ts(0.354), lw2, rw2, gain=0.34, reverb_send=0.65)

        # Hop 4 -> East NYC 1886
        lw, rw = synth_map_hop_whoosh(min(1.7, td(0.024)), SAMPLE_RATE, rng, direction=1)
        mixer.add_stereo(ts(0.376), lw, rw, gain=0.52, reverb_send=0.45)

        # =====================================================================
        # ACT 5 (0.38 - 0.47): 1886 Lady Liberty & Brooklyn Bridge
        # Swelling Victorian brass chorale + harbor surf + twin bronze harbor bells
        # =====================================================================
        a5_start, a5_dur = ts(0.380), td(0.098)
        chords_1886 = [
            (0.382, 0.048, [41, 48, 53, 57, 64]),  # Fmaj7
            (0.422, 0.052, [48, 55, 60, 64, 67]),  # C major majestic swell
        ]
        for cu, cdu, cnotes in chords_1886:
            lb, rb = synth_warm_pad_chord(
                cnotes,
                dur=td(cdu),
                attack=min(1.1, td(cdu) * 0.28),
                release=min(1.2, td(cdu) * 0.28),
                brightness=0.92,
                voicing="brass",
            )
            mixer.add_stereo(ts(cu), lb, rb, gain=0.33, reverb_send=0.58)

        l_s5, r_s5 = synth_ocean_surf(a5_dur, SAMPLE_RATE, rng)
        s5_env = _smooth_window(
            np.arange(len(l_s5)) / SAMPLE_RATE,
            0.0,
            a5_dur,
            min(0.8, a5_dur * 0.18),
            min(1.0, a5_dur * 0.2),
        )
        mixer.add_stereo(a5_start, l_s5 * s5_env, r_s5 * s5_env, gain=0.32, reverb_send=0.25)

        b_lib1 = synth_bronze_bell(293.66, min(4.0, td(0.055)), SAMPLE_RATE)
        b_lib2 = synth_bronze_bell(349.23, min(3.8, td(0.052)), SAMPLE_RATE)
        mixer.add_mono(ts(0.398), b_lib1, gain=0.26, pan=-0.42, reverb_send=0.72)
        mixer.add_mono(ts(0.436), b_lib2, gain=0.24, pan=0.38, reverb_send=0.74)

        # Hop 5 -> 1922 DC / 1931 NYC
        lw, rw = synth_map_hop_whoosh(min(1.4, td(0.020)), SAMPLE_RATE, rng, direction=-1)
        mixer.add_stereo(ts(0.466), lw, rw, gain=0.44, reverb_send=0.45)

        # =====================================================================
        # ACT 6 (0.47 - 0.58): 1922 DC Cherry Blossoms -> 1931 NYC Deco Rain Jazz
        # Spring harp arpeggio & chimes -> dual-band rain + muted Rhodes jazz 9ths
        # =====================================================================
        # 1922 Spring harp & blossom sparkle (0.470 - 0.512)
        harp_notes = [60, 64, 67, 71, 74, 76, 79, 83, 86, 83, 79, 76]
        for i, hn in enumerate(harp_notes):
            u_h = 0.472 + (i / len(harp_notes)) * 0.036
            hp = synth_plucked_note(hn, min(2.3, td(0.035)), SAMPLE_RATE, timbre="harp")
            mixer.add_mono(ts(u_h), hp, gain=0.20, pan=-0.45 + 0.9 * (i / max(1, len(harp_notes) - 1)), reverb_send=0.70)

        l_sp, r_sp = synth_warm_pad_chord(
            [48, 55, 62, 64, 71],
            dur=td(0.048),
            attack=min(0.6, td(0.015)),
            release=min(1.0, td(0.020)),
            brightness=0.82,
            voicing="strings",
        )
        mixer.add_stereo(ts(0.470), l_sp, r_sp, gain=0.22, reverb_send=0.64)

        # 1931 Art Deco Rain & Muted Rhodes Jazz 9th progression (0.506 - 0.584)
        rain_dur = td(0.084)
        l_rain, r_rain = synth_rain_bed(rain_dur, SAMPLE_RATE, rng)
        r_env = _smooth_window(
            np.arange(len(l_rain)) / SAMPLE_RATE,
            0.0,
            rain_dur,
            min(0.9, rain_dur * 0.16),
            min(1.1, rain_dur * 0.2),
        )
        mixer.add_stereo(ts(0.504), l_rain * r_env, r_rain * r_env, gain=0.52, reverb_send=0.30)

        # Iconic jazz 9th voicings: Dm9 -> G13 -> Cmaj9 -> A7alt
        jazz_prog = [
            (0.508, 0.022, [50, 57, 60, 64, 65]),  # Dm9
            (0.527, 0.022, [43, 53, 59, 64, 67]),  # G13
            (0.546, 0.022, [48, 55, 59, 62, 64]),  # Cmaj9
            (0.564, 0.022, [45, 55, 61, 63, 68]),  # A7alt (#9/#5)
        ]
        for ju, jdu, jnotes in jazz_prog:
            lr, rr = synth_rhodes_chord(
                jnotes,
                dur=td(jdu) + 0.45,
                strum_s=min(0.042, td(jdu) * 0.08),
            )
            mixer.add_stereo(ts(ju), lr, rr, gain=0.38, reverb_send=0.56)

        # Hop 6 -> West 1955 Route 66
        lw, rw = synth_map_hop_whoosh(min(1.7, td(0.024)), SAMPLE_RATE, rng, direction=-1)
        mixer.add_stereo(ts(0.576), lw, rw, gain=0.50, reverb_send=0.45)

        # =====================================================================
        # ACT 7 (0.58 - 0.67): 1955 Route 66 Mid-Century Neon & Highway
        # Subtle warm neon hum + cruising synth-organ + Doppler passing cars
        # =====================================================================
        a7_start, a7_dur = ts(0.580), td(0.095)
        n7 = max(16, int(round(a7_dur * SAMPLE_RATE)))
        t7 = np.arange(n7, dtype=np.float64) / SAMPLE_RATE
        n7_env = _smooth_window(t7, 0.0, a7_dur, min(0.7, a7_dur * 0.16), min(0.9, a7_dur * 0.2))
        # Subtle warm 120Hz/240Hz neon transformer hum (-32dB) with gentle flicker
        flicker = 1.0 - 0.18 * (np.sin(2.0 * math.pi * 7.3 * t7) > 0.94)
        neon = (0.024 * np.sin(2.0 * math.pi * 120.0 * t7) + 0.011 * np.sin(2.0 * math.pi * 240.0 * t7)) * flicker * n7_env
        mixer.add_mono(a7_start, neon, gain=1.0, pan=0.22, reverb_send=0.25)

        # Cruising mid-century synth-organ chords: A9 -> Dmaj9 -> E13
        chords_1955 = [
            (0.582, 0.036, [45, 52, 57, 61, 67, 71]),  # A9
            (0.614, 0.034, [50, 57, 61, 64, 66]),      # Dmaj9
            (0.642, 0.032, [40, 52, 56, 62, 69]),      # E13
        ]
        for cu, cdu, cnotes in chords_1955:
            lo, ro = synth_warm_pad_chord(
                cnotes,
                dur=td(cdu),
                attack=min(0.6, td(cdu) * 0.24),
                release=min(0.85, td(cdu) * 0.28),
                brightness=0.84,
                voicing="organ",
            )
            mixer.add_stereo(ts(cu), lo, ro, gain=0.29, reverb_send=0.48)

        # Two smooth stereo Doppler-panned highway cruisers gliding past
        lc1, rc1 = synth_doppler_car(min(2.6, td(0.034)), SAMPLE_RATE, rng, direction=1)
        mixer.add_stereo(ts(0.594), lc1, rc1, gain=0.58, reverb_send=0.24)
        lc2, rc2 = synth_doppler_car(min(2.4, td(0.032)), SAMPLE_RATE, rng, direction=-1)
        mixer.add_stereo(ts(0.632), lc2, rc2, gain=0.48, reverb_send=0.24)

        # Hop 7 -> DC 1963
        lw, rw = synth_map_hop_whoosh(min(1.6, td(0.022)), SAMPLE_RATE, rng, direction=1)
        mixer.add_stereo(ts(0.665), lw, rw, gain=0.48, reverb_send=0.45)

        # =====================================================================
        # ACT 8 (0.67 - 0.75): 1963 Washington DC Summer of Conscience
        # Solemn, uplifting warm gospel/organ & string chorale swell
        # =====================================================================
        chords_1963 = [
            (0.670, 0.032, [44, 51, 56, 60, 63, 67]),  # Abmaj7
            (0.696, 0.030, [41, 48, 53, 56, 60, 67]),  # Fm9
            (0.718, 0.038, [49, 56, 60, 63, 68, 72]),  # Dbmaj9 -> triumphant uplift
        ]
        for cu, cdu, cnotes in chords_1963:
            lo, ro = synth_warm_pad_chord(
                cnotes,
                dur=td(cdu),
                attack=min(0.8, td(cdu) * 0.28),
                release=min(1.1, td(cdu) * 0.30),
                brightness=0.86,
                voicing="organ",
            )
            ls, rs = synth_warm_pad_chord(
                [n + 12 for n in cnotes[:4]],
                dur=td(cdu),
                attack=min(1.0, td(cdu) * 0.32),
                release=min(1.2, td(cdu) * 0.32),
                brightness=0.80,
                voicing="strings",
            )
            mixer.add_stereo(ts(cu), lo * 0.7 + ls * 0.55, ro * 0.7 + rs * 0.55, gain=0.35, reverb_send=0.66)

        # Hop 8 -> Cape Canaveral 1969
        lw, rw = synth_map_hop_whoosh(min(1.7, td(0.024)), SAMPLE_RATE, rng, direction=1)
        mixer.add_stereo(ts(0.745), lw, rw, gain=0.50, reverb_send=0.45)

        # =====================================================================
        # ACT 9 (0.75 - 0.85): 1969 Apollo 11 Cape Canaveral Launch
        # Atlantic breeze + mission-control telemetry shimmer + Saturn V sub-bass roar
        # =====================================================================
        a9_start, a9_dur = ts(0.750), td(0.105)
        l_cb, r_cb = synth_ocean_surf(a9_dur, SAMPLE_RATE, rng)
        cb_env = _smooth_window(
            np.arange(len(l_cb)) / SAMPLE_RATE,
            0.0,
            a9_dur,
            min(0.8, a9_dur * 0.16),
            min(1.0, a9_dur * 0.20),
        )
        mixer.add_stereo(a9_start, l_cb * cb_env, r_cb * cb_env, gain=0.28, reverb_send=0.28)

        # Sparse translucent mission-control telemetry chimes (countdown tension)
        for i, (tu_t, m_t) in enumerate([(0.756, 81), (0.764, 88), (0.772, 81), (0.778, 93)]):
            ping = synth_plucked_note(m_t, min(0.85, td(0.015)), SAMPLE_RATE, timbre="chime")
            mixer.add_mono(ts(tu_t), ping, gain=0.14, pan=-0.3 + 0.2 * i, reverb_send=0.72)

        # Distant Cape Canaveral lighthouse fog-bell
        fog_bell = synth_bronze_bell(246.94, min(3.4, td(0.048)), SAMPLE_RATE)
        mixer.add_mono(ts(0.754), fog_bell, gain=0.18, pan=-0.52, reverb_send=0.78)

        # Saturn V sub-bass ignition & liftoff roar!
        l_sat, r_sat = synth_saturn_v_launch(td(0.072), SAMPLE_RATE, rng)
        mixer.add_stereo(ts(0.778), l_sat, r_sat, gain=0.72, reverb_send=0.40)

        # Cosmic shimmer fifths rising out of the Saturn V thunder
        l_cos, r_cos = synth_warm_pad_chord(
            [48, 55, 60, 67, 74, 79],  # C-G-C-G-D-G open cosmic fifths
            dur=td(0.078),
            attack=min(1.5, td(0.025)),
            release=min(1.6, td(0.025)),
            brightness=0.90,
            voicing="cosmic",
        )
        mixer.add_stereo(ts(0.788), l_cos, r_cos, gain=0.31, reverb_send=0.76)

        # =====================================================================
        # ACT 10 (0.85 - 1.00): 2026 Reusable Booster Landing & America 250 Finale
        # Clean futuristic pulse + vertical thruster landing + triumphant chord + fireworks!
        # =====================================================================
        # Futuristic crystalline pulse (0.850 - 0.915)
        pulse_notes = [72, 79, 74, 81, 79, 84, 86, 84]
        for i, pn in enumerate(pulse_notes):
            u_p = 0.852 + (i / len(pulse_notes)) * 0.056
            pl = synth_plucked_note(pn, min(1.3, td(0.022)), SAMPLE_RATE, timbre="chime")
            mixer.add_mono(ts(u_p), pl, gain=0.15, pan=-0.38 + 0.76 * (i / max(1, len(pulse_notes) - 1)), reverb_send=0.68)

        # Vertical reusable booster retro-thruster landing whoosh!
        l_land, r_land = synth_booster_landing(td(0.052), SAMPLE_RATE, rng)
        mixer.add_stereo(ts(0.858), l_land, r_land, gain=0.66, reverb_send=0.38)

        # Grand Pull-Back to 2026 America 250 Triumphant Orchestral-Ambient Finale!
        finale_chords = [
            (0.900, 0.040, [41, 48, 53, 57, 60, 64, 67], "strings", 0.33),  # Fmaj9
            (0.928, 0.036, [43, 50, 55, 59, 62, 64, 69], "brass", 0.34),    # G6/9
            (0.946, 0.054, [36, 48, 55, 60, 64, 67, 74], "strings", 0.39),  # Cmaj9 triumphant hero
            (0.950, 0.050, [48, 55, 60, 64, 67, 72], "brass", 0.30),        # Warm brass crest
            (0.954, 0.046, [60, 67, 74, 79, 84], "cosmic", 0.24),           # Sparkling 250th halo
        ]
        for fu, fdu, fnotes, fvoice, fgain in finale_chords:
            lf, rf = synth_warm_pad_chord(
                fnotes,
                dur=td(fdu),
                attack=min(1.0, td(fdu) * 0.26),
                release=min(1.8, td(fdu) * 0.38),
                brightness=0.95,
                voicing=fvoice,
            )
            mixer.add_stereo(ts(fu), lf, rf, gain=fgain, reverb_send=0.72)

        # Celebratory 250th Anniversary Firework Bursts across the stereo skyline!
        fw_schedule = [
            (0.918, -0.58, 0.56),
            (0.934, 0.52, 0.60),
            (0.948, -0.18, 0.64),
            (0.960, 0.68, 0.54),
            (0.971, -0.42, 0.52),
        ]
        for fw_u, fw_pan, fw_gain in fw_schedule:
            if ts(fw_u) < duration - 0.45:
                l_fw, r_fw = synth_firework_burst(SAMPLE_RATE, rng, pan=fw_pan)
                mixer.add_stereo(ts(fw_u), l_fw, r_fw, gain=fw_gain, reverb_send=0.58)

        return mixer.render_master(rng)


# =============================================================================
# Pure Python Stdlib Fallback (if NumPy is ever unavailable)
# =============================================================================

def compose_saga_stdlib(duration: float, seed: int = 1776) -> Iterable[Tuple[float, float]]:
    """Lightweight pure-stdlib stereo fallback guaranteeing zero hard dependencies."""
    import random

    rng = random.Random(seed)
    n_total = max(SAMPLE_RATE, int(round(duration * SAMPLE_RATE)))
    chords = [
        (0.00, [48, 55, 62, 64]),
        (0.10, [50, 57, 62, 69]),
        (0.19, [50, 57, 60, 65]),
        (0.28, [41, 48, 53, 60]),
        (0.38, [48, 55, 60, 64]),
        (0.47, [50, 57, 60, 64]),
        (0.58, [45, 52, 57, 61]),
        (0.67, [44, 51, 56, 63]),
        (0.75, [48, 55, 60, 67]),
        (0.88, [48, 55, 60, 64, 74]),
    ]
    freqs_per_act = [[midi_to_hz(m) for m in c[1]] for c in chords]
    lp_noise = 0.0
    for i in range(n_total):
        t = i / SAMPLE_RATE
        u = t / duration
        act_idx = 0
        for idx, (au, _) in enumerate(chords):
            if u >= au:
                act_idx = idx
        fs = freqs_per_act[act_idx]
        s_l = 0.0
        s_r = 0.0
        for k, f in enumerate(fs):
            v = math.sin(2.0 * math.pi * f * t) * 0.14 + math.sin(4.0 * math.pi * f * t) * 0.04
            if k % 2 == 0:
                s_l += v * 1.1
                s_r += v * 0.9
            else:
                s_l += v * 0.9
                s_r += v * 1.1
        lp_noise = lp_noise * 0.985 + (rng.uniform(-1.0, 1.0)) * 0.015
        s_l += lp_noise * 0.25
        s_r += lp_noise * 0.25
        fade = min(1.0, t / 0.35, (duration - t) / 1.2)
        yield (math.tanh(s_l * fade), math.tanh(s_r * fade))


def write_wav_stereo_16bit(path: str, stereo_data, sr: int = SAMPLE_RATE) -> None:
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with wave.open(path, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        if HAS_NUMPY and isinstance(stereo_data, np.ndarray):
            clipped = np.clip(stereo_data, -1.0, 1.0)
            interleaved = np.empty(clipped.shape[1] * 2, dtype=np.int16)
            interleaved[0::2] = np.round(clipped[0] * 32767.0).astype(np.int16)
            interleaved[1::2] = np.round(clipped[1] * 32767.0).astype(np.int16)
            wf.writeframes(interleaved.tobytes())
        else:
            frames = bytearray()
            for l_val, r_val in stereo_data:
                li = int(max(-32767, min(32767, round(l_val * 32767.0))))
                ri = int(max(-32767, min(32767, round(r_val * 32767.0))))
                frames.extend(struct.pack("<hh", li, ri))
            wf.writeframes(bytes(frames))


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Synthesize procedural 10-act Chronicle of America (1776-2026) stereo soundtrack WAV."
    )
    parser.add_argument(
        "--duration",
        type=float,
        default=90.0,
        help="Total soundtrack duration in seconds (default: 90.0).",
    )
    parser.add_argument(
        "--out",
        type=str,
        required=True,
        help="Output stereo 48kHz 16-bit WAV file path.",
    )
    parser.add_argument(
        "--seed",
        type=int,
        default=1776,
        help="Deterministic PRNG seed (default: 1776).",
    )
    args = parser.parse_args()

    if args.duration <= 0.5:
        print("Error: --duration must be > 0.5 seconds.", file=sys.stderr)
        return 1

    if HAS_NUMPY:
        audio = compose_saga_numpy(args.duration, seed=args.seed)
        peak = float(np.max(np.abs(audio)))
        rms = float(np.sqrt(np.mean(audio * audio)))
        write_wav_stereo_16bit(args.out, audio, SAMPLE_RATE)
        print(
            f"[synth-soundtrack] Rendered {args.duration:.2f}s @ {SAMPLE_RATE}Hz stereo 16-bit WAV "
            f"(numpy) -> {args.out} | peak={20*math.log10(max(peak,1e-9)):.2f} dBFS, "
            f"rms={20*math.log10(max(rms,1e-9)):.2f} dBFS"
        )
    else:
        audio_iter = compose_saga_stdlib(args.duration, seed=args.seed)
        write_wav_stereo_16bit(args.out, audio_iter, SAMPLE_RATE)
        print(
            f"[synth-soundtrack] Rendered {args.duration:.2f}s @ {SAMPLE_RATE}Hz stereo 16-bit WAV "
            f"(stdlib fallback) -> {args.out}"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
