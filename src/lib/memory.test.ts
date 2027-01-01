import test from "node:test";
import assert from "node:assert/strict";
import {
  buildMemoryContextPrompt,
  buildRollingSummary,
  extractExplicitMemoryFacts,
  MAX_MEMORY_FACTS,
  mergeMemoryFacts,
  sanitizeMemoryText,
  type MemoryFactItem,
  type StoredChatTurn,
} from "./memory";

test("sanitizeMemoryText strips control characters and caps length", () => {
  const dirty = "Halo\u0000\u0007   dunia\n\tRed Queen";
  assert.equal(sanitizeMemoryText(dirty, 40), "Halo dunia Red Queen");
  assert.equal(sanitizeMemoryText("a".repeat(500), 100).length, 100);
});

test("extractExplicitMemoryFacts captures Indonesian name, preferences, work, and notes", () => {
  const facts = extractExplicitMemoryFacts(
    "Namaku Bima dan aku suka kopi hitam. Aku tidak suka suara keras. Aku kerja sebagai engineer. Ingat ya besok rapat jam 9.",
  );
  const texts = facts.map((f) => f.fact);
  assert.ok(texts.some((t) => t === "Nama pengguna adalah Bima."), `Missing name in: ${texts}`);
  assert.ok(texts.some((t) => t.includes("kopi hitam")), `Missing like in: ${texts}`);
  assert.ok(texts.some((t) => t.includes("suara keras")), `Missing dislike in: ${texts}`);
  assert.ok(texts.some((t) => t.includes("kerja sebagai engineer")), `Missing work in: ${texts}`);
  assert.ok(texts.some((t) => t.includes("besok rapat jam 9")), `Missing note in: ${texts}`);
});

test("mergeMemoryFacts deduplicates case-insensitively and caps at MAX_MEMORY_FACTS", () => {
  const existing: MemoryFactItem[] = [
    { id: "1", fact: "Nama pengguna adalah Bima.", category: "personal", createdAtMs: 1000 },
  ];
  const incoming: MemoryFactItem[] = [
    { id: "2", fact: "nama pengguna adalah bima", category: "personal", createdAtMs: 2000 },
    ...Array.from({ length: MAX_MEMORY_FACTS + 5 }, (_, i) => ({
      id: `f-${i}`,
      fact: `Fakta unik nomor ${i}.`,
      category: "topic" as const,
      createdAtMs: 3000 + i,
    })),
  ];
  const merged = mergeMemoryFacts(existing, incoming);
  assert.equal(merged.length, MAX_MEMORY_FACTS);
  assert.equal(
    merged.filter((f) => f.fact.toLowerCase().includes("nama pengguna adalah bima")).length,
    0,
  );

  const smallMerged = mergeMemoryFacts(existing, [incoming[0]]);
  assert.equal(smallMerged.length, 1);
  assert.equal(smallMerged[0].id, "2");
});

test("buildRollingSummary and buildMemoryContextPrompt include facts and recent turns", () => {
  const facts: MemoryFactItem[] = [
    { id: "1", fact: "Nama pengguna adalah Bima.", category: "personal", createdAtMs: 1000 },
    { id: "2", fact: "Pengguna suka kopi hitam.", category: "preference", createdAtMs: 2000 },
  ];
  const messages: StoredChatTurn[] = [
    { id: "m1", role: "user", text: "Hai Red Queen, aku lagi ngoding.", emotion: "neutral", createdAtMs: 1000 },
    { id: "m2", role: "red_queen", text: "Semangat ya Bima! Mau ditemani?", emotion: "happy", createdAtMs: 1100 },
  ];

  const summary = buildRollingSummary(facts, messages, "Bima");
  assert.ok(summary.includes("Nama panggilan pengguna: Bima."));
  assert.ok(summary.includes("kopi hitam"));
  assert.ok(summary.includes("lagi ngoding"));

  const prompt = buildMemoryContextPrompt(facts, messages, summary);
  assert.ok(prompt.includes("Identitas utama pengguna: The Creator"));
  assert.ok(prompt.includes("Fakta jangka panjang tentang The Creator:"));
  assert.ok(prompt.includes("Nama pengguna adalah Bima."));
  assert.ok(prompt.includes("Riwayat percakapan terakhir"));
  assert.ok(prompt.length <= 3800);
});
