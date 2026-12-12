const CHUNK_SIZE_BYTES = 2 * 1024 * 1024;

export interface ChunkedUploadProgress {
  fileIndex: number;
  totalFiles: number;
  filename: string;
  progress: number; // 0-100
  message: string;
}

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  const text = await res.text().catch(() => '');
  try {
    const parsed = JSON.parse(text) as { error?: string | { message?: string } };
    if (typeof parsed.error === 'string' && parsed.error) {
      return parsed.error;
    }
    if (parsed.error && typeof parsed.error === 'object' && parsed.error.message) {
      return parsed.error.message;
    }
  } catch {
    if (res.status === 413) {
      return 'File upload exceeded single-request limit.';
    }
  }
  return fallback;
}

export function shouldUseChunkedBatch(files: File[]): boolean {
  if (files.some((f) => f.size > CHUNK_SIZE_BYTES)) return true;
  const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
  return totalBytes > 3.5 * 1024 * 1024;
}

export async function uploadSingleFileInChunks(
  file: File,
  fileIndex: number,
  totalFiles: number,
  signal: AbortSignal,
  onProgress?: (info: ChunkedUploadProgress) => void
): Promise<string> {
  const initRes = await fetch('/api/extract/upload/init', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: file.name, totalSize: file.size }),
    signal,
  });

  if (!initRes.ok) {
    throw new Error(
      await readErrorMessage(initRes, `Could not start upload for "${file.name}".`)
    );
  }

  const { uploadId } = (await initRes.json()) as { uploadId?: string };
  if (!uploadId) {
    throw new Error(`Missing upload session ID for "${file.name}".`);
  }

  const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE_BYTES));

  for (let index = 0; index < totalChunks; index++) {
    const start = index * CHUNK_SIZE_BYTES;
    const end = Math.min(file.size, start + CHUNK_SIZE_BYTES);
    const slice = file.slice(start, end);

    const chunkRes = await fetch(`/api/extract/upload/${uploadId}/chunk?index=${index}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: slice,
      signal,
    });

    if (!chunkRes.ok) {
      throw new Error(
        await readErrorMessage(
          chunkRes,
          `Upload interrupted on "${file.name}" (part ${index + 1}/${totalChunks}).`
        )
      );
    }

    const fileFraction = (index + 1) / totalChunks;
    const overallPct = Math.round(((fileIndex + fileFraction) / totalFiles) * 100);
    onProgress?.({
      fileIndex,
      totalFiles,
      filename: file.name,
      progress: overallPct,
      message: `Uploading "${file.name}" (${index + 1}/${totalChunks})…`,
    });
  }

  return uploadId;
}

export async function startBatchMediaJob(params: {
  files: File[];
  directEndpoint: string;
  chunkedEndpoint: string;
  extraFields: Record<string, string>;
  signal: AbortSignal;
  onProgress?: (info: ChunkedUploadProgress) => void;
}): Promise<string> {
  const { files, directEndpoint, chunkedEndpoint, extraFields, signal, onProgress } = params;

  if (!shouldUseChunkedBatch(files)) {
    const formData = new FormData();
    for (const [key, val] of Object.entries(extraFields)) {
      formData.append(key, val);
    }
    for (const file of files) {
      formData.append('files', file);
    }

    onProgress?.({
      fileIndex: 0,
      totalFiles: files.length,
      filename: files[0]?.name || 'media',
      progress: 50,
      message: `Uploading ${files.length} file${files.length === 1 ? '' : 's'}…`,
    });

    const res = await fetch(directEndpoint, {
      method: 'POST',
      body: formData,
      signal,
    });

    if (!res.ok) {
      throw new Error(await readErrorMessage(res, 'Could not start processing job.'));
    }
    const data = (await res.json()) as { jobId?: string };
    if (!data.jobId) {
      throw new Error('Server did not return a valid job ID.');
    }
    return data.jobId;
  }

  const uploadIds: string[] = [];
  for (let i = 0; i < files.length; i++) {
    const id = await uploadSingleFileInChunks(files[i], i, files.length, signal, onProgress);
    uploadIds.push(id);
  }

  const startRes = await fetch(chunkedEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      uploadIds,
      ...extraFields,
    }),
    signal,
  });

  if (!startRes.ok) {
    throw new Error(await readErrorMessage(startRes, 'Could not queue uploaded files.'));
  }

  const payload = (await startRes.json()) as { jobId?: string };
  if (!payload.jobId) {
    throw new Error('Server did not return a valid job ID.');
  }
  return payload.jobId;
}
