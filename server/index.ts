import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import express from 'express';
import { createApp } from './app.js';
const production = process.env.NODE_ENV === 'production';
if (production && !process.env.DATABASE_URL) throw new Error('Produção exige DATABASE_URL persistente.');
const { app, db } = await createApp({
    databasePath: resolve(process.env.DATABASE_PATH || 'data/amigo.sqlite'),
    databaseUrl: process.env.DATABASE_URL,
    databaseSchema: process.env.DATABASE_SCHEMA || 'amigo_oculto',
    participants: process.env.PARTICIPANTS_JSON ? JSON.parse(process.env.PARTICIPANTS_JSON) : undefined,
    production,
    adminBirthDate: process.env.ADMIN_BIRTH_DATE,
    origin: process.env.APP_ORIGIN || process.env.RENDER_EXTERNAL_URL,
    trustProxy: process.env.TRUST_PROXY_HOPS === '1',
});
const client = resolve('dist/client');
app.get('/health', (_req, res) => res.json({ status: 'ok' }));
if (existsSync(client)) {
    app.use(express.static(client));
    app.get('/{*path}', (_req, res) => res.sendFile(resolve(client, 'index.html')));
}
const port = Number(process.env.PORT || 3001);
const host = process.env.HOST || (production ? '0.0.0.0' : '127.0.0.1');
const server = app.listen(port, host, () => console.log(`Amigo Oculto disponível na porta ${port}`));
function shutdown() { server.close(async () => { await db.close(); process.exit(0); }); }
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
