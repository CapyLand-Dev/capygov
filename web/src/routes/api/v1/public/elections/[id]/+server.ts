import { candidatesOf, getElection } from '#lib/server/elections.ts';
import { missing, open } from '#lib/server/web.ts';

export const GET = async ({ params }) => {
	const e = await getElection(params.id);
	if (!e) return missing();
	return open({
		id: e.id, status: e.status, config: e.config, configHash: e.configHash,
		candidates: await candidatesOf(e.id),
		...(e.serverAcceptedAt ? { serverAcceptedAt: e.serverAcceptedAt } : {}),
		...(e.candidatesHash ? { candidatesHash: e.candidatesHash } : {}),
		...(e.cancelReason ? { cancelReason: e.cancelReason } : {}),
		...(e.disputeReason ? { disputeReason: e.disputeReason } : {})
	});
};
