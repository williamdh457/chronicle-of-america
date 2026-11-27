#!/usr/bin/env node
/**
 * Chronicle of America: 1776–2026 — Visual QA & Side-by-Side Real-Photo Comparison Harness
 *
 * Uses native Node WebSocket CDP + local Headless Chrome (Metal/ANGLE WebGL2) with an
 * isolated temporary profile on ephemeral HTTP port 4211 (zero conflict with ego-browser) to:
 *   1. Capture 14 crisp 1920x1080 PNG screenshots of freshly built dist/ into qa_rebuild/
 *   2. Log exact console error count, console warning count, uncaught exceptions, and WebGL health
 *   3. Execute a 2x 5-map GPU memory leak audit (geometries & textures across full DisposableScope cycles)
 *   4. Automatically invoke ffmpeg to stitch 4 Side-by-Side Comparison Plates
 *      (LEFT = Real Downloaded Photo | RIGHT = Our 3D Render, 960x540 each -> 1920x540 hstack)
 *
 * Usage:
 *   node scripts/qa-photo-compare.mjs
 *   node scripts/qa-photo-compare.mjs --strict
 *   node scripts/qa-photo-compare.mjs --dist ./dist --out-dir /path/to/qa_rebuild --photos-dir /path/to/real_photos
 */

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const DEFAULT_BRAIN_DIR = '/Users/wang/.gemini/antigravity/brain/c2ab6f4e-2457-46c1-b0aa-722ab49b707b';
const DEFAULT_OUT_DIR = path.join(DEFAULT_BRAIN_DIR, 'qa_rebuild');
const DEFAULT_PHOTOS_DIR = path.join(DEFAULT_BRAIN_DIR, 'real_photos');
const DEFAULT_PORT = 4211;

const VALID_LANGS = new Set(['zh', 'en']);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
};

// ============================================================================
// Shot Manifest (All 14 Required 1920x1080 QA Screenshots)
// ============================================================================
// Single-city era hold centers from src/core/TimelineDirector.ts (44.0s total):
//   Era 0: 4.9s | Era 1: 13.6s | Era 2: 22.4s | Era 3: 31.2s | Era 4: 40.5s
// Saga segments from src/core/TimelineDirector.ts (90.0s total):
//   Act 0 Atlas->NYC Dive: 3.4s..5.6s (4.68s => u=0.58, live dual-scene HDR crossBlend ~0.43)
//   Act 9 Finale Atlas 2026 Hold: 87.0s..90.0s (88.5s => dead-center symmetric Atlas framing)

const QA_SHOTS = [
  {
    id: 'atlas_2026',
    filename: 'atlas_2026.png',
    label: 'Macro US Relief Atlas — 2026 (Relief Lens)',
    kind: 'atlas_saga_hold',
    seekSec: 88.5,
    expectedMap: 'atlas',
    expectedYear: 2026,
    settleFrames: 25,
  },
  {
    id: 'atlas_1869_arteries',
    filename: 'atlas_1869_arteries.png',
    label: 'Macro US Relief Atlas — 1869 (Arteries Lens)',
    kind: 'atlas_explorer_lens',
    year: 1869,
    lens: 'arteries',
    expectedMap: 'atlas',
    expectedYear: 1869,
    settleFrames: 25,
  },
  {
    id: 'transition_mid_dive',
    filename: 'transition_mid_dive.png',
    label: 'Live Dual-Scene HDR Cross-Dissolve — Mid Dive (Atlas -> NYC)',
    kind: 'saga_transition',
    preSeekSec: 3.0,
    preSettleFrames: 20,
    seekSec: 4.68,
    expectedTransitioning: true,
    settleFrames: 3,
  },
  {
    id: 'nyc_1931',
    filename: 'nyc_1931.png',
    label: 'NYC Lower Manhattan — 1931 (Art Deco)',
    kind: 'single_city',
    mapId: 'nyc',
    seekSec: 22.4,
    expectedMap: 'nyc',
    expectedYear: 1931,
    settleFrames: 3,
  },
  {
    id: 'nyc_2026',
    filename: 'nyc_2026.png',
    label: 'NYC Lower Manhattan — 2026 (Modern Skyline)',
    kind: 'single_city',
    mapId: 'nyc',
    seekSec: 40.5,
    expectedMap: 'nyc',
    expectedYear: 2026,
    settleFrames: 3,
  },
  {
    id: 'nyc_split_1776_2026',
    filename: 'nyc_split_1776_2026.png',
    label: 'NYC Live Split-Screen Era Comparator — 1776 | 2026',
    kind: 'split_compare',
    mapId: 'nyc',
    leftEraIndex: 0,
    rightEraIndex: 4,
    dividerX: 0.5,
    expectedMap: 'nyc',
    settleFrames: 3,
  },
  {
    id: 'dc_1922',
    filename: 'dc_1922.png',
    label: 'Washington D.C. National Mall — 1922 (Lincoln & Blossoms)',
    kind: 'single_city',
    mapId: 'dc',
    seekSec: 22.4,
    expectedMap: 'dc',
    expectedYear: 1922,
    settleFrames: 3,
  },
  {
    id: 'dc_2026',
    filename: 'dc_2026.png',
    label: 'Washington D.C. National Mall — 2026 (Full Campus)',
    kind: 'single_city',
    mapId: 'dc',
    seekSec: 40.5,
    expectedMap: 'dc',
    expectedYear: 2026,
    settleFrames: 3,
  },
  {
    id: 'west_1869',
    filename: 'west_1869.png',
    label: 'Western Crossing — 1869 (Transcontinental Rail)',
    kind: 'single_city',
    mapId: 'western',
    seekSec: 13.6,
    expectedMap: 'western',
    expectedYear: 1869,
    settleFrames: 3,
  },
  {
    id: 'west_1955',
    filename: 'west_1955.png',
    label: 'Western Crossing — 1955 (Route 66 Neon Town)',
    kind: 'single_city',
    mapId: 'western',
    seekSec: 31.2,
    expectedMap: 'western',
    expectedYear: 1955,
    settleFrames: 3,
  },
  {
    id: 'west_2026',
    filename: 'west_2026.png',
    label: 'Western Crossing — 2026 (BNSF & I-40 Corridor)',
    kind: 'single_city',
    mapId: 'western',
    seekSec: 40.5,
    expectedMap: 'western',
    expectedYear: 2026,
    settleFrames: 3,
  },
  {
    id: 'cape_1969',
    filename: 'cape_1969.png',
    label: 'Cape Canaveral — 1969 (Apollo 11 Saturn V)',
    kind: 'single_city',
    mapId: 'canaveral',
    seekSec: 22.4,
    expectedMap: 'canaveral',
    expectedYear: 1969,
    settleFrames: 3,
  },
  {
    id: 'cape_1981',
    filename: 'cape_1981.png',
    label: 'Cape Canaveral — 1981 (STS-1 Columbia)',
    kind: 'single_city',
    mapId: 'canaveral',
    seekSec: 31.2,
    expectedMap: 'canaveral',
    expectedYear: 1981,
    settleFrames: 3,
  },
  {
    id: 'cape_2026',
    filename: 'cape_2026.png',
    label: 'Cape Canaveral — 2026 (Starship, LZ-1 & ASDS)',
    kind: 'single_city',
    mapId: 'canaveral',
    seekSec: 40.5,
    expectedMap: 'canaveral',
    expectedYear: 2026,
    settleFrames: 3,
  },
];

