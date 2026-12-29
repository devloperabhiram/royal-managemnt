import { db } from '../db/client.ts';

export type KycProviderId = 'cashfree' | 'surepass' | 'sandbox' | 'setu' | 'custom' | 'none';
export type KycEnv = 'sandbox' | 'production';

export interface KycProviderStatus {
  configured: boolean;
  provider: KycProviderId;
  env: KycEnv;
  supportsAadhaarOtp: boolean;
  supportsDocumentLookup: boolean;
}

export interface SendOtpResult {
  ok: boolean;
  provider: KycProviderId;
  refId?: string;
  maskedAadhaar?: string;
  message?: string;
  error?: string;
}

export interface KycVerificationResult {
  verified: boolean;
  provider: KycProviderId;
  officialName?: string;
  officialDob?: string;
  officialGender?: string;
  officialAddress?: string;
  officialPincode?: string;
  officialDistrict?: string;
  officialState?: string;
  maskedId?: string;
  error?: string;
}

// Injectable fetch implementation for deterministic unit/E2E testing
let fetchImpl: typeof fetch = fetch;
export function setKycFetchForTesting(customFetch: typeof fetch | null) {
  fetchImpl = customFetch ?? fetch;
}

let cachedSandboxJwt: { token: string; expiresAt: number } | null = null;
export function clearKycTokenCacheForTesting() {
  cachedSandboxJwt = null;
}

export function maskIdForAudit(idType: string, idNumber: string): string {
  const clean = (idNumber || '').trim();
  if (!clean) return '****';
  if (idType === 'Aadhaar Card') {
    const digits = clean.replace(/\D/g, '');
    if (digits.length >= 4) return `XXXX-XXXX-${digits.slice(-4)}`;
  }
  if (clean.length <= 4) return '****';
  return `${clean.slice(0, 2)}${'*'.repeat(Math.max(2, clean.length - 5))}${clean.slice(-3)}`;
}

export function logKycAudit(params: {
  hotelId: string | null;
  provider: KycProviderId;
  env: KycEnv;
  idType: string;
  idNumber: string;
  mode: string;
  status: 'verified' | 'rejected' | 'age_revoked' | 'error';
  billable: boolean;
  ageChecked?: number | null;
  verifiedName?: string;
  performedBy?: string;
  errorReason?: string;
}) {
  try {
    db.prepare(
      `INSERT INTO kyc_verifications
       (hotel_id, provider, env, id_type, masked_id_number, mode, status, billable, age_checked, verified_name, performed_by, error_reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      params.hotelId,
      params.provider,
      params.env,
      params.idType,
      maskIdForAudit(params.idType, params.idNumber),
      params.mode,
      params.status,
      params.billable ? 1 : 0,
      params.ageChecked ?? null,
      params.verifiedName || '',
      params.performedBy || '',
      params.errorReason || ''
    );
  } catch {
    // Non-fatal audit insert failure
  }
}

export function getKycProviderStatus(): KycProviderStatus {
  const explicit = (process.env.KYC_PROVIDER || '').trim().toLowerCase();
  const env: KycEnv = (process.env.KYC_ENV || '').trim().toLowerCase() === 'production' ? 'production' : 'sandbox';

  const hasCashfree = Boolean((process.env.CASHFREE_KYC_CLIENT_ID || '').trim() && (process.env.CASHFREE_KYC_CLIENT_SECRET || '').trim());
  const hasSurepass = Boolean((process.env.SUREPASS_KYC_TOKEN || '').trim());
  const hasSandbox = Boolean((process.env.SANDBOX_KYC_API_KEY || '').trim() && (process.env.SANDBOX_KYC_API_SECRET || '').trim());
  const hasSetu = Boolean(
    (process.env.SETU_KYC_CLIENT_ID || '').trim() &&
      (process.env.SETU_KYC_CLIENT_SECRET || '').trim() &&
      (process.env.SETU_KYC_PRODUCT_INSTANCE_ID || '').trim()
  );
  const hasCustom = Boolean((process.env.KYC_API_URL || '').trim() && (process.env.KYC_API_KEY || '').trim());

  let provider: KycProviderId = 'none';
  if (explicit === 'cashfree' && hasCashfree) provider = 'cashfree';
  else if (explicit === 'surepass' && hasSurepass) provider = 'surepass';
  else if (explicit === 'sandbox' && hasSandbox) provider = 'sandbox';
  else if (explicit === 'setu' && hasSetu) provider = 'setu';
  else if (explicit === 'custom' && hasCustom) provider = 'custom';
  else if (!explicit || explicit === 'auto') {
    if (hasCashfree) provider = 'cashfree';
    else if (hasSurepass) provider = 'surepass';
    else if (hasSandbox) provider = 'sandbox';
    else if (hasSetu) provider = 'setu';
    else if (hasCustom) provider = 'custom';
  }

  return {
    configured: provider !== 'none',
    provider,
    env,
    supportsAadhaarOtp: provider !== 'none',
    supportsDocumentLookup: provider !== 'none',
  };
}

function formatAddressField(rawAddr: unknown): string {
  if (!rawAddr) return '';
  if (typeof rawAddr === 'string') return rawAddr.trim();
  if (typeof rawAddr === 'object') {
    const o = rawAddr as Record<string, unknown>;
    return [o.house, o.street, o.landmark, o.loc, o.vtc, o.po, o.subdist, o.dist, o.state, o.country]
      .map(v => (v ? String(v).trim() : ''))
      .filter(Boolean)
      .join(', ');
  }
  return '';
}

async function getSandboxJwt(baseUrl: string): Promise<string> {
  if (cachedSandboxJwt && cachedSandboxJwt.expiresAt > Date.now()) {
    return cachedSandboxJwt.token;
  }
  const apiKey = (process.env.SANDBOX_KYC_API_KEY || '').trim();
  const apiSecret = (process.env.SANDBOX_KYC_API_SECRET || '').trim();
  const resp = await fetchImpl(`${baseUrl}/authenticate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'x-api-secret': apiSecret,
      'x-api-version': '1.0',
    },
    signal: AbortSignal.timeout(10000),
  });
  const json = (await resp.json().catch(() => ({}))) as { access_token?: string; data?: { access_token?: string }; message?: string };
  const token = json.access_token || json.data?.access_token;
  if (!resp.ok || !token) {
    throw new Error(json.message || 'Sandbox.co.in authentication failed');
  }
  cachedSandboxJwt = { token, expiresAt: Date.now() + 20 * 60 * 1000 };
  return token;
}

