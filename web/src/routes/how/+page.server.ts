import { members } from '#lib/server/cvk.ts';

export const load = async () => ({ members: await members() });
