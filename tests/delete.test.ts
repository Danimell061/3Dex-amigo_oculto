import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.js';
const headers = { 'X-App-Request': 'amigo-oculto' };
async function setup(databasePath = ':memory:') {
    const instance = await createApp({ databasePath, loginLimit: 100 });
    const admin = request.agent(instance.app);
    await admin.post('/api/login').set(headers).send({ name: 'familia', birthDate: '01/01/2000' }).expect(200);
    return { ...instance, admin };
}
test('exclusão é restrita ao admin e exige confirmação do cadastro atual', async () => {
    const { app, db, admin } = await setup();
    try {
        const payload = { confirm: true, expectedName: 'Pessoa01' };
        await request(app).delete('/api/admin/participants/1').set(headers).send(payload).expect(403);
        const p = request.agent(app);
        await p.post('/api/login').set(headers).send({ name: 'Pessoa01', birthDate: '01/01/2000' }).expect(200);
        await p.delete('/api/admin/participants/1').set(headers).send(payload).expect(403);
        await admin.delete('/api/admin/participants/1').set(headers).send({}).expect(400);
        await admin.delete('/api/admin/participants/1').set(headers).send({ confirm: true, expectedName: 'Outro' }).expect(409);
        await admin.delete('/api/admin/participants/999').set(headers).send(payload).expect(404);
        await admin.delete('/api/admin/participants/1').set(headers).send(payload).expect(200);
        assert.equal((await admin.get('/api/admin/participants')).body.participants.length, 22);
        await p.get('/api/me').expect(401);
        await p.post('/api/login').set(headers).send({ name: 'Pessoa01', birthDate: '01/01/2000' }).expect(401);
    }
    finally {
        await db.close();
    }
});
test('excluir participante sorteado invalida todos os pares e permite novo sorteio válido', async () => {
    const { app, db, admin } = await setup();
    try {
        const first = (await admin.post('/api/admin/draw').set(headers).send({ confirm: true }).expect(201)).body;
        const p = request.agent(app);
        await p.post('/api/login').set(headers).send({ name: 'Pessoa03', birthDate: '01/01/2000' }).expect(200);
        const deleted = (await admin.delete('/api/admin/participants/1').set(headers).send({ confirm: true, expectedName: 'Pessoa01' }).expect(200)).body;
        assert.equal(deleted.drawInvalidated, true);
        assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM assignments').get())!.n, 0);
        await p.get('/api/me').expect(401);
        const current = (await admin.get('/api/admin/participants')).body.draw;
        assert.equal(current.pendingCount, 22);
        await admin.post('/api/admin/draw').set(headers).send({ confirm: true, replace: true, expectedRevision: first.revision }).expect(409);
        await admin.post('/api/admin/draw').set(headers).send({ confirm: true, replace: true, expectedRevision: current.revision }).expect(200);
        const pairs = await db.prepare('SELECT giver_id, receiver_id FROM assignments').all();
        assert.equal(pairs.length, 22);
        assert.equal(new Set(pairs.map(r => r.receiver_id)).size, 22);
        assert.ok(pairs.every(r => r.giver_id !== r.receiver_id && r.giver_id !== 1 && r.receiver_id !== 1));
    }
    finally {
        await db.close();
    }
});
test('excluir participante pendente preserva os pares existentes', async () => {
    const { db, admin } = await setup();
    try {
        await admin.post('/api/admin/draw').set(headers).send({ confirm: true }).expect(201);
        const before = await db.prepare('SELECT * FROM assignments').all();
        const person = (await admin.post('/api/admin/participants').set(headers).send({ name: 'Pendente', birthDate: '01/01/2000' }).expect(201)).body;
        const response = await admin.delete(`/api/admin/participants/${person.id}`).set(headers).send({ confirm: true, expectedName: 'Pendente' }).expect(200);
        assert.equal(response.body.drawInvalidated, false);
        assert.deepEqual(await db.prepare('SELECT * FROM assignments').all(), before);
    }
    finally {
        await db.close();
    }
});
test('lista vazia após exclusões não recria participantes ao reiniciar', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'amigo-empty-'));
    const path = join(dir, 'db.sqlite');
    let instance = await setup(path);
    try {
        const people = (await instance.admin.get('/api/admin/participants')).body.participants;
        for (const p of people)
            await instance.admin.delete(`/api/admin/participants/${p.id}`).set(headers).send({ confirm: true, expectedName: p.name }).expect(200);
        await instance.db.close();
        instance = await setup(path);
        assert.equal((await instance.admin.get('/api/admin/participants')).body.participants.length, 0);
        await instance.admin.post('/api/admin/draw').set(headers).send({ confirm: true }).expect(409);
    }
    finally {
        await instance.db.close();
        rmSync(dir, { recursive: true, force: true });
    }
});
