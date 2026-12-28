import { json } from '@sveltejs/kit';
import { auditPage } from '#lib/server/audit.ts';
import { open } from '#lib/server/web.ts';

export const GET = async ({ url }) => {
	const before = url.searchParams.get('before');
	const limit = url.searchParams.get('limit') ?? '50';
	if ((before !== null && !/^[1-9]\d{0,14}$/.test(before)) || !/^\d{1,3}$/.test(limit) || +limit < 1 || +limit > 200) return json({ error: 'bad_request' }, { status: 400 });
	return open(await auditPage(before === null ? null : Number(before), Number(limit), url.searchParams.get('electionId')));
};
