import { randomInt } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
if (existsSync('.env')) throw new Error('Já existe .env. As datas foram preservadas.');
const inputIndex = process.argv.indexOf('--participants');
if(inputIndex < 0 || !process.argv[inputIndex+1]) throw new Error('Informe --participants caminho-da-lista-privada.json (array de nomes).');
const names = JSON.parse(readFileSync(process.argv[inputIndex+1],'utf8'));
if(!Array.isArray(names)||!names.length||names.some(n=>typeof n!=='string'||!n.trim())) throw new Error('Lista privada inválida.');
const used = new Set(['01/01/2000']);
function date() {
  let value;
  do { value = new Date(Date.UTC(1960,0,1)+randomInt(18_000)*86_400_000).toISOString().slice(0,10).split('-').reverse().join('/'); } while(used.has(value));
  used.add(value); return value;
}
const adminDate = date();
const participants = names.map(name=>({name,birthDate:date()}));
writeFileSync('.env', `ADMIN_BIRTH_DATE=${adminDate}\nPARTICIPANTS_JSON=${JSON.stringify(participants)}\nDATABASE_SCHEMA=amigo_oculto\n`, {mode:0o600});
mkdirSync('.private',{recursive:true});
writeFileSync('.private/acessos.csv','\ufeffPerfil;Nome;Data de acesso\n'+[['Administrador','familia',adminDate],...participants.map(p=>['Participante',p.name,p.birthDate])].map(row=>row.join(';')).join('\n'),{mode:0o600});
console.log('Configuração privada criada com datas distintas. Consulte .private/acessos.csv.');
