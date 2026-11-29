import { Inject, Injectable } from '@nestjs/common';
import { DomainError } from '@erp/kernel';
import { APP_CONFIG, type AppConfig } from '../platform/config.js';

const PAPER: Record<string, [number, number]> = { A4: [8.27, 11.69], Letter: [8.5, 11], A5: [5.83, 8.27] };

/** HTML -> PDF through Gotenberg (Chromium with JavaScript disabled). */
@Injectable()
export class PdfService {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  get enabled() { return Boolean(this.config.GOTENBERG_URL); }

  async fromHtml(html: string, opts: { size?: string; landscape?: boolean } = {}): Promise<Buffer> {
    if (!this.config.GOTENBERG_URL) throw new DomainError('PDF_UNAVAILABLE', 'El servicio de PDF (Gotenberg) no está configurado', 'business_rule');
    const [w, h] = PAPER[opts.size ?? 'A4'] ?? PAPER.A4!;
    const form = new FormData();
    form.append('files', new Blob([html], { type: 'text/html' }), 'index.html');
    form.append('paperWidth', String(w));
    form.append('paperHeight', String(h));
    form.append('landscape', String(Boolean(opts.landscape)));
    for (const m of ['marginTop', 'marginBottom', 'marginLeft', 'marginRight']) form.append(m, '0.4');
    form.append('printBackground', 'true');
    let res: Response;
    try {
      res = await fetch(`${this.config.GOTENBERG_URL.replace(/\/$/, '')}/forms/chromium/convert/html`, { method: 'POST', body: form, signal: AbortSignal.timeout(60_000) });
    } catch (e) {
      throw new DomainError('PDF_UNAVAILABLE', `No se pudo contactar el servicio de PDF: ${(e as Error).message}`, 'business_rule');
    }
    if (!res.ok) throw new DomainError('PDF_FAILED', `El servicio de PDF respondió ${res.status}`, 'business_rule');
    return Buffer.from(await res.arrayBuffer());
  }
}
