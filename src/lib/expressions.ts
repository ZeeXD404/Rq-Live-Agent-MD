export type Emotion =
  | "neutral"
  | "happy"
  | "sad"
  | "angry"
  | "surprised"
  | "relaxed";

export const EMOTION_LIST: readonly Emotion[] = [
  "neutral",
  "happy",
  "sad",
  "angry",
  "surprised",
  "relaxed",
] as const;

export const EMOTION_LABELS_ID: Record<Emotion, string> = {
  neutral: "Netral",
  happy: "Senyum",
  sad: "Sedih",
  angry: "Tegas",
  surprised: "Kaget",
  relaxed: "Hangat",
};

export interface VisemeWeights {
  aa: number;
  ih: number;
  ou: number;
  ee: number;
  oh: number;
}

export interface ExpressionWeights {
  happy: number;
  sad: number;
  angry: number;
  surprised: number;
  relaxed: number;
  blink: number;
  aa: number;
  ih: number;
  ou: number;
  ee: number;
  oh: number;
}

export interface HeadPoseTarget {
  pitch: number; // X rotation (rad)
  yaw: number;   // Y rotation (rad)
  roll: number;  // Z rotation (rad)
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function damp(current: number, target: number, lambda: number, dt: number): number {
  if (dt <= 0) return current;
  return target + (current - target) * Math.exp(-lambda * dt);
}

/**
 * Computes natural asymmetric blink weight (fast close, slightly softer open).
 * `timer` counts up from 0; when it reaches `nextInterval`, a blink plays for ~0.18s.
 */
export interface BlinkState {
  elapsed: number;
  nextInterval: number;
  blinking: boolean;
  blinkPhase: number;
  weight: number;
}

export function createBlinkState(initialInterval = 3.2): BlinkState {
  return {
    elapsed: 0,
    nextInterval: initialInterval,
    blinking: false,
    blinkPhase: 0,
    weight: 0,
  };
}

export function stepBlinkState(
  state: BlinkState,
  dt: number,
  randomFn: () => number = Math.random,
): BlinkState {
  const safeDt = Math.max(0, Math.min(dt, 0.1));
  if (state.blinking) {
    const duration = 0.18;
    const nextPhase = state.blinkPhase + safeDt / duration;
    if (nextPhase >= 1) {
      return {
        elapsed: 0,
        nextInterval: 2.2 + randomFn() * 3.8,
        blinking: false,
        blinkPhase: 0,
        weight: 0,
      };
    }
    // Fast close (0..0.38), softer open (0.38..1)
    const w = nextPhase < 0.38
      ? Math.sin((nextPhase / 0.38) * (Math.PI / 2))
      : Math.cos(((nextPhase - 0.38) / 0.62) * (Math.PI / 2));
    return { ...state, blinkPhase: nextPhase, weight: clamp01(w) };
  }

  const nextElapsed = state.elapsed + safeDt;
  if (nextElapsed >= state.nextInterval) {
    return {
      elapsed: 0,
      nextInterval: state.nextInterval,
      blinking: true,
      blinkPhase: 0,
      weight: 0,
    };
  }

  return { ...state, elapsed: nextElapsed, weight: 0 };
}

/**
 * Subtle emotional posture offset for the head & neck so emotions read through
 * both face and body language (e.g. slight head tilt on happy/relaxed, lower chin on sad).
 */
export function getEmotionHeadPose(emotion: Emotion, intensity: number): HeadPoseTarget {
  const s = clamp01(intensity);
  switch (emotion) {
    case "happy":
      return { pitch: -0.04 * s, yaw: 0.02 * s, roll: 0.07 * s };
    case "sad":
      return { pitch: 0.14 * s, yaw: -0.03 * s, roll: -0.05 * s };
    case "angry":
      return { pitch: 0.06 * s, yaw: 0, roll: -0.02 * s };
    case "surprised":
      return { pitch: -0.08 * s, yaw: 0, roll: 0 };
    case "relaxed":
      return { pitch: -0.02 * s, yaw: 0.04 * s, roll: 0.05 * s };
    default:
      return { pitch: 0, yaw: 0, roll: 0 };
  }
}

export function createZeroExpressionWeights(): ExpressionWeights {
  return {
    happy: 0,
    sad: 0,
    angry: 0,
    surprised: 0,
    relaxed: 0,
    blink: 0,
    aa: 0,
    ih: 0,
    ou: 0,
    ee: 0,
    oh: 0,
  };
}

/**
 * Blends active emotion target, physiological blink, and acoustic lip-sync visemes.
 * Scales emotion mouth deformation down smoothly while vowels are wide open so
 * expressions never clip or deform the anime mouth mesh while speaking.
 */
export function stepExpressionWeights(
  current: ExpressionWeights,
  targetEmotion: Emotion,
  targetIntensity: number,
  blinkWeight: number,
  visemes: VisemeWeights,
  dt: number,
  syllableAccent = 0,
): ExpressionWeights {
  const safeDt = Math.max(0, Math.min(dt, 0.1));
  const intensity = clamp01(targetIntensity);

  // Measure total mouth opening from live audio visemes.
  const mouthOpen = clamp01(
    Math.max(visemes.aa, visemes.oh, visemes.ee * 0.85, visemes.ih * 0.78, visemes.ou * 0.8),
  );
  // Gently soften mouth-shape conflict while speaking so lips stay clear without killing eye smile.
  const emotionSpeechScale = 1 - mouthOpen * 0.24;

  const targetHappy = targetEmotion === "happy" ? intensity * emotionSpeechScale : 0;
  const targetSad = targetEmotion === "sad" ? intensity * emotionSpeechScale : 0;
  const targetAngry = targetEmotion === "angry" ? intensity * emotionSpeechScale : 0;
  // Subtle micro-lift on expressive vocal peaks when not already strongly smiling/sad.
  const prosodyLift =
    targetEmotion === "neutral" || targetEmotion === "happy"
      ? clamp01(syllableAccent * 0.14)
      : 0;
  const targetSurprised =
    targetEmotion === "surprised" ? intensity * 0.92 : prosodyLift;
  const targetRelaxed = targetEmotion === "relaxed" ? intensity * emotionSpeechScale : 0;

  // Suppress automatic blink when eyes are already happily squinting or tightly closed.
  const eyeSmileSuppression = clamp01(1 - (targetHappy * 0.85 + targetRelaxed * 0.45));
  const effectiveBlink = clamp01(blinkWeight * eyeSmileSuppression);

  const emotionLambda = 5.5;
  // Visemes already carry smooth attack/release in lipsync.ts; avoid heavy double-damping!
  const mouthLambda = 42.0;
  const blinkLambda = 35.0;

  return {
    happy: clamp01(damp(current.happy, targetHappy, emotionLambda, safeDt)),
    sad: clamp01(damp(current.sad, targetSad, emotionLambda, safeDt)),
    angry: clamp01(damp(current.angry, targetAngry, emotionLambda, safeDt)),
    surprised: clamp01(damp(current.surprised, targetSurprised, emotionLambda, safeDt)),
    relaxed: clamp01(damp(current.relaxed, targetRelaxed, emotionLambda, safeDt)),
    blink: clamp01(damp(current.blink, effectiveBlink, blinkLambda, safeDt)),
    aa: clamp01(damp(current.aa, clamp01(visemes.aa), mouthLambda, safeDt)),
    ih: clamp01(damp(current.ih, clamp01(visemes.ih), mouthLambda, safeDt)),
    ou: clamp01(damp(current.ou, clamp01(visemes.ou), mouthLambda, safeDt)),
    ee: clamp01(damp(current.ee, clamp01(visemes.ee), mouthLambda, safeDt)),
    oh: clamp01(damp(current.oh, clamp01(visemes.oh), mouthLambda, safeDt)),
  };
}

export function normalizeEmotion(raw: unknown): Emotion {
  if (typeof raw !== "string") return "neutral";
  const lower = raw.toLowerCase().trim();
  if ((EMOTION_LIST as readonly string[]).includes(lower)) {
    return lower as Emotion;
  }
  return "neutral";
}
