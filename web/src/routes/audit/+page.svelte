<script lang="ts">
	import { auditHash, ZERO_HASH } from '#lib/protocol.ts';
	import type { AuditEntry } from '#lib/server/audit.ts';
	import { formatTime } from '#lib/time.ts';

	let { data } = $props();
	const LABEL: Record<string, string> = {
		CVK_MEMBER_ADDED: 'Новий член ЦВК', CVK_MEMBER_REMOVED: 'Члена ЦВК виключено', PLUGIN_KEY_SET: 'Встановлено ключ ігрового сервера',
		ELECTION_CREATED: 'Створено чернетку виборів', ELECTION_UPDATED: 'Змінено чернетку', ELECTION_SCHEDULED: 'Вибори призначено, правила заблоковано',
		ELECTION_CANCELLED: 'Вибори скасовано', ELECTION_PUBLISHED: 'Результати опубліковано', ELECTION_DISPUTED: 'Результати не пройшли перевірку',
		PROPOSAL_CREATED: 'Пропозиція ЦВК', PROPOSAL_APPROVED: 'Пропозицію підтверджено', PROPOSAL_WITHDRAWN: 'Пропозицію відкликано',
		CONFIG_ACCEPTED_BY_SERVER: 'Ігровий сервер прийняв правила', CANDIDATES_FINALIZED: 'Зафіксовано список кандидатів',
		APPLICATION_SUBMITTED: 'Подано заявку', APPLICATION_UPDATED: 'Змінено заявку', APPLICATION_WITHDRAWN: 'Кандидатуру знято',
		APPLICATION_CHECKED: 'Заявку перевірено за вимогами', APPLICATION_REJECTED: 'ЦВК відмовила в реєстрації'
	};
	const who = (a: AuditEntry['actor']) => (a.type === 'plugin' ? 'ігровий сервер' : a.type === 'system' ? (a.name === 'cli' ? 'адміністратор сервера' : 'система') : a.type === 'cvk' ? `ЦВК, ${a.nickname}` : a.nickname);

	let result = $state<{ ok: boolean; text: string } | null>(null);
	let busy = $state(false);
	/** Читає весь журнал через публічний API й перераховує кожен хеш тут, у браузері. */
	async function verify() {
		busy = true;
		result = null;
		try {
			let next: string | null = null;
			let id: number | null = null;
			let before = '';
			let count = 0;
			let more = true;
			while (more) {
				const r = await fetch(`/api/v1/public/audit?limit=200${before}`);
				if (!r.ok) throw new Error();
				const p: { items: AuditEntry[]; nextBefore?: number } = await r.json();
				for (const { hash, ...entry } of p.items) {
					if ((next !== null && (hash !== next || entry.id !== id! - 1)) || (await auditHash(entry)) !== hash) {
						result = { ok: false, text: `Ланцюг порушено біля запису №${entry.id}.` };
						return;
					}
					next = entry.prevHash;
					id = entry.id;
					count++;
				}
				more = p.nextBefore !== undefined;
				before = `&before=${p.nextBefore}`;
			}
			const complete = count === 0 || (next === ZERO_HASH && id === 1);
			result = { ok: complete, text: complete ? `Усе гаразд: перевірено записів: ${count}, жоден не змінено й не вилучено.` : 'У журналі бракує перших записів.' };
		} catch {
			result = { ok: false, text: 'Не вдалося завантажити журнал. Спробуйте ще раз.' };
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head><title>Журнал дій</title></svelte:head>
<h1>Журнал дій</h1>
<p>Сюди потрапляє кожна дія ЦВК, кандидатів і сервера. Кожен запис містить хеш попереднього, тому непомітно змінити минуле не вийде.</p>
<div class="panel">
	<div class="row"><button class="primary" onclick={verify} disabled={busy}>{busy ? 'Перевіряємо…' : 'Перевірити весь журнал'}</button></div>
	<p role="status" class={{ ok: result?.ok, bad: result?.ok === false }}>{result?.text ?? ''}</p>
	<p class="small muted">Останній хеш: <code>{data.headHash}</code></p>
	{#if data.keys.active}<p class="small muted">Ключ ігрового сервера: <code>{data.keys.active.publicKey}</code></p>{/if}
</div>
{#if data.election}<p>Показано лише вибори <code>{data.election}</code>. <a href="/audit">Показати всі записи</a></p>{/if}

<ol class="log">
	{#each data.items as i (i.id)}
		<li>
			<div class="row between"><strong>{LABEL[i.action] ?? i.action}</strong><span class="small muted tabular">№{i.id}, {formatTime(i.at)}</span></div>
			<div class="small muted">{who(i.actor)}{#if i.electionId}, <a href="/e/{i.electionId}">{i.electionId}</a>{/if}</div>
			<details class="small"><summary>Подробиці</summary><pre class="code">{JSON.stringify(i.changes, null, 2)}</pre><p>Хеш: <code>{i.hash}</code></p></details>
		</li>
	{:else}<li>Записів ще немає.</li>{/each}
</ol>
{#if data.nextBefore}<a class="button" href="/audit?before={data.nextBefore}{data.election ? `&election=${data.election}` : ''}">Старіші записи</a>{/if}

<style>
	.log { list-style: none; padding: 0; }
	.log li { padding-block: 0.9rem; border-block-end: 1px solid var(--line); }
</style>
