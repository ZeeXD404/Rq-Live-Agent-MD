import test from "node:test";
import assert from "node:assert/strict";
import {
  createBlinkState,
  createZeroExpressionWeights,
  getEmotionHeadPose,
  normalizeEmotion,
  stepBlinkState,
  stepExpressionWeights,
} from "./expressions";

test("normalizeEmotion handles valid and invalid strings safely", () => {
  assert.equal(normalizeEmotion("HAPPY"), "happy");
  assert.equal(normalizeEmotion(" sad "), "sad");
  assert.equal(normalizeEmotion("unknown"), "neutral");
  assert.equal(normalizeEmotion(null), "neutral");
});

test("blink state closes and opens smoothly then resets", () => {
  let state = createBlinkState(0.5);
  for (let i = 0; i < 11; i++) {
    state = stepBlinkState(state, 0.05, () => 0.5);
  }
  assert.equal(state.blinking, true);

  // Peak near phase 0.38
  state = stepBlinkState(state, 0.068, () => 0.5);
  assert.ok(state.weight > 0.85, `Expected near peak blink weight, got ${state.weight}`);

  // Complete blink
  state = stepBlinkState(state, 0.08, () => 0.5);
  state = stepBlinkState(state, 0.08, () => 0.5);
  assert.equal(state.blinking, false);
  assert.equal(state.weight, 0);
});

test("happy expression ramps up while suppressing auto blink", () => {
  let weights = createZeroExpressionWeights();
  const visemes = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };
  for (let i = 0; i < 30; i++) {
    weights = stepExpressionWeights(weights, "happy", 1.0, 1.0, visemes, 0.03);
  }
  assert.ok(weights.happy > 0.9, `Expected happy > 0.9, got ${weights.happy}`);
  assert.ok(weights.sad < 0.01);
  assert.ok(weights.blink < 0.2, `Expected suppressed blink during smile, got ${weights.blink}`);
});

test("speaking visemes slightly soften full smile mouth conflict", () => {
  let silent = createZeroExpressionWeights();
  let speaking = createZeroExpressionWeights();
  const closed = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };
  const openAA = { aa: 1.0, ih: 0, ou: 0, ee: 0, oh: 0 };
  for (let i = 0; i < 30; i++) {
    silent = stepExpressionWeights(silent, "happy", 1.0, 0, closed, 0.03);
    speaking = stepExpressionWeights(speaking, "happy", 1.0, 0, openAA, 0.03);
  }
  assert.ok(speaking.happy < silent.happy);
  assert.ok(speaking.aa > 0.9);
  assert.ok(speaking.happy > 0.55); // Still clearly smiling!
});

test("sad head pose drops chin slightly downward", () => {
  const sad = getEmotionHeadPose("sad", 1.0);
  const happy = getEmotionHeadPose("happy", 1.0);
  assert.ok(sad.pitch > 0);
  assert.ok(happy.pitch < 0);
  assert.ok(happy.roll > 0);
});
