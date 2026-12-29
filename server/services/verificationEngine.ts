import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// ============================================================================
// UIDAI VERHOEFF CHECKSUM TABLES (12-digit Aadhaar Validation)
// ============================================================================
const VERHOEFF_D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];

const VERHOEFF_P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

export function normalizeIdNumber(idType: string, raw: string): string {
  const cleaned = raw.trim().toUpperCase();
  if (idType === 'Aadhaar Card') {
    return cleaned.replace(/[\s-]+/g, '');
  }
  return cleaned.replace(/\s+/g, '');
}

export function validateAadhaarVerhoeff(raw: string): boolean {
  const num = raw.replace(/[\s-]+/g, '');
  if (!/^[2-9]\d{11}$/.test(num)) return false;
  let c = 0;
  const reversed = num.split('').reverse().map(Number);
  for (let i = 0; i < reversed.length; i++) {
    c = VERHOEFF_D[c][VERHOEFF_P[i % 8][reversed[i]]];
  }
  return c === 0;
}

const INDIAN_RTO_STATE_CODES = new Set([
  'AN', 'AP', 'AR', 'AS', 'BR', 'CG', 'CH', 'DD', 'DL', 'DN', 'GA', 'GJ', 'HP', 'HR',
  'JH', 'JK', 'KA', 'KL', 'LA', 'LD', 'MH', 'ML', 'MN', 'MP', 'MZ', 'NL', 'OD', 'OR',
  'PB', 'PY', 'RJ', 'SK', 'TN', 'TR', 'TS', 'UA', 'UK', 'UP', 'WB',
]);

export function validateGovtIdFormat(idType: string, idNumber: string): { valid: boolean; normalized: string; error?: string } {
  const normalized = normalizeIdNumber(idType, idNumber);
  if (!normalized) {
    return { valid: false, normalized, error: 'ID number is required.' };
  }

  if (idType === 'Aadhaar Card') {
    if (!/^[2-9]\d{11}$/.test(normalized)) {
      return { valid: false, normalized, error: 'Invalid Aadhaar number: must be 12 digits and cannot start with 0 or 1.' };
    }
    if (!validateAadhaarVerhoeff(normalized)) {
      return { valid: false, normalized, error: 'Invalid Aadhaar number (failed UIDAI Verhoeff checksum — does not exist).' };
    }
    return { valid: true, normalized };
  }

  if (idType === 'Passport') {
    const m = /^([A-PR-WYZ])(\d{7})$/.exec(normalized);
    if (!m || /^(\d)\1{6}$/.test(m[2]) || m[2] === '0000000') {
      return { valid: false, normalized, error: 'Invalid Indian Passport format (expected 1 valid letter + 7 digits, e.g. Z1234567).' };
    }
    return { valid: true, normalized };
  }

  if (idType === 'Driving License') {
    const compact = normalized.replace(/[-/]/g, '');
    const m = /^([A-Z]{2})(\d{2})((?:19|20)\d{2})(\d{6,7})$/.exec(compact);
    const yr = m ? Number(m[3]) : 0;
    const maxYr = new Date().getUTCFullYear();
    if (!m || !INDIAN_RTO_STATE_CODES.has(m[1]) || yr < 1950 || yr > maxYr || /^0+$/.test(m[4])) {
      return {
        valid: false,
        normalized,
        error: 'Invalid Indian Driving Licence format (expected valid State code + RTO + Year + 6/7 digits, e.g. MH1420180012345).',
      };
    }
    return { valid: true, normalized: compact };
  }

  if (idType === 'Voter ID (EPIC)') {
    const m = /^([A-Z]{3})(\d{7})$/.exec(normalized);
    if (!m || m[2] === '0000000' || /^(\d)\1{6}$/.test(m[2])) {
      return { valid: false, normalized, error: 'Invalid Voter ID (EPIC) format (expected 3 letters + 7 digits, e.g. ABC1234567).' };
    }
    return { valid: true, normalized };
  }

  return { valid: false, normalized, error: `Unsupported ID proof type: ${idType}` };
}

