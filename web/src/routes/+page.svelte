<script lang="ts">
	import { STATUS_LABEL } from '#lib/election.ts';
	import { formatTime } from '#lib/time.ts';

	let { data } = $props();
	const done = ['PUBLISHED', 'CANCELLED', 'DISPUTED'];
	const active = $derived(data.elections.filter((e) => !done.includes(e.status)));
	const past = $derived(data.elections.filter((e) => done.includes(e.status)));

	const next = (e: (typeof data.elections)[number]) =>
		({
			SCHEDULED: `Реєстрація кандидатів з ${formatTime(e.registrationStartsAt)}`,
			REGISTRATION: `Заявки приймають до ${formatTime(e.registrationEndsAt)}`,
			CAMPAIGN: `Голосування почнеться ${formatTime(e.votingStartsAt)}`,
			VOTING: `Голосувати можна до ${formatTime(e.votingEndsAt)}`,
			CLOSED: 'Голосування закрито'
		})[e.status as string] ?? `Голосування: ${formatTime(e.votingStartsAt)}`;
</script>

<svelte:head>
	<title>Вибори Долини Капібар</title>
	<meta name="description" content="Вибори на сервері CapyLand: кандидати, явка й результати, які кожен може перевірити." />
</svelte:head>

{#snippet card(e: (typeof data.elections)[number])}
	<li>
		<a class="panel card" href="/e/{e.id}">
			<span class={['status', { live: e.status === 'VOTING' }]}>{STATUS_LABEL[e.status]}</span>
			<strong class="display">{e.title}</strong>
			<span class="muted">{next(e)}</span>
		</a>
	</li>
{/snippet}

<h1>Вибори Долини Капібар</h1>
<p class="muted">Кандидати подаються тут, голосують на дільниці в грі. Кожен може перевірити свій бюлетень і весь підрахунок.</p>

<h2>Зараз</h2>
{#if active.length}
	<ul class="list">{#each active as e (e.id)}{@render card(e)}{/each}</ul>
{:else}
	<p class="panel">Зараз виборів немає. Коли ЦВК призначить нові, вони з'являться тут.</p>
{/if}

{#if past.length}
	<h2>Минулі</h2>
	<ul class="list">{#each past as e (e.id)}{@render card(e)}{/each}</ul>
{/if}

<style>
	.list { list-style: none; padding: 0; }
	.card { display: grid; gap: 0.35rem; color: var(--text); text-decoration: none; }
	.card:hover { border-color: var(--field-line); }
	.card strong { font-size: 1.15rem; font-weight: 600; }
	.status { color: var(--accent); font-weight: 600; font-size: 0.875rem; }
	.live::before { content: ''; display: inline-block; inline-size: 0.6rem; block-size: 0.6rem; margin-inline-end: 0.5rem; border-radius: 50%; background: var(--ok); }
</style>
