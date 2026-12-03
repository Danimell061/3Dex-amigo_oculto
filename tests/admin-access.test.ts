import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import request from 'supertest';
import {createApp} from '../server/app.js';
const headers={'X-App-Request':'amigo-oculto'};
test('administrador aceita data misteriosa futura e rejeita datas impossíveis',async()=>{
  const {app,db}=await createApp({databasePath:':memory:',adminBirthDate:'31/12/2099'});
  try {
    await request(app).post('/api/login').set(headers).send({name:'familia',birthDate:'31/12/2099'}).expect(200);
    await request(app).post('/api/login').set(headers).send({name:'familia',birthDate:'31/02/2099'}).expect(401);
    await request(app).post('/api/login').set(headers).send({name:'familia',birthDate:'30/12/2099'}).expect(401);
  } finally {await db.close();}
});
test('alteração privada no banco substitui a data anterior sem expor o segredo',async()=>{
  const {app,db}=await createApp({databasePath:':memory:',adminBirthDate:'03/04/1980'});
  try {
    const hash=createHash('sha256').update('2098-12-31').digest('hex');
    await db.prepare("INSERT INTO app_meta (key,value) VALUES ('admin_date_hash',?)").run(hash);
    await request(app).post('/api/login').set(headers).send({name:'familia',birthDate:'03/04/1980'}).expect(401);
    const response=await request(app).post('/api/login').set(headers).send({name:'familia',birthDate:'31/12/2098'}).expect(200);
    assert.deepEqual(response.body,{role:'admin',name:'familia'});
  } finally {await db.close();}
});
