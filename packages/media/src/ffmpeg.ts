import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { AppError } from '@filmo/shared';
import { loadEnv } from '@filmo/config';

/**
 * Thin, safe wrapper around the ffmpeg/ffprobe binaries.
 *
 * Two things matter here:
 *  1. We ALWAYS use `spawn` with an argv array — never a shell string. A
 *     filename can therefore never be interpreted as a command.
 *  2. Binary resolution is explicit: env override -> bundled static build ->
 *     PATH. That means CI works without a system ffmpeg, and production can
 *     point at a distro build.
 */

const require = createRequire(import.meta.url);

let ffmpegPath: string | null = null;
let ffprobePath: string | null = null;

function resolveStatic(moduleName: string): string | undefined {
  try {
    const resolved: unknown = require(moduleName);
    if (typeof resolved === 'string') return resolved;
    if (resolved && typeof resolved === 'object' && 'path' in resolved) {
      const value = (resolved as { path?: unknown }).path;
      if (typeof value === 'string') return value;
    }
    if (resolved && typeof resolved === 'object' && 'default' in resolved) {
      const value = (resolved as { default?: unknown }).default;
      if (typeof value === 'string') return value;
    }
  } catch {
    // Optional dependency is simply not installed — fall through to PATH.
  }
  return undefined;
}

export function getFfmpegPath(): string {
  if (ffmpegPath) return ffmpegPath;
  const env = loadEnv();
  ffmpegPath = env.FFMPEG_PATH ?? resolveStatic('ffmpeg-static') ?? 'ffmpeg';
  return ffmpegPath;
}

export function getFfprobePath(): string {
  if (ffprobePath) return ffprobePath;
  const env = loadEnv();
  ffprobePath = env.FFPROBE_PATH ?? resolveStatic('ffprobe-static') ?? 'ffprobe';
  return ffprobePath;
}

/** Test hook — lets the smoke test point at a fixture binary. */
export function setBinaryPaths(paths: { ffmpeg?: string; ffprobe?: string }): void {
  if (paths.ffmpeg) ffmpegPath = paths.ffmpeg;
  if (paths.ffprobe) ffprobePath = paths.ffprobe;
}

export type RunResult = {
  stdout: string;
  stderr: string;
  durationMs: number;
};

export type RunOptions = {
  timeoutMs?: number;
  /** Called with 0..1 as ffmpeg reports progress, when `totalMs` is known. */
  onProgress?: (ratio: number) => void;
  totalMs?: number;
  signal?: AbortSignal;
};

export async function runFfmpeg(args: string[], options: RunOptions = {}): Promise<RunResult> {
  return run(getFfmpegPath(), ['-hide_banner', '-nostdin', '-y', ...args], options);
}

export async function runFfprobe(args: string[], options: RunOptions = {}): Promise<RunResult> {
  return run(getFfprobePath(), ['-hide_banner', ...args], options);
}

const DEFAULT_TIMEOUT_MS = 15 * 60 * 1000;

function run(binary: string, args: string[], options: RunOptions): Promise<RunResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const startedAt = Date.now();

  return new Promise<RunResult>((resolve, reject) => {
    let child;
    try {
      child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (error) {
      reject(
        new AppError('RENDER_FAILED', `Could not start ${binary}`, {
          cause: error,
          details: { binary },
        }),
      );
      return;
    }

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(
        new AppError('RENDER_FAILED', `${binary} timed out after ${timeoutMs}ms`, {
          retryable: true,
          details: { timeoutMs },
        }),
      );
    }, timeoutMs);

    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill('SIGKILL');
      reject(new AppError('JOB_CANCELLED', 'Media processing cancelled'));
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
      // Cap retained output so a chatty run cannot blow up memory.
      if (stdout.length > 2_000_000) stdout = stdout.slice(-1_000_000);
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString();
      stderr += text;
      if (stderr.length > 2_000_000) stderr = stderr.slice(-1_000_000);
      if (options.onProgress && options.totalMs) {
        const elapsed = parseProgressMs(text);
        if (elapsed !== null) {
          options.onProgress(Math.min(1, elapsed / options.totalMs));
        }
      }
    });

    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      reject(
        new AppError('RENDER_FAILED', `${binary} failed to run: ${error.message}`, {
          cause: error,
          details: { binary },
        }),
      );
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);

      if (code === 0) {
        resolve({ stdout, stderr, durationMs: Date.now() - startedAt });
      } else {
        reject(
          new AppError('RENDER_FAILED', `${binary} exited with code ${code}`, {
            // stderr tail is for operators only — never returned to end users.
            details: { exitCode: code, stderrTail: stderr.slice(-800) },
          }),
        );
      }
    });
  });
}

/** ffmpeg prints `time=00:01:23.45` on stderr; turn that into milliseconds. */
function parseProgressMs(text: string): number | null {
  const match = /time=(\d+):(\d{2}):(\d{2})\.(\d{2})/.exec(text);
  if (!match) return null;
  const [, h = '0', m = '0', s = '0', cs = '0'] = match;
  return (
    Number(h) * 3_600_000 + Number(m) * 60_000 + Number(s) * 1_000 + Number(cs) * 10
  );
}

/** True when ffmpeg and ffprobe are both usable — surfaced by /ready. */
export async function checkFfmpegAvailable(): Promise<{ ffmpeg: boolean; ffprobe: boolean }> {
  const probe = async (fn: () => Promise<RunResult>): Promise<boolean> => {
    try {
      await fn();
      return true;
    } catch {
      return false;
    }
  };

  return {
    ffmpeg: await probe(() => runFfmpeg(['-version'], { timeoutMs: 10_000 })),
    ffprobe: await probe(() => runFfprobe(['-version'], { timeoutMs: 10_000 })),
  };
}
