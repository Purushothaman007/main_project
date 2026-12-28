import React, { useRef } from 'react';

const MIN_PANEL_PX = 240;
/** Keep in step with the editor column minimum of .ws-grid in index.css. */
const MIN_EDITOR_PX = 360;
const KEYBOARD_STEP_PX = 24;

interface PanelResizeHandleProps {
  label: string;
  /** Panel width as a percentage of the workspace. */
  width: number;
  onResize: (width: number) => void;
  onReset: () => void;
}

interface DragLimits {
  startX: number;
  panelPx: number;
  maxPx: number;
  workspacePx: number;
}

/**
 * Drag bar that sits between the editor and the panel on its right.
 * It must be rendered directly between those two elements.
 */
export const PanelResizeHandle: React.FC<PanelResizeHandleProps> = ({
  label,
  width,
  onResize,
  onReset,
}) => {
  const dragRef = useRef<DragLimits | null>(null);

  const measure = (handle: HTMLElement, startX: number): DragLimits | null => {
    const editor = handle.previousElementSibling;
    const panel = handle.nextElementSibling;
    const workspace = handle.parentElement;
    if (!editor || !panel || !workspace) return null;

    const panelPx = panel.getBoundingClientRect().width;
    const spare = editor.getBoundingClientRect().width - MIN_EDITOR_PX;
    return {
      startX,
      panelPx,
      maxPx: panelPx + Math.max(0, spare),
      workspacePx: workspace.getBoundingClientRect().width,
    };
  };

  const resizeTo = (limits: DragLimits, px: number) => {
    const clamped = Math.max(MIN_PANEL_PX, Math.min(limits.maxPx, px));
    onResize((clamped / limits.workspacePx) * 100);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    dragRef.current = measure(e.currentTarget, e.clientX);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    resizeTo(drag, drag.panelPx + drag.startX - e.clientX);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const limits = measure(e.currentTarget, 0);
    if (!limits) return;
    const step = e.key === 'ArrowLeft' ? KEYBOARD_STEP_PX : -KEYBOARD_STEP_PX;
    resizeTo(limits, limits.panelPx + step);
  };

  return (
    <div
      className="ws-resize-handle"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(width)}
      tabIndex={0}
      title="Drag to resize. Double-click to reset."
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onLostPointerCapture={() => {
        dragRef.current = null;
      }}
      onDoubleClick={onReset}
      onKeyDown={handleKeyDown}
    />
  );
};
