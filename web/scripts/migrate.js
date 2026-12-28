// Застосовує ../db/*.sql (у образі ./db) від імені власника бази, кожну міграцію один раз.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import postgres from 'postgres';

const url = process.env.MIGRATE_DATABASE_URL;
if (!url) throw new Error('MIGRATE_DATABASE_URL is not set');
const dir = existsSync('db') ? 'db' : '../db';
const sql = postgres(url, { max: 1, onnotice: () => {} });
await sql`select pg_advisory_lock(7346503)`;
await sql`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
const done = new Set((await sql`select name from schema_migrations`).map((r) => r.name));
for (const name of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
	if (done.has(name)) continue;
	await sql.begin(async (tx) => {
		await tx.unsafe(readFileSync(`${dir}/${name}`, 'utf8'));
		await tx`insert into schema_migrations (name) values (${name})`;
	});
	console.log(`migration applied: ${name}`);
}
await sql.end();
// Застосунок не повинен знати пароль власника бази.
