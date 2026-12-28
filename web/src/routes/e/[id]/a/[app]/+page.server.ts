import { applicationsOf, versionsOf } from '#lib/server/applications.ts';
import { getElection } from '#lib/server/elections.ts';
import { found } from '#lib/server/web.ts';

export const load = async ({ params }) => {
	const election = found(await getElection(params.id));
	const application = found((await applicationsOf(params.id)).find((a) => String(a.id) === params.app));
	return { election, application, versions: (await versionsOf(application.id)).reverse() };
};
