import { encodeCode128 } from '../../lib/code128';

/** A Code 128 barcode as SVG (crisp on paper and label printers), with a 10-module quiet zone each side. */
export function Code128({ value, height = 48, moduleWidth = 2, showText = true, className }: { value: string; height?: number; moduleWidth?: number; showText?: boolean; className?: string }) {
  let widths: number[] = [];
  try { widths = encodeCode128(value); } catch { return <span className={className}>{value}</span>; }
  const quiet = 10;
  const total = widths.reduce((s, w) => s + w, 0) + quiet * 2;
  let x = quiet;
  const bars: Array<{ x: number; w: number }> = [];
  widths.forEach((w, i) => { if (i % 2 === 0) bars.push({ x, w }); x += w; });
  const textHeight = showText ? 14 : 0;
  return (
    <svg className={className} role="img" aria-label={`Barcode ${value}`} width={total * moduleWidth} height={height + textHeight} viewBox={`0 0 ${total} ${height + textHeight}`} preserveAspectRatio="none" shapeRendering="crispEdges">
      <rect width={total} height={height + textHeight} fill="#fff" />
      {bars.map((b) => <rect key={b.x} x={b.x} y={0} width={b.w} height={height} fill="#000" />)}
      {showText ? <text x={total / 2} y={height + 11} textAnchor="middle" fontSize="11" fontFamily="monospace" fill="#000">{value}</text> : null}
    </svg>
  );
}
