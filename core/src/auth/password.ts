import argon2 from 'argon2';
import { z } from 'zod';

export const PasswordSchema = z.string()
  .min(8, 'La contraseña debe tener al menos 8 caracteres')
  .max(128)
  .refine((p) => /[A-Za-z]/.test(p) && /\d/.test(p), 'La contraseña debe contener letras y números');

export const hashPassword = (plain: string): Promise<string> => argon2.hash(plain, { type: argon2.argon2id });

export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}

let dummyHash: Promise<string> | undefined;
/** Burns the same time as a real verification so response time does not reveal whether an email exists. */
export async function fakeVerify(plain: string): Promise<false> {
  dummyHash ??= hashPassword('timing-equalizer-0');
  await verifyPassword(await dummyHash, plain);
  return false;
}
