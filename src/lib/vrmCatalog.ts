export type VrmCategory = "red-queen" | "genshin" | "chibi" | "anime";

export interface VrmModelOption {
  id: string;
  name: string;
  category: VrmCategory;
  sourceRepo: string;
  description: string;
  license: string;
  tag?: string;
  url: string;
  sizeLabel: string;
}

export const GITHUB_VRM_MODELS: readonly VrmModelOption[] = [
  {
    id: "akane-red-queen",
    name: "Akane (Tema Merah)",
    category: "red-queen",
    sourceRepo: "Xenoah/TenTenV",
    description:
      "Karakter anime Jepang CC0 (茜犬): rambut cokelat gelap dengan jepit merah, mata merah menyala, dan jaket hitam-merah. Ikon utama Red Queen.",
    license: "CC0",
    tag: "Red Queen",
    url: "https://raw.githubusercontent.com/Xenoah/TenTenV/main/apps/client/src/assets/avatars/akane.vrm",
    sizeLabel: "23.2 MB",
  },
  {
    id: "singer-copper",
    name: "Singer (Rambut Merah-Tembaga)",
    category: "red-queen",
    sourceRepo: "founden-bot/free-vrm-avatars",
    description:
      "Karakter anime Jepang cewek berambut twin-tail merah-oranye/tembaga dengan gaun panggung hijau-krem. Kredit: Almighty.",
    license: "CC-BY (Almighty)",
    tag: "Rambut Merah",
    url: "https://raw.githubusercontent.com/founden-bot/free-vrm-avatars/main/avatars/singer.vrm",
    sizeLabel: "7.9 MB",
  },
  {
    id: "fox-copper",
    name: "Fox Girl (Rambut Merah-Tembaga)",
    category: "red-queen",
    sourceRepo: "founden-bot/free-vrm-avatars",
    description:
      "Anime cewek petualang bertelinga rubah dengan rambut pendek merah-tembaga yang ringan dan ekspresif. Kredit: Almighty.",
    license: "CC-BY (Almighty)",
    tag: "Rambut Merah",
    url: "https://raw.githubusercontent.com/founden-bot/free-vrm-avatars/main/avatars/fox.vrm",
    sizeLabel: "11.2 MB",
  },
  {
    id: "sheep-miko",
    name: "Miko Crimson (Kimono Merah)",
    category: "red-queen",
    sourceRepo: "founden-bot/free-vrm-avatars",
    description:
      "Anime Jepang bertema kimono miko merah-putih dengan sepatu bot merah. Kredit: Almighty.",
    license: "CC-BY (Almighty)",
    tag: "Kimono Merah",
    url: "https://raw.githubusercontent.com/founden-bot/free-vrm-avatars/main/avatars/sheepgirl.vrm",
    sizeLabel: "7.7 MB",
  },
  // --- Genshin Impact (Model Wanita Terverifikasi dari GitHub) ---
  {
    id: "genshin-furina",
    name: "Furina (Genshin Impact)",
    category: "genshin",
    sourceRepo: "banggips/furina",
    description:
      "Hydro Archon dari Fontaine dengan kostum bangsawan biru-putih lengkap dan 50 morph ekspresi wajah & gerak bibir penuh.",
    license: "Fan / HoYoverse",
    tag: "Genshin",
    url: "https://raw.githubusercontent.com/banggips/furina/main/model.vrm",
    sizeLabel: "33.0 MB",
  },
  {
    id: "genshin-nahida",
    name: "Nahida (Genshin Impact)",
    category: "genshin",
    sourceRepo: "Nekoluna-dot/GI-Engine",
    description:
      "Dendro Archon (Lesser Lord Kusanali) dari Sumeru dengan gaun putih-hijau, ornamen daun, dan proporsi tubuh mungil ekspresif.",
    license: "Fan / HoYoverse",
    tag: "Genshin",
    url: "https://raw.githubusercontent.com/Nekoluna-dot/GI-Engine/master/CustomModels/default.vrm",
    sizeLabel: "12.2 MB",
  },
  {
    id: "genshin-klee",
    name: "Klee (Genshin Impact)",
    category: "genshin",
    sourceRepo: "v-idol/vidol-agent-klee",
    description:
      "Spark Knight Knights of Favonius dengan topi baret & mantel merah menyala yang senada dengan persona Red Queen.",
    license: "Fan / HoYoverse (Zero)",
    tag: "Genshin",
    url: "https://raw.githubusercontent.com/v-idol/vidol-agent-klee/main/model.vrm",
    sizeLabel: "8.4 MB",
  },
  {
    id: "genshin-columbina",
    name: "Columbina (Genshin Impact)",
    category: "genshin",
    sourceRepo: "Nekoluna-dot/GI-Engine",
    description:
      "Damselette (Fatui Harbinger) dengan jubah bersayap dan aksesori kepala perak yang anggun serta fisika kain halus.",
    license: "Fan / HoYoverse",
    tag: "Genshin",
    url: "https://raw.githubusercontent.com/Nekoluna-dot/GI-Engine/master/CustomModels/2046638781470791277.vrm",
    sizeLabel: "16.6 MB",
  },
  // --- Karakter Cewek Anime Versi Chibi (6 Jenis Terverifikasi dari GitHub) ---
  {
    id: "chibi-whale-chan",
    name: "Whale-chan (Chibi)",
    category: "chibi",
    sourceRepo: "neko-legends/whale-chan",
    description:
      "Chibi maid VRM 1.0 bertema paus laut dengan rambut biru gradasi, ekor paus, dan ekspresi wajah lembut.",
    license: "Open / CC-BY",
    tag: "Chibi",
    url: "https://raw.githubusercontent.com/neko-legends/whale-chan/main/Whale-chan.vrm",
    sizeLabel: "22.8 MB",
  },
  {
    id: "chibi-ms-wei",
    name: "Ms. Wei (Chibi Crimson)",
    category: "chibi",
    sourceRepo: "shadowjohn/my_vrm_mascot",
    description:
      "Chibi Q-version VRM 1.0 berambut merah-crimson bergelombang dengan setelan jas rapi dan klip rambut segitiga.",
    license: "Open VRM 1.0",
    tag: "Chibi",
    url: "https://raw.githubusercontent.com/shadowjohn/my_vrm_mascot/main/models/mswei-q-show.vrm",
    sizeLabel: "7.7 MB",
  },
  {
    id: "chibi-xiaomi",
    name: "Xiaomi (Chibi Cat-Ear)",
    category: "chibi",
    sourceRepo: "shadowjohn/my_vrm_mascot",
    description:
      "Chibi gadis anime VRM 1.0 berkacamata dengan headphone telinga kucing, jaket kasual, dan gantungan beruang.",
    license: "Open VRM 1.0",
    tag: "Chibi Ringan",
    url: "https://raw.githubusercontent.com/shadowjohn/my_vrm_mascot/main/models/xiaomi.vrm",
    sizeLabel: "3.0 MB",
  },
  {
    id: "chibi-indigo",
    name: "Indigo (Chibi)",
    category: "chibi",
    sourceRepo: "Ekko82/indigo-chibi",
    description:
      "Chibi VRM 1.0 berambut nila gelap dengan mantel blazer dan dasi formal yang ekspresif.",
    license: "MIT / Open",
    tag: "Chibi",
    url: "https://raw.githubusercontent.com/Ekko82/indigo-chibi/main/Indigo.vrm",
    sizeLabel: "4.7 MB",
  },
  {
    id: "chibi-godette",
    name: "Godette (Chibi Super Ringan)",
    category: "chibi",
    sourceRepo: "V-Sekai/godot-vrm",
    description:
      "Chibi anime cewek super ringan (0.6 MB) berambut biru ikat dua gaya cel-shaded dengan ekspresi lengkap.",
    license: "CC-BY",
    tag: "Chibi Ringan",
    url: "https://raw.githubusercontent.com/V-Sekai/godot-vrm/master/vrm_samples/Godette_vrm_v4.vrm",
    sizeLabel: "0.6 MB",
  },
  {
    id: "chibi-mimi",
    name: "Mimi (Petite Chibi)",
    category: "chibi",
    sourceRepo: "v-idol/vidol-agent-mimi",
    description:
      "Karakter cewek petite bertubuh mungil dengan rambut twin-tail cokelat keemasan, hoodie pink, dan rok kotak.",
    license: "Open VRM",
    tag: "Chibi Petite",
    url: "https://raw.githubusercontent.com/v-idol/vidol-agent-mimi/main/model.vrm",
    sizeLabel: "13.2 MB",
  },
  // --- Koleksi Anime Tambahan ---
  {
    id: "anime-bronya",
    name: "Bronya (Honkai: Star Rail)",
    category: "anime",
    sourceRepo: "v-idol/vidol-agent-bronya",
    description:
      "Model anime 3D Bronya Rand dari Honkai: Star Rail dengan seragam Belobog detail dan fisika pita dinamis.",
    license: "Fan / HoYoverse",
    tag: "HoYoverse",
    url: "https://raw.githubusercontent.com/v-idol/vidol-agent-bronya/main/model.vrm",
    sizeLabel: "13.4 MB",
  },
  {
    id: "anime-lilia",
    name: "Lilia (Cat-Ear Sweater)",
    category: "anime",
    sourceRepo: "v-idol/vidol-agent-lilia",
    description:
      "Gadis anime bertelinga kucing dengan rambut pink panjang, mata merah delima, dan sweter rajut lembut.",
    license: "Open VRM",
    tag: "Cat-Ear",
    url: "https://raw.githubusercontent.com/v-idol/vidol-agent-lilia/main/model.vrm",
    sizeLabel: "19.1 MB",
  },
  {
    id: "singer-stage",
    name: "Singer Stage (Super Ringan)",
    category: "anime",
    sourceRepo: "founden-bot/free-vrm-avatars",
    description:
      "Varian kostum panggung yang sangat ringan dan cepat dimuat untuk perangkat mobile. Kredit: Almighty.",
    license: "CC-BY (Almighty)",
    tag: "Ringan",
    url: "https://raw.githubusercontent.com/founden-bot/free-vrm-avatars/main/avatars/singer-stage.vrm",
    sizeLabel: "3.6 MB",
  },
  {
    id: "alicia-solid",
    name: "Alicia Solid",
    category: "anime",
    sourceRepo: "vrm-c/UniVRM",
    description: "Model anime cewek Jepang klasik berambut pirang yang ringan dengan ekspresi lengkap.",
    license: "CC / Open",
    tag: "Ringan",
    url: "https://raw.githubusercontent.com/vrm-c/UniVRM/master/Tests/Models/Alicia_vrm-0.51/AliciaSolid_vrm-0.51.vrm",
    sizeLabel: "7.9 MB",
  },
  {
    id: "sendagaya-shino",
    name: "Sendagaya Shino",
    category: "anime",
    sourceRepo: "madjin/vrm-samples",
    description: "Karakter siswi Jepang berambut hitam panjang dari VRoid Studio (CC0).",
    license: "CC0",
    url: "https://raw.githubusercontent.com/madjin/vrm-samples/master/vroid/beta/Sendagaya_Shino.vrm",
    sizeLabel: "15.1 MB",
  },
  {
    id: "darkness-shibu",
    name: "Darkness Shibu",
    category: "anime",
    sourceRepo: "madjin/vrm-samples",
    description: "Varian gothic gelap resmi dari sampel VRoid Studio (CC0).",
    license: "CC0",
    url: "https://raw.githubusercontent.com/madjin/vrm-samples/master/vroid/beta/Darkness_Shibu.vrm",
    sizeLabel: "20.4 MB",
  },
  {
    id: "sendagaya-shibu",
    name: "Sendagaya Shibu",
    category: "anime",
    sourceRepo: "madjin/vrm-samples",
    description: "Karakter anime cewek klasik dari sampel VRoid Studio (CC0).",
    license: "CC0",
    url: "https://raw.githubusercontent.com/madjin/vrm-samples/master/vroid/beta/Sendagaya_Shibu.vrm",
    sizeLabel: "17.0 MB",
  },
  {
    id: "victoria-rubin",
    name: "Victoria Rubin",
    category: "anime",
    sourceRepo: "madjin/vrm-samples",
    description: "Karakter bangsawan anime berambut pirang lembut dan bermata biru dari VRoid Studio (CC0).",
    license: "CC0",
    url: "https://raw.githubusercontent.com/madjin/vrm-samples/master/vroid/beta/Victoria_Rubin.vrm",
    sizeLabel: "15.5 MB",
  },
  {
    id: "sakurada-fumiriya",
    name: "Sakurada Fumiriya",
    category: "anime",
    sourceRepo: "madjin/vrm-samples",
    description: "Karakter anime cewek berambut cokelat muda semi-panjang dari VRoid Studio (CC0).",
    license: "CC0",
    url: "https://raw.githubusercontent.com/madjin/vrm-samples/master/vroid/beta/Sakurada_Fumiriya.vrm",
    sizeLabel: "19.3 MB",
  },
  {
    id: "vita",
    name: "Vita",
    category: "anime",
    sourceRepo: "madjin/vrm-samples",
    description: "Karakter anime cewek kasual dari lini resmi VRoid Studio (CC0).",
    license: "CC0",
    url: "https://raw.githubusercontent.com/madjin/vrm-samples/master/vroid/beta/Vita.vrm",
    sizeLabel: "14.4 MB",
  },
  {
    id: "vivi",
    name: "Vivi",
    category: "anime",
    sourceRepo: "madjin/vrm-samples",
    description: "Karakter anime cewek energik dari lini resmi VRoid Studio (CC0).",
    license: "CC0",
    url: "https://raw.githubusercontent.com/madjin/vrm-samples/master/vroid/beta/Vivi.vrm",
    sizeLabel: "18.1 MB",
  },
  {
    id: "avatar-sample-a",
    name: "VRoid Sample A",
    category: "anime",
    sourceRepo: "madjin/vrm-samples",
    description: "Avatar anime cewek modern dari pixiv/VRoid Project.",
    license: "CC0",
    url: "https://raw.githubusercontent.com/madjin/vrm-samples/master/vroid/stable/AvatarSample_A.vrm",
    sizeLabel: "15.1 MB",
  },
  {
    id: "avatar-sample-b",
    name: "VRoid Sample B",
    category: "anime",
    sourceRepo: "madjin/vrm-samples",
    description: "Varian anime cewek dengan jaket kasual dari VRoid Project.",
    license: "CC0",
    url: "https://raw.githubusercontent.com/madjin/vrm-samples/master/vroid/stable/AvatarSample_B.vrm",
    sizeLabel: "15.4 MB",
  },
  {
    id: "avatar-sample-c",
    name: "VRoid Sample C",
    category: "anime",
    sourceRepo: "madjin/vrm-samples",
    description: "Varian anime cewek alternatif dari VRoid Project.",
    license: "CC0",
    url: "https://raw.githubusercontent.com/madjin/vrm-samples/master/vroid/stable/AvatarSample_C.vrm",
    sizeLabel: "13.1 MB",
  },
  {
    id: "seed-san",
    name: "Seed-san",
    category: "anime",
    sourceRepo: "vrm-c/vrm-specification",
    description: "Model referensi resmi dari spesifikasi VRM.",
    license: "CC0",
    url: "https://raw.githubusercontent.com/vrm-c/vrm-specification/master/samples/Seed-san/vrm/Seed-san.vrm",
    sizeLabel: "10.9 MB",
  },
  {
    id: "three-vrm-sample",
    name: "VRM 1.0 Sample",
    category: "anime",
    sourceRepo: "pixiv/three-vrm",
    description: "Sampel resmi VRM 1.0 dari repositori pixiv/three-vrm.",
    license: "MIT / Open",
    url: "https://raw.githubusercontent.com/pixiv/three-vrm/dev/packages/three-vrm/examples/models/VRM1_Constraint_Twist_Sample.vrm",
    sizeLabel: "10.8 MB",
  },
] as const;

