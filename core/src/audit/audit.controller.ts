import { Controller, Get, Injectable } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { and, desc, eq, gte, lt, lte, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { DbService } from '../platform/db/db.service.js';
import { toPage } from '../platform/db/helpers.js';
import { auditLog, userAccount } from '../platform/db/schema.js';
import { Input, RequirePermission, ValidQuery } from '../platform/http/decorators.js';

const AuditQuery = z.object({
  table: z.string().regex(/^[a-z_]+\.[a-z_]+$/).optional(), recordId: z.uuid().optional(), userId: z.uuid().optional(),
  from: z.iso.datetime({ offset: true }).optional(), to: z.iso.datetime({ offset: true }).optional(),
  cursor: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(200).default(50),
});
type AuditQueryT = z.infer<typeof AuditQuery>;

@Injectable()
export class AuditService {
  constructor(private readonly db: DbService) {}

  async list(q: AuditQueryT) {
    const conds: SQL[] = [eq(auditLog.companyId, this.db.companyId)];
    if (q.table) conds.push(eq(auditLog.tableName, q.table));
    if (q.recordId) conds.push(eq(auditLog.recordId, q.recordId));
    if (q.userId) conds.push(eq(auditLog.userId, q.userId));
    if (q.from) conds.push(gte(auditLog.at, q.from));
    if (q.to) conds.push(lte(auditLog.at, q.to));
    if (q.cursor) conds.push(lt(auditLog.id, q.cursor));
    const rows = await this.db.q.select({
      id: auditLog.id, at: auditLog.at, tableName: auditLog.tableName, recordId: auditLog.recordId, action: auditLog.action,
      oldValues: auditLog.oldValues, newValues: auditLog.newValues, changedFields: auditLog.changedFields,
      userId: auditLog.userId, userName: userAccount.fullName, requestId: auditLog.requestId,
    }).from(auditLog).leftJoin(userAccount, eq(userAccount.id, auditLog.userId))
      .where(and(...conds)).orderBy(desc(auditLog.id)).limit(q.limit + 1);
    return toPage(rows, q.limit);
  }
}

@ApiTags('audit')
@Controller('audit')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @RequirePermission('core.audit.read') @Get() @Input({ query: AuditQuery })
  list(@ValidQuery() q: AuditQueryT) { return this.audit.list(q); }
}
