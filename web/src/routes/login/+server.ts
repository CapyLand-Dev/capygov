import { redirect } from '@sveltejs/kit';
import { loginUrl } from '#lib/server/core-api.ts';
import { token } from '#lib/server/session.ts';

export const GET = ({ url, cookies }) => {
	const to = url.searchParams.get('to') ?? '/';
	const state = token();
	cookies.set('__Host-capygov_login', JSON.stringify({ state, to }), { path: '/', httpOnly: true, secure: true, sameSite: 'lax', maxAge: 1800 });
	const target = loginUrl(state);
	redirect(303, target, { external: [new URL(target).origin] });
};
