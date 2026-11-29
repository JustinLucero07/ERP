import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { DomainError } from '@erp/kernel';

function isPrivateV4(ip: string): boolean {
  const [a, b] = ip.split('.').map(Number) as [number, number];
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

function isPrivateV6(ip: string): boolean {
  const v = ip.toLowerCase();
  if (v === '::1' || v === '::') return true;
  if (v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb')) return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
  return mapped ? isPrivateV4(mapped[1]!) : false;
}

export const isPrivateAddress = (ip: string) => (isIP(ip) === 6 ? isPrivateV6(ip) : isPrivateV4(ip));

/**
 * Prevents webhooks from being used to reach internal services (SSRF): the host must resolve only to public
 * addresses unless private targets are explicitly allowed (development).
 */
export async function assertDeliverableUrl(raw: string, allowPrivate: boolean): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new DomainError('INVALID_URL', 'URL inválida', 'validation', { issues: [{ path: 'url', message: 'URL inválida' }] });
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new DomainError('INVALID_URL', 'Solo se permiten URLs http o https', 'validation');
  if (url.username || url.password) throw new DomainError('INVALID_URL', 'La URL no debe incluir credenciales', 'validation');
  if (allowPrivate) return url;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map((a) => a.address);
  if (!addresses.length) throw new DomainError('INVALID_URL', `No se pudo resolver ${host}`, 'validation');
  if (addresses.some(isPrivateAddress)) throw new DomainError('PRIVATE_URL', 'La URL apunta a una dirección interna o privada', 'validation', { issues: [{ path: 'url', message: 'Dirección privada no permitida' }] });
  return url;
}
