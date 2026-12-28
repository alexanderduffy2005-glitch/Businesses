# Plan 5: Going Live — Design

**Status:** approved by the founder on 28 December 2026.
**Builds on:** `2026-12-18-ai-receptionist-design.md` and Plans 1–4.

"Decided" means the founder said so. "My call" means the builder chose it and the founder can change it. "To check" means a supplier has to confirm it, and says what depends on the answer.

## 1. What this is for

Until now everything has been pretend: simulated calls, a test outbox, pretend payments. This plan makes it real, in three stages, so that a mistake is met first by the founder and friends, then by one friendly business, and only then by paying customers. *(Decided.)*

The founder is a **sole trader** and is not technical. *(Decided.)* So: as little to look after as possible, and every step that only the founder can do is written out in plain words.

## 2. Goals

1. A real UK number that the founder and friends can ring, answered by the agent.
2. One real business taking real callers, with the founder able to see problems before the business does.
3. Real card payments, once that business is happy.
4. Data encrypted and backed up, with a restore that has actually been tried.
5. When we delete something, the copies we can reach at other companies go too.
6. The founder knows within minutes if the app stops working.
7. A true figure for what a minute of calls costs, before any price is set.

**Must not happen**
- A real person texted, emailed, rung or charged by a business that is still practising.
- A caller hearing silence because our app is down.
- Practice data mixed with a real business's data.
- Saying data "stays in the UK" when part of it doesn't (section 8).
- Keys or passwords in the chat, the code or the logs.

**Not in this plan**
- Different layouts and caller lines for each sector. These wait for a chosen business.
- Letting businesses sign themselves up.
- Buying numbers or setting up the phone service from inside the app. The founder does it by hand, with a guide.
- Moving to a limited company.

## 3. Approaches

| | Good | Bad |
|---|---|---|
| **A. Vercel for the app, Supabase for data and recordings** *(chosen by the founder)* | Least upkeep. Both offer London. Encryption and daily database backups are included | Two accounts. Small changes to the app |
| B. Fly.io for everything | One account | Daily disk copies are kept in the US. It is reorganising its locations in early 2027 |
| C. Amazon London for everything | Most control | Easy to set up wrongly, and needs a technical person |

Going live all at once was also ruled out: calls, messages and payments would all be new on the same day, so a fault would be hard to place and real customers would meet it first.

### Who does what

| Job | Company | Where | Rough cost |
|---|---|---|---|
| Runs the app | Vercel, Pro plan | London | $20 a month |
| Database and recordings | Supabase, Pro plan | London | $25 a month |
| Runs the calls | Vapi, European version | Frankfurt | 5 cents a minute, plus the voice and AI |
| Phone numbers and texts | Twilio, Ireland where available | Ireland | $1–4 a number a month; about 6 cents a text |
| Emails | Amazon SES | London | about 10 cents per 1,000 |
| Writes job sheets, and the agent's thinking | Anthropic | Not guaranteed to be UK or EU | A small part of each call |
| Card payments (stage 3) | Stripe | — | 1.5% + 20p a UK card payment, plus about 0.7% for monthly billing |
| Watches that the app is up | An uptime checker | — | Free or a few pounds |

Prices were looked up in December 2026, some from older pages. Check each before signing up.

## 4. The three stages

Every business is either **Practice** or **Live**. New businesses start in Practice. Only the founder can change it. *(My call: a switch for each business, so the practice line keeps working after a real business goes live.)*

| | Practice | Live |
|---|---|---|
| Who can ring | Only numbers on the approved list. Anyone else hears a short, polite message | Anyone |
| Texts, emails and call-backs | Only to the approved list. The rest go to the Test outbox, marked "Practice: not sent" | Sent |

The **approved list** is one list of names, mobiles and emails that the founder keeps in the app. Hidden numbers are not on it, so they are refused on a practice line.

Pressing **Go live** shows what is left on the "Ready to go live" list and asks for a yes. As before, it reminds and does not stop.

Payments have their own switch, for the whole app: pretend until stage 3. A business with no plan is never charged.

### Stage 1: practice line
The app is online with one real number. **Finished when:**
- at least 20 practice calls have been made from a script: book, move, cancel, message, quote, call-back request, hang-up, emergency, "are you a robot?", a noisy room, different accents, a hidden number;
- the last 10 had no wrong booking and no invented fact;
- the agent answers within about 3 seconds of the call connecting;
- the cost per minute is known;
- a backup has been restored, and the "app is down" drill has worked.

