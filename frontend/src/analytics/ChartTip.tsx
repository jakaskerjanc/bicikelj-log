// The box of figures beside whatever a mouse, a finger or the keyboard is on.

import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';

interface ChartTipProps {
  /** Where the box points, as a share of the drawing's width and height. */
  x: number;
  y: number;
  lines: string[];
  /** Picks what is under the pointer, given in screen pixels of the drawing; false when nothing is. */
  onPoint: (x: number, y: number, width: number, height: number) => boolean;
  /** The drawing is a bare strip rather than a plot with tick labels, so the box stays above it. */
  strip?: boolean;
  className?: string;
  /** The drawing: its first svg is measured. */
  children: ReactNode;
}

/** Higher than this share of a plot, the box has no room above its point and goes under it. */
const ROOM_ABOVE = 0.45;

export function ChartTip({ x, y, lines, onPoint, strip, className = '', children }: ChartTipProps) {
  const [shown, setShown] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  // A tapped box has no mouse to leave it, so the next press anywhere else closes it. So does Escape.
  useEffect(() => {
    if (!shown) return;
    const press = (e: Event) => !ref.current?.contains(e.target as Node) && setShown(false);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setShown(false);
    document.addEventListener('pointerdown', press);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', press);
      document.removeEventListener('keydown', key);
    };
  }, [shown]);
  const point = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.querySelector('svg')?.getBoundingClientRect();
    if (box?.width) setShown(onPoint(e.clientX - box.left, e.clientY - box.top, box.width, box.height));
  };
  return (
    <div
      ref={ref}
      className={['a-tipped', strip && 'a-strip-tip', shown && 'a-open', className].filter(Boolean).join(' ')}
      onPointerMove={point}
      onPointerDown={point}
      // The finger turned out to be scrolling the page.
      onPointerCancel={() => setShown(false)}
      // The keyboard moves between columns by focus.
      onFocus={() => setShown(true)}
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
              transform: `translate(-${x * 100}%, ${!strip && y < ROOM_ABOVE ? '10px' : 'calc(-100% - 10px)'})`,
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
