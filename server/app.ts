import express, { type Request, type Response, type NextFunction } from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { openDatabase } from './database.js';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { drawAssignments, ImpossibleDrawError } from './draw.js';
const names = ['Pessoa01', 'Pessoa02', 'Pessoa03', 'Pessoa04', 'Pessoa05', 'Pessoa06', 'Pessoa07', 'Pessoa08', 'Pessoa09', 'Pessoa10', 'Pessoa11', 'Pessoa12', 'Pessoa13', 'Pessoa14', 'Pessoa15', 'Pessoa16', 'Pessoa17', 'Pessoa18', 'Pessoa19', 'Pessoa20', 'Pessoa21', 'Pessoa22', 'Pessoa23'];
const placeholder = '2000-01-01';
const cookieName = 'amigo_session';
const sessionDuration = 8 * 60 * 60 * 1000;
const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
function parseDate(value: unknown, allowFuture = false): string | null {
    if (typeof value !== 'string' || !/^\d{2}\/\d{2}\/\d{4}$/.test(value))
        return null;
    const [day, month, year] = value.split('/').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (year < 1900 || (!allowFuture && date.getTime() > Date.now()) || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day)
        return null;
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
const displayDate = (s: string) => s.split('-').reverse().join('/');
type Participant = {
    id: number;
    name: string;
    normalized_name: string;
    birth_date: string;
    provisional: number;
};
type Session = {
    role: 'admin' | 'participant';
    participant_id: number | null;
};
type Draw = {
    created_at: number;
    test_mode: number;
    revision: number;
};
interface Options {
    databasePath: string;
    databaseUrl?: string;
    databaseSchema?: string;
    participants?: {
        name: string;
        birthDate: string;
    }[];
    trustProxy?: boolean;
    production?: boolean;
    adminBirthDate?: string;
    origin?: string;
    loginLimit?: number;
}
export async function createApp(options: Options) {
    const production = options.production ?? false;
    const adminDate = parseDate(options.adminBirthDate ?? '01/01/2000', true);
    if (!adminDate)
        throw new Error('Data do administrador inválida.');
    if (options.participants) {
        const dates = options.participants.map(p => parseDate(p.birthDate));
        const normalizedNames = options.participants.map(p => typeof p.name === 'string' ? normalize(p.name) : '');
        if (!dates.length || dates.some(d => !d || d === placeholder || d === adminDate) || new Set(dates).size !== dates.length || normalizedNames.some(n => !n || n === 'familia') || new Set(normalizedNames).size !== normalizedNames.length)
            throw new Error('Use nomes válidos e datas distintas entre participantes e administrador, sem dados provisórios.');
    }
    const db = openDatabase(options.databasePath, options.databaseUrl, options.databaseSchema);
    await db.initialize();
    await db.exec(`
    CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS participants (
      id ${db.remote ? 'SERIAL' : 'INTEGER'} PRIMARY KEY, name TEXT NOT NULL, normalized_name TEXT NOT NULL UNIQUE,
      birth_date TEXT NOT NULL, provisional INTEGER NOT NULL CHECK (provisional IN (0, 1))
    );
    CREATE TABLE IF NOT EXISTS draw (
      id INTEGER PRIMARY KEY CHECK (id = 1), created_at BIGINT NOT NULL, test_mode INTEGER NOT NULL CHECK (test_mode IN (0, 1)), revision INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS assignments (
      giver_id INTEGER PRIMARY KEY REFERENCES participants(id), receiver_id INTEGER NOT NULL UNIQUE REFERENCES participants(id),
      CHECK (giver_id != receiver_id)
    );
    CREATE TABLE IF NOT EXISTS draw_exclusions (
      giver_id INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
      receiver_id INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
      PRIMARY KEY (giver_id, receiver_id), CHECK (giver_id != receiver_id)
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, role TEXT NOT NULL CHECK (role IN ('admin','participant')),
      participant_id INTEGER REFERENCES participants(id), expires_at BIGINT NOT NULL,
      CHECK ((role = 'admin' AND participant_id IS NULL) OR (role = 'participant' AND participant_id IS NOT NULL))
    );
  `);
    // Preserve existing databases and results while adding redraw version checks.
    if (!db.remote && !(await db.prepare('PRAGMA table_info(draw)').all()).some(column => column.name === 'revision')) {
        await db.exec('ALTER TABLE draw ADD COLUMN revision INTEGER NOT NULL DEFAULT 1');
    }
    if (options.participants && !await db.prepare("SELECT key FROM app_meta WHERE key = 'access-dates-v2'").get()) {
        await db.exec('BEGIN IMMEDIATE');
        try {
            for (const person of options.participants) {
                const existing = await db.prepare('SELECT id FROM participants WHERE normalized_name = ?').get(normalize(person.name));
                if (existing)
                    await db.prepare('UPDATE participants SET birth_date = ?, provisional = 0 WHERE id = ?').run(parseDate(person.birthDate)!, existing.id);
                else
                    await db.prepare('INSERT INTO participants (name, normalized_name, birth_date, provisional) VALUES (?, ?, ?, 0)').run(person.name, normalize(person.name), parseDate(person.birthDate)!);
            }
            await db.prepare('DELETE FROM sessions').run();
            await db.prepare('UPDATE draw SET revision = revision + 1 WHERE id = 1').run();
            await db.prepare("INSERT INTO app_meta (key, value) VALUES ('access-dates-v2', '1')").run();
            await db.exec('CREATE UNIQUE INDEX IF NOT EXISTS participant_birth_unique ON participants(birth_date)');
            await db.exec('COMMIT');
        }
        catch (error) {
            await db.exec('ROLLBACK');
            await db.close();
            throw error;
        }
    }
    const uniqueDates = !!options.participants || !!await db.prepare("SELECT key FROM app_meta WHERE key = 'access-dates-v2'").get();
    // Seed only an empty database; never overwrite dates or results on restart.
    if (!await db.prepare("SELECT key FROM app_meta WHERE key = 'seeded'").get()) {
        await db.exec('BEGIN IMMEDIATE');
        try {
            const insert = db.prepare('INSERT INTO participants (name, normalized_name, birth_date, provisional) VALUES (?, ?, ?, 1)');
            if ((await db.prepare('SELECT COUNT(*) AS count FROM participants').get())!.count === 0) {
                for (const name of names)
                    await insert.run(name, normalize(name), placeholder);
            }
            await db.prepare("INSERT INTO app_meta (key, value) VALUES ('seeded', '1')").run();
            await db.exec('COMMIT');
        }
        catch (error) {
            await db.exec('ROLLBACK');
            await db.close();
            throw error;
        }
    }
    async function provisionalCount() {
        return (await db.prepare('SELECT COUNT(*) AS count FROM participants WHERE provisional = 1 OR birth_date = ?').get(placeholder))!.count as number;
    }
    const drawStatus = async () => await db.prepare('SELECT created_at, test_mode, revision FROM draw WHERE id = 1').get() as Draw | undefined;
    if (production) {
        const reason = await provisionalCount() ? 'Existem datas provisórias. Corrija-as no ambiente local antes de produção.'
            : adminDate === placeholder ? 'Administrador provisório: configure ADMIN_BIRTH_DATE antes de produção.'
                : (await drawStatus())?.test_mode ? 'Sorteio criado com dados provisórios. Atualize as datas e realize novamente antes de produção.' : null;
        if (reason) {
            await db.close();
            throw new Error(reason);
        }
        if (!options.origin?.startsWith('https://')) {
            await db.close();
            throw new Error('APP_ORIGIN deve usar HTTPS em produção.');
        }
        // Never promote development sessions to production sessions.
        await db.prepare('DELETE FROM sessions').run();
    }
    const app = express();
    async function matchesAdminDate(date: string) {
        const stored = await db.prepare("SELECT value FROM app_meta WHERE key = 'admin_date_hash'").get();
        const expected = stored ? String(stored.value) : hash(adminDate!);
        return /^[a-f0-9]{64}$/.test(expected) && timingSafeEqual(Buffer.from(hash(date)), Buffer.from(expected));
    }
    if (options.trustProxy)
        app.set('trust proxy', 1);
    let requestTail = Promise.resolve();
    function serialized(handler: (req: Request, res: Response) => Promise<unknown>, adminOnly: boolean) {
        return async (req: Request, res: Response) => {
            const previous = requestTail;
            let release!: () => void;
            requestTail = new Promise<void>(resolve => { release = resolve; });
            await previous;
            try {
                if (adminOnly && (await session(req))?.role !== 'admin')
                    return res.status(403).json({ error: 'Acesso restrito ao administrador.' });
                return await handler(req, res);
            }
            finally {
                release();
            }
        };
    }
    app.disable('x-powered-by');
    app.use(helmet({ strictTransportSecurity: production ? undefined : false }));
    app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
    app.use('/api', rateLimit({ windowMs: 60000, limit: 240, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'Muitas solicitações. Aguarde um minuto.' } }));
    app.use('/api', (req, res, next) => {
        if (['GET', 'HEAD', 'OPTIONS'].includes(req.method))
            return next();
        const allowedOrigins = production ? [options.origin!] : [options.origin, 'http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:3001', 'http://127.0.0.1:3001'].filter(Boolean);
        if (req.get('X-App-Request') !== 'amigo-oculto' || (req.get('Origin') && !allowedOrigins.includes(req.get('Origin')))) {
            return res.status(403).json({ error: 'Solicitação não autorizada.' });
        }
        next();
    });
    app.use(express.json({ limit: '4kb' }));
    function token(req: Request) {
        const raw = req.headers.cookie?.split(';').map(s => s.trim()).find(s => s.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
        return raw && /^[a-f0-9]{64}$/.test(raw) ? raw : null;
    }
    async function session(req: Request): Promise<Session | undefined> {
        const raw = token(req);
        if (!raw)
            return undefined;
        return await db.prepare('SELECT role, participant_id FROM sessions WHERE token_hash = ? AND expires_at > ?').get(hash(raw), Date.now()) as Session | undefined;
    }
    async function invalidate(req: Request) {
        const raw = token(req);
        if (raw)
            await db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash(raw));
    }
    async function requireAdmin(req: Request, res: Response, next: NextFunction) {
        if ((await session(req))?.role !== 'admin')
            return res.status(403).json({ error: 'Acesso restrito ao administrador.' });
        next();
    }
    const cookieOptions = { httpOnly: true, sameSite: 'strict' as const, secure: production, path: '/' };
    const loginLimiter = rateLimit({ windowMs: 15 * 60000, limit: options.loginLimit ?? 15, skipSuccessfulRequests: true, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'Muitas tentativas. Tente novamente em 15 minutos.' } });
    app.post('/api/login', loginLimiter, serialized(async (req, res) => {
        const { name, birthDate } = req.body ?? {};
        const normalized = typeof name === 'string' && name.length <= 100 ? normalize(name) : '';
        const date = parseDate(birthDate, normalized === 'familia');
        const isAdmin = normalized === 'familia' && !!date && await matchesAdminDate(date);
        const participant = normalized && date && !isAdmin ? await db.prepare('SELECT * FROM participants WHERE normalized_name = ? AND birth_date = ?').get(normalized, date) as Participant | undefined : undefined;
        if (!isAdmin && !participant)
            return res.status(401).json({ error: 'Nome ou data de nascimento incorretos.' });
        await invalidate(req);
        await db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
        const value = randomBytes(32).toString('hex');
        const role = isAdmin ? 'admin' : 'participant';
        await db.prepare('INSERT INTO sessions (token_hash, role, participant_id, expires_at) VALUES (?, ?, ?, ?)').run(hash(value), role, participant?.id ?? null, Date.now() + sessionDuration);
        res.cookie(cookieName, value, { ...cookieOptions, maxAge: sessionDuration });
        return res.json({ role, name: isAdmin ? 'familia' : participant!.name });
    }, false));
    app.post('/api/logout', serialized(async (req, res) => {
        await invalidate(req);
        res.clearCookie(cookieName, cookieOptions).status(204).end();
    }, false));
    app.get('/api/me', serialized(async (req, res) => {
        const current = await session(req);
        if (!current)
            return res.status(401).json({ error: 'Entre para continuar.' });
        if (current.role === 'admin')
            return res.json({ role: 'admin', name: 'familia' });
        const participant = await db.prepare('SELECT name FROM participants WHERE id = ?').get(current.participant_id!);
        if (!participant)
            return res.status(401).json({ error: 'Entre para continuar.' });
        const recipient = await db.prepare('SELECT p.name FROM assignments a JOIN participants p ON p.id = a.receiver_id WHERE a.giver_id = ?').get(current.participant_id!);
        const draw = await drawStatus();
        return res.json({ role: 'participant', name: participant.name, drawReady: !!recipient, provisionalData: !!draw?.test_mode, recipient: recipient?.name ?? null });
    }, false));
    app.get('/api/admin/participants', serialized(async (_req, res) => {
        const participants = await db.prepare('SELECT * FROM participants ORDER BY id').all() as Participant[];
        const draw = await drawStatus();
        const pendingCount = (await db.prepare('SELECT COUNT(*) AS count FROM participants p WHERE NOT EXISTS (SELECT 1 FROM assignments a WHERE a.giver_id = p.id)').get())!.count as number;
        res.json({ participants: participants.map(p => ({ id: p.id, name: p.name, birthDate: displayDate(p.birth_date), provisional: !!p.provisional || p.birth_date === placeholder })), provisionalCount: await provisionalCount(), draw: draw ? { createdAt: draw.created_at, revision: draw.revision, pendingCount } : null });
    }, true));
    app.post('/api/admin/participants', serialized(async (req, res) => {
        const date = parseDate(req.body?.birthDate);
        const name = typeof req.body?.name === 'string' ? req.body.name.trim().replace(/\s+/g, ' ') : '';
        if (!date || !name || name.length > 100 || normalize(name) === 'familia')
            return res.status(400).json({ error: 'Informe nome válido e data no formato DD/MM/AAAA. O nome familia é reservado.' });
        if (production && date === placeholder)
            return res.status(409).json({ error: 'Datas provisórias são bloqueadas em produção.' });
        if (uniqueDates && (await matchesAdminDate(date) || await db.prepare('SELECT id FROM participants WHERE birth_date = ?').get(date)))
            return res.status(409).json({ error: 'Essa data já está em uso. Escolha uma data distinta.' });
        await db.exec('BEGIN IMMEDIATE');
        try {
            if (await db.prepare('SELECT id FROM participants WHERE normalized_name = ?').get(normalize(name))) {
                await db.exec('ROLLBACK');
                return res.status(409).json({ error: 'Já existe um participante com esse nome.' });
            }
            const result = await db.prepare('INSERT INTO participants (name, normalized_name, birth_date, provisional) VALUES (?, ?, ?, ?)').run(name, normalize(name), date, Number(date === placeholder));
            // A modal opened before this addition must be reviewed again for the new roster.
            await db.prepare('UPDATE draw SET revision = revision + 1 WHERE id = 1').run();
            await db.exec('COMMIT');
            res.status(201).json({ id: Number(result.lastInsertRowid), name, birthDate: displayDate(date), provisional: date === placeholder });
        }
        catch (error) {
            await db.exec('ROLLBACK');
            throw error;
        }
    }, true));
    app.patch('/api/admin/participants/:id', serialized(async (req, res) => {
        const id = Number(req.params.id);
        const participant = Number.isSafeInteger(id) ? await db.prepare('SELECT * FROM participants WHERE id = ?').get(id) as Participant | undefined : undefined;
        if (!participant)
            return res.status(404).json({ error: 'Participante não encontrado.' });
        const date = parseDate(req.body?.birthDate);
        const name = req.body?.name === undefined ? participant.name : typeof req.body.name === 'string' ? req.body.name.trim().replace(/\s+/g, ' ') : '';
        if (!date || !name || name.length > 100 || normalize(name) === 'familia')
            return res.status(400).json({ error: 'Informe nome válido e data real no formato DD/MM/AAAA. O nome familia é reservado.' });
        if (production && date === placeholder)
            return res.status(409).json({ error: 'Datas provisórias são bloqueadas em produção.' });
        if (uniqueDates && (await matchesAdminDate(date) || await db.prepare('SELECT id FROM participants WHERE birth_date = ? AND id != ?').get(date, id)))
            return res.status(409).json({ error: 'Essa data já está em uso. Escolha uma data distinta.' });
        const duplicate = await db.prepare('SELECT id FROM participants WHERE normalized_name = ? AND id != ?').get(normalize(name), id);
        if (duplicate)
            return res.status(409).json({ error: 'Já existe um participante com esse nome.' });
        await db.exec('BEGIN IMMEDIATE');
        try {
            await db.prepare('UPDATE participants SET name = ?, normalized_name = ?, birth_date = ?, provisional = ? WHERE id = ?').run(name, normalize(name), date, Number(date === placeholder), id);
            await db.prepare('DELETE FROM sessions WHERE participant_id = ?').run(id);
            await db.exec('COMMIT');
        }
        catch (error) {
            await db.exec('ROLLBACK');
            throw error;
        }
        res.json({ ok: true });
    }, true));
    app.delete('/api/admin/participants/:id', serialized(async (req, res) => {
        if (req.body?.confirm !== true)
            return res.status(400).json({ error: 'Confirme a exclusão do participante.' });
        const id = Number(req.params.id);
        if (!Number.isSafeInteger(id) || id <= 0)
            return res.status(404).json({ error: 'Participante não encontrado.' });
        await db.exec('BEGIN IMMEDIATE');
        try {
            const person = await db.prepare('SELECT name FROM participants WHERE id = ?').get(id);
            if (!person) {
                await db.exec('ROLLBACK');
                return res.status(404).json({ error: 'Participante não encontrado.' });
            }
            if (req.body.expectedName !== person.name) {
                await db.exec('ROLLBACK');
                return res.status(409).json({ error: 'O cadastro foi atualizado. Atualize o painel antes de excluir.' });
            }
            const drawInvalidated = !!await db.prepare('SELECT giver_id FROM assignments WHERE giver_id = ? OR receiver_id = ?').get(id, id);
            if (drawInvalidated) {
                await db.prepare('DELETE FROM assignments').run();
                await db.prepare("DELETE FROM sessions WHERE role = 'participant'").run();
            }
            else {
                await db.prepare('DELETE FROM sessions WHERE participant_id = ?').run(id);
            }
            await db.prepare('DELETE FROM participants WHERE id = ?').run(id);
            await db.prepare('UPDATE draw SET revision = revision + 1 WHERE id = 1').run();
            await db.exec('COMMIT');
            res.json({ ok: true, drawInvalidated });
        }
        catch (error) {
            await db.exec('ROLLBACK');
            throw error;
        }
    }, true));
    app.post('/api/admin/draw', serialized(async (req, res) => {
        if (req.body?.confirm !== true)
            return res.status(400).json({ error: 'Confirme o sorteio antes de continuar.' });
        await db.exec('BEGIN IMMEDIATE');
        try {
            const previous = await drawStatus();
            if (previous && (req.body.replace !== true || req.body.expectedRevision !== previous.revision)) {
                await db.exec('ROLLBACK');
                return res.status(409).json({ error: 'Já existe um sorteio ou ele foi atualizado. Atualize o painel e confirme a substituição do resultado atual.' });
            }
            if (!previous && req.body.replace === true) {
                await db.exec('ROLLBACK');
                return res.status(409).json({ error: 'O sorteio anterior não foi encontrado. Atualize o painel.' });
            }
            const hasProvisionalData = await provisionalCount() > 0;
            if (production && hasProvisionalData) {
                await db.exec('ROLLBACK');
                return res.status(409).json({ error: 'Datas provisórias são bloqueadas em produção.' });
            }
            const people = (await db.prepare('SELECT id FROM participants ORDER BY id').all()).map(p => p.id as number);
            if (people.length < 2) {
                await db.exec('ROLLBACK');
                return res.status(409).json({ error: 'São necessários ao menos dois participantes.' });
            }
            const exclusions = (await db.prepare('SELECT giver_id, receiver_id FROM draw_exclusions').all()).map(row=>[row.giver_id as number,row.receiver_id as number] as const);
            let pairs: Map<number,number>;
            try { pairs = drawAssignments(people,exclusions); }
            catch(error) {
                if(error instanceof ImpossibleDrawError) { await db.exec('ROLLBACK'); return res.status(409).json({error:error.message}); }
                throw error;
            }
            const createdAt = Date.now();
            const revision = (previous?.revision ?? 0) + 1;
            if (previous) {
                await db.prepare('DELETE FROM assignments').run();
                await db.prepare('UPDATE draw SET created_at = ?, test_mode = ?, revision = ? WHERE id = 1').run(createdAt, Number(hasProvisionalData), revision);
                await db.prepare("DELETE FROM sessions WHERE role = 'participant'").run();
            }
            else {
                // Legacy column name retained for existing databases: records provisional data only.
                await db.prepare('INSERT INTO draw (id, created_at, test_mode, revision) VALUES (1, ?, ?, ?)').run(createdAt, Number(hasProvisionalData), revision);
            }
            const insert = db.prepare('INSERT INTO assignments (giver_id, receiver_id) VALUES (?, ?)');
            for (const [id, receiver] of pairs)
                await insert.run(id, receiver);
            await db.exec('COMMIT');
            res.status(previous ? 200 : 201).json({ createdAt, revision });
        }
        catch (error) {
            await db.exec('ROLLBACK');
            throw error;
        }
    }, true));
    app.use('/api', (_req, res) => { res.status(404).json({ error: 'Recurso não encontrado.' }); });
    app.use((error: {
        status?: number;
        type?: string;
    }, _req: Request, res: Response, _next: NextFunction) => {
        const status = error.status === 400 || error.status === 413 ? error.status : 500;
        res.status(status).json({ error: status === 500 ? 'Não foi possível concluir. Tente novamente.' : 'Solicitação inválida.' });
    });
    return { app, db };
}