### Stage 2: first business
They keep their own number and forward missed calls to ours. *(Decided.)* To stop, they turn forwarding off, and nothing else has to change.

The founder reads every job sheet for two weeks. **Finished when** those two weeks have passed with no wrong booking left unfixed, and the business wants to carry on.

**The first business should not be a clinic** *(my call)*, because health information needs more paperwork and firmer answers from the suppliers (section 8).

### Stage 3: real payments
First, everything is tried in Stripe's own practice mode. Then the founder pays a real bill with their own card and refunds it. Then the first business gets its payment link.

## 5. Phone calls

- **Greeting, recording notice and honesty rules** stay as they are.
- **Voice:** the founder picks from three or four British voices by listening. That becomes the standard voice.
- **Forwarded calls:** some phone networks pass on the business's number in place of the caller's. That would make every caller look like one client. So each business's usual number is saved, and a call showing that number is treated as a hidden number: the agent asks for one. The go-live list gains "Test call shows the caller's own number".
- **If our app doesn't answer:** the caller hears an apology and is asked to ring back later, or goes to a spare number if the business has given one. The spare number must not be the one that forwards to us, or the call would go round in a circle.
- **Longest call:** 15 minutes. The agent wraps up first. *(My call.)* This limits the damage from a stuck or malicious call.
- **What calls cost:** the phone service's cost for each call is saved. The founder sees cost and average per minute for each business. Owners don't.
- **Ringing people back** is connected and can be tried in Practice. For Live businesses it is locked for the whole app until the founder records the date a solicitor agreed. Until then, a hang-up that would have been rung back goes to the owner's inbox as "please ring them back", and no message promises that we will ring.

## 6. Texts and emails

- **Texts** show the business's name as the sender (up to 11 letters or numbers, set for each business). People can't reply to a name, so texts give the number to ring.
- **Emails** come from the founder's own domain, in the business's name. Replies go to the business.
- **Did it arrive?** Today "sent" means the company accepted it. We will also listen for the later news. A text or email that didn't arrive is marked failed, and the business is asked to ring, as already happens for other failures.
- An address that bounces or complains is not emailed again.

## 7. Safety

**Signing in**
- The founder must use a password and a code from a phone app, with ten one-use backup codes. Owners and staff can switch the same thing on. *(My call: required for the founder, whose login opens every business.)*
- "Forgotten password" by email, with a link that works once, for one hour. It never says whether an address has an account.
- Removing someone's login or changing their role takes effect at once. Today it can take 14 days.
- The limit on wrong passwords is kept in the database, because the online app runs as several copies that don't share memory.

**Data**
- The database and files are encrypted by Supabase, and connections to them are encrypted and checked.
- Supabase can offer a public way into the database. It is switched off, and a test proves an outsider gets nothing.
- Recordings are private. The app checks who is asking, writes it in the access record, then gives a link that works for 60 seconds.
- Logs must not contain names, numbers, transcripts or message wording. Today a database error can include them.
- Recordings are fetched only from the phone service's own addresses.

**Money**
- Spending limits or alerts are set at every company that offers them. Twilio is limited to UK numbers.

**Practice can't touch real data**
- Test copies of the app never connect to the live database, and the script that fills in made-up data refuses to run on it.

## 8. Where data goes, honestly

Most of it is stored in London, Ireland or Frankfurt. Three limits remain:

1. **The AI may think outside the UK and EU.** Its settings offer "anywhere" or "US only". Its standard terms can keep text for up to 30 days.
2. **Mobile networks** handle texts by their own rules.
3. **Support staff** at these companies may be outside the UK, under their contracts.

The privacy page, agreement and risk assessment must say this. No page may promise "UK only".

**To check, in writing, before stage 2:** that Vapi's European version keeps recordings and transcripts in the EU, which voice and speech companies it uses there, and how long it keeps things. If the answer is no, the papers are changed to say so before any real caller rings. If the answers on the AI or Vapi don't satisfy the solicitor for health information, clinics wait.

## 9. Backups and deletion

**Backups**
- The database is backed up daily and kept for 7 days. At worst a day's changes are lost.
- **Recordings are not in those backups.** *(My call: accept this.)* The written copy and job sheet are in the database, so losing recordings would not lose what the caller wanted. Copying recordings elsewhere would mean more places to delete from.
- **Restoring must not bring deleted people back.** A small list of deletions (internal reference numbers and dates, no names) is kept outside the database, and applied again after any restore.
- A restore is tried once in stage 1.

