import { createHash, createSign, randomInt } from 'node:crypto';
import forge from 'node-forge';

/**
 * XAdES-BES enveloped signature as required by the SRI (RSA-SHA1, SHA1 digests, inclusive C14N).
 * The document XML must already be in canonical form (see xml.ts), so the digests are computed over the strings
 * themselves; namespace declarations inherited from <ds:Signature> are added to the digested forms exactly as
 * inclusive C14N renders them.
 */
const DS = 'http://www.w3.org/2000/09/xmldsig#';
const ETSI = 'http://uri.etsi.org/01903/v1.3.2#';
const NS = `xmlns:ds="${DS}" xmlns:etsi="${ETSI}"`;

export interface Certificate {
  privateKeyPem: string;
  certDerBase64: string;
  subject: string;
  issuerName: string;
  serialNumber: string; // decimal
  validFrom: Date;
  validTo: Date;
  modulusBase64: string;
  exponentBase64: string;
}

const sha1b64 = (data: string | Buffer) => createHash('sha1').update(data).digest('base64');
const b64 = (bytes: string) => forge.util.encode64(bytes);
const bigIntToBase64 = (bi: forge.jsbn.BigInteger) => {
  let hex = bi.toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  return Buffer.from(hex, 'hex').toString('base64');
};
const dn = (attrs: forge.pki.CertificateField[]) => [...attrs].reverse().map((a) => `${a.shortName ?? a.name}=${a.value}`).join(',');

/** Reads a PKCS#12 file: takes the private key and the certificate whose public key matches it (signing certificate). */
export function readP12(p12: Buffer, password: string): Certificate {
  let pkcs12: forge.pkcs12.Pkcs12Pfx;
  try {
    pkcs12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(forge.util.createBuffer(p12.toString('binary'))), password);
  } catch {
    throw new Error('No se pudo abrir el certificado: archivo .p12 inválido o contraseña incorrecta');
  }
  const bags = (type: string | undefined): forge.pkcs12.Bag[] => (type ? pkcs12.getBags({ bagType: type })[type] ?? [] : []);
  const keys = [...bags(forge.pki.oids.pkcs8ShroudedKeyBag), ...bags(forge.pki.oids.keyBag)]
    .map((b) => b.key).filter((k): k is forge.pki.rsa.PrivateKey => Boolean(k));
  const certs = bags(forge.pki.oids.certBag).map((b) => b.cert).filter((c): c is forge.pki.Certificate => Boolean(c));
  for (const key of keys) {
    const cert = certs.find((c) => (c.publicKey as forge.pki.rsa.PublicKey).n.equals(key.n));
    if (!cert) continue;
    const der = forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes();
    return {
      privateKeyPem: forge.pki.privateKeyToPem(key), certDerBase64: b64(der), subject: dn(cert.subject.attributes), issuerName: dn(cert.issuer.attributes),
      serialNumber: BigInt(`0x${cert.serialNumber}`).toString(10), validFrom: cert.validity.notBefore, validTo: cert.validity.notAfter,
      modulusBase64: bigIntToBase64(key.n), exponentBase64: bigIntToBase64(key.e),
    };
  }
  throw new Error('El archivo .p12 no contiene una clave privada con su certificado');
}

