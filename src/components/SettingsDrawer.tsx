import { useEffect, useRef, useState, type FormEvent } from "react";
import type { User } from "firebase/auth";
import { AlarmClock, Bell, Cloud, CloudOff, Plus, Trash2, Upload, X } from "lucide-react";
import {
  ALARM_REPEAT_LABELS_ID,
  formatTimeUntilAlarm,
  getNextAlarmDate,
  VALID_ALARM_REPEATS,
  type AlarmItem,
  type AlarmRepeat,
} from "../lib/alarms";
import {
  EMOTION_LABELS_ID,
  EMOTION_LIST,
  type Emotion,
} from "../lib/expressions";
import type { MemoryCategory, MemoryFactItem } from "../lib/memory";
import {
  GITHUB_VRM_MODELS,
  normalizeGithubVrmUrl,
  type VrmCategory,
  type VrmModelOption,
} from "../lib/vrmCatalog";
import type { VoiceOption } from "../hooks/useRedQueenLive";
import type { CameraPreset } from "./VrmStage";

interface SettingsDrawerProps {
  open: boolean;
  onClose: () => void;
  selectedModelUrl: string;
  onSelectModel: (url: string, name: string) => void;
  onUploadVrmFile: (file: File) => void;
  cameraPreset: CameraPreset;
  onSelectCameraPreset: (preset: CameraPreset) => void;
  activeEmotion: Emotion;
  onSelectEmotion: (emotion: Emotion) => void;
  activeVoice: string;
  voices: VoiceOption[];
  voicesLoading: boolean;
  onSelectVoice: (voiceId: string) => void;
  memoryUser: User | null;
  memorySyncing: boolean;
  memoryFacts: MemoryFactItem[];
  savedMessagesCount: number;
  memoryCloudError: string | null;
  onSignInGoogle: () => Promise<void>;
  onSignOutCloud: () => Promise<void>;
  onAddMemoryFact: (fact: string, category?: MemoryCategory) => Promise<void>;
  onDeleteMemoryFact: (factId: string) => Promise<void>;
  onClearAllMemory: () => Promise<void>;
  alarms: AlarmItem[];
  clockTick: number;
  notificationPermission: NotificationPermission;
  onAddAlarm: (input: { time: string; label?: string; repeat?: AlarmRepeat }) => Promise<AlarmItem | null>;
  onToggleAlarm: (alarmId: string) => Promise<void>;
  onDeleteAlarm: (alarmId: string) => Promise<boolean>;
  onTestAlarm: () => void;
  onRequestNotificationPermission: () => Promise<NotificationPermission>;
}

const CAMERA_PRESETS: Array<{ id: CameraPreset; label: string }> = [
  { id: "closeup", label: "Close-up" },
  { id: "portrait", label: "Potret" },
  { id: "full", label: "Seluruh Tubuh" },
];

type ModelFilter = "all" | VrmCategory;

const MODEL_FILTERS: Array<{ id: ModelFilter; label: string }> = [
  { id: "all", label: "Semua" },
  { id: "genshin", label: "Genshin" },
  { id: "chibi", label: "Chibi" },
  { id: "red-queen", label: "Red Queen" },
  { id: "anime", label: "Anime" },
];

