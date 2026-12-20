/** Provider-neutral types for phone calls. Only src/voice/<provider>.ts knows a provider's own shapes. */
import type { TranscriptLine } from '@/db/schema';

export const TOOL_NAMES = [
  'list_services', 'find_times', 'book', 'find_my_bookings', 'move_booking', 'cancel_booking',
  'take_message', 'request_callback', 'record_lead',
] as const;
export type ToolName = typeof TOOL_NAMES[number];

/** The voice used when a business has none set. Confirmed at go-live from the provider's British voices. */
export const DEFAULT_VOICE_ID = 'british-female-warm';

export type CallStart = { providerCallId: string; toNumber: string; fromNumber: string | null; startedAt: Date };
export type CallEnd = CallStart & { endedAt: Date; endedReason: string; transcript: TranscriptLine[]; recordingUrl: string | null };
