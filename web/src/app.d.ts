import type { Player } from '#lib/server/applications.ts';

declare global {
	namespace App {
		interface Locals {
			player: Player | null;
			/** Чинний член ЦВК. Перевіряється в базі на кожен запит. */
			cvk: boolean;
		}
	}
}
export {};
