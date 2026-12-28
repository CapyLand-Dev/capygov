// docs/protocol.md. Працює і на сервері, і в браузері (WebCrypto), щоб відвідувач перевіряв результати сам.

/** Канонічний JSON (RFC 8785) без null і дробових чисел. */
export function jcs(v: unknown): string {
	if (typeof v === 'string' || typeof v === 'boolean') return JSON.stringify(v);
	if (typeof v === 'number') {
		if (!Number.isSafeInteger(v)) throw new Error('лише цілі числа');
		return String(v);
	}
	if (Array.isArray(v)) return `[${v.map(jcs).join(',')}]`;
	if (v && typeof v === 'object') {
		const o = v as Record<string, unknown>;
		const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
		return `{${keys.map((k) => `${JSON.stringify(k)}:${jcs(o[k])}`).join(',')}}`;
	}
	throw new Error('null заборонено');
}

const utf8 = (s: string) => new TextEncoder().encode(s);
export const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
export const sha256 = async (data: string | Uint8Array<ArrayBuffer>) => hex(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? utf8(data) : data));
export const hashJson = (v: unknown) => sha256(jcs(v));

export function fromB64url(s: string): Uint8Array<ArrayBuffer> {
	const bin = atob(s.replaceAll('-', '+').replaceAll('_', '/'));
	return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export async function verifyEd25519(publicKey: string, message: string, signature: string): Promise<boolean> {
	try {
		const key = await crypto.subtle.importKey('raw', fromB64url(publicKey), { name: 'Ed25519' }, false, ['verify']);
		return await crypto.subtle.verify({ name: 'Ed25519' }, key, fromB64url(signature), utf8(message));
	} catch {
		return false;
	}
}

export const keyIdOf = async (publicKey: string) => (await sha256(fromB64url(publicKey))).slice(0, 16);
export const requestMessage = async (method: string, path: string, timestamp: string, body: Uint8Array<ArrayBuffer>) =>
	['CAPYGOV-REQ-V1', method, path, timestamp, await sha256(body)].join('\n');
export const resultsMessage = (results: unknown) => 'CAPYGOV-RESULTS-V1\n' + jcs(results);
export const auditHash = (entry: Record<string, unknown>) => sha256('CAPYGOV-AUDIT-V1\n' + jcs(entry));
export const ZERO_HASH = '0'.repeat(64);

export type Candidate = { id: string; nickname: string; partyName?: string };
export type Results = {
	electionId: string;
	configHash: string;
	candidatesHash: string;
	pluginVersion: string;
	eligible: number;
	candidates: Candidate[];
	tally: { candidateId: string; votes: number }[];
	ballots: { code: string; candidateId: string }[];
	voters: string[];
};

/** Усі перевірки, які можна зробити над самим об'єктом. Порожній список — усе гаразд. */
export function checkResults(r: Results): string[] {
	const problems: string[] = [];
	const ids = new Set(r.candidates.map((c) => c.id));
	if (ids.size !== r.candidates.length) problems.push('кандидати повторюються');
	if (new Set(r.ballots.map((b) => b.code)).size !== r.ballots.length) problems.push('коди бюлетенів повторюються');
	if (new Set(r.voters).size !== r.voters.length) problems.push('виборці повторюються');
	if (r.ballots.length !== r.voters.length) problems.push('кількість бюлетенів не дорівнює кількості виборців');
	if (r.voters.length > r.eligible) problems.push('проголосувало більше, ніж мало право');
	if (r.ballots.some((b) => !ids.has(b.candidateId))) problems.push('є бюлетень за невідомого кандидата');
	const count = new Map([...ids].map((id) => [id, 0]));
	for (const b of r.ballots) count.set(b.candidateId, (count.get(b.candidateId) ?? 0) + 1);
	if (r.tally.length !== ids.size || new Set(r.tally.map((t) => t.candidateId)).size !== r.tally.length || r.tally.some((t) => count.get(t.candidateId) !== t.votes || !ids.has(t.candidateId)))
		problems.push('підсумок не збігається з бюлетенями');
	return problems;
}

export function outcomeOf(r: Results): { kind: 'WINNER' | 'TIE' | 'NO_VOTES'; winnerIds: string[] } {
	const max = Math.max(0, ...r.tally.map((t) => t.votes));
	if (max === 0) return { kind: 'NO_VOTES', winnerIds: [] };
	const winnerIds = r.tally.filter((t) => t.votes === max).map((t) => t.candidateId);
	return { kind: winnerIds.length === 1 ? 'WINNER' : 'TIE', winnerIds };
}
