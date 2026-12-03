import React, { useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

type Me = { role: 'admin' | 'participant'; name: string; drawReady?: boolean; recipient?: string | null; provisionalData?: boolean };
type Person = { id: number; name: string; birthDate: string; provisional: boolean };
type AdminData = { participants: Person[]; provisionalCount: number; draw: { createdAt: number; revision: number; pendingCount: number } | null };
class ApiError extends Error { constructor(message: string, public status: number) { super(message); } }
async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method, credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'X-App-Request': 'amigo-oculto' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = response.status === 204 ? null : await response.json();
  if (!response.ok) throw new ApiError(data.error || 'Não foi possível continuar.', response.status);
  return data as T;
}
const message = (error: unknown) => error instanceof Error ? error.message : 'Não foi possível conectar. Tente novamente.';

function Gift({ large = false }: { large?: boolean }) {
  return <svg className={large ? 'gift large' : 'gift'} viewBox="0 0 120 120" fill="none" aria-hidden="true"><path d="M26 56h68v49H26z" fill="currentColor" opacity=".14"/><path d="M26 56h68v49H26zM20 40h80v18H20zM60 40v65" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round"/><path d="M60 40C19 41 29 4 48 23l12 17Zm0 0c41 1 31-36 12-17L60 40Z" stroke="currentColor" strokeWidth="2.5"/><path d="M10 19v10m-5-5h10m92 58v10m-5-5h10M98 12v8m-4-4h8" stroke="#c3a16a" strokeWidth="2" strokeLinecap="round"/></svg>;
}
function Brand() { return <a className="brand" href="/" aria-label="Amigo Oculto da Família, início"><span className="brand-icon">✳</span><span>amigo oculto<span className="brand-small">DA FAMÍLIA</span></span></a>; }
function DateField({ value, onChange, id, disabled = false }: { value: string; onChange: (s: string) => void; id: string; disabled?: boolean }) {
  return <input id={id} name="birthDate" type="text" inputMode="numeric" autoComplete="bday" placeholder="DD/MM/AAAA" maxLength={10} pattern="[0-9]{2}/[0-9]{2}/[0-9]{4}" title="Use o formato DD/MM/AAAA" required value={value} disabled={disabled} onChange={e => {
    const digits = e.target.value.replace(/\D/g, '').slice(0, 8);
    onChange(digits.length > 4 ? `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}` : digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits);
  }} />;
}

function Login({ onLogin }: { onLogin: (me: Me) => void }) {
  const [name, setName] = useState('');
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { await api('/login', 'POST', { name, birthDate: date }); onLogin(await api<Me>('/me')); }
    catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  return <main className="login-layout">
    <section className="intro">
      <span className="eyebrow"><span className="tiny-star">✦</span> NATAL EM FAMÍLIA</span>
      <h1>O melhor presente<br />é estar <em>junto.</em></h1>
      <p>Um pouco de mistério, muito carinho.<br />Vamos celebrar o nosso amigo oculto?</p>
      <div className="illustration"><span className="orbit orbit-one"/><span className="orbit orbit-two"/><Gift large /><span className="spark spark-one">✧</span><span className="spark spark-two">✧</span></div>
      <span className="intro-note">FEITO PARA A NOSSA FAMÍLIA, COM CARINHO.</span>
    </section>
    <section className="login-card" aria-labelledby="login-title">
      <span className="card-kicker">A SURPRESA COMEÇA AQUI</span>
      <h2 id="login-title">Quem está chegando?</h2>
      <p>Entre com seu nome e sua data de nascimento para descobrir quem você tirou.</p>
      <form onSubmit={submit}>
        <label htmlFor="name">Seu nome</label>
        <input id="name" name="name" autoComplete="name" placeholder="Digite seu nome" required maxLength={100} value={name} onChange={e => setName(e.target.value)} disabled={busy} />
        <label htmlFor="birth">Data de nascimento</label>
        <DateField id="birth" value={date} onChange={setDate} disabled={busy} />
        <span className="field-hint">Dia, mês e ano, como no cadastro da família.</span>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? 'Entrando…' : 'Entrar'}</button>
      </form>
      <p className="privacy"><span aria-hidden="true">♧</span> Seu resultado aparece apenas na sua sessão.</p>
    </section>
  </main>;
}

