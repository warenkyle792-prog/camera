import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const required = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'];
const missing = required.filter((k) => !process.env[k]);
if (missing.length) {
  // Surfaced early so the server fails fast with a readable message.
  console.error(
    `[rada] Missing environment variables: ${missing.join(', ')}.\n` +
      `[rada] Copy server/.env.example to server/.env and fill in the values.`
  );
}

export const config = {
  port: Number(process.env.PORT || 4000),
  supabaseUrl: process.env.SUPABASE_URL || '',
  supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
  jwtSecret: process.env.JWT_SECRET || '',
  templateKey: process.env.RADA_TEMPLATE_ENCRYPTION_KEY || '',
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  bcryptRounds: 12,
  maxUploadBytes: 5 * 1024 * 1024,
  env: process.env.NODE_ENV || 'development',
  ready: missing.length === 0,
};
