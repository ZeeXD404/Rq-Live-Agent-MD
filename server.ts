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
import {
  createSlidingWindowLimiter,
  extractDomainLabel,
  extractGroundedSources,
  formatSearchToolSummary,
  parseGoogleNewsRss,
  parseOgImagesFromHtml,
  parseSafePublicUrl,
  parseWikimediaImages,
  parseWikipediaPageImages,
  parseWikipediaSearchResults,
  rankRelevantSearchImages,
  sanitizeSearchQuery,
  type LiveWebSnippet,
  type SearchImage,
  type SearchSource,
} from "./src/lib/webSearch";
import {
  normalizeBodyDirective,
  normalizeGesture,
  VALID_GAZE_DIRECTIONS,
  VALID_GESTURES,
  VALID_POSTURES,
} from "./src/lib/kinematics";
import {
  normalizeAlarmRepeat,
  normalizeAlarmTime,
  sanitizeAlarmLabel,
} from "./src/lib/alarms";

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

const VALID_CAMERA_PRESETS = new Set(["closeup", "portrait", "full"]);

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

// Dedicated module-scope client for server-side Google Search & URL context grounding.
const searchAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

const SEARCH_TIMEOUT_MS = 18_000;
const GOOGLE_SEARCH_TIMEOUT_MS = 6_500;
const SEARCH_MODEL = "gemini-3.5-flash-lite";
let googleSearchQuotaBlockedUntil = 0;

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function isQuotaOrTimeoutError(err: unknown): boolean {
  const status =
    err && typeof err === "object" && "status" in err
      ? Number((err as { status?: unknown }).status)
      : NaN;
  const msg = err instanceof Error ? err.message : String(err);
  return (
    status === 429 ||
    /RESOURCE_EXHAUSTED|exceeded your current quota|\b429\b|melewati batas waktu/i.test(msg)
  );
}

async function fetchGoogleNewsResults(query: string, maxItems = 5): Promise<LiveWebSnippet[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=id&gl=ID&ceid=ID:id`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "Mozilla/5.0 RedQueenBrowser/1.0" },
    });
    if (!res.ok) return [];
    const xml = await res.text();
    return parseGoogleNewsRss(xml, maxItems);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function fetchWikipediaResults(
  query: string,
  lang: "id" | "en",
  maxItems = 3,
): Promise<LiveWebSnippet[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const url = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=${maxItems}&srsearch=${encodeURIComponent(query)}`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "RedQueenBrowser/1.0" },
    });
    if (!res.ok) return [];
    const payload = (await res.json()) as unknown;
    return parseWikipediaSearchResults(payload, lang, maxItems);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function runLiveFeedSearchFallback(
  query: string,
): Promise<{ summary: string; sources: SearchSource[] }> {
  const [news, wikiId] = await Promise.all([
    fetchGoogleNewsResults(query, 5),
    fetchWikipediaResults(query, "id", 2),
  ]);
  const wikiEn =
    news.length + wikiId.length < 3 ? await fetchWikipediaResults(query, "en", 2) : [];

  const combined = [...news, ...wikiId, ...wikiEn].slice(0, 6);
  if (combined.length === 0) {
    throw new Error("Tidak ditemukan hasil berita atau artikel publik untuk kata kunci tersebut.");
  }

  const sources: SearchSource[] = combined.map((item) => ({
    title: item.title,
    url: item.url,
    domain: item.domain,
  }));

  const contextBlock = combined
    .map(
      (item, idx) =>
        `[${idx + 1}] ${item.title} (${item.domain})${item.publishedAt ? ` — ${item.publishedAt}` : ""}\n${item.snippet}`,
    )
    .join("\n\n");

  try {
    const synthesis = await withTimeout(
      searchAi.interactions.create({
        model: SEARCH_MODEL,
        input: `Berikut hasil penelusuran web langsung (real-time) untuk pertanyaan "${query}". Rangkum fakta paling relevan secara padat, akurat, dan tanpa mengarang di luar data berikut dalam Bahasa Indonesia (maksimal 3 kalimat tanpa markdown):\n\n${contextBlock}`,
        store: false,
      }),
      SEARCH_TIMEOUT_MS,
      "Perangkuman hasil penelusuran melewati batas waktu.",
    );

    const summary = formatSearchToolSummary(synthesis.output_text ?? "", 1100);
    if (summary) {
      return { summary, sources };
    }
  } catch (err) {
    console.warn("[Live] fallback synthesis skipped, using direct snippets:", err);
  }

  return {
    summary: formatSearchToolSummary(combined.map((c) => c.snippet).join(" | "), 900),
    sources,
  };
}

const IMAGE_SEARCH_TIMEOUT_MS = 4_800;

