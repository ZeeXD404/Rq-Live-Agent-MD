/**
 * Pure long-term conversation memory utilities for Red Queen.
 * Zero Firebase / DOM dependencies so all logic is unit-testable via node:test.
 */

export type MemoryCategory = "preference" | "personal" | "topic" | "promise" | "other";

export interface MemoryFactItem {
  id: string;
  fact: string;
  category: MemoryCategory;
  createdAtMs: number;
}

export interface StoredChatTurn {
  id: string;
  role: "user" | "red_queen";
  text: string;
  emotion: "neutral" | "happy" | "sad" | "angry" | "surprised" | "relaxed";
  createdAtMs: number;
}

export const MAX_MEMORY_FACTS = 40;
export const MAX_MEMORY_FACT_LENGTH = 300;
export const MAX_MEMORY_SUMMARY_LENGTH = 4000;
export const MAX_RECENT_MESSAGES_FOR_PROMPT = 16;

export function sanitizeMemoryText(raw: string, maxLen = MAX_MEMORY_FACT_LENGTH): string {
  return raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

/**
 * Normalizes a fact string for duplicate suppression.
 */
function factKey(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9\u00C0-\u024F\s]/g, "").replace(/\s+/g, " ").trim();
}

/**
 * Extracts explicit user facts from their own Indonesian/English statements without fabricating anything.
 */
export function extractExplicitMemoryFacts(
  userText: string,
  nowMs = Date.now(),
): Array<{ fact: string; category: MemoryCategory }> {
  const cleaned = sanitizeMemoryText(userText, 500);
  if (cleaned.length < 6) return [];

  const extracted: Array<{ fact: string; category: MemoryCategory }> = [];

  const nameMatch = cleaned.match(
    /(?:nama(?:ku|\s+saya|\s+aku)\s+(?:adalah\s+)?|panggil\s+aku\s+|call\s+me\s+|my\s+name\s+is\s+)([A-Za-z][A-Za-z'-]*(?:\s+(?!dan\b|aku\b|saya\b|yang\b|di\b|dari\b|suka\b|benci\b|and\b|who\b|from\b|i\b)[A-Za-z][A-Za-z'-]*){0,2})/i,
  );
  if (nameMatch?.[1]) {
    const name = nameMatch[1].replace(/[.,!?].*$/, "").trim();
    if (name.length >= 2 && name.length <= 32) {
      extracted.push({ fact: `Nama pengguna adalah ${name}.`, category: "personal" });
    }
  }

  const likeMatch = cleaned.match(
    /(?:aku|saya)\s+(?:suka|senang|hobi|favorit(?:ku)?(?:\s+adalah)?|cinta)\s+([^.!?\n,]{3,90})/i,
  );
  if (likeMatch?.[1]) {
    const pref = likeMatch[1].trim();
    if (pref.length >= 3) {
      extracted.push({ fact: `Pengguna suka ${pref}.`, category: "preference" });
    }
  }

  const dislikeMatch = cleaned.match(/(?:aku|saya)\s+(?:tidak\s+suka|benci|kurang\s+suka|gak\s+suka|ga\s+suka)\s+([^.!?\n,]{3,90})/i);
  if (dislikeMatch?.[1]) {
    const pref = dislikeMatch[1].trim();
    if (pref.length >= 3) {
      extracted.push({ fact: `Pengguna kurang suka ${pref}.`, category: "preference" });
    }
  }

  const rememberMatch = cleaned.match(/(?:ingat(?:kan)?|jangan\s+lupa|catat|remember)\s+(?:ya\s+|bahwa\s+|kalau\s+|that\s+)?([^.!?\n]{4,140})/i);
  if (rememberMatch?.[1]) {
    const note = rememberMatch[1].trim();
    if (note.length >= 4) {
      extracted.push({ fact: `Catatan penting pengguna: ${note}.`, category: "promise" });
    }
  }

  const workMatch = cleaned.match(/(?:aku|saya)\s+((?:kerja\s+sebagai|adalah\s+seorang|tinggal\s+di|kuliah\s+di|sekolah\s+di)\s+[^.!?\n,]{3,90})/i);
  if (workMatch?.[1]) {
    extracted.push({ fact: sanitizeMemoryText(`Pengguna ${workMatch[1].trim()}.`, 200), category: "personal" });
  }

  // Deduplicate within same utterance.
  const seen = new Set<string>();
  return extracted
    .map((item) => ({
      fact: sanitizeMemoryText(item.fact, MAX_MEMORY_FACT_LENGTH),
      category: item.category,
    }))
    .filter((item) => {
      if (item.fact.length < 4) return false;
      const k = factKey(item.fact);
      if (seen.has(k)) return false;
      seen.add(k);
      void nowMs;
      return true;
    });
}

