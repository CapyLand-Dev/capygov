import { Invalid } from '../election.ts';
import { audit, type Actor } from './audit.ts';
import { inTx, json, sql, utc, type Tx } from './db.ts';
import { lockElection } from './elections.ts';

export type Member = { uuid: string; nickname: string; since: string; basis?: string };
export type Kind = 'SCHEDULE' | 'CANCEL' | 'CVK_ADD' | 'CVK_REMOVE' | 'REJECT_APPLICATION';
export type Proposal = {
	id: number;
	kind: Kind;
	electionId: string | null;
	payload: Record<string, any>;
	status: string;
	createdBy: string;
	createdByUuid: string;
	createdAt: string;
	expiresAt: string;
};

export const members = async (): Promise<Member[]> =>
	(await sql`select * from cvk_members where removed_at is null order by since`).map((r) => ({
		uuid: r.uuid,
		nickname: r.nickname,
		since: utc(r.since),
		...(r.basis ? { basis: r.basis } : {})
	}));

export const isMember = async (uuid: string, db: Tx | typeof sql = sql) =>
	(await db`select 1 from cvk_members where uuid = ${uuid} and removed_at is null`).length === 1;

export async function openProposals(): Promise<Proposal[]> {
	const rows = await sql`
		select p.id::int, p.kind, p.election_id, p.payload, p.status, p.created_by, p.created_at, p.expires_at, m.nickname
		from proposals p join cvk_members m on m.uuid = p.created_by
		where p.status = 'OPEN' and p.expires_at > ${new Date()} order by p.id`;
	return rows.map((r) => ({
		id: r.id, kind: r.kind, electionId: r.election_id, payload: r.payload, status: r.status,
		createdBy: r.nickname, createdByUuid: r.created_by, createdAt: utc(r.created_at), expiresAt: utc(r.expires_at)
	}));
}

const text = (v: unknown, min: number, max: number, name: string) => {
	const s = typeof v === 'string' ? v.trim() : '';
	if (s.length < min || s.length > max) throw new Invalid(`${name}: від ${min} до ${max} символів`);
	return s;
};

const PROPOSAL_MS = 72 * 3_600_000;
const NOT_FINISHED = ['SCHEDULED', 'REGISTRATION', 'CAMPAIGN', 'VOTING'];

/** Чи можна виконати дію просто зараз. Викликається і при створенні, і при другому підтвердженні. */
async function guard(tx: Tx, kind: Kind, electionId: string | null, p: Record<string, any>) {
	if (kind === 'SCHEDULE') {
		const e = await lockElection(tx, electionId!);
		if (e.status !== 'DRAFT') throw new Invalid('Ці вибори вже затверджено');
		if (e.configHash !== p.configHash) throw new Invalid('Налаштування змінилися, перегляньте їх ще раз');
		if (Date.parse(e.config.registrationStartsAt) <= Date.now()) throw new Invalid('Реєстрація має починатися в майбутньому');
	} else if (kind === 'CANCEL') {
		const e = await lockElection(tx, electionId!);
		// Після закриття скасувати можна лише вибори без кандидатів: результатів у них не буде ніколи.
		const stuck = e.status === 'CLOSED' && !(await tx`select 1 from candidates where election_id = ${electionId} limit 1`).length;
		if (!NOT_FINISHED.includes(e.status) && !stuck) throw new Invalid('Ці вибори вже не можна скасувати');
	} else if (kind === 'REJECT_APPLICATION') {
		const e = await lockElection(tx, electionId!);
		if (e.candidatesHash) throw new Invalid('Список кандидатів уже зафіксовано');
		const [a] = await tx`select status from applications where id = ${p.applicationId} and election_id = ${electionId}`;
		if (a?.status !== 'SUBMITTED') throw new Invalid('Цю заявку вже розглянуто');
	} else if (kind === 'CVK_ADD') {
		if (await isMember(p.uuid, tx)) throw new Invalid('Цей гравець уже в ЦВК');
	} else {
		const rows = await tx`select uuid from cvk_members where removed_at is null for update`;
		if (!rows.some((r) => r.uuid === p.uuid)) throw new Invalid('Цього гравця немає в ЦВК');
		if (rows.length <= 2) throw new Invalid('У ЦВК має лишитися щонайменше двоє, інакше ніхто не зможе підтверджувати рішення');
	}
}

/** Шукає гравця за ніком у core-api. Передається ззовні, щоб модуль не залежав від мережі. */
export type FindPlayer = (nickname: string) => Promise<{ uuid: string; nickname: string } | null>;

