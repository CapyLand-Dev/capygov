// Потрібні DATABASE_URL (capygov_app) і MIGRATE_DATABASE_URL (capygov_owner) на порожню тестову базу: scripts/test.sh
import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import postgres from 'postgres';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Invalid, parseAnswers, parseConfig, type ElectionConfig } from '../election.ts';
import { auditHash, checkResults, hashJson, jcs, keyIdOf, outcomeOf, requestMessage, resultsMessage, verifyEd25519, type Results } from '../protocol.ts';
import { applicationsOf, saveApplication, versionsOf, withdrawApplication } from './applications.ts';
import { auditPage, verifyChain } from './audit.ts';
import { addMember, approve, isMember, members, openProposals, propose, removeMember, withdraw } from './cvk.ts';
import { inTx, sql } from './db.ts';
import { candidatesOf, createElection, finalizeDue, getElection, listElections, publishedResults, updateElection } from './elections.ts';
import { acceptResults, authenticate, setPluginKey, sync } from './plugin.ts';

const V = JSON.parse(readFileSync('../test-vectors/vectors.json', 'utf8'));
const owner = postgres(process.env.MIGRATE_DATABASE_URL!, { max: 1, onnotice: () => {} });
const key = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(V.key.seedHex, 'hex')]), format: 'der', type: 'pkcs8' });
const signText = (m: string) => sign(null, Buffer.from(m), key).toString('base64url');

const u = (n: number) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const A = { type: 'cvk' as const, uuid: u(1), nickname: 'CvkA' };
const B = { type: 'cvk' as const, uuid: u(2), nickname: 'CvkB' };
const P3 = { uuid: u(3), nickname: 'Kapi' }, P4 = { uuid: u(4), nickname: 'Bara' }, P5 = { uuid: u(5), nickname: 'Newbie' };
const ID = 'president-2027-01';
let T0 = 0;
const at = (days: number) => new Date(Math.floor((T0 + days * 86_400_000) / 1000) * 1000).toISOString().slice(0, 19) + 'Z';
const config = (over: object = {}): ElectionConfig => ({ ...structuredClone(V.configHash.config), registrationStartsAt: at(1), registrationEndsAt: at(5), candidatesFinalAt: at(8), votingStartsAt: at(12), votingEndsAt: at(13), ...over });
const go = (days: number) => vi.setSystemTime(T0 + days * 86_400_000);
const answers = { program: 'Більше води', rules: true };

let seq = 0;
const poll = (over: object = {}, extra: object = {}) => sync({ seq: ++seq, pluginVersion: '1', elections: [], ...over, ...extra });
const state = async (over: object = {}) => ({ id: ID, state: 'X', configHash: (await getElection(ID))!.configHash, voted: 0, ...over });

beforeAll(async () => { await owner.unsafe(readFileSync('../db/001_init.sql', 'utf8')); });
beforeEach(async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.useRealTimers();
	T0 = Date.now();
	vi.useFakeTimers({ toFake: ['Date'], now: T0 });
	seq = 0;
	await owner.unsafe(`set session_replication_role = replica; truncate audit_log, approvals, proposals, candidates, application_versions, applications, results, elections, sessions, plugin_keys, seen_signatures, cvk_members cascade; update plugin_state set last_seq = 0; set session_replication_role = default`);
	for (const m of [A, B]) await inTx((tx) => addMember(tx, { type: 'system', name: 'cli' }, { uuid: m.uuid, nickname: m.nickname }));
	await setPluginKey(V.key.publicKeyB64url, { type: 'system', name: 'cli' });
});
afterEach(async () => { expect(await verifyChain()).toBeNull(); vi.useRealTimers(); });
afterAll(async () => { await sql.end(); await owner.end(); });

