import type { Player } from './applications.ts';

const env = (name: string) => {
	const v = process.env[name];
	if (!v) throw new Error(`${name} is not set`);
	return v;
};

/** Сторінка на capyland.net, де гравець підтверджує вхід. */
export const loginUrl = (state: string) => `${env('SSO_LOGIN_URL')}?state=${state}`;

async function call(path: string, body?: object): Promise<Player | null> {
	const r = await fetch(`${env('CORE_API_URL')}/api/sso/capygov${path}`, {
		method: body ? 'POST' : 'GET',
		headers: { 'X-Sso-Client-Secret': env('SSO_CLIENT_SECRET'), 'Content-Type': 'application/json' },
		...(body ? { body: JSON.stringify(body) } : {}),
		signal: AbortSignal.timeout(10_000)
	});
	if (r.status === 400 || r.status === 403 || r.status === 404) return null;
	if (!r.ok) throw new Error(`core-api: ${r.status}`);
	const p = await r.json();
	return { uuid: p.userId, nickname: p.nickname };
}

export const redeemCode = (code: string) => call('/token', { code });
/** null — такого активного гравця немає (або він забанений). */
export const findPlayer = (nickname: string) => (/^[A-Za-z0-9_]{3,16}$/.test(nickname) ? call(`/players/${nickname}`) : Promise.resolve(null));
