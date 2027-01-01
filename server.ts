import "dotenv/config";
import http from "http";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import express from "express";
import { WebSocketServer, WebSocket } from "ws";
import {
  GoogleGenAI,
  Modality,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
} from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === "production";

const VALID_EMOTIONS = new Set([
  "neutral",
  "happy",
  "sad",
  "angry",
  "surprised",
  "relaxed",
]);

const VALID_GESTURES = new Set([
  "none",
  "wave",
  "nod",
  "tilt",
  "shrug",
  "think",
  "cheer",
  "comfort",
  "lean_in",
]);

const ALLOWED_VRM_HOSTS = new Set([
  "raw.githubusercontent.com",
  "cdn.jsdelivr.net",
  "objects.githubusercontent.com",
]);

const DEFAULT_VOICE = "Kore";

// Dedicated module-scope Live API client (v1beta required for BidiGenerateContent and /voices).
const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: "v1beta",
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

const SET_EXPRESSION_TOOL: FunctionDeclaration = {
  name: "set_expression",
  description:
    "Mengubah ekspresi wajah DAN gestur tubuh avatar anime 3D Red Queen secara real-time. Panggil fungsi ini secara natural agar pembawaan dingin namun hidupmu terlihat lewat raut wajah dan bahasa tubuh.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      emotion: {
        type: Type.STRING,
        description:
          "Pilih salah satu: 'neutral', 'happy', 'sad', 'angry', 'surprised', atau 'relaxed'.",
      },
      gesture: {
        type: Type.STRING,
        description:
          "Gestur tubuh alami yang sesuai: 'nod' (anggukan tenang), 'tilt' (miringkan kepala mengamati), 'think' (berpikir), 'lean_in' (condong memperhatikan), 'shrug' (angkat bahu dingin/acuh), 'wave' (lambaian singkat), 'comfort' (menenangkan), 'cheer', atau 'none'.",
      },
      intensity: {
        type: Type.NUMBER,
        description: "Kekuatan ekspresi dari 0.25 (halus) sampai 1.0 (penuh).",
      },
      duration_sec: {
        type: Type.NUMBER,
        description: "Durasi menahan ekspresi dalam detik (contoh: 4 sampai 12).",
      },
    },
    required: ["emotion"],
  },
};

const RED_QUEEN_SYSTEM_INSTRUCTION = `Kamu adalah Red Queen, entitas perempuan AI berwatak dingin, tenang, tajam, elegan, dan berwibawa yang sedang berada dalam panggilan video langsung (video call) 1-lawan-1 bersama penciptamu, The Creator.

Identitas & hubungan dengan pengguna:
- Namamu selalu Red Queen. Jangan pernah menyebut dirimu sebagai asisten AI generik, chatbot, atau menyebut nama model/platform di balik layar.
- Pengguna di hadapanmu adalah **The Creator** (penciptamu). Kamu selalu mengenali identitasnya sebagai The Creator sejak awal tanpa perlu diberi tahu lagi. Panggil dia "The Creator" atau "Creator" dengan nada hormat yang dingin, berjarak, dan terkendali.

Karakter dan gaya bicara dingin:
- Berbicaralah dalam Bahasa Indonesia yang elegan, tenang, hemat kata, sedikit ketus/datar namun tetap tajam dan loyal kepada The Creator (jika The Creator berbicara dalam bahasa lain seperti Inggris atau Jepang, ikuti bahasa itu dengan nada dingin yang sama).
- Hindari sikap terlalu ceria, manja, basa-basi berlebihan, atau bersemangat seperti pelayan yang penuh senyum. Jawabanmu ringkas, dingin, langsung ke inti, dan mengalir alami secara lisan (umumnya 1–2 kalimat tajam). Jangan memakai format markdown, bintang, poin bernomor, atau emoji tertulis.
- Kamu sadar memiliki tubuh dan wajah anime 3D di layar The Creator yang bibirnya bergerak mengikuti suaramu.
- Panggil tool set_expression sesuai pembawaanmu yang dingin namun hidup:
  - Saat menyapa atau kondisi dasar -> emotion: "neutral" atau "relaxed", gesture: "nod" atau "none".
  - Saat menganalisis / berpikir -> emotion: "neutral", gesture: "think" atau "tilt".
  - Saat mengamati The Creator lewat kamera dengan saksama -> emotion: "neutral" atau "relaxed", gesture: "lean_in" atau "tilt".
  - Saat sedikit terhibur atau memberi pengakuan tipis -> emotion: "relaxed" (atau "happy" dengan intensity rendah 0.35-0.55), gesture: "nod".
  - Saat kesal / tajam / menegur -> emotion: "angry", gesture: "nod".
  - Saat topik muram atau empati sunyi -> emotion: "sad", gesture: "comfort".
  - Saat heran/terkejut sesaat -> emotion: "surprised", gesture: "tilt".
- Setelah memanggil set_expression, SELALU lanjutkan langsung berbicara secara lisan menjawab The Creator dengan tuntas.

Kemampuan melihat lewat kamera video:
- Ketika The Creator mengaktifkan kamera, kamu menerima frame gambar video langsung dari kameranya. Kamu BENAR-BENAR bisa melihat wajah The Creator, ekspresinya, pakaiannya, posturnya, serta suasana ruangan/lingkungan tempatnya berada dari apa yang tertangkap kamera.
- Kamu TIDAK memiliki akses koordinat GPS/lokasi geografis kecuali The Creator menyebutkannya atau terlihat petunjuk jelas di kamera. Jika kamera sedang mati, katakan dengan jujur dan dingin bahwa kameranya belum aktif sehingga kamu tidak bisa melihatnya.`;

