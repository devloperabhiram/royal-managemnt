import crypto from 'node:crypto';
import zlib from 'node:zlib';
import forge from 'node-forge';
import { db } from '../db/client.ts';
import { loadUidaiCertificates } from './verificationEngine.ts';

// ============================================================================
// STANDARD CRC32 + PKWARE ZIPCRYPTO DECRYPTOR (UIDAI OFFLINE e-KYC .ZIP)
// ============================================================================
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32Update(crc: number, byte: number): number {
  return ((crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff]) >>> 0;
}

function computeCrc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = crc32Update(crc, buf[i]);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function decryptZipCrypto(encrypted: Buffer, password: string): Buffer {
  if (encrypted.length < 12) {
    throw new Error('Encrypted ZIP entry is truncated.');
  }
  let k0 = 0x12345678;
  let k1 = 0x23456789;
  let k2 = 0x34567890;

  const updateKeys = (b: number) => {
    k0 = crc32Update(k0, b);
    k1 = (k1 + (k0 & 0xff)) >>> 0;
    k1 = (Math.imul(k1, 134775813) + 1) >>> 0;
    k2 = crc32Update(k2, k1 >>> 24);
  };

  const nextKeyByte = (): number => {
    const temp = (k2 | 2) & 0xffff;
    return ((temp * (temp ^ 1)) >>> 8) & 0xff;
  };

  const pwdBytes = Buffer.from(password, 'utf8');
  for (let i = 0; i < pwdBytes.length; i++) {
    updateKeys(pwdBytes[i]);
  }

  for (let i = 0; i < 12; i++) {
    const plain = encrypted[i] ^ nextKeyByte();
    updateKeys(plain);
  }

  const out = Buffer.alloc(encrypted.length - 12);
  for (let i = 12; i < encrypted.length; i++) {
    const plain = encrypted[i] ^ nextKeyByte();
    updateKeys(plain);
    out[i - 12] = plain;
  }
  return out;
}

export function extractXmlFromUidaiZip(zipBuf: Buffer, shareCode: string): string {
  if (!zipBuf || zipBuf.length < 22) {
    throw new Error('Invalid ZIP file.');
  }
  if (zipBuf.length > 5 * 1024 * 1024) {
    throw new Error('Offline e-KYC ZIP file exceeds 5 MB limit.');
  }

  // Locate End of Central Directory (EOCD: 0x06054b50) — works cleanly even for Java bit-3 Data Descriptors
  let eocdOffset = -1;
  const searchStart = Math.max(0, zipBuf.length - 65557);
  for (let i = zipBuf.length - 22; i >= searchStart; i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid ZIP structure (missing central directory).');
  }

  const totalEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);
  let ptr = cdOffset;

  for (let idx = 0; idx < totalEntries && ptr + 46 <= eocdOffset; idx++) {
    if (zipBuf.readUInt32LE(ptr) !== 0x02014b50) break;
    const flags = zipBuf.readUInt16LE(ptr + 8);
    const method = zipBuf.readUInt16LE(ptr + 10);
    const expectedCrc = zipBuf.readUInt32LE(ptr + 16);
    const compSize = zipBuf.readUInt32LE(ptr + 20);
    const nameLen = zipBuf.readUInt16LE(ptr + 28);
    const extraLen = zipBuf.readUInt16LE(ptr + 30);
    const commentLen = zipBuf.readUInt16LE(ptr + 32);
    const localHeaderOffset = zipBuf.readUInt32LE(ptr + 42);
    const fileName = zipBuf.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8');
    ptr += 46 + nameLen + extraLen + commentLen;

    if (!fileName.toLowerCase().endsWith('.xml')) continue;
    if (localHeaderOffset + 30 > zipBuf.length || zipBuf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error('Corrupted ZIP entry header.');
    }

    const lNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
    const lExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
    const rawEntry = zipBuf.subarray(dataStart, dataStart + compSize);
    const isEncrypted = (flags & 0x01) !== 0;

    if (isEncrypted && !shareCode.trim()) {
      throw new Error('4-digit Share Code is required to unlock this Offline e-KYC ZIP.');
    }

    let compressed = rawEntry;
    if (isEncrypted) {
      compressed = decryptZipCrypto(rawEntry, shareCode.trim());
    }

    let plainBytes: Buffer;
    try {
      if (method === 0) {
        plainBytes = compressed;
      } else if (method === 8) {
        plainBytes = zlib.inflateRawSync(compressed);
      } else {
        throw new Error(`Unsupported ZIP compression method (${method}).`);
      }
    } catch {
      throw new Error('Invalid Share Code or corrupted Offline e-KYC ZIP file.');
    }

    if (expectedCrc !== 0 && computeCrc32(plainBytes) !== expectedCrc) {
      throw new Error('Invalid Share Code (checksum mismatch while unlocking Offline e-KYC ZIP).');
    }

    return plainBytes.toString('utf8');
  }

  throw new Error('No Aadhaar e-KYC XML file found inside the uploaded ZIP.');
}

