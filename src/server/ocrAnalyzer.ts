import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createWorker, type Worker } from 'tesseract.js';

export interface SceneOcrSummary {
  rawText: string;
  headline?: string;
}

const TESS_CACHE_DIR = path.join(os.tmpdir(), 'scene-extractor-tessdata');

let sharedWorkerPromise: Promise<Worker> | null = null;

async function getOcrWorker(): Promise<Worker> {
  if (!sharedWorkerPromise) {
    fs.mkdirSync(TESS_CACHE_DIR, { recursive: true });
    sharedWorkerPromise = createWorker('eng', 1, {
      cachePath: TESS_CACHE_DIR,
    }).catch((err) => {
      sharedWorkerPromise = null;
      throw err;
    });
  }
  return sharedWorkerPromise;
}

export async function analyzeScenesOcr(
  imagePaths: string[],
  onProgress?: (completed: number, total: number) => void
): Promise<SceneOcrSummary[]> {
  if (imagePaths.length === 0) return [];

  let worker: Worker;
  try {
    worker = await getOcrWorker();
  } catch {
    return imagePaths.map(() => ({ rawText: '' }));
  }

  const results: SceneOcrSummary[] = [];

  for (let i = 0; i < imagePaths.length; i++) {
    const imgPath = imagePaths[i];
    if (!fs.existsSync(imgPath)) {
      results.push({ rawText: '' });
      continue;
    }

    try {
      const { data } = await worker.recognize(imgPath);
      const rawText = data.text ?? '';

      // Identify clearest short headline line from high-confidence lines
      let headline: string | undefined;
      const lines = rawText
        .split(/\r?\n/)
        .map((l) => l.replace(/[^\w\s./:-]/g, ' ').replace(/\s+/g, ' ').trim())
        .filter((l) => l.length >= 5 && l.length <= 42 && /[a-zA-Z]{3,}/.test(l));

      if (lines.length > 0) {
        headline = lines[0];
      }

      results.push({ rawText, headline });
    } catch {
      results.push({ rawText: '' });
    }

    onProgress?.(i + 1, imagePaths.length);
  }

  return results;
}
