import { defineConfig } from 'drizzle-kit';

// Only for writing new migrations. `npm run db:migrate` applies them, over a checked connection.
export default defineConfig({ dialect: 'postgresql', schema: './src/db/schema.ts', out: './drizzle' });