async function schedule(over: object = {}) {
	await createElection(A, config(over));
	const id = await propose(A, { kind: 'SCHEDULE', electionId: ID, configHash: (await getElection(ID, true))!.configHash });
	await approve(B, id);
	await poll({ elections: [await state({ state: 'SCHEDULED' })] });
}
/** Вибори з двома кандидатами, голосування закінчилося. */
async function closed() {
	await schedule();
	go(2);
	await saveApplication(P3, ID, null, answers);
	await saveApplication(P4, ID, null, answers);
	const r = await poll();
	await poll({ checks: r.pendingChecks.map((c) => ({ applicationId: c.applicationId, passed: true })) });
	go(8.1);
	await finalizeDue(new Date());
	go(13.1);
}
async function results(over: Partial<Results> = {}): Promise<{ results: Results; signature: string; keyId: string }> {
	const e = (await getElection(ID))!;
	const r: Results = {
		electionId: ID, configHash: e.configHash, candidatesHash: e.candidatesHash!, pluginVersion: '1', eligible: 10, candidates: await candidatesOf(ID),
		tally: [{ candidateId: u(3), votes: 2 }, { candidateId: u(4), votes: 1 }],
		ballots: [{ code: '11111111-AAA', candidateId: u(3) }, { code: '22222222-BBB', candidateId: u(3) }, { code: '33333333-CCC', candidateId: u(4) }],
		voters: [u(6), u(7), u(8)], ...over
	};
	return { results: r, signature: signText(resultsMessage(r)), keyId: V.key.keyId };
}

describe('протокол', () => {
	it('збігається з векторами', async () => {
		for (const c of V.jcs) expect(jcs(c.input)).toBe(c.canonical);
		expect(await hashJson(V.configHash.config)).toBe(V.configHash.configHash);
		expect(await hashJson(V.candidatesHash.candidates)).toBe(V.candidatesHash.candidatesHash);
		expect(await keyIdOf(V.key.publicKeyB64url)).toBe(V.key.keyId);
		const r = V.request;
		expect(await requestMessage(r.method, r.path, String(r.timestamp), new TextEncoder().encode(r.body))).toBe(r.signingString);
		expect(await verifyEd25519(V.key.publicKeyB64url, r.signingString, r.signature)).toBe(true);
		expect(await verifyEd25519(V.key.publicKeyB64url, r.signingString + ' ', r.signature)).toBe(false);
		expect(await verifyEd25519(V.key.publicKeyB64url, resultsMessage(V.results.results), V.results.signature)).toBe(true);
		for (const { hash, ...entry } of V.audit) expect(await auditHash(entry)).toBe(hash);
	});
	it('config після перевірки не змінює хеш', async () => expect(await hashJson(parseConfig(V.configHash.config))).toBe(V.configHash.configHash));
	it('переможець, нічия, без голосів', () => {
		const t = (a: number, b: number) => outcomeOf({ tally: [{ candidateId: 'a', votes: a }, { candidateId: 'b', votes: b }] } as never).kind;
		expect([t(2, 1), t(2, 2), t(0, 0)]).toEqual(['WINNER', 'TIE', 'NO_VOTES']);
	});
});

describe('налаштування', () => {
	it('вимагає 7 днів і 24 години', () => {
		expect(() => parseConfig(config({ votingStartsAt: at(11.99) }))).toThrow('7 днів');
		expect(() => parseConfig(config({ candidatesFinalAt: at(11.5) }))).toThrow('24 години');
		expect(() => parseConfig({ ...config(), extra: 1 })).toThrow(Invalid);
	});
	it('перевіряє відповіді', () => {
		const f = [{ id: 'l', type: 'LINK' as const, label: 'Сайт', required: false }, { id: 'c', type: 'CHOICE' as const, label: 'Вибір', required: true, options: ['a', 'b'] }];
		expect(parseAnswers(f, { l: 'https://x.ua', c: 'a' })).toEqual({ l: 'https://x.ua', c: 'a' });
		expect(() => parseAnswers(f, { l: 'javascript:alert(1)', c: 'a' })).toThrow('https');
		expect(() => parseAnswers(f, { c: 'z' })).toThrow('зі списку');
		expect(() => parseAnswers(f, { c: 'a', q: 'x' })).toThrow('зайве');
	});
});

