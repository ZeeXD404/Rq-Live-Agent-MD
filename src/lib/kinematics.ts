/**
 * Pure organic human upper-body kinematics, multi-octave coherent noise (fBm),
 * and second-order spring physics for Red Queen's 3D VRM avatar.
 *
 * Zero Three.js dependencies so every equation is unit-testable via node:test.
 */

import { clamp01, type Emotion } from "./expressions";

export type ConversationalState = "idle" | "listening" | "thinking" | "speaking";

export type GestureType =
  | "none"
  | "wave"
  | "nod"
  | "shake_head"
  | "tilt"
  | "shrug"
  | "think"
  | "cheer"
  | "comfort"
  | "lean_in"
  | "bow"
  | "stretch"
  | "beckon"
  | "cross_arms";

export const VALID_GESTURES: readonly GestureType[] = [
  "none",
  "wave",
  "nod",
  "shake_head",
  "tilt",
  "shrug",
  "think",
  "cheer",
  "comfort",
  "lean_in",
  "bow",
  "stretch",
  "beckon",
  "cross_arms",
] as const;

export type BodyPosture =
  | "neutral"
  | "relaxed"
  | "alert"
  | "lean_forward"
  | "lean_back"
  | "dominant"
  | "shy"
  | "turn_left"
  | "turn_right";

export const VALID_POSTURES: readonly BodyPosture[] = [
  "neutral",
  "relaxed",
  "alert",
  "lean_forward",
  "lean_back",
  "dominant",
  "shy",
  "turn_left",
  "turn_right",
] as const;

export type GazeDirection =
  | "camera"
  | "left"
  | "right"
  | "up"
  | "down"
  | "away";

export const VALID_GAZE_DIRECTIONS: readonly GazeDirection[] = [
  "camera",
  "left",
  "right",
  "up",
  "down",
  "away",
] as const;

export interface BodyControlDirective {
  posture?: BodyPosture;
  gaze?: GazeDirection;
  gesture?: GestureType;
  bodyYawDeg?: number;
  headPitchDeg?: number;
  energy?: number;
  durationSec?: number;
}

export function normalizeGesture(raw: unknown): GestureType {
  if (typeof raw !== "string") return "none";
  const lower = raw.toLowerCase().trim();
  if ((VALID_GESTURES as readonly string[]).includes(lower)) {
    return lower as GestureType;
  }
  return "none";
}

export function normalizePosture(raw: unknown): BodyPosture {
  if (typeof raw !== "string") return "neutral";
  const lower = raw.toLowerCase().trim();
  if ((VALID_POSTURES as readonly string[]).includes(lower)) {
    return lower as BodyPosture;
  }
  return "neutral";
}

export function normalizeGaze(raw: unknown): GazeDirection {
  if (typeof raw !== "string") return "camera";
  const lower = raw.toLowerCase().trim();
  if ((VALID_GAZE_DIRECTIONS as readonly string[]).includes(lower)) {
    return lower as GazeDirection;
  }
  return "camera";
}

export function normalizeBodyDirective(raw: unknown): BodyControlDirective {
  if (!raw || typeof raw !== "object") return {};
  const obj = raw as Record<string, unknown>;
  const clampNum = (v: unknown, min: number, max: number, fallback: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;

  return {
    posture: obj.posture !== undefined ? normalizePosture(obj.posture) : undefined,
    gaze: obj.gaze !== undefined ? normalizeGaze(obj.gaze) : undefined,
    gesture: obj.gesture !== undefined ? normalizeGesture(obj.gesture) : undefined,
    bodyYawDeg:
      obj.bodyYawDeg !== undefined
        ? clampNum(obj.bodyYawDeg, -35, 35, 0)
        : obj.body_yaw_deg !== undefined
          ? clampNum(obj.body_yaw_deg, -35, 35, 0)
          : undefined,
    headPitchDeg:
      obj.headPitchDeg !== undefined
        ? clampNum(obj.headPitchDeg, -18, 18, 0)
        : obj.head_pitch_deg !== undefined
          ? clampNum(obj.head_pitch_deg, -18, 18, 0)
          : undefined,
    energy: obj.energy !== undefined ? clampNum(obj.energy, 0.25, 1.0, 0.75) : undefined,
    durationSec:
      obj.durationSec !== undefined
        ? clampNum(obj.durationSec, 2, 30, 8)
        : obj.duration_sec !== undefined
          ? clampNum(obj.duration_sec, 2, 30, 8)
          : undefined,
  };
}

/**
 * Smooth deterministic 1D value noise with cubic Hermite interpolation.
 * Produces non-repeating, organic human variation without robotic sine loops.
 */
function hash1D(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return (s - Math.floor(s)) * 2 - 1;
}

export function smoothNoise1D(x: number, seed = 0): number {
  const p = x + seed * 37.21;
  const i = Math.floor(p);
  const f = p - i;
  const u = f * f * (3 - 2 * f);
  return hash1D(i) * (1 - u) + hash1D(i + 1) * u;
}

export function fbm1D(t: number, seed = 0, octaves = 3): number {
  let value = 0;
  let amp = 0.55;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    value += amp * smoothNoise1D(t * freq, seed + i * 11.7);
    norm += amp;
    amp *= 0.48;
    freq *= 2.07;
  }
  return norm > 0 ? value / norm : 0;
}

/**
 * Critically/softly damped second-order spring for natural physical mass & inertia.
 */
export interface Spring1D {
  pos: number;
  vel: number;
  stiffness: number;
  damping: number;
}

export function createSpring(stiffness = 65, damping = 11, initial = 0): Spring1D {
  return { pos: initial, vel: 0, stiffness, damping };
}

export function stepSpring(s: Spring1D, target: number, dt: number): number {
  const safeDt = Math.max(0.001, Math.min(dt, 0.05));
  // Sub-step twice for numerical stability on higher stiffness springs.
  const subDt = safeDt * 0.5;
  for (let i = 0; i < 2; i++) {
    const force = -s.stiffness * (s.pos - target);
    const drag = -s.damping * s.vel;
    s.vel += (force + drag) * subDt;
    s.pos += s.vel * subDt;
  }
  return s.pos;
}

