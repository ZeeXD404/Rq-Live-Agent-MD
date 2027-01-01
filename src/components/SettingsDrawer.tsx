import { useState, type FormEvent } from "react";
import { Upload, X } from "lucide-react";
import {
  EMOTION_LABELS_ID,
  EMOTION_LIST,
  type Emotion,
} from "../lib/expressions";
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
}: SettingsDrawerProps) {
  const [customUrl, setCustomUrl] = useState("");
  const [urlError, setUrlError] = useState<string | null>(null);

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

  return (
    <aside
      aria-label="Pengaturan avatar 3D, suara, dan ekspresi"
      className="fixed right-3 top-16 bottom-24 z-40 flex w-[min(360px,calc(100vw-24px))] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#140b0e]/95 text-[#f5ecee] shadow-2xl"
    >
      <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
        <h2 className="text-sm font-semibold tracking-wide text-white">
          Model & Ekspresi
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup panel model dan ekspresi"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-white/65 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e12d4a]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="rq-scroll flex-1 space-y-6 overflow-y-auto px-5 py-5">
        {/* Uji Ekspresi Wajah */}
        <section>
          <h3 className="text-xs font-medium text-white/60">Ekspresi Wajah</h3>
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
                      : "border border-white/10 bg-white/5 text-white/80 hover:bg-white/12 hover:text-white"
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
          <h3 className="text-xs font-medium text-white/60">Sudut Kamera</h3>
          <div className="mt-2.5 grid grid-cols-3 gap-1 rounded-xl bg-white/5 p-1">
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
                      ? "bg-white text-[#140b0e]"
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
          <label htmlFor="rq-voice-select" className="block text-xs font-medium text-white/60">
            Suara Wanita
          </label>
          <select
            id="rq-voice-select"
            value={activeVoice}
            onChange={(e) => onSelectVoice(e.target.value)}
            className="mt-2 h-10 w-full rounded-lg border border-white/12 bg-[#1e1216] px-3 text-sm text-white focus:border-[#e12d4a] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#e12d4a]"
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
            Mengganti suara akan menyambungkan ulang sesi panggilan dengan suara yang dipilih.
          </p>
        </section>

        <hr className="border-white/8" />

        {/* Daftar Model Anime 3D VRM dari GitHub */}
        <section>
          <h3 className="text-xs font-medium text-white/60">Model Anime 3D (GitHub)</h3>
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
                      : "border-white/10 bg-white/[0.03] hover:border-white/20 hover:bg-white/[0.06]"
                  }`}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-medium text-white">{model.name}</span>
                    <span className="font-mono text-[11px] tabular-nums text-white/45">
                      {model.sizeLabel}
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-white/50">
                    {model.sourceRepo} · {active ? "Aktif" : "Pilih"}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* URL Kustom GitHub / Upload File .vrm */}
        <section className="space-y-3 pb-2">
          <form onSubmit={handleLoadCustomUrl} className="space-y-2">
            <label htmlFor="rq-custom-vrm-url" className="block text-xs font-medium text-white/60">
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
              className="h-10 w-full rounded-lg border border-white/12 bg-[#1e1216] px-3 text-xs text-white placeholder:text-white/35 focus:border-[#e12d4a] focus:outline-none"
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

          <label className="flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-white/20 bg-white/[0.02] text-xs font-medium text-white/75 transition-colors hover:border-white/35 hover:text-white">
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