describe('подвійне підтвердження', () => {
	it('одна людина не затвердить вибори, після затвердження вони заблоковані', async () => {
		await createElection(A, config());
		expect(await listElections()).toEqual([]);
		expect(await getElection(ID)).toBeNull();
		const id = await propose(A, { kind: 'SCHEDULE', electionId: ID, configHash: (await getElection(ID, true))!.configHash });
		await expect(approve(A, id)).rejects.toThrow('інший член');
		await expect(approve({ ...A, uuid: u(9) }, id)).rejects.toThrow('не член');
		await approve(B, id);
		await expect(approve(B, id)).rejects.toThrow('не діє');
		await expect(updateElection(A, ID, config({ title: 'Інша назва' }))).rejects.toThrow('заблоковано');
		await expect(sql`update elections set config = jsonb_set(config, '{title}', '"Підміна"') where id = ${ID}`).rejects.toThrow('locked');
	});
	it('зміна налаштувань скасовує пропозицію', async () => {
		await createElection(A, config());
		const id = await propose(A, { kind: 'SCHEDULE', electionId: ID, configHash: (await getElection(ID, true))!.configHash });
		await updateElection(A, ID, config({ title: 'Інша назва' }));
		await expect(approve(B, id)).rejects.toThrow('не діє');
		expect(await openProposals()).toEqual([]);
	});
	it('одночасне підтвердження виконується раз', async () => {
		await inTx((tx) => addMember(tx, A, { uuid: u(9), nickname: 'CvkC' }));
		await createElection(A, config());
		const id = await propose(A, { kind: 'SCHEDULE', electionId: ID, configHash: (await getElection(ID, true))!.configHash });
		const r = await Promise.allSettled([approve(B, id), approve({ ...B, uuid: u(9), nickname: 'CvkC' }, id)]);
		expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
	});
	it('склад ЦВК змінює лише консоль, а виключений одразу втрачає права', async () => {
		const cli = { type: 'system' as const, name: 'cli' };
		for (const kind of ['CVK_ADD', 'CVK_REMOVE']) await expect(propose(A, { kind, uuid: B.uuid, nickname: 'Kapi' })).rejects.toThrow('Невідома дія');
		await inTx((tx) => addMember(tx, cli, P3));
		await expect(inTx((tx) => addMember(tx, cli, P3))).rejects.toThrow('уже в ЦВК');
		await createElection(A, config());
		const id = await propose(B, { kind: 'SCHEDULE', electionId: ID, configHash: (await getElection(ID, true))!.configHash });
		await inTx((tx) => removeMember(tx, cli, 'cvkb'));
		await expect(inTx((tx) => removeMember(tx, cli, 'CvkB'))).rejects.toThrow('немає в ЦВК');
		await expect(approve(A, id)).rejects.toThrow('вже не в ЦВК');
		await expect(propose(B, { kind: 'CANCEL', electionId: ID, reason: 'Помилка в датах' })).rejects.toThrow('не член');
		expect((await members()).map((m) => m.nickname).sort()).toEqual(['CvkA', 'Kapi']);
		await inTx((tx) => addMember(tx, cli, B));
		expect(await isMember(B.uuid)).toBe(true);
	});
	it('скасування і відкликання', async () => {
		await schedule();
		const id = await propose(A, { kind: 'CANCEL', electionId: ID, reason: 'Помилка в датах' });
		await expect(withdraw(B, id)).rejects.toThrow('автор');
		await withdraw(A, id);
		await approve(A, await propose(B, { kind: 'CANCEL', electionId: ID, reason: 'Помилка в датах' }));
		expect((await poll()).elections[0]).toMatchObject({ cancelled: true, cancelReason: 'Помилка в датах' });
	});
});

