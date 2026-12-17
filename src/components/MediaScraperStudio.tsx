import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  CheckSquare,
  Copy,
  Download,
  ExternalLink,
  FileArchive,
  FileSpreadsheet,
  Film,
  Globe,
  Image as ImageIcon,
  Layers,
  ListChecks,
  Loader2,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Terminal,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  deriveScraperAgentSteps,
  deriveScraperQueueItems,
  formatElapsedMs,
} from '../lib/agentRuntime';
import {
  buildScrapedAssetsCsv,
  filterScrapedAssets,
  parseBulkUrls,
  type ScraperSortOrder,
  validatePublicHttpUrl,
} from '../lib/scraperFilters';
import type {
  ScrapedMediaAsset,
  ScrapedMediaFormat,
  ScrapedMediaType,
  ScraperJobEvent,
} from '../types/extraction';
import { AgentRuntimePanel } from './AgentRuntimePanel';

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatHostPath(rawUrl?: string): string {
  if (!rawUrl) return '';
  try {
    const u = new URL(rawUrl);
    const shortPath = u.pathname === '/' ? '' : u.pathname;
    return `${u.hostname}${shortPath}`.slice(0, 48);
  } catch {
    return rawUrl.slice(0, 48);
  }
}

export function MediaScraperStudio() {
  const pollTimerRef = useRef<number | null>(null);
  const activeJobIdRef = useRef<string | null>(null);
  const urlFileInputRef = useRef<HTMLInputElement | null>(null);

  const [inputMode, setInputMode] = useState<'single' | 'bulk'>('single');
  const [urlInput, setUrlInput] = useState('');
  const [bulkUrlsInput, setBulkUrlsInput] = useState('');

  // Advanced scrape options
  const [includeImages, setIncludeImages] = useState(true);
  const [includeVideos, setIncludeVideos] = useState(true);
  const [crawlSubPages, setCrawlSubPages] = useState(false);
  const [maxPages, setMaxPages] = useState(10);
  const [deduplicateAcrossPages, setDeduplicateAcrossPages] = useState(true);

  const [isScanning, setIsScanning] = useState(false);
  const [jobEvent, setJobEvent] = useState<ScraperJobEvent | null>(null);
  const [scanStartMs, setScanStartMs] = useState<number | undefined>(undefined);
  const [showCompletedTrace, setShowCompletedTrace] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Gallery filtering & sorting
  const [mediaTypeFilter, setMediaTypeFilter] = useState<'all' | ScrapedMediaType>('all');
  const [formatFilter, setFormatFilter] = useState<'all' | ScrapedMediaFormat>('all');
  const [sourcePageFilter, setSourcePageFilter] = useState<string>('all');
  const [minWidthFilter, setMinWidthFilter] = useState<number>(0);
  const [sortBy, setSortBy] = useState<ScraperSortOrder>('order');
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [deletingAssetId, setDeletingAssetId] = useState<string | null>(null);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const [isDownloadingZip, setIsDownloadingZip] = useState(false);
  const [copiedLinks, setCopiedLinks] = useState(false);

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

  const bulkSummary = useMemo(() => parseBulkUrls(bulkUrlsInput, 25), [bulkUrlsInput]);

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
    }, 250);
  };

  const handleStartScrape = async (e?: FormEvent) => {
    e?.preventDefault();
    if (isScanning) return;

    if (!includeImages && !includeVideos) {
      setErrorMsg('Select at least Images or Videos to scrape.');
      return;
    }

    let requestBody: Record<string, unknown>;

    if (inputMode === 'single') {
      const check = validatePublicHttpUrl(urlInput);
      if (!check.valid) {
        setErrorMsg(check.error);
        return;
      }
      requestBody = {
        url: check.url.toString(),
        crawlSubPages,
        maxPages,
        includeImages,
        includeVideos,
        deduplicateAcrossPages,
      };
    } else {
      if (!bulkUrlsInput.trim()) {
        setErrorMsg('Paste one or more public HTTP/HTTPS URLs to run a bulk scrape.');
        return;
      }
      if (bulkSummary.validUrls.length === 0) {
        setErrorMsg(
          bulkSummary.invalidEntries[0]?.error ||
            'None of the entered lines are valid public HTTP/HTTPS URLs.'
        );
        return;
      }
      requestBody = {
        rawUrlsText: bulkUrlsInput,
        crawlSubPages,
        maxPages,
        includeImages,
        includeVideos,
        deduplicateAcrossPages,
      };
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
    setShowCompletedTrace(false);
    setScanStartMs(Date.now());
    setSelectedIds(new Set());
    setSourcePageFilter('all');
    setFormatFilter('all');
    setMediaTypeFilter('all');
    setMinWidthFilter(0);
    setSortBy('order');
    setSearchQuery('');
    setIsScanning(true);

    try {
      const res = await fetch('/api/scraper/jobs/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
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
      setErrorMsg(err instanceof Error ? err.message : 'Unable to scan webpage URL(s).');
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

  const handleUploadUrlListFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      setBulkUrlsInput((prev) => (prev.trim() ? `${prev.trim()}\n${text}` : text));
      setInputMode('bulk');
      setErrorMsg(null);
    } catch {
      setErrorMsg('Could not read the selected URL list file.');
    }
  };

  const handleCleanAndDeduplicateList = () => {
    if (bulkSummary.validUrls.length === 0) return;
    setBulkUrlsInput(bulkSummary.validUrls.join('\n'));
    setErrorMsg(null);
  };

  const availableFormats = useMemo(() => {
    const set = new Set<ScrapedMediaFormat>();
    for (const a of jobEvent?.assets ?? []) {
      set.add(a.format);
    }
    return Array.from(set);
  }, [jobEvent]);

  const completedSourcePages = useMemo(() => {
    return (jobEvent?.pages ?? []).filter((p) => p.status === 'completed' && p.assetCount > 0);
  }, [jobEvent?.pages]);

  const filteredAssets = useMemo(
    () =>
      filterScrapedAssets(jobEvent?.assets ?? [], {
        mediaType: mediaTypeFilter,
        format: formatFilter,
        query: searchQuery,
        sourcePageUrl: sourcePageFilter,
        minWidth: minWidthFilter,
        sortBy,
      }),
    [
      formatFilter,
      jobEvent?.assets,
      mediaTypeFilter,
      minWidthFilter,
      searchQuery,
      sortBy,
      sourcePageFilter,
    ]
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

  const handleDeleteAsset = async (asset: ScrapedMediaAsset) => {
    if (!jobEvent?.jobId || deletingAssetId || isBulkDeleting) return;
    setDeletingAssetId(asset.id);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `/api/scraper/jobs/${jobEvent.jobId}/assets/${encodeURIComponent(asset.id)}`,
        { method: 'DELETE' }
      );
      const payload = (await res.json().catch(() => ({}))) as {
        assets?: ScrapedMediaAsset[];
        message?: string;
        error?: string;
      };
      if (!res.ok || !payload.assets) {
        throw new Error(payload.error || 'Could not remove scraped media asset.');
      }
      setJobEvent((prev) =>
        prev
          ? {
              ...prev,
              assets: payload.assets!,
              message: payload.message ?? prev.message,
            }
          : null
      );
      setSelectedIds((prev) => {
        if (!prev.has(asset.id)) return prev;
        const next = new Set(prev);
        next.delete(asset.id);
        return next;
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete media asset.');
    } finally {
      setDeletingAssetId(null);
    }
  };

  const handleDeleteSelectedAssets = async () => {
    if (!jobEvent?.jobId || selectedIds.size === 0 || isBulkDeleting) return;
    setIsBulkDeleting(true);
    setErrorMsg(null);
    const idsToDelete = Array.from(selectedIds);
    try {
      const res = await fetch(`/api/scraper/jobs/${jobEvent.jobId}/assets/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assetIds: idsToDelete }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        assets?: ScrapedMediaAsset[];
        message?: string;
        error?: string;
      };
      if (!res.ok || !payload.assets) {
        throw new Error(payload.error || 'Could not remove selected media assets.');
      }
      setJobEvent((prev) =>
        prev
          ? {
              ...prev,
              assets: payload.assets!,
              message: payload.message ?? prev.message,
            }
          : null
      );
      setSelectedIds(new Set());
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to remove selected media assets.'
      );
    } finally {
      setIsBulkDeleting(false);
    }
  };

  const handleExportCsvReport = () => {
    const allAssets = jobEvent?.assets ?? [];
    const targets =
      selectedIds.size > 0
        ? allAssets.filter((a) => selectedIds.has(a.id))
        : filteredAssets;
    if (targets.length === 0) return;

    const csv = buildScrapedAssetsCsv(targets);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'scraped_media_report.csv';
    document.body.appendChild(link);
    link.click();
    window.setTimeout(() => {
      link.remove();
      URL.revokeObjectURL(url);
    }, 800);
  };

  const handleCopySelectedUrls = async () => {
    const allAssets = jobEvent?.assets ?? [];
    const targets =
      selectedIds.size > 0
        ? allAssets.filter((a) => selectedIds.has(a.id))
        : filteredAssets;
    if (targets.length === 0) return;
    try {
      await navigator.clipboard.writeText(targets.map((t) => t.url).join('\n'));
      setCopiedLinks(true);
      window.setTimeout(() => setCopiedLinks(false), 1800);
    } catch {
      setErrorMsg('Clipboard copy is blocked in this browser context.');
    }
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
      link.download =
        (jobEvent.pages?.length ?? 0) > 1
          ? 'bulk_scraped_media.zip'
          : 'scraped_media_bundle.zip';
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
  const pagesList = jobEvent?.pages ?? [];
  const showPagesBreakdown = pagesList.length > 1 || Boolean(jobEvent?.crawlSubPages);
  const runtimeSteps = useMemo(() => deriveScraperAgentSteps(jobEvent), [jobEvent]);
  const runtimeQueueItems = useMemo(() => deriveScraperQueueItems(jobEvent), [jobEvent]);
  const runtimeLastTs = useMemo(() => {
    const logs = jobEvent?.logs;
    if (logs && logs.length > 0) return logs[logs.length - 1].ts;
    if (jobEvent?.startedAt) return formatElapsedMs(Math.max(0, Date.now() - jobEvent.startedAt));
    return undefined;
  }, [jobEvent]);

  return (
    <section id="media-scraper-studio" className="space-y-6">
      <input
        ref={urlFileInputRef}
        type="file"
        accept=".txt,.csv,text/plain,text/csv"
        onChange={(e) => void handleUploadUrlListFile(e)}
        className="sr-only"
        aria-label="Import URL list file"
      />

      {/* URL Entry & Bulk Mode Controls */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">
              Public Website &amp; Bulk Media Scraper
            </p>
            <h2 className="mt-1 text-lg font-bold text-slate-950 dark:text-white">
              Extract images &amp; videos from one or multiple links at once
            </h2>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Scan a single page or queue up to 25 URLs simultaneously—with optional same-domain sub-page crawling, cross-page deduplication, resolution sorting, and CSV/ZIP export.
            </p>
          </div>
          <div className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/40 px-3 py-1.5 text-[11px] font-medium text-emerald-800 dark:text-emerald-300 shrink-0">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Respects robots.txt &amp; blocks private/local networks
          </div>
        </div>

        {/* Single URL vs Bulk Multiple Links Mode Switch */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Scraper input mode"
            className="inline-flex rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-950 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={inputMode === 'single'}
              data-testid="scraper-mode-single-btn"
              onClick={() => {
                setInputMode('single');
                setErrorMsg(null);
              }}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-colors ${
                inputMode === 'single'
                  ? 'bg-slate-950 dark:bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
              }`}
            >
              <Globe className="h-3.5 w-3.5" aria-hidden="true" />
              Single Link
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={inputMode === 'bulk'}
              data-testid="scraper-mode-bulk-btn"
              onClick={() => {
                setInputMode('bulk');
                if (!bulkUrlsInput.trim() && urlInput.trim()) {
                  setBulkUrlsInput(urlInput.trim());
                }
                setErrorMsg(null);
              }}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-colors ${
                inputMode === 'bulk'
                  ? 'bg-slate-950 dark:bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
              }`}
            >
              <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
              Bulk Links (Up to 25)
            </button>
          </div>

          {inputMode === 'bulk' && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => urlFileInputRef.current?.click()}
                className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                Import .txt / .csv
              </button>
              <button
                type="button"
                disabled={bulkSummary.validUrls.length === 0}
                onClick={handleCleanAndDeduplicateList}
                className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40"
              >
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                Clean &amp; Deduplicate
              </button>
              {bulkUrlsInput.trim() && (
                <button
                  type="button"
                  onClick={() => setBulkUrlsInput('')}
                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Clear
                </button>
              )}
            </div>
          )}
        </div>

        <form onSubmit={(e) => void handleStartScrape(e)} className="space-y-4">
          {inputMode === 'single' ? (
            <div className="flex flex-col gap-3 sm:flex-row">
              <div className="relative flex-1">
                <Globe
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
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
                    Scanning…
                  </>
                ) : (
                  <>
                    <Search className="h-4 w-4" aria-hidden="true" />
                    Scan Website Media
                  </>
                )}
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <textarea
                id="scraper-bulk-urls-input"
                rows={5}
                value={bulkUrlsInput}
                onChange={(e) => {
                  setBulkUrlsInput(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                placeholder={
                  'Paste multiple public webpage URLs (one per line or comma-separated):\nhttps://www.wikipedia.org/\nhttps://www.wikimedia.org/'
                }
                aria-label="Bulk website URLs to scrape media from"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-3.5 font-mono text-xs leading-relaxed text-slate-950 dark:text-white placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
              />

              {/* Live Bulk URL Validation Summary */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div
                  data-testid="bulk-url-summary"
                  className="flex flex-wrap items-center gap-2 font-mono text-[11px]"
                >
                  <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/40 px-2 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
                    {bulkSummary.validUrls.length} valid link
                    {bulkSummary.validUrls.length === 1 ? '' : 's'}
                  </span>
                  {bulkSummary.duplicatesRemoved > 0 && (
                    <span className="inline-flex items-center rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-0.5 text-slate-600 dark:text-slate-300">
                      {bulkSummary.duplicatesRemoved} duplicate
                      {bulkSummary.duplicatesRemoved === 1 ? '' : 's'} ignored
                    </span>
                  )}
                  {bulkSummary.invalidEntries.length > 0 && (
                    <span className="inline-flex items-center rounded-md border border-amber-200 dark:border-amber-900 bg-amber-50/80 dark:bg-amber-950/40 px-2 py-0.5 font-semibold text-amber-800 dark:text-amber-300">
                      {bulkSummary.invalidEntries.length} blocked/invalid skipped
                    </span>
                  )}
                  {bulkSummary.truncatedCount > 0 && (
                    <span className="inline-flex items-center rounded-md border border-amber-200 dark:border-amber-900 bg-amber-50/80 dark:bg-amber-950/40 px-2 py-0.5 text-amber-800 dark:text-amber-300">
                      +{bulkSummary.truncatedCount} over 25-link limit
                    </span>
                  )}
                </div>

                <button
                  type="submit"
                  data-testid="scraper-start-btn"
                  disabled={isScanning || !bulkUrlsInput.trim()}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-blue-600 px-6 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                >
                  {isScanning ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      Scanning Bulk Links…
                    </>
                  ) : (
                    <>
                      <Search className="h-4 w-4" aria-hidden="true" />
                      Scan Bulk Links ({bulkSummary.validUrls.length})
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Advanced Options Bar */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-3.5 py-2.5 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
              <SlidersHorizontal className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              Scan Options:
            </span>

            <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={includeImages}
                onChange={(e) => setIncludeImages(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-blue-600"
              />
              Images
            </label>

            <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={includeVideos}
                onChange={(e) => setIncludeVideos(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-blue-600"
              />
              Videos
            </label>

            <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={deduplicateAcrossPages}
                onChange={(e) => setDeduplicateAcrossPages(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-blue-600"
              />
              Deduplicate across links
            </label>

            <div className="flex items-center gap-2">
              <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={crawlSubPages}
                  onChange={(e) => setCrawlSubPages(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-blue-600"
                />
                Follow linked sub-pages (same domain)
              </label>

              {crawlSubPages && (
                <select
                  aria-label="Maximum total pages to crawl"
                  value={maxPages}
                  onChange={(e) => setMaxPages(Number(e.target.value))}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 font-mono text-[11px] font-semibold text-slate-800 dark:text-slate-100"
                >
                  <option value={5}>Max 5 pages</option>
                  <option value={10}>Max 10 pages</option>
                  <option value={15}>Max 15 pages</option>
                  <option value={25}>Max 25 pages</option>
                </select>
              )}
            </div>
          </div>
        </form>
      </div>

      {errorMsg && (
        <div
          role="alert"
          data-testid="scraper-error-alert"
          className="flex items-start gap-3 rounded-2xl border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 p-5"
        >
          <AlertTriangle
            className="h-5 w-5 shrink-0 text-red-600 dark:text-red-400"
            aria-hidden="true"
          />
          <div>
            <p className="text-sm font-bold text-slate-950 dark:text-white">
              Unable to Scrape Target URL
            </p>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{errorMsg}</p>
          </div>
        </div>
      )}

      {isScanning && (
        <AgentRuntimePanel
          agentName="Web & Bulk Media Scraper Agent"
          headline={jobEvent?.message || 'Validating target URLs & inspecting page resources…'}
          substatus={
            jobEvent
              ? `${jobEvent.completedPages}/${jobEvent.totalPages} pages scanned · ${jobEvent.assets.length} media discovered`
              : 'Checking URL safety, DNS & robots.txt policy…'
          }
          progress={jobEvent?.progress ?? 6}
          startedAt={jobEvent?.startedAt ?? scanStartMs}
          status="running"
          steps={runtimeSteps}
          queueItems={runtimeQueueItems}
          queueTitle="URL & Crawl Queue"
          logs={
            jobEvent?.logs ?? [
              {
                id: 'scraper-init',
                ts: '00:00.0',
                level: 'info',
                message: 'Dispatching HTTP inspection & HTML media parser workers…',
              },
            ]
          }
          onCancel={() => void handleCancel()}
          testId="scraper-runtime-panel"
        />
      )}

      {/* Per-Page Bulk Scan Status Strip */}
      {!isScanning && jobEvent && showPagesBreakdown && (
        <div
          data-testid="scraper-pages-list"
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-950 dark:text-white">
                Source Links Report ({jobEvent.completedPages}/{jobEvent.totalPages} processed)
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Click any completed page below to filter the media gallery to that specific link.
              </p>
            </div>
            {sourcePageFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setSourcePageFilter('all')}
                className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 px-2.5 text-xs font-semibold text-blue-700 dark:text-blue-300"
              >
                Show All Pages
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {pagesList.map((page, idx) => {
              const pageKey = page.finalUrl || page.url;
              const isSelectedPage = sourcePageFilter === pageKey;
              const clickable = page.status === 'completed' && page.assetCount > 0;
              return (
                <button
                  key={`${idx}-${page.url}-${page.depth ?? 0}`}
                  type="button"
                  disabled={!clickable}
                  onClick={() => {
                    if (!clickable) return;
                    setSourcePageFilter((prev) => (prev === pageKey ? 'all' : pageKey));
                  }}
                  className={`flex items-start justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                    isSelectedPage
                      ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-950/40'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/70'
                  } ${clickable ? 'hover:border-blue-400 cursor-pointer' : 'cursor-default'}`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono text-[11px] font-semibold text-slate-900 dark:text-slate-100">
                      {formatHostPath(page.finalUrl || page.url)}
                    </p>
                    {page.error ? (
                      <p className="mt-0.5 line-clamp-2 text-[11px] text-red-600 dark:text-red-400">
                        {page.error}
                      </p>
                    ) : (
                      <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {page.pageTitle || (page.depth === 1 ? 'Linked sub-page' : 'Queued')}
                      </p>
                    )}
                  </div>

                  <div className="shrink-0 flex items-center gap-1.5 pt-0.5">
                    {page.status === 'completed' && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 dark:bg-emerald-950/70 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        {page.assetCount}
                      </span>
                    )}
                    {page.status === 'failed' && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-red-100 dark:bg-red-950/70 px-2 py-0.5 font-mono text-[11px] font-semibold text-red-700 dark:text-red-300">
                        <XCircle className="h-3 w-3" aria-hidden="true" />
                        Blocked
                      </span>
                    )}
                    {(page.status === 'scanning' || page.status === 'queued') && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-slate-200 dark:bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                        {page.status === 'scanning' ? (
                          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                        ) : null}
                        {page.status}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {jobEvent && jobEvent.stage === 'completed' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
          {/* Header & Batch Export Controls */}
          <div className="flex flex-col gap-4 border-b border-slate-100 dark:border-slate-800 pb-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400 truncate">
                  {jobEvent.pageTitle || jobEvent.finalUrl || jobEvent.targetUrl}
                </p>
                <button
                  type="button"
                  data-testid="scraper-trace-toggle"
                  onClick={() => setShowCompletedTrace((prev) => !prev)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                >
                  <Terminal className="h-3 w-3 text-blue-600 dark:text-cyan-400" aria-hidden="true" />
                  {showCompletedTrace ? 'Hide Runtime Trace' : 'Runtime Trace'}
                  {runtimeLastTs ? ` (${runtimeLastTs})` : ''}
                </button>
              </div>
              <h3 className="mt-0.5 text-base font-bold text-slate-950 dark:text-white">
                {jobEvent.message}
                {jobEvent.totalRawAssetsBeforeDedup &&
                jobEvent.totalRawAssetsBeforeDedup > jobEvent.assets.length ? (
                  <span className="ml-2 font-mono text-xs font-normal text-slate-500 dark:text-slate-400">
                    ({jobEvent.totalRawAssetsBeforeDedup - jobEvent.assets.length} duplicates removed)
                  </span>
                ) : null}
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
                {selectedIds.size > 0 && (
                  <button
                    type="button"
                    data-testid="scraper-delete-selected-btn"
                    disabled={isBulkDeleting}
                    onClick={() => void handleDeleteSelectedAssets()}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-red-200 dark:border-red-900/70 bg-red-50/70 dark:bg-red-950/40 px-3 py-1.5 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/70 disabled:opacity-50 whitespace-nowrap"
                  >
                    {isBulkDeleting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    Remove Selected ({selectedIds.size})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleCopySelectedUrls()}
                  disabled={filteredAssets.length === 0}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50"
                >
                  {copiedLinks ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {copiedLinks ? 'Copied URLs' : 'Copy Links'}
                </button>
                <button
                  type="button"
                  data-testid="scraper-csv-export-btn"
                  disabled={filteredAssets.length === 0}
                  onClick={handleExportCsvReport}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                  Export CSV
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

          {showCompletedTrace && (
            <AgentRuntimePanel
              agentName="Web & Bulk Media Scraper Agent"
              headline={jobEvent.message}
              progress={100}
              startedAt={jobEvent.startedAt}
              status="completed"
              steps={runtimeSteps}
              queueItems={runtimeQueueItems}
              queueTitle="Scanned Links Summary"
              logs={jobEvent.logs}
              compact
              testId="scraper-completed-trace"
            />
          )}

          {totalAssets > 0 && (
            <>
              {/* Filter & Sort Controls */}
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

                  {completedSourcePages.length > 1 && (
                    <select
                      aria-label="Filter assets by source webpage"
                      value={sourcePageFilter}
                      onChange={(e) => setSourcePageFilter(e.target.value)}
                      className="min-h-[34px] max-w-[220px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100"
                    >
                      <option value="all">All Source Pages ({completedSourcePages.length})</option>
                      {completedSourcePages.map((p, idx) => {
                        const val = p.finalUrl || p.url;
                        return (
                          <option key={`${idx}-${val}`} value={val}>
                            {formatHostPath(val)} ({p.assetCount})
                          </option>
                        );
                      })}
                    </select>
                  )}

                  <select
                    aria-label="Minimum asset width filter"
                    value={minWidthFilter}
                    onChange={(e) => setMinWidthFilter(Number(e.target.value))}
                    className="min-h-[34px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100"
                  >
                    <option value={0}>Any Resolution</option>
                    <option value={200}>&ge; 200px (Skip Tiny Icons)</option>
                    <option value={600}>&ge; 600px (Medium+)</option>
                    <option value={1000}>&ge; 1000px (HD+)</option>
                  </select>

                  <select
                    aria-label="Sort scraped assets"
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as ScraperSortOrder)}
                    className="min-h-[34px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100"
                  >
                    <option value="order">Discovery Order</option>
                    <option value="largest">Largest File Size</option>
                    <option value="resolution">Highest Resolution</option>
                    <option value="name">Filename A–Z</option>
                  </select>
                </div>

                <div className="relative w-full sm:w-64">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter by filename, alt, or page…"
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
                            draggable={false}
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
                          {asset.sourcePageUrl && pagesList.length > 1 && (
                            <p className="mt-1 truncate font-mono text-[10px] text-blue-600 dark:text-blue-400">
                              From: {formatHostPath(asset.sourcePageUrl)}
                            </p>
                          )}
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
                          <div className="flex items-center gap-1.5 shrink-0">
                            <a
                              href={`${asset.proxyUrl}?download=1`}
                              download={asset.filename}
                              className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-700"
                            >
                              <Download className="h-3.5 w-3.5" aria-hidden="true" />
                              Download
                            </a>
                            <button
                              type="button"
                              data-testid="scraper-delete-asset-btn"
                              disabled={deletingAssetId === asset.id || isBulkDeleting}
                              onClick={() => void handleDeleteAsset(asset)}
                              aria-label={`Delete ${asset.filename}`}
                              title="Remove this scraped asset from session and ZIP downloads"
                              className="flex min-h-[32px] min-w-[32px] items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 hover:border-red-200 dark:hover:border-red-800 hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-40 transition-colors"
                            >
                              {deletingAssetId === asset.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              ) : (
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                            </button>
                          </div>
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

          {totalAssets === 0 && (
            <div
              data-testid="scraper-empty-assets"
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-6 text-center"
            >
              <p className="text-sm font-semibold text-slate-950 dark:text-white">
                No scraped assets in gallery
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Scan a public webpage above to extract images or video clips.
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
