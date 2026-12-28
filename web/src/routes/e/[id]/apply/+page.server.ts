import { redirect } from '@sveltejs/kit';
import { Invalid } from '#lib/election.ts';
import { applicationsOf, saveApplication, withdrawApplication } from '#lib/server/applications.ts';
import { findPlayer } from '#lib/server/core-api.ts';
import { getElection } from '#lib/server/elections.ts';
import { act, found } from '#lib/server/web.ts';

export const load = async ({ params, locals }) => {
	if (!locals.player) redirect(303, `/login?to=${encodeURIComponent(`/e/${params.id}/apply`)}`);
	const election = found(await getElection(params.id));
	return { election, mine: (await applicationsOf(params.id)).find((a) => a.uuid === locals.player!.uuid) ?? null };
};

export const actions = {
	save: async ({ params, locals, request }) => {
		if (!locals.player) redirect(303, `/login?to=${encodeURIComponent(`/e/${params.id}/apply`)}`);
		const player = locals.player;
		const election = found(await getElection(params.id));
		const form = await request.formData();
		const answers = Object.fromEntries(
			election.config.application.fields.map((f) => [f.id, f.type === 'CHECKBOX' ? form.has(`f_${f.id}`) : String(form.get(`f_${f.id}`) ?? '')])
		);
		const result = await act(async () => {
			// Сесія живе добу, а забанити могли щойно.
			const current = await findPlayer(player.nickname).catch(() => {
				throw new Invalid('CapyLand зараз не відповідає. Спробуйте за хвилину.');
			});
			if (current?.uuid !== player.uuid) throw new Invalid('Акаунт заблоковано або нік змінився. Увійдіть ще раз.');
			await saveApplication(player, params.id, form.get('party'), answers);
		});
		if ('ok' in result) redirect(303, `/e/${params.id}`);
		return result;
	},
	withdraw: async ({ params, locals, request }) => {
		if (!locals.player) redirect(303, '/login');
		const player = locals.player;
		const sure = (await request.formData()).has('sure');
		const result = await act(async () => {
			if (!sure) throw new Invalid('Підтвердьте, що хочете зняти кандидатуру');
			await withdrawApplication(player, params.id);
		});
		if ('ok' in result) redirect(303, `/e/${params.id}`);
		return result;
	}
};
