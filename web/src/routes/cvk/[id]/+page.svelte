<script lang="ts">
	import { applicationStatus } from '#lib/applications.ts';
	import Answers from '#lib/components/Answers.svelte';
	import Editor from '#lib/components/Editor.svelte';
	import Rules from '#lib/components/Rules.svelte';
	import { STATUS_LABEL } from '#lib/election.ts';
	import { formatTime } from '#lib/time.ts';

	let { data, form } = $props();
	const e = $derived(data.election);
	const scheduling = $derived(data.proposals.some((p) => p.kind === 'SCHEDULE'));
	const waiting = $derived(data.applications.filter((a) => a.status === 'SUBMITTED' && a.check === 'PENDING'));
	const overdue = $derived(!e.candidatesHash && Date.parse(e.config.candidatesFinalAt) < Date.now() && waiting.length > 0);
	const running = $derived(['SCHEDULED', 'REGISTRATION', 'CAMPAIGN', 'VOTING'].includes(e.status) || (e.status === 'CLOSED' && !data.applications.some((a) => a.status === 'REGISTERED')));
</script>

<svelte:head><title>{e.config.title}: ЦВК</title></svelte:head>
<p><a href="/cvk">Панель ЦВК</a></p>
<h1>{e.config.title}</h1>
<p>{STATUS_LABEL[e.status]}{#if e.status !== 'DRAFT'}. <a href="/e/{e.id}">Публічна сторінка</a>{/if}</p>
{#if data.proposals.length}<p class="notice">Є пропозиції, що чекають на другого члена ЦВК: <a href="/cvk">переглянути</a></p>{/if}

{#if e.status === 'DRAFT'}
	<h2>Правила</h2>
	<Rules config={e.config} hash={e.configHash} />
	{#if !scheduling}
		<!-- Рішення обробляє сторінка /cvk, вона ж покаже помилку. -->
		<form class="panel" method="POST" action="/cvk?/propose">
			<input type="hidden" name="kind" value="SCHEDULE" /><input type="hidden" name="electionId" value={e.id} /><input type="hidden" name="configHash" value={e.configHash} />
			<p>Коли другий член ЦВК підтвердить, правила заблокуються, а вибори з'являться на сайті.</p>
			<button class="primary">Запропонувати затвердити</button>
		</form>
	{/if}
	<h2>Змінити чернетку</h2>
	{#if form && 'ok' in form}<p class="ok" role="status">Збережено.</p>{/if}
	{#if scheduling}<p class="muted">Якщо щось змінити, пропозиція затвердити правила перестане діяти.</p>{/if}
	<Editor config={e.config} action="?/save" message={form && 'message' in form ? form.message : undefined} />
{:else}
	<h2>Зв'язок з ігровим сервером</h2>
	<ul class="panel plain">
		<li class={{ ok: e.serverAcceptedAt }}>{e.serverAcceptedAt ? `✓ Сервер прийняв правила ${formatTime(e.serverAcceptedAt)}` : 'Сервер ще не прийняв правила'}</li>
		<li class={{ ok: e.pluginHasCandidates }}>{e.pluginHasCandidates ? '✓ Сервер отримав список кандидатів' : e.candidatesHash ? 'Список зафіксовано, сервер його ще не отримав' : 'Список кандидатів ще не зафіксовано'}</li>
		<li class="muted">{e.lastSyncAt ? `Останній зв'язок: ${formatTime(e.lastSyncAt)}` : "Зв'язку ще не було"}</li>
	</ul>
	{#if overdue}<p class="notice danger" role="alert">Список не фіксується: сервер ще не перевірив заявки ({waiting.map((a) => a.nickname).join(', ')}). Перевірте, чи працює плагін. Без списку голосування не почнеться.</p>{/if}
	{#if e.resultsPending}<p class="notice danger">Сервер порахував голоси, але ще не зміг передати результати. Він пробує знову сам.</p>{/if}

	<h2>Заявки ({data.applications.length})</h2>
	{#each data.applications as a (a.id)}
		<article class="panel">
			<div class="row between"><h3>{a.current.partyName ?? a.nickname}</h3><span class="muted small">{applicationStatus(a)}</span></div>
			{#if a.current.partyName}<p class="muted">Подав(-ла) {a.nickname}. Перевірте, чи це справді голова партії.</p>{/if}
			{#if a.statusReason}<p class="muted">{a.statusReason}</p>{/if}
			<Answers fields={e.config.application.fields} answers={a.current.answers} />
			{#if a.status === 'SUBMITTED' && !e.candidatesHash}
				<details>
					<summary>Запропонувати відмовити</summary>
					<form method="POST" action="/cvk?/propose">
						<input type="hidden" name="kind" value="REJECT_APPLICATION" /><input type="hidden" name="applicationId" value={a.id} />
						<div class="field"><label for="r-{a.id}">Причина, її побачать усі</label><textarea id="r-{a.id}" name="reason" required minlength="10" maxlength="1000"></textarea></div>
						<button>Запропонувати відмову</button>
					</form>
				</details>
			{/if}
		</article>
	{:else}<p class="panel">Заявок немає.</p>{/each}

	<h2>Правила</h2>
	<Rules config={e.config} hash={e.configHash} />

	{#if running}
		<h2>Скасувати вибори</h2>
		<form class="panel" method="POST" action="/cvk?/propose">
			<input type="hidden" name="kind" value="CANCEL" /><input type="hidden" name="electionId" value={e.id} />
			<div class="field"><label for="cancel">Причина, її побачать усі</label><textarea id="cancel" name="reason" required minlength="10" maxlength="1000"></textarea></div>
			<button>Запропонувати скасувати</button>
		</form>
	{/if}
{/if}

<style>
	.plain { list-style: none; }
</style>
