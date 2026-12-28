import { pluginKeys } from '#lib/server/plugin.ts';
import { open } from '#lib/server/web.ts';

export const GET = async () => open(await pluginKeys());
