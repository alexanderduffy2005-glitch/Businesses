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
| **Texts or emails are failing** | Usually a card that expired, a limit reached, or a key that changed. Press **Check connections** to see which company. They are tried again for about an hour, so be quick |
| **Sending messages has failed at least three times in a row** | Usually a setting. Look for "Set up wrongly" on this page |
| **Some texts or emails did not go through** | Open **Messages** and look for "Not delivered". If it is one or two, it is often a wrong number. If it is many, press **Check connections**. When a booking, move or cancellation couldn't be sent, the owner has a note in their inbox to ring that client. For reminders and job sheets they don't, so tell them |
| **A call ended more than an hour ago and still has no job sheet** | Press **Check connections**. If "Job sheets" isn't OK, check your Anthropic balance. Until it is written, the recording is on the call's page |
| **The recording of a call has not been saved** | Press **Check connections** and look at "Recordings". After three days we stop trying and the recording is lost, so don't leave it |
| **Something that should have been deleted is still here** | Press **Check connections** and look at "Recordings". If that is OK and it still says this tomorrow, tell me: we have promised people it would be gone |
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
7. Look at **Messages** for anything written since step 1. It says "Sent", but went nowhere. Ask each business to ring those clients.
8. Set `MESSAGING_MODE` back to `live` and press **Redeploy**.
9. Tell each business what was lost: any booking made since the backup needs putting in again. The recordings of those calls are still in storage.

If anyone's details were lost or seen by the wrong person, follow **If information leaks** in the [founder's checklist](../legal/founder-checklist.md).

## You lost your phone

1. Sign in with your password and one of your ten backup codes. Each works once.
2. Open **Security**. Type another backup code, press **Set it up again**, and follow the steps on the new phone. You get ten new backup codes.

If the codes have gone too, make `.env.live` as above and run this with your own email. Then delete the file.

```bash
npx tsx --env-file=.env.live scripts/create-founder.ts --reset-two-step you@yourname.co.uk
```

## You forgot your password

Press **Forgotten your password?** on the sign-in page. The link works once, for an hour. If no email comes, emails may be off or broken. Then make `.env.live` as in step 4 of [guide 2](2-put-it-online.md), with your **new** password as `FOUNDER_PASSWORD`, and run this with your own email. Then delete the file, and empty the bin.

```bash
npx tsx --env-file=.env.live scripts/create-founder.ts --reset-password you@yourname.co.uk
```

*You should see that the login has the new password.* You still need the code from your phone. If you guessed wrongly too many times, wait 15 minutes first.

## A key got out

If a key was pasted somewhere it shouldn't be, treat it as stolen.

1. On that company's website, make a new key.
2. Put it in Vercel and press **Redeploy**.
3. Press **Check connections**. *It should say OK.*
4. Only then delete the old key.

For the ones you made up yourself, make a new one, put it in Vercel and press **Redeploy**. Two of them need something more:

| Key | What else to do |
|---|---|
| `VAPI_WEBHOOK_SECRET` | Change the credential in Vapi straight afterwards. **Until both match, calls aren't answered**, so do it when it's quiet. Then ring to check |
| `AUTH_SECRET` | Everyone is signed out, and codes from people's phones stop working. Sign in with a backup code and set two-step up again. **Have your backup codes in your hand first** |