export function impulseSpring(s: Spring1D, deltaVel: number): void {
  s.vel += deltaVel;
}

export interface Vec3Angles {
  x: number;
  y: number;
  z: number;
}

export interface BodyProportionProfile {
  heightScale: number; // Relative to a 1.52m standard anime avatar (e.g. 0.4..1.35)
  isChibi: boolean;
}

export const DEFAULT_BODY_PROFILE: BodyProportionProfile = {
  heightScale: 1.0,
  isChibi: false,
};

export interface BodyPose {
  hipsRotY: number;
  hipsRotZ: number;
  hipsShiftX: number;
  hipsShiftY: number;
  spine: Vec3Angles;
  chest: Vec3Angles;
  neck: Vec3Angles;
  head: Vec3Angles;
  leftShoulderZ: number;
  rightShoulderZ: number;
  leftUpperArm: Vec3Angles;
  rightUpperArm: Vec3Angles;
  leftLowerArm: Vec3Angles;
  rightLowerArm: Vec3Angles;
  leftHand: Vec3Angles;
  rightHand: Vec3Angles;
  leftUpperLeg: Vec3Angles;
  rightUpperLeg: Vec3Angles;
  leftLowerLeg: Vec3Angles;
  rightLowerLeg: Vec3Angles;
  eyeSaccadeX: number;
  eyeSaccadeY: number;
  activePosture: BodyPosture;
  activeGaze: GazeDirection;
}

export interface MotionInput {
  elapsed: number;
  dt: number;
  emotion: Emotion;
  emotionIntensity: number;
  conversationalState: ConversationalState;
  voiceEnergy: number;     // 0..1 Red Queen's live speech loudness
  voiceCentroid: number;   // 0..1 brighter/higher vs darker/lower voice timbre
  syllableAccent: number;  // 0..1 transient speech stress pulse
  userMicLevel: number;    // 0..1 user's live speaking loudness
  pointerX: number;        // -1..1
  pointerY: number;        // -1..1
  isSearching?: boolean;   // true while browsing the web / inspecting left holographic panel
}

export interface ActiveGesture {
  type: GestureType;
  startedAt: number;
  duration: number;
}

interface JointSprings {
  hipsRotY: Spring1D;
  hipsRotZ: Spring1D;
  hipsShiftX: Spring1D;
  hipsShiftY: Spring1D;
  spineX: Spring1D;
  spineY: Spring1D;
  spineZ: Spring1D;
  chestX: Spring1D;
  chestY: Spring1D;
  chestZ: Spring1D;
  neckX: Spring1D;
  neckY: Spring1D;
  neckZ: Spring1D;
  headX: Spring1D;
  headY: Spring1D;
  headZ: Spring1D;
  lShZ: Spring1D;
  rShZ: Spring1D;
  lUAX: Spring1D;
  lUAY: Spring1D;
  lUAZ: Spring1D;
  rUAX: Spring1D;
  rUAY: Spring1D;
  rUAZ: Spring1D;
  lLAX: Spring1D;
  lLAY: Spring1D;
  lLAZ: Spring1D;
  rLAX: Spring1D;
  rLAY: Spring1D;
  rLAZ: Spring1D;
  lHX: Spring1D;
  lHY: Spring1D;
  lHZ: Spring1D;
  rHX: Spring1D;
  rHY: Spring1D;
  rHZ: Spring1D;
  lULX: Spring1D;
  lULY: Spring1D;
  lULZ: Spring1D;
  rULX: Spring1D;
  rULY: Spring1D;
  rULZ: Spring1D;
  lLLX: Spring1D;
  rLLX: Spring1D;
}

function createInitialJointSprings(isChibi: boolean): JointSprings {
  const soft = (stiff: number, damp: number, init = 0) => createSpring(stiff, damp, init);
  const armDownZ = isChibi ? 1.06 : 1.22;
  const elbowInY = isChibi ? 0.2 : 0.16;
  return {
    hipsRotY: soft(22, 7.5),
    hipsRotZ: soft(20, 7.2),
    hipsShiftX: soft(18, 7),
    hipsShiftY: soft(30, 8),
    spineX: soft(30, 8.2),
    spineY: soft(26, 7.6),
    spineZ: soft(24, 7.4),
    chestX: soft(36, 8.5),
    chestY: soft(32, 8.0),
    chestZ: soft(28, 7.6),
    neckX: soft(45, 9.2),
    neckY: soft(45, 9.2),
    neckZ: soft(40, 8.8),
    headX: soft(58, 10.2),
    headY: soft(58, 10.2),
    headZ: soft(48, 9.2),
    lShZ: soft(42, 9),
    rShZ: soft(42, 9),
    // Normalized VRM 0.x convention resting arms down (inverted cleanly for VRM 1.0 in VrmStage).
    lUAX: soft(36, 8.6, 0.06),
    lUAY: soft(34, 8.2, 0.04),
    lUAZ: soft(38, 8.6, armDownZ),
    rUAX: soft(36, 8.6, 0.06),
    rUAY: soft(34, 8.2, -0.04),
    rUAZ: soft(38, 8.6, -armDownZ),
    lLAX: soft(40, 8.8, 0.04),
    lLAY: soft(38, 8.5, elbowInY),
    lLAZ: soft(40, 8.8, 0.08),
    rLAX: soft(40, 8.8, 0.04),
    rLAY: soft(38, 8.5, -elbowInY),
    rLAZ: soft(40, 8.8, -0.08),
    lHX: soft(48, 9.6),
    lHY: soft(48, 9.6),
    lHZ: soft(48, 9.6),
    rHX: soft(48, 9.6),
    rHY: soft(48, 9.6),
    rHZ: soft(48, 9.6),
    lULX: soft(26, 7.8, -0.02),
    lULY: soft(24, 7.4, 0.02),
    lULZ: soft(24, 7.4, 0.02),
    rULX: soft(26, 7.8, -0.02),
    rULY: soft(24, 7.4, -0.02),
    rULZ: soft(24, 7.4, -0.02),
    lLLX: soft(28, 8.0, 0.04),
    rLLX: soft(28, 8.0, 0.04),
  };
}

