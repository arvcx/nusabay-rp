#!/usr/bin/env python3
"""Synthesise the NusaBay loading-screen theme (a seamless loop).

    python make_loading_theme.py theme.wav
    ffmpeg -i theme.wav -c:a libmp3lame -b:a 160k roleplay-theme.mp3

Design: A minor, 92 BPM, 16 bars, chords Am F C G (one per bar). The hook is a
short pentatonic phrase with a fixed rhythm (long long short short long long),
repeated every four bars so it is easy to recognise. Layers: soft saw pad, pluck
melody, sine bass, light drums. Delay and reverb are applied circularly, so the
end of the file flows straight into the start when the player loops it.

Needs numpy and scipy. The output is deterministic (fixed noise seed).
"""
import sys

import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, sosfilt

SR = 44100
BPM = 92
BEAT = 60.0 / BPM
STEP = BEAT / 2.0                 # one eighth note
BARS = 16
N = int(round(BARS * 4 * BEAT * SR))   # exact loop length in samples
TAIL = int(SR * 2.5)
rng = np.random.default_rng(7)


def midi(m):
    return 440.0 * 2.0 ** ((m - 69) / 12.0)


class Bus:
    """Stereo buffer with a tail that wraps to the start, so loops stay seamless."""

    def __init__(self):
        self.buf = np.zeros((2, N + TAIL))

    def add(self, start_s, sig, pan=0.0, gain=1.0):
        i = int(round(start_s * SR))
        n = min(len(sig), self.buf.shape[1] - i)
        if n <= 0:
            return
        left = np.sqrt(0.5 * (1 - pan))
        right = np.sqrt(0.5 * (1 + pan))
        self.buf[0, i:i + n] += sig[:n] * gain * left
        self.buf[1, i:i + n] += sig[:n] * gain * right

    def done(self):
        out = self.buf[:, :N].copy()
        t = self.buf[:, N:]
        out[:, :t.shape[1]] += t
        return out


def lowpass(x, hz, order=2):
    return sosfilt(butter(order, hz, btype="low", fs=SR, output="sos"), x)


def highpass(x, hz, order=2):
    return sosfilt(butter(order, hz, btype="high", fs=SR, output="sos"), x)


def bandpass(x, lo, hi, order=2):
    return sosfilt(butter(order, [lo, hi], btype="band", fs=SR, output="sos"), x)


def tvec(sec):
    return np.arange(int(sec * SR)) / SR


# ---- Voices ---------------------------------------------------------------

def pad_note(m, dur):
    t = tvec(dur + 1.1)
    f = midi(m)
    sig = np.zeros_like(t)
    for detune in (-0.07, 0.0, 0.07):            # three slightly detuned saws
        ph = (f * (1 + detune * 0.01 * 6) * t) % 1.0
        sig += (2 * ph - 1)
    sig /= 3.0
    sig = lowpass(sig, 1100)
    att = np.minimum(1.0, t / 0.35)
    rel = np.where(t > dur, np.exp(-(t - dur) * 4.5), 1.0)
    return sig * att * rel


def pluck(m, dur_s, bright=1.0):
    t = tvec(max(dur_s, 0.3) + 1.2)
    f = midi(m)
    sig = (np.sin(2 * np.pi * f * t)
           + 0.38 * bright * np.sin(2 * np.pi * 2 * f * t)
           + 0.16 * bright * np.sin(2 * np.pi * 3 * f * t))
    env = np.minimum(1.0, t / 0.006) * np.exp(-t * 4.2)
    return lowpass(sig, 5200) * env


def arp_note(m):
    t = tvec(0.5)
    f = midi(m)
    sig = np.sin(2 * np.pi * f * t) + 0.25 * np.sin(2 * np.pi * 2 * f * t)
    return sig * np.minimum(1.0, t / 0.004) * np.exp(-t * 15)


def bass_note(m, dur):
    t = tvec(dur + 0.12)
    f = midi(m)
    sig = np.sin(2 * np.pi * f * t) + 0.3 * np.sin(2 * np.pi * 2 * f * t)
    env = np.minimum(1.0, t / 0.01) * np.where(t > dur, np.exp(-(t - dur) * 40), 1.0)
    return sig * env


def kick():
    t = tvec(0.34)
    freq = 46 + 110 * np.exp(-t * 30)
    ph = 2 * np.pi * np.cumsum(freq) / SR
    return np.sin(ph) * np.exp(-t * 9.5) * np.minimum(1.0, t / 0.002)


def clap():
    t = tvec(0.26)
    noise = bandpass(rng.standard_normal(len(t)), 1100, 3600)
    env = np.exp(-t * 20)
    for off in (0.012, 0.024):                      # two quick pre-bursts
        k = int(off * SR)
        env[k:] += 0.7 * np.exp(-(t[:len(t) - k]) * 70)
    return noise * env


def hat(open_=False):
    t = tvec(0.22 if open_ else 0.07)
    return highpass(rng.standard_normal(len(t)), 7500) * np.exp(-t * (14 if open_ else 65))


