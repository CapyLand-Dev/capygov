<script lang="ts">
	import '../app.css';
	import { page } from '$app/state';

	let { data, children } = $props();
	const here = $derived(page.url.pathname);
	const links = $derived([
		{ href: '/', label: 'Вибори' },
		{ href: '/how', label: 'Як це працює' },
		{ href: '/audit', label: 'Журнал' },
		{ href: '/api', label: 'API' },
		...(data.cvk ? [{ href: '/cvk', label: 'Панель ЦВК' }] : [])
	]);
</script>

<a class="skip" href="#main">До вмісту</a>
<header>
	<div class="wrap row between">
		<a class="brand display" href="/">Вибори Долини</a>
		{#if data.player}
			<form method="POST" action="/logout" class="row who">
				<span>{data.player.nickname}</span>
				<button class="link">Вийти</button>
			</form>
		{:else}
			<a class="button" href="/login?to={encodeURIComponent(here)}" data-sveltekit-reload data-sveltekit-preload-data="off">Увійти</a>
		{/if}
	</div>
	<div class="wrap"><nav aria-label="Головне меню">
		{#each links as l (l.href)}
			<a href={l.href} aria-current={here === l.href || (l.href !== '/' && here.startsWith(l.href + '/')) ? 'page' : undefined}>{l.label}</a>
		{/each}
	</nav></div>
</header>

<main id="main" class="wrap">{@render children()}</main>

<footer class="wrap small muted">
	<p>
		Час усюди київський. Код відкритий: <a href="https://github.com/CapyLand-Dev/capygov">GitHub</a>.
		Сервер: <a href="https://capyland.net">capyland.net</a>.
	</p>
</footer>

<style>
	header { border-block-end: 1px solid var(--line); padding-block: 0.5rem; }
	.brand { font-weight: 700; color: var(--text); text-decoration: none; }
	nav { display: flex; flex-wrap: wrap; gap: 0.25rem; margin-inline: -0.75rem; }
	nav a { display: inline-flex; align-items: center; min-block-size: 44px; padding-inline: 0.75rem; color: var(--muted); text-decoration: none; border-radius: 10px; }
	nav a:hover { color: var(--text); }
	nav a[aria-current] { color: var(--text); background: var(--surface-2); }
	.who { gap: 0.25rem; margin: 0; }
	main { padding-block: 2rem 4rem; min-block-size: 70vh; }
	footer { border-block-start: 1px solid var(--line); padding-block: 1.5rem; }
	.skip { position: absolute; inset-inline-start: 1rem; inset-block-start: -4rem; background: var(--bg); padding: 0.75rem; z-index: 1; }
	.skip:focus { inset-block-start: 0.5rem; }
</style>