// ============================================================================
// Side-by-Side Comparison Plate Definitions (LEFT = Real Photo | RIGHT = 3D)
// ============================================================================

const COMPARISON_PLATES = [
  {
    id: 'nyc',
    outFilename: 'compare_nyc.jpg',
    photoSubdir: 'nyc',
    preferredPhotos: [
      'nyc_2026_aerial_night.jpg',
      'nyc_2026_aerial_day.jpg',
      'nyc_1931_skyline.jpg',
      'nyc_1976_wtc.jpg',
      'nyc_1886_harbor.jpg',
    ],
    renderFilename: 'nyc_2026.png',
    label: 'NYC 2026 (Real Aerial vs 3D Render)',
  },
  {
    id: 'dc',
    outFilename: 'compare_dc.jpg',
    photoSubdir: 'dc',
    preferredPhotos: [
      'dc_2026_mall_aerial.jpg',
      'dc_2026_mall_night.jpg',
      'dc_1922_mall.jpg',
      'dc_1963_march.jpg',
      'dc_1863_capitol.jpg',
    ],
    renderFilename: 'dc_2026.png',
    label: 'Washington D.C. 2026 (Real Mall Aerial vs 3D Render)',
  },
  {
    id: 'west',
    outFilename: 'compare_west.jpg',
    photoSubdir: 'western',
    preferredPhotos: [
      'west_1955_neon.jpg',
      'west_2026_town_aerial.jpg',
      'west_1926_route66.jpg',
      'west_canyon_mesa.jpg',
      'west_1869_rail.jpg',
    ],
    renderFilename: 'west_1955.png',
    label: 'Western Route 66 1955 (Real Neon Photo vs 3D Render)',
  },
  {
    id: 'cape',
    outFilename: 'compare_cape.jpg',
    photoSubdir: 'canaveral',
    preferredPhotos: [
      'cape_1969_apollo11_aerial.jpg',
      'cape_1969_saturnv_launch.jpg',
      'cape_1981_sts1_columbia.jpg',
      'cape_2026_lc39a_lz1.jpg',
      'cape_1868_lighthouse.jpg',
    ],
    renderFilename: 'cape_1969.png',
    label: 'Cape Canaveral 1969 (Real NASA Photo vs 3D Render)',
  },
];

// ============================================================================
// 1. CLI Argument Parsing
// ============================================================================

function printHelp() {
  console.log(`
Chronicle of America (1776–2026) — Visual QA & Real-Photo Comparison Harness

Usage:
  node scripts/qa-photo-compare.mjs [options]

Options:
  --dist <dir>          Built dist directory to serve (default: ./dist)
  --out-dir <dir>       Output directory for PNGs, plates & JSON report
                        (default: ${DEFAULT_OUT_DIR})
  --photos-dir <dir>    Directory containing real_photos/{nyc,dc,western,canaveral}/
                        (default: ${DEFAULT_PHOTOS_DIR})
  --port <port>         Preferred ephemeral HTTP port (default: ${DEFAULT_PORT})
  --width <px>          Viewport & screenshot width (default: 1920)
  --height <px>         Viewport & screenshot height (default: 1080)
  --lang <zh|en>        HUD language: zh | en (default: zh)
  --clean               Enable Cinema Clean Mode (hides HUD bars)
  --chrome <path>       Explicit Chrome/Chromium binary path
  --strict              Exit non-zero on console errors, warnings, leaks, or missing plates
  -h, --help            Show this help message
`.trim());
}

function parseArgs(argv) {
  const opts = {
    dist: path.join(REPO_ROOT, 'dist'),
    outDir: DEFAULT_OUT_DIR,
    photosDir: DEFAULT_PHOTOS_DIR,
    port: DEFAULT_PORT,
    width: 1920,
    height: 1080,
    lang: 'zh',
    clean: false,
    chrome: process.env.CHROME_PATH || null,
    strict: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
      continue;
    }
    if (arg === '--clean') {
      opts.clean = true;
      continue;
    }
    if (arg === '--strict') {
      opts.strict = true;
      continue;
    }

    const eqIdx = arg.indexOf('=');
    let key = arg;
    let val = null;
    if (eqIdx !== -1) {
      key = arg.slice(0, eqIdx);
      val = arg.slice(eqIdx + 1);
    } else if (arg.startsWith('--')) {
      val = argv[++i];
      if (val === undefined) {
        throw new Error(`Missing value for flag ${key}`);
      }
    } else {
      throw new Error(`Unexpected positional argument: ${arg}`);
    }

    switch (key) {
      case '--dist':
        opts.dist = path.resolve(val);
        break;
      case '--out-dir':
        opts.outDir = path.resolve(val);
        break;
      case '--photos-dir':
        opts.photosDir = path.resolve(val);
        break;
      case '--port':
        opts.port = Number(val);
        break;
      case '--width':
        opts.width = Number(val);
        break;
      case '--height':
        opts.height = Number(val);
        break;
      case '--lang':
        opts.lang = val;
        break;
      case '--chrome':
        opts.chrome = val;
        break;
      default:
        throw new Error(`Unknown flag: ${key}`);
    }
  }

  if (opts.help) return opts;

  if (!VALID_LANGS.has(opts.lang)) {
    throw new Error(`Invalid --lang "${opts.lang}". Expected: zh | en`);
  }
  if (!Number.isInteger(opts.port) || opts.port < 0 || opts.port > 65535) {
    throw new Error(`Invalid --port "${opts.port}".`);
  }
  if (!Number.isInteger(opts.width) || opts.width < 320 || opts.width % 2 !== 0) {
    throw new Error(`Invalid --width "${opts.width}". Must be an even integer >= 320.`);
  }
  if (!Number.isInteger(opts.height) || opts.height < 240 || opts.height % 2 !== 0) {
    throw new Error(`Invalid --height "${opts.height}". Must be an even integer >= 240.`);
  }

  return opts;
}

