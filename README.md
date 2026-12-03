# Amigo Oculto da Família · 0.2.0

React + TypeScript, Express e banco persistente. Interface natalina responsiva. Login por nome digitado e data DD/MM/AAAA; sem lista pública de participantes e sem PIN.

## Participantes e acessos

A lista real de 23 participantes é fornecida exclusivamente pela configuração privada PARTICIPANTS_JSON, fora do repositório público. O administrador é **familia** e não participa do sorteio. Os testes usam nomes sintéticos sem associação com pessoas reais.

As datas são **fictícias e distintas**, usadas como dados de acesso. Não são aniversários reais. O administrador recebe outra data exclusiva. Não existe uma data pública universal; `01/01/2000` serve apenas aos testes legados e é bloqueada na configuração de publicação.

Os acessos reais ficam em `.env`, `.private/acessos.csv` e no banco, nunca no GitHub. Compartilhe cada acesso individualmente. Uma data continua sendo um segredo curto: saber o nome e a data permite entrar como aquela pessoa. Sessões usam tokens aleatórios, hash do token no banco e cookie HttpOnly/SameSite=Strict/Secure em produção. O banco armazena as datas sob acesso administrativo; não o exponha publicamente.

## Executar localmente

Requisito: Node.js 24.16 LTS e npm.

```powershell
npm ci
npm run setup -- --participants .private/participantes.json
npm run dev
```

Abra http://127.0.0.1:5173. Crie `.private/participantes.json` com um array privado de nomes. `npm run setup -- --participants .private/participantes.json` gera, uma única vez, as datas privadas em `.env` e a lista em `.private/acessos.csv`. Se `.env` já existir, não o sobrescreve. **Não gere datas a cada reinício.** Os comandos `dev` e `start` carregam `.env` automaticamente.

Sem DATABASE_URL, o desenvolvimento usa SQLite em `data/amigo.sqlite`. Com DATABASE_URL, usa PostgreSQL no schema `amigo_oculto`. A aplicação serve interface e API juntas após compilar:

```powershell
npm run build
npm start
```

Abra http://127.0.0.1:3001. O modo de produção precisa de `NODE_ENV=production`, conexão PostgreSQL persistente, data privada do administrador e origem HTTPS.

## Regras e administração

- O servidor normaliza acentos, caixa e espaços no nome e valida a data correspondente.
- Apenas o administrador pode cadastrar, editar, excluir e realizar sorteios.
- Novos cadastros e alterações não podem repetir a data de outro participante ou do administrador.
- **Realizar sorteio** é a única modalidade. Cada sorteio é uma bijeção sem autoatribuições; os pares e metadados são gravados em uma transação.
- Pode repetir quantas vezes quiser. O modal alerta que os resultados anteriores serão substituídos. Cancelar não envia a operação.
- A API exige confirmação e a revisão atual ao refazer. Duplo clique e painel antigo não causam duas substituições.
- Novos participantes aguardam o próximo sorteio. Excluir alguém já sorteado invalida os pares, encerra sessões dos participantes e exige novo sorteio.
- Quem participa consulta somente seu resultado. O painel administrativo não lista os pares.
- Não há sorteio automático na instalação ou no deploy.

Restrições direcionais ficam na tabela privada `draw_exclusions`, associadas aos IDs dos participantes. O algoritmo procura uma combinação completa válida, com ordem aleatória; não fica tentando indefinidamente quando as regras impedem uma solução. Se não houver combinação possível, a API responde 409 e preserva os resultados anteriores. Excluir um participante remove também suas restrições. Os nomes reais e a configuração familiar das regras não são publicados no GitHub.

Refazer não desfaz o que alguém já leu: avise todos que o resultado mudou. As datas existentes são atualizadas pela configuração inicial apenas uma vez; reinícios preservam cadastros, exclusões e resultados. Uma lista vazia não é preenchida novamente com o seed.

## Hospedagem gratuita: Render + Neon

O Render Free não preserva arquivos locais após reinícios/redeploys. Por isso, **não use SQLite local em produção**. O PostgreSQL do Neon mantém os dados fora do serviço web. O schema `amigo_oculto` isola as tabelas desta aplicação; não utiliza as tabelas do TTB ou o schema public.

1. Crie um Web Service ou Blueprint no Render usando este repositório e a branch main.
2. Plano **Free**, runtime **Node**, build `npm ci --include=dev && npm run build`, start `npm start`, health check `/health`.
3. Configure os valores privados de `DATABASE_URL`, `ADMIN_BIRTH_DATE` e `PARTICIPANTS_JSON` a partir de `.env`. Não use as datas de teste dos arquivos de testes.
4. Configure `DATABASE_SCHEMA=amigo_oculto`, `NODE_ENV=production`, `HOST=0.0.0.0`, `TRUST_PROXY_HOPS=1` e `NODE_VERSION=24.16.0`.
5. A origem vem automaticamente de `RENDER_EXTERNAL_URL`. Para domínio próprio, defina `APP_ORIGIN` HTTPS exata.

`render.yaml` declara o plano gratuito e os segredos sem seus valores. O adaptador usa conexão TLS direta no Neon, com uma conexão por instância, pois o pooler do Neon não aceita search_path nos parâmetros iniciais. Os testes PostgreSQL usam schema aleatório `amigo_test_*` e nunca as tabelas reais.

O Render gratuito adormece após 15 minutos sem tráfego e pode demorar cerca de um minuto no primeiro acesso. Limites e ofertas podem mudar: [Render Free](https://render.com/docs/free), [planos Neon](https://neon.com/docs/introduction/plans). Este projeto não contrata plano pago automaticamente.

## Configurações privadas

| Variável | Uso |
| --- | --- |
| DATABASE_URL | Conexão PostgreSQL/Neon, somente no servidor |
| DATABASE_SCHEMA | Namespace isolado; padrão amigo_oculto |
| ADMIN_BIRTH_DATE | Data fictícia de acesso do administrador |
| PARTICIPANTS_JSON | Lista privada de objetos name/birthDate; validada sem repetições |
| APP_ORIGIN | Origem HTTPS permitida; usa RENDER_EXTERNAL_URL no Render |
| TRUST_PROXY_HOPS | 1 somente atrás do proxy confiável do Render |
| DATABASE_PATH | SQLite de desenvolvimento |

Nunca publique `.env`, `.private`, banco SQLite, backups ou resultados. Um arquivo CSV privado contém a lista inicial; se o administrador mudar uma data no painel, atualize sua cópia privada correspondente.

A data misteriosa do administrador pode ser futura, desde que seja uma data válida do calendário. Uma alteração administrativa privada pode guardar seu hash SHA-256 na chave `admin_date_hash` de `app_meta`, substituindo o valor inicial do ambiente. A data do administrador não aparece nas respostas da API.

## Testes

```powershell
npm test
npm run build
node scripts/test-postgres-local.mjs
```

O último comando exige DATABASE_URL no `.env` ignorado e testa PostgreSQL em schema temporário. Os demais testes usam bancos temporários e datas fictícias próprias, sem alterar os acessos reais. O GitHub Actions executa testes locais e build. A integração remota fica ignorada quando TEST_DATABASE_URL não é fornecida.

Há rate limiting de **15 tentativas malsucedidas por IP em 15 minutos** e 240 requisições de API por minuto. Logins corretos não consomem a cota de falhas. Contadores são locais ao processo. Requisições de alteração exigem cabeçalho próprio e origem permitida; consultas são parametrizadas e respostas da API usam no-store. As mutações são serializadas nesta instância para preservar as transações.
