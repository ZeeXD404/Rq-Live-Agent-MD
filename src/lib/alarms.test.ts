import test from "node:test";
import assert from "node:assert/strict";
import {
  buildAlarmContextSummary,
  createSnoozeAlarm,
  formatTimeUntilAlarm,
  getNextAlarmDate,
  normalizeAlarmRepeat,
  normalizeAlarmTime,
  sanitizeAlarmLabel,
  shouldAlarmFireNow,
  upsertAlarm,
  type AlarmItem,
} from "./alarms.ts";

test("normalizeAlarmTime parses 24h, dotted, and Indonesian spoken times", () => {
  assert.equal(normalizeAlarmTime("07:00"), "07:00");
  assert.equal(normalizeAlarmTime("7.30"), "07:30");
  assert.equal(normalizeAlarmTime("jam 7 pagi"), "07:00");
  assert.equal(normalizeAlarmTime("jam 6:15 pagi"), "06:15");
  assert.equal(normalizeAlarmTime("jam 7 malam"), "19:00");
  assert.equal(normalizeAlarmTime("jam 3 sore"), "15:00");
  assert.equal(normalizeAlarmTime("jam 2 siang"), "14:00");
  assert.equal(normalizeAlarmTime("12 malam"), "00:00");
  assert.equal(normalizeAlarmTime("12 am"), "00:00");
  assert.equal(normalizeAlarmTime("25:00"), null);
  assert.equal(normalizeAlarmTime("07:99"), null);
  assert.equal(normalizeAlarmTime("besok ya"), null);
});

test("normalizeAlarmRepeat and sanitizeAlarmLabel handle Indonesian inputs cleanly", () => {
  assert.equal(normalizeAlarmRepeat("daily"), "daily");
  assert.equal(normalizeAlarmRepeat("setiap hari"), "daily");
  assert.equal(normalizeAlarmRepeat("hari kerja"), "weekdays");
  assert.equal(normalizeAlarmRepeat("akhir pekan"), "weekends");
  assert.equal(normalizeAlarmRepeat("sekali"), "once");
  assert.equal(sanitizeAlarmLabel("  Bangun\n\u0000kuliah  "), "Bangun kuliah");
  assert.equal(sanitizeAlarmLabel(""), "Bangun tidur");
});

test("shouldAlarmFireNow honors exact minute, repeat days, and duplicate guard", () => {
  // Friday 2027-01-01 07:00 local time
  const friday7am = new Date(2027, 0, 1, 7, 0, 15, 0);
  const saturday7am = new Date(2027, 0, 2, 7, 0, 0, 0);

  const weekdayAlarm: AlarmItem = {
    id: "a1",
    time: "07:00",
    label: "Kerja",
    repeat: "weekdays",
    enabled: true,
    createdAtMs: 1,
  };
  const first = shouldAlarmFireNow(weekdayAlarm, friday7am);
  assert.equal(first.fire, true);

  // Already fired this minute
  const alreadyFired: AlarmItem = { ...weekdayAlarm, lastTriggeredKey: first.triggerKey };
  assert.equal(shouldAlarmFireNow(alreadyFired, friday7am).fire, false);

  // Saturday skips weekdays alarm
  assert.equal(shouldAlarmFireNow(weekdayAlarm, saturday7am).fire, false);

  // Weekends alarm fires Saturday
  const weekendAlarm: AlarmItem = { ...weekdayAlarm, id: "a2", repeat: "weekends" };
  assert.equal(shouldAlarmFireNow(weekendAlarm, saturday7am).fire, true);
});

test("getNextAlarmDate and formatTimeUntilAlarm compute next trigger accurately", () => {
  const now = new Date(2027, 0, 1, 6, 30, 0, 0); // Friday 06:30
  const alarm: AlarmItem = {
    id: "a1",
    time: "07:00",
    label: "Bangun",
    repeat: "daily",
    enabled: true,
    createdAtMs: 1,
  };
  const next = getNextAlarmDate(alarm, now);
  assert.ok(next !== null);
  assert.equal(next.getDate(), 1);
  assert.equal(next.getHours(), 7);
  assert.equal(formatTimeUntilAlarm(next, now), "30 mnt lagi");

  // Past 07:00 today -> jumps to tomorrow
  const later = new Date(2027, 0, 1, 9, 0, 0, 0);
  const nextDay = getNextAlarmDate(alarm, later);
  assert.equal(nextDay?.getDate(), 2);
  assert.equal(formatTimeUntilAlarm(nextDay ?? null, later), "22 jam lagi");
});

test("createSnoozeAlarm, upsertAlarm, and buildAlarmContextSummary stay clean", () => {
  const now = new Date(2027, 0, 1, 7, 0, 0, 0);
  const base: AlarmItem = {
    id: "a1",
    time: "07:00",
    label: "Pagi",
    repeat: "daily",
    enabled: true,
    createdAtMs: 1,
  };
  const snooze = createSnoozeAlarm(base, 5, now);
  assert.equal(snooze.time, "07:05");
  assert.equal(snooze.repeat, "once");

  const list = upsertAlarm([base], snooze);
  assert.equal(list.length, 2);
  assert.equal(list[0].time, "07:00");
  assert.equal(list[1].time, "07:05");

  const summary = buildAlarmContextSummary(list, now);
  assert.ok(summary.includes("07:00"));
  assert.ok(summary.includes("07:05"));
  assert.ok(summary.includes("Waktu lokal"));
});
