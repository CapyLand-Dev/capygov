import { listElections } from '#lib/server/elections.ts';
import { open } from '#lib/server/web.ts';

export const GET = async () =>
	open((await listElections()).map(({ id, status, config: c }) => ({
		id, title: c.title, office: c.office, status,
		registrationStartsAt: c.registrationStartsAt, votingStartsAt: c.votingStartsAt, votingEndsAt: c.votingEndsAt
	})));
