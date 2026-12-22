
import mysql from 'mysql2/promise';
import { env } from './env.js';

export const pool = mysql.createPool({
  ...env.db,
  waitForConnections: true,
  connectionLimit: 10,
  charset: 'utf8mb4',
  timezone: 'Z',
  dateStrings: true,
  decimalNumbers: true,

  // Local development workaround for MySQL 8 authentication
  allowPublicKeyRetrieval: true,
});

/** Parameterized query helper. Never interpolate user input into `sql`. */
export async function query(sql, params = []) {
  const [rows] = await pool.execute(sql, params);
  return rows;
}
