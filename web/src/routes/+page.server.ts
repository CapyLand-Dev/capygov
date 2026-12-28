import { listElections } from '#lib/server/elections.ts';

export const load = async () => ({
	elections: (await listElections()).map(({ id, status, config: c, voted }) => ({
		id, status, voted, title: c.title, office: c.office, registrationStartsAt: c.registrationStartsAt,
		registrationEndsAt: c.registrationEndsAt, votingStartsAt: c.votingStartsAt, votingEndsAt: c.votingEndsAt
	}))
});
