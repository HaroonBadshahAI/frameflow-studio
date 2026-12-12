import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckSquare,
  Download,
  ExternalLink,
  FileArchive,
  Film,
  Globe,
  Image as ImageIcon,
  Loader2,
  Search,
  ShieldCheck,
  Square,
  X,
} from 'lucide-react';
import { filterScrapedAssets, validatePublicHttpUrl } from '../lib/scraperFilters';
import type {
  ScrapedMediaAsset,
  ScrapedMediaFormat,
  ScrapedMediaType,
  ScraperJobEvent,
} from '../types/extraction';

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function MediaScraperStudio() {
  const pollTimerRef = useRef<number | null>(null);
  const activeJobIdRef = useRef<string | null>(null);

  const [urlInput, setUrlInput] = useState('');
  const [isScanning, setIsScanning] = useState(false);
  const [jobEvent, setJobEvent] = useState<ScraperJobEvent | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [mediaTypeFilter, setMediaTypeFilter] = useState<'all' | ScrapedMediaType>('all');
  const [formatFilter, setFormatFilter] = useState<'all' | ScrapedMediaFormat>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isDownloadingZip, setIsDownloadingZip] = useState(false);

  const clearPoll = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearPoll();
      if (activeJobIdRef.current) {
        void fetch(`/api/scraper/jobs/${activeJobIdRef.current}`, {
          method: 'DELETE',
        }).catch(() => {});
      }
    };
  }, []);

  const pollScraperStatus = (jobId: string) => {
    clearPoll();
    let consecutiveFailures = 0;

    const checkOnce = async () => {
      try {
        const res = await fetch(`/api/scraper/jobs/${jobId}`);
        if (!res.ok) {
          consecutiveFailures++;
          if (consecutiveFailures >= 5) {
            clearPoll();
            setIsScanning(false);
            setErrorMsg('Lost connection while checking webpage scan status.');
          }
          return;
        }
        consecutiveFailures = 0;
        const data = (await res.json()) as ScraperJobEvent;
        setJobEvent(data);

        if (
          data.stage === 'completed' ||
          data.stage === 'failed' ||
          data.stage === 'cancelled'
        ) {
          clearPoll();
          setIsScanning(false);
          if (data.stage === 'failed') {
            setErrorMsg(data.error || data.message || 'Unable to scrape webpage media.');
          } else if (data.stage === 'completed' && data.assets.length > 0) {
            setSelectedIds(new Set(data.assets.map((a) => a.id)));
          }
        }
      } catch {
        consecutiveFailures++;
        if (consecutiveFailures >= 5) {
          clearPoll();
          setIsScanning(false);
          setErrorMsg('Network interruption while scanning webpage.');
        }
      }
    };

    void checkOnce();
    pollTimerRef.current = window.setInterval(() => {
      void checkOnce();
    }, 500);
  };

  const handleStartScrape = async (e?: FormEvent) => {
    e?.preventDefault();
    if (isScanning) return;

    const check = validatePublicHttpUrl(urlInput);
    if (!check.valid) {
      setErrorMsg(check.error);
      return;
    }

    clearPoll();
    if (activeJobIdRef.current) {
      void fetch(`/api/scraper/jobs/${activeJobIdRef.current}`, {
        method: 'DELETE',
      }).catch(() => {});
      activeJobIdRef.current = null;
    }

    setErrorMsg(null);
    setJobEvent(null);
    setSelectedIds(new Set());
    setIsScanning(true);

    try {
      const res = await fetch('/api/scraper/jobs/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: check.url.toString() }),
      });

      const payload = (await res.json().catch(() => ({}))) as {
        jobId?: string;
        error?: string;
      };
      if (!res.ok || !payload.jobId) {
        throw new Error(payload.error || 'Could not start webpage media scan.');
      }

      activeJobIdRef.current = payload.jobId;
      pollScraperStatus(payload.jobId);
    } catch (err) {
      setIsScanning(false);
      setErrorMsg(err instanceof Error ? err.message : 'Unable to scan webpage URL.');
    }
  };

  const handleCancel = async () => {
    clearPoll();
    setIsScanning(false);
    if (activeJobIdRef.current) {
      await fetch(`/api/scraper/jobs/${activeJobIdRef.current}/cancel`, {
        method: 'POST',
      }).catch(() => {});
    }
  };

  const availableFormats = useMemo(() => {
    const set = new Set<ScrapedMediaFormat>();
    for (const a of jobEvent?.assets ?? []) {
      set.add(a.format);
    }
    return Array.from(set);
  }, [jobEvent]);

  const filteredAssets = useMemo(
    () =>
      filterScrapedAssets(jobEvent?.assets ?? [], {
        mediaType: mediaTypeFilter,
        format: formatFilter,
        query: searchQuery,
      }),
    [formatFilter, jobEvent?.assets, mediaTypeFilter, searchQuery]
  );

  const toggleAssetSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleSelectAllFiltered = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const a of filteredAssets) {
        next.add(a.id);
      }
      return next;
    });
  };

  const handleDeselectAll = () => {
    setSelectedIds(new Set());
  };

  const handleDownloadSelectedZip = async () => {
    if (!jobEvent?.jobId || selectedIds.size === 0 || isDownloadingZip) return;
    setIsDownloadingZip(true);
    setErrorMsg(null);

    try {
      const res = await fetch(`/api/scraper/jobs/${jobEvent.jobId}/zip`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assetIds: Array.from(selectedIds) }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || 'Could not assemble selected media ZIP.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'scraped_media_bundle.zip';
      document.body.appendChild(link);
      link.click();
      window.setTimeout(() => {
        link.remove();
        URL.revokeObjectURL(url);
      }, 1000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ZIP download failed.');
    } finally {
      setIsDownloadingZip(false);
    }
  };

  const totalAssets = jobEvent?.assets.length ?? 0;

  return (
    <section id="media-scraper-studio" className="space-y-6">
      {/* URL Entry & Compliance Banner */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">
              Public Website Media Scraper
            </p>
            <h2 className="mt-1 text-lg font-bold text-slate-950 dark:text-white">
              Extract publicly accessible images &amp; videos from any webpage
            </h2>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Scans HTML image tags, responsive picture sources, video streams, metadata cards, and deduplicated asset links. Supports JPG, PNG, WebP, GIF, sanitized SVG, MP4, WebM, and MOV.
            </p>
          </div>
          <div className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/40 px-3 py-1.5 text-[11px] font-medium text-emerald-800 dark:text-emerald-300 shrink-0">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Respects robots.txt &amp; blocks private/local networks
          </div>
        </div>

        <form onSubmit={(e) => void handleStartScrape(e)} className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Globe className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input
              id="scraper-url-input"
              type="url"
              value={urlInput}
              onChange={(e) => {
                setUrlInput(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              placeholder="https://example.com/showcase"
              aria-label="Website URL to scrape media from"
              className="w-full min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 pl-10 pr-4 text-sm text-slate-950 dark:text-white placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            data-testid="scraper-start-btn"
            disabled={isScanning || !urlInput.trim()}
            className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-blue-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
          >
            {isScanning ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Scanning Page…
              </>
            ) : (
              <>
                <Search className="h-4 w-4" aria-hidden="true" />
                Scan Website Media
              </>
            )}
          </button>
        </form>
      </div>

      {errorMsg && (
        <div
          role="alert"
          data-testid="scraper-error-alert"
          className="flex items-start gap-3 rounded-2xl border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 p-5"
        >
          <AlertTriangle className="h-5 w-5 shrink-0 text-red-600 dark:text-red-400" aria-hidden="true" />
          <div>
            <p className="text-sm font-bold text-slate-950 dark:text-white">
              Unable to Scrape Target URL
            </p>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{errorMsg}</p>
          </div>
        </div>
      )}

      {isScanning && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Loader2 className="h-4 w-4 animate-spin text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <span className="text-sm font-bold text-slate-950 dark:text-white">
                {jobEvent?.message || 'Validating webpage & inspecting assets…'}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <span className="font-mono text-xs font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
                {jobEvent?.progress ?? 8}%
              </span>
              <button
                type="button"
                onClick={() => void handleCancel()}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Cancel
              </button>
            </div>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div
              className="h-full bg-blue-600 transition-all duration-300"
              style={{ width: `${Math.max(5, jobEvent?.progress ?? 8)}%` }}
            />
          </div>
        </div>
      )}

      {jobEvent && jobEvent.stage === 'completed' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
          {/* Header & Batch Controls */}
          <div className="flex flex-col gap-4 border-b border-slate-100 dark:border-slate-800 pb-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="min-w-0">
              <p className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400 truncate">
                {jobEvent.pageTitle || jobEvent.finalUrl || jobEvent.targetUrl}
              </p>
              <h3 className="mt-0.5 text-base font-bold text-slate-950 dark:text-white">
                {jobEvent.message}
              </h3>
            </div>

            {totalAssets > 0 && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleSelectAllFiltered}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700"
                >
                  <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
                  Select All
                </button>
                <button
                  type="button"
                  onClick={handleDeselectAll}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
                >
                  <Square className="h-3.5 w-3.5" aria-hidden="true" />
                  Deselect All
                </button>
                <button
                  type="button"
                  data-testid="scraper-zip-download-btn"
                  disabled={selectedIds.size === 0 || isDownloadingZip}
                  onClick={() => void handleDownloadSelectedZip()}
                  className="inline-flex min-h-[38px] items-center gap-2 rounded-xl bg-slate-950 dark:bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-blue-500 disabled:opacity-50 whitespace-nowrap"
                >
                  {isDownloadingZip ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <FileArchive className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  Download Selected ZIP ({selectedIds.size})
                </button>
              </div>
            )}
          </div>

          {totalAssets > 0 && (
            <>
              {/* Filter Controls */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  {(['all', 'image', 'video'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setMediaTypeFilter(t)}
                      className={`min-h-[34px] inline-flex items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors ${
                        mediaTypeFilter === t
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                      }`}
                    >
                      {t === 'image' && <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />}
                      {t === 'video' && <Film className="h-3.5 w-3.5" aria-hidden="true" />}
                      {t === 'all' ? 'All Assets' : t === 'image' ? 'Images' : 'Videos'}
                    </button>
                  ))}

                  <select
                    aria-label="Filter assets by file format"
                    value={formatFilter}
                    onChange={(e) =>
                      setFormatFilter(e.target.value as 'all' | ScrapedMediaFormat)
                    }
                    className="min-h-[34px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 font-mono text-xs font-semibold uppercase text-slate-800 dark:text-slate-100"
                  >
                    <option value="all">ALL FORMATS</option>
                    {availableFormats.map((fmt) => (
                      <option key={fmt} value={fmt}>
                        .{fmt.toUpperCase()}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="relative w-full sm:w-64">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter by filename or alt text…"
                    aria-label="Filter scraped media assets"
                    className="w-full min-h-[36px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 pl-8 pr-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              {/* Visual Asset Gallery */}
              <div
                data-testid="scraper-assets-grid"
                className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
              >
                {filteredAssets.map((asset: ScrapedMediaAsset) => {
                  const selected = selectedIds.has(asset.id);
                  return (
                    <article
                      key={asset.id}
                      data-testid="scraper-asset-card"
                      className={`flex flex-col overflow-hidden rounded-xl border transition-colors ${
                        selected
                          ? 'border-blue-600 bg-blue-50/20 dark:bg-blue-950/20'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950'
                      }`}
                    >
                      <div className="relative aspect-video w-full bg-slate-950 overflow-hidden">
                        {asset.mediaType === 'video' ? (
                          <video
                            src={asset.proxyUrl}
                            controls
                            preload="metadata"
                            className="h-full w-full object-contain"
                          />
                        ) : (
                          <img
                            src={asset.proxyUrl}
                            alt={asset.alt || asset.filename}
                            loading="lazy"
                            className="h-full w-full object-contain"
                          />
                        )}
                        <label className="absolute top-2.5 left-2.5 inline-flex items-center gap-1.5 rounded-lg bg-slate-950/85 px-2 py-1 text-[11px] font-mono font-semibold text-white cursor-pointer">
                          <input
                            type="checkbox"
                            checked={selected}
                            onChange={() => toggleAssetSelect(asset.id)}
                            aria-label={`Select ${asset.filename}`}
                            className="h-3.5 w-3.5 rounded accent-blue-600"
                          />
                          {asset.format.toUpperCase()}
                        </label>
                      </div>

                      <div className="flex flex-1 flex-col justify-between gap-3 p-3.5">
                        <div className="min-w-0">
                          <p className="truncate text-xs font-bold text-slate-950 dark:text-white">
                            {asset.filename}
                          </p>
                          <p className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {asset.width && asset.height
                              ? `${asset.width}×${asset.height}`
                              : asset.mediaType.toUpperCase()}
                            {asset.durationSec ? ` · ${asset.durationSec}s` : ''}
                            {asset.fileSizeBytes ? ` · ${formatBytes(asset.fileSizeBytes)}` : ''}
                          </p>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-1">
                          <a
                            href={asset.url}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                          >
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                            Source URL
                          </a>
                          <a
                            href={`${asset.proxyUrl}?download=1`}
                            download={asset.filename}
                            className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-700"
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            Download
                          </a>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>

              {filteredAssets.length === 0 && (
                <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  No discovered media assets match the active filter.
                </p>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
