import { statusAt, type ElectionConfig } from '../election.ts';
import { checkResults, hashJson, keyIdOf, outcomeOf, requestMessage, resultsMessage, sha256, verifyEd25519, type Results } from '../protocol.ts';
import { audit, type Actor } from './audit.ts';
import { inTx, json, sql, utc, type Tx } from './db.ts';
import { candidatesOf } from './elections.ts';

const PLUGIN: Actor = { type: 'plugin' };

export class ApiError extends Error {
	// Без скорочення `readonly` у параметрах: CLI запускає цей файл напряму через Node.
	readonly status: number;
	readonly code: string;
	constructor(status: number, code: string) {
		super(code);
		this.status = status;
		this.code = code;
	}
}

/** Перевіряє підпис над сирими байтами й повертає розібране тіло. */
export async function authenticate(request: Request, path: string): Promise<any> {
	const h = (n: string) => request.headers.get(n) ?? '';
	const timestamp = h('x-capygov-timestamp');
	const signature = h('x-capygov-signature');
	if (!/^\d{1,12}$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) throw new ApiError(401, 'expired');
	const [key] = await sql`select public_key from plugin_keys where key_id = ${h('x-capygov-key-id')} and until is null`;
	const body = new Uint8Array(await request.arrayBuffer());
	if (!key || !(await verifyEd25519(key.public_key, await requestMessage(request.method, path, timestamp, body), signature))) throw new ApiError(401, 'bad_signature');
	await sql`delete from seen_signatures where expires_at < now()`;
	// Хешуємо сам запит, а не текст підпису: той самий підпис можна записати в base64 по-різному.
	const seen = await sql`
		insert into seen_signatures (sig_hash, expires_at) values (${await sha256(await requestMessage(request.method, path, timestamp, body))}, now() + interval '10 minutes')
		on conflict do nothing returning 1`;
	if (!seen.length) throw new ApiError(409, 'replay');
	try {
		return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
	} catch {
		throw new ApiError(400, 'bad_json');
	}
}

const bad = (): never => {
	throw new ApiError(400, 'bad_request');
};
const isInt = (v: unknown, min = 0): v is number => Number.isSafeInteger(v) && (v as number) >= min;
const isHash = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v);
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const arr = (v: unknown, max: number): any[] => (Array.isArray(v) && v.length <= max ? v : bad());
const only = (o: any, required: string[], optional: string[] = []) => {
	if (!o || typeof o !== 'object' || Array.isArray(o)) bad();
	const keys = Object.keys(o);
	if (required.some((k) => !(k in o)) || keys.some((k) => !required.includes(k) && !optional.includes(k))) bad();
};

const CHECK_TEXT = {
	PLAYTIME: 'Недостатньо годин гри',
	ACCOUNT_AGE: 'Акаунт на сервері замолодий',
	NEVER_PLAYED: 'Гравець ще не заходив на сервер'
} as Record<string, string>;

export async function sync(body: any) {
	only(body, ['seq', 'pluginVersion', 'elections'], ['checks']);
	if (!isInt(body.seq, 1) || !isText(body.pluginVersion, 32)) bad();
	const reports = arr(body.elections, 20);
	const checks = arr(body.checks ?? [], 200);
	for (const e of reports) {
		// Зайві поля відхиляються: розподіл голосів не потрапить сюди навіть через помилку плагіна.
		only(e, ['id', 'state', 'configHash', 'voted'], ['eligible', 'candidatesHash', 'resultsPending']);
		if (!isText(e.id, 64) || !isText(e.state, 20) || !isHash(e.configHash) || !isInt(e.voted) || (e.eligible !== undefined && !isInt(e.eligible)) || (e.candidatesHash !== undefined && !isHash(e.candidatesHash)) || (e.resultsPending !== undefined && typeof e.resultsPending !== 'boolean')) bad();
	}
	for (const c of checks) {
		only(c, ['applicationId', 'passed'], ['reason']);
		if (!isInt(c.applicationId, 1) || typeof c.passed !== 'boolean' || (c.reason !== undefined && !(c.reason in CHECK_TEXT))) bad();
	}

	await inTx(async (tx) => {
		const fresh = await tx`update plugin_state set last_seq = ${body.seq} where last_seq < ${body.seq} returning 1`;
		if (!fresh.length) return;
		for (const e of [...reports].sort((a, b) => (a.id < b.id ? -1 : 1))) await report(tx, e);
		for (const c of checks) await applyCheck(tx, c);
	});
	return response();
}