// ============================================================================
// DATE OF BIRTH PARSING & STRICT 18+ CHECK
// ============================================================================
export function parseDobAndCalculateAge(rawDob: string): { valid: boolean; isoDob?: string; age?: number; error?: string } {
  const s = (rawDob || '').trim();
  if (!s) return { valid: false, error: 'Date of Birth is required to verify minimum age (18+).' };

  let year = 0;
  let month = 0;
  let day = 0;

  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) {
    year = Number(m[1]);
    month = Number(m[2]);
    day = Number(m[3]);
  } else {
    m = /^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(s);
    if (m) {
      day = Number(m[1]);
      month = Number(m[2]);
      year = Number(m[3]);
    } else if (/^\d{4}$/.test(s)) {
      return { valid: false, error: 'Full Date of Birth (DD-MM-YYYY) is required for exact 18+ age verification.' };
    } else {
      return { valid: false, error: 'Invalid Date of Birth format. Use YYYY-MM-DD or DD-MM-YYYY.' };
    }
  }

  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1900) {
    return { valid: false, error: 'Invalid calendar Date of Birth.' };
  }

  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return { valid: false, error: 'Date of Birth is not a valid calendar date.' };
  }

  const now = new Date();
  if (dt.getTime() > now.getTime()) {
    return { valid: false, error: 'Date of Birth cannot be in the future.' };
  }

  let age = now.getUTCFullYear() - year;
  const currentMonth = now.getUTCMonth() + 1;
  const currentDay = now.getUTCDate();
  if (currentMonth < month || (currentMonth === month && currentDay < day)) {
    age -= 1;
  }

  const isoDob = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { valid: true, isoDob, age };
}

export function namesMatch(enteredName: string, officialName: string): boolean {
  const clean = (v: string) =>
    v
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const a = clean(enteredName);
  const b = clean(officialName);
  if (!a || !b) return false;
  if (a === b) return true;
  const tokensA = a.split(' ').filter(t => t.length > 1);
  const tokensB = b.split(' ').filter(t => t.length > 1);
  if (tokensA.length === 0 || tokensB.length === 0) return a === b;
  const allAInB = tokensA.every(t => tokensB.includes(t));
  const allBInA = tokensB.every(t => tokensA.includes(t));
  return allAInB || allBInA;
}

// ============================================================================
// UIDAI PUBLIC X.509 CERTIFICATES LOADER
// ============================================================================
export function loadUidaiCertificates(extraPemOrCerts?: string[]): crypto.X509Certificate[] {
  const certs: crypto.X509Certificate[] = [];

  const pushPemBlocks = (pemText: string) => {
    const normalized = pemText.replace(/\\n/g, '\n');
    const blocks = normalized.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g);
    if (blocks) {
      for (const blk of blocks) {
        try {
          certs.push(new crypto.X509Certificate(blk));
        } catch {
          // Ignore malformed certificate block
        }
      }
    }
  };

  if (process.env.UIDAI_PUBLIC_CERTS_PEM) {
    pushPemBlocks(process.env.UIDAI_PUBLIC_CERTS_PEM);
  }

  const certDir = path.resolve(process.cwd(), 'server', 'certs', 'uidai');
  if (fs.existsSync(certDir)) {
    for (const file of fs.readdirSync(certDir)) {
      const lower = file.toLowerCase();
      if (!lower.endsWith('.cer') && !lower.endsWith('.crt') && !lower.endsWith('.pem')) continue;
      try {
        const rawBuf = fs.readFileSync(path.join(certDir, file));
        const asText = rawBuf.toString('utf8');
        if (asText.includes('BEGIN CERTIFICATE')) {
          pushPemBlocks(asText);
        } else {
          certs.push(new crypto.X509Certificate(rawBuf));
        }
      } catch {
        // Ignore unreadable cert file
      }
    }
  }

  if (extraPemOrCerts) {
    for (const item of extraPemOrCerts) {
      pushPemBlocks(item);
    }
  }

  return certs;
}

// ============================================================================
// UIDAI SECURE QR DECODER & CRYPTOGRAPHIC SIGNATURE VERIFIER
// ============================================================================
export interface ParsedAadhaarQrData {
  format: 'secure_qr' | 'legacy_xml';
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
  signatureChecked: boolean;
}

function bigIntDecimalToBuffer(decimalStr: string): Buffer {
  const trimmed = decimalStr.trim();
  if (!/^\d{20,}$/.test(trimmed)) {
    throw new Error('Invalid Aadhaar Secure QR payload: expected numeric BigInt string.');
  }
  let hex = BigInt(trimmed).toString(16);
  if (hex.length % 2 !== 0) hex = '0' + hex;
  return Buffer.from(hex, 'hex');
}

