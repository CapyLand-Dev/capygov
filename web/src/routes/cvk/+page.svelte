<script lang="ts">
	import { enhance } from '$app/forms';
	import { STATUS_LABEL } from '#lib/election.ts';
	import { keep } from '#lib/forms.ts';
	import { formatTime } from '#lib/time.ts';

	let { data, form } = $props();
	const KIND = { SCHEDULE: 'Затвердити правила й призначити вибори', CANCEL: 'Скасувати вибори', REJECT_APPLICATION: 'Відмовити кандидату' };
	const title = (id: string | null) => data.elections.find((e) => e.id === id)?.title ?? id;
</script>

<svelte:head><title>Панель ЦВК</title></svelte:head>
<h1>Панель ЦВК</h1>
<p class="muted">Кожне рішення виконується, коли його підтвердить другий член ЦВК. Усе потрапляє в публічний журнал.</p>
{#if form?.message}<p class="notice danger" role="alert">{form.message}</p>{/if}

<h2>Чекають на підтвердження ({data.proposals.length})</h2>
{#each data.proposals as p (p.id)}
	<article class="panel">
		<h3>{KIND[p.kind]}{p.payload.nickname ? `: ${p.payload.nickname}` : ''}</h3>
		{#if p.electionId}<p><a href="/cvk/{p.electionId}">{title(p.electionId)}</a></p>{/if}
		{#if p.payload.reason}<p class="text">{p.payload.reason}</p>{/if}
		<p class="small muted">Пропонує {p.createdBy}. Діє до {formatTime(p.expiresAt)}.</p>
		{#if p.createdByUuid === data.player?.uuid}
			<form method="POST" action="?/withdraw" {@attach enhance(keep)}><input type="hidden" name="id" value={p.id} /><button>Відкликати</button></form>
		{:else}
			{#if p.kind === 'SCHEDULE'}<p>Перед підтвердженням перегляньте правила: потім їх не змінити.</p>{/if}
			<form method="POST" action="?/approve" {@attach enhance(keep)}><input type="hidden" name="id" value={p.id} /><button class="primary">Підтвердити</button></form>
		{/if}
	</article>
{:else}<p class="panel">Нічого підтверджувати.</p>{/each}

<div class="row between"><h2>Вибори</h2><a class="button primary" href="/cvk/new">Створити вибори</a></div>
<ul class="plain">
	{#each data.elections as e (e.id)}
		<li class="panel row between"><a href="/cvk/{e.id}">{e.title}</a><span class="muted">{STATUS_LABEL[e.status]}</span></li>
	{:else}<li class="panel">Виборів ще не було.</li>{/each}
</ul>

<h2>Склад ЦВК</h2>
<p class="muted">Склад змінює адміністрація сервера.</p>
<ul class="plain">
	{#each data.members as m (m.uuid)}<li class="panel"><strong>{m.nickname}</strong> <span class="small muted">з {formatTime(m.since)}</span></li>{/each}
</ul>

<style>
	.plain { list-style: none; padding: 0; }
</style>
