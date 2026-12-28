import { authenticate, sync } from '#lib/server/plugin.ts';
import { plugin } from '#lib/server/web.ts';

export const POST = ({ request, url }) => plugin(async () => sync(await authenticate(request, url.pathname + url.search)));
