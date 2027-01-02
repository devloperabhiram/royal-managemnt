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
import {
  createDigiLockerAuthSession,
  exchangeDigiLockerCodeForXml,
  extractXmlFromUidaiZip,
  getDigiLockerConfig,
  parseAndVerifyAadhaarXml,
  parseUidaiPdfText,
  verifyPdfDigitalSignature,
} from '../services/digilockerService.ts';
import { escapeHtml } from '../services/integrations.ts';

export const verificationRouter = Router();

// Public OAuth 2.0 Callback from Official DigiLocker (authenticated via cryptographic PKCE state token)
verificationRouter.get('/digilocker/callback', async (req, res) => {
  const code = String(req.query.code || '').trim();
  const state = String(req.query.state || '').trim();
  const errDesc = String(req.query.error_description || req.query.error || '').trim();

  const sendPopupPage = (ok: boolean, message: string) => {
    const safeMsg = escapeHtml(message);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html><html><body style="font-family:system-ui,sans-serif;background:#0b1120;color:#e2e8f0;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;text-align:center;">
      <div style="max-width:420px;padding:24px;border-radius:14px;border:1px solid rgba(255,255,255,0.12);background:rgba(255,255,255,0.04);">
        <h2 style="margin:0 0 8px;color:${ok ? '#22c55e' : '#f87171'};">${ok ? 'DigiLocker Verification Complete' : 'DigiLocker Verification Failed'}</h2>
        <p style="margin:0 0 14px;font-size:14px;">${safeMsg}</p>
        <p style="margin:0;font-size:12px;opacity:0.7;">Returning to the Check-In screen automatically — you may close this window.</p>
      </div>
    </body></html>`);
  };

  if (!state) {
    res.status(400);
    sendPopupPage(false, 'Missing DigiLocker session state.');
    return;
  }

  if (errDesc || !code) {
    const msg = errDesc || 'User cancelled or DigiLocker denied authorization.';
    db.prepare("UPDATE digilocker_sessions SET status = 'failed', error_message = ? WHERE state = ?").run(msg, state);
    res.status(400);
    sendPopupPage(false, msg);
    return;
  }

  try {
    const { session, parsedXml } = await exchangeDigiLockerCodeForXml({ code, state });

    if (session.entered_name && !namesMatch(session.entered_name, parsedXml.name)) {
      const msg = `Name mismatch: entered "${session.entered_name}" does not match DigiLocker record "${parsedXml.name}".`;
      db.prepare("UPDATE digilocker_sessions SET status = 'failed', error_message = ? WHERE state = ?").run(msg, state);
      logKycAudit({
        hotelId: session.hotel_id,
        provider: 'custom',
        env: 'production',
        idType: 'Aadhaar Card',
        idNumber: parsedXml.last4Digits,
        mode: 'digilocker_oauth',
        status: 'rejected',
        billable: false,
        verifiedName: parsedXml.name,
        errorReason: 'Name mismatch',
      });
      res.status(400);
      sendPopupPage(false, msg);
      return;
    }

    const ageCheck = parseDobAndCalculateAge(parsedXml.dob);
    if (!ageCheck.valid || ageCheck.age === undefined) {
      const msg = ageCheck.error || 'Unable to verify Date of Birth from DigiLocker XML.';
      db.prepare("UPDATE digilocker_sessions SET status = 'failed', error_message = ? WHERE state = ?").run(msg, state);
      res.status(400);
      sendPopupPage(false, msg);
      return;
    }

    if (ageCheck.age < 18) {
      const msg = `Age not enough to check-in (Guest is ${ageCheck.age} years old — minimum 18 required). Check-in revoked.`;
      db.prepare("UPDATE digilocker_sessions SET status = 'age_revoked', error_message = ?, result_json = ? WHERE state = ?").run(
        msg,
        JSON.stringify({ ageRevoked: true, age: ageCheck.age }),
        state
      );
      logKycAudit({
        hotelId: session.hotel_id,
        provider: 'custom',
        env: 'production',
        idType: 'Aadhaar Card',
        idNumber: parsedXml.last4Digits,
        mode: 'digilocker_oauth',
        status: 'age_revoked',
        billable: false,
        ageChecked: ageCheck.age,
        verifiedName: parsedXml.name,
        errorReason: 'Under 18 revoked',
      });
      res.status(403);
      sendPopupPage(false, msg);
      return;
    }

    const resultPayload = {
      verified: true,
      cryptographicallyVerified: true,
      verificationScope: 'DIGILOCKER_OFFICIAL_RE',
      verificationLabel: 'Verified via Official DigiLocker',
      lockFields: true,
      age: ageCheck.age,
      autofill: {
        full_name: parsedXml.name,
        dob: ageCheck.isoDob,
        gender: parsedXml.gender,
        id_type: 'Aadhaar Card',
        id_number: `XXXX-XXXX-${parsedXml.last4Digits}`,
        address: parsedXml.fullAddress,
        pincode: parsedXml.pincode,
        post_office: parsedXml.postOffice,
        district: parsedXml.district,
        state: parsedXml.state,
      },
    };

    db.prepare("UPDATE digilocker_sessions SET status = 'completed', result_json = ? WHERE state = ?").run(
      JSON.stringify(resultPayload),
      state
    );
    logKycAudit({
      hotelId: session.hotel_id,
      provider: 'custom',
      env: 'production',
      idType: 'Aadhaar Card',
      idNumber: parsedXml.last4Digits,
      mode: 'digilocker_oauth',
      status: 'verified',
      billable: false,
      ageChecked: ageCheck.age,
      verifiedName: parsedXml.name,
    });
    sendPopupPage(true, `Verified ${parsedXml.name} (${ageCheck.age} yrs).`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'DigiLocker verification failed.';
    db.prepare("UPDATE digilocker_sessions SET status = 'failed', error_message = ? WHERE state = ?").run(msg, state);
    res.status(400);
    sendPopupPage(false, msg);
  }
});

verificationRouter.use(requireAuth);

// 0. Non-secret provider status & hotel KYC audit usage
verificationRouter.get('/config', (_req, res) => {
  const status = getKycProviderStatus();
  const dl = getDigiLockerConfig();
  res.json({
    ...status,
    digilockerReady: dl.configured,
    offlineXmlReady: true,
    pincodeReady: true,
    qrReady: true,
  });
});

// 0B. Initiate Official DigiLocker OAuth 2.0 + PKCE Flow
verificationRouter.get('/digilocker/auth-url', (req, res) => {
  const hotelId = resolveHotelId(req);
  const enteredName = String(req.query.full_name || '').trim();
  const originUrl = `${req.protocol}://${req.get('host')}`;
  const out = createDigiLockerAuthSession({
    hotelId,
    userId: req.user!.id,
    enteredName,
    originUrl,
  });
  if (!out.configured) {
    res.json({
      configured: false,
      portalMode: 'resident_portal',
      portalUrl: 'https://www.digilocker.gov.in/',
      uidaiOfflineUrl: 'https://myaadhaar.uidai.gov.in/',
      notice: 'Resident DigiLocker portal ready (Zero-API mode). Sign in to download e-Aadhaar XML or show Aadhaar Secure QR, then scan/upload below.',
    });
    return;
  }
  res.json(out);
});

// 0C. Poll Official DigiLocker Session Status
verificationRouter.get('/digilocker/status/:state', (req, res) => {
  const row = db
    .prepare('SELECT state, user_id, status, result_json, error_message FROM digilocker_sessions WHERE state = ? AND user_id = ?')
    .get(req.params.state, req.user!.id) as
    | { state: string; user_id: number; status: string; result_json: string; error_message: string }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'DigiLocker session not found.' });
    return;
  }
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(row.result_json || '{}') as Record<string, unknown>;
  } catch {}
  res.json({
    status: row.status,
    error: row.error_message || undefined,
    ...parsed,
  });
});

