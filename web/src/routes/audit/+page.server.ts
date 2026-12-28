import { auditPage } from '#lib/server/audit.ts';
import { pluginKeys } from '#lib/server/plugin.ts';

export const load = async ({ url }) => {
	const before = url.searchParams.get('before') ?? '';
	const election = url.searchParams.get('election');
	return { ...(await auditPage(/^[1-9]\d{0,14}$/.test(before) ? Number(before) : null, 50, election)), election, keys: await pluginKeys() };
};
