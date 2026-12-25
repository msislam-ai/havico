// Minimal forward-only migration runner: applies migrations/*.sql in filename order, once each.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { env, resolveSslConfig } from '../config/env.js';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../migrations');

const conn = await mysql.createConnection({
  host: env.db.host,
  port: env.db.port,
  user: env.db.user,
  password: env.db.password,
  database: env.db.database,
  ssl: resolveSslConfig(env.db),
  connectTimeout: env.db.connectTimeoutMs,
  multipleStatements: true,
  charset: 'utf8mb4',
});
try {
  await conn.query(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       name VARCHAR(190) PRIMARY KEY,
       applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
     ) ENGINE=InnoDB`
  );
  const [done] = await conn.query('SELECT name FROM schema_migrations');
  const applied = new Set(done.map((r) => r.name));

  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  let count = 0;
  for (const file of files) {
    if (applied.has(file)) continue;
    console.log(`Applying ${file} ...`);
    await conn.query(fs.readFileSync(path.join(dir, file), 'utf8')); // DDL auto-commits; a failure stops here
    await conn.query('INSERT INTO schema_migrations (name) VALUES (?)', [file]);
    count++;
  }
  console.log(count ? `Applied ${count} migration(s).` : 'Database is up to date.');
} catch (err) {
  console.error('Migration failed:', err.message);
  process.exitCode = 1;
} finally {
  await conn.end();
}
