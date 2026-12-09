// Creates the first dashboard admin (one-time). There is no sign-up screen on purpose.
//
// Usage (from Server/):  npm run create-admin
//
// Reads ADMIN_USERNAME and ADMIN_PASSWORD from .env (or the environment). A username with
// spaces or Hebrew letters is fine; in .env put it in double quotes:
//   ADMIN_USERNAME="אביגיל ישראלי"
// The password is stored only as a bcrypt hash. An existing username is not changed.
// Run `npm run db:admin` first. Exit code 1 on failure.

import { findAdminByUsername, hashPassword, normalizeUsername } from '../src/services/auth.service.js';
import { supabase } from '../src/config/supabase.js';

const username = normalizeUsername(process.env.ADMIN_USERNAME);
const password = process.env.ADMIN_PASSWORD ?? '';

// process.exitCode, not process.exit(): exiting while the database client is still
// closing its connection crashes Node on Windows (libuv assertion)
const main = async () => {
  if (!username) return 'ADMIN_USERNAME is not set (in Server/.env)';
  if (username.length > 100) return 'ADMIN_USERNAME is longer than 100 characters';
  if (!password) return 'ADMIN_PASSWORD is not set (in Server/.env)';
  if (password.length < 8) {
    console.warn('Warning: ADMIN_PASSWORD is shorter than 8 characters. A longer password is recommended.');
  }

  if (await findAdminByUsername(username)) {
    console.log(`Admin "${username}" already exists. Nothing was changed.`);
    return null;
  }

  const { error } = await supabase
    .from('admins')
    .insert({ username, password_hash: await hashPassword(password) });

  if (error?.code === '23505') {
    // Created by a parallel run between the check and the insert
    console.log(`Admin "${username}" already exists. Nothing was changed.`);
    return null;
  }
  if (error) return `Failed: ${error.message}`;
  console.log(`Admin "${username}" created.`);
  console.log('You may now remove ADMIN_PASSWORD from .env; it is not needed to sign in.');
  return null;
};

try {
  const problem = await main();
  if (problem) {
    console.error(problem);
    process.exitCode = 1;
  }
} catch (err) {
  console.error(`Failed: ${err.message}`);
  process.exitCode = 1;
}
