// Службові дії адміністратора сервера. Кожна потрапляє в публічний журнал.
//   npm run cli cvk-add <uuid> <нік> "<підстава>"   лише доки в ЦВК менше двох людей
//   npm run cli plugin-key <публічний ключ>
//   npm run cli verify-audit
import { verifyChain } from '../src/lib/server/audit.ts';
import { addMember } from '../src/lib/server/cvk.ts';
import { inTx, sql } from '../src/lib/server/db.ts';
import { setPluginKey } from '../src/lib/server/plugin.ts';

const [command, ...args] = process.argv.slice(2);
const actor = { type: 'system', name: 'cli' } as const;
try {
	if (command === 'cvk-add') {
		const [uuid, nickname, basis] = args;
		if (!/^[0-9a-f-]{36}$/.test(uuid ?? '') || !/^[A-Za-z0-9_]{3,16}$/.test(nickname ?? '') || !basis) throw new Error('cvk-add <uuid> <нік> "<підстава>"');
		await inTx(async (tx) => {
			const [{ n }] = await tx`select count(*)::int as n from cvk_members where removed_at is null`;
			if (n >= 2) throw new Error('У ЦВК уже двоє або більше. Далі склад змінює сама ЦВК у панелі.');
			await addMember(tx, actor, { uuid, nickname, basis });
		});
		console.log(`${nickname} у складі ЦВК`);
	} else if (command === 'plugin-key') console.log('keyId', await setPluginKey(args[0] ?? '', actor));
	else if (command === 'verify-audit') {
		const broken = await verifyChain();
		if (broken) throw new Error(`Журнал пошкоджено, перший невірний запис: ${broken}`);
		console.log('Журнал цілий');
	} else throw new Error('Команди: cvk-add, plugin-key, verify-audit');
} catch (e) {
	console.error((e as Error).message);
	process.exitCode = 1;
} finally {
	await sql.end();
}
