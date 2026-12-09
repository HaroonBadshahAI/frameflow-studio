import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const PIPER_ROOT = path.join(os.tmpdir(), 'scene-extractor-piper');
const PIPER_BIN = path.join(PIPER_ROOT, 'piper', 'piper');
const PIPER_MODEL = path.join(PIPER_ROOT, 'en_US-lessac-medium.onnx');
const PIPER_CONFIG = path.join(PIPER_ROOT, 'en_US-lessac-medium.onnx.json');

const PIPER_TARBALL_URL =
  'https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_linux_x86_64.tar.gz';
const PIPER_MODEL_URL =
  'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/en_US-lessac-medium.onnx?download=true';
const PIPER_CONFIG_URL =
  'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/en_US-lessac-medium.onnx.json?download=true';

export interface VoiceClipResult {
  wavPath: string;
  durationSec: number;
}

export interface VoiceSynthesisBatchResult {
  available: boolean;
  voiceModelName?: string;
  clips: Array<VoiceClipResult | null>;
}

let piperInitPromise: Promise<boolean> | null = null;

async function downloadFile(url: string, destPath: string): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} downloading ${url}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(destPath, buf);
  } finally {
    clearTimeout(timer);
  }
}

export async function ensurePiperEngine(): Promise<boolean> {
  if (
    fs.existsSync(PIPER_BIN) &&
    fs.existsSync(PIPER_MODEL) &&
    fs.existsSync(PIPER_CONFIG)
  ) {
    return true;
  }

  if (piperInitPromise) {
    return piperInitPromise;
  }

  piperInitPromise = (async () => {
    try {
      fs.mkdirSync(PIPER_ROOT, { recursive: true });

      if (!fs.existsSync(PIPER_BIN)) {
        const tarPath = path.join(PIPER_ROOT, 'piper.tar.gz');
        await downloadFile(PIPER_TARBALL_URL, tarPath);
        await execFileAsync('tar', ['-xzf', tarPath, '-C', PIPER_ROOT], {
          timeout: 30000,
        });
        fs.rmSync(tarPath, { force: true });
      }

      if (!fs.existsSync(PIPER_MODEL)) {
        await downloadFile(PIPER_MODEL_URL, PIPER_MODEL);
      }
      if (!fs.existsSync(PIPER_CONFIG)) {
        await downloadFile(PIPER_CONFIG_URL, PIPER_CONFIG);
      }

      return (
        fs.existsSync(PIPER_BIN) &&
        fs.existsSync(PIPER_MODEL) &&
        fs.existsSync(PIPER_CONFIG)
      );
    } catch {
      return false;
    } finally {
      piperInitPromise = null;
    }
  })();

  return piperInitPromise;
}

async function probeAudioDuration(wavPath: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        wavPath,
      ],
      { timeout: 10000 }
    );
    const val = Number.parseFloat(stdout.trim());
    return Number.isFinite(val) && val > 0 ? val : 0;
  } catch {
    return 0;
  }
}

export async function synthesizeVoiceOvers(
  texts: string[],
  outDir: string
): Promise<VoiceSynthesisBatchResult> {
  if (texts.length === 0) {
    return { available: false, clips: [] };
  }

  const ready = await ensurePiperEngine();
  if (!ready) {
    return { available: false, clips: texts.map(() => null) };
  }

  fs.mkdirSync(outDir, { recursive: true });

  const sanitizedLines = texts.map((t) =>
    t
      .replace(/[\r\n]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 260) || 'Next interface step.'
  );

  const jsonPayload =
    sanitizedLines.map((text) => JSON.stringify({ text })).join('\n') + '\n';

  try {
    const generatedPaths = await new Promise<string[]>((resolve, reject) => {
      const child = spawn(
        PIPER_BIN,
        [
          '--model',
          PIPER_MODEL,
          '--length_scale',
          '0.95',
          '--sentence_silence',
          '0.18',
          '--json-input',
          '--output_dir',
          outDir,
        ],
        { shell: false }
      );

      let stdout = '';
      let stderr = '';

      const timeout = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // Ignore
        }
        reject(new Error('Voice synthesis timed out'));
      }, 45000);

      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString();
      });
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      child.on('error', (err) => {
        clearTimeout(timeout);
        reject(err);
      });
      child.on('close', (code) => {
        clearTimeout(timeout);
        if (code !== 0) {
          reject(new Error(stderr || `Piper exited with code ${code}`));
          return;
        }
        const paths = stdout
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line.endsWith('.wav') && fs.existsSync(line));
        resolve(paths);
      });

      child.stdin.write(jsonPayload);
      child.stdin.end();
    });

    if (generatedPaths.length !== sanitizedLines.length) {
      return { available: false, clips: texts.map(() => null) };
    }

    const clips: Array<VoiceClipResult | null> = [];
    for (let i = 0; i < generatedPaths.length; i++) {
      const srcPath = generatedPaths[i];
      const stablePath = path.join(outDir, `voice_${String(i + 1).padStart(3, '0')}.wav`);
      if (srcPath !== stablePath) {
        fs.renameSync(srcPath, stablePath);
      }
      const durationSec = await probeAudioDuration(stablePath);
      clips.push(durationSec > 0.1 ? { wavPath: stablePath, durationSec } : null);
    }

    const anyValid = clips.some(Boolean);
    return {
      available: anyValid,
      voiceModelName: anyValid ? 'Piper Neural (en_US-lessac)' : undefined,
      clips,
    };
  } catch {
    return { available: false, clips: texts.map(() => null) };
  }
}