/** Signs a canonical XML document whose root element has id="comprobante". Returns the signed XML (with declaration). */
export function signXades(xml: string, cert: Certificate, opts: { signingTime?: Date } = {}): string {
  if (!/^<\w+ id="comprobante"/.test(xml)) throw new Error('El documento debe tener el atributo id="comprobante" en la raíz');
  const n = String(randomInt(100000, 999999));
  const sigId = `Signature${n}`;
  const spId = `${sigId}-SignedProperties${n}`;
  const certId = `Certificate${n}`;
  const refId = `Reference-ID-${n}`;
  const spRefId = `SignedPropertiesID${n}`;
  // Ecuador time (UTC-5, no daylight saving)
  const time = new Date((opts.signingTime ?? new Date()).getTime() - 5 * 3600_000).toISOString().replace(/\.\d{3}Z$/, '-05:00');

  const docDigest = sha1b64(xml);
  const certDigest = sha1b64(Buffer.from(cert.certDerBase64, 'base64'));

  const signedPropsBody = `<etsi:SignedSignatureProperties><etsi:SigningTime>${time}</etsi:SigningTime><etsi:SigningCertificate><etsi:Cert><etsi:CertDigest>`
    + `<ds:DigestMethod Algorithm="${DS}sha1"></ds:DigestMethod><ds:DigestValue>${certDigest}</ds:DigestValue></etsi:CertDigest><etsi:IssuerSerial>`
    + `<ds:X509IssuerName>${escapeText(cert.issuerName)}</ds:X509IssuerName><ds:X509SerialNumber>${cert.serialNumber}</ds:X509SerialNumber></etsi:IssuerSerial></etsi:Cert>`
    + `</etsi:SigningCertificate></etsi:SignedSignatureProperties><etsi:SignedDataObjectProperties><etsi:DataObjectFormat ObjectReference="#${refId}">`
    + `<etsi:Description>contenido comprobante</etsi:Description><etsi:MimeType>text/xml</etsi:MimeType></etsi:DataObjectFormat></etsi:SignedDataObjectProperties>`;
  const signedProps = (ns: string) => `<etsi:SignedProperties${ns} Id="${spId}">${signedPropsBody}</etsi:SignedProperties>`;

  const keyInfoBody = `<ds:X509Data><ds:X509Certificate>${cert.certDerBase64}</ds:X509Certificate></ds:X509Data><ds:KeyValue><ds:RSAKeyValue>`
    + `<ds:Modulus>${cert.modulusBase64}</ds:Modulus><ds:Exponent>${cert.exponentBase64}</ds:Exponent></ds:RSAKeyValue></ds:KeyValue>`;
  const keyInfo = (ns: string) => `<ds:KeyInfo${ns} Id="${certId}">${keyInfoBody}</ds:KeyInfo>`;

  const signedInfoBody = `<ds:CanonicalizationMethod Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"></ds:CanonicalizationMethod>`
    + `<ds:SignatureMethod Algorithm="${DS}rsa-sha1"></ds:SignatureMethod>`
    + `<ds:Reference Id="${spRefId}" Type="http://uri.etsi.org/01903#SignedProperties" URI="#${spId}"><ds:DigestMethod Algorithm="${DS}sha1"></ds:DigestMethod>`
    + `<ds:DigestValue>${sha1b64(signedProps(` ${NS}`))}</ds:DigestValue></ds:Reference>`
    + `<ds:Reference URI="#${certId}"><ds:DigestMethod Algorithm="${DS}sha1"></ds:DigestMethod><ds:DigestValue>${sha1b64(keyInfo(` ${NS}`))}</ds:DigestValue></ds:Reference>`
    + `<ds:Reference Id="${refId}" URI="#comprobante"><ds:Transforms><ds:Transform Algorithm="${DS}enveloped-signature"></ds:Transform></ds:Transforms>`
    + `<ds:DigestMethod Algorithm="${DS}sha1"></ds:DigestMethod><ds:DigestValue>${docDigest}</ds:DigestValue></ds:Reference>`;
  const signedInfo = (ns: string) => `<ds:SignedInfo${ns} Id="Signature-SignedInfo${n}">${signedInfoBody}</ds:SignedInfo>`;

  const signatureValue = createSign('RSA-SHA1').update(signedInfo(` ${NS}`)).sign(cert.privateKeyPem, 'base64');

  const signature = `<ds:Signature ${NS} Id="${sigId}">${signedInfo('')}<ds:SignatureValue Id="SignatureValue${n}">${signatureValue}</ds:SignatureValue>`
    + `${keyInfo('')}<ds:Object Id="${sigId}-Object${n}"><etsi:QualifyingProperties Target="#${sigId}">${signedProps('')}</etsi:QualifyingProperties></ds:Object></ds:Signature>`;

  const close = xml.lastIndexOf('</');
  return `<?xml version="1.0" encoding="UTF-8"?>${xml.slice(0, close)}${signature}${xml.slice(close)}`;
}

const escapeText = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
