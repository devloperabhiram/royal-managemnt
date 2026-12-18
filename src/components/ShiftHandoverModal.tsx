import React, { useState } from 'react';
import { X, Clock, CheckCircle2 } from 'lucide-react';
import { api, formatINR } from '../api/client.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useToast } from '../context/ToastContext.tsx';

interface Props {
  open: boolean;
  onClose: () => void;
}

export function ShiftHandoverModal({ open, onClose }: Props) {
  const { activeShift, refreshSession } = useAuth();
  const { showToast } = useToast();

  const expectedCash = activeShift
    ? activeShift.opening_float + activeShift.cash_collected - activeShift.petty_cash_out
    : 0;

  const [countedCash, setCountedCash] = useState<string>('');
  const [notes, setNotes] = useState('');
  const [nextShiftName, setNextShiftName] = useState('Afternoon Shift (14:00 - 22:30)');
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const countedNum = countedCash === '' ? expectedCash : Number(countedCash);
  const variance = countedNum - expectedCash;

  const handleCloseShift = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await api('/api/auth/shifts/close', {
        method: 'POST',
        body: JSON.stringify({
          counted_cash: countedNum,
          notes,
          next_shift_name: nextShiftName,
          next_opening_float: countedNum,
        }),
      });
      await refreshSession();
      showToast('Shift closed & reconciled. Next shift opened!', 'success');
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not close shift', 'danger');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true">
      <div className="modal-card modal-lg">
        <div className="modal-header">
          <div className="modal-title-group">
            <span className="modal-badge-room">
              <Clock size={12} style={{ display: 'inline', marginRight: 4 }} />
              Register Handover
            </span>
            <h3 className="modal-title">Shift Cash &amp; Collection Reconciliation</h3>
          </div>
          <button className="modal-close-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        {!activeShift ? (
          <div className="modal-body">
            <p style={{ color: 'var(--text-muted)' }}>No active open shift right now.</p>
          </div>
        ) : (
          <form onSubmit={handleCloseShift}>
            <div className="modal-body">
              <div className="shift-summary-grid">
                <div className="shift-stat-box">
                  <span>Active Shift</span>
                  <strong>{activeShift.shift_name}</strong>
                  <small>Cashier: {activeShift.user_name}</small>
                </div>
                <div className="shift-stat-box">
                  <span>Opening Float</span>
                  <strong>{formatINR(activeShift.opening_float)}</strong>
                  <small>Drawer starting cash</small>
                </div>
                <div className="shift-stat-box">
                  <span>Cash Collected</span>
                  <strong className="text-success">+{formatINR(activeShift.cash_collected)}</strong>
                  <small>Petty Cash Out: −{formatINR(activeShift.petty_cash_out)}</small>
                </div>
                <div className="shift-stat-box">
                  <span>Digital (UPI + Card + Bank)</span>
                  <strong>{formatINR(activeShift.upi_collected + activeShift.card_collected + activeShift.bank_collected)}</strong>
                  <small>
                    UPI {formatINR(activeShift.upi_collected)} • Card {formatINR(activeShift.card_collected)}
                  </small>
                </div>
              </div>

              <div className="invoice-calc-summary" style={{ marginTop: 14, marginBottom: 14 }}>
                <div className="inv-summary-row">
                  <span>Expected Physical Cash in Drawer:</span>
                  <strong>{formatINR(expectedCash)}</strong>
                </div>
                <div className="inv-summary-row total-highlight">
                  <span>Counted Variance:</span>
                  <strong style={{ color: variance === 0 ? 'var(--color-success)' : 'var(--color-danger)' }}>
                    {variance === 0 ? '₹0 (Balanced)' : `${variance > 0 ? '+' : ''}${formatINR(variance)}`}
                  </strong>
                </div>
              </div>

              <div className="modal-grid-2">
                <div className="form-group">
                  <label className="form-label">Physical Cash Counted (₹) *</label>
                  <input
                    type="number"
                    className="form-input"
                    value={countedCash === '' ? expectedCash : countedCash}
                    onChange={e => setCountedCash(e.target.value)}
                    required
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Next Shift to Open Immediately</label>
                  <select className="form-select" value={nextShiftName} onChange={e => setNextShiftName(e.target.value)}>
                    <option value="Afternoon Shift (14:00 - 22:30)">Afternoon Shift (14:00 - 22:30)</option>
                    <option value="Night Audit Shift (22:30 - 07:00)">Night Audit Shift (22:30 - 07:00)</option>
                    <option value="Morning Shift (07:00 - 15:30)">Morning Shift (07:00 - 15:30)</option>
                  </select>
                </div>
                <div className="form-group col-span-2">
                  <label className="form-label">Handover Remarks / Variance Notes</label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="e.g. Keys verified, ₹10,000 float handed over to incoming cashier"
                    value={notes}
                    onChange={e => setNotes(e.target.value)}
                  />
                </div>
              </div>
            </div>

            <div className="modal-footer">
              <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
              <button type="submit" className="btn btn-gold" disabled={submitting}>
                <CheckCircle2 size={15} />
                <span>{submitting ? 'Closing Shift...' : 'Complete Handover & Open Next Shift'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
