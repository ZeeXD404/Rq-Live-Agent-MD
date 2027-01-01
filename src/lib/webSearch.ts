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
    if (ipv6 === "::" || ipv6 === "::1") return true;
    if (ipv6.startsWith("fe8") || ipv6.startsWith("fe9") || ipv6.startsWith("fea") || ipv6.startsWith("feb")) {
      return true; // link-local fe80::/10
    }
    if (ipv6.startsWith("fc") || ipv6.startsWith("fd")) return true; // ULA fc00::/7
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

  // Reject hex/octal/integer IP obfuscation forms (e.g. 0x7f000001, 2130706433, 0177.0.0.1).
  if (/^(0x[0-9a-f]+|\d+)$/i.test(hostname)) {
    return true;
  }
  const labels = hostname.split(".");
  if (labels.length === 4 && labels.every((lbl) => /^(0x[0-9a-f]+|\d+)$/i.test(lbl))) {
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
