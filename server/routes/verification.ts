import { Router } from 'express';
import { db } from '../db/client.ts';
import { requireAuth, resolveHotelId } from '../middleware/auth.ts';
import {
  lookupIndianPincode,
  namesMatch,
  parseAndVerifyAadhaarQr,
  parseDobAndCalculateAge,
  validateGovtIdFormat,
} from '../services/verificationEngine.ts';
import {
  getKycProviderStatus,
  logKycAudit,
  maskIdForAudit,
  sendAadhaarOtpViaProvider,
  verifyAadhaarOtpViaProvider,
  verifyDocumentViaProvider,
} from '../services/kycProviders.ts';

export const verificationRouter = Router();
verificationRouter.use(requireAuth);

// 0. Non-secret provider status & hotel KYC audit usage
verificationRouter.get('/config', (_req, res) => {
  const status = getKycProviderStatus();
  res.json({
    ...status,
    pincodeReady: true,
    qrReady: true,
  });
});

verificationRouter.get('/usage', (req, res) => {
  const hotelId = resolveHotelId(req);

  const summary = hotelId
    ? (db
        .prepare(
          `SELECT COUNT(*) as totalCalls,
                  SUM(CASE WHEN status = 'verified' THEN 1 ELSE 0 END) as verifiedCount,
                  SUM(CASE WHEN status = 'age_revoked' THEN 1 ELSE 0 END) as revokedCount,
                  SUM(CASE WHEN billable = 1 THEN 1 ELSE 0 END) as billableCount
           FROM kyc_verifications WHERE hotel_id = ?`
        )
        .get(hotelId) as { totalCalls: number; verifiedCount: number; revokedCount: number; billableCount: number })
    : (db
        .prepare(
          `SELECT COUNT(*) as totalCalls,
                  SUM(CASE WHEN status = 'verified' THEN 1 ELSE 0 END) as verifiedCount,
                  SUM(CASE WHEN status = 'age_revoked' THEN 1 ELSE 0 END) as revokedCount,
                  SUM(CASE WHEN billable = 1 THEN 1 ELSE 0 END) as billableCount
           FROM kyc_verifications`
        )
        .get() as { totalCalls: number; verifiedCount: number; revokedCount: number; billableCount: number });

  const logs = hotelId
    ? db
        .prepare(
          `SELECT id, provider, env, id_type, masked_id_number, mode, status, billable, age_checked, verified_name, performed_by, error_reason, created_at
           FROM kyc_verifications WHERE hotel_id = ?
           ORDER BY id DESC LIMIT 50`
        )
        .all(hotelId)
    : db
        .prepare(
          `SELECT id, provider, env, id_type, masked_id_number, mode, status, billable, age_checked, verified_name, performed_by, error_reason, created_at
           FROM kyc_verifications
           ORDER BY id DESC LIMIT 50`
        )
        .all();

  res.json({ summary, logs });
});

// 1. Official Pincode Lookup -> returns all registered Post Offices / places for 1-click fill
verificationRouter.get('/pincode/:code', async (req, res) => {
  const result = await lookupIndianPincode(req.params.code);
  if (!result.valid) {
    const status = /^Invalid pincode/.test(result.error || '') ? 400 : 404;
    res.status(status).json(result);
    return;
  }
  res.json(result);
});

// 2A. Paid KYC: Send Aadhaar OTP
verificationRouter.post('/aadhaar/send-otp', async (req, res) => {
  const { id_number } = req.body as { id_number?: string };
  const idCheck = validateGovtIdFormat('Aadhaar Card', id_number || '');
  if (!idCheck.valid) {
    res.status(400).json({ ok: false, error: idCheck.error });
    return;
  }

  const kyc = getKycProviderStatus();
  if (!kyc.configured) {
    res.status(503).json({
      ok: false,
      configured: false,
      error: 'Paid KYC provider is not configured in .env yet. Configure KYC_PROVIDER & API keys to send live Aadhaar OTP.',
    });
    return;
  }

  const out = await sendAadhaarOtpViaProvider(idCheck.normalized);
  if (!out.ok) {
    res.status(400).json(out);
    return;
  }
  res.json(out);
});

