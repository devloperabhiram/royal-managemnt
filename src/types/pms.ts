export type UserRole =
  | 'super_admin'
  | 'admin'
  | 'platform_team'
  | 'developer'
  | 'owner'
  | 'gm'
  | 'manager'
  | 'front_desk'
  | 'housekeeping'
  | 'pos'
  | 'accounts'
  | 'cleaner'
  | 'staff';

export type ModuleKey =
  | 'superadmin'
  | 'superadmin-ops'
  | 'developer'
  | 'developer-ops'
  | 'owner-overview'
  | 'owner-hospitality'
  | 'owner-workforce'
  | 'owner-growth'
  | 'owner-governance'
  | 'team'
  | 'dashboard'
  | 'frontdesk'
  | 'reservations'
  | 'rooms'
  | 'guests'
  | 'housekeeping'
  | 'restaurant'
  | 'inventory'
  | 'purchases'
  | 'finance'
  | 'staff'
  | 'maintenance'
  | 'reports'
  | 'settings'
  | 'profile'
  | 'engines';

export interface AuthUser {
  id: number;
  firebase_uid: string | null;
  email: string;
  full_name: string;
  initials: string;
  role: UserRole;
  role_label: string;
  department: string;
  hotel_id: string | null;
  hotel_name: string | null;
  status: string;
  email_verified: number;
}

export interface Shift {
  id: number;
  hotel_id: string;
  user_id: number;
  user_name: string;
  role: string;
  shift_name: string;
  opened_at: string;
  closed_at: string | null;
  opening_float: number;
  cash_collected: number;
  upi_collected: number;
  card_collected: number;
  bank_collected: number;
  petty_cash_out: number;
  counted_cash: number | null;
  variance: number | null;
  notes: string | null;
  status: 'Open' | 'Closed';
}

export interface Room {
  number: string;
  floor: 'ground' | 'first' | 'second' | 'third';
  type: string;
  tariff: number;
  status: 'available' | 'occupied' | 'reserved' | 'dirty' | 'cleaning' | 'maintenance';
  hk_status: 'Clean' | 'Dirty' | 'Cleaning' | 'Inspection' | 'OOO';
  max_occupancy: number;
  amenities: string;
  notes: string | null;
  guest?: string | null;
  reservation_id?: string | null;
  checkout?: string | null;
  active_res_id?: string | null;
  current_guest?: string | null;
  checkout_date?: string | null;
}

export interface Reservation {
  id: string;
  guest_id: number;
  guest_name: string;
  guest_phone: string;
  guest_email: string;
  room_number: string;
  room_type: string;
  checkin_date: string;
  checkout_date: string;
  nights: number;
  nightly_rate: number;
  source: string;
  status: 'Inquiry' | 'Confirmed' | 'Checked In' | 'Checked Out' | 'Cancelled' | 'No-Show';
  advance_paid: number;
  payment_status: 'Unpaid' | 'Partial' | 'Paid';
  arrival_time: string;
  notes: string;
  folio_id?: number;
  folio_status?: string;
  gross_total?: number;
  bill_total?: number;
}

export interface Guest {
  id: number;
  full_name: string;
  phone: string;
  email: string;
  city: string;
  id_type: string;
  id_number: string;
  dob?: string;
  gender?: string;
  address?: string;
  pincode?: string;
  post_office?: string;
  district?: string;
  state?: string;
  id_verified?: number;
  id_verification_method?: string;
  id_verified_at?: string;
  id_locked?: number;
  loyalty_tier: 'Regular' | 'Silver' | 'Gold' | 'VIP';
  preferences: string;
  company_name: string;
  gstin: string;
  total_stays: number;
  total_spend: number;
  created_at: string;
}

export interface HousekeepingTask {
  id: string;
  room_number: string;
  task_type: string;
  assigned_staff: string;
  priority: 'Urgent' | 'High' | 'Normal';
  status: 'Pending' | 'In Progress' | 'Inspection' | 'Completed';
  notes: string;
  created_at: string;
  completed_at: string | null;
}

export interface Transaction {
  id: string;
  folio_id: number | null;
  reservation_id: string | null;
  shift_id: number | null;
  guest_name: string;
  ref_code: string;
  method: string;
  amount: number;
  tx_type: 'Receipt' | 'Refund' | 'Posted';
  status: string;
  note: string;
  created_at: string;
}

export interface NotificationItem {
  id: number;
  title: string;
  description: string;
  type: string;
  is_read: number;
  created_at: string;
}

export interface AuditLog {
  id: number;
  module: string;
  action: string;
  title: string;
  description: string;
  user_name: string;
  user_role: string;
  created_at: string;
}