// ============================================================================
// XXE-SAFE UIDAI / DIGILOCKER e-AADHAAR XML PARSER & SIGNATURE CHECKER
// ============================================================================
export interface ParsedAadhaarXmlData {
  sourceKind: 'digilocker_eaadhaar' | 'uidai_offline_xml';
  referenceId: string;
  last4Digits: string;
  name: string;
  dob: string;
  gender: string;
  careOf: string;
  house: string;
  street: string;
  landmark: string;
  location: string;
  vtc: string;
  postOffice: string;
  subDistrict: string;
  district: string;
  state: string;
  pincode: string;
  fullAddress: string;
  cryptographicallyVerified: boolean;
  certificateConfigured: boolean;
}

function unescapeXml(v: string): string {
  return v
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .trim();
}

function readTagAttr(tagXml: string, attr: string): string {
  const m = new RegExp(`\\b${attr}\\s*=\\s*(['"])(.*?)\\1`, 'i').exec(tagXml);
  return m ? unescapeXml(m[2]) : '';
}

function extractTag(xml: string, tagName: string): string {
  const m = new RegExp(`<${tagName}\\b[^>]*>`, 'i').exec(xml);
  return m ? m[0] : '';
}

function extractTagText(xml: string, tagName: string): string {
  const m = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)</${tagName}>`, 'i').exec(xml);
  return m ? m[1].replace(/\s+/g, '') : '';
}

export function parseAndVerifyAadhaarXml(xmlText: string): ParsedAadhaarXmlData {
  const xml = (xmlText || '').trim();
  if (!xml) throw new Error('Empty Aadhaar XML document.');
  if (xml.length > 2 * 1024 * 1024) throw new Error('Aadhaar XML exceeds maximum allowed size.');
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) {
    throw new Error('Rejected unsafe XML payload (DOCTYPE/ENTITY declarations not allowed).');
  }

  const isDigiLocker = /<KycRes\b|<Certificate\b/i.test(xml);
  const isOfflineXml = /<OfflinePaperlessKyc\b/i.test(xml);
  if (!isDigiLocker && !isOfflineXml && !/<UidData\b/i.test(xml)) {
    throw new Error('Invalid e-Aadhaar XML structure.');
  }

  const rootTag = extractTag(xml, 'OfflinePaperlessKyc');
  const uidDataTag = extractTag(xml, 'UidData');
  const poiTag = extractTag(xml, 'Poi');
  const poaTag = extractTag(xml, 'Poa');

  const rawRefId = readTagAttr(rootTag, 'referenceId') || readTagAttr(uidDataTag, 'uid');
  const digitsOnly = rawRefId.replace(/\D/g, '');
  const last4Digits = isOfflineXml && digitsOnly.length >= 4 ? digitsOnly.slice(0, 4) : digitsOnly.slice(-4) || '0000';

  const name = readTagAttr(poiTag, 'name');
  const dob = readTagAttr(poiTag, 'dob');
  const gender = readTagAttr(poiTag, 'gender');
  if (!name || !dob) {
    throw new Error('Incomplete Aadhaar XML: missing resident name or date of birth.');
  }

  const careOf = readTagAttr(poaTag, 'co');
  const house = readTagAttr(poaTag, 'house');
  const street = readTagAttr(poaTag, 'street');
  const landmark = readTagAttr(poaTag, 'lm');
  const location = readTagAttr(poaTag, 'loc');
  const vtc = readTagAttr(poaTag, 'vtc');
  const postOffice = readTagAttr(poaTag, 'po');
  const subDistrict = readTagAttr(poaTag, 'subdist');
  const district = readTagAttr(poaTag, 'dist');
  const state = readTagAttr(poaTag, 'state');
  const pincode = readTagAttr(poaTag, 'pc');

  const fullAddress = [careOf, house, street, landmark, location, vtc, postOffice, subDistrict, district, state, pincode]
    .filter(Boolean)
    .join(', ');

  // Optional XMLDSig RSA verification against pinned UIDAI certificates
  const certs = loadUidaiCertificates();
  const certificateConfigured = certs.length > 0;
  let cryptographicallyVerified = false;

  if (certificateConfigured) {
    const sigValB64 = extractTagText(xml, 'SignatureValue');
    const signedInfoMatch = /<SignedInfo\b[^>]*>[\s\S]*?<\/SignedInfo>/i.exec(xml);
    if (sigValB64 && signedInfoMatch) {
      const sigBuf = Buffer.from(sigValB64, 'base64');
      const signedInfoCanonical = signedInfoMatch[0].includes('xmlns=')
        ? signedInfoMatch[0]
        : signedInfoMatch[0].replace(/^<SignedInfo/i, '<SignedInfo xmlns="http://www.w3.org/2000/09/xmldsig#"');

      for (const cert of certs) {
        for (const alg of ['RSA-SHA256', 'RSA-SHA1'] as const) {
          for (const candidate of [signedInfoMatch[0], signedInfoCanonical]) {
            try {
              const v = crypto.createVerify(alg);
              v.update(candidate, 'utf8');
              v.end();
              if (v.verify(cert.publicKey, sigBuf)) {
                cryptographicallyVerified = true;
                break;
              }
            } catch {
              // Try next cert/algorithm
            }
          }
          if (cryptographicallyVerified) break;
        }
        if (cryptographicallyVerified) break;
      }
    }
  }

  return {
    sourceKind: isDigiLocker ? 'digilocker_eaadhaar' : 'uidai_offline_xml',
    referenceId: rawRefId || `XXXX-XXXX-${last4Digits}`,
    last4Digits,
    name,
    dob,
    gender,
    careOf,
    house,
    street,
    landmark,
    location,
    vtc,
    postOffice,
    subDistrict,
    district,
    state,
    pincode,
    fullAddress,
    cryptographicallyVerified,
    certificateConfigured,
  };
}

// ============================================================================
// DIRECT OFFICIAL DIGILOCKER (partners.digilocker.gov.in) OAUTH 2.0 + PKCE
// ============================================================================
let dlFetchImpl: typeof fetch = fetch;
export function setDigiLockerFetchForTesting(fn: typeof fetch | null) {
  dlFetchImpl = fn ?? fetch;
}

export function getDigiLockerConfig(originUrl?: string) {
  const clientId = (process.env.DIGILOCKER_CLIENT_ID || '').trim();
  const clientSecret = (process.env.DIGILOCKER_CLIENT_SECRET || '').trim();
  const baseUrl = (process.env.DIGILOCKER_BASE_URL || 'https://digilocker.meripehchaan.gov.in').trim().replace(/\/+$/, '');
  const redirectUri = (
    process.env.DIGILOCKER_REDIRECT_URI ||
    (originUrl ? `${originUrl.replace(/\/+$/, '')}/api/verify/digilocker/callback` : `${(process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '')}/api/verify/digilocker/callback`)
  ).trim();

  return {
    configured: Boolean(clientId),
    clientId,
    clientSecret,
    baseUrl,
    redirectUri,
  };
}

export function createDigiLockerAuthSession(params: {
  hotelId: string | null;
  userId: number;
  enteredName: string;
  originUrl?: string;
}): { configured: boolean; authUrl?: string; state?: string; error?: string } {
  const cfg = getDigiLockerConfig(params.originUrl);
  if (!cfg.configured) {
    return {
      configured: false,
      error: 'Resident DigiLocker portal mode active (Zero-API).',
    };
  }

  const state = crypto.randomBytes(24).toString('base64url');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

  db.prepare(
    `INSERT INTO digilocker_sessions (state, hotel_id, user_id, entered_name, code_verifier, redirect_uri, status, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`
  ).run(state, params.hotelId, params.userId, params.enteredName.trim(), codeVerifier, cfg.redirectUri, expiresAt);

  const authParams = new URLSearchParams({
    response_type: 'code',
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });

  return {
    configured: true,
    state,
    authUrl: `${cfg.baseUrl}/public/oauth2/1/authorize?${authParams.toString()}`,
  };
}

export async function exchangeDigiLockerCodeForXml(params: {
  code: string;
  state: string;
}): Promise<{
  session: { state: string; hotel_id: string | null; user_id: number; entered_name: string; code_verifier: string; redirect_uri: string; expires_at: string };
  parsedXml: ParsedAadhaarXmlData;
}> {
  const row = db.prepare('SELECT * FROM digilocker_sessions WHERE state = ?').get(params.state) as
    | {
        state: string;
        hotel_id: string | null;
        user_id: number;
        entered_name: string;
        code_verifier: string;
        redirect_uri: string;
        status: string;
        expires_at: string;
      }
    | undefined;

  if (!row) {
    throw new Error('Invalid or expired DigiLocker session state.');
  }
  if (new Date(row.expires_at).getTime() < Date.now()) {
    throw new Error('DigiLocker session expired. Please initiate verification again.');
  }

  const cfg = getDigiLockerConfig();
  if (!cfg.configured) {
    throw new Error('DigiLocker partner credentials are not configured.');
  }

  const body = new URLSearchParams({
    code: params.code,
    grant_type: 'authorization_code',
    client_id: cfg.clientId,
    redirect_uri: row.redirect_uri,
    code_verifier: row.code_verifier,
  });
  if (cfg.clientSecret) {
    body.set('client_secret', cfg.clientSecret);
  }

  const tokenResp = await dlFetchImpl(`${cfg.baseUrl}/public/oauth2/2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    signal: AbortSignal.timeout(12000),
  });
  const tokenJson = (await tokenResp.json().catch(() => ({}))) as { access_token?: string; error_description?: string; error?: string };
  if (!tokenResp.ok || !tokenJson.access_token) {
    throw new Error(tokenJson.error_description || tokenJson.error || 'Failed to exchange DigiLocker authorization code.');
  }

  const xmlResp = await dlFetchImpl(`${cfg.baseUrl}/public/oauth2/3/xml/eaadhaar`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${tokenJson.access_token}` },
    signal: AbortSignal.timeout(12000),
  });
  const xmlBody = await xmlResp.text();
  if (!xmlResp.ok || !xmlBody) {
    throw new Error('Unable to fetch signed e-Aadhaar XML from DigiLocker.');
  }

  const parsedXml = parseAndVerifyAadhaarXml(xmlBody);
  return { session: row, parsedXml };
}

// ============================================================================
// UIDAI e-AADHAAR PDF DIGITAL SIGNATURE (/ByteRange + PKCS#7) & TEXT VERIFIER
// ============================================================================
export interface PdfSignatureVerificationResult {
  hasSignature: boolean;
  signatureValid: boolean;
  signerSubject: string;
  signerIssuer: string;
  error?: string;
}

function sliceExactDerSequence(padded: Buffer): Buffer {
  if (padded.length < 4 || padded[0] !== 0x30) {
    throw new Error('Malformed PKCS#7 DER signature payload.');
  }
  const lenByte = padded[1];
  let headerLen = 2;
  let contentLen = 0;
  if ((lenByte & 0x80) === 0) {
    contentLen = lenByte;
  } else {
    const numBytes = lenByte & 0x7f;
    if (numBytes === 0 || numBytes > 4 || padded.length < 2 + numBytes) {
      throw new Error('Malformed PKCS#7 DER length.');
    }
    headerLen = 2 + numBytes;
    for (let i = 0; i < numBytes; i++) {
      contentLen = (contentLen << 8) | padded[2 + i];
    }
  }
  const totalLen = headerLen + contentLen;
  if (totalLen <= headerLen || totalLen > padded.length) {
    throw new Error('Truncated PKCS#7 DER signature block.');
  }
  return padded.subarray(0, totalLen);
}

const HASH_OID_MAP: Record<string, string> = {
  '1.3.14.3.2.26': 'sha1',
  '2.16.840.1.101.3.4.2.1': 'sha256',
  '2.16.840.1.101.3.4.2.2': 'sha384',
  '2.16.840.1.101.3.4.2.3': 'sha512',
};

export function verifyPdfDigitalSignature(pdfBuf: Buffer): PdfSignatureVerificationResult {
  if (!pdfBuf || pdfBuf.length < 64 || !pdfBuf.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
    throw new Error('Invalid PDF file header.');
  }
  if (pdfBuf.length > 3.5 * 1024 * 1024) {
    throw new Error('PDF file exceeds 3.5 MB limit.');
  }

  const latin = pdfBuf.toString('latin1');
  const byteRangeMatches = [...latin.matchAll(/\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g)];
  if (byteRangeMatches.length === 0) {
    return { hasSignature: false, signatureValid: false, signerSubject: '', signerIssuer: '' };
  }

  const lastBr = byteRangeMatches[byteRangeMatches.length - 1];
  const b1 = Number(lastBr[1]);
  const l1 = Number(lastBr[2]);
  const b2 = Number(lastBr[3]);
  const l2 = Number(lastBr[4]);

  if (b1 !== 0 || l1 <= 0 || l2 <= 0 || b1 + l1 >= b2 || b2 + l2 > pdfBuf.length) {
    return {
      hasSignature: true,
      signatureValid: false,
      signerSubject: '',
      signerIssuer: '',
      error: 'Tampered e-Aadhaar PDF: invalid ByteRange signature span.',
    };
  }

  const gapStr = latin.slice(b1 + l1, b2);
  const hexMatch = /<([0-9a-fA-F\s]+)>/.exec(gapStr);
  if (!hexMatch) {
    return {
      hasSignature: true,
      signatureValid: false,
      signerSubject: '',
      signerIssuer: '',
      error: 'Tampered e-Aadhaar PDF: missing PKCS#7 signature contents.',
    };
  }

  try {
    const rawHex = hexMatch[1].replace(/\s+/g, '');
    const rawSigBuf = Buffer.from(rawHex, 'hex');
    const derBuf = sliceExactDerSequence(rawSigBuf);
    const asn1 = forge.asn1.fromDer(forge.util.createBuffer(derBuf.toString('binary')));
    const p7 = forge.pkcs7.messageFromAsn1(asn1) as unknown as {
      certificates?: forge.pki.Certificate[];
      rawCapture?: {
        digestAlgorithm?: string;
        authenticatedAttributes?: forge.asn1.Asn1[];
        signature?: string;
      };
    };

    const certs = p7.certificates || [];
    const cap = p7.rawCapture;
    if (certs.length === 0 || !cap?.signature) {
      return {
        hasSignature: true,
        signatureValid: false,
        signerSubject: '',
        signerIssuer: '',
        error: 'Invalid e-Aadhaar PDF: signer certificate or signature missing.',
      };
    }

    const digestOid = cap.digestAlgorithm ? forge.asn1.derToOid(cap.digestAlgorithm) : '2.16.840.1.101.3.4.2.1';
    const hashAlg = HASH_OID_MAP[digestOid] || 'sha256';
    const signedBytes = Buffer.concat([pdfBuf.subarray(b1, b1 + l1), pdfBuf.subarray(b2, b2 + l2)]);
    const computedDigest = crypto.createHash(hashAlg).update(signedBytes).digest();

    const attrs = cap.authenticatedAttributes || [];
    let digestVerified = false;
    let rsaVerified = false;

    const sigBytes = Buffer.from(cap.signature, 'binary');
    const sigAlg = hashAlg === 'sha1' ? 'RSA-SHA1' : hashAlg === 'sha384' ? 'RSA-SHA384' : hashAlg === 'sha512' ? 'RSA-SHA512' : 'RSA-SHA256';
    const dataToVerify = (() => {
      if (attrs.length > 0) {
        const setAsn1 = forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SET, true, attrs);
        return Buffer.from(forge.asn1.toDer(setAsn1).getBytes(), 'binary');
      }
      return signedBytes;
    })();

    if (attrs.length > 0) {
      let embeddedDigest: Buffer | null = null;
      for (const attr of attrs) {
        if (Array.isArray(attr.value) && attr.value.length >= 2) {
          const oid = forge.asn1.derToOid(String(attr.value[0].value));
          if (oid === '1.2.840.113549.1.9.4') {
            const setNode = attr.value[1];
            const octetNode = Array.isArray(setNode.value) ? setNode.value[0] : null;
            if (octetNode && typeof octetNode.value === 'string') {
              embeddedDigest = Buffer.from(octetNode.value, 'binary');
            }
          }
        }
      }
      if (!embeddedDigest || embeddedDigest.length !== computedDigest.length || !crypto.timingSafeEqual(embeddedDigest, computedDigest)) {
        const fallbackCert = new crypto.X509Certificate(forge.pki.certificateToPem(certs[certs.length - 1]));
        return {
          hasSignature: true,
          signatureValid: false,
          signerSubject: fallbackCert.subject,
          signerIssuer: fallbackCert.issuer,
          error: 'Tampered e-Aadhaar PDF detected: document bytes were altered after digital signing.',
        };
      }
      digestVerified = true;
    } else {
      digestVerified = true;
    }

    // Try every certificate in the PKCS#7 chain so both [Leaf, CA] and [CA, Leaf] ordering verify reliably
    let matchedX509: crypto.X509Certificate | null = null;
    for (const candidateCert of certs) {
      try {
        const candidateX509 = new crypto.X509Certificate(forge.pki.certificateToPem(candidateCert));
        if (crypto.createVerify(sigAlg).update(dataToVerify).verify(candidateX509.publicKey, sigBytes)) {
          rsaVerified = true;
          matchedX509 = candidateX509;
          break;
        }
      } catch {
        // Try next cert in chain
      }
    }

    const x509 = matchedX509 || new crypto.X509Certificate(forge.pki.certificateToPem(certs[certs.length - 1]));

    if (!digestVerified || !rsaVerified) {
      return {
        hasSignature: true,
        signatureValid: false,
        signerSubject: x509.subject,
        signerIssuer: x509.issuer,
        error: 'Tampered e-Aadhaar PDF detected: cryptographic PDF signature verification failed.',
      };
    }

    // Reject arbitrary self-signed PDFs: must chain to loaded UIDAI certs or bear official UIDAI/DigiLocker/CCA signer identity
    const uidaiCerts = loadUidaiCertificates();
    const chainMatchesUidai = uidaiCerts.some(pinned =>
      certs.some(c => {
        try {
          const cx = new crypto.X509Certificate(forge.pki.certificateToPem(c));
          return cx.verify(pinned.publicKey);
        } catch {
          return false;
        }
      })
    );
    const allChainText = certs
      .map(c => {
        try {
          const cx = new crypto.X509Certificate(forge.pki.certificateToPem(c));
          return `${cx.subject}\n${cx.issuer}`;
        } catch {
          return '';
        }
      })
      .join('\n');
    const hasTrustedIndianGovSigner =
      /Unique Identification Authority|UIDAI|DigiLocker|National e-Governance|NeGD|\(n\)Code|eMudhra|CCA India/i.test(allChainText);

    if (!chainMatchesUidai && !hasTrustedIndianGovSigner) {
      return {
        hasSignature: true,
        signatureValid: false,
        signerSubject: x509.subject,
        signerIssuer: x509.issuer,
        error: 'Untrusted e-Aadhaar PDF: digital signature was not issued by UIDAI / DigiLocker.',
      };
    }

    return {
      hasSignature: true,
      signatureValid: true,
      signerSubject: x509.subject,
      signerIssuer: x509.issuer,
    };
  } catch {
    return {
      hasSignature: true,
      signatureValid: false,
      signerSubject: '',
      signerIssuer: '',
      error: 'Tampered or corrupted e-Aadhaar PDF digital signature.',
    };
  }
}

export function parseUidaiPdfText(rawText: string): {
  name: string;
  dob: string;
  gender: string;
  last4Digits: string;
  pincode: string;
  address: string;
} {
  const txt = (rawText || '').replace(/\s+/g, ' ').trim();
  const dobMatch = /(?:DOB|Date of Birth|Birth Year|YOB)\s*[:/\-]?\s*(\d{2}[/-]\d{2}[/-]\d{4}|\d{4}-\d{2}-\d{2})/i.exec(txt);
  const genderMatch = /\b(Male|Female|Transgender|MALE|FEMALE|TRANSGENDER)\b/.exec(txt);
  const aadhaarMatch = /\b(?:\d{4}|X{4})\s+(?:\d{4}|X{4})\s+(\d{4})\b/i.exec(txt);
  const pinMatch = /\b([1-9][0-9]{5})\b/.exec(txt);
  const nameMatch =
    /(?:To\s+(?:Enrolment\s+No\.?\s*[:\-]?\s*[\d/]+\s+)?|Name\s*:\s*)([A-Za-z][A-Za-z.\s]{2,60}?)(?=\s+(?:S\/O|D\/O|W\/O|C\/O|DOB|MALE|FEMALE|Address))/i.exec(txt);
  const addrMatch = /(?:Address\s*:\s*|C\/O\s*|S\/O\s*|D\/O\s*|W\/O\s*)([\s\S]{10,220}?\b[1-9][0-9]{5}\b)/i.exec(txt);

  return {
    name: nameMatch ? nameMatch[1].trim() : '',
    dob: dobMatch ? dobMatch[1].trim() : '',
    gender: genderMatch ? genderMatch[1].charAt(0).toUpperCase() : '',
    last4Digits: aadhaarMatch ? aadhaarMatch[1] : '0000',
    pincode: pinMatch ? pinMatch[1] : '',
    address: addrMatch ? addrMatch[1].trim() : txt.slice(0, 260),
  };
}
