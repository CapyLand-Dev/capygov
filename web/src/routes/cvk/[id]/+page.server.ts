import { applicationsOf } from '#lib/server/applications.ts';
import { openProposals } from '#lib/server/cvk.ts';
import { getElection, updateElection } from '#lib/server/elections.ts';
import { act, found, parseJson } from '#lib/server/web.ts';

export const load = async ({ params }) => {
	const election = found(await getElection(params.id, true));
	return { election, applications: await applicationsOf(params.id), proposals: (await openProposals()).filter((p) => p.electionId === params.id) };
};

export const actions = {
	save: async ({ params, request, locals }) => {
		const form = await request.formData();
		return act(() => updateElection({ type: 'cvk', ...locals.player! }, params.id, parseJson(form.get('config'))));
	}
};
