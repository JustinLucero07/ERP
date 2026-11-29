import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { DomainError, newId, notFound } from '@erp/kernel';
import { APP_CONFIG, type AppConfig } from '../platform/config.js';
import { DbService } from '../platform/db/db.service.js';
import { attachment, userAccount } from '../platform/db/schema.js';
import { PermissionService } from '../platform/security/permission.service.js';
import { EntityRegistry } from './entity-registry.js';
import { OBJECT_STORAGE, type ObjectStorage } from './storage.js';

/** Content types that a browser could execute are always downloaded, never rendered inline. */
const INLINE_SAFE = /^(image\/(png|jpeg|gif|webp)|application\/pdf|text\/plain)$/;

@Injectable()
export class AttachmentsService {
  constructor(
    private readonly db: DbService,
    private readonly entities: EntityRegistry,
    private readonly permissions: PermissionService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async list(entity: string, recordId: string) {
    const def = this.entities.get(entity);
    await this.permissions.assertCan(def.readPermission);
    await this.entities.loadOrFail(entity, recordId);
    return this.db.q.select({
      id: attachment.id, filename: attachment.filename, mime: attachment.mime, size: attachment.size,
      createdAt: attachment.createdAt, uploadedByName: userAccount.fullName,
    }).from(attachment).leftJoin(userAccount, eq(userAccount.id, attachment.uploadedBy))
      .where(and(eq(attachment.entity, entity), eq(attachment.recordId, recordId), isNull(attachment.deletedAt))).orderBy(desc(attachment.createdAt));
  }

  async upload(entity: string, recordId: string, file: { filename: string; mime: string; body: Buffer }) {
    const def = this.entities.get(entity);
    await this.permissions.assertCan(def.writePermission);
    await this.entities.loadOrFail(entity, recordId);
    if (!file.body.length) throw new DomainError('EMPTY_FILE', 'El archivo está vacío', 'validation');
    if (file.body.length > this.config.MAX_UPLOAD_MB * 1024 * 1024) throw new DomainError('FILE_TOO_LARGE', `El archivo supera ${this.config.MAX_UPLOAD_MB} MB`, 'validation');
    const filename = file.filename.replace(/[\\/\0\r\n"]/g, '_').slice(0, 200) || 'archivo';
    const id = newId();
    const key = `${this.db.companyId}/${entity}/${recordId}/${id}`;
    await this.db.q.insert(attachment).values({
      id, companyId: this.db.companyId, entity, recordId, storageKey: key, filename, mime: file.mime.slice(0, 100) || 'application/octet-stream',
      size: file.body.length, checksum: createHash('sha256').update(file.body).digest('hex'), uploadedBy: this.db.ctx.userId,
    });
    // stored inside the transaction: if the upload fails, the row is rolled back too
    await this.storage.put(key, file.body, file.mime);
    return { id, filename, size: file.body.length, mime: file.mime };
  }

  async download(id: string) {
    const meta = await this.meta(id);
    await this.permissions.assertCan(this.entities.get(meta.entity).readPermission);
    const body = await this.storage.get(meta.storageKey);
    return { body, filename: meta.filename, mime: meta.mime, inline: INLINE_SAFE.test(meta.mime) };
  }

  async remove(id: string) {
    const meta = await this.meta(id);
    await this.permissions.assertCan(this.entities.get(meta.entity).writePermission);
    // logical delete: the object is kept for audit; a retention job may purge it later
    await this.db.q.update(attachment).set({ deletedAt: new Date().toISOString(), deletedBy: this.db.ctx.userId }).where(eq(attachment.id, id));
  }

  private async meta(id: string) {
    const [row] = await this.db.q.select().from(attachment).where(and(eq(attachment.id, id), isNull(attachment.deletedAt)));
    if (!row) throw notFound('Adjunto', id);
    return row;
  }
}
