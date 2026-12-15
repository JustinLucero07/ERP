import { Injectable, Logger } from '@nestjs/common';
import { and, asc, desc, eq, isNotNull, isNull, ne } from 'drizzle-orm';
import { coreTables, DbService, ModuleActivationService, ModuleRegistry, type RequestContext } from '@erp/core';
import { DomainError, newId, notFound, todayIn } from '@erp/kernel';
import { conversationTitle, DATA_NUDGE, guardAnswer, leaksInternals, looksLikeDataQuestion, manualContext, otherCompanyMentioned, switchCompanyAnswer, systemPrompt } from '../domain/prompt.js';
import { conversation, message, type SourceRecord, type ToolCallRecord } from '../infrastructure/schema.js';
import { type ChatMessage, LlmUnavailableError, type ToolCall } from '../infrastructure/llm.js';
import { KnowledgeService } from './knowledge.service.js';
import { ToolsService } from './tools.service.js';

export type ChatStreamEvent =
  | { type: 'start'; conversationId: string; title: string }
  | { type: 'delta'; text: string }
  /** the streamed text is replaced (the model's answer failed the check against the computed data) */
  | { type: 'replace'; text: string }
  | { type: 'tool'; label: string }
  | { type: 'sources'; sources: SourceRecord[] }
  | { type: 'done'; messageId: string; durationMs: number; model: string | null }
  | { type: 'error'; message: string };

const MAX_TOOL_ROUNDS = 4;
/** Prefix of a failed answer: stored for the record, but never sent back to the model as history. */
export const FAILED_PREFIX = 'No pude completar la respuesta';
const HISTORY = 12;

/**
 * Chat with the assistant. The model only reads (tools); each database step runs in its own short transaction with the
 * user's context, so a slow model never holds a transaction open. Every question, tool call and answer is stored.
 * Without a configured model it degrades to returning the most relevant manual sections.
 */
@Injectable()
export class AssistantService {
  private readonly logger = new Logger('Asistente');
  constructor(
    private readonly db: DbService, private readonly knowledge: KnowledgeService, private readonly tools: ToolsService,
    private readonly registry: ModuleRegistry, private readonly activation: ModuleActivationService,
  ) {}

  status() {
    const llm = this.knowledge.llm;
    return this.knowledge.stats().then((s) => ({ enabled: Boolean(llm), model: llm?.model ?? null, embedModel: llm?.embedModel ?? null, knowledge: s }));
  }

  listConversations() {
    return this.db.q.select({ id: conversation.id, title: conversation.title, updatedAt: conversation.updatedAt }).from(conversation)
      .where(and(eq(conversation.companyId, this.db.companyId), eq(conversation.userId, this.db.ctx.userId!), isNull(conversation.archivedAt)))
      .orderBy(desc(conversation.updatedAt)).limit(50);
  }

  async getConversation(id: string) {
    const [c] = await this.db.q.select().from(conversation).where(and(eq(conversation.id, id), eq(conversation.companyId, this.db.companyId), eq(conversation.userId, this.db.ctx.userId!)));
    if (!c) throw notFound('Conversación', id);
    const messages = await this.db.q.select().from(message).where(eq(message.conversationId, id)).orderBy(asc(message.createdAt), asc(message.id));
    return { ...c, messages: messages.filter((m) => m.role !== 'tool') };
  }

  async archive(id: string) {
    await this.getConversation(id);
    await this.db.q.update(conversation).set({ archivedAt: new Date().toISOString() }).where(eq(conversation.id, id));
    return { ok: true };
  }

