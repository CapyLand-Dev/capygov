// Усі дати на сайті — за Києвом: так термін однаковий для всіх, де б хто не жив.
const ZONE = 'Europe/Kyiv';
const parts = new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const long = new Intl.DateTimeFormat('uk-UA', { timeZone: ZONE, day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export const formatTime = (iso: string) => long.format(new Date(iso));

/** 2027-01-16T10:00:00Z → 2027-01-16T12:00 для <input type="datetime-local">. */
export function toKyivInput(iso: string): string {
	const p = Object.fromEntries(parts.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
	return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** Зворотне перетворення. Неповна дата лишається порожньою, її відхилить перевірка. */
export function fromKyivInput(local: string): string {
	if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(local)) return '';
	const wall = Date.parse(`${local}:00Z`);
	const offset = (t: number) => Date.parse(`${toKyivInput(new Date(t).toISOString())}:00Z`) - t;
	// Другий прохід потрібен біля переведення годинника.
	const t = wall - offset(wall - offset(wall));
	return new Date(t).toISOString().slice(0, 19) + 'Z';
}
