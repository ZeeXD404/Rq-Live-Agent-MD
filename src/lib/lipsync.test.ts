import test from "node:test";
import assert from "node:assert/strict";
import { analyzeSpectrumToVisemes, ZERO_VISEMES } from "./lipsync";

test("silence keeps mouth closed below noise gate", () => {
  const fft = new Uint8Array(256).fill(2);
  const res = analyzeSpectrumToVisemes(fft, 24000, 512, ZERO_VISEMES, 0.03);
  assert.equal(res.speaking, false);
  assert.equal(res.visemes.aa, 0);
  assert.equal(res.visemes.oh, 0);
});

test("strong F1 energy opens aa/oh vowels", () => {
  const fft = new Uint8Array(256).fill(0);
  // 24000 / 512 = 46.875 Hz per bin. F1 (420..950 Hz) -> bins 9..20
  for (let i = 9; i <= 20; i++) fft[i] = 220;
  let state = ZERO_VISEMES;
  for (let step = 0; step < 12; step++) {
    const res = analyzeSpectrumToVisemes(fft, 24000, 512, state, 0.03);
    state = res.visemes;
    if (step === 11) {
      assert.equal(res.speaking, true);
    }
  }
  assert.ok(state.aa > 0.35, `Expected aa > 0.35, got ${state.aa}`);
});

test("high F2 energy emphasizes ee/ih vowels over ou", () => {
  const fft = new Uint8Array(256).fill(0);
  // F2 High (1700..2900 Hz) -> bins 36..62
  for (let i = 36; i <= 62; i++) fft[i] = 220;
  let state = ZERO_VISEMES;
  for (let step = 0; step < 12; step++) {
    state = analyzeSpectrumToVisemes(fft, 24000, 512, state, 0.03).visemes;
  }
  assert.ok(state.ee > state.ou, `Expected ee (${state.ee}) > ou (${state.ou})`);
});

test("syllableAccent fires on sudden speech onset and centroid tracks brightness", () => {
  const darkFft = new Uint8Array(256).fill(0);
  for (let i = 6; i <= 14; i++) darkFft[i] = 200; // ~280..650 Hz
  const brightFft = new Uint8Array(256).fill(0);
  for (let i = 40; i <= 80; i++) brightFft[i] = 200; // ~1875..3750 Hz

  const onset = analyzeSpectrumToVisemes(darkFft, 24000, 512, ZERO_VISEMES, 0.02, 0.032, undefined, 0);
  const darkRes = analyzeSpectrumToVisemes(darkFft, 24000, 512, onset.visemes, 0.02, 0.032, undefined, onset.energy);
  const brightRes = analyzeSpectrumToVisemes(brightFft, 24000, 512, ZERO_VISEMES, 0.02, 0.032, undefined, 0);

  assert.ok(onset.syllableAccent > 0.3, `Expected onset syllableAccent > 0.3, got ${onset.syllableAccent}`);
  assert.ok(darkRes.syllableAccent < onset.syllableAccent, "Sustained energy should decay syllableAccent");
  assert.ok(
    brightRes.centroid > darkRes.centroid + 0.3,
    `Expected bright centroid (${brightRes.centroid}) > dark centroid (${darkRes.centroid})`,
  );
});

test("time-domain RMS boosts soft speech detection when FFT bins are quiet", () => {
  const quietFft = new Uint8Array(256).fill(4);
  const td = new Float32Array(256);
  for (let i = 0; i < td.length; i++) td[i] = Math.sin(i * 0.25) * 0.14;
  const res = analyzeSpectrumToVisemes(quietFft, 24000, 512, ZERO_VISEMES, 0.02, 0.032, td, 0);
  assert.equal(res.speaking, true);
  assert.ok(res.energy > 0.1, `Expected energy > 0.1, got ${res.energy}`);
});

