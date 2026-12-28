import { error, fail, json } from '@sveltejs/kit';
import { Invalid } from '../election.ts';
import { ApiError } from './plugin.ts';

/** Виконує дію форми. Invalid показуємо користувачу, решта — помилка сервера. */
export async function act<T>(work: () => Promise<T>) {
	try {
		return { ok: true as const, value: await work() };
	} catch (e) {
		if (e instanceof Invalid) return fail(400, { message: e.message });
		throw e;
	}
}

/** Публічні дані може читати будь-хто, з будь-якого сайту. */
export const open = (data: unknown) => json(data, { headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-cache' } });
export const missing = () => json({ error: 'not_found' }, { status: 404, headers: { 'Access-Control-Allow-Origin': '*' } });

export async function plugin(work: () => Promise<unknown>) {
	try {
		return json(await work());
	} catch (e) {
		if (e instanceof ApiError) return json({ error: e.code }, { status: e.status });
		console.error('[plugin]', e);
		return json({ error: 'internal' }, { status: 500 });
	}
}

export const found = <T>(v: T | null | undefined): T => v ?? error(404, 'Такої сторінки немає');

export const parseJson = (v: unknown): unknown => {
	try {
		return JSON.parse(String(v));
	} catch {
		throw new Invalid('Форму надіслано не повністю. Оновіть сторінку.');
	}
};