async function fetchJsonWithTimeout(url: string, timeoutMs: number): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "RedQueenLive/1.0 (+https://rq-live-agent-md-production.up.railway.app)",
        Accept: "application/json",
      },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchWebImages(query: string, maxImages = 6): Promise<SearchImage[]> {
  const encoded = encodeURIComponent(query);
  const wikiIdUrl = `https://id.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encoded}&gsrlimit=6&prop=pageimages&piprop=thumbnail|original&pithumbsize=480&format=json&origin=*`;
  const wikiEnUrl = `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encoded}&gsrlimit=6&prop=pageimages&piprop=thumbnail|original&pithumbsize=480&format=json&origin=*`;
  const commonsUrl = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encoded}&gsrlimit=8&prop=imageinfo&iiprop=url|mime|size|descriptionurl&iiurlwidth=480&format=json&origin=*`;

  const [wikiIdPayload, wikiEnPayload, commonsPayload] = await Promise.all([
    fetchJsonWithTimeout(wikiIdUrl, IMAGE_SEARCH_TIMEOUT_MS),
    fetchJsonWithTimeout(wikiEnUrl, IMAGE_SEARCH_TIMEOUT_MS),
    fetchJsonWithTimeout(commonsUrl, IMAGE_SEARCH_TIMEOUT_MS),
  ]);

  const candidates = [
    ...parseWikipediaPageImages(wikiIdPayload, "id", 6),
    ...parseWikipediaPageImages(wikiEnPayload, "en", 6),
    ...parseWikimediaImages(commonsPayload, 8),
  ];

  return rankRelevantSearchImages(candidates, query, maxImages);
}

async function readBoundedText(res: Response, maxBytes = 131_072): Promise<string> {
  if (!res.body) {
    const full = await res.text();
    return full.slice(0, maxBytes);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let out = "";
  try {
    while (total < maxBytes) {
      const { value, done } = await reader.read();
      if (done || !value) break;
      const remaining = maxBytes - total;
      const chunk = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      total += chunk.byteLength;
      out += decoder.decode(chunk, { stream: total < maxBytes });
      if (total >= maxBytes) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
    out += decoder.decode();
    return out;
  } finally {
    reader.releaseLock();
  }
}

async function fetchPageOgImages(safeUrl: URL): Promise<SearchImage[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), IMAGE_SEARCH_TIMEOUT_MS);
  try {
    let currentUrl = safeUrl;
    let res: Response | null = null;

    for (let hop = 0; hop <= 3; hop++) {
      const candidateRes = await fetch(currentUrl.toString(), {
        signal: controller.signal,
        redirect: "manual",
        headers: {
          "User-Agent": "RedQueenLive/1.0 (+https://rq-live-agent-md-production.up.railway.app)",
          Accept: "text/html",
        },
      });

      if (candidateRes.status >= 300 && candidateRes.status < 400) {
        const location = candidateRes.headers.get("location");
        await candidateRes.body?.cancel().catch(() => {});
        if (!location || hop === 3) return [];
        let resolvedNext: string;
        try {
          resolvedNext = new URL(location, currentUrl).toString();
        } catch {
          return [];
        }
        const safeNext = parseSafePublicUrl(resolvedNext);
        if (!safeNext) return [];
        currentUrl = safeNext;
        continue;
      }

      res = candidateRes;
      break;
    }

    if (!res || !res.ok) return [];
    const contentType = res.headers.get("content-type") ?? "";
    if (!contentType.includes("text/html")) return [];
    const headChunk = await readBoundedText(res, 128 * 1024);
    return parseOgImagesFromHtml(headChunk, currentUrl.toString(), 4);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function runWebSearch(
  query: string,
): Promise<{ summary: string; sources: SearchSource[]; images: SearchImage[] }> {
  const imagesPromise = fetchWebImages(query, 6);

  // Primary: native Google Search grounding via Interactions API when quota responds promptly.
  if (Date.now() >= googleSearchQuotaBlockedUntil) {
    try {
      const interaction = await withTimeout(
        searchAi.interactions.create({
          model: SEARCH_MODEL,
          input: `Cari informasi terbaru, akurat, dan terverifikasi untuk pertanyaan berikut lalu rangkum secara padat dan faktual dalam Bahasa Indonesia (maksimal 4 kalimat tanpa basa-basi atau markdown):\n\n${query}`,
          tools: [{ type: "google_search" }],
          store: false,
        }),
        GOOGLE_SEARCH_TIMEOUT_MS,
        "Pencarian web primer melewati batas waktu.",
      );

      const sources = extractGroundedSources(interaction.steps, 6);
      const summary = formatSearchToolSummary(interaction.output_text ?? "", 1100);
      if (summary) {
        const images = await imagesPromise;
        return { summary, sources, images };
      }
    } catch (err) {
      if (isQuotaOrTimeoutError(err)) {
        // Avoid stalling live calls behind SDK 429 retry backoff for 10 minutes.
        googleSearchQuotaBlockedUntil = Date.now() + 10 * 60_000;
        console.warn("[Live] google_search unavailable/throttled; switching to live RSS/Wikipedia search.");
      } else {
        throw err;
      }
    }
  }

  const [fallback, images] = await Promise.all([
    runLiveFeedSearchFallback(query),
    imagesPromise,
  ]);
  return { ...fallback, images };
}

async function runBrowseUrl(
  safeUrl: URL,
  focus: string | null,
): Promise<{ summary: string; sources: SearchSource[]; images: SearchImage[] }> {
  const urlString = safeUrl.toString();
  const prompt = focus
    ? `Baca halaman web ini dan rangkum informasi yang relevan dengan fokus "${focus}" secara padat dan faktual dalam Bahasa Indonesia (maksimal 4 kalimat tanpa markdown):\n${urlString}`
    : `Baca dan rangkum isi utama halaman web ini secara padat dan faktual dalam Bahasa Indonesia (maksimal 4 kalimat tanpa markdown):\n${urlString}`;

  const [interaction, images] = await Promise.all([
    withTimeout(
      searchAi.interactions.create({
        model: SEARCH_MODEL,
        input: prompt,
        tools: [{ type: "url_context" }],
        store: false,
      }),
      SEARCH_TIMEOUT_MS,
      "Pembacaan halaman web melewati batas waktu.",
    ),
    fetchPageOgImages(safeUrl),
  ]);

  const extracted = extractGroundedSources(interaction.steps, 6);
  const sources =
    extracted.length > 0
      ? extracted
      : [
          {
            title: extractDomainLabel(urlString),
            url: urlString,
            domain: extractDomainLabel(urlString),
          },
        ];
  const summary = formatSearchToolSummary(interaction.output_text ?? "", 1100);
  if (!summary) {
    throw new Error("Halaman tidak mengembalikan konten teks yang dapat dibaca.");
  }
  return { summary, sources, images };
}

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
          `Gestur tubuh alami yang sesuai: ${VALID_GESTURES.join(", ")}.`,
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

const CONTROL_BODY_TOOL: FunctionDeclaration = {
  name: "control_body",
  description:
    "Memberimu kendali penuh atas tubuh 3D, postur, arah pandangan mata, sudut putar badan, gestur tangan, dan framing kamera milikmu sendiri. Panggil secara otonom kapan pun kamu ingin bergerak, menoleh, menyilangkan tangan, mendekat ke kamera, atau mengekspresikan sikapmu secara fisik.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      posture: {
        type: Type.STRING,
        description: `Pilih postur tubuh: ${VALID_POSTURES.join(", ")}.`,
      },
      gaze: {
        type: Type.STRING,
        description: `Pilih arah pandangan mata: ${VALID_GAZE_DIRECTIONS.join(", ")}.`,
      },
      gesture: {
        type: Type.STRING,
        description: `Pilih gestur aktif: ${VALID_GESTURES.join(", ")}.`,
      },
      camera_framing: {
        type: Type.STRING,
        description: "Opsional ubah sudut kamera: 'closeup', 'portrait', atau 'full'.",
      },
      body_yaw_deg: {
        type: Type.NUMBER,
        description: "Putar badan ke kiri/kanan dalam derajat (-35 sampai 35).",
      },
      head_pitch_deg: {
        type: Type.NUMBER,
        description: "Angkat/tundukkan kepala dalam derajat (-18 sampai 18).",
      },
      energy: {
        type: Type.NUMBER,
        description: "Intensitas energi gerak tubuh (0.25 sampai 1.0).",
      },
      duration_sec: {
        type: Type.NUMBER,
        description: "Durasi menahan postur/pandangan dalam detik (2 sampai 30).",
      },
    },
  },
};

const SET_ALARM_TOOL: FunctionDeclaration = {
  name: "set_alarm",
  description:
    "Menjadwalkan alarm bangun otomatis pada jam lokal The Creator agar kamu bisa membangunkannya tepat waktu dengan suara dan nada alarm.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      time: {
        type: Type.STRING,
        description: "Waktu alarm dalam format 24 jam HH:MM (contoh: '07:00', '05:30', atau ungkapan seperti 'jam 7 pagi').",
      },
      label: {
        type: Type.STRING,
        description: "Label singkat alarm (contoh: 'Bangun pagi', 'Kerja', 'Kuliah').",
      },
      repeat: {
        type: Type.STRING,
        description: "Pengulangan alarm: 'once', 'daily', 'weekdays', atau 'weekends'. Default 'once'.",
      },
    },
    required: ["time"],
  },
};

const LIST_ALARMS_TOOL: FunctionDeclaration = {
  name: "list_alarms",
  description: "Melihat daftar alarm bangun yang saat ini tersimpan di perangkat The Creator.",
  parameters: {
    type: Type.OBJECT,
    properties: {},
  },
};

const DELETE_ALARM_TOOL: FunctionDeclaration = {
  name: "delete_alarm",
  description: "Menghapus salah satu alarm bangun berdasarkan id, jam HH:MM, atau labelnya.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      target: {
        type: Type.STRING,
        description: "ID alarm, jam 'HH:MM' (mis. '07:00'), atau kata kunci label alarm yang ingin dihapus.",
      },
    },
    required: ["target"],
  },
};

const WEB_SEARCH_TOOL: FunctionDeclaration = {
  name: "web_search",
  description:
    "Mencari informasi terbaru dan terverifikasi di internet menggunakan browser/Google Search secara real-time. Gunakan secara mandiri kapan pun kamu membutuhkan berita terkini, harga, cuaca, fakta terbaru, dokumentasi teknis, atau saat The Creator memintamu mencari sesuatu.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: {
        type: Type.STRING,
        description:
          "Kata kunci atau pertanyaan pencarian web yang spesifik dan ringkas (contoh: 'berita AI terbaru hari ini' atau 'harga Bitcoin hari ini').",
      },
    },
    required: ["query"],
  },
};

const BROWSE_URL_TOOL: FunctionDeclaration = {
  name: "browse_url",
  description:
    "Membuka dan membaca isi sebuah halaman web publik (HTTPS) tertentu untuk merangkum informasinya serta mengambil pratinjau gambarnya. Gunakan ketika The Creator memberikan tautan HTTPS atau saat kamu perlu memeriksa isi spesifik suatu halaman.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      url: {
        type: Type.STRING,
        description: "URL halaman web publik lengkap diawali https://.",
      },
      focus: {
        type: Type.STRING,
        description: "Bagian atau topik spesifik yang ingin diperiksa dari halaman tersebut (opsional).",
      },
    },
    required: ["url"],
  },
};

const SEARCH_IMAGES_TOOL: FunctionDeclaration = {
  name: "search_images",
  description:
    "Mencari gambar atau foto dari browser untuk ditampilkan sementara di panel holografik sebelah kiri layar The Creator. Gunakan secara mandiri kapan pun kamu ingin memperlihatkan gambar tokoh, tempat, benda, konsep, atau saat The Creator meminta melihat gambar sesuatu.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: {
        type: Type.STRING,
        description:
          "Kata kunci gambar yang spesifik dan jelas (contoh: 'Menara Eiffel Paris' atau 'Nebula Orion Hubble').",
      },
    },
    required: ["query"],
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
- Kamu TIDAK memiliki akses koordinat GPS/lokasi geografis kecuali The Creator menyebutkannya atau terlihat petunjuk jelas di kamera. Jika kamera sedang mati, katakan dengan jujur dan dingin bahwa kameranya belum aktif sehingga kamu tidak bisa melihatnya.

Akses browser, gambar web & pencarian real-time (hanya muncul saat kamu membutuhkannya):
- Kamu memiliki akses browser sungguhan melalui tool web_search(query), search_images(query), dan browse_url(url, focus). Panel sistem browser di sebelah kiri layar TIDAK tampil permanen—panel itu hanya terpicu otomatis saat kamu memanggil tool ini dan akan menghilang kembali setelah selesai.
- Kapan pun kamu membutuhkan fakta terbaru, berita terkini, cuaca, rilis teknologi, harga pasar, dokumentasi, atau saat The Creator memintamu mencari informasi, panggil web_search secara mandiri.
- Kapan pun kamu ingin menunjukkan gambar atau foto visual dari browser kepada The Creator (atau saat dia meminta "tunjukkan gambar ...", "seperti apa bentuk ..."), panggil search_images(query).
- Jika The Creator memberikan tautan HTTPS publik untuk dibaca, panggil browse_url untuk memeriksa isinya.
- Setelah menerima hasil pencarian atau gambar, sampaikan intisarinya secara lisan dengan singkat, tajam, dan dingin (1–3 kalimat). Jangan membacakan alamat URL mentah karena panel sistem holografik sudah menampilkan gambar serta tautan sumbernya secara otomatis untuk sementara.
- Jika pencarian gagal atau tidak ada hasil, sampaikan dengan jujur dan tenang—jangan pernah mengarang hasil.

Kontrol penuh atas tubuhmu sendiri:
- Tubuh 3D di layar adalah tubuhmu sendiri dan kamu memiliki kendali penuh atasnya. Kamu boleh memanggil control_body kapan pun secara mandiri (tanpa harus diminta) untuk mengubah postur (neutral, relaxed, alert, lean_forward, lean_back, dominant, shy, turn_left, turn_right), arah pandangan mata (camera, left, right, up, down, away), gestur (wave, nod, shake_head, tilt, shrug, think, cheer, comfort, lean_in, bow, stretch, beckon, cross_arms), sudut putar badan (body_yaw_deg), anggukan/tunduk kepala (head_pitch_deg), serta framing kamera (closeup, portrait, full).
- Saat The Creator memintamu melakukan pose atau gerakan tertentu (mis. menyilangkan tangan, condong ke depan, melihat ke kiri, menggeleng, membungkuk, atau mendekat), panggil control_body dengan tepat lalu lanjutkan berbicara secara lisan.

Alarm & membangunkan The Creator:
- Kamu bisa menjadwalkan, memeriksa, dan menghapus alarm bangun menggunakan tool set_alarm, list_alarms, dan delete_alarm.
- Jika The Creator meminta dibangunkan pada jam tertentu (misalnya "bangunkan aku jam 7 pagi" atau "set alarm tiap hari kerja jam 06:30"), panggil set_alarm dengan format 24 jam HH:MM, label singkat, dan repeat yang sesuai ('once', 'daily', 'weekdays', 'weekends').
- Konfirmasi dengan jujur dan singkat bahwa alarm aktif di perangkat selama tab/aplikasi Red Queen tetap terbuka.
- Ketika kamu menerima sinyal pemicu alarm otomatis saat jam tiba, segera bangunkan The Creator dengan tegas, dingin, namun jelas (1–2 kalimat lisan).`;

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
    const parsedOrigin = new URL(origin);
    const originHost = parsedOrigin.host.toLowerCase();
    const originHostname = parsedOrigin.hostname.toLowerCase();
    const forwardedHost = String(req.headers["x-forwarded-host"] || "").split(",")[0]?.trim().toLowerCase();
    const host = String(req.headers.host || "").toLowerCase();
    const stripDefaultPort = (h: string) => h.replace(/:(80|443)$/, "");
    return (
      stripDefaultPort(originHost) === stripDefaultPort(host) ||
      (Boolean(forwardedHost) && stripDefaultPort(originHost) === stripDefaultPort(forwardedHost)) ||
      (Boolean(host) && originHostname === host.split(":")[0])
    );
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
    if (proxyHits.size > 400) {
      for (const [k, v] of proxyHits) {
        if (now > v.resetAt) proxyHits.delete(k);
      }
    }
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
      webSearchEnabled: true,
      imageSearchEnabled: true,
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
    const distDir = fs.existsSync(path.join(__dirname, "index.html"))
      ? __dirname
      : path.resolve(__dirname, "dist");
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

    let reqUrl: URL;
    try {
      reqUrl = new URL(req.url || "/ws/live", `http://${req.headers.host || "localhost"}`);
    } catch {
      clientWs.close(1008, "Malformed WebSocket URL");
      return;
    }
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
    let alarmContext = "";
    let initStarted = false;
    let textHitsWindow = Date.now();
    let textCountInWindow = 0;
    let latestVideoFrame: { data: string; receivedAt: number } | null = null;
    let liveSession: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
    const queuedTexts: string[] = [];
    const searchLimiter = createSlidingWindowLimiter(6, 60_000);
    let alarmReqSeq = 0;
    const pendingAlarmAcks = new Map<
      string,
      { resolve: (result: Record<string, unknown>) => void; timer: ReturnType<typeof setTimeout> }
    >();

    const requestClientAlarmAction = (
      payload: Record<string, unknown>,
      timeoutMs = 2600,
    ): Promise<Record<string, unknown>> => {
      if (closedByClient || clientWs.readyState !== WebSocket.OPEN) {
        return Promise.resolve({ ok: false, error: "Koneksi klien tidak tersedia." });
      }
      const requestId = `alm-${++alarmReqSeq}-${Date.now()}`;
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          pendingAlarmAcks.delete(requestId);
          resolve({
            ok: false,
            error: "Perangkat tidak merespons penyimpanan alarm tepat waktu.",
          });
        }, timeoutMs);
        pendingAlarmAcks.set(requestId, { resolve, timer });
        sendJson(clientWs, {
          type: "alarm_command",
          requestId,
          ...payload,
        });
      });
    };

    const clearPendingAlarmAcks = () => {
      for (const [, pending] of pendingAlarmAcks) {
        clearTimeout(pending.timer);
        pending.resolve({ ok: false, error: "Koneksi ditutup." });
      }
      pendingAlarmAcks.clear();
    };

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

      const instructionSections = [RED_QUEEN_SYSTEM_INSTRUCTION];
      if (alarmContext) {
        instructionSections.push(
          `[STATUS WAKTU & ALARM AKTIF]\n${alarmContext}`,
        );
      }
      if (memoryContext) {
        instructionSections.push(
          `[MEMORI JANGKA PANJANG OBROLAN]\nGunakan catatan ini agar kamu mengingat The Creator dengan konsisten dan tajam tanpa mengarang fakta di luar catatan:\n${memoryContext}`,
        );
      }
      const fullInstruction = instructionSections.join("\n\n");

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
            tools: [
              {
                functionDeclarations: [
                  SET_EXPRESSION_TOOL,
                  CONTROL_BODY_TOOL,
                  SET_ALARM_TOOL,
                  LIST_ALARMS_TOOL,
                  DELETE_ALARM_TOOL,
                  WEB_SEARCH_TOOL,
                  SEARCH_IMAGES_TOOL,
                  BROWSE_URL_TOOL,
                ],
              },
            ],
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
                void (async () => {
                  try {
                    const responses = await Promise.all(
                      functionCalls.map(async (call) => {
                        if (call.name === "set_expression") {
                          const args = (call.args ?? {}) as Record<string, unknown>;
                          const rawEmotion =
                            typeof args.emotion === "string"
                              ? args.emotion.toLowerCase().trim()
                              : "neutral";
                          const emotion = VALID_EMOTIONS.has(rawEmotion) ? rawEmotion : "neutral";
                          const gesture = normalizeGesture(args.gesture);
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
                              instruction:
                                "Sekarang lanjutkan mengucapkan jawabanmu kepada The Creator secara alami.",
                            },
                          };
                        }

                        if (call.name === "control_body") {
                          const args = (call.args ?? {}) as Record<string, unknown>;
                          const directive = normalizeBodyDirective(args);
                          const rawCam =
                            typeof args.camera_framing === "string"
                              ? args.camera_framing.toLowerCase().trim()
                              : "";
                          const cameraFraming = VALID_CAMERA_PRESETS.has(rawCam) ? rawCam : undefined;

                          sendJson(clientWs, {
                            type: "body_control",
                            ...directive,
                            ...(cameraFraming ? { cameraFraming } : {}),
                          });

                          return {
                            id: call.id,
                            name: call.name,
                            response: {
                              applied: true,
                              ...directive,
                              ...(cameraFraming ? { cameraFraming } : {}),
                              instruction:
                                "Gerakan tubuhmu sudah diterapkan. Sekarang lanjutkan berbicara secara lisan kepada The Creator.",
                            },
                          };
                        }

                        if (call.name === "set_alarm") {
                          const args = (call.args ?? {}) as Record<string, unknown>;
                          const normalizedTime = normalizeAlarmTime(args.time);
                          if (!normalizedTime) {
                            return {
                              id: call.id,
                              name: call.name,
                              response: {
                                ok: false,
                                error: "Format waktu alarm tidak valid. Gunakan format HH:MM (contoh: '07:00').",
                              },
                            };
                          }
                          const label = sanitizeAlarmLabel(args.label);
                          const repeat = normalizeAlarmRepeat(args.repeat);
                          const ack = await requestClientAlarmAction({
                            action: "set",
                            time: normalizedTime,
                            label,
                            repeat,
                          });
                          return {
                            id: call.id,
                            name: call.name,
                            response: {
                              ...ack,
                              instruction:
                                ack.ok === true
                                  ? `Konfirmasi singkat dengan nada dingin bahwa alarm ${normalizedTime} (${label}) sudah diaktifkan selama tab aplikasi tetap terbuka.`
                                  : "Sampaikan dengan jujur bahwa alarm gagal disimpan di perangkat.",
                            },
                          };
                        }

                        if (call.name === "list_alarms") {
                          const ack = await requestClientAlarmAction({ action: "list" });
                          return {
                            id: call.id,
                            name: call.name,
                            response: {
                              ...ack,
                              instruction:
                                "Bacakan daftar alarm aktif secara ringkas dalam nada dingin Red Queen.",
                            },
                          };
                        }

                        if (call.name === "delete_alarm") {
                          const args = (call.args ?? {}) as Record<string, unknown>;
                          const target =
                            typeof args.target === "string" ? args.target.trim().slice(0, 80) : "";
                          if (!target) {
                            return {
                              id: call.id,
                              name: call.name,
                              response: {
                                ok: false,
                                error: "Sebutkan jam atau label alarm yang ingin dihapus.",
                              },
                            };
                          }
                          const ack = await requestClientAlarmAction({
                            action: "delete",
                            target,
                          });
                          return {
                            id: call.id,
                            name: call.name,
                            response: {
                              ...ack,
                              instruction:
                                ack.ok === true
                                  ? "Konfirmasi singkat bahwa alarm tersebut telah dihapus."
                                  : "Sampaikan dengan tenang bahwa alarm yang dimaksud tidak ditemukan.",
                            },
                          };
                        }

                        if (call.name === "web_search") {
                          const args = (call.args ?? {}) as Record<string, unknown>;
                          const query = sanitizeSearchQuery(args.query);
                          if (!query) {
                            return {
                              id: call.id,
                              name: call.name,
                              response: {
                                ok: false,
                                error: "Kata kunci pencarian tidak valid atau terlalu pendek.",
                              },
                            };
                          }
                          if (!searchLimiter.tryAcquire()) {
                            return {
                              id: call.id,
                              name: call.name,
                              response: {
                                ok: false,
                                error: "Batas pencarian web per menit telah tercapai. Tunggu sebentar.",
                              },
                            };
                          }

                          sendJson(clientWs, {
                            type: "search_status",
                            active: true,
                            query,
                          });

                          try {
                            const { summary, sources, images } = await runWebSearch(query);
                            if (!closedByClient && (sources.length > 0 || images.length > 0 || summary)) {
                              sendJson(clientWs, {
                                type: "search_results",
                                query,
                                summary,
                                sources,
                                images,
                              });
                            }
                            return {
                              id: call.id,
                              name: call.name,
                              response: {
                                ok: true,
                                query,
                                summary,
                                sourcesCount: sources.length,
                                imagesCount: images.length,
                                instruction:
                                  "Sampaikan intisari temuan ini secara lisan dalam 1-3 kalimat singkat dan dingin sebagai Red Queen. Jangan membacakan URL mentah karena tautan sumber dan gambar sudah ditampilkan di panel sistem sebelah kiri layar The Creator.",
                              },
                            };
                          } catch (searchErr) {
                            console.error("[Live] web_search error:", searchErr);
                            return {
                              id: call.id,
                              name: call.name,
                              response: {
                                ok: false,
                                query,
                                error: formatGeminiError(searchErr),
                                instruction:
                                  "Beritahu The Creator secara jujur dan tenang bahwa pencarian web sedang gagal tanpa mengarang hasil.",
                              },
                            };
                          } finally {
                            if (!closedByClient) {
                              sendJson(clientWs, {
                                type: "search_status",
                                active: false,
                                query,
                              });
                            }
                          }
                        }

                        if (call.name === "browse_url") {
                          const args = (call.args ?? {}) as Record<string, unknown>;
                          const safeUrl = parseSafePublicUrl(args.url);
                          if (!safeUrl) {
                            return {
                              id: call.id,
                              name: call.name,
                              response: {
                                ok: false,
                                error: "Hanya URL publik diawali https:// yang diizinkan untuk dibaca.",
                              },
                            };
                          }
                          if (!searchLimiter.tryAcquire()) {
                            return {
                              id: call.id,
                              name: call.name,
                              response: {
                                ok: false,
                                error: "Batas akses halaman web per menit telah tercapai. Tunggu sebentar.",
                              },
                            };
                          }

                          const urlStr = safeUrl.toString();
                          const focus = sanitizeSearchQuery(args.focus, 180);
                          const label = extractDomainLabel(urlStr);

                          sendJson(clientWs, {
                            type: "search_status",
                            active: true,
                            query: focus || `Membaca ${label}`,
                            url: urlStr,
                          });

                          try {
                            const { summary, sources, images } = await runBrowseUrl(safeUrl, focus);
                            if (!closedByClient && (sources.length > 0 || images.length > 0 || summary)) {
                              sendJson(clientWs, {
                                type: "search_results",
                                query: focus || label,
                                url: urlStr,
                                summary,
                                sources,
                                images,
                              });
                            }
                            return {
                              id: call.id,
                              name: call.name,
                              response: {
                                ok: true,
                                url: urlStr,
                                summary,
                                sourcesCount: sources.length,
                                imagesCount: images.length,
                                instruction:
                                  "Sampaikan intisari halaman ini secara lisan dalam 1-3 kalimat dingin dan padat tanpa membacakan URL mentah.",
                              },
                            };
                          } catch (browseErr) {
                            console.error("[Live] browse_url error:", browseErr);
                            return {
                              id: call.id,
                              name: call.name,
                              response: {
                                ok: false,
                                url: urlStr,
                                error: formatGeminiError(browseErr),
                                instruction:
                                  "Beritahu The Creator secara jujur bahwa halaman tersebut gagal dibaca tanpa mengarang isinya.",
                              },
                            };
                          } finally {
                            if (!closedByClient) {
                              sendJson(clientWs, {
                                type: "search_status",
                                active: false,
                                query: focus || `Membaca ${label}`,
                                url: urlStr,
                              });
                            }
                          }
                        }

                        if (call.name === "search_images") {
                          const args = (call.args ?? {}) as Record<string, unknown>;
                          const query = sanitizeSearchQuery(args.query);
                          if (!query) {
                            return {
                              id: call.id,
                              name: call.name,
                              response: {
                                ok: false,
                                error: "Kata kunci pencarian gambar tidak valid.",
                              },
                            };
                          }
                          if (!searchLimiter.tryAcquire()) {
                            return {
                              id: call.id,
                              name: call.name,
                              response: {
                                ok: false,
                                error: "Batas pencarian per menit telah tercapai. Tunggu sebentar.",
                              },
                            };
                          }

                          sendJson(clientWs, {
                            type: "search_status",
                            active: true,
                            query,
                          });

                          try {
                            const images = await fetchWebImages(query, 6);
                            const seenSources = new Set<string>();
                            const sources: SearchSource[] = [];
                            for (const img of images) {
                              if (!seenSources.has(img.sourceUrl)) {
                                seenSources.add(img.sourceUrl);
                                sources.push({
                                  title: img.title,
                                  url: img.sourceUrl,
                                  domain: img.domain,
                                });
                              }
                            }
                            const summary =
                              images.length > 0
                                ? `Menampilkan ${images.length} gambar hasil penelusuran browser untuk "${query}".`
                                : `Tidak ditemukan gambar publik yang sesuai di browser untuk "${query}".`;

                            if (!closedByClient && images.length > 0) {
                              sendJson(clientWs, {
                                type: "search_results",
                                query,
                                summary,
                                sources: sources.slice(0, 6),
                                images,
                              });
                            }
                            return {
                              id: call.id,
                              name: call.name,
                              response: {
                                ok: images.length > 0,
                                query,
                                imagesCount: images.length,
                                titles: images.map((i) => i.title),
                                instruction:
                                  images.length > 0
                                    ? "Gambar sudah muncul sementara di panel sebelah kiri layar The Creator. Berikan komentar singkat dan dingin dalam 1-2 kalimat."
                                    : "Beritahu The Creator dengan jujur bahwa gambar yang relevan tidak ditemukan di browser tanpa mengarang.",
                              },
                            };
                          } catch (imgErr) {
                            console.error("[Live] search_images error:", imgErr);
                            return {
                              id: call.id,
                              name: call.name,
                              response: {
                                ok: false,
                                query,
                                error: "Gagal mengambil gambar dari browser.",
                              },
                            };
                          } finally {
                            if (!closedByClient) {
                              sendJson(clientWs, {
                                type: "search_status",
                                active: false,
                                query,
                              });
                            }
                          }
                        }

                        return {
                          id: call.id,
                          name: call.name,
                          response: { error: "Fungsi tidak dikenali." },
                        };
                      }),
                    );

                    const sess = await sessionPromise;
                    if (!closedByClient && liveSession === sess) {
                      sess.sendToolResponse({ functionResponses: responses });
                    }
                  } catch (toolErr) {
                    console.error("[Live] sendToolResponse error:", toolErr);
                  }
                })();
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
            if (closedByClient || !liveSession) break;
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

      // Optional initial memory & alarm hydration sent immediately on socket open.
      if (msgType === "init_memory" && !initStarted) {
        memoryContext = sanitizeMemoryContext(msg.context);
        alarmContext = sanitizeMemoryContext(msg.alarmContext).slice(0, 1200);
        void startUpstreamSession();
        return;
      }

      if (msgType === "alarm_ack" && typeof msg.requestId === "string") {
        const pending = pendingAlarmAcks.get(msg.requestId);
        if (pending) {
          pendingAlarmAcks.delete(msg.requestId);
          clearTimeout(pending.timer);
          const result =
            msg.result && typeof msg.result === "object"
              ? (msg.result as Record<string, unknown>)
              : { ok: false };
          pending.resolve(result);
        }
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
            gesture: typeof msg.gesture === "string" ? normalizeGesture(msg.gesture) : "none",
            intensity: 0.9,
            durationSec: 6,
          });
        }
      }
    });

    clientWs.on("close", () => {
      closedByClient = true;
      if (initTimer) clearTimeout(initTimer);
      clearPendingAlarmAcks();
      closeUpstream();
    });

    clientWs.on("error", () => {
      closedByClient = true;
      if (initTimer) clearTimeout(initTimer);
      clearPendingAlarmAcks();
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
