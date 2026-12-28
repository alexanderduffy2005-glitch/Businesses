# 4. If something breaks

## First: stop it doing harm

| Problem | What to do |
|---|---|
| The agent is telling callers something wrong | **Businesses** → the business → **Pause phone line**. Callers hear that it can't take their call |
| It is happening at every business | Pause each one. Or in Vercel, open **Deployments**, find the last one that worked, and press **Instant rollback** |
| Wrong texts or emails are going out | In Vercel, set `MESSAGING_MODE` to `test` and press **Redeploy**. Messages due while it is off are marked as sent but go nowhere, so tell the business |
| A real business wants to stop | It turns call forwarding off on its own phone. Nothing else has to change |

Then look at **System** in the app.

## Reading the System page

| It says | What it means |
|---|---|
| **All is well** | Nothing to do |
| **The job that runs every minute has stopped** | No messages or reminders are going out. In Vercel, look at the latest deployment and at **Logs** for `/api/notify` |
| **Sending messages has failed at least three times in a row** | Press **Check connections**. It usually names the account at fault: a card that expired, a limit reached, or a key that changed |
| **Some texts or emails did not go through** | Open **Messages** and look for "Not delivered". It is often one wrong number. The owner has already been asked to ring that client |
| **A call ended more than an hour ago and still has no job sheet** | Press **Check connections**. If "Job sheets" isn't OK, check your Anthropic balance. Until it is written, the recording is on the call's page |
| **Set up wrongly** beside a part | It names the setting. Fix it in Vercel and press **Redeploy** |

You are emailed when a problem starts, and then once a day until it has gone. Your uptime checker tells you if the whole app stops.

## The "app is down" drill

Do this once before any real business, and again every few months.

1. In Vapi, open your **practice** number, note its Server URL, and change one letter in it. Save.
2. Ring the number. *You should hear the apology, or your spare phone should ring. You must not hear silence.*
3. Put the Server URL back. Ring again. *You should hear the greeting.*

## Restoring a backup

You lose everything since the backup, up to a day. Recordings aren't in it, and aren't touched by it. **Only do this if data has really been lost or damaged.** Ask me first if you can.

1. In Vercel, set `MESSAGING_MODE` to `test` and press **Redeploy**. This matters: otherwise yesterday's messages could go out again. *The System page should say "Pretend" beside Texts and Emails.*
2. Write down which logins you added, removed or changed since the backup.
3. In Supabase, open **Database → Backups**, choose the day and press **Restore**. The app is down for a few minutes. *You should see the project come back.*
4. On your computer, make `.env.live` as in step 4 of [guide 2](2-put-it-online.md), with `DATABASE_URL`, `DATABASE_CA`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` and `RECORDINGS_BUCKET`. Then run:

```bash
npx tsx --env-file=.env.live scripts/after-restore.ts
```

*You should see how many people were deleted again, and how many old messages were stopped.*

5. Delete `.env.live`, and empty the bin.
6. Put the logins right from your list. **A login you had removed is back until you remove it again.**
7. Set `MESSAGING_MODE` back to `live` and press **Redeploy**.
8. Tell each business what was lost: any booking made since the backup needs putting in again. The recordings of those calls are still in storage.

If anyone's details were lost or seen by the wrong person, follow **If information leaks** in the [founder's checklist](../legal/founder-checklist.md).

## You lost your phone

1. Sign in with your password and one of your ten backup codes. Each works once.
2. Open **Security**, turn two-step off with another backup code, and set it up again on the new phone.

If the codes have gone too, make `.env.live` as above and run this with your own email. Then delete the file.

```bash
npx tsx --env-file=.env.live scripts/create-founder.ts --reset-two-step you@yourname.co.uk
```

## You forgot your password

Press **Forgotten your password?** on the sign-in page. The link works once, for an hour. If no email comes, emails may be off: see **System**.

## A key got out

If a key was pasted somewhere it shouldn't be, treat it as stolen.

1. On that company's website, make a new key.
2. Put it in Vercel and press **Redeploy**.
3. Press **Check connections**. *It should say OK.*
4. Only then delete the old key.
