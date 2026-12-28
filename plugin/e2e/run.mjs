// Наскрізна перевірка голосування на тимчасовому сервері. Аргументи: <робоча тека сервера> <номер протоколу>
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import assert from 'node:assert/strict';
import { Bot, offlineUuid } from './bot.mjs';

const [dir, protocol] = [process.argv[2], Number(process.argv[3])];
const NAME = 'capygov-e2e', sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const docker = (...a) => execFileSync('docker', a, { encoding: 'utf8' }).trim();
const say = (c) => appendFileSync(dir + '/cmds', c + '\n');
const log = () => readFileSync(dir + '/server.log', 'utf8');
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z/, 'Z');
let host;
async function start(props = '') {
  writeFileSync(dir + '/cmds', '');
  const before = existsSync(dir + '/server.log') ? log().length : 0;
  docker('run', '-d', '--rm', '--name', NAME, '--memory', '3g', '-v', dir + ':/w', '-w', '/w', 'eclipse-temurin:25-jdk', 'sh', '-c',
    `tail -n +1 -f cmds | java -Xmx1500M ${props} -jar server.jar --nogui >> server.log 2>&1`);
  host = docker('inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', NAME);
  for (let i = 0; i < 180; i++) { await sleep(1000); if (log().slice(before).includes('Done (')) return; }
  throw new Error('сервер не запустився:\n' + log().slice(-3000));
}
async function stop(kill) {
  if (kill) docker('kill', NAME); else { say('stop'); for (let i = 0; i < 60 && !log().trimEnd().endsWith('Closing Server') && !/All dimensions are saved/.test(log().slice(-400)); i++) await sleep(500); await sleep(2000); spawnSync('docker', ['kill', NAME]); }
  for (let i = 0; i < 30 && docker('ps', '-aq', '-f', 'name=' + NAME); i++) await sleep(500);
}
const join = (n) => Bot.join(n, host, protocol);
const ok = (s) => console.log('  ✓', s);
const C1 = 'ZzPershyi', C2 = 'ZzDruhyi', id1 = '11111111-1111-4111-8111-111111111111', id2 = '22222222-2222-4222-8222-222222222222';