async function report(tx: Tx, e: any) {
	const [row] = await tx`select config_hash, server_accepted_at from elections where id = ${e.id} and scheduled_at is not null for update`;
	if (!row) return;
	const accepted = !row.server_accepted_at && row.config_hash === e.configHash;
	await tx`
		update elections set plugin_config_hash = ${e.configHash}, plugin_state = ${e.state}, voted = ${e.voted}, eligible = ${e.eligible ?? null},
			plugin_candidates_hash = ${e.candidatesHash ?? null}, results_pending = ${e.resultsPending ?? false}, last_sync_at = now(),
			server_accepted_at = case when ${accepted} then now() else server_accepted_at end
		where id = ${e.id}`;
	if (accepted) await audit(tx, PLUGIN, 'CONFIG_ACCEPTED_BY_SERVER', e.id, {}, { configHash: e.configHash });
}

async function applyCheck(tx: Tx, c: any) {
	const result = c.passed ? 'PASSED' : 'FAILED';
	const [a] = await tx`
		update applications set check_result = ${result}, status_reason = ${c.passed ? null : (CHECK_TEXT[c.reason] ?? 'Не виконано вимоги до кандидатів')}
		where id = ${c.applicationId} and status = 'SUBMITTED' and check_result = 'PENDING' returning election_id, nickname`;
	if (a) await audit(tx, PLUGIN, 'APPLICATION_CHECKED', a.election_id, { check: 'PENDING' }, { applicationId: c.applicationId, nickname: a.nickname, check: result, ...(c.reason ? { reason: c.reason } : {}) });
}

async function response() {
	// Скасування віддаємо ще тиждень після кінця голосування, щоб плагін точно про нього дізнався.
	const rows = await sql`
		select id, status, config, config_hash, candidates_hash, cancel_reason from elections
		where scheduled_at is not null and (status = 'SCHEDULED' or (status = 'CANCELLED' and (config->>'votingEndsAt')::timestamptz > now() - interval '7 days'))
		order by id`;
	const pending = await sql`
		select a.id::int, a.election_id, a.uuid from applications a join elections e on e.id = a.election_id
		where a.status = 'SUBMITTED' and a.check_result = 'PENDING' and e.status = 'SCHEDULED' and e.server_accepted_at is not null order by a.id limit 200`;
	return {
		serverTime: utc(new Date()),
		pendingChecks: pending.map((p) => ({ applicationId: p.id, electionId: p.election_id, uuid: p.uuid })),
		elections: await Promise.all(
			rows.map(async (r) => ({
				id: r.id,
				configHash: r.config_hash,
				config: r.config,
				...(r.candidates_hash ? { candidates: await candidatesOf(r.id), candidatesHash: r.candidates_hash } : {}),
				cancelled: r.status === 'CANCELLED',
				...(r.cancel_reason ? { cancelReason: r.cancel_reason } : {})
			}))
		)
	};
}

