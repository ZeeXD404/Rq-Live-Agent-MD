export interface SearchSource {
  title: string;
  url: string;
  domain: string;
}

const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export function sanitizeSearchQuery(raw: unknown, maxLen = 300): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(CONTROL_CHARS_RE, " ").replace(/\s+/g, " ").trim();
  if (cleaned.length < 2) return null;
  return cleaned.slice(0, maxLen);
}

export function sanitizeCitationUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (parsed.username || parsed.password) return null;
    if (!parsed.hostname) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function extractDomainLabel(urlStr: string): string {
  try {
    return new URL(urlStr).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return urlStr;
  }
}

function isBlockedIpv4Parts(parts: number[]): boolean {
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // private RFC1918
  if (a === 192 && b === 168) return true; // private RFC1918
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isBlockedHostname(hostnameRaw: string): boolean {
  const hostname = hostnameRaw.toLowerCase().replace(/\.$/, "");
  if (!hostname) return true;

  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".home.arpa")
  ) {
    return true;
  }

  // Reject single-label internal hostnames (no dot) except none allowed.
  if (!hostname.includes(".") && !hostname.includes(":")) {
    return true;
  }

  // IPv6 bracketed literal check (URL.hostname preserves brackets in Node).
  if (hostname.startsWith("[") && hostname.endsWith("]")) {
    const ipv6 = hostname.slice(1, -1).toLowerCase();
    if (ipv6 === "::" || ipv6 === "::1" || /^0+(:0+)*:0*[01]$/.test(ipv6)) return true;
    if (ipv6.startsWith("fe8") || ipv6.startsWith("fe9") || ipv6.startsWith("fea") || ipv6.startsWith("feb")) {
      return true; // link-local fe80::/10
    }
    if (ipv6.startsWith("fc") || ipv6.startsWith("fd") || ipv6.startsWith("ff")) {
      return true; // ULA fc00::/7 or multicast ff00::/8
    }
    if (ipv6.startsWith("::ffff:")) {
      const mapped = ipv6.slice(7);
      if (/^\d{1,3}(\.\d{1,3}){3}$/.test(mapped)) {
        return isBlockedIpv4Parts(mapped.split(".").map(Number));
      }
      return true;
    }
    return false;
  }

  // Standard dotted-quad IPv4 check.
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname)) {
    return isBlockedIpv4Parts(hostname.split(".").map(Number));
  }

  // Reject hex/octal/integer/shortened numeric IP obfuscation forms (e.g. 0x7f000001, 2130706433, 127.1, 0177.0.0.1).
  const labels = hostname.split(".");
  if (labels.length >= 1 && labels.length <= 4 && labels.every((lbl) => /^(0x[0-9a-f]+|\d+)$/i.test(lbl))) {
    return true;
  }

  return false;
}

/**
 * Validates a user- or model-supplied URL before passing it to url_context browsing.
 * Allows only public HTTPS URLs on default port 443 with no embedded credentials.
 */
export function parseSafePublicUrl(raw: unknown): URL | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  if (CONTROL_CHARS_RE.test(trimmed)) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.port && parsed.port !== "443") return null;
    if (isBlockedHostname(parsed.hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

interface AnnotationLike {
  type?: unknown;
  url?: unknown;
  title?: unknown;
}

interface ContentBlockLike {
  type?: unknown;
  annotations?: unknown;
}

interface StepLike {
  type?: unknown;
  content?: unknown;
}

export function extractGroundedSources(steps: unknown, maxSources = 8): SearchSource[] {
  if (!Array.isArray(steps)) return [];

  const seen = new Set<string>();
  const sources: SearchSource[] = [];

  for (const rawStep of steps) {
    if (!rawStep || typeof rawStep !== "object") continue;
    const step = rawStep as StepLike;
    if (step.type !== "model_output" || !Array.isArray(step.content)) continue;

    for (const rawBlock of step.content) {
      if (!rawBlock || typeof rawBlock !== "object") continue;
      const block = rawBlock as ContentBlockLike;
      if (block.type !== "text" || !Array.isArray(block.annotations)) continue;

      for (const rawAnn of block.annotations) {
        if (!rawAnn || typeof rawAnn !== "object") continue;
        const ann = rawAnn as AnnotationLike;
        if (ann.type !== "url_citation") continue;

        const safeUrl = sanitizeCitationUrl(ann.url);
        if (!safeUrl || seen.has(safeUrl)) continue;
        seen.add(safeUrl);

        const domain = extractDomainLabel(safeUrl);
        const rawTitle =
          typeof ann.title === "string"
            ? ann.title.replace(CONTROL_CHARS_RE, " ").replace(/\s+/g, " ").trim()
            : "";

        sources.push({
          title: rawTitle.slice(0, 120) || domain,
          url: safeUrl,
          domain,
        });

        if (sources.length >= maxSources) {
          return sources;
        }
      }
    }
  }

  return sources;
}

export function formatSearchToolSummary(
  text: string,
  maxChars = 1100,
): string {
  const cleaned = text.replace(CONTROL_CHARS_RE, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  if (cleaned.length <= maxChars) return cleaned;
  const sliced = cleaned.slice(0, maxChars);
  const lastSpace = sliced.lastIndexOf(" ");
  return `${(lastSpace > maxChars * 0.7 ? sliced.slice(0, lastSpace) : sliced).trim()}…`;
}

export interface LiveWebSnippet {
  title: string;
  url: string;
  domain: string;
  snippet: string;
  publishedAt?: string;
}

export function decodeXmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    });
}

