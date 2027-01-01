import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { User } from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from "firebase/firestore";
import { db } from "../lib/firebase";
import {
  buildAlarmContextSummary,
  createSnoozeAlarm,
  getNextAlarmDate,
  MAX_ALARMS,
  normalizeAlarmRepeat,
  normalizeAlarmTime,
  sanitizeAlarmLabel,
  shouldAlarmFireNow,
  sortAlarms,
  upsertAlarm,
  type AlarmItem,
  type AlarmRepeat,
} from "../lib/alarms";

const LOCAL_ALARMS_KEY = "redqueen.alarms.v1";

function safeReadAlarms(): AlarmItem[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_ALARMS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cleaned: AlarmItem[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 128) : "";
      const time = normalizeAlarmTime(obj.time);
      if (!id || !time) continue;
      cleaned.push({
        id,
        time,
        label: sanitizeAlarmLabel(obj.label),
        repeat: normalizeAlarmRepeat(obj.repeat),
        enabled: Boolean(obj.enabled),
        createdAtMs: typeof obj.createdAtMs === "number" ? obj.createdAtMs : Date.now(),
        lastTriggeredKey: typeof obj.lastTriggeredKey === "string" ? obj.lastTriggeredKey : undefined,
      });
    }
    return sortAlarms(cleaned).slice(0, MAX_ALARMS);
  } catch {
    return [];
  }
}

function safeWriteAlarms(list: AlarmItem[]): void {
  try {
    window.localStorage.setItem(LOCAL_ALARMS_KEY, JSON.stringify(list));
  } catch {
    // ignore storage quota errors
  }
}

