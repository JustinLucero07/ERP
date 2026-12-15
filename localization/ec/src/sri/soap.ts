import { DOMParser, type Document, type Element } from '@xmldom/xmldom';

export const SRI_URLS = { '1': 'https://celcer.sri.gob.ec', '2': 'https://cel.sri.gob.ec' } as const;
const RECEPTION = '/comprobantes-electronicos-ws/RecepcionComprobantesOffline';
const AUTHORIZATION = '/comprobantes-electronicos-ws/AutorizacionComprobantesOffline';

export interface SriMessageOut { identificador: string; mensaje: string; informacionAdicional?: string; tipo: string }
export interface ReceptionResult { estado: 'RECIBIDA' | 'DEVUELTA'; mensajes: SriMessageOut[] }
export interface AuthorizationResult {
  estado: 'AUTORIZADO' | 'NO AUTORIZADO' | 'EN PROCESO' | 'NO ENCONTRADO';
  numeroAutorizacion?: string; fechaAutorizacion?: string; ambiente?: string; mensajes: SriMessageOut[];
  /** the authorized document itself (XML text), used to register received invoices */
  comprobante?: string;
}

/** Network or protocol failure: the operation can be retried later (the document state is not known to be wrong). */
export class SriUnavailableError extends Error {}

const envelope = (body: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ec="http://ec.gob.sri.ws.recepcion"><soapenv:Header/><soapenv:Body>${body}</soapenv:Body></soapenv:Envelope>`;
const envelopeAuth = (body: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ec="http://ec.gob.sri.ws.autorizacion"><soapenv:Header/><soapenv:Body>${body}</soapenv:Body></soapenv:Envelope>`;

function text(el: Element | null | undefined, tag: string): string | undefined {
  const n = el?.getElementsByTagName(tag)[0];
  return n?.textContent?.trim() || undefined;
}

function messages(scope: Element): SriMessageOut[] {
  return Array.from(scope.getElementsByTagName('mensaje') as unknown as ArrayLike<Element>).filter((m) => m.getElementsByTagName('identificador').length > 0).map((m) => ({
    identificador: text(m, 'identificador') ?? '', mensaje: text(m, 'mensaje') ?? '', informacionAdicional: text(m, 'informacionAdicional'), tipo: text(m, 'tipo') ?? 'ERROR',
  }));
}

/** Client of the SRI offline web services (Recepción + Autorización). */
export class SriClient {
  constructor(private readonly baseUrl: string, private readonly timeoutMs = 30_000) {}

  static forEnvironment(environment: '1' | '2', override?: string | null): SriClient {
    return new SriClient((override || SRI_URLS[environment]).replace(/\/$/, ''));
  }

  async send(signedXml: string): Promise<ReceptionResult> {
    const body = `<ec:validarComprobante><xml>${Buffer.from(signedXml, 'utf8').toString('base64')}</xml></ec:validarComprobante>`;
    const doc = await this.call(`${this.baseUrl}${RECEPTION}`, envelope(body));
    const resp = doc.getElementsByTagName('RespuestaRecepcionComprobante')[0];
    const estado = text(resp, 'estado');
    if (!resp || (estado !== 'RECIBIDA' && estado !== 'DEVUELTA')) throw new SriUnavailableError('Respuesta de recepción no reconocida');
    return { estado, mensajes: messages(resp) };
  }

  async authorization(accessKey: string): Promise<AuthorizationResult> {
    const body = `<ec:autorizacionComprobante><claveAccesoComprobante>${accessKey}</claveAccesoComprobante></ec:autorizacionComprobante>`;
    const doc = await this.call(`${this.baseUrl}${AUTHORIZATION}`, envelopeAuth(body));
    const resp = doc.getElementsByTagName('RespuestaAutorizacionComprobante')[0];
    if (!resp) throw new SriUnavailableError('Respuesta de autorización no reconocida');
    const auth = resp.getElementsByTagName('autorizacion')[0];
    if (!auth) return { estado: 'NO ENCONTRADO', mensajes: [] };
    const estado = text(auth, 'estado') as AuthorizationResult['estado'] | undefined;
    return {
      estado: estado ?? 'EN PROCESO', numeroAutorizacion: text(auth, 'numeroAutorizacion'), fechaAutorizacion: text(auth, 'fechaAutorizacion'),
      ambiente: text(auth, 'ambiente'), mensajes: messages(auth), comprobante: auth.getElementsByTagName('comprobante')[0]?.textContent?.trim() || undefined,
    };
  }

  private async call(url: string, payload: string): Promise<Document> {
    let res: Response;
    try {
      res = await fetch(url, { method: 'POST', headers: { 'content-type': 'text/xml; charset=utf-8', SOAPAction: '' }, body: payload, signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (e) {
      throw new SriUnavailableError(`No se pudo contactar al SRI: ${(e as Error).message}`);
    }
    const body = await res.text();
    if (!res.ok && !body.includes('Envelope')) throw new SriUnavailableError(`El SRI respondió HTTP ${res.status}`);
    try {
      return new DOMParser().parseFromString(body, 'text/xml');
    } catch {
      throw new SriUnavailableError('Respuesta del SRI no es XML válido');
    }
  }
}