export function stripHtmlTags(input: string): string {
  return decodeXmlEntities(input)
    .replace(/<[^>]+>/g, " ")
    .replace(CONTROL_CHARS_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseGoogleNewsRss(xml: string, maxItems = 5): LiveWebSnippet[] {
  if (typeof xml !== "string" || !xml) return [];
  const items: LiveWebSnippet[] = [];
  const seen = new Set<string>();
  const itemMatches = xml.match(/<item>[\s\S]*?<\/item>/gi) ?? [];

  for (const itemXml of itemMatches) {
    const titleRaw = itemXml.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "";
    const linkRaw = itemXml.match(/<link>([\s\S]*?)<\/link>/i)?.[1] ?? "";
    const pubDateRaw = itemXml.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] ?? "";
    const sourceRaw = itemXml.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] ?? "";

    const safeUrl = sanitizeCitationUrl(decodeXmlEntities(linkRaw).trim());
    if (!safeUrl || seen.has(safeUrl)) continue;
    seen.add(safeUrl);

    const title = stripHtmlTags(titleRaw).slice(0, 140);
    if (!title) continue;
    const publisher = stripHtmlTags(sourceRaw).slice(0, 80);
    const publishedAt = stripHtmlTags(pubDateRaw).slice(0, 60);
    const domain = publisher || extractDomainLabel(safeUrl);

    items.push({
      title,
      url: safeUrl,
      domain,
      snippet: publisher
        ? `${title} (Sumber: ${publisher}${publishedAt ? `, ${publishedAt}` : ""})`
        : title,
      ...(publishedAt ? { publishedAt } : {}),
    });

    if (items.length >= maxItems) break;
  }

  return items;
}

