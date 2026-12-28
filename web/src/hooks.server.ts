import { error, redirect } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { publishHead } from '#lib/server/audit.ts';
import { finalizeDue } from '#lib/server/elections.ts';
import { loadSession } from '#lib/server/session.ts';

const report = (name: string) => (cause: unknown) => console.error(`[${name}]`, cause);

/** Один процес, тому звичайного таймера досить. Повторний запуск безпечний: рішення приймає транзакція. */
export const init = () => {
	setInterval(() => void finalizeDue().catch(report('finalize')), 15_000);
	const webhook = process.env.AUDIT_DISCORD_WEBHOOK;
	if (webhook) setInterval(() => void publishHead(webhook).catch(report('discord')), 60_000);
};

export const handle: Handle = async ({ event, resolve }) => {
	const path = event.url.pathname;
	const api = path.startsWith('/api/');
	Object.assign(event.locals, api ? { player: null, cvk: false } : await loadSession(event.cookies));

	// Саме тут, а не в layout: дії форм layout не проходять.
	if (path === '/cvk' || path.startsWith('/cvk/')) {
		if (!event.locals.player) redirect(303, `/login?to=${encodeURIComponent(path)}`);
		if (!event.locals.cvk) error(403, 'Ця сторінка лише для членів ЦВК');
	}

	const response = await resolve(event);
	response.headers.set('X-Content-Type-Options', 'nosniff');
	response.headers.set('Referrer-Policy', 'same-origin');
	response.headers.set('X-Frame-Options', 'DENY');
	if (event.locals.player) response.headers.set('Cache-Control', 'private, no-store');
	return response;
};
