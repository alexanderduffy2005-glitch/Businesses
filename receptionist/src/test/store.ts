import type { RecordingStore } from '@/core/voice/recordings';

/** A recording store in memory. Pass `over` to watch or break part of it. */
export function fakeStore(over: Partial<RecordingStore> = {}, files = new Map<string, Uint8Array>()): RecordingStore {
  return {
    put: async (k, d) => { files.set(k, d); },
    get: async (k) => files.get(k) ?? null,
    delete: async (k) => { files.delete(k); },
    list: async (prefix) => [...files.keys()].filter((k) => k.startsWith(prefix)).sort(),
    link: async () => null,
    ...over,
  };
}
