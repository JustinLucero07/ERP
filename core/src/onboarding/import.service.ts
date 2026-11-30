import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, desc, eq } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import type { ImporterDef, ImportHandler, ImportUnit } from '@erp/module-sdk';
import { DomainError, newId, notFound } from '@erp/kernel';
import { DbService } from '../platform/db/db.service.js';
import { importJob } from '../platform/db/schema.js';
import { ModuleActivationService } from '../platform/modules/module-activation.service.js';
import { ModuleRegistry } from '../platform/modules/module-registry.js';
import { PermissionService } from '../platform/security/permission.service.js';
import { cellValue, mapHeaders, norm, parseCell } from './cells.js';

export const MAX_IMPORT_ROWS = 5000;
export interface ImportError { line: number; column: string | null; message: string; values: Record<string, unknown> }
export interface ImportResult { jobId: string | null; mode: 'preview' | 'run'; status: 'ok' | 'failed'; totalRows: number; units: number; imported: number; errors: ImportError[] }
class Rollback extends Error {}

/** Message of a failed row; field issues of the module's validation are shown with the column header when they match one. */
function errorText(e: unknown, def: ImporterDef): { message: string; column: string | null } {
  if (e instanceof DomainError) {
    const issues = ((e.details as { issues?: Array<{ path: string; message: string }> } | undefined)?.issues ?? []);
    const col = issues.map((i) => def.columns.find((c) => c.key === i.path.split('.')[0])).find(Boolean);
    const detail = issues.length && issues[0]!.message !== e.message ? ` (${issues.map((i) => i.message).join('; ')})` : '';
    return { message: `${e.message}${detail}`, column: col?.header ?? null };
  }
  return { message: (e as Error)?.message ?? 'Error inesperado', column: null };
}

/**
 * Excel imports declared by the modules. Each unit (a row, or the rows of one group) is imported with the module's own services
 * inside a savepoint, so the preview applies exactly the same business rules as the screens and then discards everything; a real
 * import is all-or-nothing.
 */
@Injectable()
export class ImportService {
  constructor(
    private readonly db: DbService, private readonly registry: ModuleRegistry, private readonly activation: ModuleActivationService,
    private readonly permissions: PermissionService, private readonly moduleRef: ModuleRef,
  ) {}

  async list() {
    const enabled = await this.activation.enabledModules(this.db.companyId);
    const out: Array<ImporterDef & { module: string }> = [];
    for (const m of this.registry.all) {
      if (!enabled.has(m.code)) continue;
      for (const i of m.importers ?? []) if (await this.permissions.can(i.permission)) out.push({ ...i, module: m.code });
    }
    return out.sort((a, b) => (a.order ?? 100) - (b.order ?? 100)).map(({ handler: _h, ...rest }) => rest);
  }

  private async importer(code: string): Promise<ImporterDef> {
    const m = this.registry.all.find((x) => x.importers?.some((i) => i.code === code));
    const def = m?.importers?.find((i) => i.code === code);
    if (!m || !def) throw notFound('Importador', code);
    if (!(await this.activation.isEnabled(this.db.companyId, m.code))) throw new DomainError('MODULE_DISABLED', 'El módulo de este importador no está activo', 'business_rule');
    await this.permissions.assertCan(def.permission);
    return def;
  }

