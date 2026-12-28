<script lang="ts">
	import { onMount } from 'svelte';
	import { checkAll, type Check, type Published } from '#lib/check-results.ts';
	import type { ElectionConfig } from '#lib/election.ts';

	let { published, config, me }: { published: Published; config: ElectionConfig; me: string | null } = $props();
	const r = $derived(published.results);
	const names = $derived(new Map(r.candidates.map((c) => [c.id, c.partyName ?? c.nickname])));
	const tally = $derived([...r.tally].sort((a, b) => b.votes - a.votes));
	const winners = $derived(published.outcome.winnerIds.map((id) => names.get(id)).join(', '));
	const percent = (n: number) => (r.ballots.length ? Math.round((n / r.ballots.length) * 1000) / 10 : 0);

	let checks = $state<Check[] | null>(null);
	let failed = $state(false);
	onMount(async () => {
		checks = await checkAll(published, config).catch(() => null);
		failed = checks === null;
	});

	let code = $state('');
	const wanted = $derived(code.trim().toUpperCase());
	const ballot = $derived(r.ballots.find((b) => b.code === wanted));
</script>

<h2>Результати</h2>
{#if published.status === 'PUBLISHED'}
	<p class="winner display">
		{published.outcome.kind === 'WINNER' ? `Переміг кандидат: ${winners}` : published.outcome.kind === 'TIE' ? `Нічия: ${winners}` : 'Ніхто не проголосував'}
	</p>
{/if}
<ol class="panel tally">
	{#each tally as t (t.candidateId)}
		<li>
			<div class="row between"><span>{names.get(t.candidateId)}</span><span class="tabular">{t.votes} ({percent(t.votes)}%)</span></div>
			<div class="bar"><div style:inline-size="{percent(t.votes)}%"></div></div>
		</li>
	{/each}
</ol>
<p class="muted">Проголосувало {r.voters.length} із {r.eligible}, хто мав право.{#if me}{' '}{r.voters.includes(me) ? 'Ви є у списку тих, хто проголосував.' : 'Вас немає у списку тих, хто проголосував.'}{/if}</p>

<section class="panel" aria-labelledby="find">
	<h3 id="find">Знайти свій бюлетень</h3>
	<div class="field">
		<label for="code">Код, який ви отримали після голосування</label>
		<input id="code" class="code" bind:value={code} maxlength="21" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" aria-describedby="code-hint" />
		<span id="code-hint" class="hint">Наприклад, 7K2M9QXA-KAPI. Код шукає ваш браузер, на сервер він не надсилається.</span>
	</div>
	<p role="status">
		{#if ballot}<strong class="ok">Знайдено.</strong> Голос за: {names.get(ballot.candidateId)}
		{:else if wanted.length >= 12}<strong class="bad">Такого коду немає.</strong> Перевірте, чи правильно його введено.{/if}
	</p>
</section>

<section class="panel" aria-labelledby="checks">
	<h3 id="checks">Перевірка у вашому браузері</h3>
	{#if checks}
		<ul class="checks">
			{#each checks as c (c.label)}
				<li class={{ ok: c.ok, bad: c.ok === false }}>{c.ok ? '✓' : c.ok === false ? '✗ Не збігається:' : '? Ваш браузер не вміє це перевірити:'} {c.label}</li>
			{/each}
		</ul>
	{:else}<p>{failed ? 'Ваш браузер не зміг виконати перевірку.' : 'Перевіряємо…'}</p>{/if}
	<details>
		<summary>Усі бюлетені ({r.ballots.length})</summary>
		<!-- svelte-ignore a11y_no_noninteractive_tabindex (прокрутка з клавіатури) -->
		<div class="ballots" tabindex="0" role="region" aria-label="Усі бюлетені">
			<table>
				<thead><tr><th scope="col">Код</th><th scope="col">Голос за</th></tr></thead>
				<tbody>{#each r.ballots as b (b.code)}<tr><td class="code">{b.code}</td><td>{names.get(b.candidateId)}</td></tr>{/each}</tbody>
			</table>
		</div>
	</details>
	<p class="small"><a href="/api/v1/public/elections/{r.electionId}/results" data-sveltekit-reload>Завантажити все у JSON</a></p>
</section>

<style>
	.winner { font-size: 1.3rem; font-weight: 700; color: var(--accent); }
	.tally { list-style: none; display: grid; gap: 1rem; }
	.bar { block-size: 0.6rem; border-radius: 0.3rem; background: var(--surface-2); overflow: hidden; margin-block-start: 0.35rem; }
	.bar > div { block-size: 100%; background: linear-gradient(90deg, #ffa901, #ff7b02); }
	.checks { list-style: none; padding: 0; }
	.ballots { overflow: auto; max-block-size: min(30rem, 70vh); border: 1px solid var(--line); border-radius: 10px; }
	table { inline-size: 100%; border-collapse: separate; border-spacing: 0; }
	thead { position: sticky; inset-block-start: 0; z-index: 1; background: var(--surface-2); }
	th, td { padding: 0.5rem 0.75rem; text-align: start; }
	tbody tr:nth-child(even) { background: rgb(255 255 255 / 0.03); }
</style>
