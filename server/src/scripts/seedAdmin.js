#!/usr/bin/env node
/**
 * Creates (or reports) the first RADA administrator.
 * Usage:  npm run seed:admin -- admin@example.com "Your Name"
 * Password is read from RADA_ADMIN_PASSWORD or prompted on stdin.
 */
import readline from 'node:readline/promises';
import { supabase } from '../lib/supabase.js';
import { hashPassword } from '../lib/crypto.js';

const [, , emailArg, nameArg] = process.argv;

async function main() {
  const email = (emailArg || process.env.RADA_ADMIN_EMAIL || '').trim().toLowerCase();
  if (!email) {
    console.error('Usage: npm run seed:admin -- <email> "<full name>"');
    process.exit(1);
  }

  const { count } = await supabase.from('user_accounts').select('id', { count: 'exact', head: true });
  if (count && count > 0) {
    console.log(`An administrator already exists (${count} account(s)). Nothing to do.`);
    process.exit(0);
  }

  let password = process.env.RADA_ADMIN_PASSWORD;
  if (!password) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    password = await rl.question('Password for the administrator (min 8 chars): ');
    const confirm = await rl.question('Repeat password: ');
    rl.close();
    if (password !== confirm) {
      console.error('Passwords do not match.');
      process.exit(1);
    }
  }

  const { data, error } = await supabase
    .from('user_accounts')
    .insert({
      email,
      password_hash: hashPassword(password),
      full_name: nameArg || 'RADA Administrator',
      role: 'admin',
      status: 'active',
    })
    .select('id,email,role')
    .single();

  if (error) {
    console.error('Failed to create administrator:', error.message);
    process.exit(1);
  }
  console.log('Administrator created:', data.email, `(${data.role})`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