function decodeXmlAttribute(xml: string, attr: string): string {
  const m = new RegExp(`\\b${attr}\\s*=\\s*["']([^"']*)["']`, 'i').exec(xml);
  return m ? m[1].trim() : '';
}

export function parseAndVerifyAadhaarQr(
  rawQrPayload: string,
  extraCertificatesPem?: string[]
): ParsedAadhaarQrData {
  const payload = rawQrPayload.trim();
  if (!payload) {
    throw new Error('QR payload is empty.');
  }

  // Legacy Aadhaar PrintLetterBarcodeData XML QR (unsigned older cards)
  if (payload.startsWith('<') && payload.includes('PrintLetterBarcodeData')) {
    const uid = decodeXmlAttribute(payload, 'uid');
    const name = decodeXmlAttribute(payload, 'name');
    const dob = decodeXmlAttribute(payload, 'dob') || decodeXmlAttribute(payload, 'yob');
    const gender = decodeXmlAttribute(payload, 'gender');
    const careOf = decodeXmlAttribute(payload, 'co');
    const house = decodeXmlAttribute(payload, 'house');
    const street = decodeXmlAttribute(payload, 'street');
    const landmark = decodeXmlAttribute(payload, 'lm');
    const location = decodeXmlAttribute(payload, 'loc');
    const vtc = decodeXmlAttribute(payload, 'vtc');
    const postOffice = decodeXmlAttribute(payload, 'po');
    const subDistrict = decodeXmlAttribute(payload, 'subdist');
    const district = decodeXmlAttribute(payload, 'dist');
    const state = decodeXmlAttribute(payload, 'state');
    const pincode = decodeXmlAttribute(payload, 'pc');
    const parts = [careOf, house, street, landmark, location, vtc, postOffice, subDistrict, district, state, pincode]
      .map(s => s.trim())
      .filter(Boolean);

    return {
      format: 'legacy_xml',
      referenceId: uid ? `XXXX-XXXX-${uid.slice(-4)}` : '',
      last4Digits: uid.slice(-4),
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
      fullAddress: parts.join(', '),
      cryptographicallyVerified: false,
      certificateConfigured: false,
      signatureChecked: false,
    };
  }

  // Official UIDAI Secure QR Code (Base-10 BigInt -> zlib -> 0xFF-delimited fields + 256-byte RSA-SHA256 sig)
  const compressedBytes = bigIntDecimalToBuffer(payload);
  let decompressed: Buffer;
  try {
    decompressed = zlib.inflateSync(compressedBytes);
  } catch {
    try {
      decompressed = zlib.inflateRawSync(compressedBytes);
    } catch {
      throw new Error('Failed to decompress Aadhaar Secure QR payload. Ensure this is a valid UIDAI Secure QR code.');
    }
  }

  if (decompressed.length <= 260) {
    throw new Error('Corrupted or truncated Aadhaar Secure QR payload.');
  }

  const signature = decompressed.subarray(decompressed.length - 256);
  const signedPayload = decompressed.subarray(0, decompressed.length - 256);

  // Extract 0xFF (255) delimited fields from start of signedPayload
  const textFields: string[] = [];
  let cursor = 0;
  const maxTextFields = 20;
  while (cursor < signedPayload.length && textFields.length < maxTextFields) {
    const nextDelim = signedPayload.indexOf(0xff, cursor);
    if (nextDelim === -1) break;
    textFields.push(signedPayload.subarray(cursor, nextDelim).toString('latin1').trim());
    cursor = nextDelim + 1;
    // After 16 or 17 fields (depending on V2/V3 version prefix), binary JP2 photo starts
    const hasVersionPrefix = textFields.length > 0 && /^V\d+$/i.test(textFields[0]);
    const expectedCount = hasVersionPrefix ? 17 : 16;
    if (textFields.length === expectedCount) break;
  }

  const hasVersionPrefix = textFields.length > 0 && /^V\d+$/i.test(textFields[0]);
  const offset = hasVersionPrefix ? 1 : 0;

  if (textFields.length < offset + 16) {
    throw new Error('Invalid Aadhaar Secure QR structure: incomplete demographic fields.');
  }

  const referenceId = textFields[offset + 1] || '';
  const name = textFields[offset + 2] || '';
  const dob = textFields[offset + 3] || '';
  const gender = textFields[offset + 4] || '';
  const careOf = textFields[offset + 5] || '';
  const district = textFields[offset + 6] || '';
  const landmark = textFields[offset + 7] || '';
  const house = textFields[offset + 8] || '';
  const location = textFields[offset + 9] || '';
  const pincode = textFields[offset + 10] || '';
  const postOffice = textFields[offset + 11] || '';
  const state = textFields[offset + 12] || '';
  const street = textFields[offset + 13] || '';
  const subDistrict = textFields[offset + 14] || '';
  const vtc = textFields[offset + 15] || '';

  const addressParts = [careOf, house, street, landmark, location, vtc, postOffice, subDistrict, district, state, pincode]
    .map(s => s.trim())
    .filter(Boolean);

  const certs = loadUidaiCertificates(extraCertificatesPem);
  const certificateConfigured = certs.length > 0;
  let cryptographicallyVerified = false;

  if (certificateConfigured) {
    for (const cert of certs) {
      try {
        const verifier = crypto.createVerify('RSA-SHA256');
        verifier.update(signedPayload);
        verifier.end();
        if (verifier.verify(cert.publicKey, signature)) {
          cryptographicallyVerified = true;
          break;
        }
      } catch {
        // Try next rotated certificate
      }
    }
  }

  return {
    format: 'secure_qr',
    referenceId,
    last4Digits: referenceId.slice(0, 4),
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
    fullAddress: addressParts.join(', '),
    cryptographicallyVerified,
    certificateConfigured,
    signatureChecked: certificateConfigured,
  };
}

