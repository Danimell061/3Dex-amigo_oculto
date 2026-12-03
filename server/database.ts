import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import pg from 'pg';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type Row = Record<string, string | number | null>;
export function openDatabase(path: string, connectionString?: string, schema = 'amigo_oculto') {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(schema)) throw new Error('Schema de banco inválido.');
  if (!connectionString && path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const local = connectionString ? null : new DatabaseSync(path);
  const directUrl = connectionString ? new URL(connectionString) : null;
  if (directUrl?.hostname.endsWith('.neon.tech')) {
    // Neon pooler rejects startup search_path; this app uses one direct connection.
    directUrl.hostname = directUrl.hostname.replace('-pooler.', '.');
    directUrl.searchParams.set('sslmode', 'verify-full');
  }
  const pool = directUrl ? new pg.Pool({ connectionString: directUrl.toString(), max: 1, connectionTimeoutMillis: 15_000, options: `-c search_path=${schema}`,
    types: { getTypeParser: (oid, format) => oid === 20 ? Number : pg.types.getTypeParser(oid, format) } }) : null;
  const pgSql = (sql: string) => { let n = 0; return sql.replace(/\?/g, () => `$${++n}`).replace(/BEGIN IMMEDIATE/g, 'BEGIN'); };
  return {
    remote: !!pool,
    async initialize() {
      if (pool) { await pool.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`); }
      else local!.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    },
    async exec(sql: string) { if (pool) await pool.query(pgSql(sql)); else local!.exec(sql); },
    prepare(sql: string) {
      return {
        async all(...args: SQLInputValue[]): Promise<Row[]> {
          if (pool) return (await pool.query(pgSql(sql), args)).rows;
          return local!.prepare(sql).all(...args) as Row[];
        },
        async get(...args: SQLInputValue[]): Promise<Row | undefined> { return (await this.all(...args))[0]; },
        async run(...args: SQLInputValue[]) {
          if (!pool) return local!.prepare(sql).run(...args);
          const query = /^\s*INSERT INTO participants\s/i.test(sql) ? `${sql} RETURNING id` : sql;
          const result = await pool.query(pgSql(query), args);
          return { changes: result.rowCount ?? 0, lastInsertRowid: result.rows[0]?.id ?? 0 };
        },
      };
    },
    async close() { if (pool) await pool.end(); else local!.close(); },
  };
}
