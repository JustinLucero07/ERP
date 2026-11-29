import { Injectable } from '@nestjs/common';
import { and, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { newId } from '@erp/kernel';
import { DbService } from '../platform/db/db.service.js';
import { notification, role, userRole } from '../platform/db/schema.js';

export interface NotificationContent {
  kind: string;
  title: string;
  body?: string | null;
  link?: string | null;
}

/** In-app notifications. Recipients by user id and/or by role code in the active company. */
@Injectable()
export class NotificationsService {
  constructor(private readonly db: DbService) {}

  async usersWithRole(roleCodes: string[]): Promise<string[]> {
    if (!roleCodes.length) return [];
    const rows = await this.db.q.selectDistinct({ userId: userRole.userId }).from(userRole)
      .innerJoin(role, and(eq(role.id, userRole.roleId), isNull(role.deletedAt)))
      .where(and(eq(userRole.companyId, this.db.companyId), inArray(role.code, roleCodes)));
    return rows.map((r) => r.userId);
  }

  async notify(to: { users?: string[]; roles?: string[] }, content: NotificationContent): Promise<number> {
    const recipients = new Set([...(to.users ?? []), ...(await this.usersWithRole(to.roles ?? []))]);
    if (!recipients.size) return 0;
    await this.db.q.insert(notification).values([...recipients].map((userId) => ({
      id: newId(), companyId: this.db.companyId, userId, kind: content.kind, title: content.title.slice(0, 300),
      body: content.body ?? null, link: content.link ?? null,
    })));
    return recipients.size;
  }

  mine(unreadOnly: boolean, limit = 50) {
    const conds = [eq(notification.companyId, this.db.companyId), eq(notification.userId, this.db.ctx.userId ?? '')];
    if (unreadOnly) conds.push(isNull(notification.readAt));
    return this.db.q.select().from(notification).where(and(...conds)).orderBy(desc(notification.id)).limit(limit);
  }

  async unreadCount(): Promise<number> {
    const [r] = await this.db.q.select({ n: count() }).from(notification)
      .where(and(eq(notification.companyId, this.db.companyId), eq(notification.userId, this.db.ctx.userId ?? ''), isNull(notification.readAt)));
    return r?.n ?? 0;
  }

  async markRead(id?: string) {
    const conds = [eq(notification.userId, this.db.ctx.userId ?? ''), isNull(notification.readAt), eq(notification.companyId, this.db.companyId)];
    if (id) conds.push(eq(notification.id, id));
    await this.db.q.update(notification).set({ readAt: sql`now()` }).where(and(...conds));
  }
}
