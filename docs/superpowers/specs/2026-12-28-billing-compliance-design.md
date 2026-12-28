# Plan 4: Billing and Data Protection — Design

**Status:** approved by the founder on 28 December 2026.
**Builds on:** `2026-12-18-ai-receptionist-design.md` (§8 data, §11 billing, §12 roles) and Plans 1–3.

## 1. What this is for

The founder can sign up a paying business, including a clinic, and:
- be paid every month without raising invoices or chasing them;
- never lose money on a business that takes a lot of calls;
- show that callers' personal information is handled as UK law expects.

"Decided" below means the founder said so. "My call" means the builder chose it and the founder can change it.

## 2. Goals

1. A monthly fee that includes a number of minutes, plus a price per extra minute, set per business. *(Decided.)*
2. The business pays by card on Stripe's own page. We never see or store card details.
3. Owners see their plan, minutes and invoices. The founder sees every business at a glance.
4. A missed payment is noticed and chased, and never silences a phone line by itself.
5. Personal data has an end date, can be handed over, and can be deleted.
6. There is a record of who opened call details.
7. Draft paperwork ready for a solicitor to check.

**Must not happen**
- A bill the owner can't match to their own Calls page.
- Charging twice for the same month or the same minutes.
- A business's callers reaching a dead line because a card expired.
- Deleting something that was meant to be kept, or keeping something the owner was told is gone.
- Calling this "legally compliant". It is groundwork that a solicitor still has to check.

## 3. Billing

### The plan for each business
On a business's setup page the founder enters:

| Field | Example |
|---|---|
| Monthly fee | £99 |
| Minutes included | 300 |
| Price per extra minute | 25p |
| Free trial, in days (optional) | 14 |

The figures are examples only. The founder picks the prices, and there are no defaults.

A business with no plan is never charged. That suits the first test business.

### Counting minutes
- Calls answered count, and so do call-backs that somebody picked up. Unanswered call-backs are free. *(My call.)*
- The month's seconds are added up and rounded up once, not per call. *(My call: fairer, and easy to check.)*
- A call belongs to the billing month it started in.
- Unused minutes don't carry over. *(My call.)*
- Deleting a client keeps the date and length of their calls, so old bills still add up.

### Signing up and paying
1. The founder enters the plan and presses **Send payment link**. The owner gets it by email.
2. The owner enters a card on Stripe's page. The monthly fee is taken in advance, or when the trial ends.
3. At the end of each billing month, any extra minutes go on the next bill as one line, for example "42 extra minutes, 1–31 January, at 25p".
4. A new price or allowance starts from the next billing month, and the owner is emailed when it is changed.
5. Ending a plan takes effect at the end of the paid month. Any last extra minutes are billed then.

**VAT:** one setting for the founder's company, off to begin with. When on, prices are shown "+ VAT" and 20% is added. *(My call. An accountant can say whether to register.)*

### What people see
**Owner, new Billing page:**

```
 Your plan                                    [ Manage card ]
 £99 a month · 300 minutes included · 25p per extra minute

 This month (1–31 January)
 ███████████████░░░░  241 of 300 minutes · resets 1 February

 Invoices
 1 Jan 2027   £99.00     Paid      View
 1 Dec 2026   £109.50    Paid      View   (42 extra minutes)
```

**Founder, on the Businesses list:** plan, minutes this month, and payment status (Trial, Paid, Payment failed, No plan, Ended). Problems come first.

**Staff logins** never see billing.

**Emails to the owner:** at 80% and 100% of their minutes, once each per month.

### When a payment fails
- Stripe tries the card again over the following days.
- The owner is emailed a link to update the card straight away, then after 7 and 14 days if it is still unpaid. The founder is told each time.
- **The phone line keeps working.** Only the founder can stop it, with **Pause phone line**.
- While paused, callers hear: "Sorry, we can't take your call right now. Please try again later." The dashboard, calendar and reminders carry on. Call-backs stop.
- Pausing the phone line doesn't pause the subscription, and the button says so.

## 4. Data protection

### How long things are kept

