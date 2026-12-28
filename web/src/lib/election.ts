// Налаштування виборів і форма заявки: типи, перевірка, стани. Спільне для сервера й браузера.

export type FieldType = 'SHORT_TEXT' | 'LONG_TEXT' | 'CHOICE' | 'LINK' | 'CHECKBOX';
export type FormField = { id: string; type: FieldType; label: string; help?: string; required: boolean; maxLength?: number; options?: string[] };
export type Requirements = { minPlaytimeHours: number; minAccountAgeDays: number };
export type Station = { id: string; name: string; world: string; x: number; y: number; z: number; radius: number };
export type ElectionConfig = {
	electionId: string;
	title: string;
	office: string;
	registrationStartsAt: string;
	registrationEndsAt: string;
	candidatesFinalAt: string;
	votingStartsAt: string;
	votingEndsAt: string;
	voter: Requirements;
	candidate: Requirements;
	application: { applicants: 'PLAYER' | 'PARTY'; fields: FormField[] };
	stations: Station[];
	texts: { menuTitle: string; confirmTitle: string; intro?: string };
	winRule: 'PLURALITY';
};
export type Status = 'DRAFT' | 'SCHEDULED' | 'REGISTRATION' | 'CAMPAIGN' | 'VOTING' | 'CLOSED' | 'PUBLISHED' | 'CANCELLED' | 'DISPUTED';
export type Answers = Record<string, string | boolean>;

export const DAY = 86_400_000;
export const MIN_CAMPAIGN_MS = 7 * DAY;
export const MIN_FINAL_MS = DAY;

/** Помилка, текст якої можна показати користувачу. */
export class Invalid extends Error {}
const need = (ok: unknown, message: string): asserts ok => {
	if (!ok) throw new Invalid(message);
};

type Obj = Record<string, unknown>;
function obj(v: unknown, name: string, keys: string[]): Obj {
	need(v && typeof v === 'object' && !Array.isArray(v), `${name}: очікується об'єкт`);
	for (const k of Object.keys(v as Obj)) need(keys.includes(k), `${name}: зайве поле ${k}`);
	return v as Obj;
}
function str(v: unknown, name: string, min: number, max: number, re?: RegExp): string {
	need(typeof v === 'string', `${name}: очікується текст`);
	const s = v.trim();
	need(s.length >= min && s.length <= max, `${name}: від ${min} до ${max} символів`);
	need(!re || re.test(s), `${name}: некоректне значення`);
	return s;
}
function int(v: unknown, name: string, min: number, max: number): number {
	need(typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max, `${name}: ціле число від ${min} до ${max}`);
	return v;
}
function time(v: unknown, name: string): string {
	const s = str(v, name, 20, 20, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
	need(!Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 19) + 'Z' === s, `${name}: некоректна дата`);
	return s;
}
const list = (v: unknown, name: string, min: number, max: number): unknown[] => {
	need(Array.isArray(v) && v.length >= min && v.length <= max, `${name}: від ${min} до ${max} елементів`);
	return v;
};
const unique = (a: string[], name: string) => need(new Set(a).size === a.length, `${name}: значення повторюються`);

const requirements = (v: unknown, name: string): Requirements => {
	const o = obj(v, name, ['minPlaytimeHours', 'minAccountAgeDays']);
	return { minPlaytimeHours: int(o.minPlaytimeHours, `${name}: години гри`, 0, 100_000), minAccountAgeDays: int(o.minAccountAgeDays, `${name}: вік акаунта`, 0, 10_000) };
};

function field(v: unknown, i: number): FormField {
	const n = `Поле ${i + 1}`;
	const o = obj(v, n, ['id', 'type', 'label', 'help', 'required', 'maxLength', 'options']);
	const type = str(o.type, `${n}: тип`, 1, 20) as FieldType;
	need(['SHORT_TEXT', 'LONG_TEXT', 'CHOICE', 'LINK', 'CHECKBOX'].includes(type), `${n}: невідомий тип`);
	need(typeof o.required === 'boolean', `${n}: не вказано, чи обов'язкове`);
	const f: FormField = { id: str(o.id, `${n}: id`, 1, 32, /^[a-z][a-z0-9_]*$/), type, label: str(o.label, `${n}: питання`, 1, 200), required: o.required };
	if (o.help !== undefined && o.help !== '') f.help = str(o.help, `${n}: пояснення`, 1, 500);
	if (type === 'SHORT_TEXT' || type === 'LONG_TEXT') f.maxLength = int(o.maxLength ?? (type === 'SHORT_TEXT' ? 200 : 3000), `${n}: довжина`, 1, 5000);
	if (type === 'CHOICE') {
		f.options = list(o.options, `${n}: варіанти`, 2, 20).map((x) => str(x, `${n}: варіант`, 1, 100));
		unique(f.options, `${n}: варіанти`);
	}
	return f;
}