# ---- Score ----------------------------------------------------------------

CHORDS = [  # per bar: (pad voicing, bass root, arp tones)
    ([57, 60, 64], 45, [69, 72, 76, 72]),   # Am
    ([57, 60, 65], 41, [69, 72, 77, 72]),   # F
    ([55, 60, 64], 48, [67, 72, 76, 72]),   # C
    ([55, 59, 62], 43, [67, 71, 74, 71]),   # G
]

# Hook: (step on the eighth grid, midi, length in steps). Chord tones on strong beats.
HOOK_A = [
    [(0, 76, 2), (2, 76, 1), (3, 81, 1), (4, 79, 2), (6, 76, 2)],   # Am
    [(0, 77, 2), (2, 77, 1), (3, 81, 1), (4, 79, 2), (6, 72, 2)],   # F
    [(0, 79, 2), (2, 79, 1), (3, 84, 1), (4, 83, 2), (6, 79, 2)],   # C
    [(0, 74, 2), (2, 76, 1), (3, 74, 1), (4, 71, 4)],               # G
]
HOOK_B = HOOK_A[:3] + [[(0, 74, 2), (2, 76, 2), (4, 79, 2), (6, 83, 2)]]


def build():
    pad, melody, bass, drums, arp = Bus(), Bus(), Bus(), Bus(), Bus()
    for bar in range(BARS):
        b0 = bar * 4 * BEAT
        voicing, root, arp_tones = CHORDS[bar % 4]
        for m in voicing:
            pad.add(b0, pad_note(m, 4 * BEAT - 0.05), pan=(m % 5 - 2) * 0.12, gain=0.17)

        # Bass: the root on beat 1 and again on the "and" of beat 3.
        bass.add(b0, bass_note(root, 2.5 * BEAT), gain=0.62)
        bass.add(b0 + 5 * STEP, bass_note(root, 1.2 * BEAT), gain=0.5)

        hook = (HOOK_A if bar < 8 else HOOK_B)[bar % 4]
        for step, m, length in hook:
            when = b0 + step * STEP
            melody.add(when, pluck(m, length * STEP), pan=0.12, gain=0.34)
            if bar >= 8:                                   # second half: octave shimmer
                melody.add(when, pluck(m + 12, length * STEP, 0.6), pan=-0.2, gain=0.1)

        if bar >= 8:                                       # 16th-note arp joins the loop's second half
            for i in range(16):
                arp.add(b0 + i * STEP / 2, arp_note(arp_tones[i % 4] + 12), pan=(-0.4 if i % 2 else 0.4), gain=0.06)

        for s in (0, 4) + ((7,) if bar % 2 else ()):
            drums.add(b0 + s * STEP, kick(), gain=0.82 if s != 7 else 0.5)
        for s in (2, 6):
            drums.add(b0 + s * STEP, clap(), pan=0.05, gain=0.30)
        for s in range(8):
            drums.add(b0 + s * STEP, hat(open_=(s == 7 and bar % 4 == 3)),
                      pan=0.25, gain=0.10 if s % 2 == 0 else 0.17)
    return [b.done() for b in (pad, melody, bass, drums, arp)]


def circular_delay(x, taps=5, time_s=0.75 * BEAT, feedback=0.4):
    out = np.zeros_like(x)
    for k in range(1, taps + 1):
        shifted = np.roll(x, int(round(k * time_s * SR)), axis=1)
        if k % 2 == 0:
            shifted = shifted[::-1]                      # ping-pong
        out += shifted * (feedback ** k)
    return out


def circular_reverb(x, seconds=1.5, wet=0.16):
    """Convolve with a decaying noise burst in the frequency domain (periodic, so seamless)."""
    n = x.shape[1]
    t = tvec(seconds)
    out = np.zeros_like(x)
    for ch in range(2):
        ir = lowpass(rng.standard_normal(len(t)), 4500) * np.exp(-t * 3.4)
        ir /= np.sqrt(np.sum(ir ** 2))
        out[ch] = np.fft.irfft(np.fft.rfft(x[ch]) * np.fft.rfft(ir, n), n)
    return out * wet


def main(path):
    pad, melody, bass, drums, arp = build()
    wet_src = pad * 0.8 + melody + arp
    mix = (pad * 0.9 + melody + bass * 1.0 + drums * 0.9 + arp
           + circular_delay(melody + arp * 0.5) * 0.55
           + circular_reverb(wet_src))
    mix = highpass(mix, 30, order=2)
    mix = np.tanh(1.25 * mix) / np.tanh(1.25)           # gentle glue, no hard clipping
    mix *= 0.8 / np.max(np.abs(mix))
    wavfile.write(path, SR, (mix.T * 32767).astype(np.int16))
    print(f"wrote {path}: {N / SR:.2f}s, {BARS} bars @ {BPM} BPM, peak {np.max(np.abs(mix)):.2f}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "loading_theme.wav")
