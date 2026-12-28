import { getElection } from '#lib/server/elections.ts';
import { missing, open } from '#lib/server/web.ts';

export const GET = async ({ params }) => {
	const e = await getElection(params.id);
	if (!e) return missing();
	return open({
		electionId: e.id, voted: e.voted ?? 0,
		...(e.eligible !== null ? { eligible: e.eligible } : {}),
		...(e.lastSyncAt ? { updatedAt: e.lastSyncAt } : {})
	});
};
