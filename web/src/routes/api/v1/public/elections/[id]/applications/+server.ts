import { applicationsOf } from '#lib/server/applications.ts';
import { getElection } from '#lib/server/elections.ts';
import { missing, open } from '#lib/server/web.ts';

export const GET = async ({ params }) => ((await getElection(params.id)) ? open(await applicationsOf(params.id)) : missing());
