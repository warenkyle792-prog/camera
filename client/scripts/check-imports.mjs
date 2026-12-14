/**
 * Guards against the bug class that produced a blank production page:
 * an identifier that is USED but never IMPORTED.
 *
 * Vite/esbuild only check syntax — they happily bundle `useNavigate()` when
 * nothing imports `useNavigate`, and the ReferenceError appears at runtime,
 * unmounting the whole React tree. Neither `vite build` nor the unit tests
 * see it, so this scan runs as its own gate.
 *
 * It reports two things:
 *   1. JSX tags and call targets that are neither imported nor declared
 *      (hooks, components, icons, helpers);
 *   2. relative imports that do not resolve to a file.
 *
 * Run: npm run check:imports
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve('src');
const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(jsx?|mjs)$/.test(e.name) && !/\.test\./.test(e.name)) files.push(p);
  }
})(ROOT);

const GLOBALS = new Set(('this window document console Math JSON Object Array String Number Boolean Date RegExp Map Set WeakMap WeakSet Promise Symbol Error TypeError RangeError ' +
  'parseInt parseFloat isNaN isFinite encodeURIComponent decodeURIComponent encodeURI decodeURI setTimeout clearTimeout setInterval clearInterval ' +
  'requestAnimationFrame cancelAnimationFrame fetch localStorage sessionStorage navigator location history crypto performance atob btoa URL URLSearchParams ' +
  'FormData Blob File FileReader Image IntersectionObserver ResizeObserver MutationObserver WebSocket Event CustomEvent CustomEventInit MediaStream ' +
  'HTMLVideoElement HTMLCanvasElement HTMLImageElement HTMLElement Node Element EventTarget AbortController AbortSignal structuredClone queueMicrotask ' +
  'globalThis XMLHttpRequest RTCPeerConnection RTCSessionDescription RTCIceCandidate RTCDataChannel RTCRtpSender RTCRtpReceiver MediaStream TrackEvent DOMException IntersectionObserver MutationObserver ResizeObserver PerformanceObserver WebGLRenderingContext OffscreenCanvas Path2D WheelEvent PointerEvent KeyboardEvent MouseEvent TouchEvent ClipboardEvent DragEvent ErrorEvent PromiseRejectionEvent Infinity NaN undefined null true false void typeof instanceof in of new delete return if else for while do switch case break continue ' +
  'try catch finally throw async await yield static get set extends super import export from default as with debugger arguments eval module require ' +
  'process Buffer Intl Reflect Proxy finalizationRegistry WeakRef global Buffer DataView Int8Array Uint8Array Float32Array Float64Array ArrayBuffer ' +
  'ErrorEvent Worker navigator document navigator mediaDevices WebAssembly BigInt').split(/\s+/).filter(Boolean));

const problems = [];
for (const file of files) {
  const raw = fs.readFileSync(file, 'utf8');
  const rel = path.relative(process.cwd(), file);

  // 1. collect import bindings (original AND alias)
  const known = new Set();
  const localSpecs = [];
  const importRe = /import\s+([\s\S]*?)\s+from\s*['"]([^'"]+)['"]/g;
  let m;
  while ((m = importRe.exec(raw))) {
    for (const part of m[1].replace(/[{}]/g, '').split(',')) {
      const bits = part.trim().split(/\s+as\s+/).map(s => s.trim()).filter(Boolean);
      for (const b of bits) known.add(b);
    }
    if (m[2].startsWith('.')) localSpecs.push(m[2]);
  }

  // 2. names declared in this file
  for (const re of [/\b(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/g,
                    /\bfunction\s*\*\s*([A-Za-z_$][\w$]*)/g]) {
    let d; while ((d = re.exec(raw))) known.add(d[1]);
  }
  // method shorthand:  `async startCamera(d) {`, `stop() {`, `get x() {`
  let mm; const reM = /^\s*(?:async\s+)?(?:get\s+|set\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/gm;
  while ((mm = reM.exec(raw))) known.add(mm[1]);
  // object-literal methods:  `createPairing() {`
  let om; const reO = /(?:^|[,;{\n])\s*(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/g;
  while ((om = reO.exec(raw))) known.add(om[1]);

  // renamed destructuring bindings:  `icon: Icon`, `tone: Tone`
  let rd; const reName = /\b[A-Za-z_$][\w$]*\s*:\s*([A-Za-z_$][\w$]*)\b/g;
  while ((rd = reName.exec(raw))) known.add(rd[1]);
  // catch params + destructured bindings roughly:  (a, b)  {x, y}
  for (const re of [/\bfunction[^({]*\(([^)]*)\)/g, /\b([A-Za-z_$][\w$]*)\s*=>/g, /\bcatch\s*\(([^)]*)\)/g]) {
    let p; while ((p = re.exec(raw))) for (const n of p[1].split(',')) { const t = n.trim().replace(/[:=].*$/, '').trim(); if (/^[A-Za-z_$][\w$]*$/.test(t)) known.add(t); }
  }

  // 3. strip comments and string/template literals so we never scan text
  const code = raw
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ')
    .replace(/`(?:\\.|[^`\\])*`/g, '``')
    .replace(/'(?:\\.|[^'\\\n])*'/g, "''")
    .replace(/"(?:\\.|[^"\\\n])*"/g, '""')
    .replace(/import\s+[\s\S]*?from\s*['"][^'"]+['"]/g, ' ')      // drop import statements
    .replace(/import\s*['"][^'"]+['"]/g, ' ')
    .replace(/>[^<>]*</g, '><');            // JSX text nodes are not code

  // 4a. JSX tags:  <Name  (skip lowercase intrinsics and </Name closing handled same)
  const jsx = /<\/?([A-Z][A-Za-z0-9_.]*)/g; let j;
  while ((j = jsx.exec(code))) {
    const name = j[1].split('.')[0];
    if (known.has(name) || GLOBALS.has(name)) continue;
    problems.push(`${rel}: JSX <${name}> is never imported or declared`);
  }

  // 4b. call targets:  Name(   — excludes Member( because we require the char before to be non-dot
  const call = /(^|[^.\w$])([A-Za-z_$][\w$]*)\s*\(/g; let c;
  while ((c = call.exec(code))) {
    const name = c[2];
    if (known.has(name) || GLOBALS.has(name)) continue;
    if (/^[a-z]/.test(name) && !/^use[A-Z]/.test(name)) {
      // lowercase calls: only flag when clearly a hook-style or imported helper
      if (!/^(use[A-Z]|format|parse|create|send|load|start|stop|attach|resize)/.test(name)) continue;
    }
    problems.push(`${rel}: call to \`${name}()\` is never imported or declared`);
  }

  // 5. relative imports must resolve
  for (const spec of localSpecs) {
    const base = path.resolve(path.dirname(file), spec);
    if (![base, base + '.js', base + '.jsx', base + '.mjs', path.join(base, 'index.js'), path.join(base, 'index.jsx')].some(p => fs.existsSync(p)))
      problems.push(`${rel}: unresolved relative import '${spec}'`);
  }
}

const uniq = [...new Set(problems)];
if (!uniq.length) console.log('AUDIT CLEAN — no undefined JSX tags or call targets, all relative imports resolve.');
else { console.log(`FOUND ${uniq.length}:`); for (const p of uniq) console.log('  ' + p); process.exitCode = 1; }
