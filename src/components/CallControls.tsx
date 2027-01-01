import {
  ChevronDown,
  ChevronUp,
  MessageSquare,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  SlidersHorizontal,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { CallStatus } from "../hooks/useRedQueenLive";

interface CallControlsProps {
  status: CallStatus;
  micEnabled: boolean;
  camEnabled: boolean;
  speakerEnabled: boolean;
  dockHidden: boolean;
  activeDrawer: "none" | "settings" | "transcript";
  onToggleMic: () => void;
  onToggleCamera: () => void;
  onToggleSpeaker: () => void;
  onToggleDrawer: (drawer: "settings" | "transcript") => void;
  onToggleDock: () => void;
  onHangUp: () => void;
  onReconnect: () => void;
}

export function CallControls({
  status,
  micEnabled,
  camEnabled,
  speakerEnabled,
  dockHidden,
  activeDrawer,
  onToggleMic,
  onToggleCamera,
  onToggleSpeaker,
  onToggleDrawer,
  onToggleDock,
  onHangUp,
  onReconnect,
}: CallControlsProps) {
  const isCallActive = status === "connected" || status === "connecting";

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex flex-col items-center px-3 pb-4">
      <button
        type="button"
        onClick={onToggleDock}
        aria-label={dockHidden ? "Tampilkan kontrol panggilan" : "Sembunyikan kontrol panggilan"}
        className="pointer-events-auto mb-2 flex h-7 items-center gap-1.5 rounded-t-lg border border-white/10 bg-[#140b0e]/90 px-3 text-xs font-medium text-white/75 transition-colors hover:bg-[#241319] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e12d4a]"
      >
        {dockHidden ? (
          <>
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Tampilkan Kontrol</span>
          </>
        ) : (
          <>
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Sembunyikan</span>
          </>
        )}
      </button>

      <div
        className={`pointer-events-auto flex max-w-[96vw] items-center gap-1.5 rounded-2xl border border-white/10 bg-[#140b0e]/92 p-2 shadow-2xl transition-all duration-200 sm:gap-2 ${
          dockHidden ? "translate-y-[140%] opacity-0 pointer-events-none" : "translate-y-0 opacity-100"
        }`}
        role="toolbar"
        aria-label="Kontrol video call Red Queen"
      >
        <button
          type="button"
          onClick={onToggleMic}
          aria-pressed={micEnabled}
          aria-label={micEnabled ? "Matikan mikrofon" : "Nyalakan mikrofon"}
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e12d4a] ${
            micEnabled
              ? "bg-white/10 text-white hover:bg-white/18"
              : "bg-[#c8233c]/25 text-[#ff8fa0] hover:bg-[#c8233c]/35"
          }`}
        >
          {micEnabled ? (
            <Mic className="h-5 w-5" aria-hidden="true" />
          ) : (
            <MicOff className="h-5 w-5" aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          onClick={onToggleCamera}
          aria-pressed={camEnabled}
          aria-label={camEnabled ? "Matikan kamera" : "Nyalakan kamera"}
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e12d4a] ${
            camEnabled
              ? "bg-white/20 text-white hover:bg-white/25"
              : "bg-white/10 text-white/75 hover:bg-white/18 hover:text-white"
          }`}
        >
          {camEnabled ? (
            <Video className="h-5 w-5" aria-hidden="true" />
          ) : (
            <VideoOff className="h-5 w-5" aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          onClick={onToggleSpeaker}
          aria-pressed={speakerEnabled}
          aria-label={speakerEnabled ? "Bisukan suara Red Queen" : "Aktifkan suara Red Queen"}
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e12d4a] ${
            speakerEnabled
              ? "bg-white/10 text-white hover:bg-white/18"
              : "bg-white/5 text-white/45 hover:bg-white/15 hover:text-white"
          }`}
        >
          {speakerEnabled ? (
            <Volume2 className="h-5 w-5" aria-hidden="true" />
          ) : (
            <VolumeX className="h-5 w-5" aria-hidden="true" />
          )}
        </button>

        <div className="mx-0.5 h-6 w-px bg-white/10" aria-hidden="true" />

        <button
          type="button"
          onClick={() => onToggleDrawer("transcript")}
          aria-expanded={activeDrawer === "transcript"}
          aria-label="Buka panel percakapan dan pesan teks"
          className={`flex h-11 shrink-0 items-center gap-2 rounded-xl px-3 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e12d4a] ${
            activeDrawer === "transcript"
              ? "bg-white text-[#140b0e]"
              : "bg-white/10 text-white hover:bg-white/18"
          }`}
        >
          <MessageSquare className="h-4 w-4" aria-hidden="true" />
          <span className="hidden sm:inline">Percakapan</span>
        </button>

        <button
          type="button"
          onClick={() => onToggleDrawer("settings")}
          aria-expanded={activeDrawer === "settings"}
          aria-label="Buka pengaturan model 3D, suara, dan ekspresi"
          className={`flex h-11 shrink-0 items-center gap-2 rounded-xl px-3 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e12d4a] ${
            activeDrawer === "settings"
              ? "bg-white text-[#140b0e]"
              : "bg-white/10 text-white hover:bg-white/18"
          }`}
        >
          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
          <span className="hidden sm:inline">Model & Ekspresi</span>
        </button>

        <div className="mx-0.5 h-6 w-px bg-white/10" aria-hidden="true" />

        {isCallActive ? (
          <button
            type="button"
            onClick={onHangUp}
            aria-label="Akhiri panggilan"
            className="flex h-11 shrink-0 items-center gap-2 rounded-xl bg-[#c8233c] px-4 text-sm font-semibold text-white whitespace-nowrap transition-colors hover:bg-[#e12d4a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <PhoneOff className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Akhiri</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onReconnect}
            aria-label="Sambung ulang panggilan"
            className="flex h-11 shrink-0 items-center gap-2 rounded-xl bg-[#c8233c] px-4 text-sm font-semibold text-white whitespace-nowrap transition-colors hover:bg-[#e12d4a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <Phone className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Sambung</span>
          </button>
        )}
      </div>
    </div>
  );
}