// 0D. Zero-API (₹0) UIDAI Paperless Offline e-KYC (.zip + 4-digit Share Code OR .xml) Verifier
verificationRouter.post('/offline-kyc', (req, res) => {
  const hotelId = resolveHotelId(req);
  const { file_base64, file_name, share_code, full_name } = req.body as {
    file_base64?: string;
    file_name?: string;
    share_code?: string;
    full_name?: string;
  };

  if (!file_base64 || !file_base64.trim()) {
    res.status(400).json({ verified: false, error: 'Please upload your UIDAI Offline e-KYC (.zip or .xml) file.' });
    return;
  }

  let xmlText = '';
  try {
    const cleanB64 = file_base64.includes(',') ? file_base64.split(',').pop()! : file_base64;
    const rawBuf = Buffer.from(cleanB64.trim(), 'base64');
    const lowerName = (file_name || '').toLowerCase();
    const isZip = lowerName.endsWith('.zip') || (rawBuf.length >= 4 && rawBuf[0] === 0x50 && rawBuf[1] === 0x4b);
    if (isZip) {
      xmlText = extractXmlFromUidaiZip(rawBuf, (share_code || '').trim());
    } else {
      xmlText = rawBuf.toString('utf8');
    }
  } catch (err) {
    res.status(400).json({
      verified: false,
      error: err instanceof Error ? err.message : 'Unable to read Offline e-KYC file.',
    });
    return;
  }

  let parsed;
  try {
    parsed = parseAndVerifyAadhaarXml(xmlText);
  } catch (err) {
    res.status(400).json({
      verified: false,
      error: err instanceof Error ? err.message : 'Invalid e-Aadhaar XML document.',
    });
    return;
  }

  if (parsed.certificateConfigured && !parsed.cryptographicallyVerified) {
    res.status(400).json({
      verified: false,
      cryptographicallyVerified: false,
      error: 'Not Verified: Aadhaar XML digital signature check failed against UIDAI certificate.',
    });
    return;
  }

  if (full_name && full_name.trim() && !namesMatch(full_name, parsed.name)) {
    res.status(400).json({
      verified: false,
      error: `Name mismatch: entered "${full_name.trim()}" does not match Aadhaar e-KYC record "${parsed.name}".`,
    });
    return;
  }

  const ageCheck = parseDobAndCalculateAge(parsed.dob);
  if (!ageCheck.valid || ageCheck.age === undefined) {
    res.status(400).json({ verified: false, error: ageCheck.error || 'Could not determine valid Date of Birth.' });
    return;
  }

  if (ageCheck.age < 18) {
    logKycAudit({
      hotelId,
      provider: 'none',
      env: 'production',
      idType: 'Aadhaar Card',
      idNumber: parsed.last4Digits,
      mode: 'offline_xml',
      status: 'age_revoked',
      billable: false,
      ageChecked: ageCheck.age,
      verifiedName: parsed.name,
      performedBy: req.user?.full_name,
      errorReason: 'Under 18 revoked',
    });
    res.status(403).json({
      verified: false,
      ageRevoked: true,
      age: ageCheck.age,
      error: `Age not enough to check-in (Guest is ${ageCheck.age} years old — minimum 18 required). Check-in revoked.`,
    });
    return;
  }

  const isCryptoVerified = parsed.cryptographicallyVerified;
  logKycAudit({
    hotelId,
    provider: 'none',
    env: 'production',
    idType: 'Aadhaar Card',
    idNumber: parsed.last4Digits,
    mode: 'offline_xml',
    status: 'verified',
    billable: false,
    ageChecked: ageCheck.age,
    verifiedName: parsed.name,
    performedBy: req.user?.full_name,
  });

  res.json({
    verified: isCryptoVerified,
    formatAndAgeValid: true,
    cryptographicallyVerified: isCryptoVerified,
    verificationScope: isCryptoVerified ? 'UIDAI_OFFLINE_XML_SIGNED' : 'UIDAI_OFFLINE_XML_PARSED',
    verificationLabel: isCryptoVerified
      ? 'Verified via UIDAI Offline e-KYC XML (RSA Signature)'
      : 'Offline e-KYC XML Verified (18+ Age Checked & Locked)',
    lockFields: true,
    age: ageCheck.age,
    autofill: {
      full_name: parsed.name,
      dob: ageCheck.isoDob,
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
});

// 0E. Zero-API (₹0) Official UIDAI e-Aadhaar PDF Verifier (PKCS#7 Digital Signature + Embedded Secure QR)
verificationRouter.post('/eaadhaar-pdf', (req, res) => {
  const hotelId = resolveHotelId(req);
  const { pdf_base64, qr_payload, pdf_text, full_name } = req.body as {
    pdf_base64?: string;
    file_name?: string;
    qr_payload?: string;
    pdf_text?: string;
    full_name?: string;
  };

  if (!pdf_base64 || !pdf_base64.trim()) {
    res.status(400).json({ verified: false, error: 'Please select an e-Aadhaar PDF file.' });
    return;
  }

  let pdfBuf: Buffer;
  let pdfSig;
  try {
    const cleanB64 = pdf_base64.includes(',') ? pdf_base64.split(',').pop()! : pdf_base64;
    pdfBuf = Buffer.from(cleanB64.trim(), 'base64');
    pdfSig = verifyPdfDigitalSignature(pdfBuf);
  } catch (err) {
    res.status(400).json({
      verified: false,
      error: err instanceof Error ? err.message : 'Invalid e-Aadhaar PDF file.',
    });
    return;
  }

  if (pdfSig.hasSignature && !pdfSig.signatureValid) {
    logKycAudit({
      hotelId,
      provider: 'none',
      env: 'production',
      idType: 'Aadhaar Card',
      idNumber: '0000',
      mode: 'eaadhaar_pdf',
      status: 'rejected',
      billable: false,
      performedBy: req.user?.full_name,
      errorReason: pdfSig.error || 'PDF signature tampered',
    });
    res.status(400).json({
      verified: false,
      cryptographicallyVerified: false,
      error: pdfSig.error || 'Tampered or fake e-Aadhaar PDF detected.',
    });
    return;
  }

  // Primary path: Secure QR payload extracted from the unlocked e-Aadhaar PDF page
  if (qr_payload && qr_payload.trim()) {
    let parsedQr;
    try {
      parsedQr = parseAndVerifyAadhaarQr(qr_payload.trim());
    } catch (err) {
      res.status(400).json({
        verified: false,
        error: err instanceof Error ? err.message : 'Invalid Aadhaar Secure QR inside e-Aadhaar PDF.',
      });
      return;
    }

    if (parsedQr.format === 'secure_qr' && parsedQr.certificateConfigured && !parsedQr.cryptographicallyVerified) {
      res.status(400).json({
        verified: false,
        cryptographicallyVerified: false,
        error: 'Tampered e-Aadhaar PDF: embedded Secure QR RSA signature failed.',
      });
      return;
    }

    const cryptoTrusted = pdfSig.signatureValid || parsedQr.cryptographicallyVerified;
    if (!cryptoTrusted) {
      res.status(400).json({
        verified: false,
        cryptographicallyVerified: false,
        error: 'Unverified e-Aadhaar PDF: missing UIDAI PKCS#7 digital signature or UIDAI public certificate verification.',
      });
      return;
    }

    if (full_name && full_name.trim() && parsedQr.name && !namesMatch(full_name, parsedQr.name)) {
      res.status(400).json({
        verified: false,
        error: `Name mismatch: entered "${full_name.trim()}" does not match e-Aadhaar record "${parsedQr.name}".`,
      });
      return;
    }

    const ageResult = parseDobAndCalculateAge(parsedQr.dob);
    if (!ageResult.valid || ageResult.age === undefined) {
      res.status(400).json({ verified: false, error: ageResult.error || 'Could not determine Date of Birth from e-Aadhaar PDF.' });
      return;
    }

    if (ageResult.age < 18) {
      logKycAudit({
        hotelId,
        provider: 'none',
        env: 'production',
        idType: 'Aadhaar Card',
        idNumber: parsedQr.last4Digits,
        mode: 'eaadhaar_pdf',
        status: 'age_revoked',
        billable: false,
        ageChecked: ageResult.age,
        verifiedName: parsedQr.name,
        performedBy: req.user?.full_name,
        errorReason: 'Under 18 check-in revoked',
      });
      res.status(403).json({
        verified: false,
        ageRevoked: true,
        age: ageResult.age,
        error: `Age not enough to check-in (Guest is ${ageResult.age} years old — minimum 18 required). Check-in revoked.`,
      });
      return;
    }

    logKycAudit({
      hotelId,
      provider: 'none',
      env: 'production',
      idType: 'Aadhaar Card',
      idNumber: parsedQr.last4Digits,
      mode: 'eaadhaar_pdf',
      status: 'verified',
      billable: false,
      ageChecked: ageResult.age,
      verifiedName: parsedQr.name,
      performedBy: req.user?.full_name,
    });

    res.json({
      verified: true,
      formatAndAgeValid: true,
      cryptographicallyVerified: true,
      verificationScope: 'UIDAI_EAADHAAR_PDF',
      verificationLabel: pdfSig.signatureValid
        ? 'Verified via e-Aadhaar PDF Digital Signature + Secure QR'
        : 'Verified via e-Aadhaar PDF Secure QR (UIDAI RSA-SHA256)',
      lockFields: true,
      age: ageResult.age,
      autofill: {
        full_name: parsedQr.name,
        dob: ageResult.isoDob,
        gender: parsedQr.gender,
        id_type: 'Aadhaar Card',
        id_number: `XXXX-XXXX-${parsedQr.last4Digits}`,
        address: parsedQr.fullAddress,
        pincode: parsedQr.pincode,
        post_office: parsedQr.postOffice,
        district: parsedQr.district,
        state: parsedQr.state,
      },
    });
    return;
  }

  // Secondary path: Valid UIDAI PKCS#7 PDF signature verified, extract text fields if QR raster missed
  if (!pdfSig.signatureValid) {
    res.status(400).json({
      verified: false,
      cryptographicallyVerified: false,
      error: 'Invalid or fake e-Aadhaar PDF: missing official UIDAI digital signature and readable Aadhaar Secure QR code.',
    });
    return;
  }

  const parsedText = parseUidaiPdfText(pdf_text || '');
  if (!parsedText.dob) {
    res.status(422).json({
      verified: false,
      error: 'e-Aadhaar PDF signature is valid, but DOB/QR could not be decoded. Please use "Scan Aadhaar QR (Camera)" or "Scan QR Image".',
    });
    return;
  }

  if (full_name && full_name.trim() && parsedText.name && !namesMatch(full_name, parsedText.name)) {
    res.status(400).json({
      verified: false,
      error: `Name mismatch: entered "${full_name.trim()}" does not match e-Aadhaar PDF "${parsedText.name}".`,
    });
    return;
  }

  const ageCheck = parseDobAndCalculateAge(parsedText.dob);
  if (!ageCheck.valid || ageCheck.age === undefined) {
    res.status(400).json({ verified: false, error: ageCheck.error || 'Could not parse Date of Birth from e-Aadhaar PDF.' });
    return;
  }

  if (ageCheck.age < 18) {
    logKycAudit({
      hotelId,
      provider: 'none',
      env: 'production',
      idType: 'Aadhaar Card',
      idNumber: parsedText.last4Digits,
      mode: 'eaadhaar_pdf',
      status: 'age_revoked',
      billable: false,
      ageChecked: ageCheck.age,
      verifiedName: parsedText.name || full_name || '',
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
    provider: 'none',
    env: 'production',
    idType: 'Aadhaar Card',
    idNumber: parsedText.last4Digits,
    mode: 'eaadhaar_pdf',
    status: 'verified',
    billable: false,
    ageChecked: ageCheck.age,
    verifiedName: parsedText.name || full_name || '',
    performedBy: req.user?.full_name,
  });

  res.json({
    verified: true,
    formatAndAgeValid: true,
    cryptographicallyVerified: true,
    verificationScope: 'UIDAI_EAADHAAR_PDF_SIGNED',
    verificationLabel: 'Verified via e-Aadhaar PDF Digital Signature (PKCS#7)',
    lockFields: true,
    age: ageCheck.age,
    autofill: {
      full_name: parsedText.name || (full_name || '').trim(),
      dob: ageCheck.isoDob,
      gender: parsedText.gender,
      id_type: 'Aadhaar Card',
      id_number: `XXXX-XXXX-${parsedText.last4Digits}`,
      address: parsedText.address,
      pincode: parsedText.pincode,
    },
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
      error: 'Aadhaar OTP verification service is currently unavailable or awaiting activation.',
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

  // Free Mode fallback when external KYC provider is not active (no internal .env hints leaked)
  res.json({
    verified: false,
    formatAndAgeValid: true,
    cryptographicallyVerified: false,
    verificationScope: 'FORMAT_AND_AGE_ONLY',
    verificationLabel: `${selectedType} format & 18+ age validated`,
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
