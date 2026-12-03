import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../server/app.js';
test('PostgreSQL: schema isolado, sessão, sorteio, reinício e exclusão', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const schema = `amigo_test_${randomBytes(6).toString('hex')}`;
  const options = { databasePath: ':memory:', databaseUrl: process.env.TEST_DATABASE_URL!, databaseSchema: schema, production: true, adminBirthDate: '03/04/1980', origin: 'https://familia.example', participants: [{name:'Pessoa01',birthDate:'14/03/1985'},{name:'Pessoa22',birthDate:'26/10/2001'},{name:'Pessoa23',birthDate:'15/12/1970'}] };
  let instance = await createApp(options);
  const headers = { 'X-App-Request': 'amigo-oculto' };
  const auth = async (name: string, birthDate: string) => {
    const response = await request(instance.app).post('/api/login').set(headers).send({name,birthDate}).expect(200);
    return response.headers['set-cookie'][0].split(';')[0];
  };
  try {
    const adminCookie = await auth('familia', options.adminBirthDate);
    await instance.db.prepare('INSERT INTO draw_exclusions (giver_id, receiver_id) VALUES (?, ?)').run(1,2);
    const first = (await request(instance.app).post('/api/admin/draw').set(headers).set('Cookie',adminCookie).send({confirm:true}).expect(201)).body;
    const p = await auth('Pessoa01','14/03/1985');
    const before = (await request(instance.app).get('/api/me').set('Cookie',p).expect(200)).body;
    assert.notEqual(before.recipient,'Pessoa01');
    assert.notEqual(before.recipient,'Pessoa22');
    await instance.db.close();
    instance = await createApp(options);
    const afterCookie = await auth('Pessoa01','14/03/1985');
    const after = (await request(instance.app).get('/api/me').set('Cookie',afterCookie).expect(200)).body;
    assert.equal(after.recipient,before.recipient);
    const newAdmin = await auth('familia',options.adminBirthDate);
    assert.equal((await instance.db.prepare('SELECT COUNT(*) AS count FROM draw_exclusions').get())!.count,1);
    assert.equal((await instance.db.prepare('SELECT * FROM assignments').all()).length,3);
    await request(instance.app).post('/api/admin/draw').set(headers).set('Cookie',newAdmin).send({confirm:true,replace:true,expectedRevision:first.revision}).expect(200);
    await request(instance.app).delete('/api/admin/participants/1').set(headers).set('Cookie',newAdmin).send({confirm:true,expectedName:'Pessoa01'}).expect(200);
    assert.equal((await instance.db.prepare('SELECT COUNT(*) AS n FROM assignments').get())!.n,0);
  } finally {
    await instance.db.close();
    const cleanupUrl = new URL(process.env.TEST_DATABASE_URL!);
    cleanupUrl.searchParams.set('sslmode','verify-full');
    const pool = new pg.Pool({connectionString:cleanupUrl.toString()});
    if (!/^amigo_test_[a-f0-9]{12}$/.test(schema)) throw new Error('Schema temporário inválido.');
    await pool.query(`DROP SCHEMA ${schema} CASCADE`);
    await pool.end();
  }
});
