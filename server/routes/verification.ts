import { Router } from 'express';
import { requireAuth } from '../middleware/auth.ts';
import {
  callExternalKycGateway,
  lookupIndianPincode,
  namesMatch,
  parseAndVerifyAadhaarQr,
  parseDobAndCalculateAge,
  validateGovtIdFormat,
} from '../services/verificationEngine.ts';

export const verificationRouter = Router();
verificationRouter.use(requireAuth);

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

// 2. Identity Verification Endpoint (Aadhaar Secure QR Cryptographic Verify OR Govt ID Format + 18+ Age Check)
verificationRouter.post('/identity', async (req, res) => {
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
          'UIDAI official public certificate (.cer/.pem) is not configured on the server yet, so cryptographic authenticity cannot be confirmed. Place UIDAI .cer in server/certs/uidai/ or set UIDAI_PUBLIC_CERTS_PEM.',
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
          'Legacy Aadhaar XML QR does not carry a UIDAI cryptographic signature. Please scan a newer Secure QR code or use manual ID + DOB verification.',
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

  // --- PATH B: MANUAL GOVT ID CHECK (FORMAT / CHECKSUM / OPTIONAL EXTERNAL KYC / 18+ AGE) ---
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

  // Optional external licensed KYC gateway if configured via KYC_API_URL + KYC_API_KEY
  const ext = await callExternalKycGateway({
    id_type: selectedType,
    id_number: formatCheck.normalized,
    full_name: (full_name || '').trim(),
    dob: ageCheck.isoDob!,
  });

  if (ext.configured) {
    if (!ext.verified) {
      res.status(400).json({
        verified: false,
        error: ext.error || 'Not Verified: ID number or details did not match official KYC records.',
      });
      return;
    }
    if (full_name && full_name.trim() && ext.officialName && !namesMatch(full_name, ext.officialName)) {
      res.status(400).json({
        verified: false,
        error: `Name mismatch: entered "${full_name.trim()}" does not match official ID record.`,
      });
      return;
    }
    res.json({
      verified: true,
      cryptographicallyVerified: true,
      verificationScope: 'EXTERNAL_LICENSED_KYC',
      verificationLabel: `Verified via KYC Gateway (${selectedType})`,
      lockFields: true,
      age: ageCheck.age,
      autofill: {
        full_name: ext.officialName || (full_name || '').trim(),
        dob: ageCheck.isoDob,
        id_type: selectedType,
        id_number: formatCheck.normalized,
        address: ext.officialAddress || '',
        pincode: ext.officialPincode || '',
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
        ? 'Format, Verhoeff Checksum & 18+ Age Validated (Not UIDAI-signed — scan Aadhaar Secure QR or connect KYC API for official verification)'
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
