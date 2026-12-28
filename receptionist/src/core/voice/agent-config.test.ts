import { afterEach, describe, it, expect, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '@/test/db';
import { seedSalon } from '@/test/fixtures';
import { businesses, services } from '@/db/schema';
import { getSettings } from '../settings';
import { buildSystemPrompt, buildAssistant, toolDefinitions, TOOL_NAMES } from './agent-config';

const now = new Date('2027-01-04T09:30:00Z');

async function setup() {
  const db = await createTestDb();
  const s = await seedSalon(db);
  await db.update(businesses).set({
    faqs: [{ question: 'Is there parking?', answer: 'Yes, free parking behind the salon.' }],
    callerQuestions: [{ id: 'q1', label: 'Allergies', question: 'Do you have any allergies?', required: false, serviceIds: [s.cut.id] }],
  }).where(eq(businesses.id, s.biz.id));
  return { db, s };
}

afterEach(() => vi.unstubAllEnvs());

describe('what the phone service is asked for', () => {
  const opts = { serverUrl: 'https://x.test', secret: 'sh', model: 'm' };
  it('a recording, a time limit, British hearing and a way to hang up', async () => {
    const { db, s } = await setup();
    const a = buildAssistant(await getSettings(db, s.biz.id), now, opts);
    expect(a.artifactPlan).toMatchObject({ recordingEnabled: true, recordingFormat: 'mp3', pcapEnabled: false });
    expect(a.model.tools.at(-1)).toEqual({ type: 'endCall' });
    expect(a).not.toHaveProperty('recordingEnabled');
    expect(a).not.toHaveProperty('endCallFunctionEnabled');
    expect(a.maxDurationSeconds).toBe(900);
    expect(a.transcriber).toEqual({ provider: 'deepgram', model: 'nova-3', language: 'en-GB' });
    expect(a.analysisPlan).toEqual({ summaryPlan: { enabled: false }, successEvaluationPlan: { enabled: false } });
  });
  it('its own log of the call, only while practising', async () => {
    const { db, s } = await setup();
    await db.update(businesses).set({ stage: 'practice' });
    expect(buildAssistant(await getSettings(db, s.biz.id), now, opts).artifactPlan.loggingEnabled).toBe(true);
    await db.update(businesses).set({ stage: 'live' });
    expect(buildAssistant(await getSettings(db, s.biz.id), now, opts).artifactPlan.loggingEnabled).toBe(false);
  });
  it('the voice chosen for the business, or the standard one, which must be set for real calls', async () => {
    const { db, s } = await setup();
    const voice = async () => buildAssistant(await getSettings(db, s.biz.id), now, opts).voice.voiceId;
    expect(await voice()).toBe('british-female-warm');
    vi.stubEnv('MESSAGING_MODE', 'live');
    await expect(voice()).rejects.toThrow('DEFAULT_VOICE_ID is not set');
    vi.stubEnv('DEFAULT_VOICE_ID', 'v9');
    expect(await voice()).toBe('v9');
    await db.update(businesses).set({ voiceId: 'own' });
    expect(await voice()).toBe('own');
  });
});

describe('agent instructions', () => {
  it('include the business facts and every fixed rule', async () => {
    const { db, s } = await setup();
    const p = buildSystemPrompt(await getSettings(db, s.biz.id), now);
    expect(p).toContain(s.biz.name);
    expect(p).toContain('Sophie');
    expect(p).toContain('Cut & colour');
    expect(p).toContain('£85');
    expect(p).toContain('Yes, free parking behind the salon.');
    expect(p).toContain('Do you have any allergies?');
    const rules = p.split('\n').filter((l) => l.startsWith('RULE:')).join('\n');
    for (const word of ['999', '111', 'human', 'medical', 'find_times', 'goodbye']) expect(rules).toContain(word);
  });

  it('leave out hidden services', async () => {
    const { db, s } = await setup();
    await db.update(services).set({ active: false }).where(eq(services.id, s.trim.id));
    expect(buildSystemPrompt(await getSettings(db, s.biz.id), now)).not.toContain('Beard trim');
  });

  it('greet callers with the standard greeting unless the business set its own', async () => {
    const { db, s } = await setup();
    const opts = { serverUrl: 'https://x.test/api/voice/vapi', secret: 'sh', model: 'claude-sonnet-5' };
    const a = buildAssistant(await getSettings(db, s.biz.id), now, opts);
    expect(a.firstMessage).toBe(`Hi, thanks for calling ${s.biz.name}, this is Sophie. Just so you know, calls are recorded. How can I help?`);
    expect(a.server.headers['x-vapi-secret']).toBe('sh');
    expect(a.model.model).toBe('claude-sonnet-5');
    await db.update(businesses).set({ greeting: 'Hello, Salon here.' }).where(eq(businesses.id, s.biz.id));
    expect(buildAssistant(await getSettings(db, s.biz.id), now, opts).firstMessage).toBe('Hello, Salon here. Just so you know, calls are recorded.');
    await db.update(businesses).set({ greeting: 'Hello, this call is recorded for training.' }).where(eq(businesses.id, s.biz.id));
    expect(buildAssistant(await getSettings(db, s.biz.id), now, opts).firstMessage).toBe('Hello, this call is recorded for training.');
    await db.update(businesses).set({ greeting: 'Thanks for calling Vinyl Records.' }).where(eq(businesses.id, s.biz.id));
    expect(buildAssistant(await getSettings(db, s.biz.id), now, opts).firstMessage).toBe('Thanks for calling Vinyl Records. Just so you know, calls are recorded.');
  });

  it('offer a closed list of tools', () => {
    const tools = toolDefinitions();
    expect(tools.map((t) => t.name)).toEqual([...TOOL_NAMES]);
    for (const t of tools) expect((t.parameters as { additionalProperties: boolean }).additionalProperties).toBe(false);
  });

  it('ringing someone back: says so, still mentions recording, and keeps the earlier call private', async () => {
    const { db, s } = await setup();
    await db.update(businesses).set({ greeting: 'Hello, Salon here.' }).where(eq(businesses.id, s.biz.id));
    const opts = { serverUrl: 'https://x.test', secret: 'sh', model: 'm' };
    const st = await getSettings(db, s.biz.id);
    const soon = buildAssistant(st, now, { ...opts, callBack: 'just-now' });
    expect(soon.firstMessage).toBe(`Hi, this is Sophie from ${s.biz.name}. We got cut off a moment ago, so I'm ringing you back. Just so you know, calls are recorded. How can I help?`);
    expect(buildAssistant(st, now, { ...opts, callBack: 'earlier' }).firstMessage)
      .toBe(`Hi, this is Sophie from ${s.biz.name}. You rang us earlier, so I'm ringing you back. Just so you know, calls are recorded. How can I help?`);
    const prompt = soon.model.messages[0].content;
    expect(prompt).toContain('RULE: You are ringing this person back because they rang earlier and hung up. Do not say what the earlier call was about unless they do: someone else may have answered.');
    expect(prompt).toContain('RULE: If you reach voicemail, hang up without leaving a message.');
    expect(buildAssistant(st, now, opts).model.messages[0].content).not.toContain('voicemail');
  });
});
