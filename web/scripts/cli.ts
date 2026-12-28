// Службові дії адміністратора сервера. Кожна потрапляє в публічний журнал.
//   npm run cli cvk-list
//   npm run cli cvk-add <нік>
//   npm run cli cvk-remove <нік>
//   npm run cli plugin-key <публічний ключ>
//   npm run cli verify-audit
import { verifyChain } from '../src/lib/server/audit.ts';
import { findPlayer } from '../src/lib/server/core-api.ts';
import { addMember, members, removeMember } from '../src/lib/server/cvk.ts';
import { inTx, sql } from '../src/lib/server/db.ts';
import { setPluginKey } from '../src/lib/server/plugin.ts';

const [command, ...args] = process.argv.slice(2);
const actor = { type: 'system', name: 'cli' } as const;
const list = async () => {
	const all = await members();
	console.log(`Склад ЦВК (${all.length}): ${all.map((m) => m.nickname).join(', ') || 'нікого'}`);
	if (all.length < 2) console.log('Увага: для рішень потрібно щонайменше двоє.');
};
try {
	if (command === 'cvk-list') await list();
	else if (command === 'cvk-add') {
		const player = await findPlayer(args[0] ?? '');
		if (!player) throw new Error('Такого гравця немає на сайті CapyLand або він заблокований');
		await inTx((tx) => addMember(tx, actor, player));
		await list();
	} else if (command === 'cvk-remove') {
		if (!args[0]) throw new Error('cvk-remove <нік>');
		await inTx((tx) => removeMember(tx, actor, args[0]));
		await list();
	} else if (command === 'plugin-key') console.log('keyId', await setPluginKey(args[0] ?? '', actor));
	else if (command === 'verify-audit') {
		const broken = await verifyChain();
		if (broken) throw new Error(`Журнал пошкоджено, перший невірний запис: ${broken}`);
		console.log('Журнал цілий');
	} else throw new Error('Команди: cvk-list, cvk-add, cvk-remove, plugin-key, verify-audit');
} catch (e) {
	console.error((e as Error).message);
	process.exitCode = 1;
} finally {
	await sql.end();
}
