import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const headers = { 'X-App-Request': 'amigo-oculto' };
async function setup() {
    const instance = await createApp({ databasePath: ':memory:' });
    const admin = request.agent(instance.app);
    await admin.post('/api/login').set(headers).send({ name: 'familia', birthDate: '01/01/2000' }).expect(200);
    return { ...instance, admin };
}
test('repete sorteio com confirmação explícita e revoga sessões dos participantes', async () => {
    const { app, db, admin } = await setup();
    try {
        const first = (await admin.post('/api/admin/draw').set(headers).send({ confirm: true }).expect(201)).body;
        const p = request.agent(app);
        await p.post('/api/login').set(headers).send({ name: 'Pessoa01', birthDate: '01/01/2000' }).expect(200);
        await p.get('/api/me').expect(200);
        const second = (await admin.post('/api/admin/draw').set(headers).send({ confirm: true, replace: true, expectedRevision: first.revision }).expect(200)).body;
        assert.equal(second.revision, first.revision + 1);
        assert.equal(second.testMode, undefined);
        const pairs = await db.prepare('SELECT giver_id, receiver_id FROM assignments').all();
        assert.equal(pairs.length, 23);
        assert.equal(new Set(pairs.map(p => p.receiver_id)).size, 23);
        assert.ok(pairs.every(p => p.giver_id !== p.receiver_id));
        await p.get('/api/me').expect(401);
        await admin.get('/api/admin/participants').expect(200);
    }
    finally {
        await db.close();
    }
});
test('não altera resultado sem confirmação, com revisão antiga ou por participante', async () => {
    const { app, db, admin } = await setup();
    try {
        const first = (await admin.post('/api/admin/draw').set(headers).send({ confirm: true }).expect(201)).body;
        const before = await db.prepare('SELECT * FROM assignments').all();
        await admin.post('/api/admin/draw').set(headers).send({ confirm: true }).expect(409);
        await admin.post('/api/admin/draw').set(headers).send({ replace: true, expectedRevision: first.revision }).expect(400);
        await admin.post('/api/admin/draw').set(headers).send({ confirm: true, replace: true }).expect(409);
        await admin.post('/api/admin/draw').set(headers).send({ confirm: true, replace: true, expectedRevision: first.revision + 1 }).expect(409);
        const p = request.agent(app);
        await p.post('/api/login').set(headers).send({ name: 'Pessoa06', birthDate: '01/01/2000' }).expect(200);
        await p.post('/api/admin/draw').set(headers).send({ confirm: true, replace: true, expectedRevision: first.revision }).expect(403);
        assert.deepEqual(await db.prepare('SELECT * FROM assignments').all(), before);
    }
    finally {
        await db.close();
    }
});
test('permite refazer quantas vezes quiser com as datas locais cadastradas', async () => {
    const { db, admin } = await setup();
    try {
        const first = (await admin.post('/api/admin/draw').set(headers).send({ confirm: true }).expect(201)).body;
        const second = (await admin.post('/api/admin/draw').set(headers).send({ confirm: true, replace: true, expectedRevision: first.revision }).expect(200)).body;
        assert.equal(second.testMode, undefined);
        assert.equal(second.revision, 2);
        const third = (await admin.post('/api/admin/draw').set(headers).send({ confirm: true, replace: true, expectedRevision: second.revision }).expect(200)).body;
        assert.equal(third.testMode, undefined);
        assert.equal(third.revision, 3);
    }
    finally {
        await db.close();
    }
});
test('duplo clique em refazer substitui no máximo uma vez', async () => {
    const { db, admin } = await setup();
    try {
        const first = (await admin.post('/api/admin/draw').set(headers).send({ confirm: true }).expect(201)).body;
        const payload = { confirm: true, replace: true, expectedRevision: first.revision };
        const responses = await Promise.all([
            admin.post('/api/admin/draw').set(headers).send(payload),
            admin.post('/api/admin/draw').set(headers).send(payload),
        ]);
        assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
        assert.equal((await admin.get('/api/admin/participants')).body.draw.revision, 2);
    }
    finally {
        await db.close();
    }
});
test('falha na gravação de novos pares preserva sorteio anterior e sessões', async () => {
    const { app, db, admin } = await setup();
    try {
        const first = (await admin.post('/api/admin/draw').set(headers).send({ confirm: true }).expect(201)).body;
        const p = request.agent(app);
        await p.post('/api/login').set(headers).send({ name: 'Pessoa06', birthDate: '01/01/2000' }).expect(200);
        const before = await db.prepare('SELECT * FROM assignments').all();
        await db.exec("CREATE TRIGGER simulate_failure BEFORE INSERT ON assignments BEGIN SELECT RAISE(ABORT, 'falha simulada'); END;");
        await admin.post('/api/admin/draw').set(headers).send({ confirm: true, replace: true, expectedRevision: first.revision }).expect(500);
        assert.deepEqual(await db.prepare('SELECT * FROM assignments').all(), before);
        assert.equal((await admin.get('/api/admin/participants')).body.draw.revision, 1);
        await p.get('/api/me').expect(200);
    }
    finally {
        await db.close();
    }
});
test('atualiza banco anterior sem apagar sorteio já salvo', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'amigo-migration-'));
    const databasePath = join(dir, 'old.sqlite');
    const old = new DatabaseSync(databasePath);
    await old.exec('CREATE TABLE draw (id INTEGER PRIMARY KEY CHECK (id = 1), created_at INTEGER NOT NULL, test_mode INTEGER NOT NULL); INSERT INTO draw VALUES (1, 123456789, 1);');
    await old.close();
    const { app, db } = await createApp({ databasePath });
    try {
        const admin = request.agent(app);
        await admin.post('/api/login').set(headers).send({ name: 'familia', birthDate: '01/01/2000' }).expect(200);
        const draw = (await admin.get('/api/admin/participants').expect(200)).body.draw;
        assert.deepEqual(draw, { createdAt: 123456789, revision: 1, pendingCount: 23 });
    }
    finally {
        await db.close();
        rmSync(dir, { recursive: true, force: true });
    }
});