// ============================================================================
// 2. Binary Discovery (Chrome, ffmpeg)
// ============================================================================

async function fileIsExecutable(p) {
  try {
    await fsp.access(p, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function whichBinary(name) {
  try {
    const { stdout } = await execFileAsync('which', [name]);
    const resolved = stdout.trim().split('\n')[0];
    return resolved || null;
  } catch {
    return null;
  }
}

async function resolveChromeBinary(explicitPath) {
  if (explicitPath) {
    if (await fileIsExecutable(explicitPath)) return explicitPath;
    throw new Error(`Explicit --chrome path is not executable: ${explicitPath}`);
  }

  const macCandidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ];

  for (const candidate of macCandidates) {
    if (await fileIsExecutable(candidate)) return candidate;
  }

  for (const cmd of ['google-chrome', 'chromium', 'chromium-browser']) {
    const found = await whichBinary(cmd);
    if (found) return found;
  }

  throw new Error(
    'Could not locate a local Chrome or Chromium binary. Install Google Chrome or pass --chrome <path>.'
  );
}

// ============================================================================
// 3. Ephemeral Static HTTP Server for dist/ (Default Port 4211)
// ============================================================================

function startStaticServer(distDir, preferredPort) {
  const resolvedRoot = path.resolve(distDir);

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      let pathname = decodeURIComponent(reqUrl.pathname);
      if (pathname === '/') pathname = '/index.html';

      let targetPath = path.resolve(resolvedRoot, '.' + pathname);
      if (!targetPath.startsWith(resolvedRoot)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }

      let stat;
      try {
        stat = await fsp.stat(targetPath);
        if (stat.isDirectory()) {
          targetPath = path.join(targetPath, 'index.html');
          stat = await fsp.stat(targetPath);
        }
      } catch {
        if (!path.extname(pathname)) {
          targetPath = path.join(resolvedRoot, 'index.html');
          stat = await fsp.stat(targetPath);
        } else {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }
      }

      const ext = path.extname(targetPath).toLowerCase();
      const mime = MIME_TYPES[ext] || 'application/octet-stream';
      const body = await fsp.readFile(targetPath);
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
      });
      res.end(body);
    } catch (err) {
      res.writeHead(500);
      res.end(String(err?.message || err));
    }
  });

  const listenOn = (port) =>
    new Promise((resolve, reject) => {
      const onError = (err) => {
        server.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.off('error', onError);
        const addr = server.address();
        resolve(typeof addr === 'object' && addr ? addr.port : port);
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, '127.0.0.1');
    });

  return listenOn(preferredPort)
    .catch((err) => {
      if (err && err.code === 'EADDRINUSE' && preferredPort !== 0) {
        return listenOn(0);
      }
      throw err;
    })
    .then((actualPort) => ({
      server,
      port: actualPort,
      url: `http://127.0.0.1:${actualPort}/`,
      close: () =>
        new Promise((resolve) => {
          server.close(() => resolve());
        }),
    }));
}

// ============================================================================
// 4. Native WebSocket Chrome DevTools Protocol (CDP) Client
// ============================================================================

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.closed = false;
  }

  async connect(timeoutMs = 15000) {
    if (typeof WebSocket !== 'function') {
      throw new Error('Global WebSocket is unavailable; Node 22+ is required.');
    }

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Timed out connecting to CDP WebSocket: ${this.wsUrl}`));
      }, timeoutMs);

      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;

      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      });

      ws.addEventListener('error', (evt) => {
        clearTimeout(timer);
        reject(new Error(`CDP WebSocket error: ${evt?.message || 'connection failed'}`));
      });

      ws.addEventListener('message', (evt) => {
        let msg;
        try {
          msg = JSON.parse(typeof evt.data === 'string' ? evt.data : String(evt.data));
        } catch {
          return;
        }
        if (typeof msg.id === 'number') {
          const entry = this.pending.get(msg.id);
          if (entry) {
            this.pending.delete(msg.id);
            clearTimeout(entry.timer);
            if (msg.error) {
              entry.reject(new Error(`CDP ${entry.method} failed: ${msg.error.message}`));
            } else {
              entry.resolve(msg.result ?? {});
            }
          }
        } else if (msg.method) {
          const handlers = this.listeners.get(msg.method);
          if (handlers) {
            for (const fn of handlers) {
              try {
                fn(msg.params ?? {});
              } catch {
                // ignore listener error
              }
            }
          }
        }
      });

      ws.addEventListener('close', () => {
        this.closed = true;
        for (const [, entry] of this.pending) {
          clearTimeout(entry.timer);
          entry.reject(new Error(`CDP socket closed while awaiting ${entry.method}`));
        }
        this.pending.clear();
      });
    });
  }

  on(eventName, handler) {
    if (!this.listeners.has(eventName)) {
      this.listeners.set(eventName, new Set());
    }
    this.listeners.get(eventName).add(handler);
    return () => this.listeners.get(eventName)?.delete(handler);
  }

  onceEvent(eventName, timeoutMs = 25000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new Error(`Timed out waiting for CDP event ${eventName}`));
      }, timeoutMs);
      const off = this.on(eventName, (params) => {
        clearTimeout(timer);
        off();
        resolve(params);
      });
    });
  }

  send(method, params = {}, timeoutMs = 30000) {
    if (this.closed || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`Cannot send ${method}: CDP socket is not open`));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP command ${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression, { awaitPromise = true, returnByValue = true, timeoutMs = 30000 } = {}) {
    const res = await this.send(
      'Runtime.evaluate',
      {
        expression,
        awaitPromise,
        returnByValue,
      },
      timeoutMs
    );
    if (res.exceptionDetails) {
      const desc =
        res.exceptionDetails.exception?.description ||
        res.exceptionDetails.text ||
        'Unknown JS exception';
      throw new Error(`Browser JS exception: ${desc}`);
    }
    return res.result?.value;
  }

  async close() {
    this.closed = true;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
    }
  }
}

// ============================================================================
// 5. Headless Chrome Launcher (Isolated Profile, Metal/ANGLE WebGL2)
// ============================================================================

async function launchHeadlessChrome(chromePath, width, height) {
  const userDataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'america-qa-chrome-'));

  const args = [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    `--window-size=${width},${height}`,
    '--force-device-scale-factor=1',
    '--use-gl=angle',
    '--use-angle=metal',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--hide-scrollbars',
    '--mute-audio',
    '--autoplay-policy=no-user-gesture-required',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-ipc-flooding-protection',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-sync',
    '--disable-component-update',
    '--disable-popup-blocking',
    'about:blank',
  ];

  const proc = spawn(chromePath, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderrBuf = '';
  const wsBrowserUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(
        new Error(
          `Timed out waiting for headless Chrome DevTools URL.\nStderr:\n${stderrBuf.slice(-1200)}`
        )
      );
    }, 20000);

    const onData = (chunk) => {
      const text = chunk.toString('utf8');
      stderrBuf += text;
      const match = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        proc.stderr.off('data', onData);
        resolve(match[1]);
      }
    };

    proc.stderr.on('data', onData);
    proc.once('exit', (code, signal) => {
      clearTimeout(timer);
      reject(
        new Error(
          `Headless Chrome exited early (code=${code}, signal=${signal}).\nStderr:\n${stderrBuf.slice(-1200)}`
        )
      );
    });
  });

  const debugPort = new URL(wsBrowserUrl).port;
  const targetsUrl = `http://127.0.0.1:${debugPort}/json/list`;

  let pageWsUrl = null;
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      const res = await fetch(targetsUrl);
      if (res.ok) {
        const list = await res.json();
        const page = list.find((item) => item.type === 'page' && item.webSocketDebuggerUrl);
        if (page) {
          pageWsUrl = page.webSocketDebuggerUrl;
          break;
        }
      }
    } catch {
      // retry shortly
    }
    await new Promise((r) => setTimeout(r, 100));
  }

  if (!pageWsUrl) {
    proc.kill('SIGKILL');
    await fsp.rm(userDataDir, { recursive: true, force: true }).catch(() => {});
    throw new Error(`Could not locate a CDP page target at ${targetsUrl}`);
  }

  const cleanup = async () => {
    if (proc.exitCode === null && !proc.killed) {
      proc.kill('SIGTERM');
      await new Promise((resolve) => {
        const t = setTimeout(() => {
          try {
            proc.kill('SIGKILL');
          } catch {
            // ignore
          }
          resolve();
        }, 3000);
        proc.once('exit', () => {
          clearTimeout(t);
          resolve();
        });
      });
    }
    await fsp.rm(userDataDir, { recursive: true, force: true }).catch(() => {});
  };

  return { proc, pageWsUrl, debugPort, cleanup };
}

