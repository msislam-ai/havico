import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { env, resolveSslConfig } from '../config/env.js';

const migrationsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../migrations');

function expectedTables() {
  const names = new Set();
  if (!fs.existsSync(migrationsDir)) return [];
  for (const file of fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    for (const match of sql.matchAll(/CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+`?([a-z0-9_]+)`?/gi)) {
      names.add(match[1].toLowerCase());
    }
  }
  return [...names].sort();
}

if (!env.dbConfigured) {
  console.error('Database not configured: set DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, and DB_NAME in your environment secrets (or .env).');
  process.exit(1);
}

let conn;
try {
  const ssl = resolveSslConfig(env.db);
  conn = await mysql.createConnection({
    host: env.db.host,
    port: env.db.port,
    user: env.db.user,
    password: env.db.password,
    database: env.db.database,
    ...(ssl ? { ssl } : {}),
    connectTimeout: env.db.connectTimeoutMs,
  });

  await conn.query('SELECT 1');
  const [tableRows] = await conn.query('SHOW TABLES');
  const present = new Set(tableRows.map((row) => String(Object.values(row)[0]).toLowerCase()));
  const required = expectedTables();
  const missing = required.filter((name) => !present.has(name));

  console.log(`Connected to MySQL/TiDB (${env.db.database}, port=${env.db.port}, ssl=${Boolean(ssl)}).`);
  console.log(`Tables found: ${present.size}. Expected migration tables: ${required.length}.`);
  if (missing.length) {
    console.warn(`Missing tables (${missing.length}): ${missing.join(', ')}`);
    process.exitCode = 2;
  } else {
    console.log('All Havico tables are present.');
  }
} catch (err) {
  console.error(`Connection failed (${err.code || 'ERROR'}): ${err.message}`);
  process.exit(1);
} finally {
  if (conn) await conn.end().catch(() => {});
}
