// Повний ланцюг на ізольованому стенді: вхід через core-api → панель ЦВК → заявки → плагін → голосування ботами → результати.
// Нічого спільного з робочим сервером: власна мережа, бази, ключі й вигадані гравці. Після тесту все видаляється.
//   CORE_API_IMAGE=... PLAYWRIGHT=/шлях/node_modules/playwright node e2e/full.mjs <тека з server.jar і plugins/наш.jar> [тека для скріншотів]
import { execFileSync, spawnSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { Bot, offlineUuid } from '../plugin/e2e/bot.mjs';
import { hashJson } from '../web/src/lib/protocol.ts';

const [dir, shots] = process.argv.slice(2);
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT);
const N = 'capygov-full', PORT = 3299, SITE = `http://localhost:${PORT}`, PROTOCOL = 776;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const docker = (args, input) => execFileSync('docker', args, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 1 << 28 }).trim();
const secret = () => randomBytes(24).toString('hex');
const ok = (s) => console.log('  ✓', s);
const until = async (what, f, seconds = 60) => {
	for (let i = 0; i < seconds * 2; i++) { const v = await f(); if (v) return v; await sleep(500); }
	throw new Error('не дочекалися: ' + what);
};
const psql = (db, sql) => docker(['exec', '-i', `${N}-db`, 'psql', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', db], sql);
const log = () => (existsSync(dir + '/server.log') ? readFileSync(dir + '/server.log', 'utf8') : '');
const say = (c) => appendFileSync(dir + '/cmds', c + '\n');
const iso = (ms) => new Date(ms).toISOString().slice(0, 19) + 'Z';
const H = 3600e3, D = 24 * H;
const cleanup = () => {
	spawnSync('docker', ['rm', '-fv', ...['mc', 'web', 'api', 'db'].map((x) => `${N}-${x}`)]);
	spawnSync('docker', ['network', 'rm', N]);
};

const CVK = ['KomisarA', 'KomisarB'], CANDS = ['KandydatA', 'KandydatB', 'Lyshniy', 'Novachok'], VOTERS = ['Voter1', 'Voter2', 'Voter3'];
const everyone = [...CVK, ...CANDS, ...VOTERS, 'Zabanenyi'];
const jwtSecret = secret() + secret(), sso = secret(), dbPass = secret();
const b64 = (x) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');
function accessToken(nick) {
	const head = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub: offlineUuid(nick), 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier': offlineUuid(nick), 'http://schemas.microsoft.com/ws/2008/06/identity/claims/role': 'player', iss: 'CapyCore', aud: 'CapyCore.Client', exp: Math.floor(Date.now() / 1000) + 3600 });
	return head + '.' + createHmac('sha256', jwtSecret).update(head).digest('base64url');
}

let browser, apiPort;
// Грає роль сторінки capyland.net/sso/gov: робить той самий запит до core-api, що й вона.
const loginPage = createServer(async (req, res) => {
	const state = new URL(req.url, 'http://x').searchParams.get('state');
	const r = await fetch(`http://127.0.0.1:${apiPort}/api/sso/capygov/authorize`, { method: 'POST', headers: { Authorization: `Bearer ${accessToken(req.headers['x-test-player'])}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ state }) });
	if (r.ok) res.writeHead(303, { Location: (await r.json()).redirectUrl }).end();
	else res.end(`authorize ${r.status}`);
}).listen(PORT - 1, '127.0.0.1');
async function login(nick, viewport) {
	const ctx = await browser.newContext({ viewport: viewport ?? { width: 1100, height: 900 }, locale: 'uk-UA', extraHTTPHeaders: { 'x-test-player': nick } });
	const page = await ctx.newPage();
	page.setDefaultTimeout(12000);
	open.push(page);
	page.on('pageerror', (e) => problems.push(`${nick}: ${e.message}`));
	page.on('console', (m) => m.type() === 'error' && !/status of 40[034]/.test(m.text()) && problems.push(`${nick}: ${m.text()}`));
	await page.goto(SITE);
	await page.waitForLoadState('networkidle');
	await page.getByRole('link', { name: 'Увійти' }).click();
	return page;
}
const problems = [], open = [];
let shot = 0;
async function snap(page, name) {
	if (shots) await page.screenshot({ path: `${shots}/${String(++shot).padStart(2, '0')}-${name}.png`, fullPage: true });
	const wide = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
	if (wide) problems.push(`${name}: сторінка ширша за екран`);
}
/** Зсуває час виборів у тестовій базі в обхід тригерів. */
async function shift(id, dates) {
	const config = { ...JSON.parse(psql('capy_gov', `select config from elections where id='${id}'`)), ...dates };
	psql('capy_gov', `set session_replication_role=replica; update elections set config=$c$${JSON.stringify(config)}$c$::jsonb, config_hash='${await hashJson(config)}' where id='${id}';`);
}

try {
	cleanup();
	if (shots) mkdirSync(shots, { recursive: true });
	console.log('1. Стенд');
	docker(['network', 'create', N]);
	docker(['build', '-q', '-t', `${N}-web`, '-f', 'web/Dockerfile', '--build-arg', `ORIGIN=${SITE}`, '.']);
	docker(['run', '-d', '--name', `${N}-db`, '--network', N, '-e', `POSTGRES_PASSWORD=${dbPass}`, 'postgres:17-alpine']);
	await until('Postgres', () => spawnSync('docker', ['exec', '-e', `PGPASSWORD=${dbPass}`, `${N}-db`, 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-c', 'select 1']).status === 0);
	psql('postgres', `create role capygov_owner login password '${dbPass}'; create role capygov_app login password '${dbPass}';\ncreate database capy_gov owner capygov_owner;\ncreate database core_db;`);
	psql('capy_gov', 'alter schema public owner to capygov_owner');
	const env = {
		ASPNETCORE_ENVIRONMENT: 'Production', ASPNETCORE_HTTP_PORTS: '4000', DOTNET_hostBuilder__reloadConfigOnChange: 'false',
		ConnectionStrings__DefaultConnection: `Host=${N}-db;Database=core_db;Username=postgres;Password=${dbPass}`,
		RabbitMq__Host: 'nowhere.invalid', RabbitMq__Port: '5672', RabbitMq__Username: 'x', RabbitMq__Password: 'x',
		Jwt__Secret: jwtSecret, IpSessions__HashSecret: secret(), Frontend__BaseUrl: 'http://sso.test', Donatello__WebhookSecret: secret(),
		Plugin__ApiKey: secret(), Bot__ApiKey: secret(), Dashboard__ApiKey: secret(), Discord__ClientId: 'x', Discord__ClientSecret: 'x', Discord__RedirectUri: 'http://sso.test/x',
		Sso__Clients__capygov__Secret: sso, Sso__Clients__capygov__CallbackUrl: `${SITE}/auth/callback`
	};
	docker(['run', '-d', '--name', `${N}-api`, '--network', N, '-p', '127.0.0.1::4000', ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), process.env.CORE_API_IMAGE]);
	apiPort = docker(['port', `${N}-api`, '4000']).split(':').at(-1);
	await until('core-api', () => fetch(`http://127.0.0.1:${apiPort}/api/sso/capygov/players/x`).then((r) => r.status === 401, () => false), 90)
		.catch((e) => { throw new Error(e.message + '\n' + docker(['logs', '--tail', '40', `${N}-api`])); });
	seed();
	docker(['run', '-d', '--name', `${N}-web`, '--network', N, '-p', `127.0.0.1:${PORT}:3000`, '-e', `DATABASE_URL=postgres://capygov_app:${dbPass}@${N}-db/capy_gov`, '-e', `MIGRATE_DATABASE_URL=postgres://capygov_owner:${dbPass}@${N}-db/capy_gov`,
		'-e', `CORE_API_URL=http://${N}-api:4000`, '-e', 'SSO_LOGIN_URL=http://localhost:' + (PORT - 1) + '/sso/gov', '-e', `SSO_CLIENT_SECRET=${sso}`, `${N}-web`]);
	await until('сайт', () => fetch(SITE).then((r) => r.ok, () => false));
	const cli = (...a) => docker(['exec', `${N}-web`, 'npm', 'run', '-s', 'cli', '--', ...a]);
	for (const n of CVK) cli('cvk-add', n);
	for (const n of ['Nevidomyi', 'Zabanenyi']) assert.throws(() => cli('cvk-add', n));
	cli('cvk-add', 'Voter2'); assert.match(cli('cvk-remove', 'Voter2'), /\(2\): KomisarA, KomisarB$/); ok('склад ЦВК змінює консоль, невідомого й забаненого не додає');
	const appEnv = docker(['exec', `${N}-web`, 'sh', '-c', 'for p in /proc/[0-9]*; do [ "$(tr "\\0" " " < $p/cmdline 2>/dev/null)" = "node build/index.js " ] && tr "\\0" "\\n" < $p/environ | cut -d= -f1; done; true']);
	assert(appEnv.includes('DATABASE_URL') && !appEnv.includes('MIGRATE_DATABASE_URL')); ok('процес сайту не отримує пароль власника бази');

	console.log('2. Вхід');
	browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
	const a = await login('KomisarA'); await a.getByText('KomisarA').waitFor();
	const b = await login('KomisarB'); await b.getByText('KomisarB').waitFor(); ok('вхід через справжні ендпоінти core-api');
	const banned = await login('Zabanenyi'); await banned.getByText('authorize 403').waitFor(); ok('забанений увійти не може');
	await a.goto(`${SITE}/auth/callback?code=${'A'.repeat(64)}&state=${'b'.repeat(43)}`); await a.getByText('Вхід застарів').waitFor(); ok('чужий код без власного запиту входу не приймається');
	const plain = await login('Voter1'); await plain.getByText('Voter1').waitFor();
	assert.equal((await plain.goto(`${SITE}/cvk`)).status(), 403);
	const forged = await plain.request.post(`${SITE}/cvk?/propose`, { form: { kind: 'CANCEL', electionId: 'x', reason: 'Хочу скасувати' }, headers: { origin: SITE } });
	assert.equal(forged.status(), 403); ok('звичайний гравець не бачить панелі й не може надіслати форму ЦВК');
	const cross = await a.request.post(`${SITE}/cvk?/approve`, { form: { id: '1' }, headers: { origin: 'https://evil.example' } });
	assert.equal(cross.status(), 403); ok('форму з чужого сайту відхилено');

	console.log('3. ЦВК створює вибори');
	await a.goto(`${SITE}/cvk`); await a.waitForLoadState('networkidle');
	await a.getByRole('link', { name: 'Створити вибори' }).click();
	await a.getByLabel('Назва', { exact: true }).first().fill('Вибори президента');
	await a.getByLabel('Адреса сторінки').fill('president-test');
	for (const l of ['Виборець: годин у грі', 'Кандидат: годин у грі']) await a.getByLabel(l).fill('1');
	for (const l of ['Виборець: днів на сервері', 'Кандидат: днів на сервері']) await a.getByLabel(l).fill('0');
	await a.getByRole('button', { name: 'Додати питання' }).click();
	const q2 = a.getByRole('group', { name: 'Питання 2' });
	await q2.getByLabel('Текст питання').fill('Чи були у вас покарання?');
	await q2.getByLabel('Тип відповіді').selectOption('CHOICE');
	await q2.getByLabel(/Варіанти/).fill('Так\nНі');
	const st = a.getByRole('group', { name: 'Дільниця 1' });
	await st.getByLabel('Y', { exact: true }).fill('-60');
	const start = a.getByLabel('Початок голосування'), good = await start.inputValue();
	await start.fill(await a.getByLabel('Остаточний список кандидатів').inputValue());
	await a.getByRole('button', { name: 'Створити чернетку' }).click();
	await a.getByText('щонайменше 7 днів', { exact: false }).last().waitFor();
	assert.equal(await a.getByLabel('Адреса сторінки').inputValue(), 'president-test'); ok('менше 7 днів сервер не приймає, введене не зникає');
	await start.fill(good);
	await snap(a, 'cvk-new');
	await a.getByRole('button', { name: 'Створити чернетку' }).click();
	await a.waitForURL('**/cvk/president-test');
	assert.equal((await fetch(`${SITE}/e/president-test`)).status, 404); ok('чернетку сторонні не бачать');
	await a.getByRole('button', { name: 'Запропонувати затвердити' }).click(); await a.waitForURL('**/cvk');
	assert.equal(await a.getByRole('button', { name: 'Підтвердити' }).count(), 0); ok('автор не може підтвердити сам себе');
	await b.goto(`${SITE}/cvk`); await b.waitForLoadState('networkidle'); await snap(b, 'cvk');
	await b.getByRole('button', { name: 'Підтвердити' }).click(); await b.getByText('Нічого підтверджувати').waitFor();
	assert.equal((await fetch(`${SITE}/e/president-test`)).status, 200); ok('після другого підтвердження вибори публічні');

	console.log('4. Кандидати');
	const now = Date.now();
	await shift('president-test', { registrationStartsAt: iso(now - H), registrationEndsAt: iso(now + H), candidatesFinalAt: iso(now + D), votingStartsAt: iso(now + 9 * D), votingEndsAt: iso(now + 10 * D) });
	const pages = {};
	for (const n of CANDS) {
		const p = pages[n] = await login(n, n === 'KandydatB' ? { width: 375, height: 800 } : undefined); await p.getByText(n).first().waitFor();
		await p.goto(`${SITE}/e/president-test`); await p.waitForLoadState('networkidle');
		await p.getByRole('link', { name: 'Подати заявку' }).click();
		await p.getByLabel(/Програма/).fill(`Програма гравця ${n}.\n<img src=x onerror="window.hacked=1">`);
		await p.getByLabel('Ні', { exact: true }).check();
		if (n === 'KandydatB') await snap(p, 'apply-mobile');
		await p.getByRole('button', { name: 'Подати заявку' }).click(); await p.waitForURL('**/e/president-test');
	}
	const p = pages.KandydatA;
	await p.goto(`${SITE}/e/president-test/apply`); await p.waitForLoadState('networkidle');
	await p.getByLabel(/Програма/).fill('Більше озер для капібар'); await p.getByRole('button', { name: 'Зберегти зміни' }).click(); await p.waitForURL('**/e/president-test');
	await p.getByRole('link', { name: 'Історія правок: 2' }).click(); await p.getByText('Версія 1').waitFor(); ok('4 заявки подано, правка лишила історію');
	await snap(p, 'application');
	assert.equal(await p.evaluate(() => window.hacked), undefined); ok('HTML у відповіді лишається текстом');
	await pages.KandydatB.goto(`${SITE}/e/president-test`); await snap(pages.KandydatB, 'registration-mobile');
	await a.goto(`${SITE}/cvk/president-test`); await a.waitForLoadState('networkidle');
	const art = a.locator('article', { hasText: 'Lyshniy' });
	await art.getByText('Запропонувати відмовити').click(); await art.getByLabel(/Причина/).fill('Це мультиакаунт іншого кандидата'); await art.getByRole('button').click(); await a.waitForURL('**/cvk');
	await b.reload(); await b.waitForLoadState('networkidle'); await b.getByRole('button', { name: 'Підтвердити' }).click(); await b.getByText('Нічого підтверджувати').waitFor(); ok('відмова вдвох, з причиною');

	console.log('5. Ігровий сервер');
	writeFileSync(dir + '/eula.txt', 'eula=true\n');
	writeFileSync(dir + '/bukkit.yml', 'settings:\n  connection-throttle: -1\n');
	writeFileSync(dir + '/server.properties', 'online-mode=false\nnetwork-compression-threshold=-1\nenforce-secure-profile=false\nlevel-type=minecraft\\:flat\nview-distance=3\nsimulation-distance=3\nspawn-protection=0\ngenerate-structures=false\ndifficulty=peaceful\n');
	mkdirSync(dir + '/plugins/CapyElections', { recursive: true });
	writeFileSync(dir + '/plugins/CapyElections/config.yml', `apiUrl: "http://${N}-web:3000/api/v1"\nprivateKeyPath: "plugins/CapyElections/plugin-ed25519.key"\n`);
	let host;
	const startMc = async () => {
		writeFileSync(dir + '/cmds', ''); const from = log().length;
		docker(['run', '-d', '--rm', '--name', `${N}-mc`, '--network', N, '--memory', '3g', '-v', dir + ':/w', '-w', '/w', 'eclipse-temurin:25-jdk', 'sh', '-c', 'tail -n +1 -f cmds | java -Xmx1500M -Dcapyelections.allowHttp=true -Dcapyelections.syncSeconds=2 -jar server.jar --nogui >> server.log 2>&1']);
		host = docker(['inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', `${N}-mc`]);
		await until('Minecraft', () => log().slice(from).includes('Done ('), 180);
	};
	const stopMc = async () => { say('stop'); await sleep(8000); spawnSync('docker', ['kill', `${N}-mc`]); await until('зупинка', () => !docker(['ps', '-aq', '-f', `name=${N}-mc`]), 20); };
	const join = (n) => Bot.join(n, host, PROTOCOL);
	await startMc();
	for (const n of [...CANDS, ...VOTERS]) { const x = await join(n); await sleep(400); x.quit(); }
	await sleep(1000); await stopMc();
	for (const n of [...CANDS, ...VOTERS]) if (n !== 'Novachok') {
		const f = `${dir}/world/players/stats/${offlineUuid(n)}.json`, s = JSON.parse(readFileSync(f)); (s.stats['minecraft:custom'] ??= {})['minecraft:play_time'] = 2 * 72000; writeFileSync(f, JSON.stringify(s));
	}
	const vStart = Date.now() + 80e3, vEnd = vStart + 45e3;
	await shift('president-test', { registrationStartsAt: iso(vStart - 20 * D), registrationEndsAt: iso(vStart - 10 * D), candidatesFinalAt: iso(vStart - 2 * D), votingStartsAt: iso(vStart), votingEndsAt: iso(vEnd) });
	await sleep(16000); assert.equal(psql('capy_gov', 'select count(*) from candidates'), '0'); ok('без перевірки сервером список не фіксується');
	cli('plugin-key', log().match(/Публічний ключ плагіна: (\S+)/)[1]);
	await startMc();
	const detail = () => fetch(`${SITE}/api/v1/public/elections/president-test`).then((r) => r.json());
	await until('фіксація списку', async () => (await detail()).candidatesHash, 60);
	const d1 = await detail();
	assert(d1.serverAcceptedAt); assert.deepEqual(d1.candidates.map((c) => c.nickname).sort(), ['KandydatA', 'KandydatB']); ok('плагін прийняв правила й перевірив заявки: 2 кандидати, новачка й відхиленого немає');
	await a.goto(`${SITE}/cvk/president-test`); await until('список у плагіна', async () => { await a.reload(); return a.getByText('Сервер отримав список кандидатів').count(); }, 30); await snap(a, 'cvk-election');

	console.log('6. Голосування');
	const [v1, v2, v3] = await Promise.all(VOTERS.map(join));
	for (const n of VOTERS) say(`tp ${n} 0 -60 0`);
	await until('відкриття', () => log().includes('голосування відкрито'), 90);
	const vote = async (v, cand, word) => {
		v.command('vybory'); let d = await v.want('dialog', 'Бюлетень'); v.click(d.buttons[cand]); d = await v.want('dialog', cand);
		v.click(d.buttons['Проголосувати'], { code: word }); d = await v.want('dialog', 'Голос зараховано');
		return d.text.match(new RegExp(`[0-9A-Z]{8}-${word.toUpperCase()}`))[0];
	};
	const code1 = await vote(v1, 'KandydatA', 'river7'); await vote(v2, 'KandydatA', 'moon55');
	await until('явка', async () => (await (await fetch(`${SITE}/api/v1/public/elections/president-test/turnout`)).json()).voted === 2, 20);
	await plain.goto(`${SITE}/e/president-test`); await plain.getByText('Триває голосування').first().waitFor(); await snap(plain, 'voting');
	assert.equal((await fetch(`${SITE}/api/v1/public/elections/president-test/results`)).status, 404);
	const dump = docker(['exec', `${N}-db`, 'pg_dump', '-U', 'postgres', '--data-only', 'capy_gov']); assert(!/river7|moon55/i.test(dump)); ok('під час голосування видно явку 2, а кодів і голосів у базі сайту немає');
	await vote(v3, 'KandydatB', 'stone1');
	await until('результати', async () => (await detail()).status === 'PUBLISHED', 90); ok('результати прийшли й опубліковані');

	console.log('7. Перевірка результатів');
	await plain.reload(); await plain.getByText('Переміг кандидат: KandydatA').waitFor();
	await until('перевірки в браузері', () => plain.getByText('✓').count().then((n) => n === 4), 15); ok('браузер підтвердив підпис, підрахунок, правила й список');
	await plain.getByText('Ви є у списку тих, хто проголосував').waitFor();
	await plain.getByLabel(/Код, який ви отримали/).fill(code1.toLowerCase()); await plain.getByText('Голос за: KandydatA').waitFor();
	await snap(plain, 'results');
	await plain.getByLabel(/Код, який ви отримали/).fill('00000000-NEMAE'); await plain.getByText('Такого коду немає').waitFor(); ok('бюлетень знаходиться за кодом, вигаданий код — ні');
	// Підміна даних дорогою до браузера має бути помітна.
	const r = await (await fetch(`${SITE}/api/v1/public/elections/president-test/results`)).json();
	const { checkAll } = await import('../web/src/lib/check-results.ts');
	assert((await checkAll(r, d1.config)).every((c) => c.ok));
	r.results.ballots[0].candidateId = r.results.ballots.find((x) => x.candidateId !== r.results.ballots[0].candidateId).candidateId;
	assert((await checkAll(r, d1.config)).filter((c) => c.ok === false).length >= 2); ok('підміна одного голосу ламає підпис і підрахунок');
	await plain.goto(`${SITE}/audit`); await plain.waitForLoadState('networkidle'); await plain.getByRole('button', { name: 'Перевірити весь журнал' }).click(); await plain.getByText('Усе гаразд').waitFor(); await snap(plain, 'audit');
	cli('verify-audit');
	psql('capy_gov', `set session_replication_role=replica; update audit_log set changes='{"before":{},"after":{}}' where id=3;`);
	await plain.getByRole('button', { name: 'Перевірити весь журнал' }).click(); await plain.getByText('Ланцюг порушено біля запису №3').waitFor(); ok('журнал цілий, а підробку запису №3 видно');
	const phone = await browser.newContext({ viewport: { width: 375, height: 800 } }).then((c) => c.newPage());
	for (const u of ['', '/how', '/audit', '/e/president-test']) { await phone.goto(SITE + u); await phone.waitForLoadState('networkidle'); await snap(phone, `mobile${u.replaceAll('/', '-') || '-home'}`); }
	await plain.getByRole('button', { name: 'Вийти' }).click(); await plain.getByRole('link', { name: 'Увійти' }).waitFor(); ok('вихід працює');

	const bad = log().split('\n').filter((l) => /CapyElections.*(WARN|ERROR|Exception)|\[CapyElections\].*(не вдалося|не прийнято)/i.test(l));
	const web = docker(['logs', `${N}-web`]).split('\n').filter((l) => /error/i.test(l));
	assert.deepEqual({ problems, bad, web }, { problems: [], bad: [], web: [] });
	console.log('УСЕ ПРОЙШЛО');
} catch (e) {
	console.error('ПРОВАЛ:', e.message, '\n', e.stack?.split('\n').find((l) => l.includes('full.mjs')), '\nбраузер:', problems, '\nсайт:', spawnSync('docker', ['logs', '--tail', '15', `${N}-web`], { encoding: 'utf8' }).stderr, '\nсервер:', log().slice(-1200));
	for (const x of open.slice(-3)) console.error('---', x.url(), '\n', (await x.locator('body').innerText().catch(() => '')).slice(0, 700));
	process.exitCode = 1;
} finally {
	await browser?.close();
	loginPage.close();
	cleanup();
}
process.exit();

function seed() {
	const role = psql('core_db', `select "Id" from "Roles" where "Slug"='player'`);
	const values = everyone.map((n, i) => {
		const id = offlineUuid(n);
		return `insert into "Users" ("Id","CreatedAt","UpdatedAt") values ('${id}',now(),now());
insert into "MinecraftAccounts" ("Id","UserId","AccountType","Nickname","NormalizedNickname","MinecraftUuid","CreatedAt","UpdatedAt") values (gen_random_uuid(),'${id}',0,'${n}','${n.toUpperCase()}',gen_random_uuid()::text,now(),now());
insert into "UserRoles" ("UserId","RoleId","AssignedAt") values ('${id}','${role}',now());
insert into "DiscordAccounts" ("Id","UserId","DiscordId","Username","GuildMembership","CreatedAt","UpdatedAt") values (gen_random_uuid(),'${id}','${1000 + i}','${n}',1,now(),now());`;
	}).join('\n');
	const banned = offlineUuid('Zabanenyi');
	psql('core_db', `${values}
insert into "UserPunishments" ("Id","UserId","Type","Platform","Reason","CreatedBy","CreatedAt","UpdatedAt") values (gen_random_uuid(),'${banned}',0,0,'тест','${banned}',now() - interval '1 hour',now());`);
}
