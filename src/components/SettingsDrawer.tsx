import { useState, type FormEvent } from "react";
import type { User } from "firebase/auth";
import { Cloud, CloudOff, Plus, Trash2, Upload, X } from "lucide-react";
import {
  EMOTION_LABELS_ID,
  EMOTION_LIST,
  type Emotion,
} from "../lib/expressions";
import type { MemoryCategory, MemoryFactItem } from "../lib/memory";
import {
  GITHUB_VRM_MODELS,
  normalizeGithubVrmUrl,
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
}

const CAMERA_PRESETS: Array<{ id: CameraPreset; label: string }> = [
  { id: "closeup", label: "Close-up" },
  { id: "portrait", label: "Potret" },
  { id: "full", label: "Seluruh Tubuh" },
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
}: SettingsDrawerProps) {
  const [customUrl, setCustomUrl] = useState("");
  const [urlError, setUrlError] = useState<string | null>(null);
  const [newFact, setNewFact] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);

  if (!open) return null;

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
              {GITHUB_VRM_MODELS.length} model
            </span>
          </div>
          <div className="mt-3 space-y-2">
            {GITHUB_VRM_MODELS.map((model: VrmModelOption) => {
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
