
// Minimal forward-only migration runner for TiDB Cloud
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { env } from '../config/env.js';

const dir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../migrations'
);

const conn = await mysql.createConnection({
  ...env.db,

  // TiDB Cloud requires secure TLS connections
  ssl: {
    minVersion: 'TLSv1.2',
    rejectUnauthorized: true
  },

  multipleStatements: true,
  charset: 'utf8mb4'
});

try {
  await conn.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name VARCHAR(190) PRIMARY KEY,
      applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB
  `);

  const [done] = await conn.query(
    'SELECT name FROM schema_migrations'
  );

  const applied = new Set(done.map((r) => r.name));

  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  let count = 0;

  for (const file of files) {
    if (applied.has(file)) {
      console.log(`Skipping ${file} (already applied)`);
      continue;
    }

    console.log(`Applying ${file} ...`);

    const sql = fs.readFileSync(
      path.join(dir, file),
      'utf8'
    );

    await conn.query(sql);

    await conn.query(
      'INSERT INTO schema_migrations (name) VALUES (?)',
      [file]
    );

    console.log(`Successfully applied ${file}`);
    count++;
  }

  console.log(
    count
      ? `Applied ${count} migration(s).`
      : 'Database is up to date.'
  );

} catch (err) {
  console.error('Migration failed:', err.message);
  process.exitCode = 1;

} finally {
  await conn.end();
}
