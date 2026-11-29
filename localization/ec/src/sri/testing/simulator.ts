import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { DOMParser } from '@xmldom/xmldom';
import { mod11CheckDigit } from '../access-key.js';

/**
 * Local stand-in for the SRI offline web services, for automated tests and demos without a certificate registered
 * in the SRI test environment. It checks structure (well-formed XML, valid access key, signature present, no
 * duplicates) but NOT the cryptographic signature unless a `verify` function is supplied.
 *
 * Behaviour switches for tests:
 *   - razonSocialComprador containing "RECHAZAR" → NO AUTORIZADO
 *   - `down = true` → HTTP 503 (SRI unavailable)
 *   - `processingRounds = n` → the first n authorization queries answer EN PROCESO
 */
export class SriSimulator {
  down = false;
  processingRounds = 0;
  readonly received = new Map<string, { xml: string; authorized: boolean; queries: number }>();
  private server?: Server;

  constructor(private readonly verify?: (xml: string) => boolean) {}

  get url(): string {
    return `http://127.0.0.1:${(this.server!.address() as AddressInfo).port}`;
  }

  async start(port = 0): Promise<this> {
    this.server = createServer((req, res) => {
      let body = '';
      req.on('data', (c: Buffer) => { body += c.toString('utf8'); });
      req.on('end', () => {
        if (this.down) { res.writeHead(503).end('Service Unavailable'); return; }
        const out = req.url?.includes('Recepcion') ? this.reception(body) : req.url?.includes('Autorizacion') ? this.authorization(body) : null;
        if (!out) { res.writeHead(404).end(); return; }
        res.writeHead(200, { 'content-type': 'text/xml; charset=utf-8' }).end(out);
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(port, '127.0.0.1', resolve));
    return this;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
  }

  private reception(soap: string): string {
    const b64 = /<xml>([^<]*)<\/xml>/.exec(soap)?.[1] ?? '';
    const xml = Buffer.from(b64, 'base64').toString('utf8');
    const errors: Array<[string, string]> = [];
    let key = '';
    try {
      const doc = new DOMParser({ onError: (level, msg) => { if (level !== 'warning') throw new Error(msg); } }).parseFromString(xml, 'text/xml');
      key = doc.getElementsByTagName('claveAcceso')[0]?.textContent ?? '';
      if (!/^\d{49}$/.test(key) || mod11CheckDigit(key.slice(0, 48)) !== Number(key[48])) errors.push(['39', 'CLAVE DE ACCESO INVALIDA']);
      if (doc.getElementsByTagNameNS('http://www.w3.org/2000/09/xmldsig#', 'Signature').length !== 1) errors.push(['39', 'FIRMA INVALIDA']);
      else if (this.verify && !this.verify(xml)) errors.push(['39', 'FIRMA INVALIDA']);
    } catch (e) {
      errors.push(['35', `ARCHIVO NO CUMPLE ESTRUCTURA XML: ${(e as Error).message}`]);
    }
    if (!errors.length && this.received.has(key)) errors.push(['43', 'CLAVE ACCESO REGISTRADA']);
    if (!errors.length) this.received.set(key, { xml, authorized: !/<razonSocialComprador>[^<]*RECHAZAR/.test(xml), queries: 0 });
    const msgs = errors.map(([id, m]) => `<mensaje><identificador>${id}</identificador><mensaje>${m}</mensaje><tipo>ERROR</tipo></mensaje>`).join('');
    return soapResponse('ns2="http://ec.gob.sri.ws.recepcion"', `<ns2:validarComprobanteResponse><RespuestaRecepcionComprobante><estado>${errors.length ? 'DEVUELTA' : 'RECIBIDA'}</estado><comprobantes>${errors.length ? `<comprobante><claveAcceso>${key}</claveAcceso><mensajes>${msgs}</mensajes></comprobante>` : ''}</comprobantes></RespuestaRecepcionComprobante></ns2:validarComprobanteResponse>`);
  }

  private authorization(soap: string): string {
    const key = /<claveAccesoComprobante>(\d+)<\/claveAccesoComprobante>/.exec(soap)?.[1] ?? '';
    const doc = this.received.get(key);
    let auth = '';
    if (doc) {
      doc.queries++;
      const now = new Date(Date.now() - 5 * 3600_000).toISOString().replace(/\.\d{3}Z$/, '-05:00');
      if (doc.queries <= this.processingRounds) auth = `<autorizacion><estado>EN PROCESO</estado><mensajes/></autorizacion>`;
      else if (doc.authorized) auth = `<autorizacion><estado>AUTORIZADO</estado><numeroAutorizacion>${key}</numeroAutorizacion><fechaAutorizacion>${now}</fechaAutorizacion><ambiente>PRUEBAS</ambiente><comprobante><![CDATA[${doc.xml}]]></comprobante><mensajes/></autorizacion>`;
      else auth = `<autorizacion><estado>NO AUTORIZADO</estado><fechaAutorizacion>${now}</fechaAutorizacion><ambiente>PRUEBAS</ambiente><mensajes><mensaje><identificador>56</identificador><mensaje>ERROR ESTABLECIMIENTO CERRADO</mensaje><tipo>ERROR</tipo></mensaje></mensajes></autorizacion>`;
    }
    return soapResponse('ns2="http://ec.gob.sri.ws.autorizacion"', `<ns2:autorizacionComprobanteResponse><RespuestaAutorizacionComprobante><claveAccesoConsultada>${key}</claveAccesoConsultada><numeroComprobantes>${doc ? 1 : 0}</numeroComprobantes><autorizaciones>${auth}</autorizaciones></RespuestaAutorizacionComprobante></ns2:autorizacionComprobanteResponse>`);
  }
}

const soapResponse = (ns: string, body: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:${ns}><soap:Body>${body}</soap:Body></soap:Envelope>`;
