import { Invalid, parseConfig, statusAt, type ElectionConfig, type Status } from '../election.ts';
import { hashJson, type Candidate, type Results } from '../protocol.ts';
import { audit, type Actor } from './audit.ts';
import { inTx, json, sql, utc, type Tx } from './db.ts';

export type Election = {
	id: string;
	status: Status;
	config: ElectionConfig;
	configHash: string;
	candidatesHash: string | null;
	cancelReason: string | null;
	disputeReason: string | null;
	serverAcceptedAt: string | null;
	lastSyncAt: string | null;
	voted: number | null;
	eligible: number | null;
	resultsPending: boolean;
	pluginHasCandidates: boolean;
};

const toElection = (r: Record<string, any>): Election => ({
	id: r.id,
	status: statusAt(r.status, r.config),
	config: r.config,
	configHash: r.config_hash,
	candidatesHash: r.candidates_hash,
	cancelReason: r.cancel_reason,
	disputeReason: r.dispute_reason,
	serverAcceptedAt: r.server_accepted_at && utc(r.server_accepted_at),
	lastSyncAt: r.last_sync_at && utc(r.last_sync_at),
	voted: r.voted,
	eligible: r.eligible,
	resultsPending: r.results_pending,
	pluginHasCandidates: r.candidates_hash !== null && r.plugin_candidates_hash === r.candidates_hash
});

export async function listElections(withDrafts = false): Promise<Election[]> {
	const rows = await sql`select * from elections where ${withDrafts} or scheduled_at is not null order by config->>'votingStartsAt' desc`;
	return rows.map(toElection);
}

/** Чернетки бачить лише ЦВК. */
export async function getElection(id: string, withDrafts = false): Promise<Election | null> {
	const [r] = await sql`select * from elections where id = ${id} and (${withDrafts} or scheduled_at is not null)`;
	return r ? toElection(r) : null;
}

export async function lockElection(tx: Tx, id: string): Promise<Election> {
	const [r] = await tx`select * from elections where id = ${id} for update`;
	if (!r) throw new Invalid('Таких виборів немає');
	return toElection(r);
}

export const candidatesOf = async (id: string, db: Tx | typeof sql = sql): Promise<Candidate[]> =>
	(await db`select uuid, nickname, party_name from candidates where election_id = ${id} order by uuid`).map((r) => ({
		id: r.uuid,
		nickname: r.nickname,
		...(r.party_name ? { partyName: r.party_name } : {})
	}));

export async function createElection(actor: Actor, input: unknown): Promise<string> {
	const config = parseConfig(input);
	const hash = await hashJson(config);
	return inTx(async (tx) => {
		const [row] = await tx`
			insert into elections (id, config, config_hash) values (${config.electionId}, ${json(config)}, ${hash})
			on conflict (id) do nothing returning id`;
		if (!row) throw new Invalid('Вибори з такою адресою вже є');
		await audit(tx, actor, 'ELECTION_CREATED', config.electionId, {}, { title: config.title, configHash: hash });
		return config.electionId;
	});
}

export async function updateElection(actor: Actor, id: string, input: unknown) {
	const config = parseConfig(input);
	if (config.electionId !== id) throw new Invalid('Адресу виборів змінити не можна');
	const hash = await hashJson(config);
	await inTx(async (tx) => {
		const e = await lockElection(tx, id);
		if (e.status !== 'DRAFT') throw new Invalid('Налаштування вже заблоковано');
		if (e.configHash === hash) return;
		await tx`update elections set config = ${json(config)}, config_hash = ${hash}, updated_at = now() where id = ${id}`;
		// Підтверджували інші налаштування, тож пропозиція більше не діє.
		await tx`update proposals set status = 'STALE' where election_id = ${id} and kind = 'SCHEDULE' and status = 'OPEN'`;
		await audit(tx, actor, 'ELECTION_UPDATED', id, { configHash: e.configHash }, { title: config.title, configHash: hash });
	});
}

/**
 * Фіксує список: реєструє всі невідхилені заявки, що пройшли перевірку.
 * Чекає, доки плагін перевірить кожну, щоб жодна заявка не зникла мовчки.
 */
export async function finalizeDue(now = new Date()) {
	const due = await sql`
		select id from elections where status = 'SCHEDULED' and candidates_hash is null
			and (config->>'candidatesFinalAt')::timestamptz <= ${now}`;
	for (const { id } of due) {
		await inTx(async (tx) => {
			const e = await lockElection(tx, id);
			if (e.candidatesHash || ['DRAFT', 'CANCELLED'].includes(e.status)) return;
			const rows = await tx`
				select a.id::int, a.uuid, a.nickname, a.check_result, v.party_name from applications a
				join lateral (select party_name from application_versions where application_id = a.id order by version desc limit 1) v on true
				where a.election_id = ${id} and a.status = 'SUBMITTED' order by a.uuid`;
			if (rows.some((r) => r.check_result === 'PENDING')) return;
			const passed = rows.filter((r) => r.check_result === 'PASSED');
			for (const r of passed) {
				await tx`insert into candidates (election_id, uuid, nickname, party_name) values (${id}, ${r.uuid}, ${r.nickname}, ${r.party_name})`;
				await tx`update applications set status = 'REGISTERED' where id = ${r.id}`;
			}
			await tx`
				update applications set status = 'NOT_REGISTERED', status_reason = coalesce(status_reason, 'Не виконано вимоги до кандидатів')
				where election_id = ${id} and status = 'SUBMITTED'`;
			const list = await candidatesOf(id, tx);
			const hash = await hashJson(list);
			await tx`update elections set candidates_hash = ${hash}, candidates_final_at = now() where id = ${id}`;
			await audit(tx, { type: 'system', name: 'capygov' }, 'CANDIDATES_FINALIZED', id, {}, { candidatesHash: hash, candidates: list });
		});
	}
}

export async function publishedResults(id: string) {
	const [r] = await sql`
		select r.*, k.public_key from results r join plugin_keys k on k.key_id = r.key_id where r.election_id = ${id}`;
	if (!r) return null;
	return {
		status: r.status as 'PUBLISHED' | 'DISPUTED',
		...(r.dispute_reason ? { disputeReason: r.dispute_reason as string } : {}),
		results: r.results as Results,
		signature: r.signature as string,
		keyId: r.key_id as string,
		publicKey: r.public_key as string,
		outcome: r.outcome as { kind: 'WINNER' | 'TIE' | 'NO_VOTES'; winnerIds: string[] }
	};
}
