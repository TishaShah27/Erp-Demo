// The Heat Treatment chart: temperature against time, drawn as an SVG string (so the same drawing is on the screen and in the print / PDF).
export type ChartType = 'line' | 'smooth' | 'area' | 'step' | 'bar' | 'candle';
export const CHART_TYPES: { value: ChartType; label: string }[] = [
  { value: 'line', label: 'Line' },
  { value: 'smooth', label: 'Smooth line' },
  { value: 'area', label: 'Area' },
  { value: 'step', label: 'Step' },
  { value: 'bar', label: 'Bars' },
  { value: 'candle', label: 'Candlestick' },
];
export interface Reading {
  /** hours from the start: 0, 1, 1.5, 2 … */
  h: number;
  temp: number;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
/** blue (cool) → orange → red (hot) */
const heat = (t: number, lo: number, hi: number) => `hsl(${Math.round(215 - 215 * Math.min(1, Math.max(0, (t - lo) / Math.max(1, hi - lo))))}, 80%, 48%)`;
const niceMax = (v: number) => {
  const step = v <= 200 ? 50 : v <= 600 ? 100 : v <= 1500 ? 200 : 500;
  return Math.ceil((v * 1.05) / step) * step;
};
const num = (v: number) => (Math.round(v * 10) / 10).toString();

/** the readings that can be drawn (a number for both), in time order */
export const cleanReadings = (r: { h: unknown; temp: unknown }[]): Reading[] =>
  r
    .filter((x) => x.h !== '' && x.h != null && x.temp !== '' && x.temp != null && Number.isFinite(Number(x.h)) && Number.isFinite(Number(x.temp)))
    .map((x) => ({ h: Number(x.h), temp: Number(x.temp) }))
    .sort((a, b) => a.h - b.h);

export function chartSvg(readings: Reading[], type: ChartType, opts: { width?: number; height?: number; title?: string } = {}): string {
  const W = opts.width ?? 760;
  const H = opts.height ?? 360;
  const m = { l: 58, r: 22, t: opts.title ? 42 : 22, b: 50 };
  const pw = W - m.l - m.r;
  const ph = H - m.t - m.b;
  if (readings.length < 1) return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="100%"><rect width="${W}" height="${H}" rx="14" fill="#f6f8fb"/><text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="#8790a3" font-family="Arial" font-size="14">Enter the time and temperature to see the chart</text></svg>`;

  const temps = readings.map((r) => r.temp);
  const lo = Math.min(...temps);
  const hi = Math.max(...temps);
  const yMax = niceMax(hi);
  const y = (t: number) => m.t + ph - (t / yMax) * ph;
  const categorical = type === 'bar' || type === 'candle';
  const hMin = readings[0].h;
  const hMax = readings[readings.length - 1].h;
  const x = (i: number, h: number) => (categorical ? m.l + ((i + 0.5) / readings.length) * pw : m.l + (hMax === hMin ? pw / 2 : ((h - hMin) / (hMax - hMin)) * pw));
  const pts = readings.map((r, i) => [x(i, r.h), y(r.temp)] as const);

  let g = '';
  // grid and the temperature axis
  for (let k = 0; k <= 5; k++) {
    const v = (yMax / 5) * k;
    g += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="#e3e8ef" stroke-width="1"/><text x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="#5b6478">${num(v)}</text>`;
  }
  g += `<text x="16" y="${m.t + ph / 2}" transform="rotate(-90 16 ${m.t + ph / 2})" text-anchor="middle" font-size="12" fill="#5b6478">Temperature (°C)</text>`;
  g += `<text x="${m.l + pw / 2}" y="${H - 8}" text-anchor="middle" font-size="12" fill="#5b6478">Time (hours)</text>`;
  // the time axis
  readings.forEach((r, i) => {
    g += `<line x1="${pts[i][0]}" x2="${pts[i][0]}" y1="${m.t + ph}" y2="${m.t + ph + 4}" stroke="#8790a3"/><text x="${pts[i][0]}" y="${m.t + ph + 18}" text-anchor="middle" font-size="11" fill="#5b6478">${num(r.h)}</text>`;
  });
  g += `<line x1="${m.l}" x2="${W - m.r}" y1="${m.t + ph}" y2="${m.t + ph}" stroke="#8790a3"/>`;

