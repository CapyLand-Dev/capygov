import { randomBytes } from 'node:crypto';
import type { Cookies } from '@sveltejs/kit';
import { sha256 } from '../protocol.ts';
import type { Player } from './applications.ts';
import { sql } from './db.ts';

const COOKIE = '__Host-capygov_session';
const HOURS = 24;
export const token = () => randomBytes(32).toString('base64url');

export async function createSession(cookies: Cookies, player: Player) {
	const value = token();
	await sql`delete from sessions where expires_at < now()`;
	await sql`
		insert into sessions (token_hash, user_uuid, nickname, expires_at)
		values (${await sha256(value)}, ${player.uuid}, ${player.nickname}, now() + ${HOURS} * interval '1 hour')`;
	cookies.set(COOKIE, value, { path: '/', httpOnly: true, secure: true, sameSite: 'lax', maxAge: HOURS * 3600 });
}

/** Гравець і його чинне членство в ЦВК: виключений втрачає доступ одразу. */
export async function loadSession(cookies: Cookies): Promise<{ player: Player | null; cvk: boolean }> {
	const value = cookies.get(COOKIE);
	const [r] = value
		? await sql`
			select s.user_uuid, s.nickname, exists (select 1 from cvk_members m where m.uuid = s.user_uuid and m.removed_at is null) as cvk
			from sessions s where s.token_hash = ${await sha256(value)} and s.expires_at > now()`
		: [];
	return r ? { player: { uuid: r.user_uuid, nickname: r.nickname }, cvk: r.cvk } : { player: null, cvk: false };
}

export async function destroySession(cookies: Cookies) {
	const value = cookies.get(COOKIE);
	if (value) await sql`delete from sessions where token_hash = ${await sha256(value)}`;
	cookies.delete(COOKIE, { path: '/', secure: true });
}