export function parseWikipediaSearchResults(
  payload: unknown,
  lang: "id" | "en",
  maxItems = 3,
): LiveWebSnippet[] {
  if (!payload || typeof payload !== "object") return [];
  const queryObj = (payload as Record<string, unknown>).query;
  if (!queryObj || typeof queryObj !== "object") return [];
  const searchArr = (queryObj as Record<string, unknown>).search;
  if (!Array.isArray(searchArr)) return [];

  const items: LiveWebSnippet[] = [];
  for (const entry of searchArr) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    const title = typeof obj.title === "string" ? stripHtmlTags(obj.title).slice(0, 120) : "";
    const rawSnippet = typeof obj.snippet === "string" ? stripHtmlTags(obj.snippet).slice(0, 320) : "";
    if (!title) continue;

    const url = `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;
    items.push({
      title,
      url,
      domain: `${lang}.wikipedia.org`,
      snippet: rawSnippet || title,
    });

    if (items.length >= maxItems) break;
  }

  return items;
}

export interface SearchImage {
  url: string;
  thumbUrl: string;
  title: string;
  sourceUrl: string;
  domain: string;
}

const BLOCKED_IMAGE_EXT_RE = /\.(svg|ico|cur|bmp|tiff?)(\?|$)/i;
const TRACKING_IMAGE_HINT_RE = /(1x1|pixel|beacon|spacer|favicon|blank\.|sprite|badge|logo_small)/i;

/**
 * Validates that an external browser image URL is strictly safe public HTTPS,
 * free of credentials, private IPs, data URIs, SVGs, or tiny tracking hints.
 */
export function sanitizeImageUrl(raw: unknown): string | null {
  const safe = parseSafePublicUrl(raw);
  if (!safe) return null;
  const full = safe.toString();
  if (BLOCKED_IMAGE_EXT_RE.test(safe.pathname)) return null;
  if (TRACKING_IMAGE_HINT_RE.test(full)) return null;
  return full;
}

function isAllowedImageMime(mime: unknown): boolean {
  if (typeof mime !== "string") return true;
  const lower = mime.toLowerCase();
  return lower === "image/jpeg" || lower === "image/png" || lower === "image/webp" || lower === "image/gif";
}

export function parseWikimediaImages(payload: unknown, maxItems = 6): SearchImage[] {
  if (!payload || typeof payload !== "object") return [];
  const queryObj = (payload as Record<string, unknown>).query;
  if (!queryObj || typeof queryObj !== "object") return [];
  const pagesObj = (queryObj as Record<string, unknown>).pages;
  if (!pagesObj || typeof pagesObj !== "object") return [];

  const images: SearchImage[] = [];
  const seen = new Set<string>();

  for (const rawPage of Object.values(pagesObj as Record<string, unknown>)) {
    if (!rawPage || typeof rawPage !== "object") continue;
    const page = rawPage as Record<string, unknown>;
    const infoArr = page.imageinfo;
    if (!Array.isArray(infoArr) || infoArr.length === 0) continue;
    const info = infoArr[0] as Record<string, unknown>;
    if (!isAllowedImageMime(info.mime)) continue;

    const width = Number(info.width ?? 0);
    const height = Number(info.height ?? 0);
    if ((width > 0 && width < 220) || (height > 0 && height < 140)) continue;

    const thumbUrl = sanitizeImageUrl(info.thumburl) ?? sanitizeImageUrl(info.url);
    const fullUrl = sanitizeImageUrl(info.url) ?? thumbUrl;
    if (!thumbUrl || !fullUrl || seen.has(thumbUrl)) continue;
    seen.add(thumbUrl);

    const rawTitle = typeof page.title === "string" ? page.title : "";
    const title = stripHtmlTags(rawTitle.replace(/^File:/i, "").replace(/\.[a-z0-9]+$/i, "").replace(/_/g, " ")).slice(0, 96) || "Gambar Web";
    const sourceUrl = sanitizeCitationUrl(info.descriptionurl) ?? `https://commons.wikimedia.org/wiki/${encodeURIComponent(rawTitle.replace(/ /g, "_"))}`;

    images.push({
      url: fullUrl,
      thumbUrl,
      title,
      sourceUrl,
      domain: extractDomainLabel(sourceUrl),
    });

    if (images.length >= maxItems) break;
  }

  return images;
}