  /** Workbook with the header row, an example row, drop-downs for options and an instructions sheet. */
  async template(code: string): Promise<{ filename: string; body: Buffer }> {
    const def = await this.importer(code);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Datos');
    def.columns.forEach((c, i) => {
      const cell = ws.getCell(1, i + 1);
      cell.value = c.header;
      cell.font = { bold: true, color: c.required ? { argb: 'FF0E5A6B' } : undefined };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F0F2' } };
      if (c.help) cell.note = c.help;
      ws.getColumn(i + 1).width = Math.max(14, c.header.length + 4);
      if (c.example !== undefined) ws.getCell(2, i + 1).value = c.type === 'number' && c.example !== '' ? Number(c.example) : c.example;
      if (c.type === 'enum' && c.options?.length) {
        for (let r = 2; r <= 1000; r++) ws.getCell(r, i + 1).dataValidation = { type: 'list', allowBlank: !c.required, formulae: [`"${c.options.join(',')}"`] };
      }
      if (c.type === 'date') ws.getColumn(i + 1).numFmt = 'dd/mm/yyyy';
    });
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    const help = wb.addWorksheet('Instrucciones');
    help.addRow([def.label]).font = { bold: true, size: 13 };
    if (def.description) help.addRow([def.description]);
    help.addRow(['Complete la hoja "Datos" desde la fila 2 (reemplace la fila de ejemplo). Las columnas en color son obligatorias.']);
    help.addRow([]);
    help.addRow(['Columna', 'Obligatoria', 'Tipo', 'Valores permitidos / ayuda']).font = { bold: true };
    const TYPE: Record<string, string> = { text: 'Texto', number: 'Número', date: 'Fecha (dd/mm/aaaa)', boolean: 'Sí / No', enum: 'Lista' };
    for (const c of def.columns) help.addRow([c.header, c.required ? 'Sí' : 'No', TYPE[c.type], [c.options?.join(', '), c.help].filter(Boolean).join(' · ')]);
    help.columns.forEach((col, i) => { col.width = [28, 12, 20, 80][i]; });
    return { filename: `plantilla-${code.replace(/\./g, '-')}.xlsx`, body: Buffer.from(await wb.xlsx.writeBuffer()) };
  }

  /** First sheet → typed rows with their Excel line numbers and per-cell errors. */
  private async read(def: ImporterDef, file: Buffer) {
    const wb = new ExcelJS.Workbook();
    try { await wb.xlsx.load(file as never); } catch { throw new DomainError('IMPORT_FORMAT', 'El archivo no es un Excel (.xlsx) válido', 'validation'); }
    const ws = wb.worksheets.find((w) => norm(w.name) === 'datos') ?? wb.worksheets[0];
    if (!ws) throw new DomainError('IMPORT_FORMAT', 'El archivo no tiene hojas', 'validation');
    const header = (ws.getRow(1).values as unknown[]).slice(1);
    const { index, missing } = mapHeaders(header, def.columns);
    if (missing.length) throw new DomainError('IMPORT_COLUMNS', `Faltan columnas obligatorias: ${missing.join(', ')}. Use la plantilla.`, 'validation', { missing });
    const rows: Array<{ line: number; values: Record<string, unknown>; raw: Record<string, unknown>; errors: Array<{ column: string; message: string }> }> = [];
    ws.eachRow({ includeEmpty: false }, (row, line) => {
      if (line === 1) return;
      const cells = (row.values as unknown[]).slice(1);
      const raw: Record<string, unknown> = {};
      for (const c of def.columns) if (index[c.key] !== undefined) raw[c.key] = cellValue(cells[index[c.key]!]);
      if (Object.values(raw).every((v) => v === null || v === undefined || String(v).trim() === '')) return;
      const values: Record<string, unknown> = {};
      const errors: Array<{ column: string; message: string }> = [];
      for (const c of def.columns) {
        const r = parseCell(raw[c.key], c);
        values[c.key] = r.value;
        if (r.error) errors.push({ column: c.header, message: r.error });
      }
      rows.push({ line, values, raw, errors });
    });
    if (!rows.length) throw new DomainError('IMPORT_EMPTY', 'El archivo no tiene filas con datos', 'validation');
    if (rows.length > MAX_IMPORT_ROWS) throw new DomainError('IMPORT_TOO_LARGE', `Máximo ${MAX_IMPORT_ROWS} filas por archivo; divídalo en varios`, 'validation');
    return rows;
  }

