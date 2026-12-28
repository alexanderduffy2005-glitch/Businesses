# 2. Put it online

Do this at a computer. It takes an hour or two. Do the steps in order.

**Before you start:** pull request 2 has to be merged on GitHub, because Vercel puts the main version online.

## Step 1: connect the app

- [ ] In Vercel, press **Add new → Project** and pick the `Businesses` repository. *You should see a page of settings.*
- [ ] Set **Root Directory** to `receptionist`. *You should see "Next.js" chosen by itself.*
- [ ] **Don't press Deploy yet.** Open **Environment Variables**.

## Step 2: fill in the settings

Put each value straight from the website where you find it into the box in Vercel. **Keys marked 🔑 must never go into a chat, an email or a document.**

For **every** one: tick **Production** only. Never tick Preview or Development. That way, test copies of the app can't touch real data.

For the ones marked "make one up", use a password manager to make 40 random letters and numbers. Make a different one each time.

| Name | Where to find it |
|---|---|
| `DATABASE_URL` 🔑 | Supabase → **Connect** → the **Transaction pooler** address (it has `6543` in it). Put your database password where it says `[YOUR-PASSWORD]` |
| `MIGRATION_DATABASE_URL` 🔑 | The same page → the **Session pooler** address (it has `5432` in it), with the password put in |
| `DATABASE_CA` | Supabase → Database settings → **SSL configuration** → download the certificate. Open the file in a text editor and paste all of it |
| `SUPABASE_URL` | Supabase → Project settings → the project's web address, like `https://abcd.supabase.co` |
| `SUPABASE_SERVICE_KEY` 🔑 | Supabase → Project settings → **API keys** → the **secret** key, not the publishable one |
| `RECORDINGS_BUCKET` | `recordings` |
| `AUTH_SECRET` 🔑 | Make one up |
| `CRON_SECRET` 🔑 | Make one up |
| `PUBLIC_BASE_URL` | Your app's address, like `https://app.yourname.co.uk`, with nothing after it |
| `VAPI_API_KEY` 🔑 | Vapi → **API keys** → the **private** key |
| `VAPI_API_BASE` | `https://api.eu.vapi.ai` |
| `VAPI_WEBHOOK_SECRET` 🔑 | Make one up. You need it again in step 5 |
| `DEFAULT_VOICE_ID` | Step 6. For now put `later` |
| `ANTHROPIC_API_KEY` 🔑 | Anthropic → **API keys** → create one |
| `TWILIO_ACCOUNT_SID` | Twilio Console home page. It starts with `AC` |
| `TWILIO_API_KEY` and `TWILIO_API_SECRET` 🔑 | Twilio → **API keys & auth tokens**. Change the region to **Ireland (IE1)** first, then create a **Standard** key. The secret is shown once |
| `TWILIO_VOICE_API_KEY` and `TWILIO_VOICE_API_SECRET` 🔑 | The same page with the region set to **United States (US1)**. Create another Standard key |
| `EMAIL_FROM` | An address at your domain, like `bookings@yourname.co.uk` |
| `SES_CONFIGURATION_SET` | `receptionist` |
| `SES_ACCESS_KEY_ID` and `SES_SECRET_ACCESS_KEY` 🔑 | Amazon → search for **IAM** → create a user called `receptionist-email` with the permissions below → create an access key for it |
| `MESSAGING_MODE` | `test` for now |
| `PAYMENTS_MODE` | `test` |

