<script lang="ts">
	import { untrack } from 'svelte';
	import { enhance } from '$app/forms';
	import type { ElectionConfig, FieldType, FormField } from '#lib/election.ts';
	import { keep } from '#lib/forms.ts';
	import { fromKyivInput, toKyivInput } from '#lib/time.ts';

	let { config, isNew = false, message, action }: { config: ElectionConfig; isNew?: boolean; message?: string; action?: string } = $props();
	const c = $state(untrack(() => structuredClone($state.snapshot(config)) as ElectionConfig));

	const DATES = [
		['registrationStartsAt', 'Початок реєстрації кандидатів', ''],
		['registrationEndsAt', 'Кінець реєстрації', ''],
		['candidatesFinalAt', 'Остаточний список кандидатів', 'До цього часу ЦВК може відмовити заявникам. Не пізніше ніж за 24 години до голосування.'],
		['votingStartsAt', 'Початок голосування', 'Щонайменше 7 днів після кінця реєстрації.'],
		['votingEndsAt', 'Кінець голосування', '']
	] as const;
	const TYPES: [FieldType, string][] = [['SHORT_TEXT', 'Короткий текст'], ['LONG_TEXT', 'Довгий текст'], ['CHOICE', 'Вибір із варіантів'], ['LINK', 'Посилання'], ['CHECKBOX', 'Галочка']];

	const freeId = (prefix: string, used: string[]) => {
		let n = 1;
		while (used.includes(prefix + n)) n++;
		return prefix + n;
	};
	const fields = c.application.fields;
	const addField = () => fields.push({ id: freeId('q', fields.map((f) => f.id)), type: 'SHORT_TEXT', label: '', required: true, maxLength: 200 });
	const move = (i: number, by: number) => fields.splice(i + by, 0, ...fields.splice(i, 1));
	function setType(f: FormField, type: FieldType) {
		f.type = type;
		f.maxLength = type === 'SHORT_TEXT' ? 200 : type === 'LONG_TEXT' ? 3000 : undefined;
		f.options = type === 'CHOICE' ? ['', ''] : undefined;
	}
	const addStation = () => c.stations.push({ id: freeId('s', c.stations.map((s) => s.id)), name: '', world: c.stations[0]?.world ?? 'world', x: 0, y: 64, z: 0, radius: 8 });
</script>

