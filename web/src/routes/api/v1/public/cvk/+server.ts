import { members } from '#lib/server/cvk.ts';
import { open } from '#lib/server/web.ts';

export const GET = async () => open(await members());
