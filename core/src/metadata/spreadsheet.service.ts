import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';

export interface SheetColumn { key: string; header: string; width?: number; type?: 'text' | 'money' | 'number' | 'date' }
export interface SheetSpec {
  name: string;
  title?: string;
  subtitle?: string;
  columns: SheetColumn[];
  rows: Array<Record<string, unknown> & { _bold?: boolean; _indent?: number }>;
}

const escapeHtml = (v: unknown) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Tabular exports: Excel workbooks (real numbers, not text) and the matching printable HTML for PDF. */
@Injectable()
export class SpreadsheetService {
  async toXlsx(sheets: SheetSpec[]): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'ERP';
    for (const s of sheets) {
      const ws = wb.addWorksheet(s.name.slice(0, 31));
      let r = 1;
      if (s.title) { ws.getCell(r, 1).value = s.title; ws.getCell(r, 1).font = { bold: true, size: 13 }; r++; }
      if (s.subtitle) { ws.getCell(r, 1).value = s.subtitle; ws.getCell(r, 1).font = { color: { argb: 'FF555555' } }; r++; }
      if (s.title || s.subtitle) r++;
      const header = ws.getRow(r);
      s.columns.forEach((c, i) => {
        header.getCell(i + 1).value = c.header;
        header.getCell(i + 1).font = { bold: true };
        header.getCell(i + 1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F0F2' } };
        ws.getColumn(i + 1).width = c.width ?? (c.type === 'money' || c.type === 'number' ? 16 : 30);
      });
      ws.views = [{ state: 'frozen', ySplit: r }];
      for (const row of s.rows) {
        r++;
        const xr = ws.getRow(r);
        s.columns.forEach((c, i) => {
          const v = row[c.key];
          const cell = xr.getCell(i + 1);
          if ((c.type === 'money' || c.type === 'number') && v !== null && v !== undefined && v !== '') {
            cell.value = Number(v);
            cell.numFmt = c.type === 'money' ? '#,##0.00;[Red]-#,##0.00' : '#,##0.######';
          } else {
            cell.value = v === null || v === undefined ? '' : String(v);
            if (i === 0 && row._indent) cell.alignment = { indent: row._indent };
          }
          if (row._bold) cell.font = { bold: true };
        });
      }
    }
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  /** Same content as a self-contained HTML document (for PDF). */
  toHtml(sheets: SheetSpec[], opts: { companyName?: string } = {}): string {
    const body = sheets.map((s) => `
      <section>
        ${opts.companyName ? `<p class="company">${escapeHtml(opts.companyName)}</p>` : ''}
        ${s.title ? `<h1>${escapeHtml(s.title)}</h1>` : ''}${s.subtitle ? `<p class="sub">${escapeHtml(s.subtitle)}</p>` : ''}
        <table><thead><tr>${s.columns.map((c) => `<th class="${c.type === 'money' || c.type === 'number' ? 'r' : ''}">${escapeHtml(c.header)}</th>`).join('')}</tr></thead>
        <tbody>${s.rows.map((row) => `<tr class="${row._bold ? 'b' : ''}">${s.columns.map((c, i) => {
          const v = row[c.key];
          const txt = (c.type === 'money') && v !== '' && v !== null && v !== undefined
            ? new Intl.NumberFormat('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v)) : escapeHtml(v);
          return `<td class="${c.type === 'money' || c.type === 'number' ? 'r' : ''}"${i === 0 && row._indent ? ` style="padding-left:${4 + row._indent * 10}px"` : ''}>${txt}</td>`;
        }).join('')}</tr>`).join('')}</tbody></table>
      </section>`).join('<div class="pb"></div>');
    return `<!doctype html><html lang="es"><head><meta charset="utf-8"><style>
      body{font-family:Helvetica,Arial,sans-serif;font-size:8.5pt;color:#1d2733} h1{font-size:13pt;margin:0 0 2px} .company{margin:0;color:#4a5868;font-size:9pt}
      .sub{margin:0 0 8px;color:#4a5868} table{width:100%;border-collapse:collapse} th{background:#e6f0f2;text-align:left;padding:4px;font-size:8pt}
      td{padding:3px 4px;border-bottom:1px solid #e3e8ee} .r{text-align:right;white-space:nowrap} tr.b td{font-weight:bold} .pb{page-break-after:always}
      thead{display:table-header-group} tr{page-break-inside:avoid}</style></head><body>${body}</body></html>`;
  }
}