// ============================================================================
// 6. Real Photo Discovery & Validation + FFmpeg Side-by-Side Plate Stitcher
// ============================================================================

async function isValidImageFile(filePath) {
  try {
    const stat = await fsp.stat(filePath);
    if (!stat.isFile() || stat.size < 4096) return false;

    const fh = await fsp.open(filePath, 'r');
    try {
      const buf = Buffer.alloc(16);
      await fh.read(buf, 0, 16, 0);
      // JPEG: FF D8 FF
      if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
      // PNG: 89 50 4E 47 0D 0A 1A 0A
      if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true;
      // WebP: RIFF....WEBP
      if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
        return true;
      }
      // GIF: GIF87a / GIF89a
      if (buf.subarray(0, 3).toString('ascii') === 'GIF') return true;
      return false;
    } finally {
      await fh.close();
    }
  } catch {
    return false;
  }
}

async function resolveBestRealPhoto(photosRoot, plate) {
  const subdir = path.join(photosRoot, plate.photoSubdir);
  let entries;
  try {
    entries = await fsp.readdir(subdir);
  } catch {
    return null;
  }

  // 1. Check preferred filenames first (case-insensitive match)
  const lowerMap = new Map(entries.map((name) => [name.toLowerCase(), name]));
  for (const pref of plate.preferredPhotos) {
    const exact = lowerMap.get(pref.toLowerCase());
    if (exact) {
      const fullPath = path.join(subdir, exact);
      if (await isValidImageFile(fullPath)) {
        return fullPath;
      }
    }
    // Also check stem match with alternative image extension (.jpeg, .png, .webp)
    const stem = path.parse(pref).name.toLowerCase();
    for (const ext of ['.jpg', '.jpeg', '.png', '.webp']) {
      const alt = lowerMap.get(stem + ext);
      if (alt) {
        const fullPath = path.join(subdir, alt);
        if (await isValidImageFile(fullPath)) {
          return fullPath;
        }
      }
    }
  }

  // 2. Fallback: largest valid image in the directory
  const validCandidates = [];
  for (const name of entries) {
    if (!/\.(jpe?g|png|webp)$/i.test(name)) continue;
    const fullPath = path.join(subdir, name);
    if (await isValidImageFile(fullPath)) {
      const st = await fsp.stat(fullPath);
      validCandidates.push({ fullPath, size: st.size });
    }
  }

  if (validCandidates.length === 0) return null;
  validCandidates.sort((a, b) => b.size - a.size);
  return validCandidates[0].fullPath;
}

async function stitchSideBySidePlate(ffmpegBin, realPhotoPath, renderPngPath, outJpgPath) {
  // Both halves scaled to exact 960x540 (Lanczos + dark museum obsidian padding to avoid cropping
  // tall landmarks like One WTC or Saturn V), horizontally stacked to 1920x540 with a crisp 2px brass seam.
  const filterComplex = [
    '[0:v]scale=960:540:force_original_aspect_ratio=decrease:flags=lanczos,pad=960:540:(ow-iw)/2:(oh-ih)/2:color=#0b101b,setsar=1,format=rgb24[left]',
    '[1:v]scale=960:540:force_original_aspect_ratio=decrease:flags=lanczos,pad=960:540:(ow-iw)/2:(oh-ih)/2:color=#0b101b,setsar=1,format=rgb24[right]',
    '[left][right]hstack=inputs=2,drawbox=x=959:y=0:w=2:h=540:color=0xd4a65a@0.9:t=fill,format=yuvj420p[out]',
  ].join(';');

  const args = [
    '-y',
    '-loglevel',
    'error',
    '-i',
    realPhotoPath,
    '-i',
    renderPngPath,
    '-filter_complex',
    filterComplex,
    '-map',
    '[out]',
    '-frames:v',
    '1',
    '-q:v',
    '2',
    outJpgPath,
  ];

  await execFileAsync(ffmpegBin, args, { maxBuffer: 10 * 1024 * 1024 });
  const st = await fsp.stat(outJpgPath);
  return st.size;
}

// ============================================================================
// 7. Browser Helpers (Shot Execution, Pixel Sanity Audit & 2x 5-Map Leak Audit)
// ============================================================================