  const defs = `<defs><linearGradient id="ag" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#1f8a82" stop-opacity="0.45"/><stop offset="100%" stop-color="#1f8a82" stop-opacity="0.03"/></linearGradient><linearGradient id="lg" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#2563eb"/><stop offset="50%" stop-color="#1f8a82"/><stop offset="100%" stop-color="#e5483a"/></linearGradient></defs>`;
  const base = m.t + ph;
  const linePath = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0]},${p[1]}`).join(' ');
  const smoothPath = () => {
    if (pts.length < 3) return linePath;
    let d = `M${pts[0][0]},${pts[0][1]}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] ?? pts[i];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[i + 2] ?? p2;
      d += ` C${p1[0] + (p2[0] - p0[0]) / 6},${p1[1] + (p2[1] - p0[1]) / 6} ${p2[0] - (p3[0] - p1[0]) / 6},${p2[1] - (p3[1] - p1[1]) / 6} ${p2[0]},${p2[1]}`;
    }
    return d;
  };
  const stepPath = pts.map((p, i) => (i ? `H${p[0]}V${p[1]}` : `M${p[0]},${p[1]}`)).join(' ');
  let body = '';
  if (type === 'bar') {
    const bw = Math.min(46, (pw / readings.length) * 0.62);
    readings.forEach((r, i) => {
      body += `<rect x="${pts[i][0] - bw / 2}" y="${pts[i][1]}" width="${bw}" height="${Math.max(0, base - pts[i][1])}" rx="5" fill="${heat(r.temp, lo, hi)}"/>`;
    });
  } else if (type === 'candle') {
    const bw = Math.min(34, (pw / readings.length) * 0.5);
    readings.forEach((r, i) => {
      const open = i ? readings[i - 1].temp : r.temp;
      const up = r.temp >= open;
      const c = up ? '#16a34a' : '#dc2626';
      const top = y(Math.max(open, r.temp));
      const bot = y(Math.min(open, r.temp));
      const hiW = y(Math.max(open, r.temp) * 1.015);
      const loW = y(Math.min(open, r.temp) * 0.985);
      body += `<line x1="${pts[i][0]}" x2="${pts[i][0]}" y1="${hiW}" y2="${loW}" stroke="${c}" stroke-width="2"/><rect x="${pts[i][0] - bw / 2}" y="${top}" width="${bw}" height="${Math.max(3, bot - top)}" rx="3" fill="${c}" fill-opacity="${up ? 0.9 : 0.85}"/>`;
    });
  } else {
    const path = type === 'smooth' ? smoothPath() : type === 'step' ? stepPath : linePath;
    if (type === 'area') body += `<path d="${linePath} L${pts[pts.length - 1][0]},${base} L${pts[0][0]},${base} Z" fill="url(#ag)"/>`;
    body += `<path d="${path}" fill="none" stroke="url(#lg)" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round"/>`;
    readings.forEach((r, i) => {
      body += `<circle cx="${pts[i][0]}" cy="${pts[i][1]}" r="5" fill="#fff" stroke="${heat(r.temp, lo, hi)}" stroke-width="3"/>`;
    });
  }
  // the temperature on every point
  readings.forEach((r, i) => {
    const ty = type === 'candle' ? y(Math.max(i ? readings[i - 1].temp : r.temp, r.temp) * 1.015) - 8 : pts[i][1] - 11;
    body += `<text x="${pts[i][0]}" y="${Math.max(m.t + 10, ty)}" text-anchor="middle" font-size="11" font-weight="700" fill="#243044">${num(r.temp)}</text>`;
  });
  const title = opts.title ? `<text x="${m.l}" y="24" font-size="15" font-weight="700" fill="#14284b">${esc(opts.title)}</text>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="100%" font-family="Arial, Helvetica, sans-serif">${defs}<rect width="${W}" height="${H}" rx="14" fill="#ffffff"/>${title}${g}${body}</svg>`;
}

/** the chart as a PNG picture (for the Excel file): the SVG is drawn on a canvas at twice the size so it stays sharp */
export async function chartPng(svg: string, width: number, height: number): Promise<Blob> {
  const img = new Image();
  const loaded = new Promise<void>((ok, bad) => {
    img.onload = () => ok();
    img.onerror = () => bad(new Error('Could not draw the chart.'));
  });
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.replace('width="100%"', `width="${width}" height="${height}"`))}`;
  await loaded;
  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not draw the chart.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return await new Promise<Blob>((ok, bad) => canvas.toBlob((b) => (b ? ok(b) : bad(new Error('Could not draw the chart.'))), 'image/png'));
}