// ============================================================================
// 1. AADHAAR OTP SEND (PAID API)
// ============================================================================
export async function sendAadhaarOtpViaProvider(aadhaarNumber: string): Promise<SendOtpResult> {
  const status = getKycProviderStatus();
  if (!status.configured) {
    return {
      ok: false,
      provider: 'none',
      error: 'Paid KYC API is not configured yet. Set KYC_PROVIDER and provider keys in .env / Vercel Environment Variables.',
    };
  }

  const maskedAadhaar = maskIdForAudit('Aadhaar Card', aadhaarNumber);
  try {
    if (status.provider === 'cashfree') {
      const base = status.env === 'production' ? 'https://api.cashfree.com/verification' : 'https://sandbox.cashfree.com/verification';
      const resp = await fetchImpl(`${base}/offline-aadhaar/otp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-client-id': (process.env.CASHFREE_KYC_CLIENT_ID || '').trim(),
          'x-client-secret': (process.env.CASHFREE_KYC_CLIENT_SECRET || '').trim(),
          'x-api-version': (process.env.CASHFREE_KYC_API_VERSION || '2025-11-01').trim(),
        },
        body: JSON.stringify({ aadhaar_number: aadhaarNumber }),
        signal: AbortSignal.timeout(12000),
      });
      const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
      const refId = data.ref_id ? String(data.ref_id) : '';
      if (!resp.ok || !refId) {
        return { ok: false, provider: 'cashfree', error: String(data.message || 'Failed to send Aadhaar OTP via Cashfree.') };
      }
      return { ok: true, provider: 'cashfree', refId, maskedAadhaar, message: String(data.message || 'OTP sent to Aadhaar-linked mobile.') };
    }

    if (status.provider === 'surepass') {
      const resp = await fetchImpl('https://kyc-api.surepass.io/api/v1/aadhaar-v2/generate-otp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${(process.env.SUREPASS_KYC_TOKEN || '').trim()}`,
        },
        body: JSON.stringify({ id_number: aadhaarNumber }),
        signal: AbortSignal.timeout(12000),
      });
      const json = (await resp.json().catch(() => ({}))) as { success?: boolean; message?: string; data?: { client_id?: string } };
      const refId = json.data?.client_id ? String(json.data.client_id) : '';
      if (!resp.ok || !json.success || !refId) {
        return { ok: false, provider: 'surepass', error: String(json.message || 'Failed to send Aadhaar OTP via Surepass.') };
      }
      return { ok: true, provider: 'surepass', refId, maskedAadhaar, message: 'OTP sent to Aadhaar-linked mobile.' };
    }

    if (status.provider === 'sandbox') {
      const base = status.env === 'production' ? 'https://api.sandbox.co.in' : 'https://test-api.sandbox.co.in';
      const jwt = await getSandboxJwt(base);
      const resp = await fetchImpl(`${base}/kyc/aadhaar/okyc/otp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          authorization: jwt,
          'x-api-key': (process.env.SANDBOX_KYC_API_KEY || '').trim(),
          'x-api-version': '2.0',
        },
        body: JSON.stringify({
          '@entity': 'in.co.sandbox.kyc.aadhaar.okyc.otp.request',
          aadhaar_number: aadhaarNumber,
          consent: 'y',
          reason: 'Hotel Guest Check-In Verification',
        }),
        signal: AbortSignal.timeout(12000),
      });
      const json = (await resp.json().catch(() => ({}))) as { message?: string; data?: { reference_id?: string | number; message?: string } };
      const refId = json.data?.reference_id !== undefined ? String(json.data.reference_id) : '';
      if (!resp.ok || !refId) {
        return { ok: false, provider: 'sandbox', error: String(json.data?.message || json.message || 'Failed to send Aadhaar OTP via Sandbox.co.in.') };
      }
      return { ok: true, provider: 'sandbox', refId, maskedAadhaar, message: String(json.data?.message || 'OTP sent to Aadhaar-linked mobile.') };
    }

    if (status.provider === 'setu') {
      const base = status.env === 'production' ? 'https://dg.setu.co' : 'https://dg-sandbox.setu.co';
      const resp = await fetchImpl(`${base}/api/okyc/otp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-client-id': (process.env.SETU_KYC_CLIENT_ID || '').trim(),
          'x-client-secret': (process.env.SETU_KYC_CLIENT_SECRET || '').trim(),
          'x-product-instance-id': (process.env.SETU_KYC_PRODUCT_INSTANCE_ID || '').trim(),
        },
        body: JSON.stringify({ aadhaarNumber }),
        signal: AbortSignal.timeout(12000),
      });
      const json = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
      const refId = json.id || json.requestId || json.refId ? String(json.id || json.requestId || json.refId) : '';
      if (!resp.ok || !refId) {
        return { ok: false, provider: 'setu', error: String(json.message || 'Failed to initiate Aadhaar OKYC via Setu.') };
      }
      return { ok: true, provider: 'setu', refId, maskedAadhaar, message: 'OTP sent to Aadhaar-linked mobile.' };
    }

    // Custom generic gateway
    const customBase = (process.env.KYC_API_URL || '').trim().replace(/\/+$/, '');
    const resp = await fetchImpl(`${customBase}/aadhaar/send-otp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${(process.env.KYC_API_KEY || '').trim()}`,
      },
      body: JSON.stringify({ aadhaar_number: aadhaarNumber }),
      signal: AbortSignal.timeout(12000),
    });
    const json = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
    const refId = json.ref_id || json.reference_id || json.client_id ? String(json.ref_id || json.reference_id || json.client_id) : '';
    if (!resp.ok || !refId) {
      return { ok: false, provider: 'custom', error: String(json.error || json.message || 'Failed to send Aadhaar OTP.') };
    }
    return { ok: true, provider: 'custom', refId, maskedAadhaar, message: 'OTP sent to Aadhaar-linked mobile.' };
  } catch (err) {
    return { ok: false, provider: status.provider, error: err instanceof Error ? err.message : 'KYC provider unreachable.' };
  }
}

