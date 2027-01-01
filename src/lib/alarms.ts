export type AlarmRepeat = "once" | "daily" | "weekdays" | "weekends";

export const VALID_ALARM_REPEATS: readonly AlarmRepeat[] = [
  "once",
  "daily",
  "weekdays",
  "weekends",
] as const;

export const ALARM_REPEAT_LABELS_ID: Record<AlarmRepeat, string> = {
  once: "Sekali",
  daily: "Setiap hari",
  weekdays: "Hari kerja (Sen–Jum)",
  weekends: "Akhir pekan (Sab–Min)",
};

export const MAX_ALARMS = 20;

export interface AlarmItem {
  id: string;
  time: string; // strict "HH:MM" 24-hour local time
  label: string;
  repeat: AlarmRepeat;
  enabled: boolean;
  createdAtMs: number;
  lastTriggeredKey?: string;
}

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/g;

export function normalizeAlarmRepeat(raw: unknown): AlarmRepeat {
  if (typeof raw !== "string") return "once";
  const lower = raw.toLowerCase().trim();
  if ((VALID_ALARM_REPEATS as readonly string[]).includes(lower)) {
    return lower as AlarmRepeat;
  }
  if (/tiap\s*hari|setiap\s*hari|daily|everyday|every\s*day|harian/.test(lower)) {
    return "daily";
  }
  if (/hari\s*kerja|weekday|senin.*jumat|mon.*fri/.test(lower)) {
    return "weekdays";
  }
  if (/akhir\s*pekan|weekend|sabtu|minggu|sat.*sun/.test(lower)) {
    return "weekends";
  }
  return "once";
}

export function sanitizeAlarmLabel(raw: unknown): string {
  if (typeof raw !== "string") return "Bangun tidur";
  const clean = raw.replace(CONTROL_CHARS_RE, " ").replace(/\s+/g, " ").trim();
  return clean.slice(0, 80) || "Bangun tidur";
}

function pad2(n: number): string {
  return String(Math.floor(n)).padStart(2, "0");
}

/**
 * Parses common 24h or Indonesian spoken times (e.g. "07:00", "7.30", "jam 7 pagi",
 * "7 malam", "19:15", "12 malam") into canonical 24-hour "HH:MM".
 */
export function normalizeAlarmTime(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.toLowerCase().trim();
  if (!text) return null;

  const isMorning = /\b(pagi|subuh|dini\s*hari|am)\b/.test(text);
  const isAfternoon = /\b(siang)\b/.test(text);
  const isEvening = /\b(sore)\b/.test(text);
  const isNight = /\b(malam|pm)\b/.test(text);

  const match = text.match(/(\d{1,2})(?:[:.](\d{1,2}))?/);
  if (!match) return null;

  let hour = Number(match[1]);
  const minute = match[2] !== undefined ? Number(match[2]) : 0;

  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;
  if (minute < 0 || minute > 59) return null;

  if (isEvening && hour >= 1 && hour <= 11) {
    hour += 12;
  } else if (isNight && hour >= 1 && hour <= 11) {
    hour += 12;
  } else if (isNight && hour === 12) {
    hour = 0; // "12 malam" -> 00:00
  } else if (isAfternoon && hour >= 1 && hour <= 5) {
    hour += 12;
  } else if (isMorning && hour === 12) {
    hour = 0; // "12 AM" -> 00:00
  }

  if (hour < 0 || hour > 23) return null;
  return `${pad2(hour)}:${pad2(minute)}`;
}

export function formatLocalDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function formatLocalTimeHHMM(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function matchesRepeatDay(repeat: AlarmRepeat, dayOfWeek: number): boolean {
  // JS Date.getDay(): 0=Sun, 1=Mon..5=Fri, 6=Sat
  if (repeat === "weekdays") return dayOfWeek >= 1 && dayOfWeek <= 5;
  if (repeat === "weekends") return dayOfWeek === 0 || dayOfWeek === 6;
  return true;
}

export function shouldAlarmFireNow(
  alarm: AlarmItem,
  now: Date,
): { fire: boolean; triggerKey: string } {
  const triggerKey = formatLocalDateKey(now);
  if (!alarm.enabled) return { fire: false, triggerKey };
  if (alarm.lastTriggeredKey === triggerKey) return { fire: false, triggerKey };

  const currentHHMM = formatLocalTimeHHMM(now);
  if (alarm.time !== currentHHMM) return { fire: false, triggerKey };
  if (!matchesRepeatDay(alarm.repeat, now.getDay())) return { fire: false, triggerKey };

  return { fire: true, triggerKey };
}

export function getNextAlarmDate(alarm: AlarmItem, from = new Date()): Date | null {
  if (!alarm.enabled) return null;
  const parts = alarm.time.split(":");
  if (parts.length !== 2) return null;
  const hour = Number(parts[0]);
  const minute = Number(parts[1]);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;

  for (let dayOffset = 0; dayOffset <= 7; dayOffset++) {
    const candidate = new Date(
      from.getFullYear(),
      from.getMonth(),
      from.getDate() + dayOffset,
      hour,
      minute,
      0,
      0,
    );
    if (candidate.getTime() <= from.getTime()) continue;
    if (matchesRepeatDay(alarm.repeat, candidate.getDay())) {
      return candidate;
    }
  }
  return null;
}

export function formatTimeUntilAlarm(target: Date | null, now = new Date()): string {
  if (!target) return "Nonaktif";
  const diffMs = target.getTime() - now.getTime();
  if (diffMs <= 0) return "Sekarang";
  const totalMins = Math.ceil(diffMs / 60_000);
  if (totalMins < 60) return `${totalMins} mnt lagi`;
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    return remHours > 0 ? `${days} hari ${remHours} jam lagi` : `${days} hari lagi`;
  }
  return mins > 0 ? `${hours} jam ${mins} mnt lagi` : `${hours} jam lagi`;
}

export function sortAlarms(list: AlarmItem[]): AlarmItem[] {
  return [...list].sort((a, b) => {
    if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
    return a.time.localeCompare(b.time);
  });
}

export function upsertAlarm(list: AlarmItem[], alarm: AlarmItem): AlarmItem[] {
  const withoutExisting = list.filter((item) => item.id !== alarm.id);
  return sortAlarms([alarm, ...withoutExisting]).slice(0, MAX_ALARMS);
}

export function createSnoozeAlarm(baseAlarm: AlarmItem, snoozeMinutes = 5, now = new Date()): AlarmItem {
  const next = new Date(now.getTime() + Math.max(1, snoozeMinutes) * 60_000);
  const time = formatLocalTimeHHMM(next);
  return {
    id: `snooze-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    time,
    label: `Tunda: ${baseAlarm.label}`.slice(0, 80),
    repeat: "once",
    enabled: true,
    createdAtMs: now.getTime(),
  };
}

export function buildAlarmContextSummary(alarms: AlarmItem[], now = new Date()): string {
  const localClock = `${formatLocalTimeHHMM(now)}`;
  const active = sortAlarms(alarms.filter((a) => a.enabled));
  if (active.length === 0) {
    return `Waktu lokal The Creator saat ini: ${localClock}. Belum ada alarm aktif.`;
  }
  const lines = active
    .slice(0, 8)
    .map((a) => `- [${a.id}] ${a.time} (${ALARM_REPEAT_LABELS_ID[a.repeat]}): ${a.label}`)
    .join("\n");
  return `Waktu lokal The Creator saat ini: ${localClock}.\nAlarm aktif:\n${lines}`;
}