// 2B. Paid KYC: Verify Aadhaar OTP -> Autofill + Age 18+ Check + Lock
verificationRouter.post('/aadhaar/verify-otp', async (req, res) => {
  const hotelId = resolveHotelId(req);
  const { ref_id, otp, full_name, id_number } = req.body as {
    ref_id?: string;
    otp?: string;
    full_name?: string;
    id_number?: string;
  };

  if (!ref_id || !otp || !/^\d{4,8}$/.test(otp.trim())) {
    res.status(400).json({ verified: false, error: 'Valid reference ID and 6-digit OTP are required.' });
    return;
  }

  const kyc = getKycProviderStatus();
  if (!kyc.configured) {
    res.status(503).json({ verified: false, configured: false, error: 'Paid KYC provider is not configured.' });
    return;
  }

  const out = await verifyAadhaarOtpViaProvider(ref_id.trim(), otp.trim());
  const maskedAadhaar = maskIdForAudit('Aadhaar Card', id_number || out.maskedId || '0000');

  if (!out.verified) {
    logKycAudit({
      hotelId,
      provider: out.provider,
      env: kyc.env,
      idType: 'Aadhaar Card',
      idNumber: id_number || maskedAadhaar,
      mode: 'aadhaar_otp',
      status: 'rejected',
      billable: false,
      performedBy: req.user?.full_name,
      errorReason: out.error,
    });
    res.status(400).json({ verified: false, error: out.error || 'Not Verified: Invalid OTP.' });
    return;
  }

  if (full_name && full_name.trim() && out.officialName && !namesMatch(full_name, out.officialName)) {
    logKycAudit({
      hotelId,
      provider: out.provider,
      env: kyc.env,
      idType: 'Aadhaar Card',
      idNumber: id_number || maskedAadhaar,
      mode: 'aadhaar_otp',
      status: 'rejected',
      billable: true,
      verifiedName: out.officialName,
      performedBy: req.user?.full_name,
      errorReason: 'Name mismatch',
    });
    res.status(400).json({
      verified: false,
      error: `Name mismatch: entered "${full_name.trim()}" does not match UIDAI record "${out.officialName}".`,
    });
    return;
  }

  const ageCheck = parseDobAndCalculateAge(out.officialDob || '');
  if (!ageCheck.valid || ageCheck.age === undefined) {
    res.status(400).json({ verified: false, error: ageCheck.error || 'Invalid Date of Birth returned from UIDAI.' });
    return;
  }

  if (ageCheck.age < 18) {
    logKycAudit({
      hotelId,
      provider: out.provider,
      env: kyc.env,
      idType: 'Aadhaar Card',
      idNumber: id_number || maskedAadhaar,
      mode: 'aadhaar_otp',
      status: 'age_revoked',
      billable: true,
      ageChecked: ageCheck.age,
      verifiedName: out.officialName,
      performedBy: req.user?.full_name,
      errorReason: 'Under 18 check-in revoked',
    });
    res.status(403).json({
      verified: false,
      ageRevoked: true,
      age: ageCheck.age,
      error: `Age not enough to check-in (Guest is ${ageCheck.age} years old — minimum 18 required). Check-in revoked.`,
    });
    return;
  }

  logKycAudit({
    hotelId,
    provider: out.provider,
    env: kyc.env,
    idType: 'Aadhaar Card',
    idNumber: id_number || maskedAadhaar,
    mode: 'aadhaar_otp',
    status: 'verified',
    billable: true,
    ageChecked: ageCheck.age,
    verifiedName: out.officialName,
    performedBy: req.user?.full_name,
  });

  res.json({
    verified: true,
    cryptographicallyVerified: true,
    verificationScope: 'PAID_KYC_API',
    verificationLabel: `Verified via ${out.provider.toUpperCase()} (${kyc.env.toUpperCase()}) Aadhaar OTP`,
    lockFields: true,
    age: ageCheck.age,
    autofill: {
      full_name: out.officialName || (full_name || '').trim(),
      dob: ageCheck.isoDob,
      gender: out.officialGender || '',
      id_type: 'Aadhaar Card',
      id_number: maskedAadhaar,
      address: out.officialAddress || '',
      pincode: out.officialPincode || '',
      district: out.officialDistrict || '',
      state: out.officialState || '',
    },
  });
});

