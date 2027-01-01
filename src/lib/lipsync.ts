import { clamp01, damp, type VisemeWeights } from "./expressions";

export const ZERO_VISEMES: VisemeWeights = {
  aa: 0,
  ih: 0,
  ou: 0,
  ee: 0,
  oh: 0,
};

function bandEnergy(
  bins: Uint8Array,
  sampleRate: number,
  fftSize: number,
  lowHz: number,
  highHz: number,
): number {
  if (bins.length === 0 || sampleRate <= 0 || fftSize <= 0) return 0;
  const binHz = sampleRate / fftSize;
  const start = Math.max(0, Math.floor(lowHz / binHz));
  const end = Math.min(bins.length - 1, Math.ceil(highHz / binHz));
  if (end < start) return 0;

  let sum = 0;
  let count = 0;
  for (let i = start; i <= end; i++) {
    sum += bins[i] / 255;
    count++;
  }
  return count > 0 ? sum / count : 0;
}

function spectralCentroidNorm(bins: Uint8Array, sampleRate: number, fftSize: number): number {
  if (bins.length === 0 || sampleRate <= 0 || fftSize <= 0) return 0.35;
  const binHz = sampleRate / fftSize;
  let weighted = 0;
  let total = 0;
  for (let i = 1; i < bins.length; i++) {
    const freq = i * binHz;
    if (freq > 5500) break;
    const mag = bins[i] / 255;
    weighted += freq * mag;
    total += mag;
  }
  if (total < 0.001) return 0.35;
  return clamp01((weighted / total - 300) / 3200);
}

export interface LipSyncResult {
  visemes: VisemeWeights;
  energy: number;
  speaking: boolean;
  centroid: number;
  syllableAccent: number;
}

/**
 * Computes natural, human-like vowel coarticulation directly from real Web Audio
 * FFT formant bands + optional time-domain RMS envelope.
 *
 * Key upgrades over naive flat viseme mapping:
 * 1. Soft-knee loudness curve (tanh) so soft Indonesian syllables still move the lips organically.
 * 2. Dominant-pair sharpened vowel weighting so aa/ih/ou/ee/oh never mush together linearly.
 * 3. Syllable onset transient pulse (`syllableAccent`) to drive subtle brow/head prosody.
 */
export function analyzeSpectrumToVisemes(
  frequencyData: Uint8Array,
  sampleRate: number,
  fftSize: number,
  prev: VisemeWeights = ZERO_VISEMES,
  dt = 0.016,
  noiseGate = 0.032,
  timeDomainData?: Float32Array,
  prevEnergy = 0,
): LipSyncResult {
  const low = bandEnergy(frequencyData, sampleRate, fftSize, 170, 430);
  const f1 = bandEnergy(frequencyData, sampleRate, fftSize, 430, 980);
  const f2Low = bandEnergy(frequencyData, sampleRate, fftSize, 980, 1750);
  const f2High = bandEnergy(frequencyData, sampleRate, fftSize, 1750, 2950);
  const sib = bandEnergy(frequencyData, sampleRate, fftSize, 2950, 5200);

  let tdRms = 0;
  if (timeDomainData && timeDomainData.length > 0) {
    let sumSq = 0;
    for (let i = 0; i < timeDomainData.length; i++) {
      sumSq += timeDomainData[i] * timeDomainData[i];
    }
    tdRms = Math.sqrt(sumSq / timeDomainData.length);
  }

  const specEnergy = low * 0.24 + f1 * 0.36 + f2Low * 0.22 + f2High * 0.13 + sib * 0.05;
  const rawEnergy = timeDomainData ? Math.max(specEnergy, tdRms * 2.2) : specEnergy;
  const centroid = spectralCentroidNorm(frequencyData, sampleRate, fftSize);

  if (rawEnergy <= noiseGate) {
    const release = 14.5;
    const closed: VisemeWeights = {
      aa: damp(prev.aa, 0, release, dt),
      ih: damp(prev.ih, 0, release, dt),
      ou: damp(prev.ou, 0, release, dt),
      ee: damp(prev.ee, 0, release, dt),
      oh: damp(prev.oh, 0, release, dt),
    };
    return {
      visemes: closed,
      energy: 0,
      speaking: false,
      centroid,
      syllableAccent: 0,
    };
  }

  // Soft-knee human loudness curve so subtle consonants & vowels stay expressive without clipping.
  const amp = clamp01(Math.tanh(((rawEnergy - noiseGate) / 0.28) * 1.45));
  const syllableAccent = clamp01((amp - prevEnergy) * 4.5);

  const totalFormant = low + f1 + f2Low + f2High + sib + 1e-5;
  const rLow = low / totalFormant;
  const rF1 = f1 / totalFormant;
  const rF2L = f2Low / totalFormant;
  const rF2H = f2High / totalFormant;
  const rSib = sib / totalFormant;

  // Raw vowel affinities tuned for natural female speech formants.
  const scores: Array<[keyof VisemeWeights, number]> = [
    ["aa", Math.max(0, rF1 * 2.0 + rF2L * 0.72 - rLow * 0.15)],
    ["oh", Math.max(0, rLow * 1.15 + rF1 * 1.05 + rF2L * 0.45 - rF2H * 0.3)],
    ["ou", Math.max(0, rLow * 2.3 - rF2H * 0.55 - rF1 * 0.15)],
    ["ee", Math.max(0, rF2H * 2.25 + rF2L * 0.55 - rLow * 0.2)],
    ["ih", Math.max(0, rSib * 2.4 + rF2H * 1.1 - rF1 * 0.25)],
  ];

  // Sharpen competition so the top 2 vowels coarticulate smoothly instead of muddying all 5.
  scores.sort((a, b) => b[1] - a[1]);
  const topSum = (scores[0][1] + scores[1][1]) || 1;
  const target: VisemeWeights = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };

  const primaryWeight = Math.min(1, scores[0][1] / topSum);
  const secondaryWeight = Math.min(0.65, (scores[1][1] / topSum) * 0.8);

  // Subtle jaw/lip scale capped nicely so mouth never rips wide open unrealistically.
  const mouthOpenScale = 0.22 + amp * 0.78;
  target[scores[0][0]] = clamp01(primaryWeight * mouthOpenScale * 1.05);
  target[scores[1][0]] = clamp01(secondaryWeight * mouthOpenScale * 0.75);

  const attack = 24;
  const release = 14.5;

  const visemes: VisemeWeights = {
    aa: damp(prev.aa, target.aa, target.aa > prev.aa ? attack : release, dt),
    ih: damp(prev.ih, target.ih, target.ih > prev.ih ? attack : release, dt),
    ou: damp(prev.ou, target.ou, target.ou > prev.ou ? attack : release, dt),
    ee: damp(prev.ee, target.ee, target.ee > prev.ee ? attack : release, dt),
    oh: damp(prev.oh, target.oh, target.oh > prev.oh ? attack : release, dt),
  };

  return {
    visemes,
    energy: amp,
    speaking: amp > 0.035,
    centroid,
    syllableAccent,
  };
}
