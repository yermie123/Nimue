import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { getEnv } from '../env.js';

const { Pool } = pg;

const MIGRATION_LOCK_ID = 782341237;

export async function runMigrations(databaseUrl?: string): Promise<void> {
  const url = databaseUrl ?? process.env.DATABASE_URL ?? getEnv().DATABASE_URL;
  const here = dirname(fileURLToPath(import.meta.url));
  const migrationsDir = resolve(here, '../../drizzle');
  const pool = new Pool({ connectionString: url });
  try {
    await pool.query(`create table if not exists "__nimue_migrations" (
      "name" text primary key,
      "applied_at" timestamptz not null default now()
    )`);
    const files = (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        // Serialise concurrent migration runners (e.g. parallel test workers).
        await client.query('select pg_advisory_xact_lock($1)', [MIGRATION_LOCK_ID]);
        const existing = await client.query('select 1 from "__nimue_migrations" where name = $1', [
          file,
        ]);
        if (existing.rowCount && existing.rowCount > 0) {
          await client.query('commit');
          continue;
        }
        const sql = await readFile(join(migrationsDir, file), 'utf8');
        await client.query(sql);
        await client.query('insert into "__nimue_migrations" (name) values ($1)', [file]);
        await client.query('commit');
        console.log(`[migrate] applied ${file}`);
      } catch (err) {
        await client.query('rollback');
        throw err;
      } finally {
        client.release();
      }
    }
  } finally {
    await pool.end();
  }
}

const isDirectRun = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);

if (isDirectRun) {
  runMigrations().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
