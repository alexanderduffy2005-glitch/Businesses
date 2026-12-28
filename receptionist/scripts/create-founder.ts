// Makes the founder's login. The password comes from FOUNDER_PASSWORD, so it is not left in the command history.
// Usage: FOUNDER_PASSWORD=... npx tsx scripts/create-founder.ts <email> [name]
//        FOUNDER_PASSWORD=... npx tsx scripts/create-founder.ts --reset-password <email>   (forgotten, and no email can arrive)
//        npx tsx scripts/create-founder.ts --reset-two-step <email>   (lost the phone and the backup codes)
import bcrypt from 'bcryptjs';
import { connect } from '../src/db/connect';
import { users } from '../src/db/schema';
import { setPassword } from '../src/core/password-reset';
import { resetTwoStep } from '../src/core/two-step';

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--reset-two-step') {
    if (!args[1]) throw new Error('Say whose: --reset-two-step <email>');
    await resetTwoStep(await connect(), args[1]);
    console.log('Two-step sign-in is off for that login, and it is signed out everywhere. Sign in with the password and set it up again.');
    process.exit(0);
  }
  const password = process.env.FOUNDER_PASSWORD ?? '';
  if (args[0] === '--reset-password') {
    if (!args[1]) throw new Error('Say whose: --reset-password <email>');
    await setPassword(await connect(), args[1], password);
    console.log('That login has the new password, and is signed out everywhere. If it was locked for wrong guesses, wait 15 minutes.');
    process.exit(0);
  }
  const [email, name = 'Founder'] = args;
  if (!email) throw new Error('Usage: FOUNDER_PASSWORD=... create-founder <email> [name]');
  if (password.length < 12) throw new Error('Set FOUNDER_PASSWORD to at least 12 characters. This login opens every business.');
  const made = await (await connect()).insert(users).values({ email: email.trim().toLowerCase(), name, role: 'founder', passwordHash: await bcrypt.hash(password, 12) })
    .onConflictDoNothing().returning({ id: users.id });
  console.log(made.length ? 'Founder login ready.' : 'There is already a login with that email. Nothing has changed.');
  process.exit(0);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