async function captureConfiguredShot(cdp, shot, outPath) {
  const meta = await cdp.evaluate(`(async () => {
    const cap = window.__AMERICA_CAPTURE__;
    const shot = ${JSON.stringify(shot)};

    const pumpFrames = (count) => {
      for (let i = 0; i < count; i++) {
        cap.renderFrame();
      }
    };

    if (shot.kind === 'atlas_saga_hold') {
      cap.setSplitCompare({ enabled: false });
      cap.setMode('saga', 'atlas');
      cap.seekSeconds(shot.seekSec, shot.seekSec);
      pumpFrames(shot.settleFrames || 25);
    } else if (shot.kind === 'atlas_explorer_lens') {
      // Ensure clean symmetric Atlas framing before switching to Explorer + target year/lens
      cap.setSplitCompare({ enabled: false });
      cap.setMode('saga', 'atlas');
      cap.seekSeconds(88.5, 88.5);
      pumpFrames(2);
      cap.setYear(shot.year);
      cap.setAtlasLens(shot.lens);
      pumpFrames(shot.settleFrames || 25);
    } else if (shot.kind === 'saga_transition') {
      cap.setSplitCompare({ enabled: false });
      cap.setMode('saga', 'atlas');
      if (typeof shot.preSeekSec === 'number') {
        cap.seekSeconds(shot.preSeekSec, shot.preSeekSec);
        pumpFrames(shot.preSettleFrames || 20);
      }
      cap.seekSeconds(shot.seekSec, shot.seekSec);
      pumpFrames(shot.settleFrames || 3);
    } else if (shot.kind === 'single_city') {
      cap.setSplitCompare({ enabled: false });
      cap.setMode('single_city', shot.mapId);
      cap.seekSeconds(shot.seekSec, shot.seekSec);
      pumpFrames(shot.settleFrames || 3);
    } else if (shot.kind === 'split_compare') {
      // Frame cleanly on target micro-diorama first, then enable live Dual-RT split comparator
      cap.setMode('single_city', shot.mapId);
      cap.seekSeconds(40.5, 40.5);
      pumpFrames(2);
      cap.setSplitCompare({
        enabled: true,
        dividerX: shot.dividerX ?? 0.5,
        leftEraIndex: shot.leftEraIndex ?? 0,
        rightEraIndex: shot.rightEraIndex ?? 4,
      });
      pumpFrames(shot.settleFrames || 3);
    } else {
      throw new Error('Unknown shot kind: ' + shot.kind);
    }

    // Flush React DOM HUD updates
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

    const snap = cap.getSnapshot();

    // Verify WebGL canvas pixel health (non-blank, non-1/4-viewport, split halves lit)
    const src = document.querySelector('canvas');
    let pixelStats = { ok: false, reason: 'missing canvas' };
    if (src && src.width > 0 && src.height > 0) {
      const probe = document.createElement('canvas');
      probe.width = 64;
      probe.height = 36;
      const ctx = probe.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(src, 0, 0, 64, 36);
      const data = ctx.getImageData(0, 0, 64, 36).data;
      let sum = 0;
      let sumSq = 0;
      let nonZero = 0;
      let topRightLit = 0;
      let leftLit = 0;
      let rightLit = 0;
      const n = 64 * 36;
      for (let y = 0; y < 36; y++) {
        for (let x = 0; x < 64; x++) {
          const idx = (y * 64 + x) * 4;
          const lum = 0.2126 * data[idx] + 0.7152 * data[idx + 1] + 0.0722 * data[idx + 2];
          sum += lum;
          sumSq += lum * lum;
          if (lum > 4) {
            nonZero++;
            if (x < 32) leftLit++;
            else rightLit++;
          }
          if (x >= 32 && y < 18 && lum > 2) topRightLit++;
        }
      }
      const mean = sum / n;
      const std = Math.sqrt(Math.max(0, sumSq / n - mean * mean));
      pixelStats = {
        ok: mean > 2.5 && mean < 252 && std > 3.0 && nonZero > n * 0.12,
        mean: Number(mean.toFixed(2)),
        std: Number(std.toFixed(2)),
        nonZeroPct: Number(((nonZero / n) * 100).toFixed(1)),
        topRightLitPct: Number(((topRightLit / (32 * 18)) * 100).toFixed(1)),
        leftLitPct: Number(((leftLit / (32 * 36)) * 100).toFixed(1)),
        rightLitPct: Number(((rightLit / (32 * 36)) * 100).toFixed(1)),
      };
    }

    return {
      activeMap: snap.activeMap,
      mode: snap.mode,
      displayYear: snap.displayYear,
      activeLens: snap.activeLens,
      isTransitioning: snap.isTransitioning,
      transitionKind: snap.transitionKind,
      splitEnabled: snap.splitCompare?.enabled ?? false,
      memoryStats: snap.memoryStats,
      pixelStats,
    };
  })()`);

  const shotRes = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
  });
  const buf = Buffer.from(shotRes.data, 'base64');
  await fsp.writeFile(outPath, buf);

  // Cleanly turn off split compare after split_compare shot so subsequent shots are unaffected
  if (shot.kind === 'split_compare') {
    await cdp.evaluate(`(() => {
      window.__AMERICA_CAPTURE__.setSplitCompare({ enabled: false });
    })()`);
  }

  return {
    ...meta,
    fileBytes: buf.length,
    outPath,
  };
}

