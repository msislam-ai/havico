import { firebaseAuth } from '../config/firebase.js';
import { pool, query } from '../config/db.js';
import { asyncHandler, unauthorized } from '../utils/errors.js';
import { defaultWidgetRows } from '../services/widgetPresets.js';
import { createHash } from 'node:crypto';

/** Find the MySQL user for a verified Firebase UID, creating profile, preferences and widgets on first sight. */

async function findOrCreateUser(decoded) {
  const find = () =>
    query(
      'SELECT * FROM users WHERE firebase_uid = ? LIMIT 1',
      [decoded.uid]
    );

  let [user] = await find();
  if (user) return user;

  const uidHash = createHash('sha256')
    .update(decoded.uid)
    .digest();

  const deletedRows = await query(
    `SELECT firebase_uid_hash
     FROM deleted_firebase_uids
     WHERE firebase_uid_hash = ?
     LIMIT 1`,
    [uidHash]
  );

  if (deletedRows.length > 0) {
    throw unauthorized('This account has been deleted');
  }

  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    const [res] = await conn.execute(
      `INSERT IGNORE INTO users
       (firebase_uid, email, full_name, photo_url)
       VALUES (?, ?, ?, ?)`,
      [
        decoded.uid,
        decoded.email ?? null,
        decoded.name ?? null,
        decoded.picture ?? null,
      ]
    );

    if (res.insertId) {
      await conn.execute(
        'INSERT INTO user_preferences (user_id) VALUES (?)',
        [res.insertId]
      );

      for (const w of defaultWidgetRows('general')) {
        await conn.execute(
          `INSERT INTO user_widgets
           (user_id, widget_key, position, visible)
           VALUES (?, ?, ?, ?)`,
          [res.insertId, w.widget_key, w.position, w.visible]
        );
      }
    }

    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  [user] = await find();

  if (!user) {
    throw new Error('User profile could not be retrieved after creation.');
  }

  return user;
}


/**
 * Verifies the Firebase ID token and attaches req.user (the MySQL row).
 * The user id is ONLY ever derived from the verified token, never from the request body or URL.
 */
export const requireAuth = asyncHandler(async (req, _res, next) => {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) throw unauthorized();

  let decoded;
  try {
    decoded = await firebaseAuth().verifyIdToken(token);
  } catch (err) {
    if (/credentials missing/i.test(err.message)) throw err; // server misconfiguration -> 500
    throw unauthorized('Invalid or expired session');
  }
  req.auth = decoded;
  req.user = await findOrCreateUser(decoded);
  next();
});
