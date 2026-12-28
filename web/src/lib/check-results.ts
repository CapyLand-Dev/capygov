// Перевірка опублікованих результатів у браузері відвідувача. Серверу на слово не віримо.
import { checkResults, hashJson, keyIdOf, resultsMessage, verifyEd25519, type Results } from './protocol.ts';

export type Published = { status: string; results: Results; signature: string; keyId: string; publicKey: string; outcome: { kind: 'WINNER' | 'TIE' | 'NO_VOTES'; winnerIds: string[] } };
export type Check = { label: string; ok: boolean | null };

/** null, коли браузер не вміє Ed25519: це не означає, що підпис поганий. */
async function signatureOk(p: Published): Promise<boolean | null> {
	const generated = await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify']).catch(() => null);
	if (!generated) return null;
	return (await keyIdOf(p.publicKey)) === p.keyId && (await verifyEd25519(p.publicKey, resultsMessage(p.results), p.signature));
}

export async function checkAll(p: Published, config: unknown): Promise<Check[]> {
	const r = p.results;
	return [
		{ label: 'Підпис ігрового сервера справжній', ok: await signatureOk(p) },
		{ label: 'Голоси перераховано з бюлетенів, підсумок збігається', ok: checkResults(r).length === 0 },
		{ label: 'Правила ті самі, що затвердила ЦВК', ok: (await hashJson(config)) === r.configHash },
		{ label: 'Список кандидатів ніхто не змінював', ok: (await hashJson(r.candidates)) === r.candidatesHash }
	];
}
