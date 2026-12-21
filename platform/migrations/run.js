import fs from 'node:fs/promises';
import path from 'node:path';
import mysql from 'mysql2/promise';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is required for migrations. No migration was run.');
  process.exit(1);
}

const pool = mysql.createPool({
  uri: url,
  waitForConnections: true,
  connectionLimit: 2,
  maxIdle: 1,
  idleTimeout: 240000,
  enableKeepAlive: true,
  keepAliveInitialDelay: 0,
  multipleStatements: true,
});

try {
  const sql = await fs.readFile(path.join(process.cwd(), 'migrations', '001_init.sql'), 'utf8');
  await pool.query(sql);
  console.log('Applied 001_init.sql');
} finally {
  await pool.end();
}
