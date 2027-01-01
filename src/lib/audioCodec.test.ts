import test from "node:test";
import assert from "node:assert/strict";
import {
  base64ToBytes,
  bytesToBase64,
  calculateRms,
  float32ToPcm16Bytes,
  pcm16BytesToFloat32,
  resampleLinear,
} from "./audioCodec";

test("PCM16 roundtrip preserves signal accurately", () => {
  const input = new Float32Array([0, 0.5, -0.5, 0.99, -0.99]);
  const bytes = float32ToPcm16Bytes(input);
  const b64 = bytesToBase64(bytes);
  const decodedBytes = base64ToBytes(b64);
  const output = pcm16BytesToFloat32(decodedBytes);

  assert.equal(output.length, input.length);
  for (let i = 0; i < input.length; i++) {
    assert.ok(Math.abs(output[i] - input[i]) < 0.001);
  }
});

test("linear resampler downsamples 48kHz to 16kHz at 1:3 ratio", () => {
  const input = new Float32Array(480);
  for (let i = 0; i < input.length; i++) {
    input[i] = Math.sin((2 * Math.PI * 440 * i) / 48000);
  }
  const out = resampleLinear(input, 48000, 16000);
  assert.equal(out.length, 160);
  assert.ok(calculateRms(out) > 0.6);
});
