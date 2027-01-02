import React, { useState, useEffect, useCallback, useRef } from 'react';
import jsQR from 'jsqr';
import {
  ShieldCheck,
  ShieldAlert,
  Lock,
  MapPin,
  Search,
  CheckCircle2,
  XCircle,
  RotateCcw,
  Upload,
  ExternalLink,
  FileCheck2,
  ArrowRight,
  ArrowLeft,
} from 'lucide-react';
import { api } from '../api/client.ts';

export type CheckInStep = 'ask' | 'download' | 'form';

export function CheckInAadhaarGate({
  step,
  onStepChange,
  onCancel,
  children,
}: {
  step: CheckInStep;
  onStepChange: (s: CheckInStep) => void;
  onCancel: () => void;
  children: React.ReactNode;
}) {
  if (step === 'ask') {
    return (
      <>
        <div className="modal-body" style={{ display: 'grid', gap: 16, padding: '22px 20px' }}>
          <div style={{ display: 'grid', gap: 6 }}>
            <strong style={{ fontSize: '0.98rem', display: 'flex', alignItems: 'center', gap: 8 }}>
              <ShieldCheck size={18} style={{ color: 'var(--gold-accent, #d4af37)' }} />
              Does the Guest have e-Aadhaar ready?
            </strong>
            <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-muted)' }}>
              Confirm whether the guest already has their e-Aadhaar PDF or Offline e-KYC (.zip / .xml) available for instant verification and 18+ age check.
            </p>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <button type="button" className="btn btn-gold" onClick={() => onStepChange('form')}>
              Yes, Have e-Aadhaar <ArrowRight size={15} />
            </button>
            <button type="button" className="btn btn-outline" onClick={() => onStepChange('download')}>
              No, Download e-Aadhaar
            </button>
          </div>
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-outline" onClick={onCancel}>Cancel</button>
        </div>
      </>
    );
  }

  if (step === 'download') {
    return (
      <>
        <div className="modal-body" style={{ display: 'grid', gap: 14, padding: '20px' }}>
          <div style={{ display: 'grid', gap: 4 }}>
            <strong style={{ fontSize: '0.96rem', display: 'flex', alignItems: 'center', gap: 8 }}>
              <ExternalLink size={17} style={{ color: 'var(--gold-accent, #d4af37)' }} />
              Download e-Aadhaar / DigiLocker / Offline e-KYC
            </strong>
            <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-muted)' }}>
              Open any official government portal below to download the guest&apos;s e-Aadhaar PDF or Offline e-KYC (.zip), then click <strong>Next</strong> to enter details and verify.
            </p>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <a
              href="https://www.digilocker.gov.in/"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-gold btn-sm"
              style={{ textDecoration: 'none' }}
            >
              <ExternalLink size={14} /> DigiLocker Portal
            </a>
            <a
              href="https://myaadhaar.uidai.gov.in/"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-outline btn-sm"
              style={{ textDecoration: 'none' }}
            >
              <ExternalLink size={14} /> myAadhaar (.zip / QR)
            </a>
            <a
              href="https://myaadhaar.uidai.gov.in/"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-outline btn-sm"
              style={{ textDecoration: 'none' }}
            >
              <ExternalLink size={14} /> Download e-Aadhaar
            </a>
          </div>

          <div
            style={{
              padding: '10px 12px',
              borderRadius: 8,
              border: '1px dashed var(--border-subtle)',
              background: 'rgba(255,255,255,0.02)',
              fontSize: '0.8rem',
              color: 'var(--text-muted)',
              display: 'grid',
              gap: 4,
            }}
          >
            <div><strong>Steps:</strong> Sign in with Aadhaar + Captcha + OTP → Download <strong>e-Aadhaar PDF</strong> or <strong>Offline e-KYC (.zip)</strong>.</div>
            <div><strong>e-Aadhaar PDF Password:</strong> First 4 CAPITAL letters of Name + Year of Birth (<code>YYYY</code>), e.g. <code>ABHI1998</code>.</div>
          </div>
        </div>
        <div className="modal-footer" style={{ justifyContent: 'space-between' }}>
          <button type="button" className="btn btn-outline" onClick={() => onStepChange('ask')}>
            <ArrowLeft size={14} /> Back
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-outline" onClick={onCancel}>Cancel</button>
            <button type="button" className="btn btn-gold" onClick={() => onStepChange('form')}>
              Next <ArrowRight size={14} />
            </button>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <div style={{ padding: '6px 20px 0', display: 'flex', justifyContent: 'flex-end' }}>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          style={{ fontSize: '0.75rem', padding: '3px 9px' }}
          onClick={() => onStepChange('download')}
        >
          <ExternalLink size={12} /> Download e-Aadhaar / DigiLocker
        </button>
      </div>
      {children}
    </>
  );
}