  async process(code: string, file: Buffer, params: Record<string, string>, mode: 'preview' | 'run', filename?: string | null): Promise<ImportResult> {
    const def = await this.importer(code);
    for (const p of def.params ?? []) {
      if (p.required && !params[p.key]) throw new DomainError('VALIDATION', `Indique ${p.label}`, 'validation', { issues: [{ path: p.key, message: 'Obligatorio' }] });
    }
    const rows = await this.read(def, file);
    const groups = new Map<string, typeof rows>();
    for (const r of rows) {
      const key = def.unit === 'all' ? 'all' : typeof def.unit === 'object' ? norm(r.values[def.unit.by]) || `#${r.line}` : `#${r.line}`;
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    const handler = this.moduleRef.get<ImportHandler>(def.handler as never, { strict: false });
    const errors: ImportError[] = [];
    let imported = 0;
    const importAll = async () => {
      for (const unit of groups.values()) {
        const cellErrors = unit.flatMap((r) => r.errors.map((e) => ({ line: r.line, column: e.column, message: e.message, values: r.raw })));
        if (cellErrors.length) { errors.push(...cellErrors); continue; }
        const u: ImportUnit = { lines: unit.map((r) => r.line), rows: unit.map((r) => r.values) };
        try {
          await this.db.savepoint(() => handler.importUnit(u, params));
          imported++;
        } catch (e) {
          const t = errorText(e, def);
          errors.push({ line: unit[0]!.line, column: t.column, message: t.message, values: unit[0]!.raw });
        }
      }
    };
    if (mode === 'preview') {
      await this.db.savepoint(importAll, { discard: true });
    } else {
      // all or nothing: any rejected unit undoes the whole file
      await this.db.savepoint(async () => { await importAll(); if (errors.length) throw new Rollback(); }).catch((e) => { if (!(e instanceof Rollback)) throw e; });
    }
    errors.sort((a, b) => a.line - b.line);
    const status = errors.length ? 'failed' : 'ok';
    let jobId: string | null = null;
    if (mode === 'run') {
      jobId = newId();
      await this.db.q.insert(importJob).values({ id: jobId, companyId: this.db.companyId, importer: code, filename: filename ?? null, params, status: errors.length ? 'failed' : 'imported',
        totalRows: rows.length, units: groups.size, imported: errors.length ? 0 : imported, errors: errors.slice(0, 2000), createdBy: this.db.ctx.userId });
    }
    return { jobId, mode, status, totalRows: rows.length, units: groups.size, imported: mode === 'run' && errors.length ? 0 : imported, errors };
  }

  async jobs() {
    const allowed = new Set((await this.list()).map((i) => i.code));
    const rows = await this.db.q.select().from(importJob).where(eq(importJob.companyId, this.db.companyId)).orderBy(desc(importJob.createdAt)).limit(200);
    return rows.filter((r) => allowed.has(r.importer)).map(({ errors, ...r }) => ({ ...r, errorCount: errors.length }));
  }

  /** The rejected rows with their error, to fix them in Excel and import again. */
  async errorsFile(id: string): Promise<{ filename: string; body: Buffer }> {
    const [job] = await this.db.q.select().from(importJob).where(and(eq(importJob.id, id), eq(importJob.companyId, this.db.companyId)));
    if (!job) throw notFound('Importación', id);
    const def = await this.importer(job.importer);
    return this.errorsWorkbook(def, job.errors);
  }
  async errorsWorkbook(def: ImporterDef, errors: ImportError[]) {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Errores');
    ws.addRow(['Fila', 'Columna', 'Error', ...def.columns.map((c) => c.header)]).font = { bold: true };
    for (const e of errors) ws.addRow([e.line, e.column ?? '', e.message, ...def.columns.map((c) => (e.values[c.key] instanceof Date ? (e.values[c.key] as Date).toISOString().slice(0, 10) : e.values[c.key] ?? ''))]);
    ws.columns.forEach((c, i) => { c.width = i === 2 ? 60 : 16; });
    return { filename: `errores-${def.code.replace(/\./g, '-')}.xlsx`, body: Buffer.from(await wb.xlsx.writeBuffer()) };
  }
}
