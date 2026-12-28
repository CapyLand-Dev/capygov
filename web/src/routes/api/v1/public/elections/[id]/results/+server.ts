import { publishedResults } from '#lib/server/elections.ts';
import { missing, open } from '#lib/server/web.ts';

export const GET = async ({ params }) => {
	const r = await publishedResults(params.id);
	return r ? open(r) : missing();
};
