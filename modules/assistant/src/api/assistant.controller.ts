import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Res } from '@nestjs/common';
import { DraftService } from '../application/draft.service.js';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Input, LongRunning, ModuleCode, ReqContext, RequirePermission, type RequestContext, ValidBody } from '@erp/core';
import { AssistantService, type ChatStreamEvent } from '../application/assistant.service.js';
import { KnowledgeService } from '../application/knowledge.service.js';

/** The bits of the HTTP response (Express) used to stream server-sent events. */
interface Response {
  status(code: number): Response; setHeader(name: string, value: string): void; flushHeaders(): void; write(chunk: string): boolean; end(): void;
  on(event: 'close', fn: () => void): void; readonly writableEnded: boolean;
}

const ChatBody = z.object({ conversationId: z.uuid().nullable().optional(), message: z.string().trim().min(1).max(2000) });
const DraftBody = z.object({ text: z.string().trim().min(3).max(1000), kind: z.enum(['invoice', 'quotation']).default('invoice') });
const NoteBody = z.object({ title: z.string().trim().min(2).max(200), content: z.string().trim().min(5).max(20_000), isActive: z.boolean().optional() });

@ApiTags('assistant')
@ModuleCode('assistant')
@Controller('assistant')
export class AssistantController {
  constructor(private readonly svc: AssistantService, private readonly knowledge: KnowledgeService, private readonly drafts: DraftService) {}

  /** Phase 10c: a dictated sentence → a proposal of sales document (nothing is created). */
  @RequirePermission('assistant.chat.use') @LongRunning() @Post('draft') @HttpCode(200) @Input({ body: DraftBody })
  draft(@ValidBody() b: z.infer<typeof DraftBody>, @ReqContext() ctx: RequestContext) { return this.drafts.propose(ctx, b.text, b.kind); }

  @RequirePermission('assistant.chat.use') @Get('status') status() { return this.svc.status(); }
  @RequirePermission('assistant.chat.use') @Get('conversations') conversations() { return this.svc.listConversations(); }
  @RequirePermission('assistant.chat.use') @Get('conversations/:id') conversation(@Param('id', ParseUUIDPipe) id: string) { return this.svc.getConversation(id); }
  @RequirePermission('assistant.chat.use') @Delete('conversations/:id') archive(@Param('id', ParseUUIDPipe) id: string) { return this.svc.archive(id); }

  /** Server-sent events: start, delta (text), tool, sources, done | error. */
  @RequirePermission('assistant.chat.use') @LongRunning() @Post('chat') @HttpCode(200) @Input({ body: ChatBody })
  async chat(@ValidBody() b: z.infer<typeof ChatBody>, @ReqContext() ctx: RequestContext, @Res() res: Response): Promise<void> {
    res.status(200).setHeader('content-type', 'text/event-stream; charset=utf-8');
    res.setHeader('cache-control', 'no-cache, no-transform');
    res.setHeader('x-accel-buffering', 'no');
    res.flushHeaders();
    const abort = new AbortController();
    res.on('close', () => abort.abort());
    const emit = (e: ChatStreamEvent) => { if (!res.writableEnded) res.write(`data: ${JSON.stringify(e)}\n\n`); };
    try {
      await this.svc.chat(ctx, { conversationId: b.conversationId ?? null, message: b.message }, emit, abort.signal);
    } catch (e) {
      emit({ type: 'error', message: (e as Error).message || 'Error inesperado' });
    } finally {
      res.end();
    }
  }

  @RequirePermission('assistant.knowledge.manage') @Post('knowledge/reindex') @HttpCode(200) @LongRunning()
  reindex() { return this.knowledge.indexManuals(); }
  @RequirePermission('assistant.chat.use') @Get('notes') notes() { return this.knowledge.listNotes(); }
  @RequirePermission('assistant.knowledge.manage') @Post('notes') @Input({ body: NoteBody }) createNote(@ValidBody() b: z.infer<typeof NoteBody>) { return this.knowledge.saveNote(null, b); }
  @RequirePermission('assistant.knowledge.manage') @Put('notes/:id') @Input({ body: NoteBody })
  updateNote(@Param('id', ParseUUIDPipe) id: string, @ValidBody() b: z.infer<typeof NoteBody>) { return this.knowledge.saveNote(id, b); }
}
