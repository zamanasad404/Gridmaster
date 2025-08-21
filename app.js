// GeoMorph • Audio Grid - app.js
// Interactive grid warping with audio-driven color. Built for mobile PWA.

const canvas = document.getElementById('stage');
const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });

// UI
const micBtn = document.getElementById('micBtn');
const fileInput = document.getElementById('fileInput');
const stopAudioBtn = document.getElementById('stopAudioBtn');
const resetBtn = document.getElementById('resetBtn');
const installBtn = document.getElementById('installBtn');
const gridSizeEl = document.getElementById('gridSize');
const warpStrengthEl = document.getElementById('warpStrength');
const audioSensEl = document.getElementById('audioSensitivity');
const colorModeEl = document.getElementById('colorMode');

// PWA install prompt
let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
  installBtn.hidden = false;
});
installBtn.addEventListener('click', async () => {
  if (!deferredPrompt) return;
  deferredPrompt.prompt();
  await deferredPrompt.userChoice;
  deferredPrompt = null;
  installBtn.hidden = true;
});

// Canvas sizing
function resize() {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.floor(innerWidth * dpr);
  canvas.height = Math.floor(innerHeight * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
addEventListener('resize', resize, { passive: true });
resize();

// Grid settings
let cols = parseInt(gridSizeEl.value, 10);
let rows = Math.round(cols * (canvas.height / canvas.width)) || cols;
let warpStrength = parseInt(warpStrengthEl.value, 10) / 100; // 0..1
let audioSensitivity = parseInt(audioSensEl.value, 10) / 100; // 0..2
let colorMode = colorModeEl.value;

gridSizeEl.addEventListener('input', () => { cols = parseInt(gridSizeEl.value, 10); rebuildGrid(); });
warpStrengthEl.addEventListener('input', () => warpStrength = parseInt(warpStrengthEl.value, 10) / 100);
audioSensEl.addEventListener('input', () => audioSensitivity = parseInt(audioSensEl.value, 10) / 100);
colorModeEl.addEventListener('input', () => colorMode = colorModeEl.value);

// Build base grid (points)
let basePoints = [];
let points = [];
function rebuildGrid() {
  const w = canvas.width / (window.devicePixelRatio || 1);
  const h = canvas.height / (window.devicePixelRatio || 1);
  rows = Math.max(6, Math.round(cols * (h / w)));
  basePoints = [];
  points = [];
  const dx = w / cols;
  const dy = h / rows;
  for (let y = 0; y <= rows; y++) {
    const rowB = [], rowP = [];
    for (let x = 0; x <= cols; x++) {
      rowB.push({ x: x * dx, y: y * dy });
      rowP.push({ x: x * dx, y: y * dy });
    }
    basePoints.push(rowB);
    points.push(rowP);
  }
}
rebuildGrid();

// Touch/drag warp state
const pointers = new Map();
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, vx: 0, vy: 0, t: performance.now() });
});
canvas.addEventListener('pointermove', (e) => {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  const nx = e.clientX, ny = e.clientY;
  p.vx = nx - p.x;
  p.vy = ny - p.y;
  p.x = nx;
  p.y = ny;
  p.t = performance.now();
});
const killPointer = (e) => { pointers.delete(e.pointerId); };
canvas.addEventListener('pointerup', killPointer);
canvas.addEventListener('pointercancel', killPointer);
canvas.addEventListener('pointerleave', killPointer);

// Audio analysis
let audioCtx, analyser, freqData, timeData, sourceNodes = [];
let usingMic = false;
let fileAudioEl = null;

async function ensureAudioCtx() {
  if (audioCtx) return;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  audioCtx = new Ctx();
  analyser = audioCtx.createAnalyser();
  analyser.fftSize = 1024;
  analyser.smoothingTimeConstant = 0.85;
  freqData = new Uint8Array(analyser.frequencyBinCount);
  timeData = new Uint8Array(analyser.fftSize);
}

async function startMic() {
  await ensureAudioCtx();
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const micSource = audioCtx.createMediaStreamSource(stream);
  micSource.connect(analyser);
  sourceNodes.push(micSource);
  usingMic = true;
}

async function startFile(file) {
  await ensureAudioCtx();
  if (fileAudioEl) {
    try { fileAudioEl.pause(); } catch {}
  }
  const url = URL.createObjectURL(file);
  fileAudioEl = new Audio(url);
  fileAudioEl.loop = true;
  await fileAudioEl.play();
  const fileSource = audioCtx.createMediaElementSource(fileAudioEl);
  fileSource.connect(analyser);
  // Also let the user hear the track at a low volume
  const gain = audioCtx.createGain();
  gain.gain.value = 0.6;
  analyser.connect(gain);
  gain.connect(audioCtx.destination);
  sourceNodes.push(fileSource);
  usingMic = false;
}

