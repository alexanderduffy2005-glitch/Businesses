// Usage: npx tsx scripts/create-founder.ts <email> <password> [name]
import bcrypt from 'bcryptjs';
import { connect } from '../src/db/connect';
import { users } from '../src/db/schema';

async function main() {
  const [email, password, name = 'Founder'] = process.argv.slice(2);
  if (!email || !password || password.length < 8) throw new Error('Usage: create-founder <email> <password (8+ chars)> [name]');
  const db = await connect();
  await db.insert(users).values({ email: email.toLowerCase(), name, role: 'founder', passwordHash: await bcrypt.hash(password, 10) })
    .onConflictDoNothing();
  console.log(`Founder ${email} ready.`);
  process.exit(0);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
