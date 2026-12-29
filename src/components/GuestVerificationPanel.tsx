import React, { useState, useRef, useEffect, useCallback } from 'react';
import jsQR from 'jsqr';
import { ShieldCheck, ShieldAlert, Lock, Camera, Upload, MapPin, Search, CheckCircle2, XCircle, RotateCcw } from 'lucide-react';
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
  const [mode, setMode] = useState<'qr' | 'manual'>('qr');
  const [qrInput, setQrInput] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState('');
  const [verifyNotice, setVerifyNotice] = useState('');

  // Camera scanning
  const [scanning, setScanning] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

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
            locked: false,
            ageRevoked: true,
            ageRevokeReason: data.error || 'Age not enough to check-in (minimum 18 years required). Check-in revoked.',
            age: data.age ?? null,
          }));
          setVerifyError(data.error || 'Age not enough to check-in. Check-in revoked.');
          return;
        }

        if (!res.ok || !data.verified) {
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
          verified: true,
          cryptographicallyVerified: Boolean(data.cryptographicallyVerified),
          verificationScope: data.verificationScope || '',
          verificationLabel: data.verificationLabel || 'Verified',
          locked: Boolean(data.lockFields ?? true),
          ageRevoked: false,
          ageRevokeReason: '',
          age: data.age ?? prev.age,
        }));
        setVerifyNotice(data.verificationLabel || 'Identity verified and locked.');
      } catch (err) {
        setVerifyError(err instanceof Error ? err.message : 'Verification request failed');
      } finally {
        setVerifying(false);
      }
    },
    [value.fullName, value.idType, value.idNumber, value.dob, onChange]
  );

  const decodeImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setVerifyError('');
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          setVerifyError('Unable to initialize image canvas.');
          return;
        }
        ctx.drawImage(img, 0, 0);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(imageData.data, imageData.width, imageData.height);
        if (!code || !code.data) {
          setVerifyError('No QR code detected in uploaded image. Try a clearer crop of the Aadhaar QR.');
          return;
        }
        setQrInput(code.data);
        void applyVerificationResult({ mode: 'qr', qr_payload: code.data });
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

  const startCameraScan = async () => {
    setVerifyError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setVerifyError('Camera access is not supported in this browser. Upload the QR image or paste QR data instead.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      streamRef.current = stream;
      setScanning(true);
      setTimeout(() => {
        if (!videoRef.current) return;
        videoRef.current.srcObject = stream;
        void videoRef.current.play();

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        const tick = () => {
          if (!videoRef.current || !streamRef.current || !ctx) return;
          if (videoRef.current.readyState === videoRef.current.HAVE_ENOUGH_DATA) {
            canvas.width = videoRef.current.videoWidth;
            canvas.height = videoRef.current.videoHeight;
            ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const code = jsQR(imgData.data, imgData.width, imgData.height);
            if (code?.data) {
              stopCamera();
              setQrInput(code.data);
              void applyVerificationResult({ mode: 'qr', qr_payload: code.data });
              return;
            }
          }
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
      }, 100);
    } catch {
      setVerifyError('Camera permission denied or unavailable. Please upload the QR image instead.');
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
    onChange(createEmptyVerificationState(allowNameInput ? '' : value.fullName));
  };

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
          <strong style={{ fontSize: '0.88rem' }}>Govt ID Verification, 18+ Age Gate &amp; Address Sync</strong>
        </div>
        {value.locked && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className="badge-tag tag-success" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Lock size={11} /> Locked
            </span>
            <button type="button" className="btn btn-outline btn-sm" onClick={unlockForReset} title="Clear & verify a different ID">
              <RotateCcw size={12} /> Reset
            </button>
          </div>
        )}
      </div>

      {/* Mode Switcher */}
      {!value.locked && (
        <div className="segmented-control" style={{ justifySelf: 'start' }}>
          <button
            type="button"
            className={`seg-btn ${mode === 'qr' ? 'active' : ''}`}
            onClick={() => { setMode('qr'); setVerifyError(''); }}
          >
            Aadhaar Secure QR (Free Auto-Fill)
          </button>
          <button
            type="button"
            className={`seg-btn ${mode === 'manual' ? 'active' : ''}`}
            onClick={() => { stopCamera(); setMode('manual'); setVerifyError(''); }}
          >
            Manual ID + DOB Check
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

      {/* QR Scan / Upload Box */}
      {!value.locked && mode === 'qr' && (
        <div style={{ display: 'grid', gap: 8 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {!scanning ? (
              <button type="button" className="btn btn-outline btn-sm" onClick={startCameraScan}>
                <Camera size={14} /> Scan QR with Camera
              </button>
            ) : (
              <button type="button" className="btn btn-outline btn-sm" onClick={stopCamera}>
                Stop Camera
              </button>
            )}
            <label className="btn btn-outline btn-sm" style={{ cursor: 'pointer' }}>
              <Upload size={14} /> Upload e-Aadhaar QR Image
              <input type="file" accept="image/*" style={{ display: 'none' }} onChange={decodeImageFile} />
            </label>
          </div>

          {scanning && (
            <video
              ref={videoRef}
              muted
              playsInline
              style={{ width: '100%', maxHeight: 220, borderRadius: 8, background: '#000', objectFit: 'cover' }}
            />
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
            disabled={value.locked}
            value={value.idType}
            onChange={e => onChange(prev => ({ ...prev, idType: e.target.value }))}
          >
            <option value="Aadhaar Card">Aadhaar Card (UIDAI)</option>
            <option value="Passport">Passport</option>
            <option value="Driving License">Driving License</option>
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
            placeholder={value.idType === 'Aadhaar Card' ? '12-digit Aadhaar Number' : value.idType === 'Passport' ? 'e.g. Z1234567' : 'e.g. MH1420180012345'}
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
            disabled={verifying || !value.idNumber.trim() || !value.dob}
            onClick={() => void applyVerificationResult({ mode: 'manual' })}
          >
            {verifying ? 'Verifying...' : 'Verify ID, Check 18+ Age & Lock'}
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
              placeholder="e.g. 110001"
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
