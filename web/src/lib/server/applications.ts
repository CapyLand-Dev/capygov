import { Invalid, parseAnswers, type Answers } from '../election.ts';
import { hashJson } from '../protocol.ts';
import { audit } from './audit.ts';
import { inTx, json, sql, utc } from './db.ts';
import { lockElection } from './elections.ts';

export type Player = { uuid: string; nickname: string };
export type Version = { version: number; at: string; partyName?: string; answers: Answers; answersHash: string };
export type Application = {
	id: number;
	electionId: string;
	uuid: string;
	nickname: string;
	status: 'SUBMITTED' | 'REJECTED' | 'WITHDRAWN' | 'REGISTERED' | 'NOT_REGISTERED';
	statusReason?: string;
	check: 'PENDING' | 'PASSED' | 'FAILED';
	current: Version;
};

const toVersion = (r: Record<string, any>): Version => ({
	version: r.version,
	at: utc(r.at),
	...(r.party_name ? { partyName: r.party_name } : {}),
	answers: r.answers,
	answersHash: r.answers_hash
});

export async function applicationsOf(electionId: string): Promise<Application[]> {
	const rows = await sql`
		select a.id::int, a.election_id, a.uuid, a.nickname, a.status, a.status_reason, a.check_result, v.version, v.at, v.party_name, v.answers, v.answers_hash
		from applications a
		join lateral (select * from application_versions where application_id = a.id order by version desc limit 1) v on true
		where a.election_id = ${electionId} order by a.id`;
	return rows.map((r) => ({
		id: r.id,
		electionId: r.election_id,
		uuid: r.uuid,
		nickname: r.nickname,
		status: r.status,
		...(r.status_reason ? { statusReason: r.status_reason } : {}),
		check: r.check_result,
		current: toVersion(r)
	}));
}

export const versionsOf = async (applicationId: number) =>
	(await sql`
		select v.* from application_versions v join applications a on a.id = v.application_id
		where v.application_id = ${applicationId} order by v.version`).map(toVersion);

/** Подає нову заявку або нову версію власної. Час гри перевіряє плагін. */
export async function saveApplication(player: Player, electionId: string, partyInput: unknown, answersInput: unknown) {
	await inTx(async (tx) => {
		const e = await lockElection(tx, electionId);
		if (e.status !== 'REGISTRATION') throw new Invalid('Реєстрація кандидатів зараз закрита');
		const form = e.config.application;
		let party: string | null = null;
		if (form.applicants === 'PARTY') {
			party = typeof partyInput === 'string' ? partyInput.trim() : '';
			if (party.length < 2 || party.length > 60) throw new Invalid('Назва партії: від 2 до 60 символів');
		}
		const answers = parseAnswers(form.fields, answersInput);
		const hash = await hashJson(answers);
		const [old] = await tx`select id::int, status, check_result from applications where election_id = ${electionId} and uuid = ${player.uuid}`;
		if (old && old.status !== 'SUBMITTED') throw new Invalid(old.status === 'WITHDRAWN' ? 'Ви зняли свою кандидатуру' : 'Заявку вже розглянуто');
		const [{ id }] = old
			? await tx`
				update applications set nickname = ${player.nickname}, status_reason = null,
					check_result = case when check_result = 'FAILED' then 'PENDING' else check_result end
				where id = ${old.id} returning id::int`
			: await tx`insert into applications (election_id, uuid, nickname) values (${electionId}, ${player.uuid}, ${player.nickname}) returning id::int`;
		const [last] = await tx`select version, answers_hash, party_name from application_versions where application_id = ${id} order by version desc limit 1`;
		if (last && last.answers_hash === hash && last.party_name === party) return;
		const version = (last?.version ?? 0) + 1;
		if (version > 50) throw new Invalid('Забагато правок заявки');
		await tx`insert into application_versions (application_id, version, party_name, answers, answers_hash) values (${id}, ${version}, ${party}, ${json(answers)}, ${hash})`;
		await audit(tx, { type: 'player', ...player }, old ? 'APPLICATION_UPDATED' : 'APPLICATION_SUBMITTED', electionId,
			last ? { answersHash: last.answers_hash, version: last.version } : {},
			{ applicationId: id, version, answersHash: hash, ...(party ? { partyName: party } : {}) });
	});
}

export async function withdrawApplication(player: Player, electionId: string) {
	await inTx(async (tx) => {
		const e = await lockElection(tx, electionId);
		if (e.candidatesHash || !['REGISTRATION', 'CAMPAIGN'].includes(e.status)) throw new Invalid('Список кандидатів уже зафіксовано');
		const [a] = await tx`
			update applications set status = 'WITHDRAWN' where election_id = ${electionId} and uuid = ${player.uuid} and status = 'SUBMITTED' returning id::int`;
		if (!a) throw new Invalid('Активної заявки немає');
		await audit(tx, { type: 'player', ...player }, 'APPLICATION_WITHDRAWN', electionId, { status: 'SUBMITTED' }, { applicationId: a.id, status: 'WITHDRAWN' });
	});
}
