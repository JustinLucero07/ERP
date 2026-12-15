/** "Chrome en Windows": browser and system from a User-Agent, enough to recognize a device without fingerprinting. */
export function deviceLabel(ua: string | null | undefined): string {
  const s = ua ?? '';
  if (!s) return 'Dispositivo desconocido';
  const browser = /Edg\//.test(s) ? 'Edge' : /OPR\/|Opera/.test(s) ? 'Opera' : /Firefox\//.test(s) ? 'Firefox'
    : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : /curl|node|undici|axios|okhttp/i.test(s) ? 'Aplicación' : 'Navegador';
  const os = /Android/.test(s) ? 'Android' : /iPhone|iPad|iPod/.test(s) ? 'iPhone/iPad' : /Windows/.test(s) ? 'Windows'
    : /Mac OS X|Macintosh/.test(s) ? 'Mac' : /CrOS/.test(s) ? 'ChromeOS' : /Linux/.test(s) ? 'Linux' : 'otro sistema';
  return `${browser} en ${os}`;
}
