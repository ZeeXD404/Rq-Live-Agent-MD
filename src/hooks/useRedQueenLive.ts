import { useCallback, useEffect, useRef, useState } from "react";
import {
  base64ToBytes,
  bytesToBase64,
  calculateRms,
  float32ToPcm16Bytes,
  pcm16BytesToFloat32,
  resampleLinear,
} from "../lib/audioCodec";
import {
  normalizeEmotion,
  type Emotion,
  type VisemeWeights,
} from "../lib/expressions";
import {
  normalizeBodyDirective,
  normalizeGesture,
  type BodyControlDirective,
  type GestureType,
} from "../lib/kinematics";
import type { AlarmItem } from "../lib/alarms";
import { analyzeSpectrumToVisemes, ZERO_VISEMES } from "../lib/lipsync";
import {
  sanitizeCitationUrl,
  sanitizeImageUrl,
  type SearchImage,
  type SearchSource,
} from "../lib/webSearch";

export type AlarmCommand =
  | { action: "set"; time: string; label?: string; repeat?: string }
  | { action: "list" }
  | { action: "delete"; target: string };

export type CameraFramingPreset = "closeup" | "portrait" | "full";

export type { SearchImage, SearchSource };

export interface ActiveSearchState {
  query: string;
  url?: string;
}

export interface SearchResultSnapshot {
  query: string;
  url?: string;
  summary: string;
  sources: SearchSource[];
  images: SearchImage[];
  timestamp: number;
}

export type CallStatus =
  | "connecting"
  | "connected"
  | "disconnected"
  | "ended"
  | "error";

export interface TranscriptMessage {
  id: string;
  role: "user" | "red_queen";
  text: string;
  timestamp: number;
  sources?: SearchSource[];
}

export interface VoiceOption {
  id: string;
  displayName: string;
  description: string;
  languageCode: string;
  accent: string;
  pitch: string;
}

export interface AudioMotionFrame {
  visemes: VisemeWeights;
  energy: number;
  speaking: boolean;
  centroid: number;
  syllableAccent: number;
  micLevel: number;
  isThinking: boolean;
  pendingGesture: { id: number; type: GestureType } | null;
  pendingBodyControl: { id: number; directive: BodyControlDirective } | null;
}

interface RedQueenLiveState {
  status: CallStatus;
  errorMessage: string | null;
  statusDetail: string | null;
  emotion: Emotion;
  emotionIntensity: number;
  speaking: boolean;
  isThinking: boolean;
  reconnecting: boolean;
  micEnabled: boolean;
  camEnabled: boolean;
  speakerEnabled: boolean;
  audioBlocked: boolean;
  activeVoice: string;
  voices: VoiceOption[];
  voicesLoading: boolean;
  callDurationSec: number;
  liveCaption: string;
  transcript: TranscriptMessage[];
  activeSearch: ActiveSearchState | null;
  lastSearchResult: SearchResultSnapshot | null;
  localStream: MediaStream | null;
  micLevel: number;
}

const TARGET_MIC_RATE = 16000;
const OUTPUT_PCM_RATE = 24000;
const DEFAULT_VOICE = "Kore";
const MAX_AUTO_RECONNECTS = 5;

export interface UseRedQueenLiveOptions {
  getMemoryContextPrompt?: () => string;
  getAlarmContextPrompt?: () => string;
  onRecordTurn?: (role: "user" | "red_queen", text: string, emotion: Emotion) => void;
  onCameraFramingChange?: (preset: CameraFramingPreset) => void;
  onAlarmCommand?: (cmd: AlarmCommand) => Promise<Record<string, unknown>>;
}