export interface GuestVerificationState {
  fullName: string;
  idType: string;
  idNumber: string;
  dob: string;
  gender: string;
  address: string;
  pincode: string;
  postOffice: string;
  district: string;
  state: string;
  verified: boolean;
  formatAndAgeValid: boolean;
  cryptographicallyVerified: boolean;
  verificationScope: string;
  verificationLabel: string;
  locked: boolean;
  ageRevoked: boolean;
  ageRevokeReason: string;
  age: number | null;
}

interface PincodePlace {
  name: string;
  branchType: string;
  deliveryStatus: string;
  block: string;
  district: string;
  state: string;
  pincode: string;
  formattedAddress: string;
}

interface VerifyResponse {
  verified: boolean;
  formatAndAgeValid?: boolean;
  cryptographicallyVerified?: boolean;
  verificationScope?: string;
  verificationLabel?: string;
  lockFields?: boolean;
  ageRevoked?: boolean;
  age?: number;
  error?: string;
  autofill?: {
    full_name?: string;
    dob?: string;
    gender?: string;
    id_type?: string;
    id_number?: string;
    address?: string;
    pincode?: string;
    post_office?: string;
    district?: string;
    state?: string;
  };
}

interface Props {
  value: GuestVerificationState;
  onChange: React.Dispatch<React.SetStateAction<GuestVerificationState>>;
  allowNameInput?: boolean;
}

export function createEmptyVerificationState(initialName = ''): GuestVerificationState {
  return {
    fullName: initialName,
    idType: 'Aadhaar Card',
    idNumber: '',
    dob: '',
    gender: '',
    address: '',
    pincode: '',
    postOffice: '',
    district: '',
    state: '',
    verified: false,
    formatAndAgeValid: false,
    cryptographicallyVerified: false,
    verificationScope: '',
    verificationLabel: '',
    locked: false,
    ageRevoked: false,
    ageRevokeReason: '',
    age: null,
  };
}