// ============================================================================
// 2. AADHAAR OTP VERIFY (PAID API)
// ============================================================================
export async function verifyAadhaarOtpViaProvider(refId: string, otp: string): Promise<KycVerificationResult> {
  const status = getKycProviderStatus();
  if (!status.configured) {
    return { verified: false, provider: 'none', error: 'Paid KYC provider is not configured.' };
  }

  try {
    if (status.provider === 'cashfree') {
      const base = status.env === 'production' ? 'https://api.cashfree.com/verification' : 'https://sandbox.cashfree.com/verification';
      const resp = await fetchImpl(`${base}/offline-aadhaar/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-client-id': (process.env.CASHFREE_KYC_CLIENT_ID || '').trim(),
          'x-client-secret': (process.env.CASHFREE_KYC_CLIENT_SECRET || '').trim(),
          'x-api-version': (process.env.CASHFREE_KYC_API_VERSION || '2025-11-01').trim(),
        },
        body: JSON.stringify({ ref_id: refId, otp }),
        signal: AbortSignal.timeout(12000),
      });
      const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
      if (!resp.ok || String(data.status || '').toUpperCase() !== 'VALID') {
        return { verified: false, provider: 'cashfree', error: String(data.message || 'Not Verified: Invalid OTP or Aadhaar verification failed.') };
      }
      const split = (data.split_address || {}) as Record<string, unknown>;
      return {
        verified: true,
        provider: 'cashfree',
        officialName: data.name ? String(data.name) : '',
        officialDob: data.dob ? String(data.dob) : '',
        officialGender: data.gender ? String(data.gender) : '',
        officialAddress: formatAddressField(data.address || split),
        officialPincode: split.pincode ? String(split.pincode) : '',
        officialDistrict: split.dist ? String(split.dist) : '',
        officialState: split.state ? String(split.state) : '',
      };
    }

    if (status.provider === 'surepass') {
      const resp = await fetchImpl('https://kyc-api.surepass.io/api/v1/aadhaar-v2/submit-otp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${(process.env.SUREPASS_KYC_TOKEN || '').trim()}`,
        },
        body: JSON.stringify({ client_id: refId, otp }),
        signal: AbortSignal.timeout(12000),
      });
      const json = (await resp.json().catch(() => ({}))) as { success?: boolean; message?: string; data?: Record<string, unknown> };
      const d = json.data || {};
      if (!resp.ok || !json.success) {
        return { verified: false, provider: 'surepass', error: String(json.message || 'Not Verified: Invalid OTP or Surepass check failed.') };
      }
      const addrObj = (d.address || {}) as Record<string, unknown>;
      return {
        verified: true,
        provider: 'surepass',
        officialName: d.full_name ? String(d.full_name) : '',
        officialDob: d.dob ? String(d.dob) : '',
        officialGender: d.gender ? String(d.gender) : '',
        officialAddress: formatAddressField(d.address),
        officialPincode: d.zip ? String(d.zip) : addrObj.pincode ? String(addrObj.pincode) : '',
        officialDistrict: addrObj.dist ? String(addrObj.dist) : '',
        officialState: addrObj.state ? String(addrObj.state) : '',
      };
    }

    if (status.provider === 'sandbox') {
      const base = status.env === 'production' ? 'https://api.sandbox.co.in' : 'https://test-api.sandbox.co.in';
      const jwt = await getSandboxJwt(base);
      const resp = await fetchImpl(`${base}/kyc/aadhaar/okyc/otp/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          authorization: jwt,
          'x-api-key': (process.env.SANDBOX_KYC_API_KEY || '').trim(),
          'x-api-version': '2.0',
        },
        body: JSON.stringify({
          '@entity': 'in.co.sandbox.kyc.aadhaar.okyc.request',
          reference_id: refId,
          otp,
        }),
        signal: AbortSignal.timeout(12000),
      });
      const json = (await resp.json().catch(() => ({}))) as { message?: string; data?: Record<string, unknown> };
      const d = json.data || {};
      if (!resp.ok || (d.status && String(d.status).toUpperCase() !== 'VALID')) {
        return { verified: false, provider: 'sandbox', error: String(d.message || json.message || 'Not Verified: Invalid OTP.') };
      }
      const addr = (d.address || {}) as Record<string, unknown>;
      return {
        verified: true,
        provider: 'sandbox',
        officialName: d.name ? String(d.name) : '',
        officialDob: d.date_of_birth ? String(d.date_of_birth) : d.dob ? String(d.dob) : '',
        officialGender: d.gender ? String(d.gender) : '',
        officialAddress: String(d.full_address || formatAddressField(addr) || ''),
        officialPincode: addr.pincode ? String(addr.pincode) : addr.pc ? String(addr.pc) : '',
        officialDistrict: addr.district ? String(addr.district) : addr.dist ? String(addr.dist) : '',
        officialState: addr.state ? String(addr.state) : '',
      };
    }

    if (status.provider === 'setu') {
      const base = status.env === 'production' ? 'https://dg.setu.co' : 'https://dg-sandbox.setu.co';
      const resp = await fetchImpl(`${base}/api/okyc/${encodeURIComponent(refId)}/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-client-id': (process.env.SETU_KYC_CLIENT_ID || '').trim(),
          'x-client-secret': (process.env.SETU_KYC_CLIENT_SECRET || '').trim(),
          'x-product-instance-id': (process.env.SETU_KYC_PRODUCT_INSTANCE_ID || '').trim(),
        },
        body: JSON.stringify({ otp }),
        signal: AbortSignal.timeout(12000),
      });
      const json = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
      const aadhaar = (json.aadhaar || json.data || json) as Record<string, unknown>;
      if (!resp.ok || String(json.status || '').toLowerCase() === 'failed') {
        return { verified: false, provider: 'setu', error: String(json.message || 'Not Verified via Setu OKYC.') };
      }
      const addr = (aadhaar.address || {}) as Record<string, unknown>;
      return {
        verified: true,
        provider: 'setu',
        officialName: aadhaar.name ? String(aadhaar.name) : '',
        officialDob: aadhaar.dateOfBirth ? String(aadhaar.dateOfBirth) : aadhaar.dob ? String(aadhaar.dob) : '',
        officialGender: aadhaar.gender ? String(aadhaar.gender) : '',
        officialAddress: formatAddressField(addr),
        officialPincode: addr.pc ? String(addr.pc) : addr.pincode ? String(addr.pincode) : '',
        officialDistrict: addr.dist ? String(addr.dist) : '',
        officialState: addr.state ? String(addr.state) : '',
      };
    }

    // Custom gateway
    const customBase = (process.env.KYC_API_URL || '').trim().replace(/\/+$/, '');
    const resp = await fetchImpl(`${customBase}/aadhaar/verify-otp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${(process.env.KYC_API_KEY || '').trim()}`,
      },
      body: JSON.stringify({ ref_id: refId, otp }),
      signal: AbortSignal.timeout(12000),
    });
    const d = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
    if (!resp.ok || d.verified === false) {
      return { verified: false, provider: 'custom', error: String(d.error || d.message || 'Not Verified.') };
    }
    return {
      verified: true,
      provider: 'custom',
      officialName: d.name ? String(d.name) : '',
      officialDob: d.dob ? String(d.dob) : '',
      officialGender: d.gender ? String(d.gender) : '',
      officialAddress: formatAddressField(d.address),
      officialPincode: d.pincode ? String(d.pincode) : '',
      officialDistrict: d.district ? String(d.district) : '',
      officialState: d.state ? String(d.state) : '',
    };
  } catch (err) {
    return { verified: false, provider: status.provider, error: err instanceof Error ? err.message : 'KYC verification request timed out.' };
  }
}

