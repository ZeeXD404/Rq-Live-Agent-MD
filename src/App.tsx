import { useCallback, useEffect, useRef, useState } from "react";
import { AlarmClock, RefreshCw, RotateCcw, Volume2 } from "lucide-react";
import { CallControls } from "./components/CallControls";
import { SearchSystemPanel } from "./components/SearchSystemPanel";
import { SettingsDrawer } from "./components/SettingsDrawer";
import { TranscriptDrawer } from "./components/TranscriptDrawer";
import { VrmStage, type CameraPreset } from "./components/VrmStage";
import { WakeAlarmOverlay } from "./components/WakeAlarmOverlay";
import { useAlarmStore } from "./hooks/useAlarmStore";
import { useMemoryStore } from "./hooks/useMemoryStore";
import {
  useRedQueenLive,
  type AlarmCommand,
} from "./hooks/useRedQueenLive";
import type { AlarmItem } from "./lib/alarms";
import { EMOTION_LABELS_ID } from "./lib/expressions";
import { DEFAULT_VRM_MODEL, GITHUB_VRM_MODELS } from "./lib/vrmCatalog";

function formatCallTimer(totalSec: number): string {
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export default function App() {
  const [selectedModelUrl, setSelectedModelUrl] = useState(DEFAULT_VRM_MODEL.url);
  const [selectedModelName, setSelectedModelName] = useState(DEFAULT_VRM_MODEL.name);
  const [modelReloadSignal, setModelReloadSignal] = useState(0);
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>("full");
  const [resetCameraSignal, setResetCameraSignal] = useState(0);
  const [activeDrawer, setActiveDrawer] = useState<"none" | "settings" | "transcript">("none");
  const [dockHidden, setDockHidden] = useState(false);
  const [searchPanelOpen, setSearchPanelOpen] = useState(false);

  const memory = useMemoryStore("Kore", selectedModelUrl);
  const wakeUpFnRef = useRef<((alarm: AlarmItem) => void) | null>(null);

  const alarmStore = useAlarmStore({
    user: memory.user,
    onAlarmTrigger: useCallback((alarm: AlarmItem) => {
      wakeUpFnRef.current?.(alarm);
    }, []),
  });

  const handleAlarmCommand = useCallback(
    async (cmd: AlarmCommand): Promise<Record<string, unknown>> => {
      if (cmd.action === "set") {
        const created = await alarmStore.addAlarm({
          time: cmd.time,
          label: cmd.label,
          repeat: cmd.repeat,
        });
        if (!created) {
          return { ok: false, error: "Jam alarm tidak valid." };
        }
        return {
          ok: true,
          alarm: {
            id: created.id,
            time: created.time,
            label: created.label,
            repeat: created.repeat,
          },
        };
      }
      if (cmd.action === "list") {
        return {
          ok: true,
          alarms: alarmStore.alarms.map((a) => ({
            id: a.id,
            time: a.time,
            label: a.label,
            repeat: a.repeat,
            enabled: a.enabled,
          })),
        };
      }
      if (cmd.action === "delete") {
        const deleted = await alarmStore.deleteAlarm(cmd.target);
        return deleted
          ? { ok: true, target: cmd.target }
          : { ok: false, error: `Alarm "${cmd.target}" tidak ditemukan.` };
      }
      return { ok: false, error: "Aksi alarm tidak dikenali." };
    },
    [alarmStore],
  );

  const live = useRedQueenLive({
    getMemoryContextPrompt: memory.getMemoryContextPrompt,
    getAlarmContextPrompt: alarmStore.getAlarmContextSummary,
    onRecordTurn: memory.recordTurn,
    onCameraFramingChange: setCameraPreset,
    onAlarmCommand: handleAlarmCommand,
  });

  useEffect(() => {
    wakeUpFnRef.current = live.sendWakeUpPrompt;
  }, [live.sendWakeUpPrompt]);

  // Open the transient left holographic browser panel ONLY when Red Queen activates web/image tools.
  useEffect(() => {
    if (live.activeSearch || live.lastSearchResult) {
      setSearchPanelOpen(true);
    } else if (live.status === "ended") {
      setSearchPanelOpen(false);
    }
  }, [live.activeSearch, live.lastSearchResult, live.status]);

  const handleCloseSearchPanel = useCallback(() => {
    setSearchPanelOpen(false);
    live.clearSearchResult();
  }, [live]);

  const handleResetCamera = useCallback(() => {
    setResetCameraSignal((n) => n + 1);
  }, []);

  const isSearchingNow = Boolean(live.activeSearch);

  const [vrmLoad, setVrmLoad] = useState<{
    loading: boolean;
    progress: number;
    error: string | null;
    loadedUrl: string | null;
  }>({
    loading: true,
    progress: 0,
    error: null,
    loadedUrl: null,
  });

  const blobUrlRef = useRef<string | null>(null);
  const pipVideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (pipVideoRef.current && live.localStream) {
      pipVideoRef.current.srcObject = live.localStream;
    }
  }, [live.localStream]);

  useEffect(() => {
    return () => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
      }
    };
  }, []);

  // Keyboard shortcut 'H' to toggle dock visibility (cinema/zen view).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable;
      if (isInput) return;
      if (e.key === "h" || e.key === "H") {
        setDockHidden((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleToggleDrawer = useCallback((drawer: "settings" | "transcript") => {
    setActiveDrawer((prev) => (prev === drawer ? "none" : drawer));
  }, []);

  const handleSelectModel = useCallback((url: string, name: string) => {
    if (blobUrlRef.current && blobUrlRef.current !== url) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
    setSelectedModelUrl(url);
    setSelectedModelName(name);
  }, []);

  const handleUploadVrmFile = useCallback((file: File) => {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
    }
    const blobUrl = URL.createObjectURL(file);
    blobUrlRef.current = blobUrl;
    setSelectedModelUrl(blobUrl);
    setSelectedModelName(file.name.replace(/\.vrm$/i, ""));
  }, []);

  const handleRetryModel = useCallback(() => {
    setModelReloadSignal((n) => n + 1);
  }, []);

  const statusText =
    live.status === "connected"
      ? live.activeSearch
        ? "Menelusuri web..."
        : live.speaking
          ? "Sedang berbicara"
          : live.isThinking
            ? "Berpikir..."
            : live.micLevel > 0.12
              ? "Mendengarkan"
              : "Tersambung"
      : live.status === "connecting"
        ? live.reconnecting
          ? "Menyambung ulang..."
          : "Menghubungkan..."
        : live.status === "ended"
          ? "Panggilan selesai"
          : live.status === "error"
            ? "Gangguan koneksi"
            : "Terputus";

  return (
    <main
      className="relative h-full w-full overflow-hidden bg-black text-[#f4f4f6]"
      data-call-status={live.status}
      data-emotion={live.emotion}
      data-memory-count={memory.facts.length}
    >
      {/* Full-viewport 3D Anime VRM Video Call Stage */}
      <VrmStage
        modelUrl={selectedModelUrl}
        modelName={selectedModelName}
        modelReloadSignal={modelReloadSignal}
        isChibiHint={
          GITHUB_VRM_MODELS.find((m) => m.url === selectedModelUrl)?.category === "chibi"
        }
        isSearching={isSearchingNow}
        cameraPreset={cameraPreset}
        resetCameraSignal={resetCameraSignal}
        sampleAudioFrame={live.sampleAudioFrame}
        getEmotionTarget={live.getEmotionTarget}
        onLoadStateChange={setVrmLoad}
      />

      {/* Top minimal scrim + single-row header */}
      <header className="pointer-events-none fixed inset-x-0 top-0 z-30 flex items-center justify-between gap-4 bg-gradient-to-b from-black/90 via-black/45 to-transparent px-5 py-4">
        <div className="pointer-events-auto flex min-w-0 items-baseline gap-2.5">
          <h1 className="text-lg font-semibold tracking-tight text-white whitespace-nowrap shrink-0">
            Red Queen
          </h1>
          <div className="hidden items-center gap-2 text-xs text-white/65 sm:flex whitespace-nowrap truncate">
            <span aria-hidden="true">·</span>
            <span>{statusText}</span>
            <span aria-hidden="true">·</span>
            <span>Ekspresi: {EMOTION_LABELS_ID[live.emotion]}</span>
            {memory.facts.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-white/55">{memory.facts.length} memori</span>
              </>
            )}
          </div>
        </div>

        <div className="pointer-events-auto flex items-center gap-2 text-xs text-white/75 shrink-0 sm:gap-2.5">
          <button
            type="button"
            onClick={handleResetCamera}
            aria-label="Reset sudut kamera"
            title="Reset kamera (atau ketuk dua kali layar)"
            data-testid="header-reset-camera"
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/12 bg-black/60 text-white/75 transition-colors hover:bg-white/10 hover:text-white"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
          </button>
          {alarmStore.nextAlarm && (
            <button
              type="button"
              onClick={() => setActiveDrawer("settings")}
              data-testid="header-next-alarm"
              className="flex items-center gap-1.5 rounded-lg border border-[#c8233c]/40 bg-[#160a0d]/85 px-2.5 py-1 font-mono text-[11px] tabular-nums text-[#ffb3bf] transition-colors hover:bg-[#c8233c]/25"
              title={`Alarm berikutnya: ${alarmStore.nextAlarm.alarm.label}`}
            >
              <AlarmClock className="h-3 w-3" aria-hidden="true" />
              <span>{alarmStore.nextAlarm.alarm.time}</span>
            </button>
          )}
          {live.status === "connected" && (
            <span className="font-mono tabular-nums" aria-label="Durasi panggilan">
              {formatCallTimer(live.callDurationSec)}
            </span>
          )}
          <span className="hidden md:inline text-white/55 whitespace-nowrap">
            {selectedModelName}
          </span>
        </div>
      </header>

      {/* Self-camera Picture-in-Picture preview when user activates camera */}
      {live.camEnabled && live.localStream && (
        <div className="fixed right-4 top-16 z-20 h-28 w-36 overflow-hidden rounded-xl border border-white/15 bg-[#0a0a0c] shadow-xl sm:h-32 sm:w-44">
          <video
            ref={pipVideoRef}
            autoPlay
            muted
            playsInline
            className="h-full w-full -scale-x-100 object-cover"
            aria-label="Pratinjau kamera The Creator"
          />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-black/75 px-2 py-1 text-[10px] font-medium text-white/85">
            Kamera aktif · Terlihat
          </div>
        </div>
      )}

      {/* Subtle VRM loading indicator */}
      {vrmLoad.loading && (
        <div className="pointer-events-none fixed left-1/2 top-1/2 z-20 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-3 rounded-2xl border border-white/10 bg-[#0a0a0c]/92 px-6 py-4 text-center shadow-2xl">
          <p className="text-sm font-medium text-white">Memuat avatar 3D dari GitHub</p>
          <div className="h-1.5 w-48 overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full bg-[#c8233c] transition-all duration-150"
              style={{ width: `${Math.max(8, vrmLoad.progress)}%` }}
            />
          </div>
          <p className="font-mono text-xs tabular-nums text-white/55">
            {selectedModelName} · {vrmLoad.progress}%
          </p>
        </div>
      )}

      {/* Honest VRM error state with retry button */}
      {!vrmLoad.loading && vrmLoad.error && (
        <div className="fixed left-1/2 top-1/2 z-20 flex max-w-sm -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-3 rounded-2xl border border-[#c8233c]/40 bg-[#0a0a0c]/95 px-6 py-5 text-center shadow-2xl">
          <p className="text-sm font-semibold text-white">Gagal memuat model 3D</p>
          <p className="text-xs leading-relaxed text-white/65">{vrmLoad.error}</p>
          <button
            type="button"
            onClick={handleRetryModel}
            className="flex h-9 items-center gap-2 rounded-lg bg-[#c8233c] px-4 text-xs font-medium text-white transition-colors hover:bg-[#e12d4a]"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Coba Muat Ulang</span>
          </button>
        </div>
      )}

      {/* Honest non-blocking banner if browser blocks autoplay audio */}
      {live.audioBlocked && live.status === "connected" && (
        <button
          type="button"
          onClick={live.unlockAudio}
          className="fixed left-1/2 top-16 z-30 flex -translate-x-1/2 items-center gap-2 rounded-xl border border-[#c8233c]/50 bg-[#0d0d10]/95 px-4 py-2 text-xs font-medium text-white shadow-lg transition-colors hover:bg-[#19191f]"
        >
          <Volume2 className="h-4 w-4 text-[#ff8fa0]" aria-hidden="true" />
          <span>Ketuk untuk mengaktifkan suara Red Queen</span>
        </button>
      )}

      {/* Honest error banner if Gemini Live connection fails or API key is missing */}
      {live.errorMessage && (
        <div
          role="alert"
          className="fixed left-1/2 top-16 z-30 flex max-w-[min(520px,calc(100vw-24px))] -translate-x-1/2 items-center justify-between gap-3 rounded-xl border border-[#c8233c]/40 bg-[#0d0d10]/95 px-4 py-2.5 text-xs text-white/90 shadow-lg"
        >
          <span className="leading-snug">{live.errorMessage}</span>
          {live.status === "error" && (
            <button
              type="button"
              onClick={live.reconnect}
              className="shrink-0 rounded-lg bg-[#c8233c] px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap transition-colors hover:bg-[#e12d4a]"
            >
              Coba Lagi
            </button>
          )}
        </div>
      )}

      {/* Transient AI-triggered holographic left-side browser panel (appears only when Red Queen uses web/image tools) */}
      {!dockHidden && activeDrawer === "none" && (
        <SearchSystemPanel
          open={searchPanelOpen}
          onClose={handleCloseSearchPanel}
          activeSearch={live.activeSearch}
          result={live.lastSearchResult}
          speaking={live.speaking || live.isThinking}
        />
      )}

      {/* Live spoken caption bar over pure black scrim */}
      {live.liveCaption && activeDrawer === "none" && !dockHidden && !alarmStore.ringingAlarm && (
        <div
          className={`pointer-events-none fixed inset-x-0 bottom-[132px] z-20 justify-center px-4 ${
            searchPanelOpen ? "hidden sm:flex" : "flex"
          }`}
        >
          <div className="max-w-xl rounded-xl border border-white/10 bg-black/88 px-4 py-2.5 text-center text-sm leading-relaxed text-white/95 shadow-xl">
            {live.liveCaption}
          </div>
        </div>
      )}

      {/* Collapsible Side Drawers */}
      <TranscriptDrawer
        open={activeDrawer === "transcript"}
        onClose={() => setActiveDrawer("none")}
        status={live.status}
        statusDetail={live.statusDetail}
        reconnecting={live.reconnecting}
        isThinking={live.isThinking}
        activeSearch={live.activeSearch}
        transcript={live.transcript}
        savedMessages={memory.savedMessages}
        memoryCount={memory.facts.length}
        onSendText={live.sendText}
        onReconnect={live.reconnect}
      />

      <SettingsDrawer
        open={activeDrawer === "settings"}
        onClose={() => setActiveDrawer("none")}
        selectedModelUrl={selectedModelUrl}
        onSelectModel={handleSelectModel}
        onUploadVrmFile={handleUploadVrmFile}
        cameraPreset={cameraPreset}
        onSelectCameraPreset={setCameraPreset}
        activeEmotion={live.emotion}
        onSelectEmotion={live.setManualExpression}
        activeVoice={live.activeVoice}
        voices={live.voices}
        voicesLoading={live.voicesLoading}
        onSelectVoice={live.selectVoice}
        memoryUser={memory.user}
        memorySyncing={memory.syncing}
        memoryFacts={memory.facts}
        savedMessagesCount={memory.savedMessages.length}
        memoryCloudError={memory.cloudError}
        onSignInGoogle={memory.signInWithGoogle}
        onSignOutCloud={memory.signOutCloud}
        onAddMemoryFact={memory.addMemoryFact}
        onDeleteMemoryFact={memory.deleteMemoryFact}
        onClearAllMemory={memory.clearAllMemory}
        alarms={alarmStore.alarms}
        clockTick={alarmStore.clockTick}
        notificationPermission={alarmStore.notificationPermission}
        onAddAlarm={alarmStore.addAlarm}
        onToggleAlarm={alarmStore.toggleAlarm}
        onDeleteAlarm={alarmStore.deleteAlarm}
        onTestAlarm={alarmStore.testAlarm}
        onRequestNotificationPermission={alarmStore.requestNotificationPermission}
      />

      {/* High-contrast Wake-Up Alarm Overlay */}
      <WakeAlarmOverlay
        alarm={alarmStore.ringingAlarm}
        liveCaption={live.liveCaption}
        onSnooze={() => alarmStore.snoozeAlarm(5)}
        onDismiss={alarmStore.dismissAlarm}
      />

      {/* Sleek Collapsible Bottom Call Control Dock */}
      <CallControls
        status={live.status}
        micEnabled={live.micEnabled}
        camEnabled={live.camEnabled}
        speakerEnabled={live.speakerEnabled}
        dockHidden={dockHidden}
        activeDrawer={activeDrawer}
        onToggleMic={live.toggleMic}
        onToggleCamera={live.toggleCamera}
        onToggleSpeaker={live.toggleSpeaker}
        onToggleDrawer={handleToggleDrawer}
        onToggleDock={() => setDockHidden((prev) => !prev)}
        onHangUp={live.hangUp}
        onReconnect={live.reconnect}
      />
    </main>
  );
}