export async function acceptResults(electionId: string, body: any): Promise<{ status: string; disputeReason?: string }> {
	only(body, ['results', 'signature', 'keyId']);
	const r: Results = body.results;
	only(r, ['electionId', 'configHash', 'candidatesHash', 'pluginVersion', 'eligible', 'candidates', 'tally', 'ballots', 'voters']);
	if (r.electionId !== electionId || !isHash(r.configHash) || !isHash(r.candidatesHash) || !isText(r.pluginVersion, 32) || !isInt(r.eligible) || !isText(body.signature, 100) || !isText(body.keyId, 16)) bad();
	for (const c of arr(r.candidates, 200)) {
		only(c, ['id', 'nickname'], ['partyName']);
		if (!isUuid(c.id) || !isText(c.nickname, 16) || (c.partyName !== undefined && !isText(c.partyName, 60))) bad();
	}
	for (const t of arr(r.tally, 200)) {
		only(t, ['candidateId', 'votes']);
		if (!isUuid(t.candidateId) || !isInt(t.votes)) bad();
	}
	for (const b of arr(r.ballots, 100_000)) {
		only(b, ['code', 'candidateId']);
		if (!/^[0-9A-HJKMNP-TV-Z]{8}-[A-Z0-9]{3,12}$/.test(b.code) || !isUuid(b.candidateId)) bad();
	}
	if (!arr(r.voters, 100_000).every(isUuid)) bad();

	const hash = await hashJson(r);
	return inTx(async (tx) => {
		const [e] = await tx`select status, config, config_hash, candidates_hash from elections where id = ${electionId} and scheduled_at is not null for update`;
		if (!e) throw new ApiError(404, 'not_found');
		const [old] = await tx`select results_jcs_hash, status, dispute_reason from results where election_id = ${electionId}`;
		if (old) {
			if (old.results_jcs_hash !== hash) throw new ApiError(409, 'results_conflict');
			return { status: old.status, ...(old.dispute_reason ? { disputeReason: old.dispute_reason } : {}) };
		}
		// Правило 1: розподіл голосів не приймається, доки голосування триває.
		if (statusAt(e.status, e.config as ElectionConfig) !== 'CLOSED') throw new ApiError(409, 'not_closed');

		const [key] = await tx`select public_key from plugin_keys where key_id = ${body.keyId}`;
		if (!key) throw new ApiError(400, 'unknown_key');
		const problems = checkResults(r);
		if (!(await verifyEd25519(key.public_key, resultsMessage(r), body.signature))) problems.push('підпис результатів невірний');
		if (r.configHash !== e.config_hash) problems.push('результати пораховано за іншими налаштуваннями');
		if (r.candidatesHash !== e.candidates_hash || (await hashJson(r.candidates)) !== e.candidates_hash) problems.push('список кандидатів не збігається із зафіксованим');
		const status = problems.length ? 'DISPUTED' : 'PUBLISHED';
		const reason = problems.length ? problems.join('; ') : null;
		const outcome = outcomeOf(r);
		await tx`
			insert into results (election_id, results, results_jcs_hash, signature, key_id, status, dispute_reason, outcome)
			values (${electionId}, ${json(r)}, ${hash}, ${body.signature}, ${body.keyId}, ${status}, ${reason}, ${json(outcome)})`;
		await tx`update elections set status = ${status}, dispute_reason = ${reason}, voted = ${r.voters.length}, eligible = ${r.eligible}, results_pending = false where id = ${electionId}`;
		await audit(tx, PLUGIN, status === 'PUBLISHED' ? 'ELECTION_PUBLISHED' : 'ELECTION_DISPUTED', electionId, {}, { resultsHash: hash, outcome, ...(reason ? { reason } : {}) });
		return { status, ...(reason ? { disputeReason: reason } : {}) };
	});
}

export async function setPluginKey(publicKey: string, actor: Actor) {
	const raw = Buffer.from(publicKey, 'base64url');
	if (raw.length !== 32 || raw.toString('base64url') !== publicKey) throw new Error('Публічний ключ має бути base64url, 32 байти');
	const keyId = await keyIdOf(publicKey);
	await inTx(async (tx) => {
		const [old] = await tx`update plugin_keys set until = now() where until is null returning key_id`;
		await tx`insert into plugin_keys (key_id, public_key) values (${keyId}, ${publicKey})`;
		// Новий ключ — нова база плагіна з власним лічильником.
		await tx`update plugin_state set last_seq = 0`;
		await audit(tx, actor, 'PLUGIN_KEY_SET', null, old ? { keyId: old.key_id } : {}, { keyId, publicKey });
	});
	return keyId;
}

export async function pluginKeys() {
	const rows = await sql`select * from plugin_keys order by since desc`;
	const history = rows.map((r) => ({ keyId: r.key_id as string, publicKey: r.public_key as string, since: utc(r.since), ...(r.until ? { until: utc(r.until) } : {}) }));
	return { ...(history.find((k) => !k.until) ? { active: history.find((k) => !k.until) } : {}), history };
}
