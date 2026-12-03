import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../server/app.js';
const headers = { 'X-App-Request': 'amigo-oculto' };
async function setup() {
    const instance = await createApp({ databasePath: ':memory:' });
    const admin = request.agent(instance.app);
    await admin.post('/api/login').set(headers).send({ name: 'familia', birthDate: '01/01/2000' }).expect(200);
    return { ...instance, admin };
}
test('apenas administrador adiciona participante com nome e data válidos e login imediato', async () => {
    const { app, db, admin } = await setup();
    try {
        const body = { name: '  Maria   Clara ', birthDate: '23/05/1990' };
        await request(app).post('/api/admin/participants').set(headers).send(body).expect(403);
        const p = request.agent(app);
        await p.post('/api/login').set(headers).send({ name: 'Pessoa01', birthDate: '01/01/2000' }).expect(200);
        await p.post('/api/admin/participants').set(headers).send(body).expect(403);
        const created = (await admin.post('/api/admin/participants').set(headers).send(body).expect(201)).body;
        assert.equal(created.name, 'Maria Clara');
        assert.equal(created.birthDate, '23/05/1990');
        const list = (await admin.get('/api/admin/participants').expect(200)).body;
        assert.equal(list.participants.length, 24);
        const newPerson = request.agent(app);
        await newPerson.post('/api/login').set(headers).send({ name: 'maria clara', birthDate: '23/05/1990' }).expect(200);
        assert.equal((await newPerson.get('/api/me')).body.drawReady, false);
    }
    finally {
        await db.close();
    }
});
test('cadastro rejeita duplicados normalizados, nome reservado, vazio e datas impossíveis', async () => {
    const { db, admin } = await setup();
    try {
        for (const body of [{}, { name: '', birthDate: '01/01/2000' }, { name: 'Nova', birthDate: '31/02/2000' }, { name: 'FAMÍLIA', birthDate: '01/01/2000' }, { name: ['Nova'], birthDate: '01/01/2000' }]) {
            await admin.post('/api/admin/participants').set(headers).send(body).expect(400);
        }
        await admin.post('/api/admin/participants').set(headers).send({ name: '  Pessoa02 ', birthDate: '02/03/1990' }).expect(409);
        assert.equal((await admin.get('/api/admin/participants')).body.participants.length, 23);
    }
    finally {
        await db.close();
    }
});
test('novos participantes aguardam novo sorteio e entram na bijeção após confirmação', async () => {
    const { app, db, admin } = await setup();
    try {
        const first = (await admin.post('/api/admin/draw').set(headers).send({ confirm: true }).expect(201)).body;
        const before = await db.prepare('SELECT * FROM assignments').all();
        await admin.post('/api/admin/participants').set(headers).send({ name: 'Maria Clara', birthDate: '01/01/2000' }).expect(201);
        assert.deepEqual(await db.prepare('SELECT * FROM assignments').all(), before);
        const p = request.agent(app);
        await p.post('/api/login').set(headers).send({ name: 'Maria Clara', birthDate: '01/01/2000' }).expect(200);
        const waiting = (await p.get('/api/me').expect(200)).body;
        assert.equal(waiting.drawReady, false);
        assert.equal(waiting.recipient, null);
        const current = (await admin.get('/api/admin/participants')).body.draw;
        assert.equal(current.pendingCount, 1);
        await admin.post('/api/admin/draw').set(headers).send({ confirm: true, replace: true, expectedRevision: first.revision }).expect(409);
        await admin.post('/api/admin/draw').set(headers).send({ confirm: true, replace: true, expectedRevision: current.revision }).expect(200);
        const pairs = await db.prepare('SELECT giver_id, receiver_id FROM assignments').all();
        assert.equal(pairs.length, 24);
        assert.equal(new Set(pairs.map(p => p.receiver_id)).size, 24);
        assert.ok(pairs.every(p => p.giver_id !== p.receiver_id));
        await p.post('/api/login').set(headers).send({ name: 'Maria Clara', birthDate: '01/01/2000' }).expect(200);
        assert.equal((await p.get('/api/me')).body.drawReady, true);
        assert.equal((await admin.get('/api/admin/participants')).body.draw.pendingCount, 0);
    }
    finally {
        await db.close();
    }
});
