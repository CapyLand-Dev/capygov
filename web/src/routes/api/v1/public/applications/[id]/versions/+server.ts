import { versionsOf } from '#lib/server/applications.ts';
import { missing, open } from '#lib/server/web.ts';

export const GET = async ({ params }) => {
	const versions = /^\d{1,9}$/.test(params.id) ? await versionsOf(Number(params.id)) : [];
	return versions.length ? open(versions) : missing();
};
