import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

const key = () => {
  const k = process.env.FILEIT_SECRET_KEY ?? '';
  return k.length >= 32 ? createHash('sha256').update(k).digest() : null;
};
export const canSeal = () => key() !== null;

/** Encrypts a secret for storage, tied to `owner` so it can't be moved to another row. */
export function seal(text: string, owner: string): string {
  const k = key();
  if (!k) throw new Error('FILEIT_SECRET_KEY is not set');
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', k, iv).setAAD(Buffer.from(owner));
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
export function unseal(sealed: string, owner: string): string {
  const k = key();
  if (!k) throw new Error('FILEIT_SECRET_KEY is not set');
  const b = Buffer.from(sealed, 'base64');
  const d = createDecipheriv('aes-256-gcm', k, b.subarray(0, 12)).setAAD(Buffer.from(owner)).setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}
