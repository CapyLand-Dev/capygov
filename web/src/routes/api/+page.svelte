<script lang="ts">
	import 'swagger-ui-dist/swagger-ui.css';
	import type { Attachment } from 'svelte/attachments';
	import { page } from '$app/state';

	const REPO = 'https://github.com/CapyLand-Dev/capygov/blob/main';
	const base = $derived(`${page.url.origin}/api/v1/public`);
	let failed = $state(false);

	// Swagger важить понад мегабайт, тому вантажиться лише тут і лише в браузері.
	const swagger: Attachment<HTMLElement> = (node) => {
		document.documentElement.classList.add('dark-mode');
		import('swagger-ui-dist/swagger-ui-es-bundle.js').then(
			({ default: ui }) => ui({ domNode: node, url: '/openapi.yaml', supportedSubmitMethods: ['get'], defaultModelsExpandDepth: -1 }),
			() => (failed = true)
		);
		return () => document.documentElement.classList.remove('dark-mode');
	};
</script>

<svelte:head><title>Відкритий API виборів</title></svelte:head>
<h1>Відкритий API</h1>
<p>
	Не довіряєте цьому сайту? Зробіть свій. Усі дані виборів відкриті: будь-хто може створити власний портал
	і незалежно перевірити, чи чесно пораховано голоси. Реєстрація, ключ чи дозвіл не потрібні, запити працюють з будь-якого сайту.
</p>

<div class="panel">
	<h2>З чого почати</h2>
	<p>Список виборів:</p>
	<pre><code>fetch('{base}/elections').then((r) => r.json())</code></pre>
	<p class="small muted">Дані з гри оновлюються раз на 30 секунд, частіше запитувати немає сенсу. Час усюди в UTC.</p>
</div>

<h2>Що має перевірити ваш портал</h2>
<ol>
	<li><strong>Підпис.</strong> Результати підписує ігровий сервер. Перевірте підпис публічним ключем і збережіть ключ у себе: так ви помітите, якщо його підмінять.</li>
	<li><strong>Підрахунок.</strong> Перерахуйте всі бюлетені самі й порівняйте з підсумком. Кількість бюлетенів має збігатися з кількістю тих, хто голосував.</li>
	<li><strong>Правила й кандидатів.</strong> Їхні хеші мають збігатися з тими, що в підписаних результатах.</li>
	<li><strong>Журнал.</strong> Кожен запис містить хеш попереднього. Зберігайте копію: якщо старий запис зміниться, ви це побачите.</li>
</ol>
<p>
	Точні формули: <a href="{REPO}/docs/protocol.md">опис протоколу</a>. Перевірити свій код можна на
	<a href="{REPO}/test-vectors/vectors.json">готових прикладах</a>, а підглянути, як це робить наш сайт, — у
	<a href="{REPO}/web/src/lib/protocol.ts">protocol.ts</a>.
</p>

<h2>Усі запити</h2>
<p>Розділ <strong>public</strong> відкритий для всіх. Розділ <strong>plugin</strong> приймає лише запити, підписані ігровим сервером. Для програм: <a href="/openapi.yaml" data-sveltekit-reload>openapi.yaml</a>.</p>
{#if failed}<p class="notice danger" role="alert">Swagger не завантажився. Оновіть сторінку або відкрийте openapi.yaml.</p>{/if}
<noscript><p class="notice">Для Swagger потрібен JavaScript. Усе те саме є в openapi.yaml.</p></noscript>
<div class="swagger" {@attach swagger}></div>

<style>
	.panel h2 { margin-block-start: 0; }
	pre { margin-block-end: 0.75rem; }
	.swagger :global(.information-container), .swagger :global(.scheme-container) { display: none; }
	.swagger :global(.wrapper) { padding: 0; }
	.swagger :global(.swagger-ui) { background: none; }
	.swagger :global(.copy-to-clipboard button) { padding: 0; min-block-size: 0; }
</style>
