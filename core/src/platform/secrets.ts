import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { DomainError } from '@erp/kernel';

/** AES-256-GCM envelope: base64(iv | tag | ciphertext). Used for secrets stored in the database. */
export class SecretBox {
  private readonly key: Buffer | null;

  constructor(base64Key: string | undefined) {
    this.key = base64Key ? Buffer.from(base64Key, 'base64') : null;
  }

  private requireKey(): Buffer {
    if (!this.key) throw new DomainError('SECRETS_KEY_MISSING', 'Falta configurar SECRETS_KEY en el servidor', 'business_rule');
    return this.key;
  }

  seal(plain: Buffer | string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.requireKey(), iv);
    const data = Buffer.concat([cipher.update(typeof plain === 'string' ? Buffer.from(plain, 'utf8') : plain), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
  }

  open(sealed: string): Buffer {
    const raw = Buffer.from(sealed, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', this.requireKey(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]);
  }
}
