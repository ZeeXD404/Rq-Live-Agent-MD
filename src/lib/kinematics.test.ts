import test from "node:test";
import assert from "node:assert/strict";
import {
  BodyMotionEngine,
  createSpring,
  fbm1D,
  normalizeGesture,
  stepSpring,
} from "./kinematics";

test("normalizeGesture accepts valid gestures and falls back to none", () => {
  assert.equal(normalizeGesture("WAVE"), "wave");
  assert.equal(normalizeGesture("  think "), "think");
  assert.equal(normalizeGesture("invalid_pose"), "none");
  assert.equal(normalizeGesture(null), "none");
});

test("fbm1D produces bounded non-constant organic drift", () => {
  const samples: number[] = [];
  for (let i = 0; i < 40; i++) {
    const val = fbm1D(i * 0.37, 2);
    assert.ok(val >= -1.01 && val <= 1.01, `Out of range fbm1D: ${val}`);
    samples.push(val);
  }
  const unique = new Set(samples.map((v) => v.toFixed(3)));
  assert.ok(unique.size > 30, `Expected non-repeating noise, got ${unique.size} unique values`);
});

test("stepSpring converges smoothly toward target without divergence", () => {
  const spring = createSpring(48, 10, 0);
  for (let i = 0; i < 120; i++) {
    stepSpring(spring, 1.0, 0.016);
  }
  assert.ok(Math.abs(spring.pos - 1.0) < 0.02, `Expected convergence near 1.0, got ${spring.pos}`);
  assert.ok(Math.abs(spring.vel) < 0.1, `Expected settled velocity, got ${spring.vel}`);
});

test("BodyMotionEngine keeps arms lowered in idle rest pose", () => {
  const engine = new BodyMotionEngine();
  let pose = engine.step({
    elapsed: 0.016,
    dt: 0.016,
    emotion: "neutral",
    emotionIntensity: 0,
    conversationalState: "idle",
    voiceEnergy: 0,
    voiceCentroid: 0.35,
    syllableAccent: 0,
    userMicLevel: 0,
    pointerX: 0,
    pointerY: 0,
  });
  for (let i = 1; i < 90; i++) {
    pose = engine.step({
      elapsed: i * 0.016,
      dt: 0.016,
      emotion: "neutral",
      emotionIntensity: 0,
      conversationalState: "idle",
      voiceEnergy: 0,
      voiceCentroid: 0.35,
      syllableAccent: 0,
      userMicLevel: 0,
      pointerX: 0,
      pointerY: 0,
    });
  }
  assert.ok(pose.leftUpperArm.z > 0.9, `Left arm should stay lowered (+z), got ${pose.leftUpperArm.z}`);
  assert.ok(pose.rightUpperArm.z < -0.9, `Right arm should stay lowered (-z), got ${pose.rightUpperArm.z}`);
});

test("speaking elevates arms organically compared to idle", () => {
  const idleEngine = new BodyMotionEngine();
  const speakEngine = new BodyMotionEngine();
  let idlePose = idleEngine.step({
    elapsed: 0.02,
    dt: 0.02,
    emotion: "neutral",
    emotionIntensity: 0,
    conversationalState: "idle",
    voiceEnergy: 0,
    voiceCentroid: 0.35,
    syllableAccent: 0,
    userMicLevel: 0,
    pointerX: 0,
    pointerY: 0,
  });
  let speakPose = idlePose;
  for (let i = 1; i <= 60; i++) {
    const t = i * 0.02;
    idlePose = idleEngine.step({
      elapsed: t,
      dt: 0.02,
      emotion: "neutral",
      emotionIntensity: 0,
      conversationalState: "idle",
      voiceEnergy: 0,
      voiceCentroid: 0.35,
      syllableAccent: 0,
      userMicLevel: 0,
      pointerX: 0,
      pointerY: 0,
    });
    speakPose = speakEngine.step({
      elapsed: t,
      dt: 0.02,
      emotion: "happy",
      emotionIntensity: 0.85,
      conversationalState: "speaking",
      voiceEnergy: 0.72,
      voiceCentroid: 0.62,
      syllableAccent: 0.35,
      userMicLevel: 0,
      pointerX: 0,
      pointerY: 0,
    });
  }
  const idleForearmMag =
    Math.abs(idlePose.leftLowerArm.y) + Math.abs(idlePose.rightLowerArm.y);
  const speakForearmMag =
    Math.abs(speakPose.leftLowerArm.y) + Math.abs(speakPose.rightLowerArm.y);
  assert.ok(
    speakForearmMag > idleForearmMag + 0.3,
    `Expected speaking forearm gesture (${speakForearmMag}) > idle (${idleForearmMag})`,
  );
});

