import qrcode from 'qrcode-generator';

/**
 * Renders a QR code as crisp SVG rects (no canvas, no image request).
 * `qrcode-generator` is a zero-dependency encoder; typeNumber 0 auto-selects
 * the smallest version that fits the payload.
 */
export default function QrCode({ value, size = 224, label }) {
  if (!value) return null;

  let matrix;
  try {
    const qr = qrcode(0, 'M');
    qr.addData(value);
    qr.make();
    const n = qr.getModuleCount();
    const cells = [];
    for (let r = 0; r < n; r += 1) {
      for (let c = 0; c < n; c += 1) {
        if (qr.isDark(r, c)) cells.push(`${c},${r}`);
      }
    }
    matrix = { n, cells };
  } catch {
    return (
      <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-200">
        This pairing link is too long to encode as a QR code.
      </div>
    );
  }

  const total = matrix.n + 4; // 2-module quiet zone on every side
  return (
    <svg
      viewBox={`0 0 ${total} ${total}`}
      width={size}
      height={size}
      shapeRendering="crispEdges"
      role="img"
      aria-label={label || 'Pairing QR code'}
      className="rounded-lg bg-white p-0"
      style={{ display: 'block' }}
    >
      <rect width={total} height={total} fill="#ffffff" />
      <g fill="#000000">
        {matrix.cells.map((pair) => {
          const [x, y] = pair.split(',');
          return <rect key={pair} x={Number(x) + 2} y={Number(y) + 2} width={1} height={1} />;
        })}
      </g>
    </svg>
  );
}
