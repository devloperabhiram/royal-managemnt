# Grand Royale Palace PMS — Functional Blueprint

## 14 Integrated PMS Modules
1. **Dashboard:** 8 live KPI cards, 3D Hotel Tower preview, SVG Revenue & Occupancy chart, 80-room Rack, Arrivals/Departures, Housekeeping, Transactions, Audit Timeline.
2. **Front Desk:** In-House Guests, Expected Arrivals, Check-In (Govt ID capture), Room Move/Upgrade, Folio & Checkout Settlement.
3. **Reservations:** 7-Day Availability Tape Chart (overlap-guarded) & Booking Pipeline.
4. **Room Management:** 80-key Master Directory (4 floors) & Seasonal/Corporate Rate Plans.
5. **Guest CRM:** Searchable Guest Directory, Loyalty Tiers (`Regular`, `Silver`, `Gold`, `VIP`), Guest 360° drawer.
6. **Housekeeping:** `Pending → In Progress → Inspection → Completed` sign-off, Minibar-to-Folio, Lost & Found register.
7. **Restaurant & KOT POS:** *The Courtyard* Table Map, Dine-In & Room Service KOTs, Inventory auto-deduction, Post-to-Folio & Direct UPI settlement.
8. **Inventory:** SKU stock ledger, low-stock threshold notifications, stock movement audit log.
9. **Purchase Management:** Vendor master, PO issuance, 1-click GRN receipt (syncs Inventory + Finance).
10. **Maintenance:** Engineering tickets with automatic Out-of-Order (`OOO`) room blocking & release.
11. **Expenses & Finance:** Folios ledger, Cashier transactions, Expense vouchers, Shift Handover reconciliation, Night Audit Wizard.
12. **Staff Management:** Employee directory, shift slots, daily attendance, monthly payroll summary.
13. **Reports & Analytics:** Category Yield, GST Liability Register (`12%` / `18%` slabs), Payment modes, CSV & Print exports.
14. **Settings & Polyglot Engine Hub:** Property/GST configuration, Audit Trail, Demo Reset, Python/Java/C++ Engine Telemetry, IndexedDB & JSON Snapshot Inspector.

## Role-Based Access Control (RBAC)
| Role | Username | Password | Permitted Modules |
|---|---|---|---|
| General Manager | `gm` | `admin123` | All 14 Modules + Engine Hub |
| Front Office Lead | `frontdesk` | `desk123` | Dashboard, Front Desk, Reservations, Rooms, Guests, Housekeeping, Restaurant, Maintenance |
| Exec. Housekeeper | `housekeeping` | `hk123` | Dashboard, Rooms, Housekeeping, Maintenance, Inventory |
| F&B Captain | `pos` | `pos123` | Dashboard, Restaurant & KOT, Inventory, Guests |
| Finance Controller | `accounts` | `acc123` | Dashboard, Finance, Purchases, Inventory, Staff, Reports, Settings |
