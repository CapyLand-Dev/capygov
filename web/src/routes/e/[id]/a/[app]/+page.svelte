<script lang="ts">
	import { applicationStatus } from '#lib/applications.ts';
	import Answers from '#lib/components/Answers.svelte';
	import { formatTime } from '#lib/time.ts';

	let { data } = $props();
	const a = $derived(data.application);
	const title = $derived(a.current.partyName ?? a.nickname);
</script>

<svelte:head><title>{title}: заявка</title></svelte:head>
<p><a href="/e/{data.election.id}">{data.election.config.title}</a></p>
<h1>{title}</h1>
<p>{applicationStatus(a)}{a.statusReason ? `. ${a.statusReason}` : ''}</p>
{#if a.current.partyName}<p class="muted">Заявку подав(-ла) {a.nickname}</p>{/if}

{#each data.versions as v, i (v.version)}
	<section class="panel">
		<h2 style="margin-block-start: 0">{i === 0 ? 'Чинна версія' : `Версія ${v.version}`}</h2>
		<p class="muted small">{formatTime(v.at)}{v.partyName ? `, партія «${v.partyName}»` : ''}</p>
		<Answers fields={data.election.config.application.fields} answers={v.answers} />
		<p class="small muted">Хеш: <code>{v.answersHash}</code></p>
	</section>
{/each}