<form method="POST" {action} {@attach enhance(keep)}>
	<input type="hidden" name="config" value={JSON.stringify(c)} />

	<fieldset>
		<legend>Про вибори</legend>
		<div class="field"><label for="title">Назва</label><input id="title" bind:value={c.title} required minlength="3" maxlength="120" placeholder="Вибори президента, січень 2027" /></div>
		<div class="cols">
			<div class="field"><label for="office">Посада</label><input id="office" bind:value={c.office} required minlength="2" maxlength="60" /></div>
			{#if isNew}
				<div class="field">
					<label for="eid">Адреса сторінки</label>
					<input id="eid" bind:value={c.electionId} required minlength="3" maxlength="64" pattern="[a-z0-9][a-z0-9\-]*" autocapitalize="none" autocorrect="off" spellcheck="false" aria-describedby="eid-h" />
					<span id="eid-h" class="hint">Малі латинські літери, цифри й дефіс, наприклад president-2027. Потім не змінити.</span>
				</div>
			{/if}
		</div>
		<fieldset class="inner">
			<legend>Хто балотується</legend>
			<label class="check"><input type="radio" bind:group={c.application.applicants} value="PLAYER" />Гравці (кожен подає себе)</label>
			<label class="check"><input type="radio" bind:group={c.application.applicants} value="PARTY" />Партії (партію подає голова)</label>
		</fieldset>
	</fieldset>

	<fieldset>
		<legend>Дати, час київський</legend>
		<div class="cols">
			{#each DATES as [key, label, hint] (key)}
				<div class="field">
					<label for={key}>{label}</label>
					<input id={key} type="datetime-local" required bind:value={() => c[key] && toKyivInput(c[key]), (v) => (c[key] = fromKyivInput(v))} aria-describedby="{key}-h" />
					<span id="{key}-h" class="hint">{hint}</span>
				</div>
			{/each}
		</div>
	</fieldset>

	<fieldset>
		<legend>Вимоги</legend>
		<div class="cols">
			<div class="field"><label for="vh">Виборець: годин у грі</label><input id="vh" type="number" min="0" max="100000" step="1" required bind:value={c.voter.minPlaytimeHours} /></div>
			<div class="field"><label for="vd">Виборець: днів на сервері</label><input id="vd" type="number" min="0" max="10000" step="1" required bind:value={c.voter.minAccountAgeDays} /></div>
			<div class="field"><label for="ch">Кандидат: годин у грі</label><input id="ch" type="number" min="0" max="100000" step="1" required bind:value={c.candidate.minPlaytimeHours} /></div>
			<div class="field"><label for="cd">Кандидат: днів на сервері</label><input id="cd" type="number" min="0" max="10000" step="1" required bind:value={c.candidate.minAccountAgeDays} /></div>
		</div>
	</fieldset>

	<fieldset>
		<legend>Питання кандидатам</legend>
		<p class="hint">Відповіді побачать усі.{c.application.applicants === 'PARTY' ? ' Назву партії форма питає сама.' : ''}</p>
		{#each fields as f, i (f.id)}
			<fieldset class="inner">
				<legend>Питання {i + 1}</legend>
				<div class="field"><label for="l-{f.id}">Текст питання</label><input id="l-{f.id}" bind:value={f.label} required maxlength="200" /></div>
				<div class="cols">
					<div class="field">
						<label for="t-{f.id}">Тип відповіді</label>
						<select id="t-{f.id}" bind:value={() => f.type, (t) => setType(f, t)}>{#each TYPES as [v, name] (v)}<option value={v}>{name}</option>{/each}</select>
					</div>
					{#if f.type === 'SHORT_TEXT' || f.type === 'LONG_TEXT'}
						<div class="field"><label for="m-{f.id}">Найбільше символів</label><input id="m-{f.id}" type="number" min="1" max="5000" step="1" required bind:value={f.maxLength} /></div>
					{/if}
				</div>
				{#if f.type === 'CHOICE'}
					<div class="field">
						<label for="o-{f.id}">Варіанти, кожен з нового рядка (від 2 до 20)</label>
						<textarea id="o-{f.id}" required bind:value={() => (f.options ?? []).join('\n'), (v) => (f.options = v.split('\n'))}></textarea>
					</div>
				{/if}
				<div class="field"><label for="h-{f.id}">Пояснення (необов'язково)</label><input id="h-{f.id}" bind:value={f.help} maxlength="500" /></div>
				<div class="row between">
					<label class="check"><input type="checkbox" bind:checked={f.required} />Обов'язкове</label>
					<div class="row">
						<button type="button" class="link" disabled={i === 0} onclick={() => move(i, -1)} aria-label="Питання {i + 1}: вище">Вище</button>
						<button type="button" class="link" disabled={i === fields.length - 1} onclick={() => move(i, 1)} aria-label="Питання {i + 1}: нижче">Нижче</button>
						<button type="button" class="link" onclick={() => fields.splice(i, 1)} aria-label="Питання {i + 1}: прибрати">Прибрати</button>
					</div>
				</div>
			</fieldset>
		{/each}
		{#if fields.length < 30}<button type="button" onclick={addField}>Додати питання</button>{/if}
	</fieldset>

	<fieldset>
		<legend>Дільниці</legend>
		{#each c.stations as s, i (s.id)}
			<fieldset class="inner">
				<legend>Дільниця {i + 1}</legend>
				<div class="cols">
					<div class="field"><label for="n-{s.id}">Назва</label><input id="n-{s.id}" bind:value={s.name} required maxlength="64" /></div>
					<div class="field"><label for="w-{s.id}">Світ</label><input id="w-{s.id}" bind:value={s.world} required maxlength="64" autocapitalize="none" spellcheck="false" /></div>
				</div>
				<div class="xyz">
					{#each ['x', 'y', 'z'] as const as k (k)}<div class="field"><label for="{k}-{s.id}">{k.toUpperCase()}</label><input id="{k}-{s.id}" type="number" step="1" required bind:value={s[k]} /></div>{/each}
					<div class="field"><label for="r-{s.id}">Радіус</label><input id="r-{s.id}" type="number" min="1" max="32" step="1" required bind:value={s.radius} /></div>
				</div>
				{#if c.stations.length > 1}<button type="button" class="link" onclick={() => c.stations.splice(i, 1)}>Прибрати дільницю {i + 1}</button>{/if}
			</fieldset>
		{/each}
		{#if c.stations.length < 20}<button type="button" onclick={addStation}>Додати дільницю</button>{/if}
	</fieldset>

	<fieldset>
		<legend>Бюлетень у грі</legend>
		<div class="cols">
			<div class="field"><label for="mt">Заголовок бюлетеня</label><input id="mt" bind:value={c.texts.menuTitle} required maxlength="32" /></div>
			<div class="field"><label for="ct">Заголовок підтвердження</label><input id="ct" bind:value={c.texts.confirmTitle} required maxlength="32" /></div>
		</div>
		<div class="field"><label for="in">Текст над списком кандидатів (необов'язково)</label><textarea id="in" bind:value={c.texts.intro} maxlength="500"></textarea></div>
	</fieldset>

	{#if message}<p class="notice danger" role="alert">{message}</p>{/if}
	<button class="primary">{isNew ? 'Створити чернетку' : 'Зберегти чернетку'}</button>
</form>

<style>
	.inner { background: var(--surface); }
	.xyz { display: grid; grid-template-columns: repeat(auto-fit, minmax(6rem, 1fr)); gap: 0 1rem; }
</style>
