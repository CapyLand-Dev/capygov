<script lang="ts">
	import type { ElectionConfig, Requirements } from '#lib/election.ts';
	import { formatTime } from '#lib/time.ts';

	let { config: c, hash }: { config: ElectionConfig; hash: string } = $props();
	const TYPE = { SHORT_TEXT: 'короткий текст', LONG_TEXT: 'довгий текст', CHOICE: 'вибір', LINK: 'посилання', CHECKBOX: 'галочка' };
	const need = (r: Requirements) => {
		const list = [r.minPlaytimeHours && `годин у грі: від ${r.minPlaytimeHours}`, r.minAccountAgeDays && `днів на сервері: від ${r.minAccountAgeDays}`].filter(Boolean);
		return list.length ? list.join(', ') : 'без обмежень';
	};
</script>

<dl class="panel">
	<div><dt>Посада</dt><dd>{c.office}</dd></div>
	<div><dt>Балотуються</dt><dd>{c.application.applicants === 'PARTY' ? 'партії, заявку подає голова' : 'гравці'}</dd></div>
	<div><dt>Реєстрація кандидатів</dt><dd>{formatTime(c.registrationStartsAt)} – {formatTime(c.registrationEndsAt)}</dd></div>
	<div><dt>Остаточний список</dt><dd>{formatTime(c.candidatesFinalAt)}</dd></div>
	<div><dt>Голосування</dt><dd>{formatTime(c.votingStartsAt)} – {formatTime(c.votingEndsAt)}</dd></div>
	<div><dt>Хто голосує</dt><dd>{need(c.voter)}</dd></div>
	<div><dt>Хто балотується</dt><dd>{need(c.candidate)}</dd></div>
	<div>
		<dt>Дільниці</dt>
		<dd>{#each c.stations as s (s.id)}<div>{s.name}: <span class="tabular">{s.x} {s.y} {s.z}</span>, світ {s.world}, радіус {s.radius}</div>{/each}</dd>
	</div>
	<div>
		<dt>Питання кандидатам</dt>
		<dd>
			{#each c.application.fields as f (f.id)}
				<div>{f.label} <span class="muted small">({TYPE[f.type]}{f.required ? ", обов'язково" : ''}{f.options ? `: ${f.options.join(', ')}` : ''})</span></div>
			{:else}немає{/each}
		</dd>
	</div>
	{#if c.texts.intro}<div><dt>Текст у бюлетені</dt><dd class="text">{c.texts.intro}</dd></div>{/if}
	<div><dt>Перемагає</dt><dd>той, у кого найбільше голосів</dd></div>
	<div><dt>Хеш налаштувань</dt><dd><code>{hash}</code></dd></div>
</dl>

<style>
	dl { margin: 0 0 1rem; }
	dl > div { display: grid; grid-template-columns: minmax(9rem, 14rem) 1fr; gap: 0.25rem 1rem; padding-block: 0.5rem; }
	dl > div + div { border-block-start: 1px solid var(--line); }
	dt { color: var(--muted); }
	dd { margin: 0; min-inline-size: 0; }
	@media (width < 36rem) { dl > div { grid-template-columns: 1fr; } }
</style>
