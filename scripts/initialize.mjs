import { createApp } from '../dist/server/app.js';
if (!process.env.PARTICIPANTS_JSON || !process.env.ADMIN_BIRTH_DATE) throw new Error('Configuração privada não encontrada.');
const { db } = await createApp({ databasePath: process.env.DATABASE_PATH || 'data/amigo.sqlite', databaseUrl: process.env.DATABASE_URL, databaseSchema: process.env.DATABASE_SCHEMA || 'amigo_oculto', adminBirthDate: process.env.ADMIN_BIRTH_DATE, participants: JSON.parse(process.env.PARTICIPANTS_JSON) });
try {
  const people = await db.prepare('SELECT name, birth_date FROM participants').all();
  if (new Set(people.map(p=>p.birth_date)).size !== people.length) throw new Error('Foram encontradas datas repetidas.');
  const draws = (await db.prepare('SELECT COUNT(*) AS count FROM assignments').get()).count;
  console.log(`Banco preparado: ${people.length} participantes, datas distintas, ${draws} resultados já existentes preservados. Nenhum sorteio executado.`);
} finally { await db.close(); }