async function runGpuMemoryLeakAudit(cdp) {
  return cdp.evaluate(`(async () => {
    const cap = window.__AMERICA_CAPTURE__;
    cap.setSplitCompare({ enabled: false });

    // Completes interactive hop back to Atlas so primaryMicro & stagingMicro DisposableScopes dispose cleanly
    const returnToCleanAtlas = () => {
      let snap = cap.getSnapshot();
      if (snap.activeMap !== 'atlas' || snap.isTransitioning) {
        cap.setMode('explorer', 'atlas');
        for (let step = 0; step < 90; step++) {
          cap.renderFrame();
          snap = cap.getSnapshot();
          if (snap.activeMap === 'atlas' && !snap.isTransitioning) break;
        }
      }
      cap.renderFrame();
      return cap.getSnapshot();
    };

    const visitMicro = (mapId) => {
      cap.setMode('single_city', mapId);
      cap.seekSeconds(22.4, 22.4);
      cap.renderFrame();
      cap.renderFrame();
      return cap.getSnapshot();
    };

    const pickMem = (snap) => ({
      geometries: snap.memoryStats?.geometries ?? -1,
      textures: snap.memoryStats?.textures ?? -1,
      drawCalls: snap.memoryStats?.drawCalls ?? -1,
      triangles: snap.memoryStats?.triangles ?? -1,
    });

    // Establish settled clean-Atlas baseline (after all boot-cached textures are warm)
    const baselineSnap = returnToCleanAtlas();
    const baseline = { map: 'atlas', ...pickMem(baselineSnap) };

    const microMaps = ['nyc', 'dc', 'western', 'canaveral'];
    const cycles = [];

    for (let c = 1; c <= 2; c++) {
      const entries = [];
      for (const mapId of microMaps) {
        const s = visitMicro(mapId);
        entries.push({ map: mapId, ...pickMem(s) });
      }
      const atlasEnd = returnToCleanAtlas();
      entries.push({ map: 'atlas', ...pickMem(atlasEnd) });
      cycles.push({ cycle: c, entries });
    }

    const c1End = cycles[0].entries[cycles[0].entries.length - 1];
    const c2End = cycles[1].entries[cycles[1].entries.length - 1];

    const perMapDiff = cycles[0].entries.map((e1, idx) => {
      const e2 = cycles[1].entries[idx];
      return {
        map: e1.map,
        c1Geometries: e1.geometries,
        c2Geometries: e2.geometries,
        deltaGeometries: e2.geometries - e1.geometries,
        c1Textures: e1.textures,
        c2Textures: e2.textures,
        deltaTextures: e2.textures - e1.textures,
      };
    });

    const deltaBaseToC1 = {
      geometries: c1End.geometries - baseline.geometries,
      textures: c1End.textures - baseline.textures,
    };
    const deltaC1ToC2 = {
      geometries: c2End.geometries - c1End.geometries,
      textures: c2End.textures - c1End.textures,
    };

    const hasLeak =
      deltaC1ToC2.geometries > 0 ||
      deltaC1ToC2.textures > 0 ||
      perMapDiff.some((row) => row.deltaGeometries > 0 || row.deltaTextures > 0);

    return {
      baseline,
      cycles,
      perMapDiff,
      deltaBaseToC1,
      deltaC1ToC2,
      hasLeak,
    };
  })()`, { timeoutMs: 60000 });
}