try {
  writeFileSync(dir + '/eula.txt', 'eula=true\n');
  writeFileSync(dir + '/bukkit.yml', 'settings:\n  connection-throttle: -1\n');
  writeFileSync(dir + '/server.properties', 'online-mode=false\nnetwork-compression-threshold=-1\nenforce-secure-profile=false\nlevel-type=minecraft\\:flat\nview-distance=3\nsimulation-distance=3\nspawn-protection=0\ngenerate-structures=false\ndifficulty=peaceful\n');
  const names = ['Voter1', 'Voter2', 'Voter3', 'Newbie'];
  console.log('1. Перший вхід гравців');
  await start();
  for (const n of names) { const b = await join(n); await sleep(500); b.quit(); }
  await sleep(1000); await stop();
  // Newbie лишається без годин гри, решта мають по 2 години
  for (const n of names.slice(0, 3)) {
    const f = `${dir}/world/players/stats/${offlineUuid(n)}.json`, s = JSON.parse(readFileSync(f)); (s.stats['minecraft:custom'] ??= {})['minecraft:play_time'] = 2 * 72000; writeFileSync(f, JSON.stringify(s));
  }
  const now = Date.now(), H = 3600e3, startAt = now + 75e3, endAt = startAt + 100e3;
  const config = { electionId: 'test-1', title: 'Тестові вибори', office: 'Президент', registrationStartsAt: iso(now - 10 * 24 * H), registrationEndsAt: iso(now - 8 * 24 * H), candidatesFinalAt: iso(now - 7 * 24 * H), votingStartsAt: iso(startAt), votingEndsAt: iso(endAt), voter: { minPlaytimeHours: 1, minAccountAgeDays: 0 }, candidate: { minPlaytimeHours: 1, minAccountAgeDays: 0 }, application: { applicants: 'PLAYER', fields: [] }, stations: [{ id: 'spawn', name: 'Спавн', world: 'world', x: 0, y: -60, z: 0, radius: 6 }], texts: { menuTitle: 'Бюлетень', confirmTitle: 'Підтвердіть вибір' }, winRule: 'PLURALITY' };
  writeFileSync(dir + '/dev.json', JSON.stringify({ config, candidates: [{ id: id1, nickname: C1 }, { id: id2, nickname: C2 }] }));
  const DEV = '-Dcapyelections.dev=/w/dev.json';

  console.log('2. Голосування');
  await start(DEV);
  const [v1, v2, v3, nb] = await Promise.all(names.map(join));
  v1.command('vybory'); await v1.want('chat', 'голосування почнеться'); ok('до початку видно, коли вибори');
  for (const n of names) say(`tp ${n} 0 -60 0`);
  say('tp Voter2 100 -60 100');
  while (!log().includes('голосування відкрито')) { assert(Date.now() < startAt + 20e3, 'голосування не відкрилося'); await sleep(500); }
  assert.match(log(), /виборців: 3\b/); ok('у списку виборців 3 з 4: гравець без годин не потрапив');

  nb.command('vybory'); await nb.want('chat', 'немає у списку виборців'); ok('гравцю без годин відмовлено');
  v2.command('vybory'); await v2.want('chat', 'Підійдіть до дільниці'); await v2.want('chat', '• Спавн: 0 -60 0'); ok('далеко від дільниці бюлетень не відкривається');
  v1.command('vybory'); let d = await v1.want('dialog', 'Бюлетень');
  assert.deepEqual(Object.keys(d.buttons).sort(), ['Закрити', C2, C1].sort()); ok('у бюлетені обидва кандидати');
  v1.click(d.buttons[C1]); d = await v1.want('dialog', C1);
  v2.click(d.buttons['Проголосувати'], { code: 'CUZHYI' }); assert.equal((await v2.next(1500)).kind, 'timeout'); ok('чужа кнопка іншому гравцю не працює');
  v1.command('vybory'); d = await v1.want('dialog', 'Бюлетень'); v1.click(d.buttons[C1]); d = await v1.want('dialog', C1);
  v1.click(d.buttons['Проголосувати'], { code: 'капі' }); d = await v1.want('dialog', 'Потрібно 3–12');
  v1.click(d.buttons['Проголосувати'], { code: 'voter1' }); d = await v1.want('dialog', 'Нік видасть'); ok('кирилицю й власний нік у коді відхилено');
  v1.click(d.buttons['Назад']); d = await v1.want('dialog', 'Бюлетень'); v1.click(d.buttons[C1]); d = await v1.want('dialog', C1); ok('«Назад» працює');
  v1.click(d.buttons['Проголосувати'], { code: 'river7' }); v1.click(d.buttons['Проголосувати'], { code: 'river7' });
  d = await v1.want('dialog', 'Голос зараховано'); const code1 = d.text.match(/[0-9A-Z]{8}-RIVER7/)[0];
  assert.equal(d.buttons['Скопіювати код'].plain.action.value, code1); ok('голос зараховано, код є і копіюється');
  assert.equal((await v1.next(1500)).kind, 'timeout'); ok('подвійне натискання не дає другого голосу');
  v1.click(d.buttons['Готово']); await v1.want('clear'); ok('«Готово» закриває вікно');
  v1.command('vybory'); await v1.want('chat', 'вже проголосували'); ok('повторно проголосувати не можна');

  say('tp Voter2 0 -60 0'); await sleep(700);
  v2.command('vybory'); d = await v2.want('dialog', 'Бюлетень'); v2.click(d.buttons[C2]); d = await v2.want('dialog', C2);
  say('tp Voter2 100 -60 100'); await sleep(700);
  v2.click(d.buttons['Проголосувати'], { code: 'moon55' }); await v2.want('chat', 'відійшли від дільниці'); ok('якщо відійти, голос не зараховується');
  say('tp Voter2 0 -60 0'); await sleep(700);
  v2.command('vybory'); d = await v2.want('dialog', 'Бюлетень'); v2.click(d.buttons[C2]); d = await v2.want('dialog', C2);
  v2.click(d.buttons['Проголосувати'], { code: 'moon55' }); d = await v2.want('dialog', 'Голос зараховано'); const code2 = d.text.match(/[0-9A-Z]{8}-MOON55/)[0]; ok('другий гравець проголосував');

  console.log('3. Аварійне вимкнення сервера');
  await stop(true); await start(DEV);
  const [w1, w3] = await Promise.all([join('Voter1'), join('Voter3')]);
  say('tp Voter1 0 -60 0'); say('tp Voter3 0 -60 0'); await sleep(1000);
  assert(Date.now() < endAt - 5e3, 'тест не вклався в час голосування');
  w1.command('vybory'); await w1.want('chat', 'вже проголосували'); ok('голос пережив збій');
  w3.command('vybory'); d = await w3.want('dialog', 'Бюлетень'); w3.click(d.buttons[C1]); d = await w3.want('dialog', C1);
  await sleep(endAt - Date.now() + 1500);
  w3.click(d.buttons['Проголосувати'], { code: 'late99' }); await w3.want('chat', 'голосування закрито'); ok('підтвердження після закриття не зараховано');
  await stop();

  console.log('4. База й логи');
  const q = `import sqlite3,json;c=sqlite3.connect('file:${dir}/plugins/CapyElections/elections.db?mode=ro',uri=True);print(json.dumps([c.execute('select player_uuid from voters').fetchall(),c.execute('select code,candidate_id from ballots').fetchall()]))`;
  const [voters, ballots] = JSON.parse(execFileSync('python3', ['-I', '-c', q], { encoding: 'utf8' }));
  assert.deepEqual(voters.flat().sort(), ['Voter1', 'Voter2'].map(offlineUuid).sort());
  assert.deepEqual(Object.fromEntries(ballots), { [code1]: id1, [code2]: id2 }); ok('у базі рівно 2 виборці й 2 правильні бюлетені');
  const logs = log() + readdirSync(dir + '/logs').filter((f) => f.endsWith('.log')).map((f) => readFileSync(`${dir}/logs/${f}`, 'utf8')).join('') + execFileSync('sh', ['-c', `zcat ${dir}/logs/*.gz 2>/dev/null || true`], { encoding: 'utf8' });
  for (const s of [C1, C2, id1, id2, code1, code2, /river7/i, /moon55/i, /late99/i]) assert(!(s instanceof RegExp ? s.test(logs) : logs.includes(s)), 'у лозі є ' + s);
  ok('у логах сервера немає ні вибору, ні кодів');
  const bad = log().split('\n').filter((l) => /(ERROR|SEVERE|Exception)/.test(l)); console.log(bad.length ? 'Помилки в лозі:\n' + bad.slice(0, 10).join('\n') : '  ✓ помилок у лозі немає');
  console.log('УСЕ ПРОЙШЛО');
} catch (e) { console.error('ПРОВАЛ:', e.message, '\n--- лог\n' + (existsSync(dir + '/server.log') ? log().slice(-2500) : '')); process.exitCode = 1; }
finally { spawnSync('docker', ['kill', NAME]); }
process.exit();