function safeAlarmId(prefix = "alarm"): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now()}-${rand}`.replace(/[^a-zA-Z0-9_-]/g, "");
}

export interface AddAlarmInput {
  time: string;
  label?: string;
  repeat?: AlarmRepeat | string;
}

export interface UseAlarmStoreOptions {
  user: User | null;
  onAlarmTrigger?: (alarm: AlarmItem) => void;
}

export function useAlarmStore({ user, onAlarmTrigger }: UseAlarmStoreOptions) {
  const [alarms, setAlarms] = useState<AlarmItem[]>(() => safeReadAlarms());
  const [ringingAlarm, setRingingAlarm] = useState<AlarmItem | null>(null);
  const [clockTick, setClockTick] = useState<number>(() => Date.now());
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermission>(() =>
    typeof Notification !== "undefined" ? Notification.permission : "denied",
  );

  const alarmsRef = useRef<AlarmItem[]>(alarms);
  const userRef = useRef<User | null>(user);
  const onTriggerRef = useRef(onAlarmTrigger);
  const chimeCtxRef = useRef<AudioContext | null>(null);
  const chimeIntervalRef = useRef<number | null>(null);

  useEffect(() => {
    alarmsRef.current = alarms;
  }, [alarms]);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    onTriggerRef.current = onAlarmTrigger;
  }, [onAlarmTrigger]);

  const stopChime = useCallback(() => {
    if (chimeIntervalRef.current !== null) {
      window.clearInterval(chimeIntervalRef.current);
      chimeIntervalRef.current = null;
    }
    if (chimeCtxRef.current) {
      chimeCtxRef.current.close().catch(() => {});
      chimeCtxRef.current = null;
    }
  }, []);

  const startChime = useCallback(() => {
    stopChime();
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      chimeCtxRef.current = ctx;

      const playPulse = () => {
        if (ctx.state === "suspended") {
          ctx.resume().catch(() => {});
        }
        const now = ctx.currentTime;
        const freqs = [523.25, 659.25, 783.99];
        freqs.forEach((freq, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = idx === 1 ? "triangle" : "sine";
          osc.frequency.setValueAtTime(freq, now + idx * 0.14);

          gain.gain.setValueAtTime(0.0001, now + idx * 0.14);
          gain.gain.exponentialRampToValueAtTime(0.11 / (idx + 1), now + idx * 0.14 + 0.04);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.9);

          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + idx * 0.14);
          osc.stop(now + idx * 0.14 + 0.95);
        });
      };

      playPulse();
      chimeIntervalRef.current = window.setInterval(playPulse, 1850);
    } catch {
      // Browser may block autoplay sound until interaction; overlay & voice wake-up still proceed.
    }
  }, [stopChime]);

  useEffect(() => {
    return () => {
      stopChime();
    };
  }, [stopChime]);

  const persistAlarms = useCallback((next: AlarmItem[]) => {
    const sorted = sortAlarms(next).slice(0, MAX_ALARMS);
    alarmsRef.current = sorted;
    safeWriteAlarms(sorted);
    setAlarms(sorted);
  }, []);

  // Load & merge cloud alarms when signed in with verified Firebase Auth.
  useEffect(() => {
    if (!user) return;
    let active = true;

    const syncFromCloud = async () => {
      try {
        const q = query(collection(db, "users", user.uid, "alarms"), limit(MAX_ALARMS));
        const snap = await getDocs(q);
        if (!active) return;

        const cloudAlarms: AlarmItem[] = [];
        for (const d of snap.docs) {
          const data = d.data();
          const time = normalizeAlarmTime(data.time);
          if (!time) continue;
          cloudAlarms.push({
            id: d.id,
            time,
            label: sanitizeAlarmLabel(data.label),
            repeat: normalizeAlarmRepeat(data.repeat),
            enabled: Boolean(data.enabled),
            createdAtMs: data.createdAt?.toMillis?.() ?? Date.now(),
          });
        }

        const cloudIds = new Set(cloudAlarms.map((a) => a.id));
        const localOnly = alarmsRef.current.filter((a) => !cloudIds.has(a.id));

        if (localOnly.length > 0 && user.emailVerified) {
          const batch = writeBatch(db);
          for (const la of localOnly.slice(0, MAX_ALARMS)) {
            batch.set(doc(db, "users", user.uid, "alarms", la.id), {
              ownerId: user.uid,
              time: la.time,
              label: sanitizeAlarmLabel(la.label),
              repeat: la.repeat,
              enabled: la.enabled,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          await batch.commit().catch((err) => {
            console.warn("[Alarms] cloud merge skipped:", err);
          });
        }

        // Preserve local lastTriggeredKey so refreshing/signing-in doesn't double-fire the same minute.
        const localKeyMap = new Map(alarmsRef.current.map((a) => [a.id, a.lastTriggeredKey]));
        const merged = [...cloudAlarms, ...localOnly].map((a) => ({
          ...a,
          lastTriggeredKey: a.lastTriggeredKey ?? localKeyMap.get(a.id),
        }));
        if (active) {
          persistAlarms(merged);
        }
      } catch (err) {
        console.warn("[Alarms] cloud load skipped:", err);
      }
    };

    void syncFromCloud();
    return () => {
      active = false;
    };
  }, [user, persistAlarms]);

  const fireAlarm = useCallback(
    (alarm: AlarmItem, markTriggeredKey?: string) => {
      if (markTriggeredKey) {
        const updated = alarmsRef.current.map((item) =>
          item.id === alarm.id
            ? {
                ...item,
                lastTriggeredKey: markTriggeredKey,
                enabled: item.repeat === "once" ? false : item.enabled,
              }
            : item,
        );
        persistAlarms(updated);

        const u = userRef.current;
        if (alarm.repeat === "once" && u && u.emailVerified && !alarm.id.startsWith("test-")) {
          updateDoc(doc(db, "users", u.uid, "alarms", alarm.id), {
            enabled: false,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
      }

      setRingingAlarm(alarm);
      startChime();

      if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        try {
          new Notification(`Red Queen · Alarm ${alarm.time}`, {
            body: alarm.label || "Waktunya bangun, The Creator.",
            tag: `redqueen-alarm-${alarm.id}`,
          });
        } catch {
          // ignore notification error in sandboxed iframes
        }
      }

      onTriggerRef.current?.(alarm);
    },
    [persistAlarms, startChime],
  );

  // 1-second local clock watcher.
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = new Date();
      setClockTick(now.getTime());

      for (const alarm of alarmsRef.current) {
        const check = shouldAlarmFireNow(alarm, now);
        if (check.fire) {
          fireAlarm(alarm, check.triggerKey);
          break;
        }
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [fireAlarm]);

  const addAlarm = useCallback(
    async (input: AddAlarmInput): Promise<AlarmItem | null> => {
      const normalizedTime = normalizeAlarmTime(input.time);
      if (!normalizedTime) return null;

      const alarm: AlarmItem = {
        id: safeAlarmId("alarm"),
        time: normalizedTime,
        label: sanitizeAlarmLabel(input.label),
        repeat: normalizeAlarmRepeat(input.repeat),
        enabled: true,
        createdAtMs: Date.now(),
      };

      persistAlarms(upsertAlarm(alarmsRef.current, alarm));

      const u = userRef.current;
      if (u && u.emailVerified) {
        try {
          await setDoc(doc(db, "users", u.uid, "alarms", alarm.id), {
            ownerId: u.uid,
            time: alarm.time,
            label: alarm.label,
            repeat: alarm.repeat,
            enabled: alarm.enabled,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          console.warn("[Alarms] cloud save failed:", err);
        }
      }

      return alarm;
    },
    [persistAlarms],
  );

  const toggleAlarm = useCallback(
    async (alarmId: string) => {
      const target = alarmsRef.current.find((a) => a.id === alarmId);
      if (!target) return;
      const nextEnabled = !target.enabled;
      const updated = alarmsRef.current.map((a) =>
        a.id === alarmId ? { ...a, enabled: nextEnabled } : a,
      );
      persistAlarms(updated);

      const u = userRef.current;
      if (u && u.emailVerified) {
        updateDoc(doc(db, "users", u.uid, "alarms", alarmId), {
          enabled: nextEnabled,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    },
    [persistAlarms],
  );

  const deleteAlarm = useCallback(
    async (alarmIdOrQuery: string): Promise<boolean> => {
      const needle = alarmIdOrQuery.trim().toLowerCase();
      let target = alarmsRef.current.find((a) => a.id.toLowerCase() === needle);
      if (!target) {
        const normalizedTime = normalizeAlarmTime(alarmIdOrQuery);
        if (normalizedTime) {
          target = alarmsRef.current.find((a) => a.time === normalizedTime);
        }
      }
      if (!target) {
        target = alarmsRef.current.find((a) => a.label.toLowerCase().includes(needle));
      }
      if (!target) return false;

      const updated = alarmsRef.current.filter((a) => a.id !== target!.id);
      persistAlarms(updated);

      const u = userRef.current;
      if (u && u.emailVerified) {
        deleteDoc(doc(db, "users", u.uid, "alarms", target.id)).catch(() => {});
      }
      return true;
    },
    [persistAlarms],
  );

  const dismissAlarm = useCallback(() => {
    stopChime();
    setRingingAlarm(null);
  }, [stopChime]);

  const snoozeAlarm = useCallback(
    (minutes = 5) => {
      const current = ringingAlarm;
      stopChime();
      setRingingAlarm(null);
      if (!current) return;

      const snoozed = createSnoozeAlarm(current, minutes, new Date());
      persistAlarms(upsertAlarm(alarmsRef.current, snoozed));

      const u = userRef.current;
      if (u && u.emailVerified) {
        setDoc(doc(db, "users", u.uid, "alarms", snoozed.id), {
          ownerId: u.uid,
          time: snoozed.time,
          label: snoozed.label,
          repeat: snoozed.repeat,
          enabled: snoozed.enabled,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    },
    [persistAlarms, ringingAlarm, stopChime],
  );

  const testAlarm = useCallback(() => {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    const sample: AlarmItem = {
      id: `test-${Date.now()}`,
      time: `${hh}:${mm}`,
      label: "Uji alarm bangun",
      repeat: "once",
      enabled: false,
      createdAtMs: now.getTime(),
    };
    fireAlarm(sample);
  }, [fireAlarm]);

  const requestNotificationPermission = useCallback(async () => {
    if (typeof Notification === "undefined") {
      setNotificationPermission("denied");
      return "denied" as NotificationPermission;
    }
    try {
      const perm = await Notification.requestPermission();
      setNotificationPermission(perm);
      return perm;
    } catch {
      return notificationPermission;
    }
  }, [notificationPermission]);

  const getAlarmContextSummary = useCallback(() => {
    return buildAlarmContextSummary(alarmsRef.current, new Date());
  }, []);

  const nextAlarm = useMemo(() => {
    const now = new Date(clockTick);
    let best: { alarm: AlarmItem; at: Date } | null = null;
    for (const alarm of alarms) {
      const nextAt = getNextAlarmDate(alarm, now);
      if (!nextAt) continue;
      if (!best || nextAt.getTime() < best.at.getTime()) {
        best = { alarm, at: nextAt };
      }
    }
    return best;
  }, [alarms, clockTick]);

  return {
    alarms,
    ringingAlarm,
    nextAlarm,
    clockTick,
    notificationPermission,
    addAlarm,
    toggleAlarm,
    deleteAlarm,
    dismissAlarm,
    snoozeAlarm,
    testAlarm,
    requestNotificationPermission,
    getAlarmContextSummary,
  };
}