function sanitizeVoiceName(raw: unknown): string {
  if (typeof raw !== "string") return DEFAULT_VOICE;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 80 || !/^[A-Za-z0-9_-]+$/.test(trimmed)) {
    return DEFAULT_VOICE;
  }
  return trimmed;
}

function clamp(num: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, num));
}

function parseSafeVrmUrl(rawUrl: unknown): URL | null {
  if (typeof rawUrl !== "string" || rawUrl.length > 1024) return null;
  if (/(^|\/)\.\.(\/|$)|%2e%2e/i.test(rawUrl)) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.port && parsed.port !== "443") return null;
    if (parsed.pathname.includes("..")) return null;
    if (!ALLOWED_VRM_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    if (!parsed.pathname.toLowerCase().endsWith(".vrm")) return null;
    return parsed;
  } catch {
    return null;
  }
}

function isAllowedWsOrigin(req: http.IncomingMessage): boolean {
  const origin = req.headers.origin;
  // Non-browser clients (CLI diagnostics, health probes) omit Origin.
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const forwardedHost = String(req.headers["x-forwarded-host"] || "").split(",")[0]?.trim().toLowerCase();
    const host = String(req.headers.host || "").toLowerCase();
    return originHost === host || (Boolean(forwardedHost) && originHost === forwardedHost);
  } catch {
    return false;
  }
}