// ============================================================================
// OFFICIAL INDIA POST PINCODE LOOKUP (WITH TTL CACHE)
// ============================================================================
export interface PincodePlace {
  name: string;
  branchType: string;
  deliveryStatus: string;
  block: string;
  district: string;
  division: string;
  region: string;
  circle: string;
  state: string;
  country: string;
  pincode: string;
  formattedAddress: string;
}

export interface PincodeLookupResult {
  valid: boolean;
  pincode: string;
  source: 'data.gov.in' | 'api.postalpincode.in' | 'none';
  state?: string;
  district?: string;
  totalPlaces: number;
  places: PincodePlace[];
  error?: string;
}

const pincodeCache = new Map<string, { expiresAt: number; data: PincodeLookupResult }>();
const PINCODE_CACHE_TTL_MS = 15 * 60 * 1000;

export async function lookupIndianPincode(rawCode: string): Promise<PincodeLookupResult> {
  const pincode = (rawCode || '').trim();
  if (!/^[1-9][0-9]{5}$/.test(pincode)) {
    return {
      valid: false,
      pincode,
      source: 'none',
      totalPlaces: 0,
      places: [],
      error: 'Invalid pincode: must be a 6-digit Indian PIN code.',
    };
  }

  const cached = pincodeCache.get(pincode);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  // 1. Optional Official data.gov.in OGD API if user configured DATA_GOV_IN_API_KEY
  const ogdKey = (process.env.DATA_GOV_IN_API_KEY || '').trim();
  if (ogdKey) {
    try {
      const ogdUrl = `https://api.data.gov.in/resource/5c2f62fe-5afa-4119-a499-fec9d604d5bd?api-key=${encodeURIComponent(ogdKey)}&format=json&limit=100&filters[pincode]=${encodeURIComponent(pincode)}`;
      const res = await fetch(ogdUrl, { signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const json = (await res.json()) as { records?: Array<Record<string, string>> };
        if (Array.isArray(json.records) && json.records.length > 0) {
          const places: PincodePlace[] = json.records.map(r => {
            const name = String(r.officename || r.office_name || '').trim();
            const district = String(r.district || r.districtname || '').trim();
            const state = String(r.statename || r.state || '').trim();
            const block = String(r.taluk || r.block || district).trim();
            return {
              name,
              branchType: String(r.officetype || 'Post Office').trim(),
              deliveryStatus: String(r.delivery || 'Delivery').trim(),
              block,
              district,
              division: String(r.divisionname || '').trim(),
              region: String(r.regionname || '').trim(),
              circle: String(r.circlename || '').trim(),
              state,
              country: 'India',
              pincode,
              formattedAddress: [name, block !== district ? block : '', district, state, pincode].filter(Boolean).join(', '),
            };
          });
          const result: PincodeLookupResult = {
            valid: true,
            pincode,
            source: 'data.gov.in',
            state: places[0]?.state || '',
            district: places[0]?.district || '',
            totalPlaces: places.length,
            places,
          };
          pincodeCache.set(pincode, { expiresAt: Date.now() + PINCODE_CACHE_TTL_MS, data: result });
          return result;
        }
      }
    } catch {
      // Fall back to Postal PIN Code API below
    }
  }

  // 2. India Post aggregated PIN Code endpoint (free, zero API key required)
  try {
    const resp = await fetch(`https://api.postalpincode.in/pincode/${encodeURIComponent(pincode)}`, {
      signal: AbortSignal.timeout(6500),
    });
    if (!resp.ok) {
      return {
        valid: false,
        pincode,
        source: 'api.postalpincode.in',
        totalPlaces: 0,
        places: [],
        error: 'Postal lookup service temporarily unavailable.',
      };
    }

    const body = (await resp.json()) as Array<{
      Status?: string;
      Message?: string;
      PostOffice?: Array<{
        Name?: string;
        BranchType?: string;
        DeliveryStatus?: string;
        Circle?: string;
        District?: string;
        Division?: string;
        Region?: string;
        Block?: string;
        State?: string;
        Country?: string;
        Pincode?: string;
      }> | null;
    }>;

    const first = Array.isArray(body) ? body[0] : undefined;
    if (!first || first.Status !== 'Success' || !Array.isArray(first.PostOffice) || first.PostOffice.length === 0) {
      const notFound: PincodeLookupResult = {
        valid: false,
        pincode,
        source: 'api.postalpincode.in',
        totalPlaces: 0,
        places: [],
        error: 'Pincode does not exist in India Post registry.',
      };
      pincodeCache.set(pincode, { expiresAt: Date.now() + 60_000, data: notFound });
      return notFound;
    }

    const places: PincodePlace[] = first.PostOffice.map(po => {
      const name = String(po.Name || '').trim();
      const block = String(po.Block || '').trim();
      const district = String(po.District || '').trim();
      const state = String(po.State || '').trim();
      const country = String(po.Country || 'India').trim();
      return {
        name,
        branchType: String(po.BranchType || '').trim(),
        deliveryStatus: String(po.DeliveryStatus || '').trim(),
        block,
        district,
        division: String(po.Division || '').trim(),
        region: String(po.Region || '').trim(),
        circle: String(po.Circle || '').trim(),
        state,
        country,
        pincode,
        formattedAddress: [name, block && block !== 'NA' && block !== district ? block : '', district, state, pincode]
          .filter(Boolean)
          .join(', '),
      };
    });

    const result: PincodeLookupResult = {
      valid: true,
      pincode,
      source: 'api.postalpincode.in',
      state: places[0]?.state || '',
      district: places[0]?.district || '',
      totalPlaces: places.length,
      places,
    };
    pincodeCache.set(pincode, { expiresAt: Date.now() + PINCODE_CACHE_TTL_MS, data: result });
    return result;
  } catch {
    return {
      valid: false,
      pincode,
      source: 'none',
      totalPlaces: 0,
      places: [],
      error: 'Unable to reach official postal registry at this moment.',
    };
  }
}

// ============================================================================
// OPTIONAL EXTERNAL LICENSED KYC GATEWAY HOOK
// ============================================================================
export async function callExternalKycGateway(params: {
  id_type: string;
  id_number: string;
  full_name: string;
  dob: string;
}): Promise<{
  configured: boolean;
  verified: boolean;
  officialName?: string;
  officialDob?: string;
  officialAddress?: string;
  officialPincode?: string;
  error?: string;
}> {
  const url = (process.env.KYC_API_URL || '').trim();
  const key = (process.env.KYC_API_KEY || '').trim();
  if (!url || !key) {
    return { configured: false, verified: false };
  }

  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(10000),
    });
    const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
    if (!resp.ok || data.verified === false) {
      return {
        configured: true,
        verified: false,
        error: String(data.error || data.message || 'ID could not be verified with KYC provider.'),
      };
    }
    return {
      configured: true,
      verified: Boolean(data.verified),
      officialName: data.name ? String(data.name) : undefined,
      officialDob: data.dob ? String(data.dob) : undefined,
      officialAddress: data.address ? String(data.address) : undefined,
      officialPincode: data.pincode ? String(data.pincode) : undefined,
    };
  } catch {
    return {
      configured: true,
      verified: false,
      error: 'External KYC gateway request timed out.',
    };
  }
}
