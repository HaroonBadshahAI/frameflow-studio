import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  ArrowUpRight,
  Check,
  Crop,
  Download,
  FlipHorizontal,
  PenTool,
  RotateCcw,
  RotateCw,
  Square,
  Type,
  Undo2,
  X,
} from 'lucide-react';
import {
  applyAspectPresetToRect,
  buildCanvasFilterString,
  clampNormalizedRect,
  DEFAULT_IMAGE_ADJUSTMENTS,
  toPixelCropRect,
  type CropAspectPreset,
  type ImageAdjustments,
  type NormalizedRect,
} from '../lib/imageEditor';

export interface CapturedFrameItem {
  id: string;
  dataUrl: string;
  timestampSec: number;
  timestampFormatted: string;
  width: number;
  height: number;
}

type EditorTool = 'crop' | 'draw' | 'arrow' | 'box' | 'text';

type AnnotationItem =
  | {
      kind: 'draw';
      color: string;
      lineWidth: number;
      points: Array<{ x: number; y: number }>;
    }
  | {
      kind: 'arrow';
      color: string;
      lineWidth: number;
      from: { x: number; y: number };
      to: { x: number; y: number };
    }
  | {
      kind: 'box';
      color: string;
      lineWidth: number;
      from: { x: number; y: number };
      to: { x: number; y: number };
    }
  | {
      kind: 'text';
      color: string;
      fontSizePct: number;
      pos: { x: number; y: number };
      text: string;
    };

interface EditorSnapshot {
  imageSrc: string;
  annotations: AnnotationItem[];
  adjustments: ImageAdjustments;
}

interface ImageEditorModalProps {
  frame: CapturedFrameItem | null;
  onClose: () => void;
  onSaveEdited: (frameId: string, newDataUrl: string, width: number, height: number) => void;
}

const SWATCH_COLORS = ['#EF4444', '#2563EB', '#16A34A', '#F59E0B', '#FFFFFF', '#0F172A'];
const STROKE_WIDTHS = [2, 4, 8];

