import { AlarmClock, BellOff, Clock } from "lucide-react";
import type { AlarmItem } from "../lib/alarms";

interface WakeAlarmOverlayProps {
  alarm: AlarmItem | null;
  liveCaption?: string;
  onSnooze: () => void;
  onDismiss: () => void;
}

export function WakeAlarmOverlay({
  alarm,
  liveCaption,
  onSnooze,
  onDismiss,
}: WakeAlarmOverlayProps) {
  if (!alarm) return null;

  return (
    <div
      role="alertdialog"
      aria-live="assertive"
      aria-label={`Alarm bangun ${alarm.time}`}
      data-testid="wake-alarm-overlay"
      className="fixed inset-x-0 bottom-[124px] z-50 flex justify-center px-4"
    >
      <div className="w-full max-w-md rounded-2xl border border-[#e12d4a]/70 bg-[#0b0708]/96 p-5 text-white shadow-[0_18px_60px_rgba(200,35,60,0.28)]">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#c8233c]/25 text-[#ff8fa0]">
              <AlarmClock className="h-5 w-5 animate-pulse" aria-hidden="true" />
            </div>
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-[#ff8fa0]">
                Alarm Aktif
              </p>
              <div className="flex items-baseline gap-2.5">
                <span className="font-mono text-2xl font-semibold tabular-nums text-white">
                  {alarm.time}
                </span>
                <span className="text-sm text-white/80">{alarm.label}</span>
              </div>
            </div>
          </div>
        </div>

        <p className="mt-3 text-xs leading-relaxed text-white/85">
          {liveCaption?.trim()
            ? liveCaption
            : "Red Queen sedang membangunkanmu. Ketuk tombol di bawah untuk menghentikan nada alarm."}
        </p>

        <div className="mt-4 flex items-center gap-2.5">
          <button
            type="button"
            onClick={onSnooze}
            className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/8 px-3 text-xs font-medium text-white transition-colors hover:bg-white/14 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e12d4a]"
          >
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Tunda 5 Menit</span>
          </button>
          <button
            type="button"
            onClick={onDismiss}
            className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#c8233c] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#e12d4a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff8fa0]"
          >
            <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Saya Sudah Bangun</span>
          </button>
        </div>
      </div>
    </div>
  );
}