  /** Answers one question, streaming events through `emit`. */
  async chat(ctx: RequestContext, input: { conversationId?: string | null; message: string }, emit: (e: ChatStreamEvent) => void, signal?: AbortSignal): Promise<void> {
    const started = Date.now();
    const tx = <T>(fn: () => Promise<T>) => this.db.runIsolated(ctx, fn);
    const prep = await tx(async () => {
      if (!ctx.userId) throw new DomainError('FORBIDDEN', 'El asistente es para usuarios', 'forbidden');
      let conv: { id: string; title: string };
      if (input.conversationId) {
        const c = await this.getConversation(input.conversationId);
        conv = { id: c.id, title: c.title };
      } else {
        conv = { id: newId(), title: conversationTitle(input.message) };
        await this.db.q.insert(conversation).values({ id: conv.id, companyId: ctx.companyId!, userId: ctx.userId, title: conv.title });
      }
      const history = await this.db.q.select({ role: message.role, content: message.content, toolName: message.toolName }).from(message)
        .where(eq(message.conversationId, conv.id)).orderBy(desc(message.createdAt)).limit(HISTORY * 2);
      await this.db.q.insert(message).values({ id: newId(), companyId: ctx.companyId!, conversationId: conv.id, role: 'user', content: input.message });
      const [company] = await this.db.q.select({ name: coreTables.company.tradeName, legal: coreTables.company.legalName, tz: coreTables.company.timezone })
        .from(coreTables.company).where(eq(coreTables.company.id, ctx.companyId!));
      const [user] = await this.db.q.select({ name: coreTables.userAccount.fullName }).from(coreTables.userAccount).where(eq(coreTables.userAccount.id, ctx.userId));
      const enabled = await this.activation.enabledModules(ctx.companyId!);
      const modules = this.registry.all.filter((m) => enabled.has(m.code) && m.kind !== 'localization' && m.code !== 'core').map((m) => m.label);
      const specs = this.knowledge.llm ? await this.tools.specs() : [];
      // companies the user can open, to catch a question about another one
      const others = await this.db.system(() => this.db.q.select({ legalName: coreTables.company.legalName, tradeName: coreTables.company.tradeName }).from(coreTables.company)
        .leftJoin(coreTables.userCompany, and(eq(coreTables.userCompany.companyId, coreTables.company.id), eq(coreTables.userCompany.userId, ctx.userId!)))
        .where(and(eq(coreTables.company.tenantId, ctx.tenantId!), ne(coreTables.company.id, ctx.companyId!),
          ctx.isTenantAdmin ? undefined : isNotNull(coreTables.userCompany.userId))));
      const current = { legalName: company?.legal ?? '', tradeName: company?.name ?? null };
      const other = otherCompanyMentioned(input.message, current, others);
      return {
        conv, specs, otherCompany: other ? switchCompanyAnswer(current.tradeName ?? current.legalName, other) : null,
        history: historyForModel(history.reverse()),
        system: systemPrompt({ companyName: company?.name ?? company?.legal ?? 'la empresa', userName: user?.name ?? 'el usuario', today: todayIn(company?.tz ?? 'America/Guayaquil'), modules }),
      };
    });
    emit({ type: 'start', conversationId: prep.conv.id, title: prep.conv.title });

    const llm = this.knowledge.llm;
    let answer = '';
    const sources: SourceRecord[] = [];
    const toolLog: ToolCallRecord[] = [];
    try {
      if (prep.otherCompany) {
        answer = prep.otherCompany;
        emit({ type: 'delta', text: answer });
      } else if (!llm) {
        const hits = await tx(() => this.knowledge.search(input.message, 3));
        answer = hits.length
          ? `El asistente de IA no está conectado a un modelo todavía. Estas secciones del manual pueden ayudarle:\n\n${hits.map((h) => `**${[h.title, h.heading].filter(Boolean).join(' › ')}**\n\n${h.content}`).join('\n\n---\n\n')}`
          : 'El asistente de IA no está conectado a un modelo y no encontré secciones del manual sobre eso.';
        sources.push(...hits.map((h) => ({ kind: 'manual' as const, label: [h.title, h.heading].filter(Boolean).join(' › '), ref: h.source })));
        emit({ type: 'delta', text: answer });
      } else {
        // retrieval first: the relevant manual sections go with the question, so how-to answers never depend on the model
        // deciding to search; for data questions the model is pushed to the tools if it tries to answer from memory
        const hits = await tx(() => this.knowledge.search(input.message, 3));
        const dataQuestion = looksLikeDataQuestion(input.message);
        const context = manualContext(hits);
        const messages: ChatMessage[] = [{ role: 'system', content: context ? `${prep.system}\n\n${context}` : prep.system }, ...prep.history, { role: 'user', content: input.message }];
        let usedTool = false;
        let nudged = false;
        let computed: string | null = null;
        for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
          const offerTools = round < MAX_TOOL_ROUNDS ? prep.specs : [];
          let text = '';
          let calls: ToolCall[] = [];
          for await (const ev of llm.chat(messages, offerTools, signal)) {
            // a data question is not streamed until a tool was used: a made-up figure must never reach the screen
            if (ev.type === 'text') { text += ev.delta; if (!calls.length && (usedTool || !dataQuestion || nudged)) emit({ type: 'delta', text: ev.delta }); }
            if (ev.type === 'tool_calls') calls = ev.calls;
          }
          if (!calls.length && !usedTool && !nudged && prep.specs.length > 1 && (dataQuestion || leaksInternals(text))) {
            // answered a data question from memory, or explained how to query instead of querying: once, push it to the tools
            if (!dataQuestion) emit({ type: 'replace', text: '' });
            nudged = true;
            messages.push({ role: 'assistant', content: text }, { role: 'user', content: DATA_NUDGE });
            continue;
          }
          if (!calls.length) {
            answer = text;
            const fixed = guardAnswer(text, computed);
            if (fixed !== null) { answer = fixed; emit({ type: 'replace', text: fixed }); }
            if (!usedTool) for (const h of hits.slice(0, 2)) sources.push({ kind: h.source.startsWith('note:') ? 'note' : 'manual', label: [h.title, h.heading].filter(Boolean).join(' › '), ref: h.source });
            break;
          }
          usedTool = true;
          messages.push({ role: 'assistant', content: text, toolCalls: calls });
          for (const call of calls) {
            const out = await tx(() => this.tools.run(call.name, call.args));
            if (out.answer) computed = out.answer;
            emit({ type: 'tool', label: out.label });
            toolLog.push({ name: call.name, args: call.args });
            for (const s of out.sources) if (!sources.some((x) => x.ref === s.ref && x.label === s.label)) sources.push(s);
            messages.push({ role: 'tool', content: out.content, toolName: call.name, toolCallId: call.id });
            await tx(() => this.db.q.insert(message).values({ id: newId(), companyId: ctx.companyId!, conversationId: prep.conv.id, role: 'tool', toolName: call.name, content: out.content }).then(() => undefined));
          }
        }
      }
    } catch (e) {
      const msg = e instanceof LlmUnavailableError ? e.message : e instanceof DomainError ? e.message : 'El asistente no pudo responder';
      if (!(e instanceof LlmUnavailableError || e instanceof DomainError)) this.logger.error(`Chat: ${(e as Error).stack ?? e}`);
      answer = answer || `${FAILED_PREFIX}: ${msg}`;
      emit({ type: 'error', message: msg });
    }
    if (sources.length) emit({ type: 'sources', sources });
    const id = newId();
    const durationMs = Date.now() - started;
    await tx(async () => {
      await this.db.q.insert(message).values({ id, companyId: ctx.companyId!, conversationId: prep.conv.id, role: 'assistant', content: answer.trim(),
        toolCalls: toolLog.length ? toolLog : null, sources: sources.length ? sources : null, model: llm?.model ?? null, durationMs });
      await this.db.q.update(conversation).set({ updatedAt: new Date().toISOString() }).where(eq(conversation.id, prep.conv.id));
    });
    emit({ type: 'done', messageId: id, durationMs, model: llm?.model ?? null });
  }
}

/**
 * Conversation history for the model: questions and answers, plus the data the tools returned in the latest exchange
 * (so a follow-up like "¿y cuál vence primero?" can use it). Failed answers are left out.
 */
export function historyForModel(rows: Array<{ role: string; content: string; toolName: string | null }>): ChatMessage[] {
  const lastUser = rows.map((r) => r.role).lastIndexOf('user');
  const out: ChatMessage[] = [];
  rows.forEach((m, i) => {
    if (!m.content || m.content.startsWith(FAILED_PREFIX)) return;
    if (m.role === 'tool') {
      if (i > lastUser) out.push({ role: 'assistant', content: `(Datos consultados con ${m.toolName ?? 'una herramienta'}: ${m.content.slice(0, 1500)})` });
      return;
    }
    out.push({ role: m.role as 'user' | 'assistant', content: m.content });
  });
  return out.slice(-HISTORY);
}
