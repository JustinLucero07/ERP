import { describe, expect, it } from 'vitest';
import { assertDeliverableUrl, isPrivateAddress } from './url-guard.js';

describe('webhook URL guard (SSRF)', () => {
  it('classifies private and public addresses', () => {
    for (const ip of ['10.0.0.1', '127.0.0.1', '172.20.1.1', '192.168.1.10', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.1.2.3']) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    for (const ip of ['8.8.8.8', '172.32.0.1', '1.1.1.1', '2606:4700::1111']) expect(isPrivateAddress(ip), ip).toBe(false);
  });
  it('rejects internal targets unless allowed', async () => {
    await expect(assertDeliverableUrl('http://169.254.169.254/latest/meta-data', false)).rejects.toThrow(/privada/);
    await expect(assertDeliverableUrl('http://[::1]:8080/x', false)).rejects.toThrow(/privada/);
    await expect(assertDeliverableUrl('http://127.0.0.1:9000/hook', true)).resolves.toBeInstanceOf(URL);
    await expect(assertDeliverableUrl('ftp://example.com', true)).rejects.toThrow(/http/);
    await expect(assertDeliverableUrl('https://user:pw@example.com', true)).rejects.toThrow(/credenciales/);
  });
});
