<script lang="ts">
	import Editor from '#lib/components/Editor.svelte';
	import type { ElectionConfig } from '#lib/election.ts';
	import { fromKyivInput, toKyivInput } from '#lib/time.ts';

	let { form } = $props();
	/** За скільки днів від сьогодні, о котрій годині за Києвом. */
	const at = (days: number, time: string) => fromKyivInput(`${toKyivInput(new Date(Date.now() + days * 86_400_000).toISOString()).slice(0, 10)}T${time}`);
	const config: ElectionConfig = {
		electionId: '',
		title: '',
		office: 'Президент',
		registrationStartsAt: at(2, '12:00'),
		registrationEndsAt: at(9, '20:00'),
		candidatesFinalAt: at(12, '20:00'),
		votingStartsAt: at(17, '12:00'),
		votingEndsAt: at(18, '20:00'),
		voter: { minPlaytimeHours: 10, minAccountAgeDays: 14 },
		candidate: { minPlaytimeHours: 50, minAccountAgeDays: 30 },
		application: { applicants: 'PLAYER', fields: [{ id: 'q1', type: 'LONG_TEXT', label: 'Програма', required: true, maxLength: 3000 }] },
		stations: [{ id: 's1', name: 'Головна дільниця', world: 'world', x: 0, y: 64, z: 0, radius: 8 }],
		texts: { menuTitle: 'Бюлетень', confirmTitle: 'Підтвердіть вибір' },
		winRule: 'PLURALITY'
	};
</script>

<svelte:head><title>Нові вибори</title></svelte:head>
<p><a href="/cvk">Панель ЦВК</a></p>
<h1>Нові вибори</h1>
<p class="muted">Це чернетка: її бачить лише ЦВК, і її можна змінювати, доки правила не затвердять двоє.</p>
<Editor {config} isNew message={form?.message} />