export class BodyMotionEngine {
  private s: JointSprings;
  private profile: BodyProportionProfile = { ...DEFAULT_BODY_PROFILE };
  private activeGesture: ActiveGesture = { type: "none", startedAt: 0, duration: 0 };
  private saccadeTimer = 0.8;
  private saccadeX = 0;
  private saccadeY = 0;
  private listenNodPhase = 0;
  private listenNodActive = false;
  private lastUserEnergy = 0;
  private gestureEnergy = 0;
  private prevEmotion: Emotion = "neutral";
  private handSideBias = 1; // smoothly swaps which hand leads speaking gestures
  private handSwapTimer = 3.5;
  private activeDirective: {
    posture: BodyPosture;
    gaze: GazeDirection;
    bodyYawRad: number;
    headPitchRad: number;
    energy: number;
    startedAt: number;
    duration: number;
  } | null = null;
  private autoIdleTimer = 6.5;
  private autoIdlePosture: BodyPosture = "neutral";
  private autoIdleGaze: GazeDirection = "camera";
  private autoIdleStep = 0;

  constructor(profile?: Partial<BodyProportionProfile>) {
    if (profile) {
      this.profile = {
        heightScale: Math.max(0.35, Math.min(1.5, profile.heightScale ?? 1.0)),
        isChibi: Boolean(profile.isChibi),
      };
    }
    this.s = createInitialJointSprings(this.profile.isChibi);
  }

  setProfile(profile: Partial<BodyProportionProfile>): void {
    this.profile = {
      heightScale: Math.max(0.35, Math.min(1.5, profile.heightScale ?? this.profile.heightScale)),
      isChibi: profile.isChibi ?? this.profile.isChibi,
    };
  }

  resetPose(profile?: Partial<BodyProportionProfile>): void {
    if (profile) {
      this.setProfile(profile);
    }
    this.s = createInitialJointSprings(this.profile.isChibi);
    this.activeGesture = { type: "none", startedAt: 0, duration: 0 };
    this.activeDirective = null;
    this.autoIdlePosture = "neutral";
    this.autoIdleGaze = "camera";
    this.autoIdleTimer = 6.5;
    this.listenNodActive = false;
    this.listenNodPhase = 0;
    this.gestureEnergy = 0;
    this.prevEmotion = "neutral";
  }

  setBodyDirective(directive: BodyControlDirective, elapsed: number): void {
    const clean = normalizeBodyDirective(directive);
    const posture = clean.posture ?? this.activeDirective?.posture ?? "neutral";
    const gaze = clean.gaze ?? this.activeDirective?.gaze ?? "camera";
    const bodyYawRad = ((clean.bodyYawDeg ?? 0) * Math.PI) / 180;
    const headPitchRad = ((clean.headPitchDeg ?? 0) * Math.PI) / 180;
    const energy = clean.energy ?? 0.8;
    const duration = clean.durationSec ?? 8;

    this.activeDirective = {
      posture,
      gaze,
      bodyYawRad,
      headPitchRad,
      energy,
      startedAt: elapsed,
      duration,
    };

    if (clean.gesture && clean.gesture !== "none") {
      const gestureDur =
        clean.gesture === "wave" || clean.gesture === "stretch"
          ? 2.8
          : clean.gesture === "cross_arms"
            ? Math.min(duration, 6.0)
            : clean.gesture === "bow"
              ? 2.4
              : 2.2;
      this.triggerGesture(clean.gesture, elapsed, gestureDur);
    }
  }

  clearBodyDirective(): void {
    this.activeDirective = null;
  }

  triggerGesture(type: GestureType, elapsed: number, duration = 2.4): void {
    if (type === "none") return;
    this.activeGesture = { type, startedAt: elapsed, duration: Math.max(0.8, duration) };
    if (type === "nod") {
      impulseSpring(this.s.headX, this.profile.isChibi ? 1.15 : 1.35);
    }
    if (type === "shake_head") {
      impulseSpring(this.s.headY, this.profile.isChibi ? 1.1 : 1.4);
    }
    if (type === "bow") {
      impulseSpring(this.s.spineX, 0.55);
      impulseSpring(this.s.headX, 0.45);
    }
    if (type === "cheer") {
      impulseSpring(this.s.hipsShiftY, 0.14 * this.profile.heightScale);
      impulseSpring(this.s.chestX, -0.45);
      impulseSpring(this.s.lULX, -0.25);
      impulseSpring(this.s.rULX, -0.25);
      impulseSpring(this.s.lLLX, 0.45);
      impulseSpring(this.s.rLLX, 0.45);
    }
  }

  private getEmotionBaseline(emotion: Emotion, intensity: number) {
    const k = clamp01(intensity);
    switch (emotion) {
      case "happy":
        return {
          spineX: -0.03 * k,
          chestX: -0.04 * k,
          headX: -0.05 * k,
          headZ: 0.065 * k,
          shoulderLift: 0.03 * k,
          armOpen: 0.08 * k,
          armForward: -0.08 * k,
          elbowBend: 0.16 * k,
          breathRate: 1.55,
          breathAmp: 1.25,
        };
      case "sad":
        return {
          spineX: 0.075 * k,
          chestX: 0.07 * k,
          headX: 0.16 * k,
          headZ: -0.055 * k,
          shoulderLift: -0.065 * k,
          armOpen: -0.09 * k,
          armForward: 0.08 * k,
          elbowBend: 0.1 * k,
          breathRate: 0.92,
          breathAmp: 1.45,
        };
      case "angry":
        return {
          spineX: 0.04 * k,
          chestX: 0.03 * k,
          headX: 0.055 * k,
          headZ: -0.02 * k,
          shoulderLift: 0.05 * k,
          armOpen: 0.06 * k,
          armForward: -0.05 * k,
          elbowBend: 0.24 * k,
          breathRate: 1.75,
          breathAmp: 1.3,
        };
      case "surprised":
        return {
          spineX: -0.055 * k,
          chestX: -0.05 * k,
          headX: -0.09 * k,
          headZ: 0.025 * k,
          shoulderLift: 0.075 * k,
          armOpen: 0.07 * k,
          armForward: -0.18 * k,
          elbowBend: 0.28 * k,
          breathRate: 1.85,
          breathAmp: 1.2,
        };
      case "relaxed":
        return {
          spineX: -0.01 * k,
          chestX: -0.02 * k,
          headX: -0.015 * k,
          headZ: 0.05 * k,
          shoulderLift: -0.025 * k,
          armOpen: 0.04 * k,
          armForward: -0.03 * k,
          elbowBend: 0.08 * k,
          breathRate: 1.05,
          breathAmp: 1.15,
        };
      default:
        return {
          spineX: 0,
          chestX: 0,
          headX: 0,
          headZ: 0,
          shoulderLift: 0,
          armOpen: 0,
          armForward: 0,
          elbowBend: 0,
          breathRate: 1.25,
          breathAmp: 1.0,
        };
    }
  }