export function GuestVerificationPanel({ value, onChange, allowNameInput = true }: Props) {
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState('');
  const [verifyNotice, setVerifyNotice] = useState('');

  // Aadhaar OTP state
  const [otpRefId, setOtpRefId] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpMaskedHint, setOtpMaskedHint] = useState('');

  // Direct Official DigiLocker OAuth state
  const [dlBusy, setDlBusy] = useState(false);
  const [dlReady, setDlReady] = useState(false);
  const [otpReady, setOtpReady] = useState(false);
  const dlPollRef = useRef<number | null>(null);
  const dlPopupRef = useRef<Window | null>(null);

  // Offline e-KYC (.zip / .xml) state — zero API calls required
  const [offlineFileB64, setOfflineFileB64] = useState('');
  const [offlineFileName, setOfflineFileName] = useState('');
  const [offlineShareCode, setOfflineShareCode] = useState('');
  const [offlineBusy, setOfflineBusy] = useState(false);

  // e-Aadhaar PDF (.pdf + NAME4+YYYY password) state
  const [pdfFileB64, setPdfFileB64] = useState('');
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [pdfFileName, setPdfFileName] = useState('');
  const [pdfPassword, setPdfPassword] = useState('');
  const [pdfBusy, setPdfBusy] = useState(false);

  // Pincode lookup state
  const [pinLoading, setPinLoading] = useState(false);
  const [pinError, setPinError] = useState('');
  const [pinPlaces, setPinPlaces] = useState<PincodePlace[]>([]);
  const lastFetchedPin = useRef('');

  useEffect(() => {
    api<{ configured: boolean; digilockerReady?: boolean }>('/api/verify/config')
      .then(cfg => {
        setDlReady(Boolean(cfg.digilockerReady));
        setOtpReady(Boolean(cfg.configured));
      })
      .catch(() => {
        setDlReady(false);
        setOtpReady(false);
      });

    return () => {
      if (dlPollRef.current) window.clearInterval(dlPollRef.current);
    };
  }, []);

  const applySuccessResponse = useCallback(
    (data: VerifyResponse, fallbackLabel: string) => {
      const af = data.autofill || {};
      onChange(prev => ({
        ...prev,
        fullName: af.full_name || prev.fullName,
        dob: af.dob || prev.dob,
        gender: af.gender || prev.gender,
        idType: af.id_type || prev.idType,
        idNumber: af.id_number || prev.idNumber,
        address: af.address || prev.address,
        pincode: af.pincode || prev.pincode,
        postOffice: af.post_office || prev.postOffice,
        district: af.district || prev.district,
        state: af.state || prev.state,
        verified: Boolean(data.verified),
        formatAndAgeValid: Boolean(data.formatAndAgeValid || data.verified),
        cryptographicallyVerified: Boolean(data.cryptographicallyVerified),
        verificationScope: data.verificationScope || '',
        verificationLabel: data.verificationLabel || fallbackLabel,
        locked: Boolean(data.lockFields ?? true),
        ageRevoked: false,
        ageRevokeReason: '',
        age: data.age ?? prev.age,
      }));
      setVerifyNotice(data.verificationLabel || fallbackLabel);
    },
    [onChange]
  );

  const applyAgeRevoke = useCallback(
    (errorMsg: string, ageVal?: number) => {
      onChange(prev => ({
        ...prev,
        verified: false,
        formatAndAgeValid: false,
        locked: false,
        ageRevoked: true,
        ageRevokeReason: errorMsg || 'Age not enough to check-in (minimum 18 years required). Check-in revoked.',
        age: ageVal ?? null,
      }));
      setVerifyError(errorMsg || 'Age not enough to check-in. Check-in revoked.');
    },
    [onChange]
  );

  const pollDigiLockerState = useCallback(
    async (stateToken: string) => {
      try {
        const st = await api<VerifyResponse & { status: string }>(`/api/verify/digilocker/status/${encodeURIComponent(stateToken)}`);
        if (st.status === 'pending') return false;
        if (dlPollRef.current) {
          window.clearInterval(dlPollRef.current);
          dlPollRef.current = null;
        }
        try {
          if (dlPopupRef.current && !dlPopupRef.current.closed) {
            dlPopupRef.current.close();
          }
        } catch {
          // Ignore popup close restriction
        }
        dlPopupRef.current = null;
        setDlBusy(false);

        if (st.status === 'age_revoked' || st.ageRevoked) {
          applyAgeRevoke(st.error || 'Age not enough to check-in. Check-in revoked.', st.age);
          return true;
        }
        if (st.status === 'completed' && st.verified) {
          applySuccessResponse(st, 'Verified via Official DigiLocker');
          return true;
        }
        setVerifyError(st.error || 'DigiLocker verification did not complete.');
        return true;
      } catch {
        return false;
      }
    },
    [applyAgeRevoke, applySuccessResponse]
  );

  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin) return;
      const d = ev.data as { type?: string; state?: string } | null;
      if (d?.type === 'digilocker_result' && d.state) {
        void pollDigiLockerState(d.state);
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [pollDigiLockerState]);

  const handleStartDigiLocker = async () => {
    setDlBusy(true);
    setVerifyError('');
    setVerifyNotice('');
    try {
      const res = await fetch(`/api/verify/digilocker/auth-url?full_name=${encodeURIComponent(value.fullName)}`, {
        credentials: 'include',
      });
      const data = (await res.json()) as {
        configured?: boolean;
        authUrl?: string;
        state?: string;
        portalMode?: string;
        portalUrl?: string;
        notice?: string;
        error?: string;
      };
      if (res.ok && !data.configured && data.portalUrl) {
        setDlBusy(false);
        window.open(data.portalUrl, '_blank', 'noopener,noreferrer');
        setVerifyNotice(
          data.notice ||
            'DigiLocker portal opened (Zero-API mode). Scan Aadhaar Secure QR or upload downloaded e-KYC .xml / .zip below.'
        );
        return;
      }
      if (!res.ok || !data.configured || !data.authUrl || !data.state) {
        setDlBusy(false);
        setVerifyError(data.error || 'Unable to start DigiLocker verification.');
        return;
      }

      const popup = window.open(data.authUrl, 'digilocker_oauth', 'width=520,height=680');
      if (!popup) {
        setDlBusy(false);
        setVerifyError('Popup blocked by browser. Please allow popups for DigiLocker verification.');
        return;
      }
      dlPopupRef.current = popup;

      const stateToken = data.state;
      if (dlPollRef.current) window.clearInterval(dlPollRef.current);
      dlPollRef.current = window.setInterval(() => {
        void pollDigiLockerState(stateToken).then(done => {
          if (!done && popup.closed) {
            if (dlPollRef.current) {
              window.clearInterval(dlPollRef.current);
              dlPollRef.current = null;
            }
            setDlBusy(false);
          }
        });
      }, 1500);
    } catch (err) {
      setDlBusy(false);
      setVerifyError(err instanceof Error ? err.message : 'Unable to start DigiLocker verification.');
    }
  };

  const handleOfflineFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setVerifyError('');
    setOfflineFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setOfflineFileB64(reader.result);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleVerifyOfflineKyc = async () => {
    setOfflineBusy(true);
    setVerifyError('');
    setVerifyNotice('');
    try {
      const res = await fetch('/api/verify/offline-kyc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          file_base64: offlineFileB64,
          file_name: offlineFileName,
          share_code: offlineShareCode,
          full_name: value.fullName,
        }),
      });
      const data = (await res.json()) as VerifyResponse;
      if (data.ageRevoked) {
        applyAgeRevoke(data.error || 'Age not enough to check-in. Check-in revoked.', data.age);
        return;
      }
      if (!res.ok || !(data.verified || data.formatAndAgeValid)) {
        setVerifyError(data.error || 'Offline Aadhaar e-KYC verification failed.');
        return;
      }
      applySuccessResponse(data, 'Offline e-KYC Verified & Locked');
      setOfflineFileB64('');
      setOfflineFileName('');
      setOfflineShareCode('');
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'Failed to process Offline e-KYC file.');
    } finally {
      setOfflineBusy(false);
    }
  };

  const handlePdfSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setVerifyError('');
    setVerifyNotice('');
    if (file.size > 3 * 1024 * 1024) {
      setVerifyError('Selected e-Aadhaar PDF exceeds 3 MB limit.');
      return;
    }
    setPdfFileName(file.name);
    const bufReader = new FileReader();
    bufReader.onload = () => {
      if (bufReader.result instanceof ArrayBuffer) {
        setPdfBytes(new Uint8Array(bufReader.result));
      }
    };
    bufReader.readAsArrayBuffer(file);

    const b64Reader = new FileReader();
    b64Reader.onload = () => {
      if (typeof b64Reader.result === 'string') {
        setPdfFileB64(b64Reader.result);
      }
    };
    b64Reader.readAsDataURL(file);
  };

  const handleVerifyEaadhaarPdf = async () => {
    if (!pdfBytes || !pdfFileB64) return;
    setPdfBusy(true);
    setVerifyError('');
    setVerifyNotice('');
    try {
      const pdfjsLib = await import('pdfjs-dist');
      const workerMod = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;

      const yearMatch = /\b(19\d{2}|20\d{2})\b/.exec(value.dob || '');
      const year = yearMatch ? yearMatch[1] : '';
      const alphaName = (value.fullName || '').replace(/[^A-Za-z]/g, '').slice(0, 4).toUpperCase();
      const nonSpaceName = (value.fullName || '').replace(/\s+/g, '').slice(0, 4).toUpperCase();
      const candidates = Array.from(
        new Set(
          [
            pdfPassword.trim(),
            year && alphaName.length >= 1 ? `${alphaName}${year}` : '',
            year && nonSpaceName.length >= 1 ? `${nonSpaceName}${year}` : '',
            '',
          ].filter((v, i, arr) => v !== undefined && arr.indexOf(v) === i)
        )
      );

      let pdfDoc: Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']> | null = null;
      let needsPassword = false;
      for (const candidatePwd of candidates) {
        try {
          const loadingTask = pdfjsLib.getDocument({
            data: pdfBytes.slice(),
            password: candidatePwd || undefined,
          });
          pdfDoc = await loadingTask.promise;
          break;
        } catch (pdfErr) {
          const errName = (pdfErr as { name?: string })?.name || '';
          if (errName === 'PasswordException') {
            needsPassword = true;
            continue;
          }
          throw pdfErr;
        }
      }

      if (!pdfDoc) {
        setVerifyError(
          needsPassword
            ? 'Password required: enter first 4 CAPITAL letters of guest name + Birth Year (e.g. RAVI1995) in the e-Aadhaar Password box and click Verify.'
            : 'Unable to open e-Aadhaar PDF.'
        );
        return;
      }

      let qrPayload = '';
      let pdfText = '';
      try {
        const page = await pdfDoc.getPage(1);
        const textContent = await page.getTextContent();
        pdfText = textContent.items
          .map(it => ('str' in it ? String(it.str) : ''))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();

        const vp = page.getViewport({ scale: 2.6 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(vp.width);
        canvas.height = Math.round(vp.height);
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
          const scanRegion = (sx: number, sy: number, sw: number, sh: number): string => {
            const img = ctx.getImageData(sx, sy, sw, sh);
            const hit = jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' });
            return hit?.data || '';
          };
          const w = canvas.width;
          const h = canvas.height;
          qrPayload =
            scanRegion(0, 0, w, h) ||
            scanRegion(Math.floor(w * 0.45), Math.floor(h * 0.35), Math.ceil(w * 0.55), Math.ceil(h * 0.65)) ||
            scanRegion(0, Math.floor(h * 0.45), w, Math.ceil(h * 0.55));
        }
      } finally {
        await pdfDoc.cleanup().catch(() => {});
      }

      const res = await fetch('/api/verify/eaadhaar-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          pdf_base64: pdfFileB64,
          file_name: pdfFileName,
          qr_payload: qrPayload,
          pdf_text: pdfText,
          full_name: value.fullName,
        }),
      });
      const data = (await res.json()) as VerifyResponse;
      if (data.ageRevoked) {
        applyAgeRevoke(data.error || 'Age not enough to check-in. Check-in revoked.', data.age);
        return;
      }
      if (!res.ok || !data.verified) {
        setVerifyError(data.error || 'Invalid or unverified e-Aadhaar PDF.');
        return;
      }
      applySuccessResponse(data, 'e-Aadhaar PDF Verified & Locked');
      setPdfFileB64('');
      setPdfBytes(null);
      setPdfFileName('');
      setPdfPassword('');
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'Failed to verify e-Aadhaar PDF.');
    } finally {
      setPdfBusy(false);
    }
  };

  const handleManualVerify = useCallback(async () => {
    setVerifying(true);
    setVerifyError('');
    setVerifyNotice('');
    try {
      const res = await fetch('/api/verify/identity', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          mode: 'manual',
          id_type: value.idType,
          id_number: value.idNumber,
          full_name: value.fullName,
          dob: value.dob,
        }),
      });
      const data = (await res.json()) as VerifyResponse;

      if (data.ageRevoked) {
        applyAgeRevoke(data.error || 'Age not enough to check-in. Check-in revoked.', data.age);
        return;
      }

      const isAccepted = res.ok && (data.verified || data.formatAndAgeValid);
      if (!isAccepted) {
        setVerifyError(data.error || 'Not Verified — check ID details.');
        return;
      }

      applySuccessResponse(data, 'Identity verified and locked.');
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setVerifying(false);
    }
  }, [value.fullName, value.idType, value.idNumber, value.dob, applyAgeRevoke, applySuccessResponse]);

  const handleSendAadhaarOtp = async () => {
    setOtpBusy(true);
    setVerifyError('');
    setVerifyNotice('');
    try {
      const res = await fetch('/api/verify/aadhaar/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ id_number: value.idNumber }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        refId?: string;
        maskedAadhaar?: string;
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.refId) {
        setVerifyError(data.error || 'Unable to send Aadhaar OTP.');
        return;
      }
      setOtpRefId(data.refId);
      setOtpMaskedHint(data.maskedAadhaar || '');
      setVerifyNotice(data.message || 'OTP sent to Aadhaar-linked mobile number.');
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'Unable to send OTP.');
    } finally {
      setOtpBusy(false);
    }
  };

  const handleVerifyAadhaarOtp = async () => {
    setOtpBusy(true);
    setVerifyError('');
    setVerifyNotice('');
    try {
      const res = await fetch('/api/verify/aadhaar/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          ref_id: otpRefId,
          otp: otpCode,
          full_name: value.fullName,
          id_number: value.idNumber,
        }),
      });
      const data = (await res.json()) as VerifyResponse;

      if (data.ageRevoked) {
        applyAgeRevoke(data.error || 'Age not enough to check-in. Check-in revoked.', data.age);
        return;
      }

      if (!res.ok || !data.verified) {
        setVerifyError(data.error || 'Not Verified: Invalid OTP.');
        return;
      }

      applySuccessResponse(data, 'Aadhaar OTP verified and locked.');
      setOtpRefId('');
      setOtpCode('');
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'OTP verification failed.');
    } finally {
      setOtpBusy(false);
    }
  };

  const lookupPincode = useCallback(async (pin: string) => {
    const clean = pin.trim();
    if (!/^[1-9][0-9]{5}$/.test(clean)) {
      setPinError('Enter a valid 6-digit Indian PIN code.');
      setPinPlaces([]);
      return;
    }
    setPinLoading(true);
    setPinError('');
    try {
      const data = await api<{
        valid: boolean;
        places: PincodePlace[];
        error?: string;
      }>(`/api/verify/pincode/${encodeURIComponent(clean)}`);
      setPinPlaces(data.places || []);
      lastFetchedPin.current = clean;
    } catch (err) {
      setPinPlaces([]);
      setPinError(err instanceof Error ? err.message : 'Pincode does not exist.');
    } finally {
      setPinLoading(false);
    }
  }, []);

  useEffect(() => {
    const clean = value.pincode.trim();
    if (/^[1-9][0-9]{5}$/.test(clean) && lastFetchedPin.current !== clean) {
      void lookupPincode(clean);
    }
  }, [value.pincode, lookupPincode]);

  const unlockForReset = () => {
    setVerifyError('');
    setVerifyNotice('');
    setOtpRefId('');
    setOtpCode('');
    setOtpMaskedHint('');
    setOfflineFileB64('');
    setOfflineFileName('');
    setOfflineShareCode('');
    setPdfFileB64('');
    setPdfBytes(null);
    setPdfFileName('');
    setPdfPassword('');
    onChange(createEmptyVerificationState(allowNameInput ? '' : value.fullName));
  };

  const isAadhaar = (value.idType || 'Aadhaar Card') === 'Aadhaar Card';
  const idPlaceholder =
    isAadhaar
      ? '12-digit Aadhaar Number'
      : value.idType === 'Passport'
        ? 'e.g. Z1234567'
        : value.idType === 'Driving License'
          ? 'e.g. MH1420180012345'
          : 'e.g. ABC1234567';

  return (
    <div
      style={{
        display: 'grid',
        gap: 12,
        padding: 14,
        borderRadius: 12,
        border: '1px solid var(--border-subtle)',
        background: 'var(--bg-elevated, rgba(255,255,255,0.03))',
      }}
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <ShieldCheck size={17} style={{ color: value.verified ? '#22c55e' : 'var(--gold-accent, #d4af37)' }} />
          <strong style={{ fontSize: '0.88rem' }}>Guest Identity &amp; DigiLocker / Aadhaar Verification</strong>
        </div>
        {value.locked && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className="badge-tag tag-success" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Lock size={11} /> Locked
            </span>
            <button type="button" className="btn btn-outline btn-sm" onClick={unlockForReset} title="Reset & verify another ID">
              <RotateCcw size={12} /> Reset
            </button>
          </div>
        )}
      </div>

      {/* Age < 18 Revoke Banner */}
      {value.ageRevoked && (
        <div
          style={{
            padding: '10px 12px',
            borderRadius: 8,
            background: 'rgba(239, 68, 68, 0.14)',
            border: '1px solid rgba(239, 68, 68, 0.5)',
            color: '#ef4444',
            fontSize: '0.82rem',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontWeight: 600,
          }}
        >
          <ShieldAlert size={18} style={{ flexShrink: 0 }} />
          <span>{value.ageRevokeReason}</span>
        </div>
      )}

      {/* General Verification Error */}
      {verifyError && !value.ageRevoked && (
        <div
          style={{
            padding: '8px 12px',
            borderRadius: 8,
            background: 'rgba(239, 68, 68, 0.12)',
            border: '1px solid rgba(239, 68, 68, 0.35)',
            color: '#f87171',
            fontSize: '0.8rem',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <XCircle size={15} style={{ flexShrink: 0 }} />
          <span>{verifyError}</span>
        </div>
      )}

      {/* Success Banner */}
      {verifyNotice && (
        <div
          style={{
            padding: '8px 12px',
            borderRadius: 8,
            background: 'rgba(34, 197, 94, 0.14)',
            border: '1px solid rgba(34, 197, 94, 0.45)',
            color: '#22c55e',
            fontSize: '0.8rem',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <CheckCircle2 size={15} style={{ flexShrink: 0 }} />
          <span>
            {verifyNotice}
            {value.age !== null ? ` • Verified Age: ${value.age} yrs (18+ OK)` : ''}
          </span>
        </div>
      )}

      {/* Core Identity Inputs */}
      <div className="modal-grid-2" style={{ gap: 10 }}>
        {allowNameInput && (
          <div className="form-group">
            <label className="form-label">
              Guest Full Name * {value.locked && <Lock size={11} style={{ display: 'inline', marginLeft: 4 }} />}
            </label>
            <input
              className="form-input"
              required
              readOnly={value.locked}
              style={value.locked ? { opacity: 0.78, cursor: 'not-allowed' } : undefined}
              value={value.fullName}
              onChange={e => onChange(prev => ({ ...prev, fullName: e.target.value }))}
              placeholder="Name as on Govt ID"
            />
          </div>
        )}

        <div className="form-group">
          <label className="form-label">
            Govt ID Type * {value.locked && <Lock size={11} style={{ display: 'inline', marginLeft: 4 }} />}
          </label>
          <select
            className="form-select"
            required
            disabled={value.locked}
            value={value.idType || 'Aadhaar Card'}
            onChange={e => {
              setOtpRefId('');
              setOtpCode('');
              setVerifyError('');
              setVerifyNotice('');
              onChange(prev => ({ ...prev, idType: e.target.value, idNumber: '' }));
            }}
          >
            <option value="Aadhaar Card">Aadhaar Card (DigiLocker / e-KYC / OTP)</option>
            <option value="Passport">Passport</option>
            <option value="Driving License">Driving License</option>
            <option value="Voter ID (EPIC)">Voter ID (EPIC)</option>
          </select>
        </div>

        <div className="form-group">
          <label className="form-label">
            {isAadhaar ? '12-Digit Aadhaar Number *' : 'ID Number *'}{' '}
            {value.locked && <Lock size={11} style={{ display: 'inline', marginLeft: 4 }} />}
          </label>
          <input
            className="form-input"
            required
            readOnly={value.locked}
            style={value.locked ? { opacity: 0.78, cursor: 'not-allowed' } : undefined}
            value={value.idNumber}
            onChange={e => {
              const raw = e.target.value;
              onChange(prev => ({
                ...prev,
                idNumber: isAadhaar ? raw.replace(/[^\d\s-]/g, '') : raw,
              }));
            }}
            placeholder={idPlaceholder}
          />
        </div>

        <div className="form-group">
          <label className="form-label">
            Date of Birth (18+ Check) {!isAadhaar ? '*' : '(Auto-filled on Verification)'}{' '}
            {value.locked && <Lock size={11} style={{ display: 'inline', marginLeft: 4 }} />}
          </label>
          <input
            type="date"
            className="form-input"
            required={!isAadhaar}
            readOnly={value.locked || isAadhaar}
            style={value.locked || isAadhaar ? { opacity: 0.78, cursor: 'not-allowed' } : undefined}
            value={value.dob}
            onChange={e => onChange(prev => ({ ...prev, dob: e.target.value }))}
          />
        </div>
      </div>

      {/* Direct Partner DigiLocker OAuth / Paid OTP Actions (shown only if configured) + Offline e-KYC / e-Aadhaar PDF */}
      {!value.locked && isAadhaar && (
        <div style={{ display: 'grid', gap: 10 }}>
          {(dlReady || otpReady) && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              {dlReady && (
                <button type="button" className="btn btn-gold btn-sm" disabled={dlBusy} onClick={() => void handleStartDigiLocker()}>
                  <ExternalLink size={13} /> {dlBusy ? 'Waiting for DigiLocker...' : 'Verify with Official DigiLocker'}
                </button>
              )}

              {otpReady && (
                <button
                  type="button"
                  className="btn btn-gold btn-sm"
                  disabled={otpBusy || !value.idNumber.trim()}
                  onClick={() => void handleSendAadhaarOtp()}
                >
                  {otpBusy && !otpRefId ? 'Sending OTP...' : otpRefId ? 'Resend Aadhaar OTP' : 'Send Aadhaar OTP'}
                </button>
              )}
            </div>
          )}

          {otpRefId && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' }}>
              <div className="form-group" style={{ flex: '1 1 200px', marginBottom: 0 }}>
                <label className="form-label">Enter 6-Digit UIDAI OTP {otpMaskedHint ? `(${otpMaskedHint})` : ''} *</label>
                <input
                  className="form-input"
                  maxLength={8}
                  value={otpCode}
                  onChange={e => setOtpCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="6-digit OTP"
                />
              </div>
              <button
                type="button"
                className="btn btn-gold btn-sm"
                disabled={otpBusy || otpCode.length < 4}
                onClick={() => void handleVerifyAadhaarOtp()}
              >
                {otpBusy ? 'Verifying...' : 'Verify OTP & Auto-Fill'}
              </button>
            </div>
          )}

          {/* Zero-API Local UIDAI Paperless Offline e-KYC (.zip / .xml) */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 8,
              alignItems: 'center',
              padding: 10,
              borderRadius: 8,
              border: '1px dashed var(--border-subtle)',
              background: 'rgba(255,255,255,0.02)',
            }}
          >
            <label className="btn btn-outline btn-sm" style={{ cursor: 'pointer', marginBottom: 0 }}>
              <Upload size={13} /> {offlineFileName ? `Selected: ${offlineFileName}` : 'Upload Aadhaar Offline e-KYC (.zip / .xml)'}
              <input type="file" accept=".zip,.xml,application/zip,text/xml,application/xml" style={{ display: 'none' }} onChange={handleOfflineFileSelect} />
            </label>
            <input
              className="form-input"
              style={{ flex: '0 1 150px', fontSize: '0.8rem' }}
              maxLength={8}
              value={offlineShareCode}
              onChange={e => setOfflineShareCode(e.target.value.trim())}
              placeholder="4-digit Share Code"
            />
            <button
              type="button"
              className="btn btn-gold btn-sm"
              disabled={offlineBusy || !offlineFileB64}
              onClick={() => void handleVerifyOfflineKyc()}
            >
              {offlineBusy ? 'Verifying...' : 'Verify e-KYC & Auto-Fill'}
            </button>
          </div>

          {/* Zero-API Official e-Aadhaar PDF (NAME4+YYYY Password + PKCS#7 / QR Signature Check) */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 8,
              alignItems: 'center',
              padding: 10,
              borderRadius: 8,
              border: '1px dashed var(--border-subtle)',
              background: 'rgba(255,255,255,0.02)',
            }}
          >
            <label className="btn btn-outline btn-sm" style={{ cursor: 'pointer', marginBottom: 0 }}>
              <FileCheck2 size={13} /> {pdfFileName ? `PDF: ${pdfFileName}` : 'Upload e-Aadhaar (.pdf)'}
              <input type="file" accept="application/pdf,.pdf" style={{ display: 'none' }} onChange={handlePdfSelect} />
            </label>
            <input
              type="password"
              className="form-input"
              style={{ flex: '1 1 180px', fontSize: '0.8rem' }}
              maxLength={16}
              value={pdfPassword}
              onChange={e => setPdfPassword(e.target.value)}
              placeholder="PDF Password (NAME4+YYYY)"
              title="First 4 CAPITAL letters of Name + Year of Birth (YYYY), e.g. ABHI1998"
            />
            <button
              type="button"
              className="btn btn-gold btn-sm"
              disabled={pdfBusy || !pdfFileB64}
              onClick={() => void handleVerifyEaadhaarPdf()}
            >
              {pdfBusy ? 'Checking PDF...' : 'Verify e-Aadhaar PDF'}
            </button>
          </div>
        </div>
      )}

      {/* Passport / DL / Voter ID Verification Button */}
      {!value.locked && !isAadhaar && (
        <div>
          <button
            type="button"
            className="btn btn-gold btn-sm"
            disabled={verifying || !value.idNumber.trim() || !value.dob}
            onClick={() => void handleManualVerify()}
          >
            {verifying ? 'Verifying...' : 'Verify ID, Check 18+ Age & Lock'}
          </button>
        </div>
      )}

      {/* Pincode Lookup & 1-Click Address Autofill */}
      <div style={{ display: 'grid', gap: 8, paddingTop: 6, borderTop: '1px dashed var(--border-subtle)' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' }}>
          <div className="form-group" style={{ flex: '0 1 180px', marginBottom: 0 }}>
            <label className="form-label" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <MapPin size={12} /> PIN Code
            </label>
            <input
              className="form-input"
              maxLength={6}
              value={value.pincode}
              onChange={e => {
                const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
                onChange(prev => ({ ...prev, pincode: digits }));
                if (digits.length < 6) {
                  setPinPlaces([]);
                  setPinError('');
                }
              }}
              placeholder="6-digit PIN"
            />
          </div>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            disabled={pinLoading || value.pincode.length !== 6}
            onClick={() => void lookupPincode(value.pincode)}
          >
            <Search size={13} /> {pinLoading ? 'Fetching...' : 'Find Places'}
          </button>
          {pinPlaces.length > 0 && (
            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
              {pinPlaces.length} registered place(s) found — click one to auto-fill:
            </span>
          )}
        </div>

        {pinError && <div style={{ fontSize: '0.78rem', color: '#f87171' }}>{pinError}</div>}

        {pinPlaces.length > 0 && (
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 6,
              maxHeight: 135,
              overflowY: 'auto',
              padding: 4,
            }}
          >
            {pinPlaces.map((pl, idx) => {
              const selected = value.postOffice === pl.name;
              return (
                <button
                  key={`${pl.name}-${idx}`}
                  type="button"
                  onClick={() =>
                    onChange(prev => ({
                      ...prev,
                      postOffice: pl.name,
                      district: pl.district,
                      state: pl.state,
                      pincode: pl.pincode,
                      address: pl.formattedAddress,
                    }))
                  }
                  className={`btn btn-sm ${selected ? 'btn-gold' : 'btn-outline'}`}
                  style={{ fontSize: '0.74rem', textAlign: 'left', padding: '4px 9px' }}
                >
                  {pl.name} ({pl.branchType || 'PO'}) • {pl.district}, {pl.state}
                </button>
              );
            })}
          </div>
        )}

        <div className="modal-grid-2" style={{ gap: 10 }}>
          <div className="form-group col-span-2" style={{ marginBottom: 0 }}>
            <label className="form-label">Guest Full Address</label>
            <input
              className="form-input"
              value={value.address}
              onChange={e => onChange(prev => ({ ...prev, address: e.target.value }))}
              placeholder="House/Street + Post Office, District, State, PIN"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
