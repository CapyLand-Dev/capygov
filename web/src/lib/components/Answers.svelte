<script lang="ts">
	import type { Answers, FormField } from '#lib/election.ts';

	let { fields, answers }: { fields: FormField[]; answers: Answers } = $props();
</script>

<dl>
	{#each fields as f (f.id)}
		<dt>{f.label}</dt>
		<!-- В один рядок: .text зберігає пробіли. -->
		<dd class="text">{#if f.type === 'CHECKBOX'}{answers[f.id] ? 'Так' : 'Ні'}{:else if !answers[f.id]}<span class="muted">Без відповіді</span>{:else if f.type === 'LINK'}<a href={String(answers[f.id])} rel="nofollow noopener ugc" target="_blank">{answers[f.id]}</a>{:else}{answers[f.id]}{/if}</dd>
	{/each}
</dl>

<style>
	dl { margin: 0 0 1rem; }
	dt { color: var(--muted); font-size: 0.875rem; }
	dd { margin: 0 0 0.9rem; }
</style>