// Default to Singer (Japanese anime girl with copper-red hair, fast 7.9 MB load) so Red Queen
// opens quickly with red-toned hair! Users can also pick Akane (crimson eyes, red/black CC0) right at the top.
export const DEFAULT_VRM_MODEL =
  GITHUB_VRM_MODELS.find((m) => m.id === "singer-copper") ?? GITHUB_VRM_MODELS[0];

function isBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "::" ||
    host.startsWith("10.") ||
    host.startsWith("192.168.") ||
    host.startsWith("169.254.") ||
    host.startsWith("fe80:") ||
    host.startsWith("fc") ||
    host.startsWith("fd") ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    /^::ffff:127\./.test(host)
  ) {
    return true;
  }
  return false;
}

/**
 * Converts a GitHub blob URL or raw URL to a normalized raw.githubusercontent.com URL
 * if applicable, or validates that a custom URL is strictly safe https:// ending in .vrm.
 */
export function normalizeGithubVrmUrl(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 1024) return null;
  if (/(^|\/)\.\.(\/|$)|%2e%2e/i.test(trimmed)) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== "443") return null;
  if (parsed.pathname.includes("..")) return null;

  // Convert github.com/<owner>/<repo>/blob/<branch>/<path>.vrm -> raw.githubusercontent.com
  if (parsed.hostname === "github.com") {
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts.length >= 5 && parts[2] === "blob") {
      const owner = parts[0];
      const repo = parts[1];
      const branch = parts[3];
      const rest = parts.slice(4).join("/");
      const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${rest}`;
      return rawUrl.toLowerCase().endsWith(".vrm") ? rawUrl : null;
    }
    return null;
  }

  if (!parsed.pathname.toLowerCase().endsWith(".vrm")) {
    return null;
  }

  if (isBlockedHost(parsed.hostname)) {
    return null;
  }

  return parsed.toString();
}

/**
 * Produces a jsDelivr CDN mirror URL for a raw.githubusercontent.com asset.
 */
export function toJsDelivrMirror(rawGithubUrl: string): string | null {
  try {
    const parsed = new URL(rawGithubUrl);
    if (parsed.hostname !== "raw.githubusercontent.com") return null;
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts.length < 4) return null;
    const [owner, repo, branch, ...pathParts] = parts;
    return `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${branch}/${pathParts.join("/")}`;
  } catch {
    return null;
  }
}

export function buildVrmCandidateUrls(primaryUrl: string): string[] {
  const candidates: string[] = [primaryUrl];
  const mirror = toJsDelivrMirror(primaryUrl);
  if (mirror) candidates.push(mirror);
  try {
    const host = new URL(primaryUrl).hostname.toLowerCase();
    if (
      host === "raw.githubusercontent.com" ||
      host === "cdn.jsdelivr.net" ||
      host === "objects.githubusercontent.com"
    ) {
      candidates.push(`/api/vrm-proxy?url=${encodeURIComponent(primaryUrl)}`);
    }
  } catch {
    // ignore invalid blob URLs
  }
  return candidates;
}
