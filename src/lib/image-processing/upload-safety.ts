export class UploadTooLargeError extends Error {}
export class UploadValidationError extends Error {}
export class UploadTimeoutError extends Error {}

export const MAX_AUDIO_BYTES = 15 * 1024 * 1024;
const MULTIPART_OVERHEAD_BYTES = 64 * 1024;
const MAX_NODE_UPLOADS = 6;
const MAX_NODE_UPLOADS_PER_USER = 2;
const MAX_NODE_TRANSFORMS = 2;
/** Generous for a slow phone, but a stalled body cannot hold a slot for long. */
const BODY_TIMEOUT = { idleMs: 15_000, totalMs: 120_000 };

let activeNodeUploads = 0;
const activeUploadsByUser = new Map<string, number>();
let activeNodeTransforms = 0;
const waitingTransforms: (() => void)[] = [];

/** Cap request buffering on small Node instances, overall and per account. */
export function tryAcquireNodeUploadSlot(userId: string): (() => void) | null {
  const own = activeUploadsByUser.get(userId) ?? 0;
  if (activeNodeUploads >= MAX_NODE_UPLOADS || own >= MAX_NODE_UPLOADS_PER_USER)
    return null;
  activeNodeUploads++;
  activeUploadsByUser.set(userId, own + 1);
  return () => {
    activeNodeUploads--;
    const left = (activeUploadsByUser.get(userId) ?? 1) - 1;
    if (left > 0) activeUploadsByUser.set(userId, left);
    else activeUploadsByUser.delete(userId);
  };
}

/** Queue CPU-heavy work. The upload slots above bound how many can wait. */
export async function withNodeTransformSlot<T>(
  work: () => Promise<T>,
): Promise<T> {
  if (activeNodeTransforms < MAX_NODE_TRANSFORMS) activeNodeTransforms++;
  // The finishing transform hands its slot over, so the count is unchanged.
  else await new Promise<void>((resolve) => waitingTransforms.push(resolve));
  try {
    return await work();
  } finally {
    const next = waitingTransforms.shift();
    if (next) next();
    else activeNodeTransforms--;
  }
}

/**
 * Reject on Content-Length when available, and stop reading at the bounded cap
 * otherwise. A body that stalls or takes too long is dropped.
 */
export async function boundedFormData(
  req: Request,
  { idleMs, totalMs } = BODY_TIMEOUT,
): Promise<FormData> {
  if (
    !req.headers
      .get("content-type")
      ?.toLowerCase()
      .startsWith("multipart/form-data;")
  ) {
    throw new UploadValidationError("Form upload tidak valid.");
  }
  const maxBytes = MAX_AUDIO_BYTES + MULTIPART_OVERHEAD_BYTES;
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes)
    throw new UploadTooLargeError();
  if (!req.body) throw new UploadValidationError("Form upload tidak valid.");
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  const deadline = Date.now() + totalMs;
  let total = 0;
  let finished = false;
  try {
    while (true) {
      const { value, done } = await readBefore(
        reader,
        Math.min(idleMs, deadline - Date.now()),
      );
      if (done) {
        finished = true;
        break;
      }
      total += value.byteLength;
      if (total > maxBytes) throw new UploadTooLargeError();
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
    // Not awaited: cancelling a stalled connection may itself never settle.
    if (!finished) void req.body.cancel().catch(() => {});
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  chunks.length = 0;
  try {
    return await new Response(bytes, {
      headers: { "content-type": req.headers.get("content-type")! },
    }).formData();
  } catch {
    throw new UploadValidationError("Form upload tidak valid.");
  }
}

async function readBefore(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  waitMs: number,
) {
  if (waitMs <= 0) throw new UploadTimeoutError();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new UploadTimeoutError()), waitMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Keep accepted audio types small and tie the stored MIME/extension to bytes. */
export function detectAudio(
  bytes: ArrayBuffer,
): { mime: string; ext: string } | null {
  const data = new Uint8Array(bytes);
  const ascii = (offset: number, text: string) =>
    text.split("").every((char, i) => data[offset + i] === char.charCodeAt(0));
  if (ascii(0, "ID3") || (data[0] === 0xff && (data[1] & 0xe0) === 0xe0)) {
    return { mime: "audio/mpeg", ext: "mp3" };
  }
  if (ascii(0, "OggS")) return { mime: "audio/ogg", ext: "ogg" };
  if (ascii(0, "RIFF") && ascii(8, "WAVE"))
    return { mime: "audio/wav", ext: "wav" };
  if (ascii(0, "fLaC")) return { mime: "audio/flac", ext: "flac" };
  if (
    ascii(4, "ftyp") &&
    ["M4A ", "M4B ", "isom", "mp41", "mp42"].some((brand) => ascii(8, brand))
  )
    return { mime: "audio/mp4", ext: "m4a" };
  if (
    data[0] === 0x1a &&
    data[1] === 0x45 &&
    data[2] === 0xdf &&
    data[3] === 0xa3
  ) {
    return { mime: "audio/webm", ext: "webm" };
  }
  if (data[0] === 0xff && (data[1] & 0xf6) === 0xf0) {
    return { mime: "audio/aac", ext: "aac" };
  }
  return null;
}

export function audioMimeMatches(declared: string, detected: string): boolean {
  const aliases: Record<string, string[]> = {
    "audio/mpeg": ["audio/mpeg", "audio/mp3", "audio/x-mpeg"],
    "audio/wav": ["audio/wav", "audio/x-wav", "audio/wave"],
    "audio/flac": ["audio/flac", "audio/x-flac"],
    "audio/mp4": ["audio/mp4", "audio/x-m4a"],
  };
  return (aliases[detected] ?? [detected]).includes(declared);
}

export async function fetchTrustedImageSource(
  url: string,
  maxBytes: number,
): Promise<ArrayBuffer> {
  const response = await fetch(url, {
    redirect: "manual",
    signal: AbortSignal.timeout(8000),
    headers: { accept: "image/*" },
  });
  if (!response.ok || response.status >= 300)
    throw new UploadValidationError("Sumber gambar tidak valid.");
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel();
    throw new UploadTooLargeError();
  }
  if (!response.body)
    throw new UploadValidationError("Sumber gambar tidak valid.");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) throw new UploadTooLargeError();
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
    if (total > maxBytes) await response.body.cancel().catch(() => {});
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes.buffer;
}
