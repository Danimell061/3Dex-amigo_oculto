import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../server/app.js';

const headers = { 'X-App-Request': 'amigo-oculto' };
const people = [{ name: 'Pessoa01', birthDate: '14/03/1985' }, { name: 'Pessoa22', birthDate: '26/10/2001' }, { name: 'Pessoa23', birthDate: '15/12/1970' }];
test('configuração privada aceita datas distintas, inclui novos participantes e não sorteia automaticamente', async () => {
  const { app, db } = await createApp({ databasePath: ':memory:', participants: people, adminBirthDate: '03/04/1980' });
  try {
    const admin = request.agent(app);
    await admin.post('/api/login').set(headers).send({ name: 'familia', birthDate: '03/04/1980' }).expect(200);
    const data = (await admin.get('/api/admin/participants')).body;
    assert.equal(data.participants.length, 3);
    assert.equal(data.provisionalCount, 0);
    assert.equal(data.draw, null);
    for (const person of people) await request(app).post('/api/login').set(headers).send(person).expect(200);
    await admin.post('/api/admin/participants').set(headers).send({ name: 'Outro', birthDate: '14/03/1985' }).expect(409);
    await admin.patch(`/api/admin/participants/${data.participants[1].id}`).set(headers).send({ birthDate: '03/04/1980' }).expect(409);
  } finally { await db.close(); }
});
test('rejeita configuração com datas duplicadas ou iguais ao administrador', async () => {
  await assert.rejects(() => createApp({ databasePath: ':memory:', participants: [people[0], { name: 'Outra', birthDate: '14/03/1985' }] }), /distintas/);
  await assert.rejects(() => createApp({ databasePath: ':memory:', participants: [{ name: 'Outro', birthDate: '01/01/2000' }] }), /distintas|provisóri/);
});
