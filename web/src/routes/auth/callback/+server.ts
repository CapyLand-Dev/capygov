import { error, redirect } from '@sveltejs/kit';
import { redeemCode } from '#lib/server/core-api.ts';
import { createSession } from '#lib/server/session.ts';

/** Лише власні сторінки: інакше вхід став би відкритим перенаправленням. */
const local = (to: unknown, origin: string) => {
	if (typeof to !== 'string' || !to.startsWith('/') || !URL.canParse(to, origin)) return '/';
	const u = new URL(to, origin);
	return u.origin === origin ? u.pathname + u.search : '/';
};

export const GET = async ({ url, cookies }) => {
	let saved: { state?: unknown; to?: unknown } = {};
	try {
		saved = JSON.parse(cookies.get('__Host-capygov_login') ?? '{}');
	} catch {
		// зіпсована кука — те саме, що її немає
	}
	cookies.delete('__Host-capygov_login', { path: '/', secure: true });
	const state = url.searchParams.get('state');
	// Код без нашої куки міг підсунути хтось інший, щоб увести людину у свій акаунт.
	if (!state || state !== saved?.state) error(400, 'Вхід застарів. Натисніть «Увійти» ще раз.');

	const player = await redeemCode(url.searchParams.get('code') ?? '').catch((e) => {
		console.error('[sso]', e);
		error(502, 'CapyLand зараз не відповідає. Спробуйте за хвилину.');
	});
	if (!player) error(403, 'Код входу не діє або акаунт заблоковано. Спробуйте увійти ще раз.');
	await createSession(cookies, player);
	redirect(303, local(saved.to, url.origin));
};
