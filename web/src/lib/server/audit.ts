import { auditHash, ZERO_HASH } from '../protocol.ts';
import { json, sql, utc, type Tx } from './db.ts';

export type Actor = { type: 'cvk' | 'player'; uuid: string; nickname: string } | { type: 'plugin' } | { type: 'system'; name: string };
export type AuditEntry = { id: number; at: string; actor: Actor; action: string; electionId?: string; changes: { before: object; after: object }; prevHash: string; hash: string };

/**
 * Лише всередині транзакції зі зміною: немає запису — немає зміни.
 * Блокування впорядковує записи, тож id ідуть без пропусків, а ланцюг не розгалужується.
 */
export async function audit(tx: Tx, actor: Actor, action: string, electionId: string | null, before: object, after: object) {
	await tx`select pg_advisory_xact_lock(7346502)`;
	const [last] = await tx`select id::int, hash from audit_log order by id desc limit 1`;
	const entry = {
		id: (last?.id ?? 0) + 1,
		at: utc(new Date()),
		actor,
		action,
		...(electionId ? { electionId } : {}),
		changes: { before, after },
		prevHash: last?.hash ?? ZERO_HASH
	};
	await tx`
		insert into audit_log (id, at, actor, action, election_id, changes, prev_hash, hash)
		values (${entry.id}, ${entry.at}, ${json(actor)}, ${action}, ${electionId}, ${json(entry.changes)}, ${entry.prevHash}, ${await auditHash(entry)})`;
}

const toEntry = (r: Record<string, any>): AuditEntry => ({
	id: r.id,
	at: utc(r.at),
	actor: r.actor,
	action: r.action,
	...(r.election_id ? { electionId: r.election_id } : {}),
	changes: r.changes,
	prevHash: r.prev_hash,
	hash: r.hash
});

export async function auditPage(before: number | null, limit: number, electionId: string | null) {
	const rows = await sql`
		select id::int, at, actor, action, election_id, changes, prev_hash, hash from audit_log
		where (${before}::bigint is null or id < ${before}::bigint) and (${electionId}::text is null or election_id = ${electionId})
		order by id desc limit ${limit + 1}`;
	const [head] = await sql`select hash from audit_log order by id desc limit 1`;
	const items = rows.slice(0, limit).map(toEntry);
	return { items, headHash: (head?.hash as string) ?? ZERO_HASH, ...(rows.length > limit ? { nextBefore: items.at(-1)!.id } : {}) };
}

/** Перший зіпсований запис або null. */
export async function verifyChain(): Promise<number | null> {
	let prev = ZERO_HASH;
	let expected = 1;
	for await (const rows of sql`select id::int, at, actor, action, election_id, changes, prev_hash, hash from audit_log order by id`.cursor(500)) {
		for (const r of rows) {
			const { hash, ...entry } = toEntry(r);
			if (entry.id !== expected || entry.prevHash !== prev || (await auditHash(entry)) !== hash) return entry.id;
			prev = hash;
			expected++;
		}
	}
	return null;
}

/** Останній хеш іде в Discord. Поки вебхук недоступний, запис лишається в черзі. */
export async function publishHead(webhook: string) {
	const [last] = await sql`select id::int, hash, published_to_discord from audit_log order by id desc limit 1`;
	if (!last || last.published_to_discord) return;
	const r = await fetch(webhook, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ content: `Журнал виборів, запис №${last.id}\n\`${last.hash}\``, allowed_mentions: { parse: [] } }),
		signal: AbortSignal.timeout(10_000)
	});
	if (!r.ok) throw new Error(`Discord: ${r.status}`);
	await sql`update audit_log set published_to_discord = true where id <= ${last.id} and not published_to_discord`;
}
