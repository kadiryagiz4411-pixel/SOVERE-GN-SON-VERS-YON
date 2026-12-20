// Local-only PostgreSQL 17 for the rehearsal tests (embedded-postgres). Listens on 127.0.0.1:54329. No remote database is involved.
import EmbeddedPostgres from 'embedded-postgres';
import os from 'node:os';
import path from 'node:path';
const pg = new EmbeddedPostgres({ databaseDir: path.join(os.tmpdir(), 'sov-pgreal-data'), user: 'postgres', password: 'pw', port: 54329, persistent: true, initdbFlags: ['--locale=C', '--encoding=UTF8'], postgresFlags: ['-c', 'max_connections=200', '-c', 'fsync=off'] });
await pg.initialise(); await pg.start();
console.log('SERVER_READY');
process.on('SIGINT', async () => { await pg.stop(); process.exit(0); });
setInterval(() => {}, 1 << 30);
