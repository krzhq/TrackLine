import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';

export class AppError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.name = 'AppError'; this.status = status; }
}
export type Row = Record<string, unknown>;
export const now = () => new Date().toISOString();
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
export function passwordHash(password: string) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}
export function verifyPassword(password: string, encoded: string) {
  const [salt, hex] = encoded.split(':');
  if (!salt || !hex || hex.length !== 128) return false;
  return timingSafeEqual(scryptSync(password, salt, 64), Buffer.from(hex, 'hex'));
}
export function text(value: unknown, label: string, max = 1000, required = false) {
  if (typeof value !== 'string' || value.trim().length > max || (required && !value.trim())) throw new AppError(`Проверьте поле «${label}».`);
  return value.trim();
}
export function coordinates(value: unknown): value is [number, number] {
  return Array.isArray(value) && value.length === 2 && value.every(Number.isFinite) && Math.abs(value[0]) <= 180 && Math.abs(value[1]) <= 85;
}
export function passwordValue(value: unknown) {
  if (typeof value !== 'string' || value.length < 1 || value.length > 256) throw new AppError('Укажите пароль до 256 символов.');
  return value;
}