  step(input: MotionInput): BodyPose {
    const {
      elapsed: t,
      dt,
      emotion,
      emotionIntensity,
      conversationalState,
      voiceEnergy,
      voiceCentroid,
      syllableAccent,
      userMicLevel,
      pointerX,
      pointerY,
      isSearching = false,
    } = input;

    const hScale = this.profile.heightScale;
    const isChibi = this.profile.isChibi;
    const torsoDamp = isChibi ? 0.88 : 1.0;
    const headDamp = isChibi ? 0.84 : 1.0;
    const armDownZ = isChibi ? 1.06 : 1.22;
    const chibiElbowOut = isChibi ? 0.14 : 0;

    // Trigger natural physical impulse when emotion shifts sharply.
    if (emotion !== this.prevEmotion) {
      if (emotion === "surprised") {
        impulseSpring(this.s.chestX, -0.75 * torsoDamp);
        impulseSpring(this.s.lShZ, -0.5);
        impulseSpring(this.s.rShZ, 0.5);
      } else if (emotion === "happy") {
        impulseSpring(this.s.hipsShiftY, 0.08 * hScale);
        impulseSpring(this.s.headZ, 0.45 * headDamp);
      } else if (emotion === "sad") {
        impulseSpring(this.s.headX, 0.4 * headDamp);
      }
      this.prevEmotion = emotion;
    }

    const base = this.getEmotionBaseline(emotion, emotionIntensity);

    // Non-repeating organic breathing (blend primary ribcage cycle + slow depth variance).
    const breathMod = 0.85 + 0.3 * fbm1D(t * 0.14, 3);
    const breath = Math.sin(t * base.breathRate) * base.breathAmp * breathMod;
    const breathDelta = Math.cos(t * base.breathRate) * base.breathAmp * breathMod;

    // Natural smooth posture drift (never a stiff pendulum!).
    const driftX = fbm1D(t * 0.24, 1);
    const driftY = fbm1D(t * 0.19, 2);
    const driftZ = fbm1D(t * 0.16, 4);
    const microHeadX = fbm1D(t * 0.65, 7);
    const microHeadY = fbm1D(t * 0.52, 8);
    const microHeadZ = fbm1D(t * 0.44, 9);

    // Smoothly track active speaking energy for conversational gesturing.
    const speakingTarget = conversationalState === "speaking" ? clamp01(voiceEnergy * 1.35 + 0.25) : 0;
    this.gestureEnergy += (speakingTarget - this.gestureEnergy) * (1 - Math.exp(-4.5 * dt));

    // Swap dominant gesturing hand organically every 3–6s while speaking.
    if (conversationalState === "speaking") {
      this.handSwapTimer -= dt;
      if (this.handSwapTimer <= 0) {
        this.handSideBias = Math.random() > 0.45 ? -this.handSideBias : this.handSideBias;
        this.handSwapTimer = 2.8 + Math.random() * 3.4;
      }
    }

    // Attentive listening nod impulse when user speaks phrases.
    if (conversationalState === "listening") {
      if (userMicLevel > 0.18 && this.lastUserEnergy <= 0.18 && !this.listenNodActive) {
        if (Math.sin(t * 1.9) > -0.2) {
          this.listenNodActive = true;
          this.listenNodPhase = 0;
        }
      }
    }
    this.lastUserEnergy = userMicLevel;
    let listenNodX = 0;
    if (this.listenNodActive) {
      this.listenNodPhase += dt * 3.4;
      if (this.listenNodPhase >= Math.PI * 2) {
        this.listenNodActive = false;
        this.listenNodPhase = 0;
      } else {
        listenNodX = Math.sin(this.listenNodPhase) * 0.085 * headDamp;
      }
    }

    // Natural eye micro-saccades (tiny darting glances, plus brief thoughtful glance when thinking).
    this.saccadeTimer -= dt;
    if (this.saccadeTimer <= 0) {
      if (conversationalState === "thinking") {
        this.saccadeX = 0.28 + (Math.random() - 0.5) * 0.15;
        this.saccadeY = 0.18 + (Math.random() - 0.5) * 0.1;
        this.saccadeTimer = 0.9 + Math.random() * 1.1;
      } else if (conversationalState === "speaking") {
        // Engage viewer's eyes, tiny saccades left/right around center.
        this.saccadeX = (Math.random() - 0.5) * 0.14;
        this.saccadeY = (Math.random() - 0.5) * 0.08;
        this.saccadeTimer = 0.65 + Math.random() * 1.4;
      } else {
        this.saccadeX = (Math.random() - 0.5) * 0.18;
        this.saccadeY = (Math.random() - 0.5) * 0.1;
        this.saccadeTimer = 1.1 + Math.random() * 2.2;
      }
    }

    // Autonomous subtle posture & gaze agency while idle so Red Queen feels self-directed even in silence.
    let directiveEnv = 0;
    let effectivePosture: BodyPosture = "neutral";
    let effectiveGaze: GazeDirection = "camera";
    let dirYawRad = 0;
    let dirHeadPitchRad = 0;
    let dirEnergy = 0.75;

    if (this.activeDirective) {
      const elapsedDir = t - this.activeDirective.startedAt;
      if (elapsedDir >= this.activeDirective.duration) {
        this.activeDirective = null;
      } else {
        const remaining = this.activeDirective.duration - elapsedDir;
        const fadeIn = Math.min(1, elapsedDir / 0.55);
        const fadeOut = remaining < 1.2 ? Math.max(0, remaining / 1.2) : 1;
        directiveEnv = Math.sin(fadeIn * (Math.PI / 2)) * fadeOut;
        effectivePosture = this.activeDirective.posture;
        effectiveGaze = this.activeDirective.gaze;
        dirYawRad = this.activeDirective.bodyYawRad * directiveEnv;
        dirHeadPitchRad = this.activeDirective.headPitchRad * directiveEnv;
        dirEnergy = this.activeDirective.energy;
      }
    } else if (conversationalState === "idle") {
      this.autoIdleTimer -= dt;
      if (this.autoIdleTimer <= 0) {
        const idlePool: Array<{ p: BodyPosture; g: GazeDirection; dur: number }> = [
          { p: "relaxed", g: "camera", dur: 7.5 },
          { p: "neutral", g: "camera", dur: 6.2 },
          { p: "turn_left", g: "camera", dur: 6.8 },
          { p: "lean_forward", g: "camera", dur: 5.5 },
          { p: "turn_right", g: "left", dur: 4.5 },
          { p: "dominant", g: "camera", dur: 6.4 },
        ];
        const pick = idlePool[this.autoIdleStep % idlePool.length];
        this.autoIdleStep++;
        this.autoIdlePosture = pick.p;
        this.autoIdleGaze = pick.g;
        this.autoIdleTimer = pick.dur;
      }
      effectivePosture = this.autoIdlePosture;
      effectiveGaze = this.autoIdleGaze;
      directiveEnv = 0.55;
    }

    let pSpineX = 0;
    let pSpineY = 0;
    let pChestX = 0;
    let pHipsY = 0;
    let pHipsX = 0;
    let pHeadX = 0;
    let pHeadY = 0;
    let pHeadZ = 0;
    let pShLift = 0;
    let pArmOpen = 0;
    let pArmFwd = 0;
    let pElbow = 0;

    switch (effectivePosture) {
      case "relaxed":
        pSpineX = -0.02;
        pHipsX = 0.015;
        pHipsY = 0.06;
        pHeadZ = 0.04;
        pShLift = -0.03;
        pArmOpen = 0.04;
        break;
      case "alert":
        pSpineX = -0.04;
        pChestX = -0.05;
        pHeadX = -0.04;
        pShLift = 0.025;
        break;
      case "lean_forward":
        pSpineX = 0.11;
        pChestX = 0.07;
        pHeadX = -0.09;
        pArmFwd = -0.1;
        break;
      case "lean_back":
        pSpineX = -0.09;
        pChestX = -0.06;
        pHeadX = 0.05;
        pShLift = -0.02;
        break;
      case "dominant":
        pSpineX = -0.05;
        pChestX = -0.07;
        pHeadX = -0.08;
        pHipsY = -0.08;
        pArmOpen = 0.11;
        pElbow = 0.22;
        break;
      case "shy":
        pSpineX = 0.05;
        pHipsY = 0.12;
        pHeadX = 0.1;
        pHeadZ = -0.07;
        pShLift = 0.045;
        pArmOpen = -0.06;
        pElbow = 0.2;
        break;
      case "turn_left":
        pHipsY = 0.16;
        pSpineY = 0.14;
        pHeadY = -0.18; // keeps eye contact cleanly with The Creator
        break;
      case "turn_right":
        pHipsY = -0.16;
        pSpineY = -0.14;
        pHeadY = 0.18;
        break;
      default:
        break;
    }

    let gazeTargetX = this.saccadeX;
    let gazeTargetY = this.saccadeY;
    switch (effectiveGaze) {
      case "left":
        gazeTargetX = -0.58;
        pHeadY -= 0.18;
        break;
      case "right":
        gazeTargetX = 0.58;
        pHeadY += 0.18;
        break;
      case "up":
        gazeTargetY = 0.42;
        pHeadX -= 0.12;
        break;
      case "down":
        gazeTargetY = -0.38;
        pHeadX += 0.14;
        break;
      case "away":
        gazeTargetX = 0.65;
        gazeTargetY = 0.12;
        pHeadY += 0.26;
        pHeadZ -= 0.04;
        break;
      default:
        break;
    }

    // Conversational state posture offsets.
    const isListening = conversationalState === "listening";
    const isThinking = conversationalState === "thinking";
    const searchLeanX = isSearching ? 0.035 : 0;
    const searchYawY = isSearching ? -0.24 : 0; // Turn toward screen-left holographic system HUD
    const searchTiltZ = isSearching ? 0.055 : 0;
    const searchScanSweep = isSearching ? Math.sin(t * 2.15) * 0.14 : 0;
    const searchScanY = isSearching ? Math.cos(t * 1.1) * 0.06 : 0;

    if (isSearching) {
      gazeTargetX = -0.58 + searchScanSweep;
      gazeTargetY = -0.06 + searchScanY;
    }

    const stateLeanX = isListening ? 0.045 : isThinking ? -0.025 : isSearching ? searchLeanX : this.gestureEnergy * 0.022;
    const stateTiltZ = isListening ? 0.065 : isSearching ? searchTiltZ : isThinking ? -0.075 : 0;
    const stateYawY = isSearching ? searchYawY : isThinking ? 0.12 : 0;

    // Head prosody accent driven by REAL voice syllable emphasis!
    const speakNod = this.gestureEnergy * (Math.sin(t * 4.4) * 0.028 + syllableAccent * 0.065) * headDamp;
    const speakTilt = this.gestureEnergy * (fbm1D(t * 1.35, 19) * 0.07 + (voiceCentroid - 0.45) * 0.05) * headDamp;

    // Subtle organic hips/torso weight shift scaled strictly by character height + body directive.
    const hipsRotYT = (driftY * 0.045 + this.gestureEnergy * fbm1D(t * 0.85, 22) * 0.035 + pHipsY * directiveEnv + dirYawRad * 0.4) * torsoDamp;
    const hipsRotZT = driftZ * 0.026 * torsoDamp;
    const hipsShiftXT = (driftZ * 0.018 + pHipsX * directiveEnv) * hScale;
    const hipsShiftYT =
      (breath * 0.004 + (emotion === "happy" ? Math.abs(Math.sin(t * 2.8)) * 0.006 * this.gestureEnergy : 0)) * hScale;

    const spineXT = (base.spineX + stateLeanX * 0.55 + breath * 0.016 + driftX * 0.02 + pSpineX * directiveEnv) * torsoDamp;
    const spineYT = (driftY * 0.055 + stateYawY * 0.35 + pSpineY * directiveEnv + dirYawRad * 0.35) * torsoDamp;
    const spineZT = (driftZ * 0.028 + stateTiltZ * 0.25) * torsoDamp;

    const chestXT = (base.chestX + stateLeanX * 0.45 + breath * 0.022 - syllableAccent * 0.025 + pChestX * directiveEnv) * torsoDamp;
    const chestYT = (driftY * 0.045 + stateYawY * 0.3 + this.gestureEnergy * fbm1D(t * 0.9, 25) * 0.038 + dirYawRad * 0.25) * torsoDamp;
    const chestZT = (driftZ * 0.022 + stateTiltZ * 0.3) * torsoDamp;

    // Head & neck blend emotion + pointer gaze + organic micro-motion + live voice prosody + autonomous body directive.
    const headPitchT =
      (base.headX -
        pointerY * 0.06 +
        microHeadX * 0.032 +
        (isThinking ? -0.06 : 0) +
        pHeadX * directiveEnv +
        dirHeadPitchRad) *
        headDamp +
      speakNod +
      listenNodX;
    const headYawT =
      (pointerX * 0.14 +
        microHeadY * 0.045 +
        stateYawY * 0.7 +
        pHeadY * directiveEnv +
        this.gestureEnergy * fbm1D(t * 0.8, 31) * 0.055) *
      headDamp;
    const headRollT =
      (base.headZ +
        microHeadZ * 0.038 +
        stateTiltZ * 0.6 +
        pHeadZ * directiveEnv +
        (isListening ? 0.03 * driftZ : 0)) *
        headDamp +
      speakTilt;

    // Shoulders rise subtly on inhale and speaking accent pulses.
    const shBreathLift = Math.max(0, breathDelta) * 0.015 + syllableAccent * 0.028 + pShLift * directiveEnv;
    let lShZT = -(base.shoulderLift + shBreathLift + Math.max(0, fbm1D(t * 0.35, 13)) * 0.012);
    let rShZT = base.shoulderLift + shBreathLift + Math.max(0, fbm1D(t * 0.35, 14)) * 0.012;

    // Base relaxed hanging arms (leftUpperArm.z = +armDownZ, rightUpperArm.z = -armDownZ in VRM 0.x convention).
    let lUAXT = 0.05 + base.armForward + pArmFwd * directiveEnv + driftX * 0.04;
    let lUAYT = 0.05 + driftY * 0.03;
    let lUAZT = armDownZ - base.armOpen - pArmOpen * directiveEnv - breath * 0.024 - fbm1D(t * 0.42, 41) * 0.02;

    let rUAXT = 0.05 + base.armForward + pArmFwd * directiveEnv - driftX * 0.035;
    let rUAYT = -0.05 + driftY * 0.03;
    let rUAZT = -armDownZ + base.armOpen + pArmOpen * directiveEnv + breath * 0.024 + fbm1D(t * 0.45, 42) * 0.02;

    let lLAXT = 0.05 - (base.elbowBend + pElbow * directiveEnv) * 0.3;
    let lLAYT = 0.16 + chibiElbowOut * 0.4 + (base.elbowBend + pElbow * directiveEnv) * 0.45;
    let lLAZT = 0.09 + (base.elbowBend + pElbow * directiveEnv) * 0.12;

    let rLAXT = 0.05 - (base.elbowBend + pElbow * directiveEnv) * 0.3;
    let rLAYT = -0.16 - chibiElbowOut * 0.4 - (base.elbowBend + pElbow * directiveEnv) * 0.45;
    let rLAZT = -0.09 - (base.elbowBend + pElbow * directiveEnv) * 0.12;

    let lHXT = driftX * 0.05;
    let lHYT = 0;
    let lHZT = 0.06 + breath * 0.02;
    let rHXT = -driftX * 0.05;
    let rHYT = 0;
    let rHZT = -0.06 - breath * 0.02;

    // Subtle natural lower-body weight-shift & soft knee ease so full-body stances never look rigid.
    const weightShift = driftZ * 0.022 * torsoDamp + pHipsX * directiveEnv * 0.45;
    const softKneeFlex =
      0.035 +
      Math.max(0, breath) * 0.008 +
      (isListening ? 0.022 : 0) +
      this.gestureEnergy * 0.015;
    let lULXT = -softKneeFlex * 0.55 - weightShift * 0.35;
    let lULYT = 0.025 + driftY * 0.018;
    let lULZT = 0.025 + chibiElbowOut * 0.15 - hipsRotZT * 0.72;
    let rULXT = -softKneeFlex * 0.55 + weightShift * 0.35;
    let rULYT = -0.025 + driftY * 0.018;
    let rULZT = -0.025 - chibiElbowOut * 0.15 - hipsRotZT * 0.72;
    let lLLXT = softKneeFlex + Math.max(0, weightShift * 0.6);
    let rLLXT = softKneeFlex + Math.max(0, -weightShift * 0.6);

    // Organic co-speech conversational gestures driven directly by Red Queen's real voice loudness!
    if (this.gestureEnergy > 0.06) {
      const g = this.gestureEnergy * dirEnergy;
      const pulseL = 0.5 + 0.5 * fbm1D(t * 1.45, 51, 3);
      const pulseR = 0.5 + 0.5 * fbm1D(t * 1.38, 61, 3);
      const accent = syllableAccent * 0.16;

      const rightWeight = this.handSideBias > 0 ? 1.0 : 0.42;
      const leftWeight = this.handSideBias < 0 ? 1.0 : 0.42;
      const chibiSweep = isChibi ? 0.85 : 1.0;

      // Clearer shoulder-to-elbow arc so puffy sleeves, Genshin long cuffs, & chibi hands read gracefully without clipping.
      rUAXT -= g * (0.34 + pulseR * 0.22 + accent) * rightWeight * chibiSweep;
      rUAZT += g * (0.24 + pulseR * 0.14 + chibiElbowOut * 0.35) * rightWeight;
      rLAYT -= g * (0.36 + pulseR * 0.28 + accent * 0.8) * rightWeight * chibiSweep;
      rLAXT -= g * (0.14 + pulseR * 0.16) * rightWeight;
      rHXT += g * fbm1D(t * 2.4, 71) * 0.16 * rightWeight;
      rHZT -= g * (0.08 + pulseR * 0.12) * rightWeight;

      lUAXT -= g * (0.3 + pulseL * 0.2 + accent) * leftWeight * chibiSweep;
      lUAZT -= g * (0.22 + pulseL * 0.12 + chibiElbowOut * 0.35) * leftWeight;
      lLAYT += g * (0.34 + pulseL * 0.26 + accent * 0.8) * leftWeight * chibiSweep;
      lLAXT -= g * (0.14 + pulseL * 0.16) * leftWeight;
      lHXT += g * fbm1D(t * 2.3, 72) * 0.16 * leftWeight;
      lHZT += g * (0.08 + pulseL * 0.12) * leftWeight;
    }

    // Subtle thoughtful pose while thinking (one hand gracefully lifted out & angled up near chest/chin).
    if (isThinking && !isSearching) {
      rUAXT -= isChibi ? 0.46 : 0.52;
      rUAZT += isChibi ? 0.34 : 0.28;
      rLAYT -= isChibi ? 0.58 : 0.72;
      rLAXT -= isChibi ? 0.28 : 0.34;
      rHZT -= 0.14;
    }

    // Active web-search holographic panel inspection pose:
    // Character angles slightly left and raises right hand toward the floating left-side search HUD,
    // making gentle scanning/scrolling wrist motions while eyes track the readout.
    if (isSearching) {
      const scanWave = Math.sin(t * 2.8) * 0.08;
      const tapWave = Math.sin(t * 4.2) * 0.05;
      rUAXT -= (isChibi ? 0.72 : 0.84) + scanWave * 0.4;
      rUAYT -= 0.16;
      rUAZT += isChibi ? 0.38 : 0.28;
      rLAYT -= isChibi ? 0.48 : 0.62;
      rLAXT -= (isChibi ? 0.32 : 0.38) + tapWave;
      rHXT += scanWave * 1.1;
      rHZT -= 0.18 + tapWave * 0.6;
      lUAZT -= 0.08;
      lLAYT += 0.14;
    }

    // Active discrete expressive gesture envelope (triggered by Gemini Live tool call or emotion!).
    if (this.activeGesture.type !== "none") {
      const elapsedG = t - this.activeGesture.startedAt;
      const p = elapsedG / this.activeGesture.duration;
      if (p >= 1) {
        this.activeGesture.type = "none";
      } else {
        // Smooth bell envelope: fast graceful ease-in (0..0.2), hold/express (0.2..0.75), soft release (0.75..1)
        const env =
          p < 0.2
            ? Math.sin((p / 0.2) * (Math.PI / 2))
            : p > 0.75
              ? Math.cos(((p - 0.75) / 0.25) * (Math.PI / 2))
              : 1.0;

        switch (this.activeGesture.type) {
          case "wave": {
            const wag = Math.sin(elapsedG * 9.0) * 0.24;
            rUAXT = -0.14 * env + rUAXT * (1 - env);
            rUAYT = (0.42 + chibiElbowOut * 0.4) * env + rUAYT * (1 - env);
            rUAZT = (-0.28 + wag * 0.16 + chibiElbowOut * 0.5) * env + rUAZT * (1 - env);
            rLAYT = (isChibi ? 0.76 : 0.92) * env + rLAYT * (1 - env);
            rLAZT = (0.58 + wag * 0.42) * env + rLAZT * (1 - env);
            rHZT = wag * 0.45 * env;
            break;
          }
          case "nod": {
            const nodWave = Math.sin(elapsedG * 6.5) * env * 0.16 * headDamp;
            const headMod = Math.max(-0.08, nodWave);
            rUAXT -= 0.08 * env;
            this.s.headX.vel += headMod * 0.45 * dt * 20;
            break;
          }
          case "tilt": {
            this.s.headZ.vel += 0.2 * headDamp * env * dt * 10;
            lShZT -= 0.04 * env;
            break;
          }
          case "shrug": {
            lShZT -= 0.14 * env;
            rShZT += 0.14 * env;
            lUAZT -= 0.26 * env;
            rUAZT += 0.26 * env;
            lLAYT += 0.48 * env;
            rLAYT -= 0.48 * env;
            break;
          }
          case "think": {
            rUAXT -= (isChibi ? 0.46 : 0.56) * env;
            rUAZT += (isChibi ? 0.36 : 0.3) * env;
            rLAYT -= (isChibi ? 0.62 : 0.78) * env;
            rLAXT -= (isChibi ? 0.28 : 0.36) * env;
            break;
          }
          case "cheer": {
            const bounce = Math.sin(elapsedG * 7.5) * 0.1 * env;
            lUAZT -= (isChibi ? 0.46 : 0.52) * env;
            rUAZT += (isChibi ? 0.46 : 0.52) * env;
            lUAXT -= (0.42 + bounce) * env;
            rUAXT -= (0.42 - bounce) * env;
            lLAYT += 0.65 * env;
            rLAYT -= 0.65 * env;
            lULXT -= 0.04 * env;
            rULXT -= 0.04 * env;
            lLLXT += 0.08 * env;
            rLLXT += 0.08 * env;
            break;
          }
          case "comfort": {
            lUAXT -= 0.34 * env;
            rUAXT -= 0.34 * env;
            lLAYT += 0.5 * env;
            rLAYT -= 0.5 * env;
            lShZT += 0.03 * env;
            rShZT -= 0.03 * env;
            break;
          }
          case "lean_in": {
            lUAXT -= 0.22 * env;
            rUAXT -= 0.22 * env;
            this.s.spineX.vel += 0.25 * torsoDamp * env * dt * 8;
            break;
          }
          case "shake_head": {
            const shake = Math.sin(elapsedG * 10.5) * 0.22 * headDamp * env;
            this.s.headY.vel += shake * dt * 28;
            break;
          }
          case "bow": {
            lUAXT -= 0.18 * env;
            rUAXT -= 0.18 * env;
            lLAYT += 0.28 * env;
            rLAYT -= 0.28 * env;
            this.s.spineX.vel += 0.42 * torsoDamp * env * dt * 10;
            this.s.headX.vel += 0.36 * headDamp * env * dt * 10;
            break;
          }
          case "stretch": {
            lUAZT -= (isChibi ? 0.55 : 0.72) * env;
            rUAZT += (isChibi ? 0.55 : 0.72) * env;
            lUAXT -= 0.46 * env;
            rUAXT -= 0.46 * env;
            lLAYT += 0.3 * env;
            rLAYT -= 0.3 * env;
            this.s.chestX.vel -= 0.28 * torsoDamp * env * dt * 8;
            break;
          }
          case "beckon": {
            const curl = Math.sin(elapsedG * 7.2) * 0.18;
            rUAXT = -0.38 * env + rUAXT * (1 - env);
            rUAZT = (-0.52 + chibiElbowOut * 0.35) * env + rUAZT * (1 - env);
            rLAYT = (isChibi ? 0.58 : 0.72) * env + rLAYT * (1 - env);
            rLAXT = (-0.34 + curl) * env + rLAXT * (1 - env);
            rHXT = curl * 0.55 * env;
            break;
          }
          case "cross_arms": {
            lUAXT -= 0.36 * env;
            rUAXT -= 0.38 * env;
            lUAZT -= (0.28 + chibiElbowOut * 0.25) * env;
            rUAZT += (0.28 + chibiElbowOut * 0.25) * env;
            lLAYT += (isChibi ? 0.72 : 0.92) * env;
            rLAYT -= (isChibi ? 0.72 : 0.92) * env;
            lLAXT -= 0.14 * env;
            rLAXT -= 0.18 * env;
            break;
          }
          default:
            break;
        }
      }
    }

    const s = this.s;
    return {
      hipsRotY: stepSpring(s.hipsRotY, hipsRotYT, dt),
      hipsRotZ: stepSpring(s.hipsRotZ, hipsRotZT, dt),
      hipsShiftX: stepSpring(s.hipsShiftX, hipsShiftXT, dt),
      hipsShiftY: stepSpring(s.hipsShiftY, hipsShiftYT, dt),
      spine: {
        x: stepSpring(s.spineX, spineXT, dt),
        y: stepSpring(s.spineY, spineYT, dt),
        z: stepSpring(s.spineZ, spineZT, dt),
      },
      chest: {
        x: stepSpring(s.chestX, chestXT, dt),
        y: stepSpring(s.chestY, chestYT, dt),
        z: stepSpring(s.chestZ, chestZT, dt),
      },
      neck: {
        x: stepSpring(s.neckX, headPitchT * 0.36, dt),
        y: stepSpring(s.neckY, headYawT * 0.4, dt),
        z: stepSpring(s.neckZ, headRollT * 0.32, dt),
      },
      head: {
        x: stepSpring(s.headX, headPitchT * 0.64, dt),
        y: stepSpring(s.headY, headYawT * 0.6, dt),
        z: stepSpring(s.headZ, headRollT * 0.68, dt),
      },
      leftShoulderZ: stepSpring(s.lShZ, lShZT, dt),
      rightShoulderZ: stepSpring(s.rShZ, rShZT, dt),
      leftUpperArm: {
        x: stepSpring(s.lUAX, lUAXT, dt),
        y: stepSpring(s.lUAY, lUAYT, dt),
        z: stepSpring(s.lUAZ, lUAZT, dt),
      },
      rightUpperArm: {
        x: stepSpring(s.rUAX, rUAXT, dt),
        y: stepSpring(s.rUAY, rUAYT, dt),
        z: stepSpring(s.rUAZ, rUAZT, dt),
      },
      leftLowerArm: {
        x: stepSpring(s.lLAX, lLAXT, dt),
        y: stepSpring(s.lLAY, lLAYT, dt),
        z: stepSpring(s.lLAZ, lLAZT, dt),
      },
      rightLowerArm: {
        x: stepSpring(s.rLAX, rLAXT, dt),
        y: stepSpring(s.rLAY, rLAYT, dt),
        z: stepSpring(s.rLAZ, rLAZT, dt),
      },
      leftHand: {
        x: stepSpring(s.lHX, lHXT, dt),
        y: stepSpring(s.lHY, lHYT, dt),
        z: stepSpring(s.lHZ, lHZT, dt),
      },
      rightHand: {
        x: stepSpring(s.rHX, rHXT, dt),
        y: stepSpring(s.rHY, rHYT, dt),
        z: stepSpring(s.rHZ, rHZT, dt),
      },
      leftUpperLeg: {
        x: stepSpring(s.lULX, lULXT, dt),
        y: stepSpring(s.lULY, lULYT, dt),
        z: stepSpring(s.lULZ, lULZT, dt),
      },
      rightUpperLeg: {
        x: stepSpring(s.rULX, rULXT, dt),
        y: stepSpring(s.rULY, rULYT, dt),
        z: stepSpring(s.rULZ, rULZT, dt),
      },
      leftLowerLeg: {
        x: stepSpring(s.lLLX, lLLXT, dt),
        y: 0,
        z: 0,
      },
      rightLowerLeg: {
        x: stepSpring(s.rLLX, rLLXT, dt),
        y: 0,
        z: 0,
      },
      eyeSaccadeX: gazeTargetX,
      eyeSaccadeY: gazeTargetY,
      activePosture: effectivePosture,
      activeGaze: isSearching ? "left" : effectiveGaze,
    };
  }
}
