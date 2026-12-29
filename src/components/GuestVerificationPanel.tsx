import React, { useState, useRef, useEffect, useCallback } from 'react';
import jsQR from 'jsqr';
import {
  ShieldCheck,
  ShieldAlert,
  Lock,
  Camera,
  Upload,
  MapPin,
  Search,
  CheckCircle2,
  XCircle,
  RotateCcw,
  RefreshCw,
  Flashlight,
} from 'lucide-react';
import { api } from '../api/client.ts';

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
  certificateMissing?: boolean;
  legacyUnsignedQr?: boolean;
  parsedPreview?: {
    full_name?: string;
    dob?: string;
    gender?: string;
    id_type?: string;
    id_number_masked?: string;
    address?: string;
    pincode?: string;
    post_office?: string;
    district?: string;
    state?: string;
  };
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

interface BarcodeDetectorLike {
  detect(source: ImageBitmapSource): Promise<Array<{ rawValue?: string }>>;
}

interface Props {
  value: GuestVerificationState;
  onChange: React.Dispatch<React.SetStateAction<GuestVerificationState>>;
  allowNameInput?: boolean;
}

export function createEmptyVerificationState(initialName = ''): GuestVerificationState {
  return {
    fullName: initialName,
    idType: '',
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

function getNativeBarcodeDetector(): BarcodeDetectorLike | null {
  try {
    const Ctor = (window as unknown as { BarcodeDetector?: new (opts?: { formats: string[] }) => BarcodeDetectorLike })
      .BarcodeDetector;
    if (!Ctor) return null;
    return new Ctor({ formats: ['qr_code'] });
  } catch {
    return null;
  }
}

function decodeCanvasWithJsQr(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D): string | null {
  const w = canvas.width;
  const h = canvas.height;
  if (!w || !h) return null;

  const full = ctx.getImageData(0, 0, w, h);
  const resFull = jsQR(full.data, w, h, { inversionAttempts: 'attemptBoth' });
  if (resFull?.data) return resFull.data;

  // Center crop fallback for dense Aadhaar Secure QRs inside large frames
  const cropW = Math.floor(w * 0.68);
  const cropH = Math.floor(h * 0.68);
  if (cropW >= 180 && cropH >= 180) {
    const startX = Math.floor((w - cropW) / 2);
    const startY = Math.floor((h - cropH) / 2);
    const cropped = ctx.getImageData(startX, startY, cropW, cropH);
    const resCrop = jsQR(cropped.data, cropW, cropH, { inversionAttempts: 'attemptBoth' });
    if (resCrop?.data) return resCrop.data;
  }
  return null;
}

export function GuestVerificationPanel({ value, onChange, allowNameInput = true }: Props) {
  const [mode, setMode] = useState<'qr' | 'aadhaar_otp' | 'manual'>('qr');
  const [qrInput, setQrInput] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState('');
  const [verifyNotice, setVerifyNotice] = useState('');

  // Paid KYC gateway capability status (non-secret)
  const [kycConfig, setKycConfig] = useState<{ configured: boolean; provider: string; env: string } | null>(null);
  const [otpAadhaar, setOtpAadhaar] = useState('');
  const [otpRefId, setOtpRefId] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpMaskedHint, setOtpMaskedHint] = useState('');

  useEffect(() => {
    api<{ configured: boolean; provider: string; env: string }>('/api/verify/config')
      .then(cfg => setKycConfig(cfg))
      .catch(() => setKycConfig({ configured: false, provider: 'none', env: 'sandbox' }));
  }, []);

  // Real-time Phone & Webcam Camera state
  const [scanning, setScanning] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [scanStatusText, setScanStatusText] = useState('Initializing camera...');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const detectorRef = useRef<BarcodeDetectorLike | null>(null);
  const decodeBusyRef = useRef(false);

  // Pincode state
  const [pinLoading, setPinLoading] = useState(false);
  const [pinError, setPinError] = useState('');
  const [pinPlaces, setPinPlaces] = useState<PincodePlace[]>([]);
  const [pinSource, setPinSource] = useState('');
  const lastFetchedPin = useRef('');

  const stopCamera = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
    setTorchOn(false);
    setTorchSupported(false);
    setScanning(false);
  }, []);

  useEffect(() => () => stopCamera(), [stopCamera]);

  const applyVerificationResult = useCallback(
    async (body: { mode: 'qr' | 'manual'; qr_payload?: string }) => {
      setVerifying(true);
      setVerifyError('');
      setVerifyNotice('');
      try {
        const res = await fetch('/api/verify/identity', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(
            body.mode === 'qr'
              ? { mode: 'qr', qr_payload: body.qr_payload, full_name: value.fullName }
              : {
                  mode: 'manual',
                  id_type: value.idType,
                  id_number: value.idNumber,
                  full_name: value.fullName,
                  dob: value.dob,
                }
          ),
        });
        const data = (await res.json()) as VerifyResponse;

        if (data.ageRevoked) {
          onChange(prev => ({
            ...prev,
            verified: false,
            formatAndAgeValid: false,
            locked: false,
            ageRevoked: true,
            ageRevokeReason: data.error || 'Age not enough to check-in (minimum 18 years required). Check-in revoked.',
            age: data.age ?? null,
          }));
          setVerifyError(data.error || 'Age not enough to check-in. Check-in revoked.');
          return;
        }

        const isAccepted = res.ok && (data.verified || data.formatAndAgeValid);
        if (!isAccepted) {
          if (data.parsedPreview) {
            const p = data.parsedPreview;
            onChange(prev => ({
              ...prev,
              fullName: p.full_name || prev.fullName,
              dob: p.dob || prev.dob,
              gender: p.gender || prev.gender,
              idType: p.id_type || prev.idType,
              idNumber: p.id_number_masked || prev.idNumber,
              address: p.address || prev.address,
              pincode: p.pincode || prev.pincode,
              postOffice: p.post_office || prev.postOffice,
              district: p.district || prev.district,
              state: p.state || prev.state,
              verified: false,
              formatAndAgeValid: false,
              cryptographicallyVerified: false,
              locked: false,
              ageRevoked: false,
              age: data.age ?? prev.age,
            }));
          }
          setVerifyError(data.error || 'Not Verified — check ID details.');
          return;
        }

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
          verificationLabel: data.verificationLabel || '',
          locked: Boolean(data.lockFields ?? true),
          ageRevoked: false,
          ageRevokeReason: '',
          age: data.age ?? prev.age,
        }));
        setVerifyNotice(data.verificationLabel || 'Validated and locked.');
      } catch (err) {
        setVerifyError(err instanceof Error ? err.message : 'Verification request failed');
      } finally {
        setVerifying(false);
      }
    },
    [value.fullName, value.idType, value.idNumber, value.dob, onChange]
  );

  // Start / restart live camera stream
  const openCameraStream = useCallback(
    async (opts?: { deviceId?: string; facing?: 'environment' | 'user' }) => {
      setVerifyError('');
      if (!navigator.mediaDevices?.getUserMedia) {
        setVerifyError('Real-time camera requires HTTPS (or localhost) and a modern browser.');
        return;
      }

      if (streamRef.current) {
        for (const t of streamRef.current.getTracks()) t.stop();
        streamRef.current = null;
      }
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }

      const targetFacing = opts?.facing ?? facingMode;
      const targetDevice = opts?.deviceId ?? selectedDeviceId;

      const videoConstraints: MediaTrackConstraints = targetDevice
        ? { deviceId: { exact: targetDevice }, width: { ideal: 1920 }, height: { ideal: 1080 } }
        : { facingMode: { ideal: targetFacing }, width: { ideal: 1920 }, height: { ideal: 1080 } };

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
      } catch {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        } catch {
          setVerifyError('Camera permission denied or no camera available on this device.');
          setScanning(false);
          return;
        }
      }

      streamRef.current = stream;

      const track = stream.getVideoTracks()[0];
      if (track) {
        const caps = (track.getCapabilities?.() as { torch?: boolean } | undefined) || {};
        setTorchSupported(Boolean(caps.torch));
        setTorchOn(false);
      }

      try {
        const allDevs = await navigator.mediaDevices.enumerateDevices();
        setCameras(allDevs.filter(d => d.kind === 'videoinput'));
      } catch {
        // Ignore device enumeration failure
      }

      setScanStatusText('Camera active — hold Aadhaar Secure QR steady inside the frame');
      setScanning(true);
    },
    [facingMode, selectedDeviceId]
  );

  // Attach MediaStream once <video> element mounts and run real-time dual QR loop
  useEffect(() => {
    if (!scanning || !videoRef.current || !streamRef.current) return;

    const videoEl = videoRef.current;
    videoEl.srcObject = streamRef.current;
    void videoEl.play().catch(() => {});

    detectorRef.current = getNativeBarcodeDetector();
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    let active = true;
    let lastScanAt = 0;

    const scanFrame = async (now: number) => {
      if (!active || !streamRef.current) return;

      if (videoEl.readyState >= videoEl.HAVE_CURRENT_DATA && videoEl.videoWidth > 0 && now - lastScanAt >= 90 && !decodeBusyRef.current) {
        lastScanAt = now;
        decodeBusyRef.current = true;
        try {
          let qrText: string | null = null;

          // 1. Hardware BarcodeDetector first (best for dense Aadhaar Secure QR on Android/Chrome)
          if (detectorRef.current) {
            try {
              const detected = await detectorRef.current.detect(videoEl);
              if (detected.length > 0 && detected[0].rawValue) {
                qrText = detected[0].rawValue;
              }
            } catch {
              // Fall back to jsQR
            }
          }

          // 2. Universal jsQR fallback (iOS Safari / Firefox / Desktop)
          if (!qrText && ctx) {
            const vw = videoEl.videoWidth;
            const vh = videoEl.videoHeight;
            const scale = vw > 1280 ? 1280 / vw : 1;
            canvas.width = Math.round(vw * scale);
            canvas.height = Math.round(vh * scale);
            ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
            qrText = decodeCanvasWithJsQr(canvas, ctx);
          }

          if (qrText) {
            active = false;
            stopCamera();
            setQrInput(qrText);
            void applyVerificationResult({ mode: 'qr', qr_payload: qrText });
            return;
          }
        } finally {
          decodeBusyRef.current = false;
        }
      }

      if (active) {
        rafRef.current = requestAnimationFrame(scanFrame);
      }
    };

    rafRef.current = requestAnimationFrame(scanFrame);
    return () => {
      active = false;
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [scanning, stopCamera, applyVerificationResult]);

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
      setTorchOn(next);
    } catch {
      setVerifyError('Flashlight control is not supported by this camera.');
    }
  };

  const switchFacingCamera = () => {
    const nextFacing = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(nextFacing);
    setSelectedDeviceId('');
    void openCameraStream({ facing: nextFacing, deviceId: '' });
  };

  const decodeImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setVerifyError('');
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = async () => {
      try {
        const detector = getNativeBarcodeDetector();
        if (detector) {
          try {
            const detected = await detector.detect(img);
            if (detected.length > 0 && detected[0].rawValue) {
              setQrInput(detected[0].rawValue);
              void applyVerificationResult({ mode: 'qr', qr_payload: detected[0].rawValue });
              return;
            }
          } catch {
            // Fall back to jsQR multi-scale pass
          }
        }

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          setVerifyError('Unable to initialize image canvas.');
          return;
        }

        const maxDim = Math.max(img.width, img.height);
        const targetWidths = maxDim > 1600 ? [1600, 1000] : [maxDim];
        let found: string | null = null;
        for (const target of targetWidths) {
          const scale = target / maxDim;
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          found = decodeCanvasWithJsQr(canvas, ctx);
          if (found) break;
        }

        if (!found) {
          setVerifyError('No QR code detected in uploaded image. Crop closely around the Aadhaar Secure QR and try again.');
          return;
        }
        setQrInput(found);
        void applyVerificationResult({ mode: 'qr', qr_payload: found });
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setVerifyError('Could not read uploaded image.');
    };
    img.src = url;
    e.target.value = '';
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
        source: string;
        places: PincodePlace[];
        error?: string;
      }>(`/api/verify/pincode/${encodeURIComponent(clean)}`);
      setPinPlaces(data.places || []);
      setPinSource(data.source || 'India Post');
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
    setQrInput('');
    setOtpAadhaar('');
    setOtpRefId('');
    setOtpCode('');
    setOtpMaskedHint('');
    onChange(createEmptyVerificationState(allowNameInput ? '' : value.fullName));
  };

  const handleSendAadhaarOtp = async () => {
    setOtpBusy(true);
    setVerifyError('');
    setVerifyNotice('');
    try {
      const res = await fetch('/api/verify/aadhaar/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ id_number: otpAadhaar }),
      });
      const data = (await res.json()) as { ok?: boolean; refId?: string; maskedAadhaar?: string; message?: string; error?: string };
      if (!res.ok || !data.ok || !data.refId) {
        setVerifyError(data.error || 'Failed to send Aadhaar OTP.');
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
          id_number: otpAadhaar,
        }),
      });
      const data = (await res.json()) as VerifyResponse;

      if (data.ageRevoked) {
        onChange(prev => ({
          ...prev,
          verified: false,
          formatAndAgeValid: false,
          locked: false,
          ageRevoked: true,
          ageRevokeReason: data.error || 'Age not enough to check-in. Check-in revoked.',
          age: data.age ?? null,
        }));
        setVerifyError(data.error || 'Age not enough to check-in. Check-in revoked.');
        return;
      }

      if (!res.ok || !data.verified) {
        setVerifyError(data.error || 'Not Verified: Invalid OTP.');
        return;
      }

      const af = data.autofill || {};
      onChange(prev => ({
        ...prev,
        fullName: af.full_name || prev.fullName,
        dob: af.dob || prev.dob,
        gender: af.gender || prev.gender,
        idType: 'Aadhaar Card',
        idNumber: af.id_number || otpMaskedHint || prev.idNumber,
        address: af.address || prev.address,
        pincode: af.pincode || prev.pincode,
        district: af.district || prev.district,
        state: af.state || prev.state,
        verified: true,
        formatAndAgeValid: true,
        cryptographicallyVerified: true,
        verificationScope: data.verificationScope || 'PAID_KYC_API',
        verificationLabel: data.verificationLabel || 'Verified via Paid Aadhaar OTP API',
        locked: true,
        ageRevoked: false,
        ageRevokeReason: '',
        age: data.age ?? prev.age,
      }));
      setOtpRefId('');
      setOtpCode('');
      setVerifyNotice(data.verificationLabel || 'Aadhaar OTP verified and locked.');
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'OTP verification failed.');
    } finally {
      setOtpBusy(false);
    }
  };

  const idPlaceholder =
    value.idType === 'Aadhaar Card'
      ? '12-digit Aadhaar Number'
      : value.idType === 'Passport'
        ? 'e.g. Z1234567'
        : value.idType === 'Driving License'
          ? 'e.g. MH1420180012345'
          : value.idType === 'Voter ID (EPIC)'
            ? 'e.g. ABC1234567'
            : 'Select ID Type first';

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
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <ShieldCheck size={17} style={{ color: value.verified ? '#22c55e' : 'var(--gold-accent, #d4af37)' }} />
          <strong style={{ fontSize: '0.88rem' }}>Govt ID Verification, 18+ Age Gate &amp; Address Sync</strong>
          {kycConfig && (
            <span className={`badge-tag ${kycConfig.configured ? 'tag-success' : ''}`} style={{ fontSize: '0.7rem' }}>
              {kycConfig.configured
                ? `Paid KYC Active: ${kycConfig.provider.toUpperCase()} (${kycConfig.env.toUpperCase()})`
                : 'Free Mode: QR + Formats & India Post PIN'}
            </span>
          )}
        </div>
        {value.locked && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className={`badge-tag ${value.verified ? 'tag-success' : 'tag-warning'}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Lock size={11} /> Locked
            </span>
            <button type="button" className="btn btn-outline btn-sm" onClick={unlockForReset} title="Clear & enter a different ID">
              <RotateCcw size={12} /> Reset
            </button>
          </div>
        )}
      </div>

      {/* Mode Switcher */}
      {!value.locked && (
        <div className="segmented-control" style={{ justifySelf: 'start', flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`seg-btn ${mode === 'qr' ? 'active' : ''}`}
            onClick={() => { setMode('qr'); setVerifyError(''); }}
          >
            Real-Time Camera / Aadhaar QR
          </button>
          <button
            type="button"
            className={`seg-btn ${mode === 'aadhaar_otp' ? 'active' : ''}`}
            onClick={() => { stopCamera(); setMode('aadhaar_otp'); setVerifyError(''); }}
          >
            Aadhaar OTP (Paid API)
          </button>
          <button
            type="button"
            className={`seg-btn ${mode === 'manual' ? 'active' : ''}`}
            onClick={() => { stopCamera(); setMode('manual'); setVerifyError(''); }}
          >
            {kycConfig?.configured ? 'Paid Live ID Verify (DL/Passport/EPIC)' : 'Official Format + DOB Check'}
          </button>
        </div>
      )}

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

      {/* General Verification Status / Error */}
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

      {verifyNotice && (
        <div
          style={{
            padding: '8px 12px',
            borderRadius: 8,
            background: value.cryptographicallyVerified ? 'rgba(34, 197, 94, 0.14)' : 'rgba(245, 158, 11, 0.14)',
            border: `1px solid ${value.cryptographicallyVerified ? 'rgba(34, 197, 94, 0.45)' : 'rgba(245, 158, 11, 0.45)'}`,
            color: value.cryptographicallyVerified ? '#22c55e' : '#f59e0b',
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

      {/* Paid Aadhaar OTP Verification Flow */}
      {!value.locked && mode === 'aadhaar_otp' && (
        <div
          style={{
            display: 'grid',
            gap: 10,
            padding: 10,
            borderRadius: 8,
            border: '1px solid var(--border-subtle)',
            background: 'rgba(255,255,255,0.02)',
          }}
        >
          {!kycConfig?.configured && (
            <div style={{ fontSize: '0.78rem', color: '#f59e0b' }}>
              Paid KYC provider is not configured in <code>.env</code> yet. Add <code>KYC_PROVIDER</code> (<code>cashfree</code>,{' '}
              <code>surepass</code>, <code>sandbox</code>, or <code>setu</code>) + API keys to enable live Aadhaar OTP.
            </div>
          )}

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' }}>
            <div className="form-group" style={{ flex: '1 1 200px', marginBottom: 0 }}>
              <label className="form-label">12-Digit Aadhaar Number *</label>
              <input
                className="form-input"
                maxLength={14}
                value={otpAadhaar}
                onChange={e => setOtpAadhaar(e.target.value.replace(/[^\d\s-]/g, ''))}
                placeholder="12-digit Aadhaar Number"
              />
            </div>
            <button
              type="button"
              className="btn btn-gold btn-sm"
              disabled={otpBusy || !otpAadhaar.trim() || !kycConfig?.configured}
              onClick={() => void handleSendAadhaarOtp()}
            >
              {otpBusy && !otpRefId ? 'Sending OTP...' : otpRefId ? 'Resend Aadhaar OTP' : 'Send Aadhaar OTP'}
            </button>
          </div>

          {otpRefId && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' }}>
              <div className="form-group" style={{ flex: '1 1 180px', marginBottom: 0 }}>
                <label className="form-label">Enter 6-Digit UIDAI OTP ({otpMaskedHint}) *</label>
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
        </div>
      )}

      {/* Real-Time Phone / Desktop Camera QR Scanner + Upload */}
      {!value.locked && mode === 'qr' && (
        <div style={{ display: 'grid', gap: 8 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            {!scanning ? (
              <button type="button" className="btn btn-gold btn-sm" onClick={() => void openCameraStream()}>
                <Camera size={14} /> Open Real-Time Camera
              </button>
            ) : (
              <>
                <button type="button" className="btn btn-outline btn-sm" onClick={stopCamera}>
                  Stop Camera
                </button>
                <button type="button" className="btn btn-outline btn-sm" onClick={switchFacingCamera}>
                  <RefreshCw size={13} /> {facingMode === 'environment' ? 'Switch to Front' : 'Switch to Back'}
                </button>
                {torchSupported && (
                  <button
                    type="button"
                    className={`btn btn-sm ${torchOn ? 'btn-gold' : 'btn-outline'}`}
                    onClick={() => void toggleTorch()}
                  >
                    <Flashlight size={13} /> {torchOn ? 'Flash ON' : 'Flashlight'}
                  </button>
                )}
              </>
            )}

            <label className="btn btn-outline btn-sm" style={{ cursor: 'pointer' }}>
              <Upload size={14} /> Upload QR Image
              <input type="file" accept="image/*" capture="environment" style={{ display: 'none' }} onChange={decodeImageFile} />
            </label>
          </div>

          {scanning && cameras.length > 1 && (
            <select
              className="form-select"
              style={{ fontSize: '0.78rem' }}
              value={selectedDeviceId}
              onChange={e => {
                setSelectedDeviceId(e.target.value);
                void openCameraStream({ deviceId: e.target.value });
              }}
            >
              <option value="">Auto ({facingMode === 'environment' ? 'Rear Camera' : 'Front Camera'})</option>
              {cameras.map((cam, idx) => (
                <option key={cam.deviceId || idx} value={cam.deviceId}>
                  {cam.label || `Camera ${idx + 1}`}
                </option>
              ))}
            </select>
          )}

          {scanning && (
            <div style={{ position: 'relative', borderRadius: 10, overflow: 'hidden', background: '#000' }}>
              <video
                ref={videoRef}
                autoPlay
                muted
                playsInline
                style={{ width: '100%', maxHeight: 280, display: 'block', objectFit: 'cover' }}
              />
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  pointerEvents: 'none',
                }}
              >
                <div
                  style={{
                    width: '62%',
                    maxWidth: 210,
                    aspectRatio: '1 / 1',
                    border: '2px solid rgba(212, 175, 55, 0.9)',
                    borderRadius: 12,
                    boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.35)',
                  }}
                />
              </div>
              <div
                style={{
                  position: 'absolute',
                  bottom: 8,
                  left: 8,
                  right: 8,
                  textAlign: 'center',
                  fontSize: '0.72rem',
                  color: '#fff',
                  background: 'rgba(0,0,0,0.6)',
                  padding: '4px 8px',
                  borderRadius: 6,
                }}
              >
                {scanStatusText}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input
              className="form-input"
              style={{ flex: '1 1 240px', fontSize: '0.8rem' }}
              placeholder="Or paste raw Aadhaar Secure QR numeric payload / scanner output"
              value={qrInput}
              onChange={e => setQrInput(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-gold btn-sm"
              disabled={verifying || !qrInput.trim()}
              onClick={() => void applyVerificationResult({ mode: 'qr', qr_payload: qrInput })}
            >
              {verifying ? 'Verifying...' : 'Verify QR & Auto-Fill'}
            </button>
          </div>
        </div>
      )}

      {/* Locked or Editable Core Identity Fields */}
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
            value={value.idType}
            onChange={e => onChange(prev => ({ ...prev, idType: e.target.value }))}
          >
            <option value="">-- Select Govt ID Proof --</option>
            <option value="Aadhaar Card">Aadhaar Card (UIDAI)</option>
            <option value="Passport">Passport</option>
            <option value="Driving License">Driving License (RTO / Sarathi)</option>
            <option value="Voter ID (EPIC)">Voter ID (EPIC)</option>
          </select>
        </div>

        <div className="form-group">
          <label className="form-label">
            ID Number * {value.locked && <Lock size={11} style={{ display: 'inline', marginLeft: 4 }} />}
          </label>
          <input
            className="form-input"
            required
            readOnly={value.locked}
            style={value.locked ? { opacity: 0.78, cursor: 'not-allowed' } : undefined}
            value={value.idNumber}
            onChange={e => onChange(prev => ({ ...prev, idNumber: e.target.value }))}
            placeholder={idPlaceholder}
          />
        </div>

        <div className="form-group">
          <label className="form-label">
            Date of Birth (18+ Check) * {value.locked && <Lock size={11} style={{ display: 'inline', marginLeft: 4 }} />}
          </label>
          <input
            type="date"
            className="form-input"
            required
            readOnly={value.locked}
            style={value.locked ? { opacity: 0.78, cursor: 'not-allowed' } : undefined}
            value={value.dob}
            onChange={e => onChange(prev => ({ ...prev, dob: e.target.value }))}
          />
        </div>
      </div>

      {!value.locked && mode === 'manual' && (
        <div>
          <button
            type="button"
            className="btn btn-gold btn-sm"
            disabled={verifying || !value.idType || !value.idNumber.trim() || !value.dob}
            onClick={() => void applyVerificationResult({ mode: 'manual' })}
          >
            {verifying
              ? 'Verifying...'
              : kycConfig?.configured
                ? `Verify Live (${kycConfig.provider.toUpperCase()}) & Lock`
                : 'Validate Official Format, 18+ Age & Lock'}
          </button>
        </div>
      )}

      {/* Official Pincode Lookup & 1-Click Address Autofill */}
      <div style={{ display: 'grid', gap: 8, paddingTop: 6, borderTop: '1px dashed var(--border-subtle)' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' }}>
          <div className="form-group" style={{ flex: '0 1 180px', marginBottom: 0 }}>
            <label className="form-label" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <MapPin size={12} /> PIN Code (India Post)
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
              {pinPlaces.length} registered place(s) found ({pinSource}) — click one to auto-fill:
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
              placeholder="House/Street + Post Office, District, State, PIN (auto-filled by QR or 1-click Pincode)"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
