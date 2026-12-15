'use client';
import { Camera, FileCode2, KeyRound, Loader2, ScanLine, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Alert } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { ApiError, post } from '@/lib/api';
import { fmtMoney, fmtQty } from '@/lib/format';
import { useErrorText } from '@/lib/use-error-text';
import { cn, formatDate } from '@/lib/utils';

interface Preview {
  accessKey: string; supplier: { idNumber: string; legalName: string; tradeName: string | null }; buyerId: string | null; number: string; issueDate: string;
  subtotal: number; tax: number; total: number; lines: Array<{ code: string | null; description: string; qty: number; unitPrice: number; subtotal: number; vatRate: number | null }>;
}
export interface ImportResult { invoiceId: string; supplier: { id: string; name: string; created: boolean }; matched: number; lines: number; warnings: Array<{ level: 'info' | 'warn'; message: string }> }

// BarcodeDetector is not in the TypeScript DOM library yet (Chrome, Edge and Android support it)
interface Detector { detect(source: CanvasImageSource): Promise<Array<{ rawValue: string }>> }
declare global { interface Window { BarcodeDetector?: new (opts: { formats: string[] }) => Detector } }

/** Reads the 49-digit access key from the barcode of the RIDE with the camera. */
function Scanner({ onKey, onClose }: { onKey(key: string): void; onClose(): void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stream: MediaStream | null = null;
    let stop = false;
    (async () => {
      if (!window.BarcodeDetector) { setError('Este navegador no lee códigos de barras. Use Chrome o Edge, o escriba la clave.'); return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (!video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        const detector = new window.BarcodeDetector({ formats: ['code_128', 'qr_code', 'itf', 'code_39'] });
        while (!stop) {
          const found = await detector.detect(video.current).catch(() => []);
          const key = found.map((f) => f.rawValue.replace(/\D/g, '')).find((v) => v.length === 49);
          if (key) { onKey(key); return; }
          await new Promise((r) => setTimeout(r, 250));
        }
      } catch { setError('No se pudo usar la cámara. Revise el permiso del navegador o escriba la clave.'); }
    })();
    return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()); };
  }, [onKey]);
  return (
    <div className="pop relative overflow-hidden rounded-lg border border-line bg-ink">
      {error ? <div className="bg-surface p-4"><Alert tone="warn">{error}</Alert></div> : (
        <>
          <video ref={video} className="aspect-video w-full object-cover" muted playsInline aria-label="Cámara para leer el código de barras" />
          <div className="pointer-events-none absolute inset-x-8 top-1/2 h-16 -translate-y-1/2 rounded border-2 border-white/80 shadow-[0_0_0_9999px_rgb(0_0_0/0.35)]" aria-hidden />
          <p className="absolute inset-x-0 bottom-2 text-center text-sm text-white">Apunte al código de barras del RIDE</p>
        </>
      )}
      <button type="button" onClick={onClose} className="absolute top-2 right-2 rounded-full bg-surface/90 p-1.5 text-ink" aria-label="Cerrar la cámara"><X className="size-4" /></button>
    </div>
  );
}

/**
 * "Registrar desde el SRI": the supplier's electronic invoice becomes a draft purchase. With the access key the system
 * downloads the authorized XML from the SRI; the XML file the supplier e-mailed also works.
 */
