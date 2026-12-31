import { need, type Env } from './env';
import { CloudRecordingStore } from './voice/cloud-store';
import { LocalRecordingStore, recordingsDir, type RecordingStore } from './voice/recordings';

/** Where recordings are kept: in the cloud once that is set up, otherwise in a folder on this computer. */
export function getStore(env: Env = process.env): RecordingStore {
  // The host's own disk is wiped without warning, so there it must be the cloud.
  if (env.SUPABASE_URL || env.VERCEL) {
    return new CloudRecordingStore({ url: need(env, 'SUPABASE_URL'), key: need(env, 'SUPABASE_SERVICE_KEY'), bucket: need(env, 'RECORDINGS_BUCKET') });
  }
  return new LocalRecordingStore(recordingsDir());
}
