import { redirect } from '@sveltejs/kit';
import { Invalid } from '#lib/election.ts';
import { findPlayer } from '#lib/server/core-api.ts';
import { approve, members, openProposals, propose, withdraw } from '#lib/server/cvk.ts';
import { listElections } from '#lib/server/elections.ts';
import { act } from '#lib/server/web.ts';

export const load = async () => ({
	proposals: await openProposals(),
	members: await members(),
	elections: (await listElections(true)).map(({ id, status, config }) => ({ id, status, title: config.title }))
});

const find = (nickname: string) =>
	findPlayer(nickname).catch(() => {
		throw new Invalid('CapyLand зараз не відповідає. Спробуйте за хвилину.');
	});
const proposalId = (form: FormData) => {
	const id = Number(form.get('id'));
	if (!Number.isSafeInteger(id)) throw new Invalid('Такої пропозиції немає');
	return id;
};

/** Усі рішення ЦВК. Форми зі сторінки виборів надсилаються сюди ж. */
export const actions = {
	propose: async ({ request, locals }) => {
		const form = await request.formData();
		const result = await act(() => propose({ type: 'cvk', ...locals.player! }, Object.fromEntries(form), find));
		if ('ok' in result) redirect(303, '/cvk');
		return result;
	},
	approve: async ({ request, locals }) => {
		const form = await request.formData();
		const result = await act(async () => approve({ type: 'cvk', ...locals.player! }, proposalId(form)));
		if ('ok' in result) redirect(303, '/cvk');
		return result;
	},
	withdraw: async ({ request, locals }) => {
		const form = await request.formData();
		const result = await act(async () => withdraw({ type: 'cvk', ...locals.player! }, proposalId(form)));
		if ('ok' in result) redirect(303, '/cvk');
		return result;
	}
};
