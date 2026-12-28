<script lang="ts">
	import { enhance } from '$app/forms';
	import { keep } from '#lib/forms.ts';
	import { formatTime } from '#lib/time.ts';

	let { data, form } = $props();
	const c = $derived(data.election.config);
	const party = $derived(c.application.applicants === 'PARTY');
	const open = $derived(data.election.status === 'REGISTRATION' && (!data.mine || data.mine.status === 'SUBMITTED'));
	const canWithdraw = $derived(data.mine?.status === 'SUBMITTED' && !data.election.candidatesHash && ['REGISTRATION', 'CAMPAIGN'].includes(data.election.status));
	const answers = $derived(data.mine?.current.answers ?? {});
</script>

<svelte:head><title>Заявка: {c.title}</title></svelte:head>
<p><a href="/e/{data.election.id}">{c.title}</a></p>
<h1>{data.mine ? 'Ваша заявка' : party ? 'Подати партію на вибори' : 'Подати заявку'}</h1>
{#if form?.message}<p class="notice danger" role="alert">{form.message}</p>{/if}

{#if open}
	<p class="notice">Відповіді й усі їхні правки побачить кожен. Не пишіть нічого особистого. Змінювати заявку можна до {formatTime(c.registrationEndsAt)}.</p>
	<form method="POST" action="?/save" {@attach enhance(keep)}>
		<p>Заявка від гравця <strong>{data.player?.nickname}</strong>, посада: <strong>{c.office}</strong>.</p>
		{#if party}
			<div class="field">
				<label for="party">Назва партії (обов'язково)</label>
				<input id="party" name="party" required minlength="2" maxlength="60" value={data.mine?.current.partyName ?? ''} aria-describedby="party-hint" />
				<span id="party-hint" class="hint">Подавати партію має її голова. Це перевіряють ЦВК і всі охочі.</span>
			</div>
		{/if}
		{#each c.application.fields as f (f.id)}
			{const id = $derived(`f_${f.id}`)}
			{const value = $derived(String(answers[f.id] ?? ''))}
			{#if f.type === 'CHECKBOX'}
				<div class="field">
					<label class="check"><input type="checkbox" name={id} required={f.required} checked={answers[f.id] === true} aria-describedby={f.help ? `${id}-h` : undefined} />{f.label}{f.required ? " (обов'язково)" : ''}</label>
					{#if f.help}<span id="{id}-h" class="hint">{f.help}</span>{/if}
				</div>
			{:else if f.type === 'CHOICE' && f.options!.length <= 5}
				<fieldset>
					<legend>{f.label}{f.required ? " (обов'язково)" : ''}</legend>
					{#if f.help}<p class="hint">{f.help}</p>{/if}
					{#each f.options! as o (o)}<label class="check"><input type="radio" name={id} value={o} required={f.required} checked={value === o} />{o}</label>{/each}
				</fieldset>
			{:else}
				<div class="field">
					<label for={id}>{f.label}{f.required ? " (обов'язково)" : ''}</label>
					{#if f.type === 'CHOICE'}
						<select {id} name={id} required={f.required} value={value} aria-describedby="{id}-h">
							<option value="">Оберіть</option>
							{#each f.options! as o (o)}<option>{o}</option>{/each}
						</select>
					{:else if f.type === 'LONG_TEXT'}
						<textarea {id} name={id} required={f.required} maxlength={f.maxLength} {value} aria-describedby="{id}-h"></textarea>
					{:else if f.type === 'LINK'}
						<input {id} name={id} type="url" pattern="https://.*" required={f.required} maxlength="500" {value} autocapitalize="none" spellcheck="false" aria-describedby="{id}-h" />
					{:else}
						<input {id} name={id} required={f.required} maxlength={f.maxLength} {value} aria-describedby="{id}-h" />
					{/if}
					<span id="{id}-h" class="hint">{f.help ?? ''}{f.type === 'LINK' ? ' Посилання має починатися з https://' : f.maxLength ? ` До ${f.maxLength} символів.` : ''}</span>
				</div>
			{/if}
		{/each}
		<button class="primary">{data.mine ? 'Зберегти зміни' : 'Подати заявку'}</button>
	</form>
{:else if !canWithdraw}
	<p class="panel">{data.mine?.status === 'WITHDRAWN' ? 'Ви зняли свою кандидатуру.' : 'Реєстрація кандидатів зараз закрита.'}</p>
{/if}

{#if canWithdraw}
	<h2>Зняти кандидатуру</h2>
	<form class="panel" method="POST" action="?/withdraw" {@attach enhance(keep)}>
		<label class="check"><input type="checkbox" name="sure" required />Розумію, що подати заявку на ці вибори вдруге не вийде</label>
		<button>Зняти кандидатуру</button>
	</form>
{/if}