export function SettingsDrawer({
  open,
  onClose,
  selectedModelUrl,
  onSelectModel,
  onUploadVrmFile,
  cameraPreset,
  onSelectCameraPreset,
  activeEmotion,
  onSelectEmotion,
  activeVoice,
  voices,
  voicesLoading,
  onSelectVoice,
  memoryUser,
  memorySyncing,
  memoryFacts,
  savedMessagesCount,
  memoryCloudError,
  onSignInGoogle,
  onSignOutCloud,
  onAddMemoryFact,
  onDeleteMemoryFact,
  onClearAllMemory,
  alarms,
  clockTick,
  notificationPermission,
  onAddAlarm,
  onToggleAlarm,
  onDeleteAlarm,
  onTestAlarm,
  onRequestNotificationPermission,
}: SettingsDrawerProps) {
  const [customUrl, setCustomUrl] = useState("");
  const [urlError, setUrlError] = useState<string | null>(null);
  const [newFact, setNewFact] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const [modelFilter, setModelFilter] = useState<ModelFilter>("all");
  const [alarmTime, setAlarmTime] = useState("07:00");
  const [alarmLabel, setAlarmLabel] = useState("");
  const [alarmRepeat, setAlarmRepeat] = useState<AlarmRepeat>("daily");
  const [alarmFeedback, setAlarmFeedback] = useState<string | null>(null);
  const alarmFeedbackTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (alarmFeedbackTimerRef.current !== null) {
        window.clearTimeout(alarmFeedbackTimerRef.current);
      }
    };
  }, []);

  if (!open) return null;

  const filteredModels =
    modelFilter === "all"
      ? GITHUB_VRM_MODELS
      : GITHUB_VRM_MODELS.filter((m) => m.category === modelFilter);

  const handleLoadCustomUrl = (e: FormEvent) => {
    e.preventDefault();
    const normalized = normalizeGithubVrmUrl(customUrl);
    if (!normalized) {
      setUrlError("Masukkan URL https:// GitHub atau file .vrm yang valid.");
      return;
    }
    setUrlError(null);
    const filename = normalized.split("/").pop()?.replace(/\.vrm$/i, "") || "Model Kustom";
    onSelectModel(normalized, filename);
    setCustomUrl("");
  };

  const handleAddFact = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newFact.trim();
    if (trimmed.length < 2) return;
    await onAddMemoryFact(trimmed, "personal");
    setNewFact("");
  };

  const handleConfirmClear = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    await onClearAllMemory();
    setConfirmClear(false);
  };

  const handleCreateAlarm = async (e: FormEvent) => {
    e.preventDefault();
    const created = await onAddAlarm({
      time: alarmTime,
      label: alarmLabel.trim() || "Bangun tidur",
      repeat: alarmRepeat,
    });
    if (!created) {
      setAlarmFeedback("Pilih jam alarm yang valid (HH:MM).");
      return;
    }
    setAlarmLabel("");
    setAlarmFeedback(`Alarm ${created.time} diaktifkan.`);
    if (alarmFeedbackTimerRef.current !== null) {
      window.clearTimeout(alarmFeedbackTimerRef.current);
    }
    alarmFeedbackTimerRef.current = window.setTimeout(() => {
      alarmFeedbackTimerRef.current = null;
      setAlarmFeedback(null);
    }, 3000);
  };

  const nowDate = new Date(clockTick);

  return (
    <aside
      aria-label="Pengaturan avatar 3D, suara, ekspresi, dan memori"
      className="fixed right-3 top-16 bottom-24 z-40 flex w-[min(372px,calc(100vw-24px))] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0a0a0c]/96 text-[#f4f4f6] shadow-2xl"
    >
      <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
        <h2 className="text-sm font-semibold tracking-wide text-white">
          Model, Ekspresi & Memori
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup panel pengaturan"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-white/65 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e12d4a]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="rq-scroll flex-1 space-y-6 overflow-y-auto px-5 py-5">
        {/* Memori Jangka Panjang */}
        <section>
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-medium text-white/70">Memori Jangka Panjang</h3>
            <span className="font-mono text-[11px] tabular-nums text-white/45">
              {memoryFacts.length} fakta · {savedMessagesCount} pesan
            </span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-white/45">
            Red Queen otomatis menyimpan fakta penting & riwayat obrolan ke perangkat ini. Masuk Google untuk sinkronisasi cloud antar perangkat.
          </p>

          <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#111114] px-3 py-2.5">
            <div className="flex min-w-0 items-center gap-2 text-xs">
              {memoryUser ? (
                <Cloud className="h-3.5 w-3.5 shrink-0 text-[#4ade80]" aria-hidden="true" />
              ) : (
                <CloudOff className="h-3.5 w-3.5 shrink-0 text-white/40" aria-hidden="true" />
              )}
              <span className="truncate text-white/80">
                {memoryUser
                  ? memorySyncing
                    ? "Menyinkronkan cloud..."
                    : memoryUser.email || "Cloud tersambung"
                  : "Mode lokal aktif"}
              </span>
            </div>
            {memoryUser ? (
              <button
                type="button"
                onClick={() => void onSignOutCloud()}
                className="shrink-0 rounded-lg border border-white/12 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-white/80 transition-colors hover:bg-white/12 hover:text-white"
              >
                Keluar
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void onSignInGoogle()}
                className="shrink-0 rounded-lg bg-[#c8233c] px-2.5 py-1 text-[11px] font-medium text-white transition-colors hover:bg-[#e12d4a]"
              >
                Sinkron Cloud
              </button>
            )}
          </div>

          {memoryCloudError && (
            <p className="mt-2 text-xs text-[#ff8fa0]" role="alert">
              {memoryCloudError}
            </p>
          )}

          <form onSubmit={handleAddFact} className="mt-3 flex items-center gap-2">
            <label htmlFor="rq-add-memory" className="sr-only">
              Tambah catatan memori untuk Red Queen
            </label>
            <input
              id="rq-add-memory"
              type="text"
              value={newFact}
              onChange={(e) => setNewFact(e.target.value)}
              placeholder="Contoh: Panggil aku Raka, suka musik lo-fi"
              className="h-9 flex-1 rounded-lg border border-white/12 bg-[#141418] px-3 text-xs text-white placeholder:text-white/35 focus:border-[#e12d4a] focus:outline-none"
            />
            <button
              type="submit"
              disabled={newFact.trim().length < 2}
              aria-label="Simpan memori"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/10 text-white transition-colors hover:bg-white/18 disabled:opacity-40"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
            </button>
          </form>

          {memoryFacts.length > 0 && (
            <div className="mt-3 space-y-1.5">
              {memoryFacts.slice(0, 12).map((item) => (
                <div
                  key={item.id}
                  className="flex items-start justify-between gap-2 rounded-lg border border-white/8 bg-[#111114] px-3 py-2 text-xs text-white/85"
                >
                  <span className="leading-snug">{item.fact}</span>
                  <button
                    type="button"
                    onClick={() => void onDeleteMemoryFact(item.id)}
                    aria-label={`Hapus memori: ${item.fact}`}
                    className="mt-0.5 shrink-0 text-white/40 transition-colors hover:text-[#ff8fa0]"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
              {memoryFacts.length > 12 && (
                <p className="text-[11px] text-white/45">
                  +{memoryFacts.length - 12} memori lainnya tersimpan dan ikut diingat.
                </p>
              )}
            </div>
          )}

          {(memoryFacts.length > 0 || savedMessagesCount > 0) && (
            <div className="mt-2.5 flex items-center justify-end gap-2">
              {confirmClear && (
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="text-[11px] text-white/55 hover:text-white"
                >
                  Batal
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleConfirmClear()}
                className="text-[11px] font-medium text-[#ff8fa0]/85 transition-colors hover:text-[#ff8fa0]"
              >
                {confirmClear ? "Konfirmasi hapus semua memori" : "Hapus semua memori"}
              </button>
            </div>
          )}
        </section>

        <hr className="border-white/8" />

        {/* Alarm & Jadwal Bangun */}
        <section aria-label="Alarm dan jadwal bangun">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <AlarmClock className="h-3.5 w-3.5 text-[#ff8fa0]" aria-hidden="true" />
              <h3 className="text-xs font-medium text-white/75">Alarm & Jadwal Bangun</h3>
            </div>
            <button
              type="button"
              onClick={onTestAlarm}
              className="rounded-lg border border-white/12 bg-white/5 px-2 py-1 text-[11px] font-medium text-white/80 transition-colors hover:bg-white/12 hover:text-white"
            >
              Uji Alarm
            </button>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-white/45">
            Kamu juga bisa menyuruh Red Queen lewat obrolan, misalnya &ldquo;bangunkan aku jam 7 pagi&rdquo;. Alarm suara aktif selama tab ini tetap terbuka.
          </p>

          <form onSubmit={(e) => void handleCreateAlarm(e)} className="mt-3 space-y-2">
            <div className="grid grid-cols-[124px_1fr] gap-2">
              <label htmlFor="rq-alarm-time" className="sr-only">
                Jam alarm
              </label>
              <input
                id="rq-alarm-time"
                type="time"
                value={alarmTime}
                onChange={(e) => setAlarmTime(e.target.value)}
                required
                className="h-9 rounded-lg border border-white/12 bg-[#141418] px-2.5 font-mono text-xs text-white [color-scheme:dark] focus:border-[#e12d4a] focus:outline-none"
              />
              <label htmlFor="rq-alarm-label" className="sr-only">
                Label alarm
              </label>
              <input
                id="rq-alarm-label"
                type="text"
                maxLength={80}
                value={alarmLabel}
                onChange={(e) => setAlarmLabel(e.target.value)}
                placeholder="Label (mis. Bangun kerja)"
                className="h-9 rounded-lg border border-white/12 bg-[#141418] px-3 text-xs text-white placeholder:text-white/35 focus:border-[#e12d4a] focus:outline-none"
              />
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="rq-alarm-repeat" className="sr-only">
                Pengulangan alarm
              </label>
              <select
                id="rq-alarm-repeat"
                value={alarmRepeat}
                onChange={(e) => setAlarmRepeat(e.target.value as AlarmRepeat)}
                className="h-9 flex-1 rounded-lg border border-white/12 bg-[#141418] px-2.5 text-xs text-white focus:border-[#e12d4a] focus:outline-none"
              >
                {VALID_ALARM_REPEATS.map((rep) => (
                  <option key={rep} value={rep}>
                    {ALARM_REPEAT_LABELS_ID[rep]}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="h-9 shrink-0 rounded-lg bg-[#c8233c] px-3 text-xs font-medium text-white transition-colors hover:bg-[#e12d4a]"
              >
                Simpan Alarm
              </button>
            </div>
          </form>

          {alarmFeedback && (
            <p className="mt-2 text-xs text-[#4ade80]" role="status">
              {alarmFeedback}
            </p>
          )}

          {notificationPermission !== "granted" && (
            <button
              type="button"
              onClick={() => void onRequestNotificationPermission()}
              className="mt-2.5 flex w-full items-center justify-center gap-2 rounded-lg border border-white/10 bg-[#111114] px-3 py-2 text-[11px] font-medium text-white/75 transition-colors hover:bg-white/10 hover:text-white"
            >
              <Bell className="h-3.5 w-3.5 text-[#ff8fa0]" aria-hidden="true" />
              <span>
                {notificationPermission === "denied"
                  ? "Notifikasi browser diblokir (ubah di izin situs)"
                  : "Aktifkan Notifikasi Browser"}
              </span>
            </button>
          )}

          {alarms.length > 0 && (
            <div className="mt-3 space-y-1.5">
              {alarms.map((alarm) => {
                const nextAt = getNextAlarmDate(alarm, nowDate);
                return (
                  <div
                    key={alarm.id}
                    className={`flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 ${
                      alarm.enabled
                        ? "border-[#c8233c]/35 bg-[#130b0d]"
                        : "border-white/8 bg-[#111114] opacity-70"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-baseline gap-2">
                        <span className="font-mono text-sm font-semibold tabular-nums text-white">
                          {alarm.time}
                        </span>
                        <span className="truncate text-xs text-white/80">
                          {alarm.label}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-white/45">
                        {ALARM_REPEAT_LABELS_ID[alarm.repeat]} ·{" "}
                        {alarm.enabled ? formatTimeUntilAlarm(nextAt, nowDate) : "Nonaktif"}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={alarm.enabled}
                        aria-label={`${alarm.enabled ? "Matikan" : "Aktifkan"} alarm ${alarm.time}`}
                        onClick={() => void onToggleAlarm(alarm.id)}
                        className={`relative h-5 w-9 rounded-full transition-colors ${
                          alarm.enabled ? "bg-[#c8233c]" : "bg-white/20"
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
                            alarm.enabled ? "left-4.5" : "left-0.5"
                          }`}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteAlarm(alarm.id)}
                        aria-label={`Hapus alarm ${alarm.time} ${alarm.label}`}
                        className="flex h-7 w-7 items-center justify-center rounded-lg text-white/45 transition-colors hover:bg-white/10 hover:text-[#ff8fa0]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <hr className="border-white/8" />

        {/* Uji Ekspresi Wajah */}
        <section>
          <h3 className="text-xs font-medium text-white/70">Ekspresi Wajah</h3>
          <p className="mt-1 text-xs leading-relaxed text-white/45">
            Saat bicara langsung, Red Queen otomatis mengatur ekspresi sendiri. Tekan di bawah untuk menguji langsung.
          </p>
          <div className="mt-3 grid grid-cols-3 gap-1.5">
            {EMOTION_LIST.map((emotion) => {
              const active = activeEmotion === emotion;
              return (
                <button
                  key={emotion}
                  type="button"
                  onClick={() => onSelectEmotion(emotion)}
                  aria-pressed={active}
                  className={`h-9 rounded-lg px-2 text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e12d4a] ${
                    active
                      ? "bg-[#c8233c] text-white"
                      : "border border-white/10 bg-[#141418] text-white/80 hover:bg-white/12 hover:text-white"
                  }`}
                >
                  {EMOTION_LABELS_ID[emotion]}
                </button>
              );
            })}
          </div>
        </section>

        <hr className="border-white/8" />

        {/* Framing Kamera */}
        <section>
          <h3 className="text-xs font-medium text-white/70">Sudut Kamera</h3>
          <div className="mt-2.5 grid grid-cols-3 gap-1 rounded-xl bg-[#141418] p-1">
            {CAMERA_PRESETS.map((preset) => {
              const active = cameraPreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onSelectCameraPreset(preset.id)}
                  aria-pressed={active}
                  className={`h-8 rounded-lg px-2 text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e12d4a] ${
                    active
                      ? "bg-white text-black"
                      : "text-white/70 hover:text-white"
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </section>

        <hr className="border-white/8" />

        {/* Pilihan Suara Wanita Gemini Live */}
        <section>
          <label htmlFor="rq-voice-select" className="block text-xs font-medium text-white/70">
            Suara Wanita
          </label>
          <select
            id="rq-voice-select"
            value={activeVoice}
            onChange={(e) => onSelectVoice(e.target.value)}
            className="mt-2 h-10 w-full rounded-lg border border-white/12 bg-[#141418] px-3 text-sm text-white focus:border-[#e12d4a] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#e12d4a]"
          >
            {!voices.some((v) => v.id === activeVoice) && (
              <option value={activeVoice}>
                {voicesLoading ? `${activeVoice} (memuat daftar suara...)` : activeVoice}
              </option>
            )}
            {voices.map((v) => (
              <option key={v.id} value={v.id}>
                {v.displayName} {v.languageCode ? `(${v.languageCode})` : ""}
              </option>
            ))}
          </select>
          <p className="mt-1.5 text-xs text-white/45">
            Mengganti suara akan menyambungkan ulang sesi panggilan dengan memori yang tetap tersimpan.
          </p>
        </section>

        <hr className="border-white/8" />

        {/* Daftar Model Anime 3D VRM dari GitHub */}
        <section>
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-medium text-white/70">
              Model Anime 3D (GitHub)
            </h3>
            <span className="font-mono text-[11px] tabular-nums text-white/45">
              {filteredModels.length} model
            </span>
          </div>
          <div
            role="tablist"
            aria-label="Filter kategori model 3D"
            className="mt-2.5 flex flex-wrap gap-1 rounded-xl bg-[#141418] p-1"
          >
            {MODEL_FILTERS.map((filter) => {
              const active = modelFilter === filter.id;
              return (
                <button
                  key={filter.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setModelFilter(filter.id)}
                  className={`h-7 flex-1 rounded-lg px-2 text-[11px] font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e12d4a] ${
                    active
                      ? "bg-[#c8233c] text-white"
                      : "text-white/65 hover:text-white"
                  }`}
                >
                  {filter.label}
                </button>
              );
            })}
          </div>
          <div className="mt-3 space-y-2">
            {filteredModels.map((model: VrmModelOption) => {
              const active = selectedModelUrl === model.url;
              return (
                <button
                  key={model.id}
                  type="button"
                  onClick={() => onSelectModel(model.url, model.name)}
                  aria-pressed={active}
                  className={`w-full rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e12d4a] ${
                    active
                      ? "border-[#c8233c] bg-[#c8233c]/15"
                      : "border-white/10 bg-[#111114] hover:border-white/20 hover:bg-[#18181d]"
                  }`}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-medium text-white">{model.name}</span>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-white/45">
                      {model.sizeLabel}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] leading-snug text-white/55">
                    {model.description}
                  </p>
                  <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-white/45">
                    <span className="truncate">
                      {model.sourceRepo} · {model.license}
                    </span>
                    <span className={`shrink-0 whitespace-nowrap ${active ? "font-medium text-[#ff8fa0]" : "text-white/55"}`}>
                      {active ? "Aktif" : model.tag || "Pilih"}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* URL Kustom GitHub / Upload File .vrm */}
        <section className="space-y-3 pb-2">
          <form onSubmit={handleLoadCustomUrl} className="space-y-2">
            <label htmlFor="rq-custom-vrm-url" className="block text-xs font-medium text-white/70">
              URL GitHub .vrm Kustom
            </label>
            <input
              id="rq-custom-vrm-url"
              type="url"
              value={customUrl}
              onChange={(e) => {
                setCustomUrl(e.target.value);
                if (urlError) setUrlError(null);
              }}
              placeholder="https://github.com/.../avatar.vrm"
              className="h-10 w-full rounded-lg border border-white/12 bg-[#141418] px-3 text-xs text-white placeholder:text-white/35 focus:border-[#e12d4a] focus:outline-none"
            />
            {urlError && (
              <p className="text-xs text-[#ff8fa0]" role="alert">
                {urlError}
              </p>
            )}
            <button
              type="submit"
              className="h-9 w-full rounded-lg border border-white/15 bg-white/10 text-xs font-medium text-white transition-colors hover:bg-white/18 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e12d4a]"
            >
              Muat dari URL
            </button>
          </form>

          <label className="flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-white/20 bg-[#111114] text-xs font-medium text-white/75 transition-colors hover:border-white/35 hover:text-white">
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Unggah File .vrm Lokal</span>
            <input
              type="file"
              accept=".vrm"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onUploadVrmFile(file);
                e.currentTarget.value = "";
              }}
            />
          </label>
        </section>
      </div>
    </aside>
  );
}