describe('заявки', () => {
	it('подання, правка, перевірка, відмова, зняття, фіксація', async () => {
		await schedule();
		await expect(saveApplication(P3, ID, null, answers)).rejects.toThrow('закрита');
		go(2);
		await expect(saveApplication(P3, ID, null, { program: 'x' })).rejects.toThrow('галочку');
		await saveApplication(P3, ID, null, answers);
		await saveApplication(P3, ID, null, { ...answers, program: 'Ще більше води' });
		await saveApplication(P3, ID, null, { ...answers, program: 'Ще більше води' });
		for (const p of [P4, P5, { uuid: u(6), nickname: 'Gone' }]) await saveApplication(p, ID, null, answers);
		await withdrawApplication({ uuid: u(6), nickname: 'Gone' }, ID);
		await expect(saveApplication({ uuid: u(6), nickname: 'Gone' }, ID, null, answers)).rejects.toThrow('зняли');
		const list = await applicationsOf(ID);
		expect(list.map((a) => a.nickname)).toEqual(['Kapi', 'Bara', 'Newbie', 'Gone']);
		expect(await versionsOf(list[0].id)).toHaveLength(2);

		const r = await poll();
		expect(r.pendingChecks.map((c) => c.uuid)).toEqual([u(3), u(4), u(5)]);
		await poll({ checks: [{ applicationId: list[0].id, passed: true }, { applicationId: list[2].id, passed: false, reason: 'PLAYTIME' }] });
		go(6);
		await expect(saveApplication(P3, ID, null, answers)).rejects.toThrow('закрита');
		go(8.1);
		await finalizeDue(new Date());
		expect((await getElection(ID))!.candidatesHash).toBeNull(); // Bara ще не перевірено
		await approve(B, await propose(A, { kind: 'REJECT_APPLICATION', applicationId: list[1].id, reason: 'Порушення конституції' }));
		await finalizeDue(new Date());
		expect(await candidatesOf(ID)).toEqual([{ id: u(3), nickname: 'Kapi' }]);
		expect((await applicationsOf(ID)).map((a) => a.status)).toEqual(['REGISTERED', 'REJECTED', 'NOT_REGISTERED', 'WITHDRAWN']);
		await expect(withdrawApplication(P3, ID)).rejects.toThrow('зафіксовано');
		expect((await poll()).elections[0].candidates).toHaveLength(1);
		// Тексту відповідей у журналі немає
		expect(JSON.stringify((await auditPage(null, 200, null)).items)).not.toContain('води');
	});
	it('на виборах партій потрібна назва', async () => {
		await schedule({ application: { applicants: 'PARTY', fields: [] } });
		go(2);
		await expect(saveApplication(P3, ID, '', {})).rejects.toThrow('Назва партії');
		await saveApplication(P3, ID, 'Партія Річки', {});
		await poll({ checks: [{ applicationId: (await poll()).pendingChecks[0].applicationId, passed: true }] });
		go(8.1); await finalizeDue(new Date());
		expect(await candidatesOf(ID)).toEqual([{ id: u(3), nickname: 'Kapi', partyName: 'Партія Річки' }]);
	});
});