// 3. Identity Verification Endpoint (Aadhaar Secure QR OR Paid KYC API Lookup OR Honest Format + 18+ Check)
verificationRouter.post('/identity', async (req, res) => {
  const hotelId = resolveHotelId(req);
  const {
    mode,
    id_type,
    id_number,
    full_name,
    dob,
    qr_payload,
  } = req.body as {
    mode?: 'qr' | 'manual';
    id_type?: string;
    id_number?: string;
    full_name?: string;
    dob?: string;
    qr_payload?: string;
  };

  // --- PATH A: AADHAAR SECURE QR CODE CRYPTOGRAPHIC VERIFICATION ---
  if (mode === 'qr' || (qr_payload && qr_payload.trim())) {
    if (!qr_payload || !qr_payload.trim()) {
      res.status(400).json({ verified: false, error: 'Aadhaar QR payload is required.' });
      return;
    }

    let parsed;
    try {
      parsed = parseAndVerifyAadhaarQr(qr_payload);
    } catch (err) {
      res.status(400).json({
        verified: false,
        error: err instanceof Error ? err.message : 'Invalid Aadhaar QR code — could not verify.',
      });
      return;
    }

    if (parsed.format === 'secure_qr' && parsed.certificateConfigured && !parsed.cryptographicallyVerified) {
      res.status(400).json({
        verified: false,
        cryptographicallyVerified: false,
        error: 'Not Verified: Aadhaar Secure QR cryptographic signature failed or data was tampered.',
      });
      return;
    }

    if (full_name && full_name.trim() && parsed.name && !namesMatch(full_name, parsed.name)) {
      res.status(400).json({
        verified: false,
        error: `Name mismatch: entered "${full_name.trim()}" does not match Aadhaar QR record "${parsed.name}".`,
      });
      return;
    }

    const ageResult = parseDobAndCalculateAge(parsed.dob || dob || '');
    if (!ageResult.valid || ageResult.age === undefined) {
      res.status(400).json({
        verified: false,
        error: ageResult.error || 'Could not determine valid Date of Birth from Aadhaar QR.',
      });
      return;
    }

    if (ageResult.age < 18) {
      res.status(403).json({
        verified: false,
        ageRevoked: true,
        age: ageResult.age,
        error: `Age not enough to check-in (Guest is ${ageResult.age} years old — minimum 18 required). Check-in revoked.`,
      });
      return;
    }

    if (parsed.format === 'secure_qr' && !parsed.certificateConfigured) {
      res.status(422).json({
        verified: false,
        certificateMissing: true,
        cryptographicallyVerified: false,
        age: ageResult.age,
        error:
          'UIDAI official public certificate (.cer/.pem) is not configured on the server yet, so cryptographic authenticity cannot be confirmed. Place UIDAI .cer in server/certs/uidai/ or use Paid Aadhaar OTP API.',
        parsedPreview: {
          full_name: parsed.name,
          dob: ageResult.isoDob,
          gender: parsed.gender,
          id_type: 'Aadhaar Card',
          id_number_masked: `XXXX-XXXX-${parsed.last4Digits}`,
          address: parsed.fullAddress,
          pincode: parsed.pincode,
          post_office: parsed.postOffice,
          district: parsed.district,
          state: parsed.state,
        },
      });
      return;
    }

    if (parsed.format === 'legacy_xml') {
      res.status(422).json({
        verified: false,
        cryptographicallyVerified: false,
        legacyUnsignedQr: true,
        age: ageResult.age,
        error:
          'Legacy Aadhaar XML QR does not carry a UIDAI cryptographic signature. Please scan a newer Secure QR code or use Paid Aadhaar OTP verification.',
        parsedPreview: {
          full_name: parsed.name,
          dob: ageResult.isoDob,
          gender: parsed.gender,
          id_type: 'Aadhaar Card',
          id_number_masked: parsed.referenceId,
          address: parsed.fullAddress,
          pincode: parsed.pincode,
          post_office: parsed.postOffice,
          district: parsed.district,
          state: parsed.state,
        },
      });
      return;
    }

    res.json({
      verified: true,
      cryptographicallyVerified: true,
      verificationScope: 'UIDAI_CRYPTOGRAPHIC_QR',
      verificationLabel: 'Verified via UIDAI Secure QR (RSA-SHA256)',
      lockFields: true,
      age: ageResult.age,
      autofill: {
        full_name: parsed.name,
        dob: ageResult.isoDob,
        gender: parsed.gender,
        id_type: 'Aadhaar Card',
        id_number: `XXXX-XXXX-${parsed.last4Digits}`,
        address: parsed.fullAddress,
        pincode: parsed.pincode,
        post_office: parsed.postOffice,
        district: parsed.district,
        state: parsed.state,
      },
    });
    return;
  }

  // --- PATH B: MANUAL / PAID API GOVT ID VERIFY ---
  const selectedType = (id_type || '').trim();
  if (!selectedType) {
    res.status(400).json({ verified: false, error: 'Please select a valid Govt ID Proof Type.' });
    return;
  }

  const formatCheck = validateGovtIdFormat(selectedType, id_number || '');
  if (!formatCheck.valid) {
    res.status(400).json({ verified: false, error: formatCheck.error });
    return;
  }

  const ageCheck = parseDobAndCalculateAge(dob || '');
  if (!ageCheck.valid || ageCheck.age === undefined) {
    res.status(400).json({ verified: false, error: ageCheck.error });
    return;
  }

  if (ageCheck.age < 18) {
    res.status(403).json({
      verified: false,
      ageRevoked: true,
      age: ageCheck.age,
      error: `Age not enough to check-in (Guest is ${ageCheck.age} years old — minimum 18 required). Check-in revoked.`,
    });
    return;
  }

  const kycStatus = getKycProviderStatus();
  if (kycStatus.configured) {
    if (selectedType === 'Aadhaar Card') {
      res.status(400).json({
        verified: false,
        requiresAadhaarOtp: true,
        error: `Live Aadhaar verification on ${kycStatus.provider.toUpperCase()} requires Guest OTP. Use the "Aadhaar OTP (Paid API)" tab.`,
      });
      return;
    }

    const ext = await verifyDocumentViaProvider({
      id_type: selectedType,
      id_number: formatCheck.normalized,
      full_name: (full_name || '').trim(),
      dob: ageCheck.isoDob!,
    });

    if (!ext.verified) {
      logKycAudit({
        hotelId,
        provider: ext.provider,
        env: kycStatus.env,
        idType: selectedType,
        idNumber: formatCheck.normalized,
        mode: 'paid_doc_api',
        status: 'rejected',
        billable: false,
        performedBy: req.user?.full_name,
        errorReason: ext.error,
      });
      res.status(400).json({
        verified: false,
        error: ext.error || `Not Verified: ${selectedType} does not exist or did not match official records.`,
      });
      return;
    }

    if (full_name && full_name.trim() && ext.officialName && !namesMatch(full_name, ext.officialName)) {
      logKycAudit({
        hotelId,
        provider: ext.provider,
        env: kycStatus.env,
        idType: selectedType,
        idNumber: formatCheck.normalized,
        mode: 'paid_doc_api',
        status: 'rejected',
        billable: true,
        verifiedName: ext.officialName,
        performedBy: req.user?.full_name,
        errorReason: 'Name mismatch',
      });
      res.status(400).json({
        verified: false,
        error: `Name mismatch: entered "${full_name.trim()}" does not match official ${selectedType} record "${ext.officialName}".`,
      });
      return;
    }

    // Re-check authoritative DOB if provider returned one
    const officialAgeCheck = ext.officialDob ? parseDobAndCalculateAge(ext.officialDob) : ageCheck;
    const finalAge = officialAgeCheck.valid && officialAgeCheck.age !== undefined ? officialAgeCheck.age : ageCheck.age;
    const finalDob = officialAgeCheck.valid && officialAgeCheck.isoDob ? officialAgeCheck.isoDob : ageCheck.isoDob!;
    if (finalAge < 18) {
      logKycAudit({
        hotelId,
        provider: ext.provider,
        env: kycStatus.env,
        idType: selectedType,
        idNumber: formatCheck.normalized,
        mode: 'paid_doc_api',
        status: 'age_revoked',
        billable: true,
        ageChecked: finalAge,
        verifiedName: ext.officialName,
        performedBy: req.user?.full_name,
        errorReason: 'Official DOB under 18',
      });
      res.status(403).json({
        verified: false,
        ageRevoked: true,
        age: finalAge,
        error: `Age not enough to check-in (Official DOB confirms ${finalAge} years — minimum 18 required). Check-in revoked.`,
      });
      return;
    }

    logKycAudit({
      hotelId,
      provider: ext.provider,
      env: kycStatus.env,
      idType: selectedType,
      idNumber: formatCheck.normalized,
      mode: 'paid_doc_api',
      status: 'verified',
      billable: true,
      ageChecked: finalAge,
      verifiedName: ext.officialName,
      performedBy: req.user?.full_name,
    });

    res.json({
      verified: true,
      cryptographicallyVerified: true,
      verificationScope: 'PAID_KYC_API',
      verificationLabel: `Verified via ${ext.provider.toUpperCase()} (${kycStatus.env.toUpperCase()} • ${selectedType})`,
      lockFields: true,
      age: finalAge,
      autofill: {
        full_name: ext.officialName || (full_name || '').trim(),
        dob: finalDob,
        id_type: selectedType,
        id_number: formatCheck.normalized,
        address: ext.officialAddress || '',
        pincode: ext.officialPincode || '',
        district: ext.officialDistrict || '',
        state: ext.officialState || '',
      },
    });
    return;
  }

  // Free Mode: Format + UIDAI Verhoeff Checksum (Aadhaar) + 18+ Age Check ONLY (never falsifies verified=true)
  res.json({
    verified: false,
    formatAndAgeValid: true,
    cryptographicallyVerified: false,
    verificationScope: 'FORMAT_AND_AGE_ONLY',
    verificationLabel:
      selectedType === 'Aadhaar Card'
        ? 'Format, Verhoeff Checksum & 18+ Age Validated (Not UIDAI-signed — use Aadhaar OTP Paid API or Secure QR for official verification)'
        : `${selectedType} Official Format & 18+ Age Validated (Live Govt API not configured)`,
    lockFields: true,
    age: ageCheck.age,
    autofill: {
      full_name: (full_name || '').trim(),
      dob: ageCheck.isoDob,
      id_type: selectedType,
      id_number: formatCheck.normalized,
    },
  });
});
