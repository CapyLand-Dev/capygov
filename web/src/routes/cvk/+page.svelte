<script lang="ts">
	import { enhance } from '$app/forms';
	import { STATUS_LABEL } from '#lib/election.ts';
	import { keep } from '#lib/forms.ts';
	import { formatTime } from '#lib/time.ts';

	let { data, form } = $props();
	const KIND = { SCHEDULE: 'Затвердити правила й призначити вибори', CANCEL: 'Скасувати вибори', CVK_ADD: 'Додати до ЦВК', CVK_REMOVE: 'Виключити з ЦВК', REJECT_APPLICATION: 'Відмовити кандидату' };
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
		{#if p.payload.reason ?? p.payload.basis}<p class="text">{p.payload.reason ?? p.payload.basis}</p>{/if}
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
<ul class="plain">
	{#each data.members as m (m.uuid)}
		<li class="panel">
			<strong>{m.nickname}</strong> <span class="small muted">з {formatTime(m.since)}</span>
			<details>
				<summary>Запропонувати виключити</summary>
				<form method="POST" action="?/propose" {@attach enhance(keep)}>
					<input type="hidden" name="kind" value="CVK_REMOVE" /><input type="hidden" name="uuid" value={m.uuid} />
					<div class="field"><label for="b-{m.uuid}">Рішення парламенту (посилання або номер)</label><input id="b-{m.uuid}" name="basis" required minlength="5" maxlength="500" /></div>
					<button>Запропонувати</button>
				</form>
			</details>
		</li>
	{/each}
</ul>
<form class="panel" method="POST" action="?/propose" {@attach enhance(keep)} aria-labelledby="add">
	<h3 id="add">Додати члена ЦВК</h3>
	<input type="hidden" name="kind" value="CVK_ADD" />
	<div class="cols">
		<div class="field"><label for="nick">Нік гравця</label><input id="nick" name="nickname" required minlength="3" maxlength="16" pattern="[A-Za-z0-9_]+" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" /></div>
		<div class="field"><label for="basis">Рішення парламенту (посилання або номер)</label><input id="basis" name="basis" required minlength="5" maxlength="500" /></div>
	</div>
	<button>Запропонувати</button>
</form>

<style>
	.plain { list-style: none; padding: 0; }
</style>
