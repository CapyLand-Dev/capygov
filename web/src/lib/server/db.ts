import postgres from 'postgres';

export const sql = postgres(process.env.DATABASE_URL!, { max: 10, onnotice: () => {} });
export type Tx = postgres.TransactionSql<Record<string, never>>;

export const json = (v: unknown) => sql.json(v as never);
export const inTx = <T>(work: (tx: Tx) => Promise<T>): Promise<T> => sql.begin((tx) => work(tx as unknown as Tx)) as Promise<T>;
/** Час у форматі договору: UTC, до секунди. */
export const utc = (d: Date) => d.toISOString().slice(0, 19) + 'Z';
