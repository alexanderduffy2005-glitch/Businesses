/** The words of a business's public privacy page. Built from its settings, so it always says what the app really does. */
import type { Business } from '@/db/schema';
import { displayPhone } from '../phone';

export type NoticeSection = { heading: string; paragraphs: string[] };

/** Only public facts go in: never the owner's own mobile or email, which are for job sheets. */
export function privacyNotice(b: Business, companyName: string, mayRingBack: boolean): NoticeSection[] {
  const phone = b.phoneNumber ? displayPhone(b.phoneNumber) : null;
  const ask = b.privacyContact ? `Contact us at ${b.privacyContact}.` : phone ? `Please ring ${phone} and leave a message.` : 'Ask any member of the team.';
  const helper = companyName.trim() ? `${companyName.trim()}, which runs the phone service for us` : 'a company that runs the phone service for us';
  return [
    { heading: 'Who is responsible', paragraphs: [
      `${b.name} is responsible for the information described here. ${ask}`,
      `We use ${helper}, and it uses other companies to connect calls, send messages, store data and write up calls. They may use your information only to do that work for us.`,
    ] },
    { heading: 'What happens when you call', paragraphs: [
      `Calls to ${b.name} may be answered by an AI assistant. It can answer questions, book, move or cancel an appointment, and take a message.`,
      'Calls are recorded and written down, and the AI writes a short summary for us. You are told at the start of the call that it is recorded. If you would rather not be recorded, hang up and contact us another way.',
      ...(mayRingBack && b.callBackHangUps ? ['If you hang up before getting help, we may ring you back once.'] : []),
    ] },
    { heading: 'What we keep and why', paragraphs: [
      `We keep your name, phone number${b.requiresAddress ? ', address' : ''} and email address if you give them, your bookings, your answers to our questions, and the recording, written copy and summary of your calls.`,
      'We use them to arrange what you asked for, to send you confirmations and reminders, and to put things right if there is a mistake. We do not sell them or use them for advertising.',
      ...(b.handlesHealth ? ['You may tell us about your health when you call. We use that only to arrange and give your care, and only the people who need it can see it. Please share only what is needed to book, and tell us the rest when you see us.'] : []),
    ] },
    { heading: 'How long we keep it', paragraphs: [
      `Recordings are deleted after ${b.recordingDays} days.`,
      'If you book with us, we keep your details, bookings and the written notes of your calls until you ask us to delete them or we no longer need them.',
      'If you call but never book, the notes of your call, your name and your number are deleted after 12 months.',
      'The wording of texts and emails we send you is deleted after 90 days.',
    ] },
    { heading: 'Your rights', paragraphs: [
      `You can ask for a copy of what we hold about you, ask us to correct it or delete it, or object to how we use it. ${ask}`,
      'It is free, and we will answer within one month. We may need to check who you are first. If we have to keep something, for example for tax, we will tell you.',
    ] },
    { heading: 'How to complain', paragraphs: [
      `If you are unhappy with how we have handled your information, tell us. ${ask} We will reply within 30 days to say we have your complaint, look into it, and tell you the outcome.`,
      'You can also contact the Information Commissioner’s Office at ico.org.uk/make-a-complaint or on 0303 123 1113.',
    ] },
  ];
}
