import { useCallback, useEffect, useRef, useState } from "react";
import { onAuthStateChanged, signInWithPopup, signOut, type User } from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from "firebase/firestore";
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  testFirestoreConnection,
} from "../lib/firebase";
import {
  buildMemoryContextPrompt,
  buildRollingSummary,
  extractExplicitMemoryFacts,
  MAX_MEMORY_FACTS,
  mergeMemoryFacts,
  sanitizeMemoryText,
  type MemoryCategory,
  type MemoryFactItem,
  type StoredChatTurn,
} from "../lib/memory";
import type { Emotion } from "../lib/expressions";

const LOCAL_FACTS_KEY = "redqueen.memory.facts.v1";
const LOCAL_MESSAGES_KEY = "redqueen.memory.messages.v1";
const LOCAL_SUMMARY_KEY = "redqueen.memory.summary.v1";
const MAX_LOCAL_MESSAGES = 80;

function safeReadJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

function safeDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now()}-${rand}`.replace(/[^a-zA-Z0-9_-]/g, "");
}

export interface MemoryStoreState {
  user: User | null;
  authReady: boolean;
  syncing: boolean;
  facts: MemoryFactItem[];
  savedMessages: StoredChatTurn[];
  summary: string;
  cloudError: string | null;
}

export function useMemoryStore(defaultVoice: string, defaultModelUrl: string) {
  const [state, setState] = useState<MemoryStoreState>(() => ({
    user: null,
    authReady: false,
    syncing: false,
    facts: safeReadJson<MemoryFactItem[]>(LOCAL_FACTS_KEY, []),
    savedMessages: safeReadJson<StoredChatTurn[]>(LOCAL_MESSAGES_KEY, []),
    summary: safeReadJson<string>(LOCAL_SUMMARY_KEY, ""),
    cloudError: null,
  }));

  const factsRef = useRef<MemoryFactItem[]>(state.facts);
  const messagesRef = useRef<StoredChatTurn[]>(state.savedMessages);
  const summaryRef = useRef<string>(state.summary);
  const userRef = useRef<User | null>(null);
  const summaryTimerRef = useRef<number | null>(null);

  useEffect(() => {
    factsRef.current = state.facts;
  }, [state.facts]);

  useEffect(() => {
    messagesRef.current = state.savedMessages;
  }, [state.savedMessages]);

  useEffect(() => {
    summaryRef.current = state.summary;
  }, [state.summary]);

  useEffect(() => {
    userRef.current = state.user;
  }, [state.user]);

  // Boot connectivity check once and clear summary timer on unmount.
  useEffect(() => {
    void testFirestoreConnection();
    return () => {
      if (summaryTimerRef.current !== null) {
        window.clearTimeout(summaryTimerRef.current);
        summaryTimerRef.current = null;
      }
    };
  }, []);

  const ensureUserProfile = useCallback(
    async (uid: string) => {
      const profileRef = doc(db, "users", uid);
      try {
        const snap = await getDoc(profileRef);
        if (!snap.exists()) {
          await setDoc(profileRef, {
            ownerId: uid,
            memorySummary: summaryRef.current.slice(0, 4000),
            preferredVoice: defaultVoice || "Kore",
            preferredModelUrl: defaultModelUrl.slice(0, 1024),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        return snap.exists() ? (snap.data() as Record<string, unknown>) : null;
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `users/${uid}`);
      }
    },
    [defaultVoice, defaultModelUrl],
  );

  const loadCloudMemory = useCallback(
    async (user: User) => {
      const uid = user.uid;
      setState((prev) => ({ ...prev, syncing: true, cloudError: null }));
      try {
        const profileData = await ensureUserProfile(uid);

        const factsQ = query(
          collection(db, "users", uid, "memories"),
          orderBy("createdAt", "desc"),
          limit(MAX_MEMORY_FACTS),
        );
        const msgsQ = query(
          collection(db, "users", uid, "messages"),
          orderBy("createdAt", "desc"),
          limit(60),
        );

        const [factsSnap, msgsSnap] = await Promise.all([
          getDocs(factsQ),
          getDocs(msgsQ),
        ]);

        const cloudFacts: MemoryFactItem[] = factsSnap.docs.map((d) => {
          const data = d.data();
          const ts = data.createdAt?.toMillis?.() ?? Date.now();
          return {
            id: d.id,
            fact: String(data.fact || ""),
            category: (data.category as MemoryCategory) || "other",
            createdAtMs: ts,
          };
        });

        const cloudMsgs: StoredChatTurn[] = msgsSnap.docs
          .map((d) => {
            const data = d.data();
            const ts = data.createdAt?.toMillis?.() ?? Date.now();
            return {
              id: d.id,
              role: (data.role === "user" ? "user" : "red_queen") as "user" | "red_queen",
              text: String(data.text || ""),
              emotion: (data.emotion as Emotion) || "neutral",
              createdAtMs: ts,
            };
          })
          .reverse();

        // Merge local facts into cloud so nothing told before login is lost!
        const mergedFacts = mergeMemoryFacts(factsRef.current, cloudFacts, MAX_MEMORY_FACTS);
        const cloudFactKeys = new Set(cloudFacts.map((f) => f.fact.toLowerCase().trim()));
        const localOnlyFacts = mergedFacts.filter(
          (f) => !cloudFactKeys.has(f.fact.toLowerCase().trim()),
        );

        if (localOnlyFacts.length > 0 && user.emailVerified) {
          const batch = writeBatch(db);
          for (const lf of localOnlyFacts.slice(0, 15)) {
            const fId = safeDocId("mem");
            batch.set(doc(db, "users", uid, "memories", fId), {
              ownerId: uid,
              fact: sanitizeMemoryText(lf.fact, 300),
              category: lf.category,
              createdAt: serverTimestamp(),
            });
          }
          await batch.commit();
        }

        // Merge pre-login local messages with cloud messages chronologically without duplicates.
        const msgMap = new Map<string, StoredChatTurn>();
        for (const cm of cloudMsgs) {
          msgMap.set(`${cm.role}:${cm.text.trim()}`, cm);
        }
        for (const lm of messagesRef.current) {
          const key = `${lm.role}:${lm.text.trim()}`;
          if (!msgMap.has(key)) {
            msgMap.set(key, lm);
          }
        }
        const mergedMsgs = Array.from(msgMap.values())
          .sort((a, b) => a.createdAtMs - b.createdAtMs)
          .slice(-MAX_LOCAL_MESSAGES);
        const nextSummary =
          (typeof profileData?.memorySummary === "string" && profileData.memorySummary) ||
          buildRollingSummary(mergedFacts, mergedMsgs);

        safeWriteJson(LOCAL_FACTS_KEY, mergedFacts);
        safeWriteJson(LOCAL_MESSAGES_KEY, mergedMsgs);
        safeWriteJson(LOCAL_SUMMARY_KEY, nextSummary);

        setState((prev) => ({
          ...prev,
          syncing: false,
          facts: mergedFacts,
          savedMessages: mergedMsgs,
          summary: nextSummary,
          cloudError: null,
        }));
      } catch (err) {
        const message = err instanceof Error ? err.message : "Gagal menyinkronkan memori cloud.";
        setState((prev) => ({ ...prev, syncing: false, cloudError: message }));
      }
    },
    [ensureUserProfile],
  );

  // Subscribe to Firebase Auth changes cleanly.
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setState((prev) => ({ ...prev, user, authReady: true }));
      if (user) {
        void loadCloudMemory(user);
      }
    });
    return () => unsub();
  }, [loadCloudMemory]);

  const scheduleSummarySync = useCallback((facts: MemoryFactItem[], msgs: StoredChatTurn[]) => {
    const nextSummary = buildRollingSummary(facts, msgs);
    safeWriteJson(LOCAL_SUMMARY_KEY, nextSummary);
    setState((prev) => (prev.summary !== nextSummary ? { ...prev, summary: nextSummary } : prev));

    if (summaryTimerRef.current !== null) {
      window.clearTimeout(summaryTimerRef.current);
    }
    summaryTimerRef.current = window.setTimeout(() => {
      const u = userRef.current;
      if (!u || !u.emailVerified) return;
      updateDoc(doc(db, "users", u.uid), {
        memorySummary: nextSummary.slice(0, 4000),
        updatedAt: serverTimestamp(),
      }).catch((err) => {
        console.warn("[Memory] summary sync skipped:", err);
      });
    }, 1500);
  }, []);

  const addMemoryFact = useCallback(
    async (rawFact: string, category: MemoryCategory = "other") => {
      const clean = sanitizeMemoryText(rawFact, 300);
      if (clean.length < 2) return;
      const newItem: MemoryFactItem = {
        id: safeDocId("mem"),
        fact: clean,
        category,
        createdAtMs: Date.now(),
      };
      const merged = mergeMemoryFacts(factsRef.current, [newItem], MAX_MEMORY_FACTS);
      safeWriteJson(LOCAL_FACTS_KEY, merged);
      setState((prev) => ({ ...prev, facts: merged }));
      scheduleSummarySync(merged, messagesRef.current);

      const u = userRef.current;
      if (u && u.emailVerified) {
        try {
          await setDoc(doc(db, "users", u.uid, "memories", newItem.id), {
            ownerId: u.uid,
            fact: clean,
            category,
            createdAt: serverTimestamp(),
          });
        } catch (err) {
          console.warn("[Memory] cloud fact save failed:", err);
        }
      }
    },
    [scheduleSummarySync],
  );

  const deleteMemoryFact = useCallback(
    async (factId: string) => {
      const next = factsRef.current.filter((f) => f.id !== factId);
      safeWriteJson(LOCAL_FACTS_KEY, next);
      setState((prev) => ({ ...prev, facts: next }));
      scheduleSummarySync(next, messagesRef.current);

      const u = userRef.current;
      if (u && u.emailVerified) {
        try {
          await deleteDoc(doc(db, "users", u.uid, "memories", factId));
        } catch (err) {
          console.warn("[Memory] cloud fact delete failed:", err);
        }
      }
    },
    [scheduleSummarySync],
  );

  const recordTurn = useCallback(
    (role: "user" | "red_queen", text: string, emotion: Emotion = "neutral") => {
      const clean = sanitizeMemoryText(text, 4000);
      if (!clean) return;

      const msgItem: StoredChatTurn = {
        id: safeDocId("msg"),
        role,
        text: clean,
        emotion,
        createdAtMs: Date.now(),
      };

      const nextMessages = [...messagesRef.current, msgItem].slice(-MAX_LOCAL_MESSAGES);
      safeWriteJson(LOCAL_MESSAGES_KEY, nextMessages);
      setState((prev) => ({ ...prev, savedMessages: nextMessages }));

      // Extract explicit long-term facts from user utterances.
      let nextFacts = factsRef.current;
      const newFactsToPersist: MemoryFactItem[] = [];
      if (role === "user") {
        const extracted = extractExplicitMemoryFacts(clean);
        if (extracted.length > 0) {
          const existingLower = new Set(nextFacts.map((f) => f.fact.toLowerCase()));
          for (const ex of extracted) {
            if (!existingLower.has(ex.fact.toLowerCase())) {
              const item: MemoryFactItem = {
                id: safeDocId("mem"),
                fact: ex.fact,
                category: ex.category,
                createdAtMs: Date.now(),
              };
              newFactsToPersist.push(item);
            }
          }
          if (newFactsToPersist.length > 0) {
            nextFacts = mergeMemoryFacts(nextFacts, newFactsToPersist, MAX_MEMORY_FACTS);
            safeWriteJson(LOCAL_FACTS_KEY, nextFacts);
            setState((prev) => ({ ...prev, facts: nextFacts }));
          }
        }
      }

      scheduleSummarySync(nextFacts, nextMessages);

      const u = userRef.current;
      if (u && u.emailVerified) {
        const batch = writeBatch(db);
        batch.set(doc(db, "users", u.uid, "messages", msgItem.id), {
          ownerId: u.uid,
          role,
          text: clean,
          emotion,
          createdAt: serverTimestamp(),
        });
        for (const nf of newFactsToPersist) {
          batch.set(doc(db, "users", u.uid, "memories", nf.id), {
            ownerId: u.uid,
            fact: nf.fact,
            category: nf.category,
            createdAt: serverTimestamp(),
          });
        }
        batch.commit().catch((err) => {
          console.warn("[Memory] cloud turn commit failed:", err);
        });
      }
    },
    [scheduleSummarySync],
  );

  const clearAllMemory = useCallback(async () => {
    const oldFacts = factsRef.current;
    const oldMsgs = messagesRef.current;
    safeWriteJson(LOCAL_FACTS_KEY, []);
    safeWriteJson(LOCAL_MESSAGES_KEY, []);
    safeWriteJson(LOCAL_SUMMARY_KEY, "");
    setState((prev) => ({
      ...prev,
      facts: [],
      savedMessages: [],
      summary: "",
    }));

    const u = userRef.current;
    if (u && u.emailVerified) {
      try {
        const batch = writeBatch(db);
        for (const f of oldFacts.slice(0, 40)) {
          batch.delete(doc(db, "users", u.uid, "memories", f.id));
        }
        for (const m of oldMsgs.slice(-60)) {
          batch.delete(doc(db, "users", u.uid, "messages", m.id));
        }
        batch.update(doc(db, "users", u.uid), {
          memorySummary: "",
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
      } catch (err) {
        console.warn("[Memory] clear cloud error:", err);
      }
    }
  }, []);

  const signInWithGoogle = useCallback(async () => {
    setState((prev) => ({ ...prev, cloudError: null }));
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal masuk dengan akun Google.";
      setState((prev) => ({ ...prev, cloudError: msg }));
    }
  }, []);

  const signOutCloud = useCallback(async () => {
    setState((prev) => ({ ...prev, cloudError: null }));
    await signOut(auth);
  }, []);

  const getMemoryContextPrompt = useCallback(() => {
    return buildMemoryContextPrompt(factsRef.current, messagesRef.current, summaryRef.current);
  }, []);

  return {
    ...state,
    addMemoryFact,
    deleteMemoryFact,
    recordTurn,
    clearAllMemory,
    signInWithGoogle,
    signOutCloud,
    getMemoryContextPrompt,
  };
}
