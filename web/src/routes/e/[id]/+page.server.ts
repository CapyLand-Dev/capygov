import { applicationsOf } from '#lib/server/applications.ts';
import { getElection, publishedResults } from '#lib/server/elections.ts';
import { found } from '#lib/server/web.ts';

export const load = async ({ params }) => {
	const election = found(await getElection(params.id));
	return { election, applications: await applicationsOf(params.id), published: await publishedResults(params.id) };
};
