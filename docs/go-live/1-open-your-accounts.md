# 1. Open your accounts

Only you can do these: they need your name, your card and your ID. Allow a week, because two of them check you first. **Start with Twilio and Amazon.**

Prices were looked up in December 2026. Check each one before you sign up. Websites move their buttons around, so if a step doesn't match what you see, stop and ask.

**For every account:**
- Use the same email address, and a different long password each time. A password manager helps.
- Turn on two-step sign-in. You should see it asked for the next time you sign in.
- Accept the company's **data processing agreement** (sometimes "DPA" or "data processing addendum"), and save a copy. It is usually in the legal or account settings. If you can't find it, ask their support for it.
- **Never paste a key or password into a chat, an email or a document.** Guide 2 says which box each one goes in.

## A web address

- [ ] Buy a domain name, such as `yourname.co.uk`, from any well-known seller. About £10 a year. *You should see it in your account there, with a page for "DNS records".*

## Twilio: phone numbers and texts

About $1 to $4 a month for each number, and about 6 cents a text.

- [ ] Sign up at twilio.com and add your card, so it stops being a trial account. *You should see a balance.*
- [ ] Apply to hold UK numbers. In the Console, look for **Regulatory Compliance**, then **Bundles**. Choose United Kingdom, **Local** number, and **Individual**. They ask for proof of your address. **They refuse PO boxes and virtual addresses.** *You should see "Pending review". They say it takes about two working days.*
- [ ] Look for **Messaging → Settings → Geo permissions**. Leave only **United Kingdom** ticked. Do the same under **Voice → Settings → Geo permissions**. *You should see one country ticked on each.*
- [ ] Turn off automatic top-up, or set it low, so that a fault can't spend more than you expect. Add an alert under **Usage triggers**. *You should see the alert in the list.*
- [ ] Once approved, buy a UK number that can take calls. *You should see it under "Active numbers".*

**Ask Twilio's support, in writing:** "Each of my customers is a separate UK business and will have its own number from my account. Does each business need its own regulatory bundle?"

## Amazon: emails

About 10 cents for 1,000 emails.

- [ ] Sign up at aws.amazon.com. *You should see the AWS Console.*
- [ ] At the top right, change the region to **Europe (London)**. Check it still says London at every step below. *You should see "London".*
- [ ] Search for **Simple Email Service**. Under **Identities**, add your domain, with **Easy DKIM**. It shows some records: copy each one into your domain's DNS page. *Within a day or so you should see "Verified".*
- [ ] Under **Configuration sets**, create one called `receptionist`. *You should see it in the list.*
- [ ] On the **Account dashboard**, press **Request production access**. Until they agree, you can only email addresses you have proved are yours. Choose **Transactional**, and say: "Booking confirmations and reminders to clients of small businesses, only to people who have booked. Bounces and complaints are removed." *You should see that it is being reviewed.*
- [ ] Search for **Budgets** and set a monthly budget of $10 with an email alert. *You should see the budget.*

## Vapi: runs the calls

About 5 cents a minute, plus the voice and the AI.

- [ ] Sign up at **dashboard.eu.vapi.ai**. Check that address has **.eu.** in it: the ordinary one keeps data in the US. *You should see an empty dashboard.*
- [ ] Add your card and set a monthly spending limit, if they offer one. *You should see the limit on the billing page.*

**Ask Vapi's support, in writing, and keep the answers.** We need them before the first real business:
1. "With the European version, are recordings and transcripts stored only in the EU? For how long?"
2. "Which companies turn speech into text and text into speech for my calls, and where?"
3. "Do you or they train AI on my calls? How do I turn that off?"

## Supabase: the database and recordings

$25 a month (Pro plan, which includes daily backups kept for 7 days).

- [ ] Sign up at supabase.com, choose **Pro**, and leave the **spend cap** on. *You should see "Pro" beside your organisation.*
- [ ] Create a project in **London (eu-west-2)**. For the database password use letters and numbers only, at least 24. Save it in your password manager. *You should see the project page.*
- [ ] Find the **Data API** page (under Integrations or Project settings) and turn **Enable Data API** off. This closes a public door we don't use. *You should see it is off.*
- [ ] Under **Storage**, create a bucket called `recordings`. Leave **Public bucket off**. *You should see the bucket, with no "Public" label.*

## Vercel: runs the app

$20 a month (Pro plan).

- [ ] Sign up at vercel.com **with your GitHub account**, and choose **Pro**. *You should see "Pro" beside your team.*
- [ ] Look for **Spend management** in the billing settings, and set a limit of $40 with an alert. *You should see the limit.*

## Anthropic: writes the job sheets

A few pounds a month to begin with.

- [ ] Sign up at platform.claude.com and add $10 of credit. Leave automatic top-up off, or set a monthly limit. *You should see the balance.*

**Ask their support, in writing:** "How long do you keep what I send through the API, and can I have it kept for less time?"

## Something to watch the app

Free, or a few pounds.

- [ ] Choose an uptime checker, such as UptimeRobot or Better Stack. You will set it up at the end of guide 2.

## When you have finished

You should have: a domain, a UK number, and seven accounts with two-step sign-in on. Then go to [guide 2](2-put-it-online.md).
