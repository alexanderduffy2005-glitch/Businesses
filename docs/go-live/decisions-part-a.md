# Decisions made while building Part A

Choices the plan left open, and what each costs if it turns out wrong. Change any of them by asking.

## Signing in

- The founder moves to a new phone by typing a code, not their password. Someone at your unlocked computer who also has a code could switch phones.
- Changing a login's role, or its password, signs that person out everywhere.
- A new password by email clears a lock-out for wrong guesses, unless two-step sign-in is on. Then the person waits up to 15 minutes. The same goes for a password set by typed command.
- Password emails go out in Practice too, and to people not on the approved list, because the person asked for it.
- At most 3 password emails an hour for one person, and 20 an hour from one internet connection. A large office could reach that.
- Someone can lock another person out for 15 minutes by typing wrong passwords for their email. Asking for a second password link cancels the first. The host's log can show a link, which works once, for an hour.

## Calls and messages

- If we can't look up our phone line, the person wasn't rung, so the owner is asked to ring them.
- A live business without a solicitor's date gets one "please ring them back" for each caller, not one for each time they hang up.
- Staff see a practice message as "Not sent", without the reason.
- A practice business's privacy page is kept out of search engines.
- Texts and emails refused because of our own keys or limits are tried again for about an hour. Other refusals aren't.
- UK numbers are written the usual way, like 020 7946 0000.
- Stand-in numbers that networks show for hidden callers count as hidden, and so does anything that isn't a phone number. I couldn't confirm the stand-ins with the phone company. A new one that looks like a real number would still join two strangers together.
- Practice bookings aren't cancelled for you when a business goes live, because some may be real ones the owner typed in. The button tells you how many are left. If you ignore it, a stranger could get a reminder.

## Being told about problems

- You are emailed when a message has been refused twice, which takes about a minute.
- One message that failed for good is enough for an email, at most once a day.
- A problem that comes back within an hour isn't announced again.
- Anything that should have been deleted is reported when it is two days late.
- The uptime checker can stay green while alert emails are failing. The System page shows that.

## Hosting and backups

- A new version doesn't go out if a setting is missing or misspelt. The old one stays up.
- One part set up wrongly stops only that part.
- Amazon's keys have our own names (`SES_...`), because hosts keep the usual ones for themselves.
- The every-minute job can be started in either of the two ways hosts use. It needs its secret both ways.
- The release script and the database update share one checked connection.
- A long recording asks for a fresh link when its 60 seconds run out.
- After a restore, every waiting message is stopped, even one not due yet. Those people get nothing, and you see them listed as not sent.
- After a restore, a deleted person's booking is cancelled quietly.
- After a restore, logins, Practice or Live, and the approved list go back to the day of the backup.
- A removed business is noted by the nightly job that removes it.
- Four jobs need a typed command: making your login, after a restore, a lost phone, and a password when email is down. The other way was a public page, which would be a door for others.
- The number is connected to Vapi with Twilio's US key, because call records are kept there. If Vapi wants the Irish one, it says so at once.

## Can only be checked on the real accounts

- That the host runs the job every minute. The System page shows it if not.
- The companies' screens and prices, and the address recordings come from.

## Small things found and not fixed

- Recordings of calls made after a backup are left in storage when it is restored, with nothing pointing at them.
- If a business goes from Live back to Practice, cancelling a booking still says the client will be told. They won't be.
- If the database is down, the sign-in page says "Email or password is wrong".
- The log cleaner misses phone numbers written in some unusual ways. Nothing writes them that way today.
- How long a wrong sign-in takes could hint which email is the founder's.
- If someone rings while being deleted and nobody tries again, restoring a backup later would delete them.
- An odd answer from Vapi can be noted as "not known whether this rang" when nothing rang.
- The after-restore command doesn't check that messages are off. The guide has you turn them off first.
