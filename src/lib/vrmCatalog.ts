export interface VrmModelOption {
  id: string;
  name: string;
  sourceRepo: string;
  description: string;
  url: string;
  sizeLabel: string;
}

export const GITHUB_VRM_MODELS: readonly VrmModelOption[] = [
  {
    id: "alicia-solid",
    name: "Alicia Solid",
    sourceRepo: "vrm-c/UniVRM",
    description: "Model anime cewek klasik ringan dengan ekspresi lengkap.",
    url: "https://raw.githubusercontent.com/vrm-c/UniVRM/master/Tests/Models/Alicia_vrm-0.51/AliciaSolid_vrm-0.51.vrm",
    sizeLabel: "7.9 MB",
  },
  {
    id: "avatar-sample-a",
    name: "VRoid Sample A",
    sourceRepo: "madjin/vrm-samples",
    description: "Avatar anime cewek modern dari pixiv/VRoid Project.",
    url: "https://raw.githubusercontent.com/madjin/vrm-samples/master/vroid/stable/AvatarSample_A.vrm",
    sizeLabel: "15.1 MB",
  },
  {
    id: "avatar-sample-b",
    name: "VRoid Sample B",
    sourceRepo: "madjin/vrm-samples",
    description: "Varian anime cewek dengan jaket kasual dari VRoid Project.",
    url: "https://raw.githubusercontent.com/madjin/vrm-samples/master/vroid/stable/AvatarSample_B.vrm",
    sizeLabel: "15.4 MB",
  },
  {
    id: "avatar-sample-c",
    name: "VRoid Sample C",
    sourceRepo: "madjin/vrm-samples",
    description: "Varian anime cewek alternatif dari VRoid Project.",
    url: "https://raw.githubusercontent.com/madjin/vrm-samples/master/vroid/stable/AvatarSample_C.vrm",
    sizeLabel: "13.1 MB",
  },
  {
    id: "seed-san",
    name: "Seed-san",
    sourceRepo: "vrm-c/vrm-specification",
    description: "Model referensi resmi dari spesifikasi VRM.",
    url: "https://raw.githubusercontent.com/vrm-c/vrm-specification/master/samples/Seed-san/vrm/Seed-san.vrm",
    sizeLabel: "10.9 MB",
  },
  {
    id: "three-vrm-sample",
    name: "VRM 1.0 Sample",
    sourceRepo: "pixiv/three-vrm",
    description: "Sampel resmi VRM 1.0 dari repositori pixiv/three-vrm.",
    url: "https://raw.githubusercontent.com/pixiv/three-vrm/dev/packages/three-vrm/examples/models/VRM1_Constraint_Twist_Sample.vrm",
    sizeLabel: "10.8 MB",
  },
] as const;

export const DEFAULT_VRM_MODEL = GITHUB_VRM_MODELS[0];

/**
 * Converts a GitHub blob URL or raw URL to a normalized raw.githubusercontent.com URL
 * if applicable, or validates that a custom URL is strictly safe https:// ending in .vrm.
 */
export function normalizeGithubVrmUrl(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 1024) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") return null;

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

  // Block loopback / private hosts.
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "0.0.0.0" ||
    host.startsWith("10.") ||
    host.startsWith("192.168.") ||
    host.startsWith("169.254.") ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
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