export async function propose(actor: Extract<Actor, { uuid: string }>, input: Record<string, unknown>, findPlayer: FindPlayer): Promise<number> {
	const kind = input.kind as Kind;
	let electionId: string | null = null;
	let payload: Record<string, unknown>;
	if (kind === 'SCHEDULE') {
		electionId = text(input.electionId, 3, 64, 'Вибори');
		payload = { configHash: text(input.configHash, 64, 64, 'Хеш') };
	} else if (kind === 'CANCEL') {
		electionId = text(input.electionId, 3, 64, 'Вибори');
		payload = { reason: text(input.reason, 10, 1000, 'Причина') };
	} else if (kind === 'REJECT_APPLICATION') {
		const id = Number(input.applicationId);
		const [a] = Number.isSafeInteger(id) ? await sql`select election_id, nickname from applications where id = ${id}` : [];
		if (!a) throw new Invalid('Такої заявки немає');
		electionId = a.election_id;
		payload = { applicationId: id, nickname: a.nickname, reason: text(input.reason, 10, 1000, 'Причина') };
	} else if (kind === 'CVK_ADD') {
		const player = await findPlayer(text(input.nickname, 3, 16, 'Нік'));
		if (!player) throw new Invalid('Гравця з таким ніком не знайдено');
		payload = { uuid: player.uuid, nickname: player.nickname, basis: text(input.basis, 5, 500, 'Рішення парламенту') };
	} else if (kind === 'CVK_REMOVE') {
		const uuid = text(input.uuid, 36, 36, 'Гравець');
		const [m] = await sql`select nickname from cvk_members where uuid::text = ${uuid} and removed_at is null`;
		if (!m) throw new Invalid('Цього гравця немає в ЦВК');
		payload = { uuid, nickname: m.nickname, basis: text(input.basis, 5, 500, 'Рішення парламенту') };
	} else throw new Invalid('Невідома дія');

	return inTx(async (tx) => {
		if (!(await isMember(actor.uuid, tx))) throw new Invalid('Ви не член ЦВК');
		await guard(tx, kind, electionId, payload);
		const [dup] = await tx`select id from proposals where kind = ${kind} and status = 'OPEN' and expires_at > ${new Date()} and election_id is not distinct from ${electionId} and payload = ${json(payload)}`;
		if (dup) throw new Invalid('Така пропозиція вже чекає на підтвердження');
		const [p] = await tx`insert into proposals (kind, election_id, payload, created_by, expires_at) values (${kind}, ${electionId}, ${json(payload)}, ${actor.uuid}, ${new Date(Date.now() + PROPOSAL_MS)}) returning id::int`;
		await tx`insert into approvals (proposal_id, member_uuid) values (${p.id}, ${actor.uuid})`;
		await audit(tx, actor, 'PROPOSAL_CREATED', electionId, {}, { proposalId: p.id, kind, ...payload });
		return p.id;
	});
}

async function lockOpen(tx: Tx, id: number) {
	const [p] = await tx`select id::int, kind, election_id, payload, status, created_by, expires_at from proposals where id = ${id} for update`;
	if (!p) throw new Invalid('Такої пропозиції немає');
	if (p.status !== 'OPEN') throw new Invalid('Ця пропозиція вже не діє');
	if (p.expires_at <= new Date()) throw new Invalid('Термін пропозиції минув');
	return p as unknown as { id: number; kind: Kind; election_id: string | null; payload: Record<string, any>; created_by: string };
}

/** Друге підтвердження: одразу виконує дію в тій самій транзакції. */
export async function approve(actor: Extract<Actor, { uuid: string }>, id: number) {
	await inTx(async (tx) => {
		const p = await lockOpen(tx, id);
		if (!(await isMember(actor.uuid, tx))) throw new Invalid('Ви не член ЦВК');
		if (p.created_by === actor.uuid) throw new Invalid('Підтвердити має інший член ЦВК');
		if (!(await isMember(p.created_by, tx))) throw new Invalid('Автор пропозиції вже не в ЦВК');
		await guard(tx, p.kind, p.election_id, p.payload);
		await tx`insert into approvals (proposal_id, member_uuid) values (${id}, ${actor.uuid})`;
		await tx`update proposals set status = 'EXECUTED' where id = ${id}`;
		await audit(tx, actor, 'PROPOSAL_APPROVED', p.election_id, {}, { proposalId: id, kind: p.kind });

		const v = p.payload;
		if (p.kind === 'SCHEDULE') {
			await tx`update elections set status = 'SCHEDULED', scheduled_at = now() where id = ${p.election_id}`;
			await audit(tx, actor, 'ELECTION_SCHEDULED', p.election_id, { status: 'DRAFT' }, { status: 'SCHEDULED', configHash: v.configHash });
		} else if (p.kind === 'CANCEL') {
			await tx`update elections set status = 'CANCELLED', cancel_reason = ${v.reason} where id = ${p.election_id}`;
			await audit(tx, actor, 'ELECTION_CANCELLED', p.election_id, {}, { status: 'CANCELLED', reason: v.reason });
		} else if (p.kind === 'REJECT_APPLICATION') {
			await tx`update applications set status = 'REJECTED', status_reason = ${v.reason} where id = ${v.applicationId}`;
			await audit(tx, actor, 'APPLICATION_REJECTED', p.election_id, { status: 'SUBMITTED' }, { status: 'REJECTED', ...v });
		} else if (p.kind === 'CVK_ADD') {
			await addMember(tx, actor, v as never);
		} else {
			await tx`update cvk_members set removed_at = now() where uuid = ${v.uuid}`;
			await audit(tx, actor, 'CVK_MEMBER_REMOVED', null, { uuid: v.uuid, nickname: v.nickname }, { basis: v.basis });
		}
	});
}

export async function withdraw(actor: Extract<Actor, { uuid: string }>, id: number) {
	await inTx(async (tx) => {
		const p = await lockOpen(tx, id);
		if (p.created_by !== actor.uuid) throw new Invalid('Відкликати може лише автор');
		await tx`update proposals set status = 'WITHDRAWN' where id = ${id}`;
		await audit(tx, actor, 'PROPOSAL_WITHDRAWN', p.election_id, {}, { proposalId: id });
	});
}

export async function addMember(tx: Tx, actor: Actor, m: { uuid: string; nickname: string; basis: string }) {
	await tx`
		insert into cvk_members (uuid, nickname, basis) values (${m.uuid}, ${m.nickname}, ${m.basis})
		on conflict (uuid) do update set nickname = excluded.nickname, basis = excluded.basis, since = now(), removed_at = null`;
	await audit(tx, actor, 'CVK_MEMBER_ADDED', null, {}, { uuid: m.uuid, nickname: m.nickname, basis: m.basis });
}