describe('плагін', () => {
	const request = (over: { ts?: number; body?: string; sent?: string } = {}) => {
		const body = over.body ?? '{"seq":1}';
		const ts = String(over.ts ?? Math.floor(Date.now() / 1000));
		const path = '/api/v1/plugin/sync';
		return requestMessage('POST', path, ts, new TextEncoder().encode(body)).then((m) =>
			authenticate(new Request('http://x' + path, { method: 'POST', body: over.sent ?? body, headers: { 'x-capygov-key-id': V.key.keyId, 'x-capygov-timestamp': ts, 'x-capygov-signature': signText(m) } }), path));
	};
	it('повторний, прострочений і підроблений запит', async () => {
		expect(await request()).toEqual({ seq: 1 });
		await expect(request()).rejects.toMatchObject({ status: 409, code: 'replay' });
		await expect(request({ ts: Math.floor(Date.now() / 1000) - 301 })).rejects.toMatchObject({ code: 'expired' });
		await expect(request({ body: '{"seq":2}', sent: '{"seq":3}' })).rejects.toMatchObject({ code: 'bad_signature' });
		await setPluginKey(Buffer.alloc(32, 7).toString('base64url'), { type: 'system', name: 'cli' });
		await expect(request({ body: '{"seq":9}' })).rejects.toMatchObject({ code: 'bad_signature' });
	});
	it('старий seq не змінює явку, розподіл голосів не приймається', async () => {
		await schedule();
		await poll({ elections: [await state({ voted: 5, eligible: 9 })] });
		await sync({ seq: 1, pluginVersion: '1', elections: [await state({ voted: 2 })] });
		expect(await getElection(ID)).toMatchObject({ voted: 5, eligible: 9 });
		await expect(poll({ elections: [await state({ tally: [1, 2] })] })).rejects.toMatchObject({ code: 'bad_request' });
	});
	it('результати: рано, успіх, повтор, підміна', async () => {
		await closed();
		go(12.5);
		await expect(acceptResults(ID, await results())).rejects.toMatchObject({ code: 'not_closed' });
		expect(await publishedResults(ID)).toBeNull();
		go(13.1);
		const good = await results();
		expect(await acceptResults(ID, good)).toEqual({ status: 'PUBLISHED' });
		expect(await acceptResults(ID, good)).toEqual({ status: 'PUBLISHED' });
		await expect(acceptResults(ID, await results({ eligible: 11 }))).rejects.toMatchObject({ code: 'results_conflict' });
		const p = (await publishedResults(ID))!;
		expect(p.outcome).toEqual({ kind: 'WINNER', winnerIds: [u(3)] });
		expect(checkResults(p.results)).toEqual([]);
		expect(await verifyEd25519(p.publicKey, resultsMessage(p.results), p.signature)).toBe(true);
		await expect(sql`update results set status = 'DISPUTED'`).rejects.toThrow('permission denied');
		await expect(propose(A, { kind: 'CANCEL', electionId: ID, reason: 'Не подобається результат' })).rejects.toThrow('вже не можна');
	});
	it.each([
		['зайвий бюлетень', { voters: [u(6), u(7)] }, 'не дорівнює'],
		['неправильний підсумок', { tally: [{ candidateId: u(3), votes: 1 }, { candidateId: u(4), votes: 2 }] }, 'підсумок'],
		['чужий кандидат', { candidates: [{ id: u(3), nickname: 'Kapi' }, { id: u(4), nickname: 'Pidmina' }] }, 'список кандидатів'],
		['повтор виборця', { voters: [u(6), u(6), u(7)] }, 'виборці повторюються'],
		['інші налаштування', { configHash: '0'.repeat(64) }, 'іншими налаштуваннями']
	])('спір: %s', async (_n, over, reason) => {
		await closed();
		expect(await acceptResults(ID, await results(over as never))).toMatchObject({ status: 'DISPUTED', disputeReason: expect.stringContaining(reason) });
	});
	it('спір: чужий підпис результатів', async () => {
		await closed();
		expect(await acceptResults(ID, { ...(await results()), signature: signText('інше') })).toMatchObject({ status: 'DISPUTED', disputeReason: expect.stringContaining('підпис') });
	});
});

describe('журнал', () => {
	it('зміна старого запису виявляється, застосунок змінити не може', async () => {
		await createElection(A, config());
		await expect(sql`update audit_log set action = 'X'`).rejects.toThrow('permission denied');
		await expect(sql`delete from audit_log`).rejects.toThrow('permission denied');
		const [{ changes }] = await owner`select changes from audit_log where id = 2`;
		const hack = (c: unknown) => owner.begin(async (tx) => { await tx`set local session_replication_role = replica`; await tx`update audit_log set changes = ${tx.json(c as never)} where id = 2`; });
		await hack({ before: {}, after: { nickname: 'Hacker' } });
		expect(await verifyChain()).toBe(2);
		await hack(changes);
	});
	it('одночасні дії не розривають ланцюг; без запису немає зміни', async () => {
		await Promise.all(Array.from({ length: 12 }, (_, i) => createElection(A, config({ electionId: `test-${i}` }))));
		const { items } = await auditPage(null, 100, null);
		expect(items.map((i) => i.id)).toEqual(Array.from({ length: items.length }, (_, i) => items.length - i));
		await expect(createElection({ type: 'cvk', uuid: A.uuid, nickname: null as never }, config({ electionId: 'broken' }))).rejects.toThrow();
		expect(await getElection('broken', true)).toBeNull();
	});
	it('пагінація', async () => {
		const p = await auditPage(null, 2, null);
		expect(p.items).toHaveLength(2);
		expect((await auditPage(p.nextBefore!, 10, null)).items.map((i) => i.id)).toEqual([1]);
	});
});
