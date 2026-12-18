import React, { useEffect, useState, useCallback } from 'react';
import { X, Printer, Plus, CheckCircle } from 'lucide-react';
import { api, formatINR } from '../api/client.ts';
import { useToast } from '../context/ToastContext.tsx';
import type { Reservation, Transaction } from '../types/pms.ts';

interface FolioItem {
  id: number;
  category: string;
  description: string;
  amount: number;
  gst_rate: number;
  gst_amount: number;
  posted_by: string;
  created_at: string;
}

interface FolioData {
  reservation: Reservation;
  folio: { id: number; folio_no: string; status: string; invoice_no: string | null } | null;
  items: FolioItem[];
  payments: Transaction[];
  property: { hotel_name: string; branch_name: string; address: string; phone: string; email: string; gstin: string } | null;
}

interface Props {
  reservationId: string | null;
  onClose: () => void;
  onUpdated?: () => void;
}

export function FolioInvoiceModal({ reservationId, onClose, onUpdated }: Props) {
  const { showToast } = useToast();
  const [data, setData] = useState<FolioData | null>(null);
  const [loading, setLoading] = useState(false);

  // Add extra charge state
  const [chargeCat, setChargeCat] = useState('laundry');
  const [chargeDesc, setChargeDesc] = useState('');
  const [chargeAmt, setChargeAmt] = useState('');
  const [settleMethod, setSettleMethod] = useState('UPI');
  const [busy, setBusy] = useState(false);

  const loadFolio = useCallback(async () => {
    if (!reservationId) return;
    setLoading(true);
    try {
      const res = await api<FolioData>(`/api/reservations/${reservationId}/folio`);
      setData(res);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load folio', 'danger');
    } finally {
      setLoading(false);
    }
  }, [reservationId, showToast]);

  useEffect(() => {
    loadFolio();
  }, [loadFolio]);

  if (!reservationId) return null;

  const subtotal = (data?.items || []).reduce((s, i) => s + i.amount, 0);
  const gstTotal = (data?.items || []).reduce((s, i) => s + i.gst_amount, 0);
  const grandTotal = subtotal + gstTotal;
  const paid = data?.reservation.advance_paid || 0;
  const balanceDue = Math.max(0, grandTotal - paid);

  const handleAddCharge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chargeDesc || !chargeAmt) return;
    setBusy(true);
    try {
      await api(`/api/reservations/${reservationId}/folio/items`, {
        method: 'POST',
        body: JSON.stringify({
          category: chargeCat,
          description: chargeDesc,
          amount: Number(chargeAmt),
          gst_rate: chargeCat === 'fb' ? 5 : 12,
        }),
      });
      setChargeDesc('');
      setChargeAmt('');
      showToast('Charge posted to guest folio', 'success');
      await loadFolio();
      onUpdated?.();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to post charge', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const handleCheckoutSettle = async () => {
    setBusy(true);
    try {
      const out = await api<{ invoiceNo: string }>(`/api/reservations/${reservationId}/checkout`, {
        method: 'POST',
        body: JSON.stringify({ payment_method: settleMethod, settle_amount: balanceDue }),
      });
      showToast(`Checked out & Invoice ${out.invoiceNo} settled!`, 'success');
      await loadFolio();
      onUpdated?.();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Checkout failed', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true">
      <div className="modal-card modal-lg printable-folio-modal">
        <div className="modal-header no-print">
          <div className="modal-title-group">
            <span className="modal-badge-room">Room {data?.reservation.room_number || '...'}</span>
            <h3 className="modal-title">Guest Folio &amp; GST Tax Invoice</h3>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-outline btn-sm" onClick={handlePrint}>
              <Printer size={14} /> <span>Print / Save PDF</span>
            </button>
            <button className="modal-close-btn" onClick={onClose} aria-label="Close">
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="modal-body">
          {loading || !data ? (
            <p style={{ padding: 20, textAlign: 'center', color: 'var(--text-muted)' }}>Loading folio ledger...</p>
          ) : (
            <>
              <div className="invoice-header-banner">
                <div>
                  <h4 style={{ fontFamily: 'var(--font-serif)', fontSize: '1.15rem' }}>
                    {data.property?.hotel_name || 'Grand Royale Palace & Resorts'}
                  </h4>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                    {data.property?.branch_name} • GSTIN: {data.property?.gstin}
                  </div>
                </div>
                <div style={{ textAlign: 'right', fontSize: '0.78rem' }}>
                  <div><strong>Ref:</strong> {data.reservation.id}</div>
                  <div><strong>Folio:</strong> {data.folio?.folio_no || 'Not Checked-In'}</div>
                  {data.folio?.invoice_no && <div><strong>Tax Inv:</strong> {data.folio.invoice_no}</div>}
                </div>
              </div>

              <div className="modal-grid-2" style={{ marginBottom: 14, fontSize: '0.82rem' }}>
                <div>
                  <div><strong>Guest:</strong> {data.reservation.guest_name}</div>
                  <div><strong>Phone:</strong> {data.reservation.guest_phone}</div>
                </div>
                <div>
                  <div><strong>Stay:</strong> {data.reservation.checkin_date} → {data.reservation.checkout_date} ({data.reservation.nights} Nights)</div>
                  <div><strong>Status:</strong> <span className="badge-tag">{data.reservation.status}</span></div>
                </div>
              </div>

              <div className="table-responsive" style={{ marginBottom: 14 }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Description</th>
                      <th>Category</th>
                      <th>Base (₹)</th>
                      <th>GST</th>
                      <th className="text-right">Total (₹)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.length === 0 ? (
                      <tr>
                        <td colSpan={5} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                          No folio charges posted yet (Est. Room Tariff: {formatINR(data.reservation.nightly_rate * data.reservation.nights)})
                        </td>
                      </tr>
                    ) : (
                      data.items.map(it => (
                        <tr key={it.id}>
                          <td>{it.description}</td>
                          <td><span className="badge-tag">{it.category.toUpperCase()}</span></td>
                          <td>{formatINR(it.amount)}</td>
                          <td>{formatINR(it.gst_amount)} ({it.gst_rate}%)</td>
                          <td className="text-right"><strong>{formatINR(it.amount + it.gst_amount)}</strong></td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="invoice-calc-summary">
                <div className="inv-summary-row"><span>Subtotal (Taxable):</span> <strong>{formatINR(subtotal)}</strong></div>
                <div className="inv-summary-row"><span>CGST + SGST Total:</span> <strong>{formatINR(gstTotal)}</strong></div>
                <div className="inv-summary-row"><span>Advance / Paid Till Date:</span> <strong className="text-success">−{formatINR(paid)}</strong></div>
                <div className="inv-summary-row total-highlight">
                  <span>Net Balance Payable:</span>
                  <strong>{formatINR(balanceDue)}</strong>
                </div>
              </div>

              {data.reservation.status === 'Checked In' && (
                <div className="no-print" style={{ marginTop: 16, display: 'grid', gap: 12 }}>
                  <form onSubmit={handleAddCharge} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <select className="form-select" style={{ width: 130 }} value={chargeCat} onChange={e => setChargeCat(e.target.value)}>
                      <option value="laundry">Laundry</option>
                      <option value="spa">Heritage Spa</option>
                      <option value="fb">F&amp;B Extra</option>
                      <option value="minibar">Minibar</option>
                      <option value="misc">Airport/Misc</option>
                    </select>
                    <input
                      className="form-input"
                      style={{ flex: 1, minWidth: 160 }}
                      placeholder="Charge description (e.g. Dry cleaning)"
                      value={chargeDesc}
                      onChange={e => setChargeDesc(e.target.value)}
                    />
                    <input
                      type="number"
                      className="form-input"
                      style={{ width: 110 }}
                      placeholder="Amount ₹"
                      value={chargeAmt}
                      onChange={e => setChargeAmt(e.target.value)}
                      min={1}
                    />
                    <button type="submit" className="btn btn-outline btn-sm" disabled={busy}>
                      <Plus size={14} /> Add Charge
                    </button>
                  </form>

                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, alignItems: 'center', borderTop: '1px solid var(--border-subtle)', paddingTop: 12 }}>
                    <select className="form-select" style={{ width: 170 }} value={settleMethod} onChange={e => setSettleMethod(e.target.value)}>
                      <option value="UPI">UPI / QR</option>
                      <option value="Credit Card">Credit / Debit Card</option>
                      <option value="Cash">Cash</option>
                      <option value="NEFT">NEFT / Corporate</option>
                    </select>
                    <button type="button" className="btn btn-gold" onClick={handleCheckoutSettle} disabled={busy}>
                      <CheckCircle size={15} />
                      <span>Settle {formatINR(balanceDue)} &amp; Check-Out</span>
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