export function mergeMemoryFacts(
  existing: readonly MemoryFactItem[],
  incoming: readonly MemoryFactItem[],
  maxItems = MAX_MEMORY_FACTS,
): MemoryFactItem[] {
  const map = new Map<string, MemoryFactItem>();
  for (const item of [...existing, ...incoming]) {
    const cleanFact = sanitizeMemoryText(item.fact, MAX_MEMORY_FACT_LENGTH);
    if (cleanFact.length < 2) continue;
    const key = factKey(cleanFact);
    const prev = map.get(key);
    if (!prev || item.createdAtMs >= prev.createdAtMs) {
      map.set(key, { ...item, fact: cleanFact });
    }
  }
  return Array.from(map.values())
    .sort((a, b) => b.createdAtMs - a.createdAtMs)
    .slice(0, maxItems);
}

export function buildRollingSummary(
  facts: readonly MemoryFactItem[],
  recentMessages: readonly StoredChatTurn[],
  displayName?: string,
): string {
  const lines: string[] = [];
  if (displayName && sanitizeMemoryText(displayName, 80)) {
    lines.push(`Nama panggilan pengguna: ${sanitizeMemoryText(displayName, 80)}.`);
  }
  if (facts.length > 0) {
    lines.push("Fakta jangka panjang yang diingat:");
    for (const f of facts.slice(0, 20)) {
      lines.push(`- ${sanitizeMemoryText(f.fact, 200)}`);
    }
  }
  const tail = recentMessages.slice(-8);
  if (tail.length > 0) {
    lines.push("Cuplikan obrolan terakhir:");
    for (const m of tail) {
      const who = m.role === "user" ? "Pengguna" : "Red Queen";
      lines.push(`${who}: ${sanitizeMemoryText(m.text, 220)}`);
    }
  }
  return lines.join("\n").slice(0, MAX_MEMORY_SUMMARY_LENGTH);
}

/**
 * Formats long-term memory context safely for injection into Red Queen's Live system prompt.
 */
export function buildMemoryContextPrompt(
  facts: readonly MemoryFactItem[],
  recentMessages: readonly StoredChatTurn[],
  summary = "",
): string {
  const parts: string[] = [
    "Identitas utama pengguna: The Creator (pencipta Red Queen).",
  ];
  const cleanSummary = sanitizeMemoryText(summary, 1800);
  if (facts.length > 0) {
    const bulletFacts = facts
      .slice(0, 25)
      .map((f) => `- ${sanitizeMemoryText(f.fact, 220)}`)
      .join("\n");
    parts.push(`Fakta jangka panjang tentang The Creator:\n${bulletFacts}`);
  } else if (cleanSummary) {
    parts.push(`Ringkasan memori sebelumnya:\n${cleanSummary}`);
  }

  const recent = recentMessages.slice(-MAX_RECENT_MESSAGES_FOR_PROMPT);
  if (recent.length > 0) {
    const lines = recent
      .map((m) => `${m.role === "user" ? "The Creator" : "Red Queen"}: ${sanitizeMemoryText(m.text, 260)}`)
      .join("\n");
    parts.push(`Riwayat percakapan terakhir agar obrolan tetap nyambung:\n${lines}`);
  }

  return parts.join("\n\n").slice(0, 3800);
}