/** Повертає очищений об'єкт рівно з полями договору: саме від нього рахується configHash. */
export function parseConfig(v: unknown): ElectionConfig {
	const o = obj(v, 'Налаштування', ['electionId', 'title', 'office', 'registrationStartsAt', 'registrationEndsAt', 'candidatesFinalAt', 'votingStartsAt', 'votingEndsAt', 'voter', 'candidate', 'application', 'stations', 'texts', 'winRule']);
	const application = obj(o.application, 'Форма', ['applicants', 'fields']);
	need(application.applicants === 'PLAYER' || application.applicants === 'PARTY', 'Оберіть, хто балотується');
	const texts = obj(o.texts, 'Тексти', ['menuTitle', 'confirmTitle', 'intro']);
	need(o.winRule === 'PLURALITY', 'Невідоме правило перемоги');
	const c: ElectionConfig = {
		electionId: str(o.electionId, 'Адреса виборів', 3, 64, /^[a-z0-9][a-z0-9-]*$/),
		title: str(o.title, 'Назва', 3, 120),
		office: str(o.office, 'Посада', 2, 60),
		registrationStartsAt: time(o.registrationStartsAt, 'Початок реєстрації'),
		registrationEndsAt: time(o.registrationEndsAt, 'Кінець реєстрації'),
		candidatesFinalAt: time(o.candidatesFinalAt, 'Фіксація списку'),
		votingStartsAt: time(o.votingStartsAt, 'Початок голосування'),
		votingEndsAt: time(o.votingEndsAt, 'Кінець голосування'),
		voter: requirements(o.voter, 'Виборці'),
		candidate: requirements(o.candidate, 'Кандидати'),
		application: { applicants: application.applicants, fields: list(application.fields, 'Поля форми', 0, 30).map(field) },
		stations: list(o.stations, 'Дільниці', 1, 20).map((s, i) => {
			const n = `Дільниця ${i + 1}`;
			const x = obj(s, n, ['id', 'name', 'world', 'x', 'y', 'z', 'radius']);
			const xyz = (k: string) => int(x[k], `${n}: ${k}`, -30_000_000, 30_000_000);
			return { id: str(x.id, `${n}: id`, 1, 32, /^[a-z0-9-]+$/), name: str(x.name, `${n}: назва`, 1, 64), world: str(x.world, `${n}: світ`, 1, 64), x: xyz('x'), y: xyz('y'), z: xyz('z'), radius: int(x.radius, `${n}: радіус`, 1, 32) };
		}),
		texts: { menuTitle: str(texts.menuTitle, 'Заголовок бюлетеня', 1, 32), confirmTitle: str(texts.confirmTitle, 'Заголовок підтвердження', 1, 32) },
		winRule: 'PLURALITY'
	};
	if (texts.intro !== undefined && texts.intro !== '') c.texts.intro = str(texts.intro, 'Вступ', 1, 500);
	unique(c.application.fields.map((f) => f.id), 'Поля форми');
	unique(c.stations.map((s) => s.id), 'Дільниці');
	const t = (k: 'registrationStartsAt' | 'registrationEndsAt' | 'candidatesFinalAt' | 'votingStartsAt' | 'votingEndsAt') => Date.parse(c[k]);
	need(t('registrationStartsAt') < t('registrationEndsAt'), 'Реєстрація має закінчитися після початку');
	need(t('registrationEndsAt') < t('candidatesFinalAt'), 'Список кандидатів фіксується після закриття реєстрації');
	need(t('votingStartsAt') < t('votingEndsAt'), 'Голосування має закінчитися після початку');
	need(t('votingStartsAt') - t('registrationEndsAt') >= MIN_CAMPAIGN_MS, 'Між закриттям реєстрації та голосуванням має бути щонайменше 7 днів');
	need(t('votingStartsAt') - t('candidatesFinalAt') >= MIN_FINAL_MS, 'Список кандидатів має бути готовий щонайменше за 24 години до голосування');
	return c;
}

export function parseAnswers(fields: FormField[], v: unknown): Answers {
	const o = obj(v, 'Відповіді', fields.map((f) => f.id));
	const out: Answers = {};
	for (const f of fields) {
		const x = o[f.id];
		if (f.type === 'CHECKBOX') {
			need(!f.required || x === true, `«${f.label}»: потрібно поставити галочку`);
			out[f.id] = x === true;
			continue;
		}
		const s = typeof x === 'string' ? x.replaceAll('\r\n', '\n').trim() : '';
		if (!s) {
			need(!f.required, `«${f.label}»: потрібна відповідь`);
			continue;
		}
		if (f.type === 'CHOICE') need(f.options!.includes(s), `«${f.label}»: оберіть варіант зі списку`);
		else if (f.type === 'LINK') need(s.length <= 500 && URL.canParse(s) && new URL(s).protocol === 'https:', `«${f.label}»: потрібне посилання https://`);
		else need(s.length <= f.maxLength!, `«${f.label}»: не більше ${f.maxLength} символів`);
		out[f.id] = s;
	}
	return out;
}

/** REGISTRATION, CAMPAIGN, VOTING і CLOSED визначає час, решту — база. */
export function statusAt(stored: string, c: ElectionConfig, now = Date.now()): Status {
	if (stored !== 'SCHEDULED') return stored as Status;
	if (now < Date.parse(c.registrationStartsAt)) return 'SCHEDULED';
	if (now < Date.parse(c.registrationEndsAt)) return 'REGISTRATION';
	if (now < Date.parse(c.votingStartsAt)) return 'CAMPAIGN';
	return now < Date.parse(c.votingEndsAt) ? 'VOTING' : 'CLOSED';
}

export const STATUS_LABEL: Record<Status, string> = {
	DRAFT: 'Чернетка',
	SCHEDULED: 'Заплановано',
	REGISTRATION: 'Реєстрація кандидатів',
	CAMPAIGN: 'Розгляд і агітація',
	VOTING: 'Триває голосування',
	CLOSED: 'Чекаємо на результати',
	PUBLISHED: 'Результати опубліковано',
	CANCELLED: 'Скасовано',
	DISPUTED: 'Результати оскаржуються'
};
