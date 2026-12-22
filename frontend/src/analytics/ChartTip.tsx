// The box of figures beside whatever a mouse or finger is on.

import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';

interface ChartTipProps {
  /** Where the box points, as a share of the drawing's width and height. */
  x: number;
  y: number;
  lines: string[];
  /** Picks what is under the pointer, given in screen pixels of the drawing; false when nothing is. */
  onPoint: (x: number, y: number, width: number, height: number) => boolean;
  /** `a-strip-tip` when the drawing is a bare strip rather than a plot with tick labels. */
  className?: string;
  /** The drawing: its first svg is measured. */
  children: ReactNode;
}

export function ChartTip({ x, y, lines, onPoint, className = '', children }: ChartTipProps) {
  const [shown, setShown] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  // A tapped box has no mouse to leave it, so the next press anywhere else closes it.
  useEffect(() => {
    if (!shown) return;
    const close = (e: Event) => !ref.current?.contains(e.target as Node) && setShown(false);
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [shown]);
  const point = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.querySelector('svg')?.getBoundingClientRect();
    if (box?.width) setShown(onPoint(e.clientX - box.left, e.clientY - box.top, box.width, box.height));
  };
  return (
    <div
      ref={ref}
      className={`a-tipped ${className}`}
      onPointerMove={point}
      onPointerDown={point}
      // A finger leaves as soon as it is lifted, so what it picked stays up.
      onPointerLeave={(e) => e.pointerType === 'mouse' && setShown(false)}
      onBlur={() => setShown(false)}
    >
      {children}
      {shown && (
        <div className="a-tip-area" aria-hidden="true">
          {/* Shifted by its own width in step with its place, so it never leaves the drawing. */}
          <div
            className="a-tip"
            data-testid="chart-tip"
            style={{
              left: `${x * 100}%`,
              top: `${y * 100}%`,
              transform: `translate(-${x * 100}%, calc(-100% - 10px))`,
            }}
          >
            {lines.map((line) => (
              <span key={line}>{line}</span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** For charts whose columns pick themselves: anywhere over the drawing, past the tick labels. */
export const overDrawing = (x: number) => x >= 0;
