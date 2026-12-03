import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
// This helper reads only the local ignored .env, never prints credentials.
const text = readFileSync('.env','utf8');
const url = text.match(/^DATABASE_URL=(.+)$/m)?.[1]?.trim().replace(/^"|"$/g,'');
if (!url) throw new Error('Configure DATABASE_URL no .env privado.');
const result = spawnSync(process.execPath,['--import','tsx','--test','tests/postgres.test.ts'],{stdio:'inherit',env:{...process.env,TEST_DATABASE_URL:url}});
process.exit(result.status??1);
