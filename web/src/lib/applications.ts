import type { Application } from '#lib/server/applications.ts';

export function applicationStatus(a: Application): string {
	if (a.status === 'REGISTERED') return 'Кандидат';
	if (a.status === 'WITHDRAWN') return 'Кандидатуру знято';
	if (a.status === 'REJECTED') return 'ЦВК відмовила';
	if (a.status === 'NOT_REGISTERED') return 'Не зареєстровано';
	return { PENDING: 'Сервер перевіряє вимоги', PASSED: 'Вимоги виконано', FAILED: 'Вимоги не виконано' }[a.check];
}