export function parseWikipediaPageImages(
  payload: unknown,
  lang: "id" | "en",
  maxItems = 4,
): SearchImage[] {
  if (!payload || typeof payload !== "object") return [];
  const queryObj = (payload as Record<string, unknown>).query;
  if (!queryObj || typeof queryObj !== "object") return [];
  const pagesObj = (queryObj as Record<string, unknown>).pages;
  if (!pagesObj || typeof pagesObj !== "object") return [];

  const images: SearchImage[] = [];
  const seen = new Set<string>();

  for (const rawPage of Object.values(pagesObj as Record<string, unknown>)) {
    if (!rawPage || typeof rawPage !== "object") continue;
    const page = rawPage as Record<string, unknown>;
    const thumbObj = page.thumbnail as Record<string, unknown> | undefined;
    const origObj = page.original as Record<string, unknown> | undefined;
    if (!thumbObj && !origObj) continue;

    const width = Number(thumbObj?.width ?? origObj?.width ?? 0);
    const height = Number(thumbObj?.height ?? origObj?.height ?? 0);
    if ((width > 0 && width < 180) || (height > 0 && height < 120)) continue;

    const thumbUrl = sanitizeImageUrl(thumbObj?.source) ?? sanitizeImageUrl(origObj?.source);
    const fullUrl = sanitizeImageUrl(origObj?.source) ?? thumbUrl;
    if (!thumbUrl || !fullUrl || seen.has(thumbUrl)) continue;
    seen.add(thumbUrl);

    const title = typeof page.title === "string" ? stripHtmlTags(page.title).slice(0, 96) : "Wikipedia";
    const sourceUrl = `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;

    images.push({
      url: fullUrl,
      thumbUrl,
      title,
      sourceUrl,
      domain: `${lang}.wikipedia.org`,
    });

    if (images.length >= maxItems) break;
  }

  return images;
}

export function parseOgImagesFromHtml(html: string, pageUrl: string, maxItems = 3): SearchImage[] {
  if (typeof html !== "string" || !html) return [];
  const baseSafe = parseSafePublicUrl(pageUrl);
  if (!baseSafe) return [];

  const images: SearchImage[] = [];
  const seen = new Set<string>();
  const metaMatches = html.match(/<meta\b[^>]*>/gi) ?? [];
  const pageDomain = extractDomainLabel(baseSafe.toString());

  for (const tag of metaMatches) {
    const prop = tag.match(/\b(?:property|name)=["']([^"']+)["']/i)?.[1]?.toLowerCase() ?? "";
    if (prop !== "og:image" && prop !== "og:image:secure_url" && prop !== "twitter:image") {
      continue;
    }
    const contentRaw = tag.match(/\bcontent=["']([^"']+)["']/i)?.[1] ?? "";
    if (!contentRaw) continue;
    let resolved = "";
    try {
      resolved = new URL(decodeXmlEntities(contentRaw.trim()), baseSafe).toString();
    } catch {
      continue;
    }
    const safeImg = sanitizeImageUrl(resolved);
    if (!safeImg || seen.has(safeImg)) continue;
    seen.add(safeImg);

    images.push({
      url: safeImg,
      thumbUrl: safeImg,
      title: `Gambar dari ${pageDomain}`,
      sourceUrl: baseSafe.toString(),
      domain: pageDomain,
    });

    if (images.length >= maxItems) break;
  }

  return images;
}

const QUERY_STOPWORDS = new Set([
  "dan",
  "yang",
  "dari",
  "untuk",
  "dengan",
  "ini",
  "itu",
  "apa",
  "siapa",
  "dimana",
  "kapan",
  "bagaimana",
  "tentang",
  "foto",
  "gambar",
  "cari",
  "the",
  "and",
  "for",
  "with",
  "from",
  "about",
  "what",
  "who",
  "how",
  "image",
  "photo",
  "picture",
]);

function normalizeSearchTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(/\s+/)
    .filter((tok) => tok.length >= 3 && !QUERY_STOPWORDS.has(tok));
}

export function rankRelevantSearchImages(
  candidates: SearchImage[],
  query: string,
  maxImages = 6,
): SearchImage[] {
  const unique: SearchImage[] = [];
  const seen = new Set<string>();
  for (const img of candidates) {
    if (!img.thumbUrl || !img.url || seen.has(img.thumbUrl) || seen.has(img.url)) continue;
    seen.add(img.thumbUrl);
    seen.add(img.url);
    unique.push(img);
  }
  if (unique.length === 0) return [];

  const normQuery = query.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const queryTokens = normalizeSearchTokens(query);
  if (queryTokens.length === 0) return unique.slice(0, maxImages);

  const scored = unique.map((img, index) => {
    const titleNorm = img.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const urlNorm = (() => {
      try {
        return decodeURIComponent(img.url).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ");
      } catch {
        return img.url.toLowerCase();
      }
    })();

    let score = 0;
    let titleTokenHits = 0;
    for (const tok of queryTokens) {
      if (titleNorm.includes(tok)) {
        titleTokenHits++;
        score += titleNorm === tok ? 10 : 5;
      } else if (urlNorm.includes(tok)) {
        score += 3;
      }
    }

    if (normQuery.length >= 4 && titleNorm.includes(normQuery)) {
      score += 12;
    }
    if (titleTokenHits === queryTokens.length) {
      score += 8;
    }
    // Slight preference for Wikipedia article thumbnails over random raw Commons files on ties.
    if (img.domain.endsWith("wikipedia.org") && score > 0) {
      score += 1.5;
    }

    return { img, score, index };
  });

  const relevant = scored.filter((item) => item.score > 0);
  const pool = relevant.length > 0 ? relevant : scored;
  pool.sort((a, b) => b.score - a.score || a.index - b.index);
  return pool.slice(0, maxImages).map((item) => item.img);
}

export function createSlidingWindowLimiter(maxCalls: number, windowMs: number) {
  let timestamps: number[] = [];
  return {
    tryAcquire(now = Date.now()): boolean {
      const cutoff = now - windowMs;
      timestamps = timestamps.filter((t) => t > cutoff);
      if (timestamps.length >= maxCalls) {
        return false;
      }
      timestamps.push(now);
      return true;
    },
    reset(): void {
      timestamps = [];
    },
  };
}
