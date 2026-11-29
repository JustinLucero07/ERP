import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildAccessKey } from './access-key.js';
import { SriClient, SriUnavailableError } from './soap.js';
import { SriSimulator } from './testing/simulator.js';

const key = buildAccessKey({ date: '2026-11-28', docType: '01', ruc: '1792718309001', environment: '1', establishment: '001', emissionPoint: '001', sequential: '7', numericCode: '12345678' });
const xml = (name = 'CLIENTE') => `<?xml version="1.0" encoding="UTF-8"?><factura id="comprobante" version="1.1.0"><infoTributaria><claveAcceso>${key}</claveAcceso></infoTributaria><infoFactura><razonSocialComprador>${name}</razonSocialComprador></infoFactura><ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#"></ds:Signature></factura>`;

describe('SRI SOAP client (against the local simulator)', () => {
  const sim = new SriSimulator();
  let client: SriClient;
  beforeAll(async () => { await sim.start(); client = new SriClient(sim.url, 3000); });
  afterAll(() => sim.stop());

  it('sends, detects duplicates and gets the authorization', async () => {
    sim.processingRounds = 1;
    expect((await client.send(xml())).estado).toBe('RECIBIDA');
    const dup = await client.send(xml());
    expect(dup.estado).toBe('DEVUELTA');
    expect(dup.mensajes[0]).toMatchObject({ identificador: '43', mensaje: 'CLAVE ACCESO REGISTRADA' });
    expect((await client.authorization(key)).estado).toBe('EN PROCESO');
    const auth = await client.authorization(key);
    expect(auth).toMatchObject({ estado: 'AUTORIZADO', numeroAutorizacion: key, ambiente: 'PRUEBAS' });
    expect((await client.authorization('1'.repeat(49))).estado).toBe('NO ENCONTRADO');
  });

  it('reports structural errors and outages', async () => {
    const bad = await client.send('<factura><claveAcceso>123</claveAcceso></factura>');
    expect(bad.estado).toBe('DEVUELTA');
    expect(bad.mensajes.map((m) => m.mensaje)).toContain('CLAVE DE ACCESO INVALIDA');
    sim.down = true;
    await expect(client.send(xml())).rejects.toBeInstanceOf(SriUnavailableError);
    sim.down = false;
    await expect(new SriClient('http://127.0.0.1:9', 500).authorization(key)).rejects.toBeInstanceOf(SriUnavailableError);
  });
});
