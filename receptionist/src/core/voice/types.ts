/** Provider-neutral types for phone calls. Only src/voice/<provider>.ts knows a provider's own shapes. */
import type { TranscriptLine } from '@/db/schema';

export const TOOL_NAMES = [
  'list_services', 'find_times', 'book', 'find_my_bookings', 'move_booking', 'cancel_booking',
  'take_message', 'request_callback', 'record_lead',
] as const;
export type ToolName = typeof TOOL_NAMES[number];

export type CallStart = { providerCallId: string; toNumber: string; fromNumber: string | null; startedAt: Date };
export type CallEnd = CallStart & { endedAt: Date; endedReason: string; transcript: TranscriptLine[]; recordingUrl: string | null;
  /** The phone company's own reference, so its record can be deleted. */
  phoneCompanyCallId: string | null;
  /** What the call cost us, in millionths of a dollar. */
  costMicros: number | null;
};