// ============================================================================
// 8. Main QA & Side-by-Side Photo Comparison Pipeline
// ============================================================================

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const totalStartMs = Date.now();

  const indexHtml = path.join(opts.dist, 'index.html');
  if (!fs.existsSync(indexHtml)) {
    throw new Error(
      `Built production bundle not found at ${opts.dist}. Run "npm run build" first.`
    );
  }

  const [chromePath, ffmpegBin] = await Promise.all([
    resolveChromeBinary(opts.chrome),
    whichBinary('ffmpeg'),
  ]);
  if (!ffmpegBin) {
    throw new Error('ffmpeg not found in PATH. Install ffmpeg to stitch side-by-side comparison plates.');
  }

  await fsp.mkdir(opts.outDir, { recursive: true });

  console.log('========================================================================');
  console.log(' Chronicle of America: 1776–2026 — Visual QA & Photo-Comparison Suite');
  console.log('========================================================================');
  console.log(` Dist:       ${opts.dist}`);
  console.log(` Output:     ${opts.outDir}`);
  console.log(` Photos:     ${opts.photosDir}`);
  console.log(` Viewport:   ${opts.width}x${opts.height} | Lang: ${opts.lang} | Clean: ${opts.clean}`);
  console.log(` Chrome:     ${chromePath}`);
  console.log(` FFmpeg:     ${ffmpegBin}`);

  let staticSrv = null;
  let chrome = null;
  let cdp = null;

  let cleaningUp = false;
  const cleanupAll = async () => {
    if (cleaningUp) return;
    cleaningUp = true;
    if (cdp) await cdp.close().catch(() => {});
    if (chrome) await chrome.cleanup().catch(() => {});
    if (staticSrv) await staticSrv.close().catch(() => {});
  };

  const handleSignal = async (sig) => {
    console.error(`\n[qa-photo-compare] Received ${sig}, shutting down cleanly...`);
    await cleanupAll();
    process.exit(130);
  };
  process.once('SIGINT', handleSignal);
  process.once('SIGTERM', handleSignal);

  const consoleErrors = [];
  const consoleWarnings = [];
  const pageExceptions = [];

  try {
    // 1. Start ephemeral static server on port 4211 (fallback to OS free port) & launch isolated Chrome
    staticSrv = await startStaticServer(opts.dist, opts.port);
    console.log(`[qa] Serving dist/ on ${staticSrv.url}`);

    chrome = await launchHeadlessChrome(chromePath, opts.width, opts.height);
    cdp = new CDPClient(chrome.pageWsUrl);
    await cdp.connect();

    cdp.on('Runtime.exceptionThrown', (params) => {
      const desc =
        params?.exceptionDetails?.exception?.description ||
        params?.exceptionDetails?.text ||
        'Uncaught page exception';
      pageExceptions.push(desc);
      console.error(`[browser-exception] ${desc}`);
    });

    cdp.on('Runtime.consoleAPICalled', (params) => {
      const txt = (params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
      if (params.type === 'error') {
        consoleErrors.push({ source: 'console.error', text: txt });
        console.error(`[console.error] ${txt}`);
      } else if (params.type === 'warning') {
        consoleWarnings.push({ source: 'console.warn', text: txt });
        if (consoleWarnings.length <= 20) {
          console.warn(`[console.warn] ${txt}`);
        }
      }
    });

    cdp.on('Log.entryAdded', (params) => {
      const entry = params?.entry;
      if (!entry) return;
      const line = `${entry.source || 'browser'}: ${entry.text || ''}${entry.url ? ` (${entry.url})` : ''}`;
      if (entry.level === 'error') {
        consoleErrors.push({ source: 'browser-log', text: line });
        console.error(`[browser-log:error] ${line}`);
      } else if (entry.level === 'warning') {
        consoleWarnings.push({ source: 'browser-log', text: line });
        if (consoleWarnings.length <= 20) {
          console.warn(`[browser-log:warn] ${line}`);
        }
      }
    });

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: opts.width,
      height: opts.height,
      deviceScaleFactor: 1,
      mobile: false,
      screenWidth: opts.width,
      screenHeight: opts.height,
    });

    const loadDone = cdp.onceEvent('Page.loadEventFired', 30000);
    await cdp.send('Page.navigate', { url: staticSrv.url });
    await loadDone;

    // 2. Initialize deterministic mode, probe WebGL2 hardware & attach webglcontextlost monitor
    const gpuInfo = await cdp.evaluate(`(async () => {
      const deadline = Date.now() + 25000;
      while (!window.__AMERICA_CAPTURE__) {
        if (Date.now() > deadline) {
          throw new Error('window.__AMERICA_CAPTURE__ did not initialize within 25s');
        }
        await new Promise((r) => setTimeout(r, 50));
      }

      if (document.fonts && document.fonts.ready) {
        await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 3000))]);
      }

      // Stabilize HUD animations so deterministic screenshots never catch mid-transition fades
      const style = document.createElement('style');
      style.id = 'america-qa-capture-style';
      style.textContent = \`
        .clean-mode-exit { display: none !important; }
        .hud-chrome,
        .hud-chrome-bottom,
        .hud-chrome-right,
        .atlas-bottom-dock,
        .odometer-pulse,
        .odometer-drum-strip {
          transition: none !important;
          animation: none !important;
        }
      \`;
      document.head.appendChild(style);

      window.__QA_WEBGL_CONTEXT_LOST__ = 0;
      const mainCanvas = document.querySelector('canvas');
      if (mainCanvas) {
        mainCanvas.addEventListener('webglcontextlost', () => {
          window.__QA_WEBGL_CONTEXT_LOST__ += 1;
        });
      }

      const cap = window.__AMERICA_CAPTURE__;
      cap.setDeterministic(true);
      cap.setCinemaClean(${JSON.stringify(opts.clean)});
      cap.setLang(${JSON.stringify(opts.lang)});
      window.dispatchEvent(new Event('resize'));

      // Probe WebGL2 GPU info via ephemeral 1x1 canvas
      const probe = document.createElement('canvas');
      probe.width = 1;
      probe.height = 1;
      const gl = probe.getContext('webgl2');
      let version = 'unavailable';
      let renderer = 'unavailable';
      let vendor = 'unavailable';
      if (gl) {
        version = gl.getParameter(gl.VERSION) || 'WebGL2';
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        if (dbg) {
          renderer = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || gl.getParameter(gl.RENDERER);
          vendor = gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) || gl.getParameter(gl.VENDOR);
        } else {
          renderer = gl.getParameter(gl.RENDERER);
          vendor = gl.getParameter(gl.VENDOR);
        }
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      }

      return {
        version,
        vendor,
        renderer,
        canvasWidth: mainCanvas ? mainCanvas.width : 0,
        canvasHeight: mainCanvas ? mainCanvas.height : 0,
      };
    })()`);

    console.log(
      `[qa] GPU: ${gpuInfo.version} | ${gpuInfo.renderer} (canvas ${gpuInfo.canvasWidth}x${gpuInfo.canvasHeight})`
    );
    if (!gpuInfo.version.toLowerCase().includes('webgl')) {
      throw new Error(`WebGL2 is unavailable in headless Chrome: ${JSON.stringify(gpuInfo)}`);
    }

    // 3. Capture all 14 crisp 1920x1080 PNG screenshots
    console.log(`\n[qa] Capturing ${QA_SHOTS.length} screenshots (${opts.width}x${opts.height})...`);
    const shotResults = [];
    const shotFailures = [];

    for (let i = 0; i < QA_SHOTS.length; i++) {
      const shot = QA_SHOTS[i];
      const outPath = path.join(opts.outDir, shot.filename);
      const t0 = Date.now();
      const res = await captureConfiguredShot(cdp, shot, outPath);
      const ms = Date.now() - t0;

      const issues = [];
      if (!res.pixelStats?.ok) {
        issues.push(`blank/invalid frame (${JSON.stringify(res.pixelStats)})`);
      }
      if (res.pixelStats?.topRightLitPct === 0) {
        issues.push('top-right quadrant 100% black (possible viewport mismatch)');
      }
      if (shot.kind === 'split_compare' && (!res.splitEnabled || res.pixelStats.leftLitPct < 8 || res.pixelStats.rightLitPct < 8)) {
        issues.push(`split-compare check failed (enabled=${res.splitEnabled}, L=${res.pixelStats.leftLitPct}%, R=${res.pixelStats.rightLitPct}%)`);
      }
      if (shot.expectedMap && res.activeMap !== shot.expectedMap) {
        issues.push(`expected map=${shot.expectedMap}, got ${res.activeMap}`);
      }
      if (shot.expectedYear && Math.abs(res.displayYear - shot.expectedYear) > 2) {
        issues.push(`expected year=${shot.expectedYear}, got ${res.displayYear}`);
      }
      if (shot.expectedTransitioning && !res.isTransitioning) {
        issues.push('expected active mid-dive transition, got isTransitioning=false');
      }

      const statusTag = issues.length === 0 ? 'PASS' : 'WARN';
      if (issues.length > 0) {
        shotFailures.push({ shot: shot.filename, issues });
      }

      console.log(
        `  [${String(i + 1).padStart(2, '0')}/${QA_SHOTS.length}] ${statusTag} ${shot.filename.padEnd(26)} | ${res.activeMap.padEnd(9)} ${String(res.displayYear).padStart(4)} | luma=${res.pixelStats.mean} std=${res.pixelStats.std} lit=${res.pixelStats.nonZeroPct}% | ${(res.fileBytes / 1024).toFixed(0)} KB (${ms}ms)${issues.length ? ` -> ${issues.join('; ')}` : ''}`
      );

      shotResults.push({
        id: shot.id,
        filename: shot.filename,
        label: shot.label,
        status: statusTag,
        issues,
        activeMap: res.activeMap,
        mode: res.mode,
        displayYear: res.displayYear,
        activeLens: res.activeLens,
        isTransitioning: res.isTransitioning,
        splitEnabled: res.splitEnabled,
        memoryStats: res.memoryStats,
        pixelStats: res.pixelStats,
        fileBytes: res.fileBytes,
        elapsedMs: ms,
      });
    }

    // 4. Execute 2x 5-Map GPU Memory Leak Audit (geometries & textures)
    console.log('\n[qa] Running 2x 5-map GPU memory leak audit (atlas <-> nyc, dc, western, canaveral)...');
    const leakAudit = await runGpuMemoryLeakAudit(cdp);

    const webglContextLostCount = await cdp.evaluate('window.__QA_WEBGL_CONTEXT_LOST__ || 0');

    console.log(
      `  Baseline (clean atlas): geometries=${leakAudit.baseline.geometries}, textures=${leakAudit.baseline.textures}`
    );
    for (const row of leakAudit.perMapDiff) {
      const dg = row.deltaGeometries >= 0 ? `+${row.deltaGeometries}` : `${row.deltaGeometries}`;
      const dt = row.deltaTextures >= 0 ? `+${row.deltaTextures}` : `${row.deltaTextures}`;
      console.log(
        `  Map ${row.map.padEnd(9)} | Cycle1 -> Cycle2: geometries ${row.c1Geometries} -> ${row.c2Geometries} (${dg}) | textures ${row.c1Textures} -> ${row.c2Textures} (${dt})`
      );
    }
    console.log(
      `  Leak Audit Verdict: ${leakAudit.hasLeak ? 'FAIL (LEAK DETECTED)' : 'PASS (+0 geometries, +0 textures)'} | Base->C1: geom ${leakAudit.deltaBaseToC1.geometries >= 0 ? '+' : ''}${leakAudit.deltaBaseToC1.geometries}, tex ${leakAudit.deltaBaseToC1.textures >= 0 ? '+' : ''}${leakAudit.deltaBaseToC1.textures} | C1->C2: geom ${leakAudit.deltaC1ToC2.geometries >= 0 ? '+' : ''}${leakAudit.deltaC1ToC2.geometries}, tex ${leakAudit.deltaC1ToC2.textures >= 0 ? '+' : ''}${leakAudit.deltaC1ToC2.textures}`
    );

    // Close Chrome cleanly before ffmpeg stitching
    await cleanupAll();

    // 5. Stitch 4 Side-by-Side Comparison Plates (LEFT = Real Photo | RIGHT = Our 3D Render)
    console.log('\n[qa] Stitching 4 side-by-side comparison plates via ffmpeg (960x540 | 960x540 -> 1920x540)...');
    const plateResults = [];

    for (const plate of COMPARISON_PLATES) {
      const renderPath = path.join(opts.outDir, plate.renderFilename);
      const outPath = path.join(opts.outDir, plate.outFilename);
      const realPhotoPath = await resolveBestRealPhoto(opts.photosDir, plate);

      if (!realPhotoPath) {
        console.warn(
          `  [SKIP] ${plate.outFilename.padEnd(18)} | No valid real photo found in ${path.join(opts.photosDir, plate.photoSubdir)}`
        );
        plateResults.push({
          id: plate.id,
          outFilename: plate.outFilename,
          status: 'MISSING_REAL_PHOTO',
          realPhotoPath: null,
          renderPath,
          outPath,
          fileBytes: 0,
        });
        continue;
      }

      if (!fs.existsSync(renderPath)) {
        console.warn(`  [SKIP] ${plate.outFilename.padEnd(18)} | Missing 3D render ${renderPath}`);
        plateResults.push({
          id: plate.id,
          outFilename: plate.outFilename,
          status: 'MISSING_RENDER',
          realPhotoPath,
          renderPath,
          outPath,
          fileBytes: 0,
        });
        continue;
      }

      const fileBytes = await stitchSideBySidePlate(ffmpegBin, realPhotoPath, renderPath, outPath);
      console.log(
        `  [OK]   ${plate.outFilename.padEnd(18)} | LEFT=${path.relative(opts.photosDir, realPhotoPath)} | RIGHT=${plate.renderFilename} | ${(fileBytes / 1024).toFixed(0)} KB`
      );
      plateResults.push({
        id: plate.id,
        outFilename: plate.outFilename,
        label: plate.label,
        status: 'OK',
        realPhotoPath,
        renderPath,
        outPath,
        width: 1920,
        height: 540,
        fileBytes,
      });
    }

    const totalSec = (Date.now() - totalStartMs) / 1000;
    const missingPlates = plateResults.filter((p) => p.status !== 'OK');

    // 6. Write Machine-Readable QA Summary Report
    const reportPath = path.join(opts.outDir, 'qa_report.json');
    const report = {
      timestamp: new Date().toISOString(),
      elapsedSec: Number(totalSec.toFixed(2)),
      viewport: { width: opts.width, height: opts.height },
      gpu: gpuInfo,
      diagnostics: {
        consoleErrorCount: consoleErrors.length,
        consoleWarningCount: consoleWarnings.length,
        pageExceptionCount: pageExceptions.length,
        webglContextLostCount,
        consoleErrors: consoleErrors.slice(0, 50),
        consoleWarnings: consoleWarnings.slice(0, 50),
        pageExceptions: pageExceptions.slice(0, 50),
      },
      screenshots: shotResults,
      gpuMemoryLeakAudit: leakAudit,
      comparisonPlates: plateResults,
    };
    await fsp.writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8');

    console.log('\n========================================================================');
    console.log(' QA & PHOTO-COMPARISON SUMMARY');
    console.log('========================================================================');
    console.log(`  Screenshots:        ${shotResults.length}/${QA_SHOTS.length} captured (${shotFailures.length} warnings)`);
    console.log(`  Comparison plates:  ${plateResults.length - missingPlates.length}/${COMPARISON_PLATES.length} stitched`);
    console.log(`  Console errors:     ${consoleErrors.length}`);
    console.log(`  Console warnings:   ${consoleWarnings.length}`);
    console.log(`  Uncaught errors:    ${pageExceptions.length}`);
    console.log(`  WebGL ctx lost:     ${webglContextLostCount}`);
    console.log(
      `  GPU leak audit:     ${leakAudit.hasLeak ? 'FAIL' : 'PASS'} (C1->C2 geom ${leakAudit.deltaC1ToC2.geometries >= 0 ? '+' : ''}${leakAudit.deltaC1ToC2.geometries}, tex ${leakAudit.deltaC1ToC2.textures >= 0 ? '+' : ''}${leakAudit.deltaC1ToC2.textures})`
    );
    console.log(`  Report JSON:        ${reportPath}`);
    console.log(`  Total wall time:    ${totalSec.toFixed(1)}s`);
    console.log('========================================================================');

    if (pageExceptions.length > 0) {
      throw new Error(`QA finished with ${pageExceptions.length} uncaught page exception(s).`);
    }
    if (opts.strict) {
      const strictFailures = [];
      if (consoleErrors.length > 0) strictFailures.push(`${consoleErrors.length} console error(s)`);
      if (consoleWarnings.length > 0) strictFailures.push(`${consoleWarnings.length} console warning(s)`);
      if (webglContextLostCount > 0) strictFailures.push(`${webglContextLostCount} webglcontextlost event(s)`);
      if (leakAudit.hasLeak) strictFailures.push('GPU memory leak detected');
      if (shotFailures.length > 0) strictFailures.push(`${shotFailures.length} shot sanity warning(s)`);
      if (missingPlates.length > 0) strictFailures.push(`${missingPlates.length} missing comparison plate(s)`);
      if (strictFailures.length > 0) {
        throw new Error(`Strict QA check failed: ${strictFailures.join(', ')}`);
      }
    }
  } finally {
    process.off('SIGINT', handleSignal);
    process.off('SIGTERM', handleSignal);
    await cleanupAll();
  }
}

main().catch((err) => {
  console.error(`[qa-photo-compare] FATAL: ${err?.stack || err}`);
  process.exit(1);
});
