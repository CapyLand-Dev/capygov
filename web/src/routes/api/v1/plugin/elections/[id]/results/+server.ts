import { acceptResults, authenticate } from '#lib/server/plugin.ts';
import { plugin } from '#lib/server/web.ts';

export const PUT = ({ request, url, params }) => plugin(async () => acceptResults(params.id, await authenticate(request, url.pathname + url.search)));
