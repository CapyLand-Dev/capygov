<script lang="ts">
	import { page } from '$app/state';
</script>

<svelte:head><title>Помилка {page.status}</title></svelte:head>
<h1>{page.status === 404 ? 'Такої сторінки немає' : 'Не вийшло'}</h1>
<p>{page.status === 404 ? 'Можливо, посилання застаріло.' : page.status >= 500 && page.error?.message === 'Internal Error' ? 'Сталася помилка на сервері. Спробуйте ще раз за хвилину.' : page.error?.message}</p>
<p><a href="/">До списку виборів</a></p>