function drawArrowOnContext(
  ctx: CanvasRenderingContext2D,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  lineWidth: number,
  color: string
) {
  const headLen = Math.max(12, lineWidth * 4);
  const angle = Math.atan2(toY - fromY, toX - fromX);

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.beginPath();
  ctx.moveTo(fromX, fromY);
  ctx.lineTo(toX, toY);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(toX, toY);
  ctx.lineTo(
    toX - headLen * Math.cos(angle - Math.PI / 6),
    toY - headLen * Math.sin(angle - Math.PI / 6)
  );
  ctx.lineTo(
    toX - headLen * Math.cos(angle + Math.PI / 6),
    toY - headLen * Math.sin(angle + Math.PI / 6)
  );
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function renderCompositionToCanvas(
  canvas: HTMLCanvasElement,
  img: HTMLImageElement,
  annotations: AnnotationItem[],
  adjustments: ImageAdjustments,
  activeAnnotation?: AnnotationItem | null
) {
  const w = Math.max(1, img.naturalWidth || img.width);
  const h = Math.max(1, img.naturalHeight || img.height);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.clearRect(0, 0, w, h);
  ctx.save();
  ctx.filter = buildCanvasFilterString(adjustments);
  ctx.drawImage(img, 0, 0, w, h);
  ctx.restore();

  const scaleFactor = Math.max(1, w / 960);
  const items = activeAnnotation ? [...annotations, activeAnnotation] : annotations;

  for (const item of items) {
    if (item.kind === 'draw') {
      if (item.points.length < 2) continue;
      ctx.save();
      ctx.strokeStyle = item.color;
      ctx.lineWidth = item.lineWidth * scaleFactor;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(item.points[0].x * w, item.points[0].y * h);
      for (let i = 1; i < item.points.length; i++) {
        ctx.lineTo(item.points[i].x * w, item.points[i].y * h);
      }
      ctx.stroke();
      ctx.restore();
    } else if (item.kind === 'arrow') {
      drawArrowOnContext(
        ctx,
        item.from.x * w,
        item.from.y * h,
        item.to.x * w,
        item.to.y * h,
        item.lineWidth * scaleFactor,
        item.color
      );
    } else if (item.kind === 'box') {
      const rx = Math.min(item.from.x, item.to.x) * w;
      const ry = Math.min(item.from.y, item.to.y) * h;
      const rw = Math.abs(item.to.x - item.from.x) * w;
      const rh = Math.abs(item.to.y - item.from.y) * h;
      ctx.save();
      ctx.strokeStyle = item.color;
      ctx.lineWidth = item.lineWidth * scaleFactor;
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.restore();
    } else if (item.kind === 'text') {
      const pxSize = Math.max(14, Math.round((item.fontSizePct / 100) * h));
      ctx.save();
      ctx.font = `700 ${pxSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.textBaseline = 'middle';
      const tx = item.pos.x * w;
      const ty = item.pos.y * h;
      ctx.lineWidth = Math.max(3, pxSize * 0.14);
      ctx.strokeStyle = item.color === '#0F172A' ? 'rgba(255,255,255,0.92)' : 'rgba(15,23,42,0.85)';
      ctx.strokeText(item.text, tx, ty);
      ctx.fillStyle = item.color;
      ctx.fillText(item.text, tx, ty);
      ctx.restore();
    }
  }
}

export function ImageEditorModal({
  frame,
  onClose,
  onSaveEdited,
}: ImageEditorModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const loadedImageRef = useRef<HTMLImageElement | null>(null);

  const [workingSrc, setWorkingSrc] = useState<string>('');
  const [imageDims, setImageDims] = useState({ width: 1280, height: 720 });
  const [annotations, setAnnotations] = useState<AnnotationItem[]>([]);
  const [activeAnnotation, setActiveAnnotation] = useState<AnnotationItem | null>(null);
  const [adjustments, setAdjustments] = useState<ImageAdjustments>(DEFAULT_IMAGE_ADJUSTMENTS);
  const [history, setHistory] = useState<EditorSnapshot[]>([]);

  const [tool, setTool] = useState<EditorTool>('draw');
  const [color, setColor] = useState('#EF4444');
  const [lineWidth, setLineWidth] = useState(4);
  const [exportFormat, setExportFormat] = useState<'png' | 'jpeg'>('png');

  const [cropRect, setCropRect] = useState<NormalizedRect>({
    x: 0.08,
    y: 0.08,
    width: 0.84,
    height: 0.84,
  });
  const [cropPreset, setCropPreset] = useState<CropAspectPreset>('free');
  const [cropDragState, setCropDragState] = useState<{
    mode: 'move' | 'nw' | 'ne' | 'sw' | 'se';
    startX: number;
    startY: number;
    origRect: NormalizedRect;
  } | null>(null);

  const [pendingTextPos, setPendingTextPos] = useState<{ x: number; y: number } | null>(null);
  const [textDraft, setTextDraft] = useState('');

  useEffect(() => {
    if (!frame) return;
    setWorkingSrc(frame.dataUrl);
    setAnnotations([]);
    setActiveAnnotation(null);
    setAdjustments(DEFAULT_IMAGE_ADJUSTMENTS);
    setHistory([]);
    setPendingTextPos(null);
    setTextDraft('');
    setCropRect({ x: 0.08, y: 0.08, width: 0.84, height: 0.84 });
  }, [frame]);

  const redrawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const img = loadedImageRef.current;
    if (!canvas || !img) return;
    renderCompositionToCanvas(canvas, img, annotations, adjustments, activeAnnotation);
  }, [activeAnnotation, adjustments, annotations]);

  useEffect(() => {
    if (!workingSrc) return;
    const img = new Image();
    img.onload = () => {
      loadedImageRef.current = img;
      setImageDims({
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
      });
      if (canvasRef.current) {
        renderCompositionToCanvas(
          canvasRef.current,
          img,
          annotations,
          adjustments,
          activeAnnotation
        );
      }
    };
    img.src = workingSrc;
  }, [workingSrc]);

  useEffect(() => {
    redrawCanvas();
  }, [redrawCanvas]);

  const pushHistory = useCallback(() => {
    setHistory((prev) => [
      ...prev.slice(-19),
      {
        imageSrc: workingSrc,
        annotations: [...annotations],
        adjustments: { ...adjustments },
      },
    ]);
  }, [adjustments, annotations, workingSrc]);

  const handleUndo = () => {
    setHistory((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setWorkingSrc(last.imageSrc);
      setAnnotations(last.annotations);
      setAdjustments(last.adjustments);
      return prev.slice(0, -1);
    });
  };

  const handleResetAll = () => {
    if (!frame) return;
    pushHistory();
    setWorkingSrc(frame.dataUrl);
    setAnnotations([]);
    setAdjustments(DEFAULT_IMAGE_ADJUSTMENTS);
    setPendingTextPos(null);
  };

  const bakeToDataUrl = useCallback(
    (mime: 'image/png' | 'image/jpeg' = 'image/png'): { dataUrl: string; width: number; height: number } | null => {
      const img = loadedImageRef.current;
      if (!img) return null;
      const offscreen = document.createElement('canvas');
      renderCompositionToCanvas(offscreen, img, annotations, adjustments, null);
      return {
        dataUrl: offscreen.toDataURL(mime, 0.94),
        width: offscreen.width,
        height: offscreen.height,
      };
    },
    [adjustments, annotations]
  );

  const handleApplyCrop = () => {
    const img = loadedImageRef.current;
    if (!img) return;
    pushHistory();

    const baked = document.createElement('canvas');
    renderCompositionToCanvas(baked, img, annotations, adjustments, null);

    const px = toPixelCropRect(cropRect, baked.width, baked.height, false);
    const out = document.createElement('canvas');
    out.width = px.width;
    out.height = px.height;
    const ctx = out.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(baked, px.x, px.y, px.width, px.height, 0, 0, px.width, px.height);
    setWorkingSrc(out.toDataURL('image/png'));
    setAnnotations([]);
    setAdjustments(DEFAULT_IMAGE_ADJUSTMENTS);
    setCropRect({ x: 0.08, y: 0.08, width: 0.84, height: 0.84 });
    setTool('draw');
  };

  const handleRotate90 = () => {
    const img = loadedImageRef.current;
    if (!img) return;
    pushHistory();

    const baked = document.createElement('canvas');
    renderCompositionToCanvas(baked, img, annotations, adjustments, null);

    const out = document.createElement('canvas');
    out.width = baked.height;
    out.height = baked.width;
    const ctx = out.getContext('2d');
    if (!ctx) return;
    ctx.translate(out.width / 2, out.height / 2);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(baked, -baked.width / 2, -baked.height / 2);

    setWorkingSrc(out.toDataURL('image/png'));
    setAnnotations([]);
    setAdjustments(DEFAULT_IMAGE_ADJUSTMENTS);
  };

  const handleFlipHorizontal = () => {
    const img = loadedImageRef.current;
    if (!img) return;
    pushHistory();

    const baked = document.createElement('canvas');
    renderCompositionToCanvas(baked, img, annotations, adjustments, null);

    const out = document.createElement('canvas');
    out.width = baked.width;
    out.height = baked.height;
    const ctx = out.getContext('2d');
    if (!ctx) return;
    ctx.translate(out.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(baked, 0, 0);

    setWorkingSrc(out.toDataURL('image/png'));
    setAnnotations([]);
    setAdjustments(DEFAULT_IMAGE_ADJUSTMENTS);
  };

  const getNormalizedPointer = (e: ReactPointerEvent<HTMLElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0.5, y: 0.5 };
    const rect = canvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
    return { x, y };
  };

  const handleCanvasPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (tool === 'crop') return;
    const pt = getNormalizedPointer(e);

    if (tool === 'text') {
      setPendingTextPos(pt);
      setTextDraft('');
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    if (tool === 'draw') {
      setActiveAnnotation({
        kind: 'draw',
        color,
        lineWidth,
        points: [pt],
      });
    } else if (tool === 'arrow') {
      setActiveAnnotation({
        kind: 'arrow',
        color,
        lineWidth,
        from: pt,
        to: pt,
      });
    } else if (tool === 'box') {
      setActiveAnnotation({
        kind: 'box',
        color,
        lineWidth,
        from: pt,
        to: pt,
      });
    }
  };

  const handleCanvasPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!activeAnnotation) return;
    const pt = getNormalizedPointer(e);
    if (activeAnnotation.kind === 'draw') {
      setActiveAnnotation({
        ...activeAnnotation,
        points: [...activeAnnotation.points, pt],
      });
    } else if (activeAnnotation.kind === 'arrow' || activeAnnotation.kind === 'box') {
      setActiveAnnotation({
        ...activeAnnotation,
        to: pt,
      });
    }
  };

  const handleCanvasPointerUp = () => {
    if (!activeAnnotation) return;
    pushHistory();
    setAnnotations((prev) => [...prev, activeAnnotation]);
    setActiveAnnotation(null);
  };

  const handleCommitText = () => {
    if (!pendingTextPos || !textDraft.trim()) {
      setPendingTextPos(null);
      return;
    }
    pushHistory();
    setAnnotations((prev) => [
      ...prev,
      {
        kind: 'text',
        color,
        fontSizePct: 4.5,
        pos: pendingTextPos,
        text: textDraft.trim().slice(0, 80),
      },
    ]);
    setPendingTextPos(null);
    setTextDraft('');
  };

  const handleCropPointerDown = (
    e: ReactPointerEvent<HTMLElement>,
    mode: 'move' | 'nw' | 'ne' | 'sw' | 'se'
  ) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getNormalizedPointer(e);
    setCropDragState({
      mode,
      startX: pt.x,
      startY: pt.y,
      origRect: cropRect,
    });
  };

  const handleCropPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    if (!cropDragState) return;
    const pt = getNormalizedPointer(e);
    const dx = pt.x - cropDragState.startX;
    const dy = pt.y - cropDragState.startY;
    const o = cropDragState.origRect;

    if (cropDragState.mode === 'move') {
      setCropRect(
        clampNormalizedRect({
          ...o,
          x: o.x + dx,
          y: o.y + dy,
        })
      );
      return;
    }

    let nextX = o.x;
    let nextY = o.y;
    let nextW = o.width;
    let nextH = o.height;

    if (cropDragState.mode === 'se') {
      nextW = Math.max(0.1, o.width + dx);
      nextH = Math.max(0.1, o.height + dy);
    } else if (cropDragState.mode === 'nw') {
      nextX = Math.min(o.x + o.width - 0.1, o.x + dx);
      nextY = Math.min(o.y + o.height - 0.1, o.y + dy);
      nextW = o.x + o.width - nextX;
      nextH = o.y + o.height - nextY;
    } else if (cropDragState.mode === 'ne') {
      nextY = Math.min(o.y + o.height - 0.1, o.y + dy);
      nextW = Math.max(0.1, o.width + dx);
      nextH = o.y + o.height - nextY;
    } else if (cropDragState.mode === 'sw') {
      nextX = Math.min(o.x + o.width - 0.1, o.x + dx);
      nextW = o.x + o.width - nextX;
      nextH = Math.max(0.1, o.height + dy);
    }

    setCropRect(
      clampNormalizedRect({ x: nextX, y: nextY, width: nextW, height: nextH })
    );
  };

  const handleCropPointerUp = () => {
    setCropDragState(null);
  };

  const handleDownloadEdited = () => {
    if (!frame) return;
    const mime = exportFormat === 'jpeg' ? 'image/jpeg' : 'image/png';
    const result = bakeToDataUrl(mime);
    if (!result) return;

    onSaveEdited(frame.id, result.dataUrl, result.width, result.height);
    const link = document.createElement('a');
    link.href = result.dataUrl;
    const cleanTime = frame.timestampFormatted.replace(/[:.]/g, '-');
    link.download = `screenshot_${cleanTime}_edited.${exportFormat}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handleSaveToStrip = () => {
    if (!frame) return;
    const result = bakeToDataUrl('image/png');
    if (!result) return;
    onSaveEdited(frame.id, result.dataUrl, result.width, result.height);
    onClose();
  };

  const cropPixelPreview = useMemo(
    () => toPixelCropRect(cropRect, imageDims.width, imageDims.height, false),
    [cropRect, imageDims.height, imageDims.width]
  );

  if (!frame) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Built-in Screenshot Image Editor"
      data-testid="image-editor-modal"
      className="fixed inset-0 z-50 flex flex-col bg-slate-950/90 backdrop-blur-sm p-3 sm:p-5"
    >
      <div className="mx-auto flex h-full w-full max-w-7xl flex-col overflow-hidden rounded-2xl border border-slate-800 bg-white dark:bg-slate-900 shadow-2xl">
        {/* Editor Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 dark:border-slate-800 px-3.5 py-2.5 sm:px-6 sm:py-3">
          <div className="flex items-center gap-3 min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-slate-950 dark:text-white truncate">
              Screenshot Image Editor
            </h2>
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
              {frame.timestampFormatted} · {imageDims.width}×{imageDims.height}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0">
            <button
              type="button"
              onClick={handleUndo}
              disabled={history.length === 0}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 whitespace-nowrap"
            >
              <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
              Undo
            </button>
            <button
              type="button"
              onClick={handleResetAll}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset
            </button>
            <button
              type="button"
              onClick={handleSaveToStrip}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-900 dark:text-white hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              Apply &amp; Save
            </button>
            <button
              type="button"
              onClick={handleDownloadEdited}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Download {exportFormat.toUpperCase()}
            </button>
            <button
              type="button"
              aria-label="Close image editor"
              onClick={onClose}
              className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-950 dark:hover:text-white"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Main Editor Body */}
        <div className="grid flex-1 min-h-0 grid-cols-1 overflow-y-auto lg:overflow-hidden lg:grid-cols-[minmax(0,1fr)_300px]">
          {/* Left Stage + Tool Strip */}
          <div className="flex shrink-0 lg:min-h-0 flex-col bg-[#0B1120]">
            {/* Tool Selection Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-900/90 px-4 py-2.5 text-white">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'draw', label: 'Draw', icon: PenTool },
                    { id: 'arrow', label: 'Arrow', icon: ArrowUpRight },
                    { id: 'box', label: 'Box', icon: Square },
                    { id: 'text', label: 'Text', icon: Type },
                    { id: 'crop', label: 'Crop', icon: Crop },
                  ] as Array<{ id: EditorTool; label: string; icon: typeof PenTool }>
                ).map((item) => {
                  const Icon = item.icon;
                  const active = tool === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setTool(item.id);
                        setPendingTextPos(null);
                      }}
                      className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      {item.label}
                    </button>
                  );
                })}
              </div>

              {/* Color Swatches & Stroke Width */}
              {tool !== 'crop' && (
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-1.5" role="group" aria-label="Annotation color">
                    {SWATCH_COLORS.map((swatch) => (
                      <button
                        key={swatch}
                        type="button"
                        aria-label={`Color ${swatch}`}
                        onClick={() => setColor(swatch)}
                        className={`h-6 w-6 rounded-full border-2 transition-transform ${
                          color === swatch
                            ? 'border-white scale-110'
                            : 'border-slate-600 hover:scale-105'
                        }`}
                        style={{ backgroundColor: swatch }}
                      />
                    ))}
                  </div>
                  <div className="flex items-center gap-1 rounded-lg bg-slate-800 p-0.5">
                    {STROKE_WIDTHS.map((w) => (
                      <button
                        key={w}
                        type="button"
                        onClick={() => setLineWidth(w)}
                        className={`min-h-[28px] rounded-md px-2 font-mono text-[11px] font-semibold ${
                          lineWidth === w
                            ? 'bg-slate-950 text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        {w}px
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Crop Presets & Apply */}
              {tool === 'crop' && (
                <div className="flex flex-wrap items-center gap-2">
                  {(['free', '16:9', '4:3', '1:1', '9:16'] as CropAspectPreset[]).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setCropPreset(preset);
                        setCropRect(
                          applyAspectPresetToRect(preset, imageDims.width, imageDims.height)
                        );
                      }}
                      className={`min-h-[32px] rounded-lg px-2.5 font-mono text-[11px] font-semibold uppercase ${
                        cropPreset === preset
                          ? 'bg-slate-700 text-white'
                          : 'text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={handleApplyCrop}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-500 whitespace-nowrap"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    Apply Crop ({cropPixelPreview.width}×{cropPixelPreview.height})
                  </button>
                </div>
              )}
            </div>

            {/* Inline Text Input Bar when Text tool clicked */}
            {pendingTextPos && (
              <div className="flex items-center gap-2 border-b border-slate-800 bg-slate-900 px-4 py-2 text-white">
                <label htmlFor="editor-text-input" className="text-xs font-semibold text-slate-300 whitespace-nowrap">
                  Label Text:
                </label>
                <input
                  id="editor-text-input"
                  type="text"
                  autoFocus
                  maxLength={80}
                  value={textDraft}
                  onChange={(e) => setTextDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleCommitText();
                    if (e.key === 'Escape') setPendingTextPos(null);
                  }}
                  placeholder="Type annotation and press Enter…"
                  className="min-h-[36px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1 text-sm text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleCommitText}
                  className="min-h-[36px] rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-500"
                >
                  Place Text
                </button>
                <button
                  type="button"
                  onClick={() => setPendingTextPos(null)}
                  className="min-h-[36px] rounded-lg border border-slate-700 px-3 text-xs text-slate-300 hover:bg-slate-800"
                >
                  Cancel
                </button>
              </div>
            )}

            {/* Canvas Viewport */}
            <div className="relative flex flex-1 min-h-0 items-center justify-center overflow-auto p-4 sm:p-6">
              <div
                className="relative inline-block max-h-full max-w-full select-none shadow-2xl"
                style={{ aspectRatio: `${imageDims.width} / ${imageDims.height}` }}
              >
                <canvas
                  ref={canvasRef}
                  data-testid="image-editor-canvas"
                  onPointerDown={handleCanvasPointerDown}
                  onPointerMove={handleCanvasPointerMove}
                  onPointerUp={handleCanvasPointerUp}
                  className={`block max-h-[42vh] lg:max-h-[64vh] max-w-full rounded-lg touch-none ${
                    tool === 'text'
                      ? 'cursor-text'
                      : tool === 'crop'
                        ? 'cursor-default'
                        : 'cursor-crosshair'
                  }`}
                />

                {/* Interactive Crop Overlay */}
                {tool === 'crop' && (
                  <div
                    className="absolute inset-0 overflow-hidden rounded-lg"
                    onPointerMove={handleCropPointerMove}
                    onPointerUp={handleCropPointerUp}
                  >
                    <div
                      onPointerDown={(e) => handleCropPointerDown(e, 'move')}
                      className="absolute cursor-move border-2 border-blue-400"
                      style={{
                        left: `${cropRect.x * 100}%`,
                        top: `${cropRect.y * 100}%`,
                        width: `${cropRect.width * 100}%`,
                        height: `${cropRect.height * 100}%`,
                        boxShadow: '0 0 0 9999px rgba(8, 12, 22, 0.62)',
                      }}
                    >
                      <div
                        onPointerDown={(e) => handleCropPointerDown(e, 'nw')}
                        className="absolute -left-2 -top-2 h-4 w-4 cursor-nwse-resize rounded-sm border border-slate-900 bg-white"
                      />
                      <div
                        onPointerDown={(e) => handleCropPointerDown(e, 'ne')}
                        className="absolute -right-2 -top-2 h-4 w-4 cursor-nesw-resize rounded-sm border border-slate-900 bg-white"
                      />
                      <div
                        onPointerDown={(e) => handleCropPointerDown(e, 'sw')}
                        className="absolute -left-2 -bottom-2 h-4 w-4 cursor-nesw-resize rounded-sm border border-slate-900 bg-white"
                      />
                      <div
                        onPointerDown={(e) => handleCropPointerDown(e, 'se')}
                        className="absolute -right-2 -bottom-2 h-4 w-4 cursor-nwse-resize rounded-sm border border-slate-900 bg-white"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Right Adjustments & Transform Panel */}
          <aside className="flex flex-col justify-between border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 p-4 sm:p-5 lg:overflow-y-auto space-y-6">
            <div className="space-y-6">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Transform
                </h3>
                <div className="mt-2.5 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleRotate90}
                    className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700"
                  >
                    <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                    Rotate 90°
                  </button>
                  <button
                    type="button"
                    onClick={handleFlipHorizontal}
                    className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700"
                  >
                    <FlipHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                    Flip H
                  </button>
                </div>
              </div>

              <div className="space-y-4 border-t border-slate-200 dark:border-slate-800 pt-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Color &amp; Tone
                  </h3>
                  <button
                    type="button"
                    onClick={() => setAdjustments(DEFAULT_IMAGE_ADJUSTMENTS)}
                    className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:text-blue-700"
                  >
                    Reset Tone
                  </button>
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <label htmlFor="adj-brightness" className="font-semibold text-slate-800 dark:text-slate-200">
                      Brightness
                    </label>
                    <span className="font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                      {adjustments.brightness}%
                    </span>
                  </div>
                  <input
                    id="adj-brightness"
                    type="range"
                    min={50}
                    max={150}
                    value={adjustments.brightness}
                    onChange={(e) =>
                      setAdjustments((p) => ({ ...p, brightness: Number(e.target.value) }))
                    }
                    className="w-full accent-blue-600"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <label htmlFor="adj-contrast" className="font-semibold text-slate-800 dark:text-slate-200">
                      Contrast
                    </label>
                    <span className="font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                      {adjustments.contrast}%
                    </span>
                  </div>
                  <input
                    id="adj-contrast"
                    type="range"
                    min={50}
                    max={150}
                    value={adjustments.contrast}
                    onChange={(e) =>
                      setAdjustments((p) => ({ ...p, contrast: Number(e.target.value) }))
                    }
                    className="w-full accent-blue-600"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <label htmlFor="adj-saturation" className="font-semibold text-slate-800 dark:text-slate-200">
                      Saturation
                    </label>
                    <span className="font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                      {adjustments.saturation}%
                    </span>
                  </div>
                  <input
                    id="adj-saturation"
                    type="range"
                    min={0}
                    max={200}
                    value={adjustments.saturation}
                    onChange={(e) =>
                      setAdjustments((p) => ({ ...p, saturation: Number(e.target.value) }))
                    }
                    className="w-full accent-blue-600"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <label htmlFor="adj-blur" className="font-semibold text-slate-800 dark:text-slate-200">
                      Soft Blur
                    </label>
                    <span className="font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                      {adjustments.blur}px
                    </span>
                  </div>
                  <input
                    id="adj-blur"
                    type="range"
                    min={0}
                    max={8}
                    step={0.5}
                    value={adjustments.blur}
                    onChange={(e) =>
                      setAdjustments((p) => ({ ...p, blur: Number(e.target.value) }))
                    }
                    className="w-full accent-blue-600"
                  />
                </div>
              </div>
            </div>

            <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-2.5">
              <span className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Download Format
              </span>
              <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-200/70 dark:bg-slate-800 p-1">
                {(['png', 'jpeg'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setExportFormat(fmt)}
                    className={`min-h-[34px] rounded-lg font-mono text-xs font-semibold uppercase ${
                      exportFormat === fmt
                        ? 'bg-white dark:bg-slate-950 text-slate-950 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                    }`}
                  >
                    {fmt}
                  </button>
                ))}
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