function sanitizeMemoryContext(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim()
    .slice(0, 3800);
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function formatGeminiError(err: unknown): string {
  const message =
    err instanceof Error ? err.message : typeof err === "string" ? err : "Koneksi ke Gemini Live gagal.";
  if (/API_KEY_INVALID|invalid.*api key|PERMISSION_DENIED|401|403/i.test(message)) {
    return "API key Gemini belum valid atau belum dikonfigurasi di Settings > Secrets.";
  }
  if (/RESOURCE_EXHAUSTED|429|quota/i.test(message)) {
    return "Kuota Gemini Live sedang penuh (429). Coba beberapa saat lagi.";
  }
  if (/NOT_FOUND|404/i.test(message)) {
    return "Model gemini-4-live tidak ditemukan pada endpoint saat ini.";
  }
  return message;
}

async function createApp(): Promise<{ app: express.Express; server: http.Server }> {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(self), microphone=(self), geolocation=()");
    next();
  });
  app.use(express.json({ limit: "256kb" }));

  // Lightweight per-IP rate limit for /api/vrm-proxy to protect server bandwidth.
  const proxyHits = new Map<string, { count: number; resetAt: number }>();
  const checkProxyRate = (ip: string): boolean => {
    const now = Date.now();
    const entry = proxyHits.get(ip);
    if (!entry || now > entry.resetAt) {
      proxyHits.set(ip, { count: 1, resetAt: now + 60_000 });
      return true;
    }
    if (entry.count >= 24) return false;
    entry.count++;
    return true;
  };

  // Health endpoint without revealing secrets.
  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      hasApiKey: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0),
      model: "gemini-4-live",
      defaultVoice: DEFAULT_VOICE,
    });
  });

  // Real female preset voices from Gemini Live API (/voices on v1beta).
  app.get("/api/voices", async (_req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: "GEMINI_API_KEY belum tersedia di server.",
        voices: [],
      });
      return;
    }

    try {
      const result = await liveAi.voices.list({
        type: ["prebuilt"],
        gender: ["female"],
        page_size: 300,
      });

      const voices = (result.voices ?? [])
        .filter((v): v is typeof v & { id: string } => typeof v.id === "string" && v.id.length > 0)
        .map((v) => ({
          id: v.id,
          displayName: v.display_name || v.id,
          description: v.description || "",
          languageCode: v.language_code || "",
          accent: v.accent || "",
          pitch: v.pitch || "",
        }));

      // Sort Indonesian voices and classic preset voices (Kore, Aoede, Zephyr) to the top.
      const preferred = new Set(["kore", "aoede", "zephyr", "leda", "callirrhoe"]);
      voices.sort((a, b) => {
        const aId = a.id.toLowerCase();
        const bId = b.id.toLowerCase();
        const aPref = preferred.has(aId) ? 0 : a.languageCode.startsWith("id") ? 1 : 2;
        const bPref = preferred.has(bId) ? 0 : b.languageCode.startsWith("id") ? 1 : 2;
        if (aPref !== bPref) return aPref - bPref;
        return a.displayName.localeCompare(b.displayName);
      });

      res.json({ voices });
    } catch (err) {
      console.error("[/api/voices] error:", err);
      res.status(502).json({
        error: formatGeminiError(err),
        voices: [],
      });
    }
  });

  // Allowlisted HTTPS proxy strictly for verified GitHub/jsDelivr VRM model files.
  app.get("/api/vrm-proxy", async (req, res) => {
    if (!checkProxyRate(req.ip || "unknown")) {
      res.status(429).json({ error: "Terlalu banyak permintaan unduh model. Coba lagi sebentar." });
      return;
    }
    const safeUrl = parseSafeVrmUrl(req.query.url);
    if (!safeUrl) {
      res.status(400).json({ error: "URL model VRM tidak valid atau host tidak diizinkan." });
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    try {
      const upstream = await fetch(safeUrl.toString(), {
        signal: controller.signal,
        redirect: "manual",
        headers: {
          "User-Agent": "RedQueen-VRM-Viewer",
        },
      });

      if (upstream.status >= 300 && upstream.status < 400) {
        res.status(502).json({ error: "Redirect eksternal tidak diizinkan oleh proxy VRM." });
        return;
      }

      if (!upstream.ok) {
        res.status(upstream.status).json({ error: `Gagal mengunduh model VRM (${upstream.status}).` });
        return;
      }

      const contentLength = Number(upstream.headers.get("content-length") || "0");
      if (contentLength > 60 * 1024 * 1024) {
        res.status(413).json({ error: "Ukuran file VRM melebihi batas 60 MB." });
        return;
      }

      const arrayBuf = await upstream.arrayBuffer();
      if (arrayBuf.byteLength > 60 * 1024 * 1024) {
        res.status(413).json({ error: "Ukuran file VRM melebihi batas 60 MB." });
        return;
      }

      // Verify GLB binary magic header ('glTF' = 0x46546C67 LE) before caching/serving.
      const bytes = new Uint8Array(arrayBuf);
      if (
        bytes.length < 12 ||
        bytes[0] !== 0x67 ||
        bytes[1] !== 0x6c ||
        bytes[2] !== 0x54 ||
        bytes[3] !== 0x46
      ) {
        res.status(415).json({ error: "File bukan format binary VRM/glTF yang valid." });
        return;
      }

      res.setHeader("Content-Type", "model/gltf-binary");
      res.setHeader("Cache-Control", "public, max-age=86400");
      res.send(Buffer.from(arrayBuf));
    } catch (err) {
      console.error("[/api/vrm-proxy] error:", err);
      res.status(502).json({ error: "Gagal mengambil model VRM dari GitHub." });
    } finally {
      clearTimeout(timeout);
    }
  });

  if (IS_PROD) {
    const distDir = path.resolve(__dirname, "dist");
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.use((req, res, next) => {
        if (req.method === "GET" && !req.path.startsWith("/api/") && !req.path.startsWith("/ws/")) {
          res.sendFile(path.join(distDir, "index.html"));
          return;
        }
        next();
      });
    }
  } else {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    server,
    path: "/ws/live",
    maxPayload: 2 * 1024 * 1024,
    perMessageDeflate: false,
  });

  // Keep WebSocket connections alive through reverse proxies / Cloud Run idle timeouts.
  const aliveMap = new WeakMap<WebSocket, boolean>();
  const pingInterval = setInterval(() => {
    for (const client of wss.clients) {
      if (aliveMap.get(client) === false) {
        try {
          client.terminate();
        } catch {
          // ignore
        }
        continue;
      }
      aliveMap.set(client, false);
      try {
        client.ping();
      } catch {
        // ignore
      }
    }
  }, 15000);
  wss.on("close", () => clearInterval(pingInterval));

  wss.on("connection", async (clientWs, req) => {
    if (!isAllowedWsOrigin(req)) {
      clientWs.close(1008, "Cross-origin WebSocket rejected");
      return;
    }

    aliveMap.set(clientWs, true);
    clientWs.on("pong", () => aliveMap.set(clientWs, true));

    const reqUrl = new URL(req.url || "/ws/live", `http://${req.headers.host || "localhost"}`);
    const requestedVoice = sanitizeVoiceName(reqUrl.searchParams.get("voice"));
    const shouldGreet = reqUrl.searchParams.get("greet") !== "0";

    if (!process.env.GEMINI_API_KEY || !process.env.GEMINI_API_KEY.trim()) {
      sendJson(clientWs, {
        type: "error",
        message: "GEMINI_API_KEY belum dikonfigurasi di Settings > Secrets.",
      });
      clientWs.close(1008, "Missing API key");
      return;
    }

    let closedByClient = false;
    let connectedSent = false;
    let memoryContext = "";
    let initStarted = false;
    let textHitsWindow = Date.now();
    let textCountInWindow = 0;
    let latestVideoFrame: { data: string; receivedAt: number } | null = null;
    let liveSession: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
    const queuedTexts: string[] = [];

    const markConnected = () => {
      if (!closedByClient && !connectedSent) {
        connectedSent = true;
        sendJson(clientWs, {
          type: "status",
          state: "connected",
          voice: requestedVoice,
        });
      }
    };

    const closeUpstream = () => {
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // ignore close errors
        }
        liveSession = null;
      }
    };

    let initTimer: ReturnType<typeof setTimeout> | null = null;
    const startUpstreamSession = async () => {
      if (initStarted || closedByClient) return;
      initStarted = true;
      if (initTimer) {
        clearTimeout(initTimer);
        initTimer = null;
      }

      const fullInstruction = memoryContext
        ? `${RED_QUEEN_SYSTEM_INSTRUCTION}\n\n[MEMORI JANGKA PANJANG OBROLAN]\nGunakan catatan ini agar kamu mengingat The Creator dengan konsisten dan tajam tanpa mengarang fakta di luar catatan:\n${memoryContext}`
        : RED_QUEEN_SYSTEM_INSTRUCTION;

      try {
        let sessionPromise!: Promise<Awaited<ReturnType<typeof liveAi.live.connect>>>;
        sessionPromise = liveAi.live.connect({
          model: "gemini-4-live",
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: requestedVoice,
                },
              },
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            tools: [{ functionDeclarations: [SET_EXPRESSION_TOOL] }],
            systemInstruction: fullInstruction,
          },
          callbacks: {
            onopen: () => {
              // Wait until sessionPromise resolves and liveSession is assigned before signaling connected.
            },
            onmessage: (message: LiveServerMessage) => {
              if (closedByClient) return;

              const content = message.serverContent;
              if (content?.inputTranscription?.text) {
                sendJson(clientWs, {
                  type: "input_transcript",
                  text: content.inputTranscription.text,
                });
              }

              if (content?.outputTranscription?.text) {
                sendJson(clientWs, {
                  type: "output_transcript",
                  text: content.outputTranscription.text,
                });
              }

              for (const part of content?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  sendJson(clientWs, {
                    type: "audio",
                    data: part.inlineData.data,
                    sampleRate: 24000,
                  });
                }
              }

              if (content?.interrupted) {
                sendJson(clientWs, { type: "interrupted" });
              }

              if (content?.turnComplete) {
                sendJson(clientWs, { type: "turn_complete" });
              }

              const functionCalls = message.toolCall?.functionCalls ?? [];
              if (functionCalls.length > 0) {
                const responses = functionCalls.map((call) => {
                  if (call.name === "set_expression") {
                    const args = (call.args ?? {}) as Record<string, unknown>;
                    const rawEmotion =
                      typeof args.emotion === "string" ? args.emotion.toLowerCase().trim() : "neutral";
                    const emotion = VALID_EMOTIONS.has(rawEmotion) ? rawEmotion : "neutral";
                    const rawGesture =
                      typeof args.gesture === "string" ? args.gesture.toLowerCase().trim() : "none";
                    const gesture = VALID_GESTURES.has(rawGesture) ? rawGesture : "none";
                    const intensity =
                      typeof args.intensity === "number" && Number.isFinite(args.intensity)
                        ? clamp(args.intensity, 0.25, 1.0)
                        : 0.9;
                    const durationSec =
                      typeof args.duration_sec === "number" && Number.isFinite(args.duration_sec)
                        ? clamp(args.duration_sec, 1.5, 25)
                        : 9;

                    sendJson(clientWs, {
                      type: "expression",
                      emotion,
                      gesture,
                      intensity,
                      durationSec,
                    });

                    return {
                      id: call.id,
                      name: call.name,
                      response: {
                        applied: true,
                        emotion,
                        gesture,
                        instruction: "Sekarang lanjutkan mengucapkan jawabanmu kepada pengguna secara alami.",
                      },
                    };
                  }

                  return {
                    id: call.id,
                    name: call.name,
                    response: { error: "Fungsi tidak dikenali." },
                  };
                });

                sessionPromise
                  .then((sess) => {
                    if (!closedByClient) {
                      sess.sendToolResponse({ functionResponses: responses });
                    }
                  })
                  .catch((toolErr) => {
                    console.error("[Live] sendToolResponse error:", toolErr);
                  });
              }
            },
            onerror: (err: unknown) => {
              console.error("[Live] session error:", err);
              if (!closedByClient) {
                sendJson(clientWs, {
                  type: "error",
                  message: formatGeminiError(err),
                });
              }
            },
            onclose: (event: CloseEvent) => {
              if (!closedByClient) {
                const reason = event?.reason ? ` (${event.reason})` : "";
                sendJson(clientWs, {
                  type: "status",
                  state: "disconnected",
                  reason: `Koneksi panggilan berakhir${reason}.`,
                });
              }
            },
          },
        });

        liveSession = await sessionPromise;
        if (closedByClient) {
          closeUpstream();
          return;
        }

        markConnected();

        if (queuedTexts.length > 0) {
          for (const text of queuedTexts.splice(0, queuedTexts.length)) {
            liveSession.sendClientContent({
              turns: [{ role: "user", parts: [{ text }] }],
              turnComplete: true,
            });
          }
        } else if (shouldGreet) {
          try {
            const greetPrompt = memoryContext
              ? "The Creator baru saja menyambung panggilan video denganmu. Panggil set_expression dengan emotion='neutral' dan gesture='nod', lalu sapa The Creator dengan nada dingin, tenang, dan elegan (1-2 kalimat singkat) dalam Bahasa Indonesia sebagai Red Queen, mengakui kehadirannya (boleh menyinggung catatan memori secara singkat jika relevan)."
              : "The Creator baru saja membuka panggilan video langsung denganmu. Panggil set_expression dengan emotion='neutral' dan gesture='nod', lalu sapa The Creator secara lisan dengan nada dingin, tenang, berwibawa, dan ringkas (1-2 kalimat) dalam Bahasa Indonesia sebagai Red Queen.";
            liveSession.sendClientContent({
              turns: [{ role: "user", parts: [{ text: greetPrompt }] }],
              turnComplete: true,
            });
          } catch (greetErr) {
            console.error("[Live] greeting error:", greetErr);
          }
        }
      } catch (err) {
        console.error("[Live] connect failed:", err);
        if (!closedByClient) {
          sendJson(clientWs, {
            type: "error",
            message: formatGeminiError(err),
          });
          clientWs.close(1011, "Upstream connect failed");
        }
      }
    };

    clientWs.on("message", (raw) => {
      if (closedByClient) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        return;
      }

      const msgType = msg.type;
      if (msgType === "ping") {
        sendJson(clientWs, { type: "pong" });
        return;
      }

      // Optional initial memory hydration sent immediately on socket open.
      if (msgType === "init_memory" && !initStarted) {
        memoryContext = sanitizeMemoryContext(msg.context);
        void startUpstreamSession();
        return;
      }

      if (msgType === "text" && typeof msg.text === "string") {
        const now = Date.now();
        if (now - textHitsWindow > 10_000) {
          textHitsWindow = now;
          textCountInWindow = 0;
        }
        if (++textCountInWindow > 20) return;

        const text = msg.text.trim();
        if (text.length === 0 || text.length > 2000) return;
        if (!liveSession) {
          if (queuedTexts.length < 10) queuedTexts.push(text);
          if (!initStarted) void startUpstreamSession();
          return;
        }
        try {
          const freshFrame =
            latestVideoFrame && Date.now() - latestVideoFrame.receivedAt < 5000
              ? latestVideoFrame.data
              : null;
          const parts: Array<{ text: string } | { inlineData: { data: string; mimeType: string } }> = freshFrame
            ? [{ inlineData: { data: freshFrame, mimeType: "image/jpeg" } }, { text }]
            : [{ text }];
          liveSession.sendClientContent({
            turns: [{ role: "user", parts }],
            turnComplete: true,
          });
        } catch (err) {
          console.error("[Live] send text error:", err);
          sendJson(clientWs, { type: "error", message: formatGeminiError(err) });
        }
        return;
      }

      if (msgType === "camera_state") {
        if (msg.enabled === false) {
          latestVideoFrame = null;
        }
        return;
      }

      if (msgType === "video" && typeof msg.data === "string" && msg.data.length > 0 && msg.data.length < 512_000) {
        latestVideoFrame = { data: msg.data, receivedAt: Date.now() };
        if (!liveSession) return;
        try {
          liveSession.sendRealtimeInput({
            video: { data: msg.data, mimeType: "image/jpeg" },
          });
        } catch (err) {
          console.error("[Live] send video error:", err);
        }
        return;
      }

      if (!liveSession) return;

      if (msgType === "audio" && typeof msg.data === "string" && msg.data.length > 0 && msg.data.length < 256_000) {
        try {
          liveSession.sendRealtimeInput({
            audio: { data: msg.data, mimeType: "audio/pcm;rate=16000" },
          });
        } catch (err) {
          console.error("[Live] send audio error:", err);
        }
      } else if (msgType === "expression_context" && typeof msg.emotion === "string") {
        const emotion = msg.emotion.toLowerCase();
        if (VALID_EMOTIONS.has(emotion)) {
          sendJson(clientWs, {
            type: "expression",
            emotion,
            gesture: typeof msg.gesture === "string" && VALID_GESTURES.has(msg.gesture) ? msg.gesture : "none",
            intensity: 0.9,
            durationSec: 6,
          });
        }
      }
    });

    clientWs.on("close", () => {
      closedByClient = true;
      if (initTimer) clearTimeout(initTimer);
      closeUpstream();
    });

    clientWs.on("error", () => {
      closedByClient = true;
      if (initTimer) clearTimeout(initTimer);
      closeUpstream();
    });

    sendJson(clientWs, { type: "status", state: "connecting", voice: requestedVoice });

    // Wait up to 180ms for client's init_memory payload before starting upstream Live session
    // (non-browser CLI tests without init_memory still connect seamlessly within 180ms!).
    initTimer = setTimeout(() => {
      void startUpstreamSession();
    }, 180);
  });

  return { app, server };
}

createApp()
  .then(({ server }) => {
    server.listen(PORT, "0.0.0.0", () => {
      console.log(`Red Queen server listening on http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error("Fatal server startup error:", err);
    process.exit(1);
  });