// ============================================================================
// 3. SYNCHRONOUS DOCUMENT VERIFY: DRIVING LICENCE / PASSPORT / VOTER ID
// ============================================================================
export async function verifyDocumentViaProvider(params: {
  id_type: string;
  id_number: string;
  full_name: string;
  dob: string; // YYYY-MM-DD
}): Promise<KycVerificationResult> {
  const status = getKycProviderStatus();
  if (!status.configured) {
    return { verified: false, provider: 'none' };
  }

  const [yyyy, mm, dd] = params.dob.split('-');
  const ddmmyyyy = yyyy && mm && dd ? `${dd}-${mm}-${yyyy}` : params.dob;

  try {
    if (status.provider === 'cashfree') {
      const base = status.env === 'production' ? 'https://api.cashfree.com/verification' : 'https://sandbox.cashfree.com/verification';
      const headers = {
        'Content-Type': 'application/json',
        'x-client-id': (process.env.CASHFREE_KYC_CLIENT_ID || '').trim(),
        'x-client-secret': (process.env.CASHFREE_KYC_CLIENT_SECRET || '').trim(),
        'x-api-version': (process.env.CASHFREE_KYC_API_VERSION || '2025-11-01').trim(),
      };

      if (params.id_type === 'Driving License') {
        const resp = await fetchImpl(`${base}/driving-license`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ dl_number: params.id_number, dob: params.dob }),
          signal: AbortSignal.timeout(12000),
        });
        const d = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
        if (!resp.ok || String(d.status || '').toUpperCase() !== 'VALID') {
          return { verified: false, provider: 'cashfree', error: String(d.message || 'Not Verified: Driving Licence does not exist.') };
        }
        const details = (d.details_of_driving_licence || {}) as Record<string, unknown>;
        const split = (details.split_address || {}) as Record<string, unknown>;
        return {
          verified: true,
          provider: 'cashfree',
          officialName: String(details.name || d.name || ''),
          officialDob: String(d.dob || params.dob),
          officialAddress: formatAddressField(details.address || d.address),
          officialPincode: split.pincode ? String(split.pincode) : '',
          officialDistrict: split.dist ? String(split.dist) : '',
          officialState: split.state ? String(split.state) : '',
        };
      }

      if (params.id_type === 'Passport') {
        const resp = await fetchImpl(`${base}/passport`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ file_number: params.id_number, dob: params.dob, name: params.full_name }),
          signal: AbortSignal.timeout(12000),
        });
        const d = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
        if (!resp.ok || String(d.status || '').toUpperCase() !== 'VALID') {
          return { verified: false, provider: 'cashfree', error: String(d.message || 'Not Verified: Passport does not exist.') };
        }
        return {
          verified: true,
          provider: 'cashfree',
          officialName: String(d.name || params.full_name),
          officialDob: String(d.dob || params.dob),
        };
      }

      if (params.id_type === 'Voter ID (EPIC)') {
        const resp = await fetchImpl(`${base}/voter-id`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ epic_number: params.id_number }),
          signal: AbortSignal.timeout(12000),
        });
        const d = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
        if (!resp.ok || String(d.status || '').toUpperCase() !== 'VALID') {
          return { verified: false, provider: 'cashfree', error: String(d.message || 'Not Verified: Voter ID does not exist.') };
        }
        return {
          verified: true,
          provider: 'cashfree',
          officialName: String(d.name || ''),
          officialDistrict: d.district ? String(d.district) : '',
          officialState: d.state ? String(d.state) : '',
        };
      }
    }

    if (status.provider === 'surepass') {
      const headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${(process.env.SUREPASS_KYC_TOKEN || '').trim()}`,
      };
      let endpoint = '';
      let payload: Record<string, string> = {};
      if (params.id_type === 'Driving License') {
        endpoint = 'https://kyc-api.surepass.io/api/v1/driving-licence';
        payload = { id_number: params.id_number, dob: ddmmyyyy };
      } else if (params.id_type === 'Passport') {
        endpoint = 'https://kyc-api.surepass.io/api/v1/passport';
        payload = { file_number: params.id_number, dob: ddmmyyyy, name: params.full_name };
      } else if (params.id_type === 'Voter ID (EPIC)') {
        endpoint = 'https://kyc-api.surepass.io/api/v1/voter-id';
        payload = { id_number: params.id_number };
      }

      if (endpoint) {
        const resp = await fetchImpl(endpoint, { method: 'POST', headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(12000) });
        const json = (await resp.json().catch(() => ({}))) as { success?: boolean; message?: string; data?: Record<string, unknown> };
        const d = json.data || {};
        if (!resp.ok || !json.success) {
          return { verified: false, provider: 'surepass', error: String(json.message || `Not Verified: ${params.id_type} does not exist.`) };
        }
        return {
          verified: true,
          provider: 'surepass',
          officialName: String(d.name || d.full_name || ''),
          officialDob: String(d.dob || params.dob),
          officialAddress: formatAddressField(d.permanent_address || d.address),
          officialPincode: d.pincode ? String(d.pincode) : '',
          officialDistrict: d.district ? String(d.district) : '',
          officialState: d.state ? String(d.state) : '',
        };
      }
    }

    if (status.provider === 'sandbox') {
      const base = status.env === 'production' ? 'https://api.sandbox.co.in' : 'https://test-api.sandbox.co.in';
      const jwt = await getSandboxJwt(base);
      const headers = {
        'Content-Type': 'application/json',
        authorization: jwt,
        'x-api-key': (process.env.SANDBOX_KYC_API_KEY || '').trim(),
        'x-api-version': '1.0',
      };
      let endpoint = '';
      let payload: Record<string, string> = {};
      if (params.id_type === 'Driving License') {
        endpoint = `${base}/kyc/driving-license/verify`;
        payload = { dl_number: params.id_number, dob: ddmmyyyy };
      } else if (params.id_type === 'Passport') {
        endpoint = `${base}/kyc/passport/verify`;
        payload = { file_number: params.id_number, dob: ddmmyyyy, name: params.full_name };
      } else if (params.id_type === 'Voter ID (EPIC)') {
        endpoint = `${base}/kyc/voter-id/verify`;
        payload = { epic_number: params.id_number };
      }
      if (endpoint) {
        const resp = await fetchImpl(endpoint, { method: 'POST', headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(12000) });
        const json = (await resp.json().catch(() => ({}))) as { message?: string; data?: Record<string, unknown> };
        const d = json.data || {};
        if (!resp.ok || d.valid === false || String(d.status || '').toUpperCase() === 'INVALID') {
          return { verified: false, provider: 'sandbox', error: String(d.message || json.message || `Not Verified: ${params.id_type} does not exist.`) };
        }
        return {
          verified: true,
          provider: 'sandbox',
          officialName: String(d.name || d.full_name || ''),
          officialDob: String(d.dob || d.date_of_birth || params.dob),
          officialAddress: formatAddressField(d.address),
          officialPincode: d.pincode ? String(d.pincode) : '',
          officialDistrict: d.district ? String(d.district) : '',
          officialState: d.state ? String(d.state) : '',
        };
      }
    }

    if (status.provider === 'setu') {
      const base = status.env === 'production' ? 'https://dg.setu.co' : 'https://dg-sandbox.setu.co';
      const headers = {
        'Content-Type': 'application/json',
        'x-client-id': (process.env.SETU_KYC_CLIENT_ID || '').trim(),
        'x-client-secret': (process.env.SETU_KYC_CLIENT_SECRET || '').trim(),
        'x-product-instance-id': (process.env.SETU_KYC_PRODUCT_INSTANCE_ID || '').trim(),
      };
      let endpoint = '';
      let payload: Record<string, string> = {};
      if (params.id_type === 'Driving License') {
        endpoint = `${base}/api/verify/dl`;
        payload = { dlNumber: params.id_number, dob: ddmmyyyy };
      } else if (params.id_type === 'Passport') {
        endpoint = `${base}/api/verify/passport`;
        payload = { fileNumber: params.id_number, dob: ddmmyyyy, name: params.full_name };
      } else if (params.id_type === 'Voter ID (EPIC)') {
        endpoint = `${base}/api/verify/voter`;
        payload = { epicNumber: params.id_number };
      }
      if (endpoint) {
        const resp = await fetchImpl(endpoint, { method: 'POST', headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(12000) });
        const json = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
        const d = (json.data || json) as Record<string, unknown>;
        if (!resp.ok || json.verification === 'failed' || d.valid === false) {
          return { verified: false, provider: 'setu', error: String(json.message || `Not Verified: ${params.id_type} does not exist.`) };
        }
        return {
          verified: true,
          provider: 'setu',
          officialName: String(d.name || d.fullName || ''),
          officialDob: String(d.dob || params.dob),
          officialAddress: formatAddressField(d.address),
          officialPincode: d.pincode ? String(d.pincode) : '',
          officialDistrict: d.district ? String(d.district) : '',
          officialState: d.state ? String(d.state) : '',
        };
      }
    }

    // Custom generic gateway
    const customUrl = (process.env.KYC_API_URL || '').trim();
    const resp = await fetchImpl(customUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${(process.env.KYC_API_KEY || '').trim()}`,
      },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(12000),
    });
    const d = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
    if (!resp.ok || d.verified === false) {
      return { verified: false, provider: 'custom', error: String(d.error || d.message || 'Not Verified: ID does not exist.') };
    }
    return {
      verified: Boolean(d.verified),
      provider: 'custom',
      officialName: d.name ? String(d.name) : '',
      officialDob: d.dob ? String(d.dob) : '',
      officialAddress: formatAddressField(d.address),
      officialPincode: d.pincode ? String(d.pincode) : '',
      officialDistrict: d.district ? String(d.district) : '',
      officialState: d.state ? String(d.state) : '',
    };
  } catch (err) {
    return { verified: false, provider: status.provider, error: err instanceof Error ? err.message : 'External KYC request timed out.' };
  }
}
