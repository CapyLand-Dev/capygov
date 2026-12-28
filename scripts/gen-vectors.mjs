// Генерує test-vectors/vectors.json за docs/protocol.md.
// Ключ тут ТЕСТОВИЙ (seed від відомого рядка), у проді не використовується.
// Запуск: node scripts/gen-vectors.mjs
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const sha256hex = (data) => createHash('sha256').update(data).digest('hex');
const b64url = (buf) => Buffer.from(buf).toString('base64url');

// JCS (RFC 8785) для нашого підмножини: рядки, цілі, bool, масиви, об'єкти.
export function jcs(v) {
  if (v === null) throw new Error('null заборонено');
  if (typeof v === 'string' || typeof v === 'boolean') return JSON.stringify(v);
  if (typeof v === 'number') {
    if (!Number.isSafeInteger(v)) throw new Error(`лише цілі числа: ${v}`);
    return String(v);
  }
  if (Array.isArray(v)) return `[${v.map(jcs).join(',')}]`;
  if (typeof v === 'object') {
    // Сортування за UTF-16 code units — саме так порівнює стандартний < у JS.
    const keys = Object.keys(v).filter((k) => v[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${jcs(v[k])}`).join(',')}}`;
  }
  throw new Error(`непідтримуваний тип: ${typeof v}`);
}

const seed = createHash('sha256').update('capygov-test-key-DO-NOT-USE').digest();
const privateKey = createPrivateKey({
  key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]),
  format: 'der',
  type: 'pkcs8',
});
const publicKeyRaw = createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).subarray(-32);
const keyId = sha256hex(publicKeyRaw).slice(0, 16);
const ed = (msg) => b64url(sign(null, Buffer.from(msg, 'utf8'), privateKey));

// --- JCS ---
const jcsCases = [
  { input: { b: 1, a: 'x', c: [3, { z: true, y: false }] } },
  { input: { 'Київ': 'Долина Капібар', '€': 'euro', '\r': 'cr', 'é': 1 } },
  { input: { s: 'лапки " і \\ та \n перенос \u0007' } },
].map((c) => ({ ...c, canonical: jcs(c.input) }));

// --- configHash ---
const config = {
  electionId: 'president-2027-01',
  title: 'Вибори президента Долини Капібар',
  office: 'Президент',
  registrationStartsAt: '2027-01-10T10:00:00Z',
  registrationEndsAt: '2027-01-15T18:00:00Z',
  candidatesFinalAt: '2027-01-20T18:00:00Z',
  votingStartsAt: '2027-01-23T10:00:00Z',
  votingEndsAt: '2027-01-24T18:00:00Z',
  voter: { minPlaytimeHours: 10, minAccountAgeDays: 7 },
  candidate: { minPlaytimeHours: 50, minAccountAgeDays: 30 },
  application: {
    applicants: 'PLAYER',
    fields: [
      { id: 'program', type: 'LONG_TEXT', label: 'Ваша програма', required: true, maxLength: 3000 },
      { id: 'rules', type: 'CHECKBOX', label: 'Я прочитав конституцію', required: true },
    ],
  },
  stations: [{ id: 'spawn', name: 'Дільниця на спавні', world: 'world', x: 120, y: 64, z: -340, radius: 6 }],
  texts: { menuTitle: 'Бюлетень', confirmTitle: 'Підтвердіть вибір' },
  winRule: 'PLURALITY',
};
const configCanonical = jcs(config);
const configHash = sha256hex(Buffer.from(configCanonical, 'utf8'));

// --- candidatesHash ---
const candidates = [
  { id: '11111111-1111-4111-8111-111111111111', nickname: 'Kapi' },
  { id: '22222222-2222-4222-8222-222222222222', nickname: 'Bara', partyName: 'Партія Річки' },
];
const candidatesCanonical = jcs(candidates);
const candidatesHash = sha256hex(Buffer.from(candidatesCanonical, 'utf8'));

// --- підпис запиту ---
const body = JSON.stringify({
  seq: 1532,
  pluginVersion: '1.0.0',
  elections: [{ id: 'president-2027-01', state: 'VOTING', configHash, voted: 42, eligible: 80, candidatesHash }],
});
const bodyHash = sha256hex(Buffer.from(body, 'utf8'));
const timestamp = 1800000000;
const signingString = ['CAPYGOV-REQ-V1', 'POST', '/api/v1/plugin/sync', String(timestamp), bodyHash].join('\n');
const emptyHash = sha256hex(Buffer.alloc(0));

// --- результати ---
const results = {
  electionId: 'president-2027-01',
  configHash,
  candidatesHash,
  pluginVersion: '1.0.0',
  eligible: 80,
  candidates,
  tally: [
    { candidateId: '11111111-1111-4111-8111-111111111111', votes: 2 },
    { candidateId: '22222222-2222-4222-8222-222222222222', votes: 1 },
  ],
  ballots: [
    { code: '3HQ0Z7VA-RIVER', candidateId: '11111111-1111-4111-8111-111111111111' },
    { code: '7K2M9QXA-KAPI', candidateId: '22222222-2222-4222-8222-222222222222' },
    { code: 'D9W1PB4C-MOON', candidateId: '11111111-1111-4111-8111-111111111111' },
  ],
  voters: [
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  ],
};
const resultsMessage = 'CAPYGOV-RESULTS-V1\n' + jcs(results);

// --- журнал (2 записи) ---
const zero = '0'.repeat(64);
function auditHash(entry) {
  return sha256hex(Buffer.from('CAPYGOV-AUDIT-V1\n' + jcs(entry), 'utf8'));
}
const a1 = {
  id: 1, at: '2027-01-01T12:00:00Z', actor: { type: 'system', name: 'cli' }, action: 'CVK_MEMBER_ADDED',
  changes: { before: {}, after: { uuid: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', nickname: 'Kapi' } }, prevHash: zero,
};
const h1 = auditHash(a1);
const a2 = {
  id: 2, at: '2027-01-02T12:00:00Z', actor: { type: 'cvk', uuid: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', nickname: 'Kapi' },
  action: 'ELECTION_CREATED', electionId: 'president-2027-01', changes: { before: {}, after: { title: config.title } }, prevHash: h1,
};
const h2 = auditHash(a2);

const vectors = {
  note: 'Тестовий ключ — лише для перевірки реалізацій. Не використовувати в проді.',
  key: { seedHex: seed.toString('hex'), publicKeyB64url: b64url(publicKeyRaw), keyId },
  jcs: jcsCases,
  configHash: { config, canonical: configCanonical, configHash },
  candidatesHash: { candidates, canonical: candidatesCanonical, candidatesHash },
  request: {
    method: 'POST', path: '/api/v1/plugin/sync', timestamp, body, bodyHash, signingString,
    signature: ed(signingString), emptyBodyHash: emptyHash,
  },
  results: { results, message: resultsMessage, signature: ed(resultsMessage) },
  audit: [{ ...a1, hash: h1 }, { ...a2, hash: h2 }],
};

// Самоперевірка підписів
for (const [msg, sig] of [[signingString, vectors.request.signature], [resultsMessage, vectors.results.signature]]) {
  if (!verify(null, Buffer.from(msg, 'utf8'), createPublicKey(privateKey), Buffer.from(sig, 'base64url')))
    throw new Error('самоперевірка підпису не пройшла');
}

writeFileSync(new URL('../test-vectors/vectors.json', import.meta.url), JSON.stringify(vectors, null, 2) + '\n');
console.log('OK test-vectors/vectors.json, keyId', keyId);
