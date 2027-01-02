import test from "node:test";
import assert from "node:assert/strict";
import {
  BodyMotionEngine,
  createSpring,
  fbm1D,
  normalizeBodyDirective,
  normalizeGaze,
  normalizeGesture,
  normalizePosture,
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

test("chibi profile widens arm clearance and scales hip displacement cleanly", () => {
  const std = new BodyMotionEngine({ heightScale: 1.0, isChibi: false });
  const chibi = new BodyMotionEngine({ heightScale: 0.5, isChibi: true });
  let stdPose = std.step({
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
  let chibiPose = stdPose;
  for (let i = 1; i <= 100; i++) {
    const t = i * 0.02;
    stdPose = std.step({
      elapsed: t,
      dt: 0.02,
      emotion: "happy",
      emotionIntensity: 0.9,
      conversationalState: "speaking",
      voiceEnergy: 0.65,
      voiceCentroid: 0.5,
      syllableAccent: 0.3,
      userMicLevel: 0,
      pointerX: 0,
      pointerY: 0,
    });
    chibiPose = chibi.step({
      elapsed: t,
      dt: 0.02,
      emotion: "happy",
      emotionIntensity: 0.9,
      conversationalState: "speaking",
      voiceEnergy: 0.65,
      voiceCentroid: 0.5,
      syllableAccent: 0.3,
      userMicLevel: 0,
      pointerX: 0,
      pointerY: 0,
    });
  }
  assert.ok(
    Math.abs(chibiPose.hipsShiftY) <= Math.abs(stdPose.hipsShiftY) + 0.002,
    `Expected chibi vertical shift scaled cleanly: chibi=${chibiPose.hipsShiftY}, std=${stdPose.hipsShiftY}`,
  );
  assert.ok(
    chibiPose.leftUpperArm.z < stdPose.leftUpperArm.z + 0.05,
    `Expected wider chibi arm clearance (smaller Z angle): chibi=${chibiPose.leftUpperArm.z}, std=${stdPose.leftUpperArm.z}`,
  );
});

test("lower-body leg weight shift and resetPose stay finite and responsive", () => {
  const engine = new BodyMotionEngine({ heightScale: 0.85, isChibi: false });
  engine.triggerGesture("cheer", 0, 1.5);
  let maxKneeFlex = 0;
  for (let i = 1; i <= 60; i++) {
    const pose = engine.step({
      elapsed: i * 0.02,
      dt: 0.02,
      emotion: "happy",
      emotionIntensity: 0.9,
      conversationalState: "idle",
      voiceEnergy: 0,
      voiceCentroid: 0.4,
      syllableAccent: 0,
      userMicLevel: 0,
      pointerX: 0,
      pointerY: 0,
    });
    assert.ok(Number.isFinite(pose.leftUpperLeg.x) && Number.isFinite(pose.leftLowerLeg.x));
    maxKneeFlex = Math.max(maxKneeFlex, pose.leftLowerLeg.x, pose.rightLowerLeg.x);
  }
  assert.ok(maxKneeFlex > 0.05, `Expected natural soft knee ease during cheer, got ${maxKneeFlex}`);

  engine.resetPose({ heightScale: 0.6, isChibi: true });
  const reset = engine.step({
    elapsed: 5,
    dt: 0.016,
    emotion: "neutral",
    emotionIntensity: 0,
    conversationalState: "idle",
    voiceEnergy: 0,
    voiceCentroid: 0.3,
    syllableAccent: 0,
    userMicLevel: 0,
    pointerX: 0,
    pointerY: 0,
  });
  assert.ok(reset.leftUpperArm.z > 0.9 && reset.leftUpperArm.z < 1.15, `Unexpected post-reset chibi arm Z: ${reset.leftUpperArm.z}`);
});

test("normalizePosture, normalizeGaze, and normalizeBodyDirective clamp and sanitize inputs", () => {
  assert.equal(normalizePosture("LEAN_FORWARD"), "lean_forward");
  assert.equal(normalizePosture("unknown"), "neutral");
  assert.equal(normalizeGaze("AWAY"), "away");
  assert.equal(normalizeGaze("invalid"), "camera");

  const dir = normalizeBodyDirective({
    posture: "dominant",
    gaze: "left",
    gesture: "cross_arms",
    body_yaw_deg: 90,
    head_pitch_deg: -45,
    energy: 3.0,
    duration_sec: 120,
  });
  assert.equal(dir.posture, "dominant");
  assert.equal(dir.gaze, "left");
  assert.equal(dir.gesture, "cross_arms");
  assert.equal(dir.bodyYawDeg, 35);
  assert.equal(dir.headPitchDeg, -18);
  assert.equal(dir.energy, 1.0);
  assert.equal(dir.durationSec, 30);
});

test("setBodyDirective steers posture, gaze, yaw, head pitch, and clears cleanly", () => {
  const engine = new BodyMotionEngine();
  engine.setBodyDirective(
    {
      posture: "lean_forward",
      gaze: "left",
      bodyYawDeg: 25,
      headPitchDeg: 10,
      gesture: "cross_arms",
      durationSec: 8,
    },
    0,
  );

  let pose = engine.step({
    elapsed: 0.02,
    dt: 0.02,
    emotion: "neutral",
    emotionIntensity: 0.6,
    conversationalState: "idle",
    voiceEnergy: 0,
    voiceCentroid: 0.4,
    syllableAccent: 0,
    userMicLevel: 0,
    pointerX: 0,
    pointerY: 0,
  });
  for (let i = 2; i <= 90; i++) {
    pose = engine.step({
      elapsed: i * 0.02,
      dt: 0.02,
      emotion: "neutral",
      emotionIntensity: 0.6,
      conversationalState: "idle",
      voiceEnergy: 0,
      voiceCentroid: 0.4,
      syllableAccent: 0,
      userMicLevel: 0,
      pointerX: 0,
      pointerY: 0,
    });
  }

  assert.equal(pose.activePosture, "lean_forward");
  assert.equal(pose.activeGaze, "left");
  assert.ok(pose.spine.x > 0.04, `Expected forward torso lean, got ${pose.spine.x}`);
  assert.ok(pose.hipsRotY > 0.06, `Expected body yaw distributed into hips, got ${pose.hipsRotY}`);
  assert.ok(pose.eyeSaccadeX < -0.4, `Expected left gaze shift, got ${pose.eyeSaccadeX}`);
  assert.ok(pose.leftLowerArm.y > 0.4 && pose.rightLowerArm.y < -0.4, "Expected cross_arms forearm bend");

  engine.clearBodyDirective();
  const cleared = engine.step({
    elapsed: 2.0,
    dt: 0.02,
    emotion: "neutral",
    emotionIntensity: 0,
    conversationalState: "idle",
    voiceEnergy: 0,
    voiceCentroid: 0.4,
    syllableAccent: 0,
    userMicLevel: 0,
    pointerX: 0,
    pointerY: 0,
  });
  assert.equal(cleared.activePosture, "neutral");
  assert.equal(cleared.activeGaze, "camera");
});

test("all new gestures remain finite and autonomous idle posture cycles over time", () => {
  const engine = new BodyMotionEngine({ heightScale: 0.9, isChibi: false });
  const newGestures = ["shake_head", "bow", "stretch", "beckon", "cross_arms"] as const;
  let t = 0;

  for (const gesture of newGestures) {
    engine.triggerGesture(gesture, t, 2.0);
    for (let i = 0; i < 40; i++) {
      t += 0.04;
      const pose = engine.step({
        elapsed: t,
        dt: 0.04,
        emotion: "relaxed",
        emotionIntensity: 0.5,
        conversationalState: "idle",
        voiceEnergy: 0,
        voiceCentroid: 0.4,
        syllableAccent: 0,
        userMicLevel: 0,
        pointerX: 0,
        pointerY: 0,
      });
      assert.ok(Number.isFinite(pose.head.x) && Number.isFinite(pose.head.y), `${gesture} head NaN`);
      assert.ok(Number.isFinite(pose.leftUpperArm.z) && Number.isFinite(pose.rightUpperArm.z), `${gesture} arm NaN`);
    }
  }

  // Verify autonomous idle posture shifts after ~6.5s without external directives.
  const idleEngine = new BodyMotionEngine();
  const seenPostures = new Set<string>();
  for (let i = 1; i <= 220; i++) {
    const pose = idleEngine.step({
      elapsed: i * 0.04,
      dt: 0.04,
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
    seenPostures.add(pose.activePosture);
  }
  assert.ok(seenPostures.size >= 2, `Expected autonomous idle posture shift, saw: ${Array.from(seenPostures).join(", ")}`);
});

test("isSearching activates holographic left-side inspection pose and eye sweep", () => {
  const idleEngine = new BodyMotionEngine({ heightScale: 0.85, isChibi: false });
  const searchEngine = new BodyMotionEngine({ heightScale: 0.85, isChibi: false });

  let idlePose = idleEngine.step({
    elapsed: 0.02,
    dt: 0.02,
    emotion: "neutral",
    emotionIntensity: 0.4,
    conversationalState: "idle",
    voiceEnergy: 0,
    voiceCentroid: 0.4,
    syllableAccent: 0,
    userMicLevel: 0,
    pointerX: 0,
    pointerY: 0,
  });
  let searchPose = searchEngine.step({
    elapsed: 0.02,
    dt: 0.02,
    emotion: "neutral",
    emotionIntensity: 0.4,
    conversationalState: "idle",
    voiceEnergy: 0,
    voiceCentroid: 0.4,
    syllableAccent: 0,
    userMicLevel: 0,
    pointerX: 0,
    pointerY: 0,
    isSearching: true,
  });

  const saccadeXs: number[] = [];
  for (let i = 2; i <= 80; i++) {
    const t = i * 0.02;
    idlePose = idleEngine.step({
      elapsed: t,
      dt: 0.02,
      emotion: "neutral",
      emotionIntensity: 0.4,
      conversationalState: "idle",
      voiceEnergy: 0,
      voiceCentroid: 0.4,
      syllableAccent: 0,
      userMicLevel: 0,
      pointerX: 0,
      pointerY: 0,
    });
    searchPose = searchEngine.step({
      elapsed: t,
      dt: 0.02,
      emotion: "neutral",
      emotionIntensity: 0.4,
      conversationalState: "idle",
      voiceEnergy: 0,
      voiceCentroid: 0.4,
      syllableAccent: 0,
      userMicLevel: 0,
      pointerX: 0,
      pointerY: 0,
      isSearching: true,
    });
    saccadeXs.push(searchPose.eyeSaccadeX);
    assert.ok(Number.isFinite(searchPose.rightUpperArm.x) && Number.isFinite(searchPose.spine.y));
  }

  assert.ok(
    searchPose.rightUpperArm.x < idlePose.rightUpperArm.x - 0.35,
    `Expected raised right arm while searching: search=${searchPose.rightUpperArm.x}, idle=${idlePose.rightUpperArm.x}`,
  );
  assert.ok(
    searchPose.spine.y < -0.02,
    `Expected torso angled slightly toward left HUD while searching: spine.y=${searchPose.spine.y}`,
  );
  assert.equal(searchPose.activeGaze, "left");
  const minSweep = Math.min(...saccadeXs);
  const maxSweep = Math.max(...saccadeXs);
  assert.ok(maxSweep - minSweep > 0.1, `Expected left-side scanning eye sweep, delta=${maxSweep - minSweep}`);
});