**Copies at other companies**

| Company | What we do |
|---|---|
| Vapi | Once our own copy of the recording and the job sheet are saved, delete the call there. If our copy never succeeds, delete it after three days anyway |
| Twilio | Delete the wording of each text a day after its final delivery news. When a caller is erased, delete their call and text records too |
| Amazon | Email wording isn't stored. An erased person's address is taken off the do-not-email list unless they complained |
| Stripe | Bills are kept, as the law needs |
| Anthropic | Can't be deleted by us. It goes by their time limit |

A deletion that fails is tried again until it works. The founder sees any that has been failing for over a day. "Delete this client" says plainly what can't be reached.

## 10. Knowing when something is wrong

- An uptime checker, outside our app, looks at a health page every few minutes. The page is healthy only if the database answers and the once-a-minute job ran in the last five minutes. It alerts the founder by email or phone.
- The app emails the founder when part of that job keeps failing, when messages fail, or when a call ends without a job sheet for an hour. The same problem is reported once, then daily.
- A **System** page for the founder shows the last run, what is failing, and which parts are practice or real.

## 11. Correcting a client's details

Owners and the founder can correct a client's name, phone, email and address. Staff can't. *(My call: the same people who can download or delete a client's details.)* If the new phone number belongs to another client of that business, it is refused and that client is shown. The change is recorded, without the old value.

## 12. Stage 3: payments

Real Stripe goes behind the arrangement built in Plan 4. These known gaps are closed first:
- closing and signing up again on one day must not bill that day's extra minutes twice;
- paying for a plan that has just ended: the new plan is cancelled, the money refunded, and the founder told;
- news from Stripe that is genuine but can't be read is saved, and the founder told;
- extra minutes that couldn't be billed for 30 days are shown to the founder, not lost.

## 13. Being a sole trader

- The founder's details gain: own legal name, trading name (optional), and an address for legal documents. Bills need all three when a trading name is used.
- The draft agreement, privacy page and checklist change from "company" to these details.
- The address will be seen by customers, so the founder may prefer a service address to their home.
- The founder is personally liable. Insurance and whether to form a limited company are on the checklist, to be answered **before stage 2**.
- Twilio's application is as an individual (photo ID and proof of address). **To check:** whether each business needs its own application for its number.

## 14. What only the founder can do

A guide in the repository gives each step, in this order, with what to press and where each key goes. Keys go straight into the hosting settings.

**Before stage 1:** a domain name; accounts with Vercel, Supabase, Twilio, Vapi (European version), Amazon and Anthropic; an uptime checker; approval of Twilio's ID check and Amazon's request to email anyone; sign each company's data agreement.
**Before stage 2:** solicitor checks the papers; insurance; the ICO's data protection fee (£52 a year on the page found; check); choose the business; both sign the agreement.
**Before stage 3:** Stripe account; decide prices from the real cost per minute.

The builder can't open accounts, pay, sign or ring the number.

## 15. Testing

- Every connection is tested against made-up replies from that company, including slow, refused, repeated and forged ones. Automated tests never contact the real companies.
- A "check connections" command tries each real account safely, for example by texting the founder. The founder runs it by pressing a button on the System page.
- Before stage 1, on the real hosting: how quickly a call is answered after a quiet spell, a 15-minute recording, and a whole business's download.
- Everything from Plans 1–4 must still pass.

## 16. For the builder

- **Hosting limits:** responses over 4.5 MB are refused unless streamed. Recordings use short-lived links. Business and client downloads are streamed, or made in private storage and deleted within a day.
- **Database:** use Supabase's shared pooler in transaction mode, one connection per copy of the app, and no prepared statements. Migrations run once per release, before the new version takes traffic.
- **Every-minute job:** Vercel Schedules, not the older Cron Jobs. It can run up to a minute late, and two may overlap, which the job already allows.
- **Calls:** Vapi allows 7.5 seconds to answer a new call. It hangs up if our app fails, unless the number has a fallback set. Ask for mp3 recordings, switch off packet captures, and switch off call logs for Live businesses.
- **Vapi's address:** its toolkit defaults to the US. Refuse to start in live mode with a non-European address.
- **Switches:** real sending and real charging each need an explicit setting, as now. A missing or unknown value never sends or charges.
- **Repeat sends:** Twilio can't spot a repeated request, so "not known" results are still never sent again.
- **Order:** stage 1 is built and working before stage 3 is started. The plan splits at the stages, so each can be released alone.
