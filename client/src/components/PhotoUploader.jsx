import { useCallback, useEffect, useRef, useState } from 'react';
import { Upload, RefreshCw, Trash2, CheckCircle2, Crop, X } from 'lucide-react';
import { IMAGE_EXT, readImageFile, layoutCrop, renderCrop } from '../lib/image.js';
import { api, uploadJson } from '../lib/api.js';
import { Spinner } from './ui.jsx';

/**
 * Profile-photo uploader: drag-and-drop or browse, validate, reposition and
 * zoom inside a square frame, then upload with a real progress indicator.
 *
 * The photo is deliberately separate from facial enrolment — saving a
 * photograph never marks an employee as enrolled.
 */
export default function PhotoUploader({
  employeeId,
  existingUrl = null,
  onSaved = null,
  onRemoved = null,
  onStaged = null,
  /** 'upload' posts immediately; 'stage' hands the payload to the parent so a
   *  not-yet-created employee record can receive it in the same submit. */
  mode = 'upload',
  disabled = false,
}) {
  const viewportRef = useRef(null);
  const inputRef = useRef(null);
  const dragRef = useRef(null);

  const [boxSize, setBoxSize] = useState(240);
  const [img, setImg] = useState(null);
  const [hasExisting, setHasExisting] = useState(Boolean(existingUrl));
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [error, setError] = useState(null);
  const [progress, setProgress] = useState(null);
  const [saved, setSaved] = useState(false);
  const [staged, setStaged] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  useEffect(() => setHasExisting(Boolean(existingUrl)), [existingUrl]);

  // Keep the crop maths in sync with the rendered box.
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return undefined;
    const measure = () => setBoxSize(el.clientWidth || 240);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const reset = useCallback(() => {
    setImg(null);
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    setSaved(false);
    setStaged(false);
    setError(null);
    setProgress(null);
    if (mode === 'stage') onStaged?.(null);
  }, [mode, onStaged]);

  async function acceptFile(file) {
    setError(null);
    setSaved(false);
    setStaged(false);
    if (mode === 'stage') onStaged?.(null);
    try {
      const next = await readImageFile(file, 1024);
      setImg(next.img);
      setZoom(1);
      setOffset({ x: 0, y: 0 });
    } catch (err) {
      setError(err.message);
      setImg(null);
    }
  }

  function onDrop(e) {
    e.preventDefault();
    setDragOver(false);
    if (disabled || progress !== null) return;
    const file = e.dataTransfer?.files?.[0];
    if (file) acceptFile(file);
  }

  function onPick(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) acceptFile(file);
  }

  /* ---------------- reposition by dragging ---------------- */

  function onPointerDown(e) {
    if (!img || disabled || progress !== null) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = { px: e.clientX, py: e.clientY, ox: offset.x, oy: offset.y };
  }

  function onPointerMove(e) {
    const start = dragRef.current;
    if (!start) return;
    const { x, y } = layoutCrop(img, {
      boxSize,
      zoom,
      offsetX: start.ox + (e.clientX - start.px),
      offsetY: start.oy + (e.clientY - start.py),
    });
    setOffset({ x, y });
  }

  function onPointerUp(e) {
    dragRef.current = null;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
  }

  /* ---------------- upload ---------------- */

  async function save() {
    if (!img || progress !== null) return;
    setError(null);

    if (mode === 'stage') {
      if (!onStaged) return;
      try {
        onStaged(renderCrop(img, { boxSize, zoom, offsetX: offset.x, offsetY: offset.y }));
        setStaged(true);
        setSaved(false);
      } catch (err) {
        setError(err.message);
      }
      return;
    }

    if (!employeeId) return;
    setProgress(0);
    try {
      const payload = renderCrop(img, { boxSize, zoom, offsetX: offset.x, offsetY: offset.y });
      const res = await uploadJson(`/employees/${employeeId}/photo`, payload, (f) =>
        setProgress(Math.round(f * 100))
      );
      setProgress(100);
      setSaved(true);
      setStaged(false);
      setImg(null);
      setZoom(1);
      setOffset({ x: 0, y: 0 });
      setHasExisting(true);
      onSaved?.(res);
    } catch (err) {
      setError(err.message);
      setProgress(null);
    }
  }

  async function remove() {
    if (!employeeId || progress !== null) return;
    setError(null);
    setProgress(0);
    try {
      await api.del(`/employees/${employeeId}/photo`);
      setHasExisting(false);
      setSaved(false);
      onRemoved?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setProgress(null);
    }
  }

  const layout = img
    ? layoutCrop(img, { boxSize, zoom, offsetX: offset.x, offsetY: offset.y })
    : null;
  const busy = progress !== null;

  return (
    <div>
      <div
        ref={viewportRef}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled && !busy) setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        className={`relative mx-auto flex aspect-square w-full max-w-[260px] select-none items-center justify-center overflow-hidden rounded-xl border bg-ink-900 ${
          dragOver ? 'border-electric-400 bg-electric-500/10' : 'border-dashed border-white/15'
        } ${img ? 'cursor-move' : ''}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {img && layout ? (
          <img
            src={img.src}
            alt=""
            draggable={false}
            className="absolute max-w-none"
            style={{ left: layout.x, top: layout.y, width: layout.drawnW, height: layout.drawnH }}
          />
        ) : hasExisting && existingUrl ? (
          <img src={existingUrl} alt="Current profile" className="h-full w-full object-cover" draggable={false} />
        ) : (
          <div className="px-5 text-center">
            <Upload className="mx-auto h-7 w-7 text-white/25" />
            <p className="mt-2 text-xs leading-relaxed text-white/40">
              Drag an image here, or browse below.
            </p>
          </div>
        )}

        {img ? (
          <div className="pointer-events-none absolute inset-0 ring-1 ring-inset ring-white/20" />
        ) : null}

        {busy ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-ink-950/80">
            <Spinner />
            <span className="font-mono text-xs text-white/70">{progress}%</span>
          </div>
        ) : null}
      </div>

      {busy ? (
        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
          <div
            className="h-full rounded-full bg-electric-400 transition-[width] duration-200"
            style={{ width: `${progress}%` }}
          />
        </div>
      ) : null}

      {img ? (
        <div className="mt-3 space-y-2">
          <label className="flex items-center gap-2 text-[11px] text-white/50">
            <Crop className="h-3.5 w-3.5 shrink-0" />
            <input
              type="range"
              min={1}
              max={3}
              step={0.01}
              value={zoom}
              disabled={busy}
              onChange={(e) => setZoom(Number(e.target.value))}
              className="w-full"
            />
            <span className="font-mono w-9 text-right">{zoom.toFixed(1)}×</span>
          </label>
          <p className="text-[11px] text-white/35">Drag the image to reposition it in the frame.</p>
          <div className="flex gap-2">
            <button
              type="button"
              className="btn-primary flex-1"
              onClick={save}
              disabled={busy || (mode === 'upload' && !employeeId)}
            >
              {busy ? <Spinner /> : <CheckCircle2 className="h-4 w-4" />}
              {mode === 'stage' ? 'Use this photo' : 'Save photo'}
            </button>
            <button type="button" className="btn-ghost" onClick={reset} disabled={busy} title="Cancel">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          <input
            ref={inputRef}
            type="file"
            accept={IMAGE_EXT}
            className="hidden"
            onChange={onPick}
            disabled={disabled || busy}
          />
          <button
            type="button"
            className="btn-ghost w-full"
            onClick={() => inputRef.current?.click()}
            disabled={disabled || busy}
          >
            <Upload className="h-4 w-4" /> {hasExisting ? 'Change image' : 'Browse files'}
          </button>
          {hasExisting ? (
            <button
              type="button"
              className="btn-danger w-full"
              onClick={remove}
              disabled={disabled || busy || !employeeId}
            >
              <Trash2 className="h-4 w-4" /> Remove image
            </button>
          ) : null}
        </div>
      )}

      {staged && mode === 'stage' ? (
        <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed text-emerald-300">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Photo ready — it will be saved with the employee.
        </p>
      ) : null}

      {saved ? (
        <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed text-emerald-300">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Photo saved to this employee record.
        </p>
      ) : null}

      {error ? (
        <p className="mt-3 text-[11px] leading-relaxed text-red-300">{error}</p>
      ) : null}
    </div>
  );
}
