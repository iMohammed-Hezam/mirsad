// PERF-01 limits apply to the serialized PostgREST URL, including its origin and cursor.
export const MAX_READ_URL_BYTES = 4000;
const MAX_BATCH_IDS = 96;
const encoder = new TextEncoder();

export function fitsReadUrl(url: URL): boolean {
  return encoder.encode(url.href).length <= MAX_READ_URL_BYTES;
}

export function boundedIdBatches(
  ids: readonly string[], urlFor: (ids: string[]) => URL,
  tooLong = () => new Error("تجاوز رابط القراءة الحد المسموح."),
): string[][] {
  const batches: string[][] = [];
  let batch: string[] = [];
  for (const id of new Set(ids)) {
    const next = [...batch, id];
    if (next.length <= MAX_BATCH_IDS && fitsReadUrl(urlFor(next))) {
      batch = next;
      continue;
    }
    if (!batch.length || !fitsReadUrl(urlFor([id]))) throw tooLong();
    batches.push(batch);
    batch = [id];
  }
  if (batch.length) batches.push(batch);
  return batches;
}

// Each load owns its queue. A failed page stops queued reads and the caller
// publishes only after every participating collection completes.
export function createReadQueue(controller = new AbortController()) {
  let active = 0;
  const waiting: Array<() => void> = [];
  return async function read<T>(work: () => PromiseLike<T> | T): Promise<T> {
    if (active === 2) await new Promise<void>(resolve => waiting.push(resolve));
    else active++;
    try {
      controller.signal.throwIfAborted();
      return await work();
    } catch (error) {
      controller.abort(error);
      throw error;
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}
