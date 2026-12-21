import mysql from 'mysql2/promise';

let pool;

export function getPool() {
  if (pool) return pool;
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  pool = mysql.createPool({
    uri: url,
    waitForConnections: true,
    connectionLimit: Number(process.env.DB_CONNECTION_LIMIT || 8),
    maxIdle: Math.max(1, Number(process.env.DB_MAX_IDLE || 4)),
    idleTimeout: 240000,
    enableKeepAlive: true,
    keepAliveInitialDelay: 0,
    namedPlaceholders: false,
  });
  return pool;
}

export async function query(sql, params = []) {
  const db = getPool();
  if (!db) throw new Error('DATABASE_URL is not configured');
  try {
    return await db.query(sql, params);
  } catch (error) {
    if (/closed|connection|communications|socket/i.test(String(error.message))) {
      return await db.query(sql, params);
    }
    throw error;
  }
}

export async function closePool() {
  if (pool) {
    await pool.end();
    pool = undefined;
  }
}
