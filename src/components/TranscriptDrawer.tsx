import { useEffect, useRef, useState, type FormEvent } from "react";
import { RefreshCw, Send, X } from "lucide-react";
import type { StoredChatTurn } from "../lib/memory";
import type { CallStatus, TranscriptMessage } from "../hooks/useRedQueenLive";

interface TranscriptDrawerProps {
  open: boolean;
  onClose: () => void;
  status: CallStatus;
  statusDetail: string | null;
  reconnecting: boolean;
  isThinking: boolean;
  transcript: TranscriptMessage[];
  savedMessages: StoredChatTurn[];
  memoryCount: number;
  onSendText: (text: string) => void;
  onReconnect: () => void;
}

export function TranscriptDrawer({
  open,
  onClose,
  status,
  statusDetail,
  reconnecting,
  isThinking,
  transcript,
  savedMessages,
  memoryCount,
  onSendText,
  onReconnect,
}: TranscriptDrawerProps) {
  const [draft, setDraft] = useState("");
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      endRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [open, transcript, isThinking]);

  if (!open) return null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    onSendText(text);
    setDraft("");
  };

  const canSend = draft.trim().length > 0;
  const showReconnectStrip =
    status === "disconnected" || status === "ended" || status === "error" || reconnecting;

  // Show previous remembered turns above the live session when session starts.
  const activeTexts = new Set(transcript.map((m) => m.text.trim()));
  const historyPreview = savedMessages
    .filter((m) => !activeTexts.has(m.text.trim()))
    .slice(-16);

  return (
    <aside
      aria-label="Transkrip percakapan dan pesan teks"
      className="fixed right-3 top-16 bottom-24 z-40 flex w-[min(372px,calc(100vw-24px))] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0a0a0c]/96 text-[#f4f4f6] shadow-2xl"
    >
      <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold tracking-wide text-white">
            Percakapan
          </h2>
          <p className="mt-0.5 text-[11px] text-white/50 truncate">
            {status === "connected"
              ? isThinking
                ? "Red Queen sedang merespons..."
                : memoryCount > 0
                  ? `Terhubung · ${memoryCount} memori aktif`
                  : "Siap menerima suara atau pesan"
              : statusDetail || "Menghubungkan..."}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup panel percakapan"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-white/65 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e12d4a]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {showReconnectStrip && (
        <div className="flex items-center justify-between gap-2 border-b border-[#c8233c]/25 bg-[#150c0f] px-4 py-2.5 text-xs">
          <span className="text-white/80">
            {reconnecting ? statusDetail || "Menyambung ulang..." : statusDetail || "Koneksi terputus."}
          </span>
          {!reconnecting && (
            <button
              type="button"
              onClick={onReconnect}
              className="flex shrink-0 items-center gap-1.5 rounded-lg bg-[#c8233c] px-2.5 py-1.5 text-[11px] font-medium text-white transition-colors hover:bg-[#e12d4a]"
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              <span>Sambung</span>
            </button>
          )}
        </div>
      )}

      <div className="rq-scroll flex-1 space-y-4 overflow-y-auto px-5 py-4">
        {historyPreview.length > 0 && (
          <div className="space-y-3 border-b border-white/8 pb-4">
            <p className="text-center text-[11px] text-white/40">
              Riwayat yang diingat Red Queen
            </p>
            {historyPreview.map((msg) => (
              <div
                key={`hist-${msg.id}`}
                className={`flex flex-col ${
                  msg.role === "user" ? "items-end" : "items-start"
                }`}
              >
                <span className="mb-1 text-[10px] font-medium text-white/35">
                  {msg.role === "user" ? "Kamu" : "Red Queen"}
                </span>
                <div
                  className={`max-w-[88%] rounded-2xl px-3 py-2 text-xs leading-relaxed ${
                    msg.role === "user"
                      ? "bg-[#c8233c]/45 text-white/85"
                      : "border border-white/8 bg-[#141418]/80 text-white/70"
                  }`}
                >
                  {msg.text}
                </div>
              </div>
            ))}
          </div>
        )}

        {transcript.length === 0 && historyPreview.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-sm text-white/65">
              Mulai ngobrol dengan Red Queen.
            </p>
            <p className="mt-1.5 text-xs text-white/40">
              Bicara lewat mikrofon atau ketik pesan di bawah — obrolan penting otomatis diingat untuk sesi berikutnya.
            </p>
          </div>
        ) : (
          transcript.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${
                msg.role === "user" ? "items-end" : "items-start"
              }`}
            >
              <span className="mb-1 text-[11px] font-medium text-white/45">
                {msg.role === "user" ? "Kamu" : "Red Queen"}
              </span>
              <div
                className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                  msg.role === "user"
                    ? "bg-[#c8233c] text-white"
                    : "border border-white/8 bg-[#141418] text-white/90"
                }`}
              >
                {msg.text}
              </div>
            </div>
          ))
        )}
        {isThinking && (
          <div className="flex flex-col items-start">
            <span className="mb-1 text-[11px] font-medium text-white/45">
              Red Queen
            </span>
            <div className="rounded-2xl border border-white/8 bg-[#141418] px-3.5 py-2 text-xs text-white/60">
              Menyiapkan jawaban...
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      <form
        onSubmit={handleSubmit}
        className="border-t border-white/10 p-3"
      >
        <label htmlFor="rq-chat-input" className="sr-only">
          Ketik pesan untuk Red Queen
        </label>
        <div className="flex items-center gap-2">
          <input
            id="rq-chat-input"
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={
              status === "connected"
                ? "Ketik pesan ke Red Queen..."
                : "Ketik pesan (langsung terkirim saat tersambung)..."
            }
            className="h-10 flex-1 rounded-xl border border-white/12 bg-[#141418] px-3.5 text-sm text-white placeholder:text-white/35 focus:border-[#e12d4a] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!canSend}
            aria-label="Kirim pesan ke Red Queen"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#c8233c] text-white transition-colors hover:bg-[#e12d4a] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </form>
    </aside>
  );
}