For the Amazon user, choose **Attach policies directly → Create policy → JSON**, and paste this. It lets the app send emails and nothing else:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": ["ses:SendEmail", "ses:GetAccount", "ses:DeleteSuppressedDestination"],
    "Resource": "*"
  }]
}
```

- [ ] Press **Deploy**. *After a few minutes you should see "Congratulations", or a list of what is missing. If a setting is wrong it names it: fix that one and press **Redeploy**.*

Changing a setting later does nothing until you press **Redeploy**.

## Step 3: your web address

- [ ] In Vercel, open **Settings → Domains** and add the address you used for `PUBLIC_BASE_URL`. It shows a record: copy it into your domain's DNS page. *Within an hour you should see a tick, and the sign-in page at your address.*

## Step 4: make your login

This one needs a few typed commands, with the project and [Node.js 22](https://nodejs.org) on your computer. If you would rather, do it together with me.

- [ ] In the `receptionist` folder, make a file called `.env.live`. Put three lines in it: `DATABASE_URL=`, `DATABASE_CA=` and `FOUNDER_PASSWORD=`, each followed by its value in double quotes. Use the same first two as in Vercel, and a new password of at least 12 characters.
- [ ] Run this, with your own email and name:

```bash
npx tsx --env-file=.env.live scripts/create-founder.ts you@yourname.co.uk "Your Name"
```

*You should see that your login was made.*

- [ ] **Delete `.env.live`**, and empty the bin. It holds the key to everything.
- [ ] Sign in at your address. It takes you straight to setting up two-step sign-in. Print the ten backup codes and keep them somewhere safe that isn't your phone. *You should see the list of businesses.*

## Step 5: connect the number

- [ ] In Vapi, add a credential: **Bearer token**, header name `X-Vapi-Secret`, **"Bearer" prefix off**, and the value you made up for `VAPI_WEBHOOK_SECRET`. *You should see it in the list.*
- [ ] In Vapi, open **Phone numbers → Import from Twilio**. Paste your number, the Account SID, and the **US1** key and secret. *You should see the number.*
- [ ] Open the number. Leave **Assistant** empty. Set the **Server URL** to your app's address followed by `/api/voice/vapi`, and choose the credential you made. *You should see both saved.*
- [ ] Set what callers hear if our app is down. If you have a spare number, put it under **Fallback destination**. **Never use a number that forwards to this one,** or the call goes round in a circle. If not, look for **Hooks** on the number, and add this:

```json
[{
  "on": "call.ending",
  "filters": [{ "type": "oneOf", "key": "call.endedReason", "oneOf": ["assistant-request-failed"] }],
  "do": [{ "type": "say", "exact": "Sorry, we can't take your call right now. Please ring back later." }]
}]
```

*If you can't find Hooks, leave it and tell me. Don't skip it for good: without it, callers hear an error in an American voice.*

## Step 6: choose the voice

- [ ] In Vapi, open the **voice library** and listen to a few British voices from ElevenLabs. Pick one that is warm and easy to understand. Copy its voice ID into `DEFAULT_VOICE_ID` in Vercel, and press **Redeploy**. *You should see the new version go live.*

## Step 7: a practice business

- [ ] In the app, open **Approved list**. Add yourself, with the mobile you will ring from and your email. Add anyone who has agreed to help. *You should see each name.*
- [ ] Under **Businesses**, create a practice one, such as "Practice Salon". *It should say **Practice** beside its name.*
- [ ] Fill in its opening hours, staff and services. Under **Phone**, put in your Twilio number. *You should see "Phone number set" ticked.*
- [ ] Under **Notifications**, put in a mobile and an email to act as the owner. They must be on the approved list too, or nothing will arrive. *You should see them saved.*

## Step 8: turn on real messages

This is safe while your only business is in Practice: only people on the approved list can get anything.

- [ ] In Vercel, change `MESSAGING_MODE` to `live` and press **Redeploy**. *If a key is missing, the release stops and names it. The old version stays up.*
- [ ] In the app, open **System** and press **Check connections**. *Everything should say OK. Payments says "Pretend", which is right for now.*
- [ ] Under **Send a test text and email**, send one to yourself. *You should get both within a minute.*

## Step 9: watch it

- [ ] In your uptime checker, watch your app's address followed by `/api/health`, every 5 minutes. Have it email or ring you. *You should see "Up".*

## Finished?

*The System page says "All is well".* Now ring your number. You should hear the greeting. Then go to [guide 3](3-practice-calls.md).