function stopAudio() {
  sourceNodes.forEach(n => { try { n.disconnect(); } catch {} });
  sourceNodes.length = 0;
  if (fileAudioEl) { try { fileAudioEl.pause(); } catch {} }
  usingMic = false;
}

micBtn.addEventListener('click', async () => {
  try {
    await startMic();
  } catch (err) {
    alert('Microphone permission denied or unavailable.');
  }
});

fileInput.addEventListener('change', async (e) => {
  const f = e.target.files && e.target.files[0];
  if (f) {
    try {
      await startFile(f);
    } catch (err) {
      alert('Could not play that file.');
    }
  }
});

stopAudioBtn.addEventListener('click', stopAudio);
resetBtn.addEventListener('click', () => {
  rebuildGrid();
  pointers.clear();
});

// Color helpers
function getAudioMetrics() {
  if (!analyser) return { amp: 0, centroid: 0.25 };
  analyser.getByteFrequencyData(freqData);
  analyser.getByteTimeDomainData(timeData);

  // Amplitude from time-domain RMS
  let sum = 0;
  for (let i = 0; i < timeData.length; i++) {
    const v = (timeData[i] - 128) / 128;
    sum += v * v;
  }
  let rms = Math.sqrt(sum / timeData.length); // 0..~1
  const amp = Math.min(1, rms * 3); // mild scaling

  // Spectral centroid approx (normalized 0..1)
  let num = 0, den = 0;
  for (let i = 0; i < freqData.length; i++) {
    const mag = freqData[i];
    num += i * mag;
    den += mag;
  }
  const centroidNorm = den > 0 ? (num / den) / freqData.length : 0;
  return { amp, centroid: centroidNorm };
}

function colorFromAudio(t, metrics) {
  if (colorMode === 'rainbow') {
    const hue = (t * 40) % 360;
    return `hsl(${hue}, 85%, 55%)`;
  }
  if (colorMode === 'centroid') {
    const hue = (metrics.centroid * 360) || 0;
    const sat = 80;
    const light = 52;
    return `hsl(${hue}, ${sat}%, ${light}%)`;
  }
  // amplitude
  const hue = Math.min(360, 360 * (metrics.amp * audioSensitivity));
  const sat = 80;
  const light = 50 + Math.min(20, metrics.amp * 30);
  return `hsl(${hue}, ${sat}%, ${light}%)`;
}

// Draw
let lastTime = performance.now();
function frame(now) {
  const dt = Math.min(64, now - lastTime);
  lastTime = now;
  const t = now / 1000;

  const w = canvas.width / (window.devicePixelRatio || 1);
  const h = canvas.height / (window.devicePixelRatio || 1);

  const metrics = getAudioMetrics();
  const fillColor = colorFromAudio(now / 1000, metrics);

  // Update points with warp from active pointers
  const decayMs = 240; // how quickly velocity influence fades
  const pw = warpStrength * 2.0; // global warp power
  for (let y = 0; y <= rows; y++) {
    for (let x = 0; x <= cols; x++) {
      const b = basePoints[y][x];
      let ox = 0, oy = 0;

      // Subtle organic motion
      ox += Math.sin(0.9 * t + b.y * 0.03) * 0.8;
      oy += Math.cos(1.1 * t + b.x * 0.03) * 0.8;

      // Pointer-driven warps
      for (const p of pointers.values()) {
        const age = now - p.t;
        const fade = Math.max(0, 1 - age / decayMs);
        if (fade <= 0) continue;
        const dx = b.x - p.x;
        const dy = b.y - p.y;
        const dist = Math.hypot(dx, dy);
        const influence = Math.exp(-dist * 0.01) * fade; // radial falloff
        ox += p.vx * influence * pw;
        oy += p.vy * influence * pw;
      }

      points[y][x].x = b.x + ox;
      points[y][x].y = b.y + oy;
    }
  }

  // Clear
  ctx.fillStyle = '#050505';
  ctx.fillRect(0, 0, w, h);

  // Draw deformed quads
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const p00 = points[y][x];
      const p10 = points[y][x+1];
      const p01 = points[y+1][x];
      const p11 = points[y+1][x+1];

      // Fill
      ctx.fillStyle = fillColor;
      ctx.beginPath();
      ctx.moveTo(p00.x, p00.y);
      ctx.lineTo(p10.x, p10.y);
      ctx.lineTo(p11.x, p11.y);
      ctx.lineTo(p01.x, p01.y);
      ctx.closePath();
      ctx.fill();

      // Grid strokes
      ctx.beginPath();
      ctx.moveTo(p00.x, p00.y);
      ctx.lineTo(p10.x, p10.y);
      ctx.lineTo(p11.x, p11.y);
      ctx.lineTo(p01.x, p01.y);
      ctx.closePath();
      ctx.stroke();
    }
  }

  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Prevent touch scrolling on iOS PWAs
document.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });

// PWA: register service worker
if ('serviceWorker' in navigator) {
  addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(()=>{});
  });
}