test("thinking lifts right arm and shifts gaze away thoughtfully", () => {
  const engine = new BodyMotionEngine();
  let pose = engine.step({
    elapsed: 0.02,
    dt: 0.02,
    emotion: "neutral",
    emotionIntensity: 0,
    conversationalState: "thinking",
    voiceEnergy: 0,
    voiceCentroid: 0.35,
    syllableAccent: 0,
    userMicLevel: 0,
    pointerX: 0,
    pointerY: 0,
  });
  for (let i = 1; i <= 75; i++) {
    pose = engine.step({
      elapsed: i * 0.02,
      dt: 0.02,
      emotion: "neutral",
      emotionIntensity: 0,
      conversationalState: "thinking",
      voiceEnergy: 0,
      voiceCentroid: 0.35,
      syllableAccent: 0,
      userMicLevel: 0,
      pointerX: 0,
      pointerY: 0,
    });
  }
  assert.ok(pose.rightUpperArm.x < -0.2, `Expected right arm lifted forward, got ${pose.rightUpperArm.x}`);
  assert.ok(pose.eyeSaccadeX > 0.1, `Expected thoughtful eye glance right, got ${pose.eyeSaccadeX}`);
});

test("wave gesture raises right arm and returns cleanly to rest after duration", () => {
  const engine = new BodyMotionEngine();
  engine.triggerGesture("wave", 0, 2.0);
  let peakRightZ = -1.22;
  for (let i = 1; i <= 80; i++) {
    const pose = engine.step({
      elapsed: i * 0.02,
      dt: 0.02,
      emotion: "happy",
      emotionIntensity: 0.8,
      conversationalState: "idle",
      voiceEnergy: 0,
      voiceCentroid: 0.35,
      syllableAccent: 0,
      userMicLevel: 0,
      pointerX: 0,
      pointerY: 0,
    });
    if (pose.rightUpperArm.z > peakRightZ) peakRightZ = pose.rightUpperArm.z;
  }
  assert.ok(peakRightZ > -0.9, `Expected wave to lift right arm toward horizontal, peak=${peakRightZ}`);

  let endPose = engine.step({
    elapsed: 3.5,
    dt: 0.02,
    emotion: "neutral",
    emotionIntensity: 0,
    conversationalState: "idle",
    voiceEnergy: 0,
    voiceCentroid: 0.35,
    syllableAccent: 0,
    userMicLevel: 0,
    pointerX: 0,
    pointerY: 0,
  });
  for (let i = 1; i <= 100; i++) {
    endPose = engine.step({
      elapsed: 3.5 + i * 0.02,
      dt: 0.02,
      emotion: "neutral",
      emotionIntensity: 0,
      conversationalState: "idle",
      voiceEnergy: 0,
      voiceCentroid: 0.35,
      syllableAccent: 0,
      userMicLevel: 0,
      pointerX: 0,
      pointerY: 0,
    });
  }
  assert.ok(endPose.rightUpperArm.z < -1.05, `Expected right arm settled back down, got ${endPose.rightUpperArm.z}`);
});

test("listening triggers attentive head lean-in and nod on user mic spike", () => {
  const engine = new BodyMotionEngine();
  let peakHeadX = -1;
  for (let i = 1; i <= 40; i++) {
    const pose = engine.step({
      elapsed: 1.0 + i * 0.02,
      dt: 0.02,
      emotion: "neutral",
      emotionIntensity: 0,
      conversationalState: "listening",
      voiceEnergy: 0,
      voiceCentroid: 0.35,
      syllableAccent: 0,
      userMicLevel: i >= 5 && i <= 15 ? 0.5 : 0,
      pointerX: 0,
      pointerY: 0,
    });
    if (pose.spine.x > peakHeadX) peakHeadX = pose.spine.x;
  }
  assert.ok(peakHeadX > 0.015, `Expected attentive spine lean-in during listening, got ${peakHeadX}`);
});