function Reveal({ me, refresh }: { me: Me; refresh: () => Promise<void> }) {
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <main className="reveal-layout"><span className="eyebrow">UM SEGREDO ENTRE NÓS</span><h1>Olá, {me.name}.</h1><p className="subtitle">O carinho já tem destino. Falta descobrir quem é.</p>
    <section className="reveal-card"><Gift />
      {!me.drawReady ? <><h2>A surpresa está a caminho.</h2><p>O sorteio ainda não foi liberado pela família.<br />Volte aqui depois para descobrir seu amigo oculto.</p><button className="primary" disabled={busy} onClick={async () => { setBusy(true); setError(''); try { await refresh(); } catch (e) { setError(message(e)); } finally { setBusy(false); } }}>{busy ? 'Consultando…' : 'Verificar sorteio'}</button></>
        : !revealed ? <><h2>Pronto para descobrir?</h2><p>Escolha um momento só seu.<br />Seu amigo oculto está aqui.</p><button className="primary" disabled={busy} onClick={async () => { setBusy(true); setError(''); try { await refresh(); setRevealed(true); } catch (e) { setError(message(e)); } finally { setBusy(false); } }}>{busy ? 'Consultando…' : 'Revelar meu amigo oculto'}</button></>
          : <><span className="card-kicker">VOCÊ TIROU</span><h2 className="recipient">{me.recipient}</h2><p>Agora é com você: transforme esse segredo<br />em um presente cheio de carinho.</p><button className="secondary" onClick={() => setRevealed(false)}>Esconder resultado</button></>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
    <p className="privacy">Ao terminar, saia da sua conta neste aparelho.</p>
  </main>;
}

function PersonRow({ person, saved, expired, remove }: { person: Person; saved: () => Promise<void>; expired: () => void; remove: () => void }) {
  const [name, setName] = useState(person.name);
  const [date, setDate] = useState(person.birthDate);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState(false);
  useEffect(() => { setName(person.name); setDate(person.birthDate); }, [person]);
  return <form className="person-row" onSubmit={async e => {
    e.preventDefault(); setBusy(true); setFeedback(''); setError(false);
    try { await api(`/admin/participants/${person.id}`, 'PATCH', { name, birthDate: date }); await saved(); setFeedback('Cadastro salvo.'); }
    catch (e) { if (e instanceof ApiError && e.status === 403) expired(); setError(true); setFeedback(message(e)); }
    finally { setBusy(false); }
  }}>
    <div className="person-name"><label htmlFor={`name-${person.id}`}>Nome</label><input id={`name-${person.id}`} value={name} onChange={e => setName(e.target.value)} required maxLength={100} disabled={busy}/></div>
    <div><label htmlFor={`date-${person.id}`}>Nascimento {person.provisional && <span className="badge">Provisório</span>}</label><DateField id={`date-${person.id}`} value={date} onChange={setDate} disabled={busy}/></div>
    <div className="person-actions"><button className="secondary" disabled={busy || (name === person.name && date === person.birthDate)}>{busy ? 'Salvando…' : 'Salvar'}</button><button type="button" className="trash-button" aria-label={`Excluir ${person.name}`} title={`Excluir ${person.name}`} disabled={busy} onClick={remove}><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"/></svg></button></div>
    {feedback && <p className={error ? 'row-feedback error' : 'row-feedback success'} role={error ? 'alert' : 'status'}>{feedback}</p>}
  </form>;
}

function AddPerson({ saved, expired, hasDraw }: { saved: () => Promise<void>; expired: () => void; hasDraw: boolean }) {
  const [name, setName] = useState('');
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  return <section className="add-person" aria-labelledby="add-person-title"><h3 id="add-person-title">Adicionar participante</h3><p>{hasDraw ? 'Quem for adicionado agora participará quando você realizar um novo sorteio.' : 'Preencha o nome e a data de nascimento para incluir mais alguém na família.'}</p>
    <form className="add-person-form" aria-label="Cadastrar participante" onSubmit={async e => {
      e.preventDefault(); setBusy(true); setError(''); setFeedback('');
      try {
        const person = await api<Person>('/admin/participants', 'POST', { name, birthDate: date });
        setName(''); setDate('');
        await saved();
        setFeedback(`${person.name} adicionado. ${hasDraw ? 'Realize um novo sorteio para incluí-lo nos resultados.' : 'Já pode entrar com o nome e a data cadastrados.'}`);
      } catch (e) { if (e instanceof ApiError && e.status === 403) expired(); else setError(message(e)); }
      finally { setBusy(false); }
    }}>
      <div><label htmlFor="new-name">Nome do novo participante</label><input id="new-name" value={name} onChange={e => setName(e.target.value)} required maxLength={100} placeholder="Digite o nome" disabled={busy}/></div>
      <div><label htmlFor="new-birth">Data de nascimento do novo participante</label><DateField id="new-birth" value={date} onChange={setDate} disabled={busy}/></div>
      <button className="secondary" disabled={busy}>{busy ? 'Adicionando…' : 'Adicionar participante'}</button>
    </form>
    {error && <p className="error" role="alert">{error}</p>}
    {feedback && <p className="success" role="status">{feedback}</p>}
  </section>;
}

function DeleteConfirmation({ person, hasDraw, busy, error, cancel, confirm }: {
  person: Person; hasDraw: boolean; busy: boolean; error: string; cancel: () => void; confirm: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { const element = dialog.current!; element.showModal(); return () => element.close(); }, []);
  return <dialog ref={dialog} className="draw-dialog" aria-labelledby="delete-title" aria-describedby="delete-description" onCancel={e => { e.preventDefault(); if (!busy) cancel(); }}>
    <span className="card-kicker">EXCLUIR PARTICIPANTE</span><h2 id="delete-title">Excluir {person.name}?</h2>
    <div id="delete-description"><p>O cadastro será excluído e essa pessoa não poderá mais entrar. Esta ação não pode ser desfeita.</p>{hasDraw && <p>Se essa pessoa já estiver nos resultados, o sorteio atual será invalidado para todos. Você precisará realizar um novo sorteio e avisar a família.</p>}</div>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="dialog-actions"><button className="secondary" autoFocus disabled={busy} onClick={cancel}>Cancelar</button><button className="danger-button" disabled={busy} onClick={confirm}>{busy ? 'Excluindo…' : 'Sim, excluir participante'}</button></div>
  </dialog>;
}

function DrawConfirmation({ replacing, busy, error, cancel, confirm }: {
  replacing: boolean; busy: boolean; error: string; cancel: () => void; confirm: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return <dialog ref={dialog} className="draw-dialog" aria-labelledby="confirm-title" aria-describedby="confirm-description" onCancel={e => { e.preventDefault(); if (!busy) cancel(); }}>
    <span className="card-kicker">{replacing ? 'ATENÇÃO AOS RESULTADOS' : 'SORTEIO DA FAMÍLIA'}</span>
    <h2 id="confirm-title">{replacing ? 'Refazer o sorteio anterior?' : 'Realizar o sorteio?'}</h2>
    <div id="confirm-description">{replacing ? <><p>O sorteio anterior será substituído por um novo sorteio. Os resultados anteriores deixarão de valer.</p><p>Todos os participantes precisarão entrar novamente para consultar o novo resultado. Avise a família, especialmente quem já viu quem tirou.</p></> : <p>Um resultado será salvo para cada participante e ficará disponível para consulta individual.</p>}</div>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="dialog-actions"><button className="secondary" autoFocus disabled={busy} onClick={cancel}>Cancelar</button><button className="primary" disabled={busy} onClick={confirm}>{busy ? 'Sorteando…' : replacing ? 'Sim, refazer sorteio' : 'Confirmar sorteio'}</button></div>
  </dialog>;
}

function Admin({ expired }: { expired: () => void }) {
  const [data, setData] = useState<AdminData | null>(null);
  const [error, setError] = useState('');
  const [confirmation, setConfirmation] = useState<{ revision?: number } | null>(null);
  const [dialogError, setDialogError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<Person | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  async function load() {
    try { setData(await api<AdminData>('/admin/participants')); }
    catch (e) { if (e instanceof ApiError && e.status === 403) expired(); else throw e; }
  }
  useEffect(() => { void load().catch(e => setError(message(e))); }, []);
  async function deletePerson() {
    if (!deleting || deleteBusy) return;
    setDeleteBusy(true); setDeleteError(''); setSuccess('');
    try {
      const result = await api<{ drawInvalidated: boolean }>(`/admin/participants/${deleting.id}`, 'DELETE', { confirm: true, expectedName: deleting.name });
      setDeleting(null);
      await load();
      setSuccess(result.drawInvalidated ? 'Participante excluído. Realize um novo sorteio para todos os participantes restantes.' : 'Participante excluído.');
    } catch (e) { if (e instanceof ApiError && e.status === 403) expired(); else setDeleteError(message(e)); }
    finally { setDeleteBusy(false); }
  }
  async function draw(choice: { revision?: number }) {
    if (busy) return;
    setBusy(true); setError(''); setDialogError(''); setSuccess('');
    try {
      await api('/admin/draw', 'POST', { confirm: true, replace: choice.revision !== undefined, expectedRevision: choice.revision });
      setConfirmation(null);
      await load();
      setSuccess(choice.revision !== undefined ? 'Sorteio refeito. Os resultados anteriores foram substituídos.' : 'Sorteio realizado com sucesso.');
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) expired();
      else if (confirmation) setDialogError(message(e));
      else setError(message(e));
    } finally { setBusy(false); }
  }
  return <main className="admin-layout"><span className="eyebrow">PAINEL DA FAMÍLIA</span><h1>Preparar a surpresa.</h1><p className="subtitle">Administre os participantes e libere o sorteio quando estiver tudo pronto.</p>
    {error && <p className="error" role="alert">{error}</p>}
    {success && <p className="success" role="status">{success}</p>}
    {!data ? <p role="status">Carregando participantes…</p> : <>
      <section className="draw-panel" aria-labelledby="draw-title"><div><span className="card-kicker">SORTEIO DA FAMÍLIA</span><h2 id="draw-title">{data.draw ? data.draw.pendingCount === data.participants.length ? 'Realize um novo sorteio.' : 'Sorteio realizado.' : 'Tudo pronto para sortear?'}</h2><p>{data.participants.length} participantes · {data.draw ? `Último sorteio em ${new Date(data.draw.createdAt).toLocaleString('pt-BR')}` : 'Aguardando o primeiro sorteio'}</p>
        <p className="draw-hint">{data.draw ? 'Você pode realizar um novo sorteio quando quiser. Antes de substituir os resultados, vamos pedir sua confirmação.' : 'Cada pessoa tirará um participante diferente de si.'}</p>
        {!!data.draw?.pendingCount && <div className="test-note inline">{data.draw.pendingCount} participante(s) aguardando inclusão. Realize um novo sorteio para incluir todos.</div>}
        <button className="primary" disabled={busy || data.participants.length < 2} onClick={() => { setDialogError(''); setConfirmation({ revision: data.draw?.revision }); }}>{busy ? 'Sorteando…' : 'Realizar sorteio'}</button>
        {data.participants.length < 2 && <p className="draw-hint">Adicione pelo menos dois participantes para sortear.</p>}
      </div><Gift /></section>
      <section className="participants" aria-labelledby="people-title"><div className="section-heading"><h2 id="people-title">Nossa família</h2><span>{data.participants.length} participantes</span></div>
        <AddPerson saved={load} expired={expired} hasDraw={!!data.draw}/>
        <p>Edite cada cadastro e clique em Salvar. Alterações encerram as sessões daquele participante.</p>
        {data.participants.map(person => <PersonRow key={person.id} person={person} saved={load} expired={expired} remove={() => { setDeleteError(''); setDeleting(person); }} />)}
      </section>
    </>}
    {confirmation && <DrawConfirmation replacing={confirmation.revision !== undefined} busy={busy} error={dialogError} cancel={() => setConfirmation(null)} confirm={() => void draw(confirmation)} />}
    {deleting && <DeleteConfirmation person={deleting} hasDraw={!!data?.draw} busy={deleteBusy} error={deleteError} cancel={() => setDeleting(null)} confirm={() => void deletePerson()} />}
  </main>;
}

function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [leaving, setLeaving] = useState(false);
  async function refresh() {
    try { setMe(await api<Me>('/me')); }
    catch (e) { if (e instanceof ApiError && e.status === 401) setMe(null); else throw e; }
  }
  useEffect(() => { void refresh().catch(e => setError(message(e))).finally(() => setLoading(false)); }, []);
  useEffect(() => {
    if (me?.role !== 'participant') return;
    const check = () => { void refresh().catch(() => {}); };
    const interval = window.setInterval(check, 15_000);
    window.addEventListener('focus', check);
    return () => { window.clearInterval(interval); window.removeEventListener('focus', check); };
  }, [me?.role]);
  return <><header><Brand />{me ? <button className="logout" disabled={leaving} onClick={async () => {
    setLeaving(true); setError('');
    try { await api('/logout', 'POST'); setMe(null); } catch (e) { setError(message(e)); } finally { setLeaving(false); }
  }}>{leaving ? 'Saindo…' : 'Sair da conta'}</button> : <span className="header-note">Pequenos segredos. Grandes sorrisos.</span>}</header>
    {error && <p className="global-error error" role="alert">{error}</p>}
    {loading ? <main className="loading" role="status">Preparando a surpresa…</main> : me?.role === 'admin' ? <Admin expired={() => setMe(null)} /> : me ? <Reveal me={me} refresh={refresh}/> : <Login onLogin={setMe}/>}
    <footer><span>Um presente é bom. Nossa família, melhor ainda.</span><span>AMIGO OCULTO DA FAMÍLIA <span aria-hidden="true">✦</span></span></footer>
  </>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
