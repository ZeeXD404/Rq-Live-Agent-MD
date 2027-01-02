import { useEffect, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Globe,
  Image as ImageIcon,
  X,
} from "lucide-react";
import type {
  ActiveSearchState,
  SearchImage,
  SearchResultSnapshot,
} from "../hooks/useRedQueenLive";

interface SearchSystemPanelProps {
  open: boolean;
  onClose: () => void;
  activeSearch: ActiveSearchState | null;
  result: SearchResultSnapshot | null;
  speaking: boolean;
}

const AUTO_DISMISS_MS = 14_000;

export function SearchSystemPanel({
  open,
  onClose,
  activeSearch,
  result,
  speaking,
}: SearchSystemPanelProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [brokenImages, setBrokenImages] = useState<Set<string>>(() => new Set());
  const [lightboxImage, setLightboxImage] = useState<SearchImage | null>(null);
  const [scanTick, setScanTick] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [remainingMs, setRemainingMs] = useState(AUTO_DISMISS_MS);

  const isSearching = Boolean(activeSearch);

  useEffect(() => {
    if (activeSearch || result?.timestamp) {
      setCollapsed(false);
      setRemainingMs(AUTO_DISMISS_MS);
    }
  }, [activeSearch, result?.timestamp]);

  useEffect(() => {
    setBrokenImages(new Set());
    setLightboxImage(null);
  }, [result?.timestamp]);

  useEffect(() => {
    if (!open) {
      setLightboxImage(null);
      setIsPaused(false);
      setRemainingMs(AUTO_DISMISS_MS);
    }
  }, [open]);

  useEffect(() => {
    if (!isSearching) {
      setScanTick(0);
      return;
    }
    const id = window.setInterval(() => {
      setScanTick((n) => (n + 1) % 3);
    }, 950);
    return () => window.clearInterval(id);
  }, [isSearching]);

  // Automatically dismiss the transient browser HUD ~14s after Red Queen finishes searching and speaking
  // (pauses cleanly while the user hovers/focuses the panel or zooms an image).
  useEffect(() => {
    if (!open || isSearching || speaking || isPaused || Boolean(lightboxImage)) {
      return;
    }
    const id = window.setInterval(() => {
      setRemainingMs((prev) => {
        if (prev <= 200) {
          onClose();
          return 0;
        }
        return prev - 200;
      });
    }, 200);
    return () => window.clearInterval(id);
  }, [open, isSearching, speaking, isPaused, lightboxImage, onClose]);

  useEffect(() => {
    if (!lightboxImage) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setLightboxImage(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxImage]);

  if (!open || (!activeSearch && !result)) return null;

  const visibleImages = (result?.images ?? []).filter(
    (img) => !brokenImages.has(img.thumbUrl),
  );

  const scanMessages = [
    "Menghubungi indeks web...",
    "Membaca halaman sumber...",
    "Memuat gambar dari browser...",
  ];

  const dismissProgressPct = Math.max(
    0,
    Math.min(100, Math.round((remainingMs / AUTO_DISMISS_MS) * 100)),
  );

  if (collapsed) {
    return (
      <button
        type="button"
        onClick={() => setCollapsed(false)}
        aria-label="Buka panel hasil penelusuran Red Queen"
        className="rq-panel-in fixed left-0 top-24 z-20 flex items-center gap-1.5 rounded-r-xl border border-l-0 border-[#c8233c]/45 bg-[#09080c]/94 px-2.5 py-2.5 text-xs font-mono text-[#ff8fa0] shadow-xl transition-colors hover:bg-[#1a0d12]"
      >
        <Globe className={`h-3.5 w-3.5 ${isSearching ? "animate-spin" : ""}`} aria-hidden="true" />
        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    );
  }

  return (
    <>
      <aside
        aria-label="Panel sistem penelusuran Red Queen"
        data-testid="search-system-panel"
        data-searching={isSearching ? "true" : "false"}
        onMouseEnter={() => setIsPaused(true)}
        onMouseLeave={() => setIsPaused(false)}
        onFocus={() => setIsPaused(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setIsPaused(false);
          }
        }}
        className="rq-panel-in fixed left-3 top-[64px] z-30 flex max-h-[calc(100vh-188px)] w-[min(324px,calc(100vw-24px))] flex-col overflow-hidden rounded-xl border border-[#c8233c]/45 bg-[#08080b]/94 shadow-2xl sm:left-5 sm:top-[72px] sm:max-h-[calc(100vh-204px)] sm:w-[336px]"
      >
        {/* Subtle crimson holographic corner brackets */}
        <span className="pointer-events-none absolute left-0 top-0 h-2.5 w-2.5 border-l-2 border-t-2 border-[#e12d4a]" aria-hidden="true" />
        <span className="pointer-events-none absolute right-0 top-0 h-2.5 w-2.5 border-r-2 border-t-2 border-[#e12d4a]" aria-hidden="true" />
        <span className="pointer-events-none absolute bottom-0 left-0 h-2.5 w-2.5 border-b-2 border-l-2 border-[#e12d4a]" aria-hidden="true" />
        <span className="pointer-events-none absolute bottom-0 right-0 h-2.5 w-2.5 border-b-2 border-r-2 border-[#e12d4a]" aria-hidden="true" />

        {/* Animated top scan sweep beam when searching */}
        {isSearching && (
          <div className="relative h-0.5 w-full overflow-hidden bg-[#c8233c]/20" aria-hidden="true">
            <div className="rq-scan-bar h-full w-1/3 bg-[#e12d4a]" />
          </div>
        )}

        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <Globe
              className={`h-3.5 w-3.5 shrink-0 text-[#e12d4a] ${isSearching ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span className="truncate font-mono text-[11px] font-medium tracking-wider text-white/90 uppercase">
              {isSearching ? "SYSTEM // SCANNING" : "SYSTEM // DATA FEED"}
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              aria-label="Kecilkan panel pencarian"
              className="flex h-6 w-6 items-center justify-center rounded-md text-white/55 transition-colors hover:bg-white/10 hover:text-white"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup panel pencarian"
              className="flex h-6 w-6 items-center justify-center rounded-md text-white/55 transition-colors hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Scrollable system readout body */}
        <div className="rq-scroll flex-1 space-y-3 overflow-y-auto p-3 text-xs">
          {/* Active scanning terminal block */}
          {isSearching && (
            <div className="space-y-1.5 rounded-lg border border-[#c8233c]/35 bg-[#15090d]/85 p-2.5 font-mono text-[11px]">
              <p className="text-[#ff8fa0]">
                &gt; QUERY:{" "}
                <span className="text-white">
                  {activeSearch?.query || "web_lookup"}
                </span>
              </p>
              <p className="text-white/70">&gt; SCAN: {scanMessages[scanTick]}</p>
              <div className="mt-1 space-y-1.5 pt-1" aria-hidden="true">
                <div className="h-1.5 w-11/12 rounded bg-white/10" />
                <div className="h-1.5 w-4/5 rounded bg-[#c8233c]/25" />
                <div className="h-1.5 w-3/5 rounded bg-white/10" />
              </div>
            </div>
          )}

          {/* Search results readout */}
          {result && (
            <div className="space-y-3">
              <div className="font-mono text-[10px] tracking-wide text-[#ff8fa0] uppercase">
                &gt; DATA: {result.query}
              </div>

              {/* Browser image grid */}
              {visibleImages.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 font-mono text-[10px] text-white/55 uppercase">
                    <ImageIcon className="h-3 w-3" aria-hidden="true" />
                    <span>Gambar Browser ({visibleImages.length})</span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {visibleImages.map((img) => (
                      <button
                        key={img.thumbUrl}
                        type="button"
                        onClick={() => setLightboxImage(img)}
                        className="group relative aspect-[4/3] overflow-hidden rounded-lg border border-white/12 bg-black text-left transition-colors hover:border-[#e12d4a]/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e12d4a]"
                        aria-label={`Perbesar gambar ${img.title}`}
                      >
                        <img
                          src={img.thumbUrl}
                          alt={img.title}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          onError={() => {
                            setBrokenImages((prev) => {
                              const next = new Set(prev);
                              next.add(img.thumbUrl);
                              return next;
                            });
                          }}
                          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                        />
                        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/65 to-transparent px-1.5 py-1">
                          <p className="truncate font-mono text-[9px] text-white/90">
                            {img.title}
                          </p>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Summary text readout */}
              {result.summary && (
                <div className="rounded-lg border border-white/10 bg-white/[0.03] p-2.5">
                  <p className="font-sans text-[11.5px] leading-relaxed text-white/85">
                    {result.summary}
                  </p>
                </div>
              )}

              {/* Source links */}
              {result.sources.length > 0 && (
                <div className="space-y-1.5">
                  <p className="font-mono text-[10px] text-white/50 uppercase">
                    Sumber ({result.sources.length})
                  </p>
                  <ul className="space-y-1">
                    {result.sources.map((src) => (
                      <li key={src.url}>
                        <a
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-start justify-between gap-2 rounded-lg border border-white/8 bg-white/[0.02] px-2 py-1.5 transition-colors hover:border-[#c8233c]/45 hover:bg-white/[0.06]"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-[11px] font-medium text-white/90">
                              {src.title}
                            </p>
                            <p className="truncate font-mono text-[9.5px] text-white/45">
                              {src.domain}
                            </p>
                          </div>
                          <ExternalLink className="mt-0.5 h-3 w-3 shrink-0 text-white/45" aria-hidden="true" />
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Transient auto-dismiss bar when idle after Red Queen finishes speaking */}
        {!isSearching && result && (
          <div className="h-0.5 w-full bg-white/5" aria-hidden="true">
            <div
              className="h-full bg-[#c8233c]/70 transition-[width] duration-200 ease-linear"
              style={{ width: `${dismissProgressPct}%` }}
            />
          </div>
        )}
      </aside>

      {/* Fullscreen lightbox preview for browser images */}
      {lightboxImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lightboxImage.title}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/92 p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="relative flex max-h-[90vh] max-w-2xl flex-col overflow-hidden rounded-xl border border-[#c8233c]/50 bg-[#09080c] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-2.5">
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-white">{lightboxImage.title}</p>
                <p className="truncate font-mono text-[10px] text-white/50">{lightboxImage.domain}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={lightboxImage.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex h-7 items-center gap-1 rounded-md border border-white/15 px-2 font-mono text-[10px] text-white/80 hover:bg-white/10"
                >
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  <span>Sumber</span>
                </a>
                <button
                  type="button"
                  onClick={() => setLightboxImage(null)}
                  aria-label="Tutup pratinjau gambar"
                  className="flex h-7 w-7 items-center justify-center rounded-md text-white/70 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
            <img
              src={lightboxImage.url}
              alt={lightboxImage.title}
              referrerPolicy="no-referrer"
              className="max-h-[75vh] w-auto object-contain bg-black"
            />
          </div>
        </div>
      )}
    </>
  );
}
