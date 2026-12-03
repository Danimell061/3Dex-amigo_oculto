import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { drawAssignments } from '../server/draw.js';
import { createApp } from '../server/app.js';

test('sorteio respeita restrições direcionais sem autoatribuição ou repetição', () => {
  const ids = Array.from({length:23},(_,i)=>i+1);
  const blocked: [number,number][] = [[5,3],[5,22],[5,23],[5,14],[5,17],[15,13],[19,23],[19,22],[20,23],[20,22],[21,23],[21,22],[17,18]];
  for(let i=0;i<500;i++) {
    const pairs = drawAssignments(ids,blocked);
    assert.equal(pairs.size,23);
    assert.equal(new Set(pairs.values()).size,23);
    for(const [giver,receiver] of pairs) {
      assert.notEqual(giver,receiver);
      assert.ok(ids.includes(receiver));
      assert.ok(!blocked.some(([a,b])=>a===giver&&b===receiver));
    }
  }
});
test('encontra a única solução válida quando há poucas possibilidades', () => {
  const pairs = drawAssignments([1,2,3],[[1,3],[2,1],[3,2]]);
  assert.equal(pairs.get(1),2);assert.equal(pairs.get(2),3);assert.equal(pairs.get(3),1);
});
test('detecta sorteio impossível mesmo quando cada pessoa tem uma opção', () => {
  assert.throws(()=>drawAssignments([1,2,3],[[1,2],[2,1]]),/restrições/);
});
test('API usa restrições persistidas e preserva o resultado se não houver solução', async () => {
  const {app,db}=await createApp({databasePath:':memory:'});
  const agent=request.agent(app); const headers={'X-App-Request':'amigo-oculto'};
  try {
    await agent.post('/api/login').set(headers).send({name:'familia',birthDate:'01/01/2000'}).expect(200);
    await db.prepare('INSERT INTO draw_exclusions (giver_id, receiver_id) VALUES (?, ?)').run(1,2);
    let previous:number|undefined;
    for(let i=0;i<20;i++) {
      const response=await agent.post('/api/admin/draw').set(headers).send({confirm:true,replace:previous!==undefined,expectedRevision:previous}).expect(previous===undefined?201:200);
      previous=response.body.revision;
      const pairs=await db.prepare('SELECT * FROM assignments').all();
      assert.equal(pairs.length,23);
      assert.ok(!pairs.some(p=>p.giver_id===1&&p.receiver_id===2));
    }
    const before=await db.prepare('SELECT * FROM assignments').all();
    for(let receiver=3;receiver<=23;receiver++) await db.prepare('INSERT INTO draw_exclusions (giver_id, receiver_id) VALUES (?, ?)').run(1,receiver);
    const failed=await agent.post('/api/admin/draw').set(headers).send({confirm:true,replace:true,expectedRevision:previous}).expect(409);
    assert.match(failed.body.error,/restrições/);
    assert.deepEqual(await db.prepare('SELECT * FROM assignments').all(),before);
    await agent.delete('/api/admin/participants/1').set(headers).send({confirm:true,expectedName:'Pessoa01'}).expect(200);
    assert.equal((await db.prepare('SELECT COUNT(*) AS count FROM draw_exclusions').get())!.count,0);
  } finally {await db.close();}
});
