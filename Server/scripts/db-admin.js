// Creates (or removes) the admin dashboard objects: admins table + read functions.
//
// Usage (from Server/):
//   npm run db:admin                         apply db/admin.sql (safe to repeat)
//   npm run db:admin:rollback -- --yes       apply db/admin_rollback.sql (drops ALL admins)
//
// Run `npm run db:complaints` first. Requires DATABASE_URL (in .env).
// The file runs in one transaction. Exit code 1 on failure.

import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { connect } from './gtfs/db.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(ROOT, '.env') });

const rollback = process.argv.includes('--rollback');
const file = path.join(ROOT, 'db', rollback ? 'admin_rollback.sql' : 'admin.sql');

if (rollback && !process.argv.includes('--yes')) {
  console.error('Rollback drops public.admins and every admin in it. Add --yes to confirm.');
  process.exit(1);
}

const client = connect();
try {
  const sql = await fsp.readFile(file, 'utf8');
  await client.connect();
  await client.query('BEGIN');
  await client.query(sql);
  await client.query('COMMIT');
  console.log(`Applied ${path.relative(ROOT, file)}`);
} catch (err) {
  await client.query('ROLLBACK').catch(() => {});
  console.error(`Failed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