| What | Kept for |
|---|---|
| Call recordings | 90 days. Can be set from 30 to 365 for each business |
| Transcripts and job sheets of known clients | Until the client is deleted |
| Transcripts, job sheets and numbers of callers who never became clients | 12 months *(my call: the first design didn't cover them)* |
| Wording of texts and emails sent | 90 days, then only the date and type are kept *(my call)* |
| Record of who opened what | 12 months *(my call)* |

Clean-up runs once a night. It is part of the run that already sends messages, and one failure never blocks the rest.

### Download and delete, for one client
On the client's page, for owners and the founder:
- **Download their data:** one file holding their details, bookings, call transcripts, job sheets, messages and any recordings we still have.
- **Delete this client:** asks for the client's name to be typed first, because it can't be undone.
  - It is refused while they have a booking coming up. That has to be cancelled first, so nobody turns up unexpected.
  - It removes their details, recordings, transcripts, job sheets, inbox items and messages.
  - Past bookings stay in the diary as "Deleted client", with no name, notes or answers.

Callers who aren't clients can be deleted from the call's page in the same way.

### When a business leaves
The founder closes it. The phone line stops, waiting messages are cancelled and the owner can download everything for 30 days. Then all of it is deleted, apart from invoices, which tax rules say must be kept.

### Who opened what
Opening a call, playing a recording, and downloading or deleting a client are recorded with who and when. The founder's own visits count too. Owners see the list for their business under Settings.

### A privacy page for each business
A public page at `/privacy/<business>` that the business can link to. It says:
- who is responsible, and how to contact them;
- that calls are answered by an AI assistant and recorded;
- what is collected and why, and how long it is kept (taken from the settings, so it is never out of date);
- how to ask for a copy or for deletion;
- how to complain. Since 19 June 2026 every UK organisation must offer a way to complain about data protection and must reply within 30 days to say it has the complaint.

### Paperwork drafts
Kept in `docs/legal/`, marked "Draft: have a solicitor check this":
1. **Data processing agreement** between the founder's company and each business, listing the outside services used.
2. **Risk assessment (DPIA)** for clinics and anyone else hearing health details.
3. **Founder's checklist:** ICO registration, insurance, what to do if data leaks, and how to handle a request for data.

### Ready-to-go-live list
Each business's setup page shows: agreement signed (date), privacy page linked, plan set up, and, for health businesses, risk assessment done and "Keep details out of messages" switched on. It warns the founder but doesn't block them. *(My call.)*

## 5. Approaches

**Charging for extra minutes**

| Approach | Trade-off |
|---|---|
| **A. Stripe takes the monthly fee; we count the minutes and add extras to the bill** *(chosen)* | The bill always matches the Calls page. We must make sure extras are added exactly once. |
| B. Send every call to Stripe and let it work out the extras | Less for us to count, but Stripe's figure can lag behind ours, and Stripe now steers new pay-by-usage setups to a separate product. |
| C. Invoices by hand, or bank transfer | Nothing to build, but it is the chasing this plan exists to remove. |

The founder chose monthly fee plus extras over a flat fee. A and Stripe are the builder's pick, following the first design.

**Deleting a client**

| Approach | Trade-off |
|---|---|
| **Remove the person, keep an anonymous booking** *(chosen)* | The diary, reports and bills still add up. |
| Remove every trace, bookings included | Simplest to explain, but past figures would change. |

## 6. How it is built

- Payments go through one small interface, as messages do. `PAYMENTS_MODE` can only be `test` for now, and anything else refuses to run.
- **In test mode nobody is charged.** The founder can play the business paying, or a payment failing, to see what happens.
- Connecting the real Stripe account is part of going live (Plan 5). It needs the founder's account.
- Each month's extras are stored under one key per business and month, so a repeat run can't add them twice. If the bill has already gone out, they go on the next one.
- News from Stripe is checked for its signature, can arrive twice or out of order, and is handled once.
- Money is held in whole pence, never decimals.
- Billing months run from the day the plan started, on UK dates. A plan started on the 31st bills on the last day of shorter months.
- Deleting removes recordings from storage first, then the records, so a failure part-way can be run again and leaves no stray files.
- A deleted client's data must not come back through a late job sheet, a recording retry or a waiting message.
- Every query stays limited to one business.

## 7. Checks

- Minutes: calls across midnight at month end, clock changes, no calls, exactly on the allowance, one second over.
- Charging: the same month run twice, Stripe news repeated or out of order, a price change mid-month, a plan ended mid-month, a trial.
- A failed payment never stops a call being answered. A paused line gives callers the message.
- Deleting: afterwards, a search of every table and the recordings folder finds no trace of the person. Another business's client with the same number is untouched.
- Clean-up on the day before, the day of and the day after the limit.
- Staff can't see billing, download or delete. An owner can't reach another business's.
- Browser test: the founder sets a plan, the owner pays in test mode, and both see it.

## 8. Not in this plan

- Taking real money, or creating the Stripe account (Plan 5).
- Set-up fees, discounts, yearly plans, or signing up without the founder.
- Where data is hosted, encryption, backups, and making the phone service delete its own copies (Plan 5).
- Legal advice.

## 9. Left to the builder

Screen styling, table layout, the format of the download, and wording not fixed above.
