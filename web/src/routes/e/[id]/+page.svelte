<script lang="ts">
	import { onMount } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { applicationStatus } from '#lib/applications.ts';
	import Answers from '#lib/components/Answers.svelte';
	import ResultsView from '#lib/components/ResultsView.svelte';
	import Rules from '#lib/components/Rules.svelte';
	import { STATUS_LABEL } from '#lib/election.ts';
	import { formatTime } from '#lib/time.ts';

	let { data } = $props();
	const e = $derived(data.election);
	const c = $derived(e.config);
	const mine = $derived(data.applications.find((a) => a.uuid === data.player?.uuid));
	const canApply = $derived(e.status === 'REGISTRATION' && (!mine || mine.status === 'SUBMITTED'));
	const live = $derived(e.status === 'VOTING' || e.status === 'CLOSED');
	const order = ['SCHEDULED', 'REGISTRATION', 'CAMPAIGN', 'VOTING', 'CLOSED', 'PUBLISHED'];
	const steps = $derived([
		{ name: 'Реєстрація', at: c.registrationStartsAt, from: 1, to: 1 },
		{ name: 'Розгляд і агітація', at: c.registrationEndsAt, from: 2, to: 2 },
		{ name: 'Голосування', at: c.votingStartsAt, from: 3, to: 3 },
		{ name: 'Результати', at: c.votingEndsAt, from: 4, to: 5 }
	]);
	const now = $derived(e.status === 'DISPUTED' ? 5 : order.indexOf(e.status));
	const shown = $derived(e.candidatesHash ? data.applications.filter((a) => a.status === 'REGISTERED') : data.applications.filter((a) => a.status === 'SUBMITTED'));
	const others = $derived(data.applications.filter((a) => !shown.includes(a)));

	onMount(() => {
		const timer = setInterval(() => live && document.visibilityState === 'visible' && void invalidateAll(), 30_000);
		return () => clearInterval(timer);
	});
</script>

<svelte:head>
	<title>{c.title}</title>
	<meta name="description" content="{c.title}: {STATUS_LABEL[e.status]}" />
</svelte:head>

<p class="status">{STATUS_LABEL[e.status]}</p>
<h1>{c.title}</h1>

{#if e.status === 'CANCELLED'}
	<div class="notice danger"><h3>Вибори скасовано</h3><p class="text">{e.cancelReason}</p></div>
{:else}
	<ol class="steps">
		{#each steps as s (s.name)}
			<li class={{ past: now > s.to }} aria-current={now >= s.from && now <= s.to ? 'step' : undefined}>
				<strong>{s.name}</strong><span class="small muted">{formatTime(s.at)}</span>
			</li>
		{/each}
	</ol>
{/if}
{#if e.status === 'DISPUTED'}
	<div class="notice danger">
		<h3>Перевірка результатів не пройшла</h3>
		<p>Причина: {e.disputeReason}. Дані нижче опубліковано як є, щоб кожен міг розібратися.</p>
	</div>
{/if}

{#if canApply}
	<div class="notice row between">
		<span>
			{#if mine}Вашу заявку подано. Її можна змінювати до {formatTime(c.registrationEndsAt)}.
			{:else if c.application.applicants === 'PARTY'}Ви голова партії? Подайте її на вибори до {formatTime(c.registrationEndsAt)}.
			{:else}Хочете балотуватися? Подайте заявку до {formatTime(c.registrationEndsAt)}.{/if}
		</span>
		<a class="button primary" href="/e/{e.id}/apply" data-sveltekit-preload-data="off">{mine ? 'Змінити заявку' : 'Подати заявку'}</a>
	</div>
{:else if e.status === 'CAMPAIGN' && mine?.status === 'SUBMITTED' && !e.candidatesHash}
	<p><a href="/e/{e.id}/apply">Зняти свою кандидатуру</a></p>
{/if}

{#if live}
	<section class="panel" aria-labelledby="turnout">
		<h2 id="turnout" style="margin-block-start: 0">Явка</h2>
		<p class="big display tabular">{e.voted ?? 0}{#if e.eligible}<span class="muted">{` із ${e.eligible}`}</span>{/if}</p>
		<p class="muted small">{e.lastSyncAt ? `Дані з сервера: ${formatTime(e.lastSyncAt)}.` : 'Сервер ще не надіслав даних.'} Хто скільки набрав, до закриття не знає ніхто, навіть ЦВК.</p>
	</section>
	{#if e.status === 'CLOSED'}<p class="muted">Голосування закрито. Результати з'являться, щойно ігровий сервер їх надішле, зазвичай за хвилину.</p>{/if}
{/if}
{#if e.status === 'VOTING'}
	<section class="panel" aria-labelledby="where">
		<h3 id="where">Де проголосувати</h3>
		<ul>{#each c.stations as s (s.id)}<li>{s.name}: <span class="tabular">{s.x} {s.y} {s.z}</span>, світ {s.world}</li>{/each}</ul>
		<p>Підійдіть до дільниці в грі та введіть <code>/vybory</code>.</p>
	</section>
{/if}

{#if data.published}<ResultsView published={data.published} config={c} me={data.player?.uuid ?? null} />{/if}

<h2>{e.candidatesHash ? 'Кандидати' : 'Заявки'} ({shown.length})</h2>
{#each shown as a (a.id)}
	<article class="panel">
		<div class="row between">
			<h3>{a.current.partyName ?? a.nickname}</h3>
			<span class="small muted">{applicationStatus(a)}</span>
		</div>
		{#if a.current.partyName}<p class="muted">Голова: {a.nickname}</p>{/if}
		{#if a.statusReason}<p class="muted">{a.statusReason}</p>{/if}
		<Answers fields={c.application.fields} answers={a.current.answers} />
		<p class="small"><a href="/e/{e.id}/a/{a.id}">{a.current.version > 1 ? `Історія правок: ${a.current.version}` : 'Сторінка заявки'}</a></p>
	</article>
{:else}
	<p class="panel">{e.candidatesHash ? 'Жодного кандидата не зареєстровано.' : 'Заявок ще немає.'}</p>
{/each}
{#if others.length}
	<details class="panel">
		<summary>Інші заявки ({others.length})</summary>
		<ul>
			{#each others as a (a.id)}
				<li><a href="/e/{e.id}/a/{a.id}">{a.current.partyName ?? a.nickname}</a>: {applicationStatus(a).toLowerCase()}{a.statusReason ? `. ${a.statusReason}` : ''}</li>
			{/each}
		</ul>
	</details>
{/if}

<h2>Правила</h2>
<Rules config={c} hash={e.configHash} />
<p class="muted small">
	{e.serverAcceptedAt ? `Ігровий сервер прийняв ці правила ${formatTime(e.serverAcceptedAt)}. Змінити їх уже не можна.` : 'Ігровий сервер ще не підтвердив, що отримав ці правила.'}
	<a href="/audit?election={e.id}">Журнал цих виборів</a>
</p>

<style>
	.status { color: var(--accent); font-weight: 600; margin: 0; }
	.big { font-size: 2rem; font-weight: 700; margin: 0; }
	.steps { list-style: none; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr)); gap: 0.75rem; margin-block: 1.25rem; }
	.steps li { display: grid; padding-block-start: 0.6rem; border-block-start: 4px solid var(--surface-2); }
	.steps li.past { border-color: #a35c12; }
	.steps li[aria-current] { border-color: var(--accent); }
	.steps li[aria-current] strong { color: var(--accent); }
</style>
