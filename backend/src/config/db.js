
import mysql from 'mysql2/promise';
import { env } from './env.js';
import fs from 'node:fs';

const caCertificate = fs.readFileSync(
  new URL('../../certs/isrgrootx1.pem', import.meta.url)
);

export const pool = mysql.createPool({
  ...env.db,

  ssl: {
    ca: caCertificate,
    minVersion: 'TLSv1.2',
    rejectUnauthorized: true
  },

  waitForConnections: true,
  connectionLimit: 5,
  queueLimit: 0,
  charset: 'utf8mb4',
  timezone: 'Z',
  dateStrings: true,
  decimalNumbers: true,
});

/** Parameterized query helper. Never interpolate user input into SQL. */
export async function query(sql, params = []) {
  const [rows] = await pool.execute(sql, params);
  return rows;
}