export function useRedQueenLive(options: UseRedQueenLiveOptions = {}) {
  const getMemoryContextRef = useRef(options.getMemoryContextPrompt);
  const getAlarmContextRef = useRef(options.getAlarmContextPrompt);
  const onRecordTurnRef = useRef(options.onRecordTurn);
  const onCameraFramingChangeRef = useRef(options.onCameraFramingChange);
  const onAlarmCommandRef = useRef(options.onAlarmCommand);
  useEffect(() => {
    getMemoryContextRef.current = options.getMemoryContextPrompt;
  }, [options.getMemoryContextPrompt]);
  useEffect(() => {
    getAlarmContextRef.current = options.getAlarmContextPrompt;
  }, [options.getAlarmContextPrompt]);
  useEffect(() => {
    onRecordTurnRef.current = options.onRecordTurn;
  }, [options.onRecordTurn]);
  useEffect(() => {
    onCameraFramingChangeRef.current = options.onCameraFramingChange;
  }, [options.onCameraFramingChange]);
  useEffect(() => {
    onAlarmCommandRef.current = options.onAlarmCommand;
  }, [options.onAlarmCommand]);
  const [state, setState] = useState<RedQueenLiveState>({
    status: "connecting",
    errorMessage: null,
    statusDetail: "Menyambungkan panggilan...",
    emotion: "neutral",
    emotionIntensity: 0.9,
    speaking: false,
    isThinking: false,
    reconnecting: false,
    micEnabled: true,
    camEnabled: false,
    speakerEnabled: true,
    audioBlocked: false,
    activeVoice: DEFAULT_VOICE,
    voices: [],
    voicesLoading: true,
    callDurationSec: 0,
    liveCaption: "",
    transcript: [],
    activeSearch: null,
    lastSearchResult: null,
    localStream: null,
    micLevel: 0,
  });

  const wsRef = useRef<WebSocket | null>(null);
  const connectionIdRef = useRef<number>(0);
  const userEndedRef = useRef<boolean>(false);
  const reconnectAttemptsRef = useRef<number>(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const pingTimerRef = useRef<number | null>(null);
  const pendingTextsRef = useRef<string[]>([]);

  const outputCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const freqBufferRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const timeDomainRef = useRef<Float32Array<ArrayBuffer> | null>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextStartTimeRef = useRef<number>(0);

  const micCtxRef = useRef<AudioContext | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const micSilentGainRef = useRef<GainNode | null>(null);
  const micLevelRef = useRef<number>(0);
  const camStreamRef = useRef<MediaStream | null>(null);
  const videoTimerRef = useRef<number | null>(null);
  const hiddenVideoRef = useRef<HTMLVideoElement | null>(null);
  const hiddenCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const emotionTimerRef = useRef<number | null>(null);
  const thinkingTimerRef = useRef<number | null>(null);
  const callTimerRef = useRef<number | null>(null);
  const micEnabledRef = useRef<boolean>(true);
  const speakerEnabledRef = useRef<boolean>(true);
  const activeVoiceRef = useRef<string>(DEFAULT_VOICE);
  const visemesRef = useRef<VisemeWeights>({ ...ZERO_VISEMES });
  const prevEnergyRef = useRef<number>(0);
  const speakingRef = useRef<boolean>(false);
  const isThinkingRef = useRef<boolean>(false);
  const lastUiSyncRef = useRef<number>(0);
  const pendingRedQueenMsgIdRef = useRef<string | null>(null);
  const pendingUserMsgIdRef = useRef<string | null>(null);
  const unmountedRef = useRef<boolean>(false);
  const manualEmotionRef = useRef<Emotion | null>(null);
  const emotionRef = useRef<{ emotion: Emotion; intensity: number }>({
    emotion: "neutral",
    intensity: 0.9,
  });
  const gestureSeqRef = useRef<number>(0);
  const pendingGestureRef = useRef<{ id: number; type: GestureType } | null>(null);
  const bodyControlSeqRef = useRef<number>(0);
  const pendingBodyControlRef = useRef<{ id: number; directive: BodyControlDirective } | null>(null);
  const toolCallAwaitingAudioRef = useRef<boolean>(false);
  const activeRedQueenBufferRef = useRef<string>("");
  const activeUserBufferRef = useRef<string>("");
  const pendingSearchSourcesRef = useRef<SearchSource[]>([]);

  const setThinking = useCallback((thinking: boolean, timeoutMs = 15000) => {
    isThinkingRef.current = thinking;
    if (thinkingTimerRef.current !== null) {
      window.clearTimeout(thinkingTimerRef.current);
      thinkingTimerRef.current = null;
    }
    if (thinking) {
      thinkingTimerRef.current = window.setTimeout(() => {
        if (!unmountedRef.current) {
          isThinkingRef.current = false;
          setState((prev) =>
            prev.isThinking || prev.activeSearch
              ? { ...prev, isThinking: false, activeSearch: null }
              : prev,
          );
        }
      }, timeoutMs);
    }
    setState((prev) => (prev.isThinking !== thinking ? { ...prev, isThinking: thinking } : prev));
  }, []);

  const triggerGesture = useCallback((gesture: GestureType) => {
    if (gesture === "none") return;
    gestureSeqRef.current += 1;
    pendingGestureRef.current = { id: gestureSeqRef.current, type: gesture };
  }, []);

  const triggerBodyControl = useCallback((directive: BodyControlDirective) => {
    const clean = normalizeBodyDirective(directive);
    bodyControlSeqRef.current += 1;
    pendingBodyControlRef.current = { id: bodyControlSeqRef.current, directive: clean };
  }, []);

  const applyEmotion = useCallback(
    (
      emotion: Emotion,
      intensity = 0.9,
      durationSec = 8,
      isManual = false,
      gesture: GestureType = "none",
    ) => {
      emotionRef.current = { emotion, intensity };
      manualEmotionRef.current = isManual ? emotion : null;

      if (gesture !== "none") {
        triggerGesture(gesture);
      }

      if (emotionTimerRef.current !== null) {
        window.clearTimeout(emotionTimerRef.current);
        emotionTimerRef.current = null;
      }

      setState((prev) => ({
        ...prev,
        emotion,
        emotionIntensity: intensity,
      }));

      if (!isManual && emotion !== "neutral" && durationSec > 0) {
        emotionTimerRef.current = window.setTimeout(() => {
          if (unmountedRef.current || manualEmotionRef.current !== null) return;
          emotionRef.current = { emotion: "neutral", intensity: 0.8 };
          setState((prev) => ({
            ...prev,
            emotion: "neutral",
            emotionIntensity: 0.8,
          }));
        }, durationSec * 1000);
      }
    },
    [triggerGesture],
  );

  const ensureOutputAudio = useCallback(() => {
    if (!outputCtxRef.current) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx({ sampleRate: OUTPUT_PCM_RATE });
      const gain = ctx.createGain();
      gain.gain.value = speakerEnabledRef.current ? 1.0 : 0.0;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.18;

      gain.connect(analyser);
      analyser.connect(ctx.destination);

      outputCtxRef.current = ctx;
      gainNodeRef.current = gain;
      analyserRef.current = analyser;
      freqBufferRef.current = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      timeDomainRef.current = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));
      nextStartTimeRef.current = ctx.currentTime;
    }

    const ctx = outputCtxRef.current;
    if (ctx.state === "suspended") {
      ctx
        .resume()
        .then(() => {
          if (!unmountedRef.current) {
            setState((prev) => (prev.audioBlocked ? { ...prev, audioBlocked: false } : prev));
          }
        })
        .catch(() => {
          if (!unmountedRef.current) {
            setState((prev) => (!prev.audioBlocked ? { ...prev, audioBlocked: true } : prev));
          }
        });
    }
    return ctx;
  }, []);

  const stopAllPlayback = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // already stopped
      }
    }
    activeSourcesRef.current.clear();
    if (outputCtxRef.current) {
      nextStartTimeRef.current = outputCtxRef.current.currentTime;
    }
    visemesRef.current = { ...ZERO_VISEMES };
    prevEnergyRef.current = 0;
    speakingRef.current = false;
    setState((prev) => (prev.speaking ? { ...prev, speaking: false } : prev));
  }, []);

  const playPcmChunk = useCallback(
    (base64Data: string, sampleRate = OUTPUT_PCM_RATE) => {
      const ctx = ensureOutputAudio();
      const gain = gainNodeRef.current;
      if (!gain) return;

      if (ctx.state === "suspended") {
        setState((prev) => (!prev.audioBlocked ? { ...prev, audioBlocked: true } : prev));
      }

      if (toolCallAwaitingAudioRef.current) {
        toolCallAwaitingAudioRef.current = false;
      }
      if (isThinkingRef.current) {
        setThinking(false);
      }

      const bytes = base64ToBytes(base64Data);
      const floatSamples = pcm16BytesToFloat32(bytes);
      if (floatSamples.length === 0) return;

      const buffer = ctx.createBuffer(1, floatSamples.length, sampleRate);
      buffer.copyToChannel(floatSamples as Float32Array<ArrayBuffer>, 0);

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(gain);

      const now = ctx.currentTime;
      const startAt = Math.max(now + 0.015, nextStartTimeRef.current);
      nextStartTimeRef.current = startAt + buffer.duration;

      activeSourcesRef.current.add(source);
      source.onended = () => {
        activeSourcesRef.current.delete(source);
        source.disconnect();
        if (activeSourcesRef.current.size === 0 && !unmountedRef.current) {
          speakingRef.current = false;
          setState((prev) => (prev.speaking ? { ...prev, speaking: false } : prev));
        }
      };

      if (!speakingRef.current) {
        speakingRef.current = true;
        setState((prev) => (prev.speaking ? prev : { ...prev, speaking: true }));
      }
      source.start(startAt);
    },
    [ensureOutputAudio, setThinking],
  );

  const stopMicCapture = useCallback(() => {
    if (micProcessorRef.current) {
      micProcessorRef.current.disconnect();
      micProcessorRef.current.onaudioprocess = null;
      micProcessorRef.current = null;
    }
    if (micSilentGainRef.current) {
      micSilentGainRef.current.disconnect();
      micSilentGainRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (micCtxRef.current) {
      micCtxRef.current.close().catch(() => {});
      micCtxRef.current = null;
    }
    micLevelRef.current = 0;
  }, []);

  const startMicCapture = useCallback(async () => {
    if (micStreamRef.current || !micEnabledRef.current || userEndedRef.current) return;
    if (!navigator.mediaDevices?.getUserMedia) return;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      if (unmountedRef.current || userEndedRef.current || !micEnabledRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const micCtx = new AudioCtx({ sampleRate: TARGET_MIC_RATE });
      if (micCtx.state === "suspended") {
        await micCtx.resume().catch(() => {});
      }

      if (unmountedRef.current || userEndedRef.current || !micEnabledRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        micCtx.close().catch(() => {});
        return;
      }

      const source = micCtx.createMediaStreamSource(stream);
      const processor = micCtx.createScriptProcessor(2048, 1, 1);
      const silentGain = micCtx.createGain();
      silentGain.gain.value = 0;

      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(micCtx.destination);

      let lastLevelUpdate = 0;
      processor.onaudioprocess = (event) => {
        if (!micEnabledRef.current) {
          micLevelRef.current = 0;
          return;
        }
        const ws = wsRef.current;
        if (!ws || ws.readyState !== WebSocket.OPEN) return;

        const input = event.inputBuffer.getChannelData(0);
        const rms = calculateRms(input);
        const level = Math.min(1, rms * 5.8);
        micLevelRef.current = level;

        const now = performance.now();
        if (now - lastLevelUpdate > 140) {
          lastLevelUpdate = now;
          setState((prev) =>
            Math.abs(prev.micLevel - level) > 0.04 ? { ...prev, micLevel: level } : prev,
          );
        }

        const resampled = resampleLinear(input, micCtx.sampleRate, TARGET_MIC_RATE);
        const pcmBytes = float32ToPcm16Bytes(resampled);
        ws.send(JSON.stringify({ type: "audio", data: bytesToBase64(pcmBytes) }));
      };

      micStreamRef.current = stream;
      micCtxRef.current = micCtx;
      micProcessorRef.current = processor;
      micSilentGainRef.current = silentGain;
      setState((prev) => ({ ...prev, micEnabled: true }));
    } catch {
      micEnabledRef.current = false;
      setState((prev) => ({ ...prev, micEnabled: false }));
    }
  }, []);

  const stopCamera = useCallback(() => {
    if (videoTimerRef.current !== null) {
      window.clearInterval(videoTimerRef.current);
      videoTimerRef.current = null;
    }
    if (camStreamRef.current) {
      camStreamRef.current.getTracks().forEach((t) => t.stop());
      camStreamRef.current = null;
    }
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "camera_state", enabled: false }));
    }
    setState((prev) => ({ ...prev, camEnabled: false, localStream: null }));
  }, []);

  const startCamera = useCallback(async () => {
    if (camStreamRef.current) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setState((prev) => ({
        ...prev,
        errorMessage: "Browser tidak mendukung akses kamera.",
      }));
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });

      if (unmountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      if (!hiddenVideoRef.current) {
        const video = document.createElement("video");
        video.muted = true;
        video.playsInline = true;
        hiddenVideoRef.current = video;
      }
      if (!hiddenCanvasRef.current) {
        hiddenCanvasRef.current = document.createElement("canvas");
      }

      const video = hiddenVideoRef.current;
      video.srcObject = stream;
      await video.play().catch(() => {});

      camStreamRef.current = stream;
      setState((prev) => ({ ...prev, camEnabled: true, localStream: stream }));
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: "camera_state", enabled: true }));
      }

      const sendCameraFrame = () => {
        const ws = wsRef.current;
        if (!ws || ws.readyState !== WebSocket.OPEN) return;
        const vid = hiddenVideoRef.current;
        const cvs = hiddenCanvasRef.current;
        if (!vid || !cvs || vid.videoWidth === 0 || vid.videoHeight === 0) return;

        const targetW = 480;
        const targetH = Math.round((vid.videoHeight / vid.videoWidth) * targetW);
        cvs.width = targetW;
        cvs.height = targetH;
        const ctx = cvs.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(vid, 0, 0, targetW, targetH);
        const dataUrl = cvs.toDataURL("image/jpeg", 0.68);
        const base64 = dataUrl.split(",")[1];
        if (base64) {
          ws.send(JSON.stringify({ type: "video", data: base64 }));
        }
      };

      // Send first snapshot immediately once video dimensions are ready, then stream at 1 FPS.
      video.addEventListener("loadeddata", sendCameraFrame, { once: true });
      sendCameraFrame();
      videoTimerRef.current = window.setInterval(sendCameraFrame, 1000);
    } catch {
      setState((prev) => ({
        ...prev,
        camEnabled: false,
        localStream: null,
        errorMessage: "Izin kamera ditolak atau kamera tidak tersedia.",
      }));
    }
  }, []);

  const mergeSources = (existing: SearchSource[] | undefined, incoming: SearchSource[]): SearchSource[] => {
    const map = new Map<string, SearchSource>();
    for (const src of existing ?? []) map.set(src.url, src);
    for (const src of incoming) map.set(src.url, src);
    return Array.from(map.values()).slice(0, 8);
  };

  const appendTranscript = useCallback((role: "user" | "red_queen", delta: string) => {
    if (!delta) return;

    setState((prev) => {
      const ref = role === "red_queen" ? pendingRedQueenMsgIdRef : pendingUserMsgIdRef;
      const currentId = ref.current;
      const attachedSources =
        role === "red_queen" && pendingSearchSourcesRef.current.length > 0
          ? pendingSearchSourcesRef.current.splice(0, pendingSearchSourcesRef.current.length)
          : [];

      if (currentId) {
        const idx = prev.transcript.findIndex((m) => m.id === currentId);
        if (idx !== -1) {
          const updated = [...prev.transcript];
          const nextText = updated[idx].text + delta;
          updated[idx] = {
            ...updated[idx],
            text: nextText,
            sources:
              attachedSources.length > 0
                ? mergeSources(updated[idx].sources, attachedSources)
                : updated[idx].sources,
          };
          return {
            ...prev,
            transcript: updated,
            liveCaption: role === "red_queen" ? nextText : prev.liveCaption,
          };
        }
      }

      const id = `${role}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      ref.current = id;
      const newMsg: TranscriptMessage = {
        id,
        role,
        text: delta.trimStart(),
        timestamp: Date.now(),
        ...(attachedSources.length > 0 ? { sources: attachedSources } : {}),
      };
      const next = [...prev.transcript.slice(-39), newMsg];
      return {
        ...prev,
        transcript: next,
        liveCaption: role === "red_queen" ? delta.trimStart() : prev.liveCaption,
      };
    });
  }, []);

  const clearPingTimer = useCallback(() => {
    if (pingTimerRef.current !== null) {
      window.clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
  }, []);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const flushPendingTexts = useCallback((ws: WebSocket) => {
    if (ws.readyState !== WebSocket.OPEN) return;
    while (pendingTextsRef.current.length > 0) {
      const text = pendingTextsRef.current.shift()!;
      ws.send(JSON.stringify({ type: "text", text }));
      setThinking(true);
    }
  }, [setThinking]);

  const connectRef = useRef<(voiceName?: string, greet?: boolean, isAutoRetry?: boolean) => void>(() => {});

  const scheduleReconnect = useCallback(() => {
    if (unmountedRef.current || userEndedRef.current) return;
    if (reconnectAttemptsRef.current >= MAX_AUTO_RECONNECTS) {
      setState((prev) => ({
        ...prev,
        status: "disconnected",
        reconnecting: false,
        statusDetail: "Koneksi terputus. Tekan Sambung untuk mengulang.",
      }));
      return;
    }
    const attempt = reconnectAttemptsRef.current + 1;
    reconnectAttemptsRef.current = attempt;
    const delayMs = Math.min(10000, 900 * Math.pow(1.65, attempt - 1));

    setState((prev) => ({
      ...prev,
      status: "connecting",
      reconnecting: true,
      statusDetail: `Menyambung ulang (${attempt}/${MAX_AUTO_RECONNECTS})...`,
    }));

    clearReconnectTimer();
    reconnectTimerRef.current = window.setTimeout(() => {
      if (!unmountedRef.current && !userEndedRef.current) {
        connectRef.current(activeVoiceRef.current, false, true);
      }
    }, delayMs);
  }, [clearReconnectTimer]);

  const connect = useCallback(
    (voiceName?: string, greet = true, isAutoRetry = false) => {
      const selectedVoice = voiceName || activeVoiceRef.current || DEFAULT_VOICE;
      activeVoiceRef.current = selectedVoice;
      userEndedRef.current = false;
      clearReconnectTimer();
      clearPingTimer();

      if (!isAutoRetry) {
        reconnectAttemptsRef.current = 0;
      }

      const myConnId = ++connectionIdRef.current;

      if (wsRef.current) {
        const oldWs = wsRef.current;
        wsRef.current = null;
        try {
          oldWs.onclose = null;
          oldWs.onerror = null;
          oldWs.close();
        } catch {
          // ignore
        }
      }

      stopAllPlayback();
      pendingRedQueenMsgIdRef.current = null;
      pendingUserMsgIdRef.current = null;
      activeRedQueenBufferRef.current = "";
      activeUserBufferRef.current = "";
      pendingSearchSourcesRef.current = [];

      setState((prev) => ({
        ...prev,
        status: "connecting",
        errorMessage: null,
        activeSearch: null,
        lastSearchResult: isAutoRetry ? prev.lastSearchResult : null,
        reconnecting: isAutoRetry,
        statusDetail: isAutoRetry ? prev.statusDetail : "Menghubungkan ke Red Queen...",
        activeVoice: selectedVoice,
      }));

      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const wsUrl = `${proto}//${window.location.host}/ws/live?voice=${encodeURIComponent(
        selectedVoice,
      )}&greet=${greet ? "1" : "0"}`;

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (unmountedRef.current || myConnId !== connectionIdRef.current) return;
        // Hydrate Red Queen's long-term conversation memory and active alarms immediately before upstream Live connects.
        const memoryContext = getMemoryContextRef.current?.() || "";
        const alarmContext = getAlarmContextRef.current?.() || "";
        ws.send(JSON.stringify({ type: "init_memory", context: memoryContext, alarmContext }));

        // Client-side heartbeat ping keeps reverse proxy WebSocket tunnel warm.
        pingTimerRef.current = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "ping" }));
          }
        }, 18000);
        // Send any queued user text messages immediately once WS opens.
        flushPendingTexts(ws);
      };

      ws.onmessage = (event) => {
        if (unmountedRef.current || myConnId !== connectionIdRef.current) return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }

        switch (msg.type) {
          case "pong":
            break;
          case "status": {
            const nextState = msg.state;
            if (nextState === "connected") {
              reconnectAttemptsRef.current = 0;
              setState((prev) => ({
                ...prev,
                status: "connected",
                errorMessage: null,
                reconnecting: false,
                statusDetail: "Tersambung langsung",
              }));
              ensureOutputAudio();
              startMicCapture();
              flushPendingTexts(ws);
            } else if (nextState === "connecting") {
              setState((prev) => ({
                ...prev,
                status: "connecting",
                statusDetail: "Menyiapkan suara Red Queen...",
              }));
            } else if (nextState === "disconnected") {
              setThinking(false);
              if (!userEndedRef.current) {
                scheduleReconnect();
              } else {
                setState((prev) => ({
                  ...prev,
                  status: "ended",
                  reconnecting: false,
                  statusDetail: "Panggilan diakhiri",
                }));
              }
            }
            break;
          }
          case "audio": {
            if (typeof msg.data === "string") {
              playPcmChunk(
                msg.data,
                typeof msg.sampleRate === "number" ? msg.sampleRate : OUTPUT_PCM_RATE,
              );
            }
            break;
          }
          case "expression": {
            const emotion = normalizeEmotion(msg.emotion);
            const gesture = normalizeGesture(msg.gesture);
            const intensity =
              typeof msg.intensity === "number" ? msg.intensity : 0.9;
            const rawDuration =
              typeof msg.durationSec === "number" ? msg.durationSec : 10;
            const durationSec = Math.max(9, Math.min(20, rawDuration));
            if (activeSourcesRef.current.size === 0) {
              toolCallAwaitingAudioRef.current = true;
            }
            applyEmotion(emotion, intensity, durationSec, false, gesture);
            break;
          }
          case "body_control": {
            const directive = normalizeBodyDirective(msg);
            if (activeSourcesRef.current.size === 0) {
              toolCallAwaitingAudioRef.current = true;
            }
            triggerBodyControl(directive);
            const cam = typeof msg.cameraFraming === "string" ? msg.cameraFraming : "";
            if (cam === "closeup" || cam === "portrait" || cam === "full") {
              onCameraFramingChangeRef.current?.(cam);
            }
            break;
          }
          case "alarm_command": {
            const requestId = typeof msg.requestId === "string" ? msg.requestId : "";
            const action = typeof msg.action === "string" ? msg.action : "";
            if (activeSourcesRef.current.size === 0) {
              toolCallAwaitingAudioRef.current = true;
            }
            if (requestId && onAlarmCommandRef.current) {
              let cmd: AlarmCommand | null = null;
              if (action === "set" && typeof msg.time === "string") {
                cmd = {
                  action: "set",
                  time: msg.time,
                  label: typeof msg.label === "string" ? msg.label : undefined,
                  repeat: typeof msg.repeat === "string" ? msg.repeat : undefined,
                };
              } else if (action === "list") {
                cmd = { action: "list" };
              } else if (action === "delete" && typeof msg.target === "string") {
                cmd = { action: "delete", target: msg.target };
              }

              if (cmd) {
                void onAlarmCommandRef.current(cmd)
                  .then((result) => {
                    if (ws.readyState === WebSocket.OPEN) {
                      ws.send(JSON.stringify({ type: "alarm_ack", requestId, result }));
                    }
                  })
                  .catch(() => {
                    if (ws.readyState === WebSocket.OPEN) {
                      ws.send(
                        JSON.stringify({
                          type: "alarm_ack",
                          requestId,
                          result: { ok: false, error: "Gagal memproses alarm di perangkat." },
                        }),
                      );
                    }
                  });
              } else if (ws.readyState === WebSocket.OPEN) {
                ws.send(
                  JSON.stringify({
                    type: "alarm_ack",
                    requestId,
                    result: { ok: false, error: "Perintah alarm tidak valid." },
                  }),
                );
              }
            } else if (requestId && ws.readyState === WebSocket.OPEN) {
              ws.send(
                JSON.stringify({
                  type: "alarm_ack",
                  requestId,
                  result: { ok: false, error: "Pengelola alarm belum siap." },
                }),
              );
            }
            break;
          }
          case "search_status": {
            const active = Boolean(msg.active);
            const query = typeof msg.query === "string" ? msg.query.trim() : "";
            const rawUrl = typeof msg.url === "string" ? sanitizeCitationUrl(msg.url) : null;
            if (active && query) {
              toolCallAwaitingAudioRef.current = true;
              setThinking(true, 32000);
              setState((prev) => ({
                ...prev,
                activeSearch: { query, ...(rawUrl ? { url: rawUrl } : {}) },
              }));
            } else {
              setState((prev) => (prev.activeSearch ? { ...prev, activeSearch: null } : prev));
            }
            break;
          }
          case "search_results": {
            const rawSources = Array.isArray(msg.sources) ? msg.sources : [];
            const validSources: SearchSource[] = [];
            for (const entry of rawSources) {
              if (!entry || typeof entry !== "object") continue;
              const obj = entry as Record<string, unknown>;
              const url = sanitizeCitationUrl(obj.url);
              if (!url) continue;
              const domain =
                typeof obj.domain === "string" && obj.domain.trim()
                  ? obj.domain.trim()
                  : url;
              const title =
                typeof obj.title === "string" && obj.title.trim()
                  ? obj.title.trim()
                  : domain;
              validSources.push({ title, url, domain });
            }

            const rawImages = Array.isArray(msg.images) ? msg.images : [];
            const validImages: SearchImage[] = [];
            const seenImg = new Set<string>();
            for (const entry of rawImages) {
              if (!entry || typeof entry !== "object") continue;
              const obj = entry as Record<string, unknown>;
              const thumbUrl = sanitizeImageUrl(obj.thumbUrl) ?? sanitizeImageUrl(obj.url);
              const fullUrl = sanitizeImageUrl(obj.url) ?? thumbUrl;
              if (!thumbUrl || !fullUrl || seenImg.has(thumbUrl)) continue;
              seenImg.add(thumbUrl);
              const sourceUrl = sanitizeCitationUrl(obj.sourceUrl) ?? fullUrl;
              const domain =
                typeof obj.domain === "string" && obj.domain.trim()
                  ? obj.domain.trim()
                  : sourceUrl;
              const title =
                typeof obj.title === "string" && obj.title.trim()
                  ? obj.title.trim().slice(0, 96)
                  : domain;
              validImages.push({ url: fullUrl, thumbUrl, title, sourceUrl, domain });
              if (validImages.length >= 6) break;
            }

            const resultQuery = typeof msg.query === "string" ? msg.query.trim() : "";
            const resultSummary = typeof msg.summary === "string" ? msg.summary.trim() : "";
            const resultUrl = typeof msg.url === "string" ? sanitizeCitationUrl(msg.url) : null;

            setState((prev) => {
              const targetId = pendingRedQueenMsgIdRef.current;
              let nextTranscript = prev.transcript;

              if (validSources.length > 0) {
                if (targetId) {
                  const idx = prev.transcript.findIndex((m) => m.id === targetId);
                  if (idx === -1) {
                    pendingSearchSourcesRef.current = mergeSources(
                      pendingSearchSourcesRef.current,
                      validSources,
                    );
                  } else {
                    const updated = [...prev.transcript];
                    updated[idx] = {
                      ...updated[idx],
                      sources: mergeSources(updated[idx].sources, validSources),
                    };
                    nextTranscript = updated;
                  }
                } else {
                  pendingSearchSourcesRef.current = mergeSources(
                    pendingSearchSourcesRef.current,
                    validSources,
                  );
                }
              }

              const hasSnapshotContent =
                validSources.length > 0 || validImages.length > 0 || Boolean(resultSummary);
              return {
                ...prev,
                transcript: nextTranscript,
                lastSearchResult: hasSnapshotContent
                  ? {
                      query: resultQuery || prev.activeSearch?.query || "Penelusuran Web",
                      ...(resultUrl ? { url: resultUrl } : {}),
                      summary: resultSummary,
                      sources: validSources,
                      images: validImages,
                      timestamp: Date.now(),
                    }
                  : prev.lastSearchResult,
              };
            });
            break;
          }
          case "input_transcript": {
            if (typeof msg.text === "string") {
              pendingRedQueenMsgIdRef.current = null;
              if (activeRedQueenBufferRef.current.trim()) {
                onRecordTurnRef.current?.(
                  "red_queen",
                  activeRedQueenBufferRef.current,
                  emotionRef.current.emotion,
                );
                activeRedQueenBufferRef.current = "";
              }
              activeUserBufferRef.current += msg.text;
              appendTranscript("user", msg.text);
              setThinking(true);
            }
            break;
          }
          case "output_transcript": {
            if (typeof msg.text === "string") {
              pendingUserMsgIdRef.current = null;
              if (activeUserBufferRef.current.trim()) {
                onRecordTurnRef.current?.("user", activeUserBufferRef.current, "neutral");
                activeUserBufferRef.current = "";
              }
              toolCallAwaitingAudioRef.current = false;
              if (isThinkingRef.current) setThinking(false);
              activeRedQueenBufferRef.current += msg.text;
              appendTranscript("red_queen", msg.text);
            }
            break;
          }
          case "turn_complete": {
            // Gemini Live emits an intermediate turn_complete right after a blocking toolCall
            // before resuming the actual spoken reply; keep bubble and thinking alive until audio completes.
            if (toolCallAwaitingAudioRef.current) {
              break;
            }
            if (activeUserBufferRef.current.trim()) {
              onRecordTurnRef.current?.("user", activeUserBufferRef.current, "neutral");
              activeUserBufferRef.current = "";
            }
            if (activeRedQueenBufferRef.current.trim()) {
              onRecordTurnRef.current?.(
                "red_queen",
                activeRedQueenBufferRef.current,
                emotionRef.current.emotion,
              );
              activeRedQueenBufferRef.current = "";
            }
            pendingRedQueenMsgIdRef.current = null;
            pendingUserMsgIdRef.current = null;
            pendingSearchSourcesRef.current = [];
            setState((prev) => (prev.activeSearch ? { ...prev, activeSearch: null } : prev));
            setThinking(false);
            break;
          }
          case "interrupted": {
            stopAllPlayback();
            toolCallAwaitingAudioRef.current = false;
            pendingSearchSourcesRef.current = [];
            setState((prev) => (prev.activeSearch ? { ...prev, activeSearch: null } : prev));
            setThinking(false);
            if (activeRedQueenBufferRef.current.trim()) {
              onRecordTurnRef.current?.(
                "red_queen",
                activeRedQueenBufferRef.current,
                emotionRef.current.emotion,
              );
              activeRedQueenBufferRef.current = "";
            }
            pendingRedQueenMsgIdRef.current = null;
            break;
          }
          case "error": {
            setThinking(false);
            const message =
              typeof msg.message === "string"
                ? msg.message
                : "Terjadi gangguan koneksi ke Red Queen.";
            setState((prev) => ({
              ...prev,
              status: "error",
              activeSearch: null,
              reconnecting: false,
              errorMessage: message,
              statusDetail: "Gagal terhubung",
            }));
            break;
          }
          default:
            break;
        }
      };

      ws.onerror = () => {
        if (unmountedRef.current || myConnId !== connectionIdRef.current) return;
        clearPingTimer();
        if (!userEndedRef.current) {
          scheduleReconnect();
        }
      };

      ws.onclose = () => {
        if (unmountedRef.current || myConnId !== connectionIdRef.current) return;
        clearPingTimer();
        setThinking(false);
        if (userEndedRef.current) {
          setState((prev) => ({
            ...prev,
            status: "ended",
            reconnecting: false,
            statusDetail: "Panggilan diakhiri",
          }));
        } else {
          scheduleReconnect();
        }
      };
    },
    [
      appendTranscript,
      applyEmotion,
      clearPingTimer,
      clearReconnectTimer,
      ensureOutputAudio,
      flushPendingTexts,
      playPcmChunk,
      scheduleReconnect,
      setThinking,
      startMicCapture,
      stopAllPlayback,
      triggerBodyControl,
    ],
  );

  useEffect(() => {
    connectRef.current = connect;
  }, [connect]);

  // Fetch real female voices from Gemini Live API via server.
  useEffect(() => {
    let active = true;
    fetch("/api/voices")
      .then((res) => res.json())
      .then((data) => {
        if (!active) return;
        const voices = Array.isArray(data?.voices) ? (data.voices as VoiceOption[]) : [];
        setState((prev) => ({ ...prev, voices, voicesLoading: false }));
      })
      .catch(() => {
        if (!active) return;
        setState((prev) => ({ ...prev, voicesLoading: false }));
      });
    return () => {
      active = false;
    };
  }, []);

  // Auto-connect immediately when the app opens so the user lands straight in the video call.
  useEffect(() => {
    unmountedRef.current = false;
    connect(DEFAULT_VOICE, true, false);

    const unlockOnGesture = () => {
      ensureOutputAudio();
    };
    window.addEventListener("pointerdown", unlockOnGesture, { passive: true });
    window.addEventListener("keydown", unlockOnGesture, { passive: true });

    return () => {
      unmountedRef.current = true;
      window.removeEventListener("pointerdown", unlockOnGesture);
      window.removeEventListener("keydown", unlockOnGesture);
      clearPingTimer();
      clearReconnectTimer();
      if (emotionTimerRef.current !== null) window.clearTimeout(emotionTimerRef.current);
      if (thinkingTimerRef.current !== null) window.clearTimeout(thinkingTimerRef.current);
      if (callTimerRef.current !== null) window.clearInterval(callTimerRef.current);
      if (wsRef.current) {
        try {
          wsRef.current.onclose = null;
          wsRef.current.close();
        } catch {
          // ignore
        }
      }
      stopAllPlayback();
      stopMicCapture();
      stopCamera();
      if (outputCtxRef.current) {
        outputCtxRef.current.close().catch(() => {});
        outputCtxRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Track live call duration while connected.
  useEffect(() => {
    if (state.status === "connected") {
      if (callTimerRef.current !== null) window.clearInterval(callTimerRef.current);
      callTimerRef.current = window.setInterval(() => {
        setState((prev) => ({ ...prev, callDurationSec: prev.callDurationSec + 1 }));
      }, 1000);
    } else if (callTimerRef.current !== null) {
      window.clearInterval(callTimerRef.current);
      callTimerRef.current = null;
    }
    return () => {
      if (callTimerRef.current !== null) {
        window.clearInterval(callTimerRef.current);
        callTimerRef.current = null;
      }
    };
  }, [state.status]);

  // Real-time audio FFT + time-domain lip-sync & motion frame getter called inside 3D render loop.
  const sampleAudioFrame = useCallback((dt: number): AudioMotionFrame => {
    const analyser = analyserRef.current;
    const freq = freqBufferRef.current;
    const td = timeDomainRef.current;
    const ctx = outputCtxRef.current;

    const consumeGesture = pendingGestureRef.current;
    if (consumeGesture) {
      pendingGestureRef.current = null;
    }

    const consumeBodyControl = pendingBodyControlRef.current;
    if (consumeBodyControl) {
      pendingBodyControlRef.current = null;
    }

    if (!analyser || !freq || !td || !ctx || activeSourcesRef.current.size === 0) {
      const closed = analyzeSpectrumToVisemes(
        new Uint8Array(0),
        OUTPUT_PCM_RATE,
        512,
        visemesRef.current,
        dt,
        0.032,
        undefined,
        prevEnergyRef.current,
      );
      visemesRef.current = closed.visemes;
      prevEnergyRef.current = 0;
      if (speakingRef.current) {
        speakingRef.current = false;
        setState((prev) => (prev.speaking ? { ...prev, speaking: false } : prev));
      }
      return {
        visemes: closed.visemes,
        energy: 0,
        speaking: false,
        centroid: closed.centroid,
        syllableAccent: 0,
        micLevel: micLevelRef.current,
        isThinking: isThinkingRef.current,
        pendingGesture: consumeGesture,
        pendingBodyControl: consumeBodyControl,
      };
    }

    analyser.getByteFrequencyData(freq);
    analyser.getFloatTimeDomainData(td);
    const result = analyzeSpectrumToVisemes(
      freq,
      ctx.sampleRate,
      analyser.fftSize,
      visemesRef.current,
      dt,
      0.032,
      td,
      prevEnergyRef.current,
    );
    visemesRef.current = result.visemes;
    prevEnergyRef.current = result.energy;

    const now = performance.now();
    if (now - lastUiSyncRef.current > 110) {
      lastUiSyncRef.current = now;
      if (result.speaking !== speakingRef.current) {
        speakingRef.current = result.speaking;
        setState((prev) =>
          prev.speaking !== result.speaking ? { ...prev, speaking: result.speaking } : prev,
        );
      }
    }

    return {
      visemes: result.visemes,
      energy: result.energy,
      speaking: result.speaking,
      centroid: result.centroid,
      syllableAccent: result.syllableAccent,
      micLevel: micLevelRef.current,
      isThinking: isThinkingRef.current,
      pendingGesture: consumeGesture,
      pendingBodyControl: consumeBodyControl,
    };
  }, []);

  const getEmotionTarget = useCallback(() => emotionRef.current, []);

  const toggleMic = useCallback(() => {
    ensureOutputAudio();
    if (!micStreamRef.current) {
      micEnabledRef.current = true;
      startMicCapture();
      return;
    }
    const next = !micEnabledRef.current;
    micEnabledRef.current = next;
    if (!next) micLevelRef.current = 0;
    setState((prev) => ({ ...prev, micEnabled: next, micLevel: next ? prev.micLevel : 0 }));
  }, [ensureOutputAudio, startMicCapture]);

  const toggleCamera = useCallback(() => {
    if (camStreamRef.current) {
      stopCamera();
    } else {
      startCamera();
    }
  }, [startCamera, stopCamera]);

  const toggleSpeaker = useCallback(() => {
    ensureOutputAudio();
    const next = !speakerEnabledRef.current;
    speakerEnabledRef.current = next;
    if (gainNodeRef.current && outputCtxRef.current) {
      gainNodeRef.current.gain.setTargetAtTime(
        next ? 1.0 : 0.0,
        outputCtxRef.current.currentTime,
        0.04,
      );
    }
    setState((prev) => ({ ...prev, speakerEnabled: next }));
  }, [ensureOutputAudio]);

  const unlockAudio = useCallback(() => {
    const ctx = ensureOutputAudio();
    ctx.resume().catch(() => {});
  }, [ensureOutputAudio]);

  const sendText = useCallback(
    (rawText: string) => {
      const text = rawText.trim();
      if (!text) return;
      ensureOutputAudio();

      pendingRedQueenMsgIdRef.current = null;
      pendingUserMsgIdRef.current = null;
      activeUserBufferRef.current = "";
      onRecordTurnRef.current?.("user", text, "neutral");
      setState((prev) => ({
        ...prev,
        errorMessage: null,
        transcript: [
          ...prev.transcript.slice(-39),
          {
            id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            role: "user",
            text,
            timestamp: Date.now(),
          },
        ],
      }));

      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        setThinking(true);
        ws.send(JSON.stringify({ type: "text", text }));
      } else {
        // Queue message cleanly so user is NEVER stuck unable to chat!
        pendingTextsRef.current.push(text);
        if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
          userEndedRef.current = false;
          connect(activeVoiceRef.current, false, false);
        }
      }
    },
    [connect, ensureOutputAudio, setThinking],
  );

  const selectVoice = useCallback(
    (voiceId: string) => {
      if (voiceId === activeVoiceRef.current) return;
      activeVoiceRef.current = voiceId;
      connect(voiceId, true, false);
    },
    [connect],
  );

  const setManualExpression = useCallback(
    (emotion: Emotion) => {
      const gestureMap: Record<Emotion, GestureType> = {
        happy: "cheer",
        sad: "comfort",
        angry: "nod",
        surprised: "lean_in",
        relaxed: "tilt",
        neutral: "none",
      };
      applyEmotion(emotion, emotion === "neutral" ? 0 : 0.95, 0, true, gestureMap[emotion]);
    },
    [applyEmotion],
  );

  const clearSearchResult = useCallback(() => {
    setState((prev) => (prev.lastSearchResult ? { ...prev, lastSearchResult: null } : prev));
  }, []);

  const hangUp = useCallback(() => {
    userEndedRef.current = true;
    clearReconnectTimer();
    clearPingTimer();
    pendingTextsRef.current = [];
    pendingSearchSourcesRef.current = [];
    pendingRedQueenMsgIdRef.current = null;
    pendingUserMsgIdRef.current = null;
    activeRedQueenBufferRef.current = "";
    activeUserBufferRef.current = "";
    setThinking(false);
    if (wsRef.current) {
      const ws = wsRef.current;
      wsRef.current = null;
      try {
        ws.onclose = null;
        ws.close();
      } catch {
        // ignore
      }
    }
    stopAllPlayback();
    stopMicCapture();
    stopCamera();
    setState((prev) => ({
      ...prev,
      status: "ended",
      activeSearch: null,
      lastSearchResult: null,
      reconnecting: false,
      statusDetail: "Panggilan diakhiri",
      micLevel: 0,
    }));
  }, [clearPingTimer, clearReconnectTimer, setThinking, stopAllPlayback, stopCamera, stopMicCapture]);

  const reconnect = useCallback(() => {
    ensureOutputAudio();
    userEndedRef.current = false;
    reconnectAttemptsRef.current = 0;
    setState((prev) => ({ ...prev, callDurationSec: 0, errorMessage: null }));
    connect(activeVoiceRef.current, true, false);
  }, [connect, ensureOutputAudio]);

  const sendWakeUpPrompt = useCallback(
    (alarm: AlarmItem) => {
      ensureOutputAudio();
      if (!speakerEnabledRef.current) {
        speakerEnabledRef.current = true;
        if (gainNodeRef.current && outputCtxRef.current) {
          gainNodeRef.current.gain.setTargetAtTime(1.0, outputCtxRef.current.currentTime, 0.04);
        }
        setState((prev) => ({ ...prev, speakerEnabled: true }));
      }

      onCameraFramingChangeRef.current?.("closeup");
      triggerBodyControl({
        posture: "lean_forward",
        gaze: "camera",
        gesture: "wave",
        durationSec: 12,
        energy: 0.9,
      });

      const prompt = `[Pemicu Alarm Otomatis] Sekarang sudah pukul ${alarm.time} (label: "${alarm.label}"). Bangunkan The Creator sekarang juga dengan suara lantang namun tetap dingin, tajam, dan elegan sebagai Red Queen (1-2 kalimat singkat dalam Bahasa Indonesia). Panggil control_body dengan posture='alert' atau 'lean_forward' serta set_expression dengan emotion='neutral' atau 'angry' tipis.`;

      pendingRedQueenMsgIdRef.current = null;
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        setThinking(true);
        ws.send(JSON.stringify({ type: "text", text: prompt }));
      } else {
        pendingTextsRef.current.push(prompt);
        if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
          userEndedRef.current = false;
          connect(activeVoiceRef.current, false, false);
        }
      }
    },
    [connect, ensureOutputAudio, setThinking, triggerBodyControl],
  );

  return {
    ...state,
    sampleAudioFrame,
    getEmotionTarget,
    toggleMic,
    toggleCamera,
    toggleSpeaker,
    unlockAudio,
    sendText,
    sendWakeUpPrompt,
    selectVoice,
    setManualExpression,
    triggerGesture,
    triggerBodyControl,
    clearSearchResult,
    hangUp,
    reconnect,
  };
}
