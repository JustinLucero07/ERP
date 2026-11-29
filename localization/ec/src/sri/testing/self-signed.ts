import forge from 'node-forge';

/** Self-signed PKCS#12 for tests (the real one is issued by an Ecuadorian CA: BCE, Security Data, ANF…). */
export function selfSignedP12(password: string, opts: { cn?: string; days?: number } = {}): Buffer {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '0a1b2c3d';
  cert.validity.notBefore = new Date(Date.now() - 86_400_000);
  cert.validity.notAfter = new Date(Date.now() + (opts.days ?? 365) * 86_400_000);
  const attrs = [{ name: 'commonName', value: opts.cn ?? 'EMPRESA DE PRUEBA' }, { name: 'countryName', value: 'EC' }, { name: 'organizationName', value: 'ERP TEST CA' }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const asn1 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], password, { algorithm: '3des' });
  return Buffer.from(forge.asn1.toDer(asn1).getBytes(), 'binary');
}
