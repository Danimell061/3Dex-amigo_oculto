import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { createApp } from '../server/app.js';
const headers = { 'X-App-Request': 'amigo-oculto' };
async function setup(options: Record<string, unknown> = {}) {
    return await createApp({ databasePath: ':memory:', ...options });
}
async function admin(app: Awaited<ReturnType<typeof setup>>['app']) {
    const agent = request.agent(app);
    await agent.post('/api/login').set(headers).send({ name: 'familia', birthDate: '01/01/2000' }).expect(200);
    return agent;
}
test('login normaliza acentos, caixa e espaços; não expõe datas nem outros resultados', async () => {
    const { app, db } = await setup();
    try {
        const agent = request.agent(app);
        const response = await agent.post('/api/login').set(headers).send({ name: '  pESSOA02  ', birthDate: '01/01/2000' }).expect(200);
        assert.equal(response.body.name, 'Pessoa02');
        assert.equal(response.body.birthDate, undefined);
        assert.match(response.headers['set-cookie'][0], /HttpOnly/);
        assert.match(response.headers['set-cookie'][0], /SameSite=Strict/);
        await agent.get('/api/me').expect(200);
        await agent.get('/api/admin/participants').expect(403);
        await agent.post('/api/logout').set(headers).expect(204);
        await agent.get('/api/me').expect(401);
        await request(app).post('/api/login').set(headers).send({ name: '  PÉSSOA15  ', birthDate: '01/01/2000' }).expect(200);
    }
    finally {
        await db.close();
    }
});
test('rejeita credenciais inválidas e datas impossíveis sem enumerar nomes', async () => {
    const { app, db } = await setup();
    try {
        for (const body of [{}, { name: 'Pessoa01', birthDate: '31/02/2000' }, { name: 'Pessoa01', birthDate: '02/01/2000' }, { name: 'Inexistente', birthDate: '01/01/2000' }, { name: ['Pessoa01'], birthDate: '01/01/2000' }, { name: 'Pessoa01', birthDate: '1/1/2000' }]) {
            const r = await request(app).post('/api/login').set(headers).send(body).expect(401);
            assert.equal(r.body.error, 'Nome ou data de nascimento incorretos.');
        }
        await request(app).get('/api/me').expect(401);
    }
    finally {
        await db.close();
    }
});
test('admin protegido, edição de datas e invalidação de sessões do participante', async () => {
    const { app, db } = await setup();
    try {
        await request(app).get('/api/admin/participants').expect(403);
        await request(app).post('/api/login').set(headers).send({ name: 'familia', birthDate: '02/01/2000' }).expect(401);
        const a = await admin(app);
        const list = await a.get('/api/admin/participants').expect(200);
        assert.equal(list.body.participants.length, 23);
        assert.equal(list.body.draw, null);
        const p = request.agent(app);
        await p.post('/api/login').set(headers).send({ name: 'Pessoa01', birthDate: '01/01/2000' }).expect(200);
        await a.patch('/api/admin/participants/1').set(headers).send({ birthDate: '29/02/2001' }).expect(400);
        await a.patch('/api/admin/participants/1').set(headers).send({ birthDate: '29/02/2000' }).expect(200);
        await p.get('/api/me').expect(401);
        await p.post('/api/login').set(headers).send({ name: 'Pessoa01', birthDate: '29/02/2000' }).expect(200);
    }
    finally {
        await db.close();
    }
});
test('sorteio é explícito, bijetivo, sem autoatribuição, individual e único', async () => {
    const { app, db } = await setup();
    try {
        const p = request.agent(app);
        await p.post('/api/login').set(headers).send({ name: 'Pessoa01', birthDate: '01/01/2000' }).expect(200);
        assert.equal((await p.get('/api/me')).body.drawReady, false);
        await p.post('/api/admin/draw').set(headers).send({ confirm: true }).expect(403);
        const a = await admin(app);
        await a.post('/api/admin/draw').set(headers).send({}).expect(400);
        await a.post('/api/admin/draw').set(headers).send({ confirm: true }).expect(201);
        const rows = await db.prepare('SELECT giver_id, receiver_id FROM assignments').all();
        assert.equal(rows.length, 23);
        assert.equal(new Set(rows.map(r => r.receiver_id)).size, 23);
        assert.ok(rows.every(r => r.giver_id !== r.receiver_id));
        const me = (await p.get('/api/me?participantId=2').expect(200)).body;
        assert.equal(me.name, 'Pessoa01');
        assert.equal(typeof me.recipient, 'string');
        assert.notEqual(me.recipient, 'Pessoa01');
        assert.equal(me.assignments, undefined);
        await a.post('/api/admin/draw').set(headers).send({ confirm: true }).expect(409);
        assert.deepEqual(await db.prepare('SELECT giver_id, receiver_id FROM assignments').all(), rows);
        const status = (await a.get('/api/admin/participants')).body;
        assert.equal(status.draw.testMode, undefined);
        assert.equal(status.assignments, undefined);
    }
    finally {
        await db.close();
    }
});
test('sorteio e sessão sobrevivem à reabertura do SQLite', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'amigo-test-'));
    const databasePath = join(dir, 'test.sqlite');
    let instance = await setup({ databasePath });
    try {
        const a = await admin(instance.app);
        await a.post('/api/admin/draw').set(headers).send({ confirm: true }).expect(201);
        const r = await request(instance.app).post('/api/login').set(headers).send({ name: 'Pessoa03', birthDate: '01/01/2000' }).expect(200);
        const cookie = r.headers['set-cookie'][0].split(';')[0];
        const before = (await request(instance.app).get('/api/me').set('Cookie', cookie)).body;
        await instance.db.close();
        instance = await setup({ databasePath });
        const after = (await request(instance.app).get('/api/me').set('Cookie', cookie).expect(200)).body;
        assert.deepEqual(after, before);
    }
    finally {
        await instance.db.close();
        rmSync(dir, { recursive: true, force: true });
    }
});
test('limita tentativas de autenticação e exige cabeçalho contra CSRF', async () => {
    const { app, db } = await setup({ loginLimit: 2 });
    try {
        await request(app).post('/api/login').send({}).expect(403);
        await request(app).post('/api/login').set(headers).set('Origin', 'https://malicioso.test').send({ name: 'familia', birthDate: '01/01/2000' }).expect(403);
        for (let i = 0; i < 2; i++)
            await request(app).post('/api/login').set(headers).send({}).expect(401);
        const limited = await request(app).post('/api/login').set(headers).send({}).expect(429);
        assert.ok(limited.headers['retry-after']);
    }
    finally {
        await db.close();
    }
});
test('produção bloqueia seed provisório, admin provisório e sorteio com dados provisórios', async () => {
    await assert.rejects(async () => await setup({ production: true }), /provisóri/i);
    const dir = mkdtempSync(join(tmpdir(), 'amigo-prod-'));
    const databasePath = join(dir, 'test.sqlite');
    const { db } = await setup({ databasePath });
    await db.prepare("UPDATE participants SET birth_date = '1990-02-03', provisional = 0").run();
    await db.prepare("INSERT INTO draw (id, created_at, test_mode) VALUES (1, ?, 1)").run(Date.now());
    await db.close();
    try {
        await assert.rejects(async () => await setup({ databasePath, production: true, adminBirthDate: '03/04/1980' }), /provisóri/i);
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
test('admin edita nomes, impede duplicação e reserva familia para administração', async () => {
    const { app, db } = await setup();
    try {
        const a = await admin(app);
        await a.patch('/api/admin/participants/1').set(headers).send({ name: 'FAMÍLIA', birthDate: '02/03/1980' }).expect(400);
        await a.patch('/api/admin/participants/1').set(headers).send({ name: '  Pessoa02 ', birthDate: '02/03/1980' }).expect(409);
        await a.patch('/api/admin/participants/1').set(headers).send({ name: 'Pessoa01 Silva', birthDate: '02/03/1980' }).expect(200);
        await request(app).post('/api/login').set(headers).send({ name: 'Pessoa01', birthDate: '01/01/2000' }).expect(401);
        await request(app).post('/api/login').set(headers).send({ name: 'Pessoa01 silva', birthDate: '02/03/1980' }).expect(200);
        await a.patch('/api/admin/participants/9999').set(headers).send({ birthDate: '02/03/1980' }).expect(404);
    }
    finally {
        await db.close();
    }
});
test('sessões expiradas ou adulteradas são recusadas', async () => {
    const { app, db } = await setup();
    try {
        const agent = request.agent(app);
        await agent.post('/api/login').set(headers).send({ name: 'Pessoa06', birthDate: '01/01/2000' }).expect(200);
        await db.prepare('UPDATE sessions SET expires_at = ?').run(Date.now() - 1);
        await agent.get('/api/me').expect(401);
        await request(app).get('/api/me').set('Cookie', 'amigo_session=adulterado').expect(401);
    }
    finally {
        await db.close();
    }
});
test('23 sessões consultam exclusivamente seu resultado e repetição simultânea não refaz sorteio', async () => {
    const { app, db } = await setup({ loginLimit: 100 });
    try {
        const a = await admin(app);
        const responses = await Promise.all([
            a.post('/api/admin/draw').set(headers).send({ confirm: true }),
            a.post('/api/admin/draw').set(headers).send({ confirm: true }),
        ]);
        assert.deepEqual(responses.map(r => r.status).sort(), [201, 409]);
        const names = ['Pessoa01', 'Pessoa02', 'Pessoa03', 'Pessoa04', 'Pessoa05', 'Pessoa06', 'Pessoa07', 'Pessoa08', 'Pessoa09', 'Pessoa10', 'Pessoa11', 'Pessoa12', 'Pessoa13', 'Pessoa14', 'Pessoa15', 'Pessoa16', 'Pessoa17', 'Pessoa18', 'Pessoa19', 'Pessoa20', 'Pessoa21', 'Pessoa22', 'Pessoa23'];
        const recipients: string[] = [];
        for (const name of names) {
            const agent = request.agent(app);
            await agent.post('/api/login').set(headers).send({ name, birthDate: '01/01/2000' }).expect(200);
            const me = (await agent.get('/api/me').expect(200)).body;
            assert.equal(me.name, name);
            assert.ok(names.includes(me.recipient));
            assert.notEqual(me.recipient, name);
            recipients.push(me.recipient);
        }
        assert.equal(new Set(recipients).size, 23);
    }
    finally {
        await db.close();
    }
});
test('produção aceita banco preparado, usa cookie Secure e bloqueia datas provisórias', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'amigo-ready-'));
    const databasePath = join(dir, 'test.sqlite');
    const prepared = await setup({ databasePath });
    await prepared.db.prepare("UPDATE participants SET birth_date = '1990-02-03', provisional = 0").run();
    await prepared.db.close();
    await assert.rejects(async () => await setup({ databasePath, production: true }), /Administrador provisório/);
    await assert.rejects(async () => await setup({ databasePath, production: true, adminBirthDate: '03/04/1980' }), /HTTPS/);
    const { app, db } = await setup({ databasePath, production: true, adminBirthDate: '03/04/1980', origin: 'https://familia.example' });
    try {
        const login = await request(app).post('/api/login').set(headers).send({ name: 'familia', birthDate: '03/04/1980' }).expect(200);
        assert.match(login.headers['set-cookie'][0], /Secure/);
        const cookie = login.headers['set-cookie'][0].split(';')[0];
        await request(app).patch('/api/admin/participants/1').set(headers).set('Cookie', cookie).send({ birthDate: '01/01/2000' }).expect(409);
        await request(app).post('/api/admin/participants').set(headers).set('Cookie', cookie).send({ name: 'Nova Pessoa', birthDate: '01/01/2000' }).expect(409);
        await request(app).post('/api/admin/participants').set(headers).set('Cookie', cookie).send({ name: 'Nova Pessoa', birthDate: '02/03/1990' }).expect(201);
        await request(app).post('/api/admin/draw').set(headers).set('Cookie', cookie).send({ confirm: true }).expect(201);
    }
    finally {
        await db.close();
        rmSync(dir, { recursive: true, force: true });
    }
});