export function ElectronicImportSheet({ open, onClose, onCreated, initialKey }: { open: boolean; onClose(): void; onCreated(r: ImportResult): void; initialKey?: string | null }) {
  const errorText = useErrorText();
  const [mode, setMode] = useState<'key' | 'xml'>('key');
  const [key, setKey] = useState(initialKey ?? '');
  const [xml, setXml] = useState<{ name: string; text: string } | null>(null);
  const [scan, setScan] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; invoiceId?: string } | null>(null);
  useEffect(() => { if (open) { setKey(initialKey ?? ''); setXml(null); setPreview(null); setError(null); setScan(false); setMode('key'); } }, [open, initialKey]);
  const digits = key.replace(/\D/g, '');
  const body = mode === 'key' ? { accessKey: digits } : { xml: xml?.text ?? '' };
  const ready = mode === 'key' ? digits.length === 49 : Boolean(xml);
  const run = async <T,>(fn: () => Promise<T>) => {
    setBusy(true); setError(null);
    try { return await fn(); } catch (e) {
      if (e instanceof ApiError) setError({ text: errorText(e), invoiceId: (e.details as { invoiceId?: string } | undefined)?.invoiceId });
      else setError({ text: 'No se pudo leer el comprobante' });
      return undefined;
    } finally { setBusy(false); }
  };
  const read = () => run(async () => setPreview(await post<Preview>('/purchasing/electronic/preview', body)));
  const create = () => run(async () => { const r = await post<ImportResult>('/purchasing/invoices/from-electronic', body); onCreated(r); });
  return (
    <Sheet open={open} onClose={onClose} title="Registrar compra desde el SRI" description="Lea la clave de acceso del RIDE o suba el XML que le envió el proveedor: el sistema arma la factura de proveedor en borrador."
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancelar</Button>
        {preview ? <Button onClick={() => void create()} disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" />}Crear borrador</Button>
          : <Button onClick={() => void read()} disabled={!ready || busy}>{busy && <Loader2 className="size-4 animate-spin" />}{mode === 'key' ? 'Consultar en el SRI' : 'Leer el XML'}</Button>}
      </>}>
      <div className="flex flex-col gap-4">
        <div className="flex overflow-hidden rounded-md border border-line self-start" role="tablist">
          {([['key', 'Clave de acceso', KeyRound], ['xml', 'Archivo XML', FileCode2]] as const).map(([m, label, Icon]) => (
            <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => { setMode(m); setPreview(null); setError(null); }}
              className={cn('inline-flex items-center gap-1.5 px-3 py-1.5 text-sm', mode === m ? 'bg-primary text-white' : 'text-ink-soft hover:bg-ink/5')}><Icon className="size-4" />{label}</button>
          ))}
        </div>
        {mode === 'key' ? (
          <>
            <div className="flex items-end gap-2">
              <Field label="Clave de acceso (49 dígitos)" className="flex-1" hint={digits.length && digits.length !== 49 ? `${digits.length} de 49 dígitos` : 'Está bajo el código de barras del RIDE.'}>
                {(p) => <Input {...p} className="num tracking-wide" inputMode="numeric" value={key} onChange={(e) => { setKey(e.target.value); setPreview(null); }} placeholder="0912202601…" />}
              </Field>
              <Button variant="secondary" className="mb-[22px]" onClick={() => setScan((v) => !v)}><Camera className="size-4" />Escanear</Button>
            </div>
            {scan && <Scanner onKey={(k) => { setKey(k); setScan(false); }} onClose={() => setScan(false)} />}
          </>
        ) : (
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed border-line-strong p-6 text-center hover:border-primary">
            <ScanLine className="size-6 text-primary" />
            <span className="font-medium">{xml ? xml.name : 'Elegir el archivo XML de la factura'}</span>
            <span className="text-sm text-ink-faint">El que llega por correo junto al RIDE en PDF.</span>
            <input type="file" accept=".xml,text/xml,application/xml" className="sr-only" onChange={async (e) => {
              const f = e.target.files?.[0]; if (!f) return;
              setXml({ name: f.name, text: await f.text() }); setPreview(null);
            }} />
          </label>
        )}
        {error && <Alert>{error.text}{error.invoiceId && <> <Link className="font-medium underline" href={`/purchasing/invoices?id=${error.invoiceId}`} onClick={onClose}>Ver la factura registrada</Link></>}</Alert>}
        {preview && (
          <section className="pop rounded-lg border border-line">
            <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line bg-paper px-4 py-3">
              <div>
                <p className="font-semibold">{preview.supplier.legalName}</p>
                <p className="num text-sm text-ink-soft">RUC {preview.supplier.idNumber} · Factura {preview.number} · {formatDate(preview.issueDate)}</p>
              </div>
              <span className="num text-xl font-semibold">$ {fmtMoney(preview.total)}</span>
            </header>
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-ink-faint uppercase"><th className="px-4 py-2">Producto</th><th className="px-2 text-right">Cant.</th><th className="px-2 text-right">Precio</th><th className="px-4 text-right">Subtotal</th></tr></thead>
              <tbody>{preview.lines.map((l, i) => (
                <tr key={i} className="border-t border-line"><td className="px-4 py-1.5">{l.description}{l.code && <span className="num ml-2 text-ink-faint">{l.code}</span>}</td>
                  <td className="num px-2 text-right">{fmtQty(l.qty)}</td><td className="num px-2 text-right">{fmtMoney(l.unitPrice)}</td><td className="num px-4 text-right">{fmtMoney(l.subtotal)}</td></tr>
              ))}</tbody>
            </table>
            <p className="border-t border-line px-4 py-2 text-sm text-ink-soft">Subtotal $ {fmtMoney(preview.subtotal)} · IVA $ {fmtMoney(preview.tax)}. Al crear el borrador se emparejan los productos y se crea el proveedor si no existe.</p>
          </section>
        )}
      </div>
    </Sheet>
  );
}
