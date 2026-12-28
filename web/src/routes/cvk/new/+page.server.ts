import { redirect } from '@sveltejs/kit';
import { createElection } from '#lib/server/elections.ts';
import { act, parseJson } from '#lib/server/web.ts';

export const actions = {
	default: async ({ request, locals }) => {
		const form = await request.formData();
		const result = await act(() => createElection({ type: 'cvk', ...locals.player! }, parseJson(form.get('config'))));
		if ('ok' in result) redirect(303, `/cvk/${result.value}`);
		return result;
	}
};
