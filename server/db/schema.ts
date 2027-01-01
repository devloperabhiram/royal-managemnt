export const SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS hotels (
  id TEXT PRIMARY KEY,
  hotel_name TEXT NOT NULL,
  branch_name TEXT NOT NULL DEFAULT 'Main Property',
  tagline TEXT NOT NULL DEFAULT 'Luxury Hospitality',
  address TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  gstin TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT '₹',
  checkin_time TEXT NOT NULL DEFAULT '14:00',
  checkout_time TEXT NOT NULL DEFAULT '11:00',
  gst_low_rate REAL NOT NULL DEFAULT 12,
  gst_high_rate REAL NOT NULL DEFAULT 18,
  gst_threshold REAL NOT NULL DEFAULT 7500,
  business_date TEXT NOT NULL,
  total_rooms INTEGER NOT NULL DEFAULT 0,
  plan TEXT NOT NULL DEFAULT 'Enterprise SaaS',
  owner_uid TEXT,
  owner_email TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'suspended', 'inactive')),
  verified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  firebase_uid TEXT UNIQUE,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  initials TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('super_admin', 'admin', 'platform_team', 'developer', 'owner', 'gm', 'manager', 'front_desk', 'housekeeping', 'pos', 'accounts', 'cleaner', 'staff')),
  role_label TEXT NOT NULL,
  department TEXT NOT NULL,
  hotel_id TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'suspended', 'inactive', 'pending_verification')),
  email_verified INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS shifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  user_name TEXT NOT NULL,
  role TEXT NOT NULL,
  shift_name TEXT NOT NULL,
  opened_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at TEXT,
  opening_float REAL NOT NULL DEFAULT 0,
  cash_collected REAL NOT NULL DEFAULT 0,
  upi_collected REAL NOT NULL DEFAULT 0,
  card_collected REAL NOT NULL DEFAULT 0,
  bank_collected REAL NOT NULL DEFAULT 0,
  petty_cash_out REAL NOT NULL DEFAULT 0,
  counted_cash REAL,
  variance REAL,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'Open' CHECK(status IN ('Open', 'Closed')),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS rooms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT NOT NULL,
  number TEXT NOT NULL,
  floor TEXT NOT NULL CHECK(floor IN ('ground', 'first', 'second', 'third')),
  type TEXT NOT NULL,
  tariff REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'available' CHECK(status IN ('available', 'occupied', 'reserved', 'dirty', 'cleaning', 'maintenance')),
  hk_status TEXT NOT NULL DEFAULT 'Clean' CHECK(hk_status IN ('Clean', 'Dirty', 'Cleaning', 'Inspection', 'OOO')),
  max_occupancy INTEGER NOT NULL DEFAULT 2,
  amenities TEXT NOT NULL DEFAULT '[]',
  notes TEXT,
  UNIQUE(hotel_id, number),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS rate_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT NOT NULL,
  name TEXT NOT NULL,
  room_type TEXT NOT NULL,
  multiplier REAL NOT NULL DEFAULT 1.0,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS guests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  city TEXT,
  id_type TEXT,
  id_number TEXT,
  id_doc_path TEXT,
  dob TEXT,
  gender TEXT,
  address TEXT,
  pincode TEXT,
  post_office TEXT,
  district TEXT,
  state TEXT,
  id_verified INTEGER NOT NULL DEFAULT 0,
  id_verification_method TEXT NOT NULL DEFAULT '',
  id_verified_at TEXT,
  id_locked INTEGER NOT NULL DEFAULT 0,
  loyalty_tier TEXT NOT NULL DEFAULT 'Regular' CHECK(loyalty_tier IN ('Regular', 'Silver', 'Gold', 'VIP')),
  preferences TEXT,
  company_name TEXT,
  gstin TEXT,
  total_stays INTEGER NOT NULL DEFAULT 0,
  total_spend REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS reservations (
  id TEXT PRIMARY KEY,
  hotel_id TEXT NOT NULL,
  guest_id INTEGER,
  guest_name TEXT NOT NULL,
  guest_phone TEXT NOT NULL,
  guest_email TEXT,
  room_number TEXT NOT NULL,
  room_type TEXT NOT NULL,
  checkin_date TEXT NOT NULL,
  checkout_date TEXT NOT NULL,
  nights INTEGER NOT NULL DEFAULT 1,
  nightly_rate REAL NOT NULL,
  source TEXT NOT NULL DEFAULT 'Direct Web',
  status TEXT NOT NULL DEFAULT 'Confirmed' CHECK(status IN ('Inquiry', 'Confirmed', 'Checked In', 'Checked Out', 'Cancelled', 'No-Show')),
  advance_paid REAL NOT NULL DEFAULT 0,
  payment_status TEXT NOT NULL DEFAULT 'Unpaid' CHECK(payment_status IN ('Unpaid', 'Partial', 'Paid')),
  arrival_time TEXT DEFAULT '14:00',
  notes TEXT,
  guest_dob TEXT,
  guest_address TEXT,
  guest_pincode TEXT,
  id_verified INTEGER NOT NULL DEFAULT 0,
  id_verification_method TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE,
  FOREIGN KEY (guest_id) REFERENCES guests(id)
);

CREATE TABLE IF NOT EXISTS folios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT NOT NULL,
  folio_no TEXT UNIQUE NOT NULL,
  reservation_id TEXT NOT NULL,
  guest_id INTEGER,
  guest_name TEXT NOT NULL,
  room_number TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Open' CHECK(status IN ('Open', 'Settled')),
  invoice_no TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  settled_at TEXT,
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE,
  FOREIGN KEY (reservation_id) REFERENCES reservations(id)
);

CREATE TABLE IF NOT EXISTS folio_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  folio_id INTEGER NOT NULL,
  category TEXT NOT NULL CHECK(category IN ('room', 'fb', 'minibar', 'laundry', 'spa', 'misc', 'advance', 'discount')),
  description TEXT NOT NULL,
  amount REAL NOT NULL,
  gst_rate REAL NOT NULL DEFAULT 12,
  gst_amount REAL NOT NULL DEFAULT 0,
  posted_by TEXT NOT NULL DEFAULT 'System',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (folio_id) REFERENCES folios(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS transactions (
  id TEXT PRIMARY KEY,
  hotel_id TEXT NOT NULL,
  folio_id INTEGER,
  reservation_id TEXT,
  shift_id INTEGER,
  guest_name TEXT NOT NULL,
  ref_code TEXT NOT NULL,
  method TEXT NOT NULL,
  amount REAL NOT NULL,
  tx_type TEXT NOT NULL DEFAULT 'Receipt' CHECK(tx_type IN ('Receipt', 'Refund', 'Posted')),
  status TEXT NOT NULL DEFAULT 'Settled',
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS housekeeping_tasks (
  id TEXT PRIMARY KEY,
  hotel_id TEXT NOT NULL,
  room_number TEXT NOT NULL,
  task_type TEXT NOT NULL,
  assigned_staff TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'Normal' CHECK(priority IN ('Urgent', 'High', 'Normal')),
  status TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending', 'In Progress', 'Inspection', 'Completed')),
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT,
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS lost_and_found (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT NOT NULL,
  room_number TEXT,
  item_name TEXT NOT NULL,
  found_by TEXT NOT NULL,
  found_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Stored' CHECK(status IN ('Stored', 'Claimed', 'Disposed')),
  claimed_by TEXT,
  notes TEXT,
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS restaurant_tables (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT NOT NULL,
  table_no TEXT NOT NULL,
  zone TEXT NOT NULL,
  capacity INTEGER NOT NULL DEFAULT 4,
  status TEXT NOT NULL DEFAULT 'Available' CHECK(status IN ('Available', 'Occupied', 'Reserved')),
  current_kot_id TEXT,
  UNIQUE(hotel_id, table_no),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS inventory_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT NOT NULL,
  sku TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  unit TEXT NOT NULL,
  current_stock REAL NOT NULL DEFAULT 0,
  reorder_level REAL NOT NULL DEFAULT 10,
  unit_cost REAL NOT NULL DEFAULT 0,
  last_restocked TEXT,
  UNIQUE(hotel_id, sku),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS stock_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT NOT NULL,
  inventory_item_id INTEGER NOT NULL,
  change_qty REAL NOT NULL,
  reason TEXT NOT NULL,
  reference_id TEXT,
  logged_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (inventory_item_id) REFERENCES inventory_items(id)
);

CREATE TABLE IF NOT EXISTS menu_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  price REAL NOT NULL,
  is_veg INTEGER NOT NULL DEFAULT 1,
  inventory_item_id INTEGER,
  deduct_qty REAL NOT NULL DEFAULT 0,
  available INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS kitchen_orders (
  id TEXT PRIMARY KEY,
  hotel_id TEXT NOT NULL,
  order_type TEXT NOT NULL CHECK(order_type IN ('Dine-In', 'Room Service')),
  table_no TEXT,
  room_number TEXT,
  reservation_id TEXT,
  guest_name TEXT NOT NULL,
  items_json TEXT NOT NULL,
  subtotal REAL NOT NULL,
  gst_amount REAL NOT NULL,
  total_amount REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'New' CHECK(status IN ('New', 'Preparing', 'Ready', 'Served', 'Billed')),
  payment_status TEXT NOT NULL DEFAULT 'Open' CHECK(payment_status IN ('Open', 'Posted to Folio', 'Settled')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS vendors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  contact_person TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  gstin TEXT,
  payment_terms TEXT DEFAULT 'Net 15',
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS purchase_orders (
  id TEXT PRIMARY KEY,
  hotel_id TEXT NOT NULL,
  vendor_id INTEGER NOT NULL,
  vendor_name TEXT NOT NULL,
  items_json TEXT NOT NULL,
  total_amount REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'Ordered' CHECK(status IN ('Draft', 'Ordered', 'Received', 'Cancelled')),
  expected_date TEXT,
  received_date TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE,
  FOREIGN KEY (vendor_id) REFERENCES vendors(id)
);

CREATE TABLE IF NOT EXISTS maintenance_tickets (
  id TEXT PRIMARY KEY,
  hotel_id TEXT NOT NULL,
  room_number TEXT,
  location TEXT NOT NULL,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  priority TEXT NOT NULL DEFAULT 'Normal' CHECK(priority IN ('Critical', 'High', 'Normal')),
  block_room_ooo INTEGER NOT NULL DEFAULT 0,
  assigned_to TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Open' CHECK(status IN ('Open', 'In Progress', 'Resolved')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT,
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  hotel_id TEXT NOT NULL,
  category TEXT NOT NULL,
  vendor TEXT NOT NULL,
  amount REAL NOT NULL,
  payment_mode TEXT NOT NULL,
  shift_id INTEGER,
  reference_no TEXT,
  notes TEXT,
  recorded_by TEXT NOT NULL,
  expense_date TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS staff (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT NOT NULL,
  emp_code TEXT NOT NULL,
  full_name TEXT NOT NULL,
  department TEXT NOT NULL,
  role_title TEXT NOT NULL,
  phone TEXT NOT NULL,
  zone TEXT,
  shift_slot TEXT NOT NULL DEFAULT 'Morning (07:00-15:30)',
  salary_monthly REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Active',
  today_attendance TEXT NOT NULL DEFAULT 'Present' CHECK(today_attendance IN ('Present', 'On Leave', 'Off Duty', 'Late')),
  UNIQUE(hotel_id, emp_code),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT,
  module TEXT NOT NULL,
  action TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  user_name TEXT NOT NULL,
  user_role TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'info',
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS security_scans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  engine TEXT NOT NULL,
  antivirus_status TEXT NOT NULL,
  files_scanned INTEGER NOT NULL DEFAULT 0,
  threats_count INTEGER NOT NULL DEFAULT 0,
  bugs_count INTEGER NOT NULL DEFAULT 0,
  report_json TEXT NOT NULL,
  triggered_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS automation_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_name TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  action_type TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS automation_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_name TEXT NOT NULL,
  direction TEXT NOT NULL CHECK(direction IN ('outbound', 'inbound', 'local')),
  target_url TEXT NOT NULL,
  status_code INTEGER NOT NULL DEFAULT 200,
  success INTEGER NOT NULL DEFAULT 1,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  payload_json TEXT NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- === OWNER PANEL MASTER MODULES (02-46) ===
CREATE TABLE IF NOT EXISTS branches (
  id TEXT PRIMARY KEY,
  hotel_id TEXT NOT NULL,
  branch_name TEXT NOT NULL,
  city TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  manager_user_id INTEGER,
  manager_name TEXT NOT NULL DEFAULT 'Unassigned',
  staff_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'inactive')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS hostel_beds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT NOT NULL,
  dorm_name TEXT NOT NULL,
  room_number TEXT NOT NULL DEFAULT '',
  bed_number TEXT NOT NULL,
  sharing_type TEXT NOT NULL DEFAULT '4-Sharing',
  resident_name TEXT NOT NULL DEFAULT '',
  resident_phone TEXT NOT NULL DEFAULT '',
  plan_type TEXT NOT NULL DEFAULT 'Monthly',
  meal_plan TEXT NOT NULL DEFAULT 'Breakfast + Dinner',
  monthly_rent REAL NOT NULL DEFAULT 0,
  checkin_date TEXT NOT NULL DEFAULT '',
  checkout_date TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Vacant' CHECK(status IN ('Vacant', 'Occupied', 'Reserved', 'Maintenance')),
  rules_notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS pricing_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT NOT NULL,
  name TEXT NOT NULL,
  rule_type TEXT NOT NULL DEFAULT 'Seasonal',
  room_category TEXT NOT NULL DEFAULT 'All Categories',
  rate_mode TEXT NOT NULL DEFAULT 'Daily',
  adjustment_value REAL NOT NULL DEFAULT 0,
  extra_bed_charge REAL NOT NULL DEFAULT 0,
  child_charge REAL NOT NULL DEFAULT 0,
  early_checkin_fee REAL NOT NULL DEFAULT 0,
  late_checkout_fee REAL NOT NULL DEFAULT 0,
  min_stay INTEGER NOT NULL DEFAULT 1,
  max_stay INTEGER NOT NULL DEFAULT 30,
  cutoff_hours INTEGER NOT NULL DEFAULT 0,
  start_date TEXT NOT NULL DEFAULT '',
  end_date TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS ota_channels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT NOT NULL,
  channel_name TEXT NOT NULL,
  provider_type TEXT NOT NULL DEFAULT 'OTA',
  api_endpoint TEXT NOT NULL DEFAULT '',
  commission_pct REAL NOT NULL DEFAULT 15,
  rate_markup_pct REAL NOT NULL DEFAULT 0,
  sync_availability INTEGER NOT NULL DEFAULT 1,
  sync_bookings INTEGER NOT NULL DEFAULT 1,
  sync_cancellations INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'Connected' CHECK(status IN ('Connected', 'Paused', 'Error')),
  last_sync_at TEXT,
  last_error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_module_permissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  module_key TEXT NOT NULL,
  custom_role_name TEXT NOT NULL DEFAULT '',
  can_view INTEGER NOT NULL DEFAULT 1,
  can_create INTEGER NOT NULL DEFAULT 0,
  can_edit INTEGER NOT NULL DEFAULT 0,
  can_delete INTEGER NOT NULL DEFAULT 0,
  can_approve INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(hotel_id, user_id, module_key),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_login_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  hotel_id TEXT,
  email TEXT NOT NULL,
  ip_address TEXT NOT NULL DEFAULT '',
  device_info TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Success',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS staff_attendance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT NOT NULL,
  staff_id INTEGER,
  staff_name TEXT NOT NULL,
  att_date TEXT NOT NULL,
  shift_name TEXT NOT NULL DEFAULT 'Morning Shift',
  checkin_time TEXT NOT NULL DEFAULT '',
  checkout_time TEXT NOT NULL DEFAULT '',
  overtime_hours REAL NOT NULL DEFAULT 0,
  leave_status TEXT NOT NULL DEFAULT 'None',
  status TEXT NOT NULL DEFAULT 'Present' CHECK(status IN ('Present', 'Late', 'Absent', 'On Leave', 'Holiday')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS salary_payrolls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT NOT NULL,
  staff_id INTEGER,
  staff_name TEXT NOT NULL,
  pay_month TEXT NOT NULL,
  basic_salary REAL NOT NULL DEFAULT 0,
  allowances REAL NOT NULL DEFAULT 0,
  overtime_pay REAL NOT NULL DEFAULT 0,
  bonus REAL NOT NULL DEFAULT 0,
  deductions REAL NOT NULL DEFAULT 0,
  advances REAL NOT NULL DEFAULT 0,
  net_salary REAL NOT NULL DEFAULT 0,
  payment_status TEXT NOT NULL DEFAULT 'Pending' CHECK(payment_status IN ('Pending', 'Processed', 'Paid')),
  paid_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS guest_service_requests (
  id TEXT PRIMARY KEY,
  hotel_id TEXT NOT NULL,
  room_number TEXT NOT NULL DEFAULT '',
  guest_name TEXT NOT NULL,
  service_type TEXT NOT NULL,
  assigned_staff TEXT NOT NULL DEFAULT 'Concierge',
  priority TEXT NOT NULL DEFAULT 'Normal' CHECK(priority IN ('Urgent', 'High', 'Normal')),
  status TEXT NOT NULL DEFAULT 'Open' CHECK(status IN ('Open', 'In Progress', 'Completed', 'Cancelled')),
  notes TEXT NOT NULL DEFAULT '',
  feedback TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT,
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS facility_bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT NOT NULL,
  facility_type TEXT NOT NULL,
  facility_name TEXT NOT NULL,
  guest_name TEXT NOT NULL,
  booking_date TEXT NOT NULL,
  slot_time TEXT NOT NULL,
  price REAL NOT NULL DEFAULT 0,
  instructor_staff TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Confirmed' CHECK(status IN ('Confirmed', 'Completed', 'Cancelled')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS banquet_events (
  id TEXT PRIMARY KEY,
  hotel_id TEXT NOT NULL,
  hall_name TEXT NOT NULL,
  event_type TEXT NOT NULL,
  event_title TEXT NOT NULL,
  client_name TEXT NOT NULL,
  client_phone TEXT NOT NULL DEFAULT '',
  event_date TEXT NOT NULL,
  guest_count INTEGER NOT NULL DEFAULT 50,
  package_name TEXT NOT NULL DEFAULT 'Standard Event Package',
  package_price REAL NOT NULL DEFAULT 0,
  catering_notes TEXT NOT NULL DEFAULT '',
  decor_notes TEXT NOT NULL DEFAULT '',
  assigned_staff TEXT NOT NULL DEFAULT '',
  advance_paid REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Booked' CHECK(status IN ('Inquiry', 'Booked', 'Completed', 'Cancelled')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS compliance_documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT NOT NULL,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  reference_no TEXT NOT NULL DEFAULT '',
  entity_name TEXT NOT NULL DEFAULT '',
  file_url TEXT NOT NULL DEFAULT '',
  expiry_date TEXT NOT NULL DEFAULT '',
  access_scope TEXT NOT NULL DEFAULT 'Owner & Manager',
  status TEXT NOT NULL DEFAULT 'Valid' CHECK(status IN ('Valid', 'Expiring Soon', 'Expired', 'Pending')),
  uploaded_by TEXT NOT NULL DEFAULT 'Owner',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS offers_coupons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT NOT NULL,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  discount_type TEXT NOT NULL DEFAULT 'Percentage' CHECK(discount_type IN ('Percentage', 'Fixed')),
  discount_value REAL NOT NULL DEFAULT 0,
  category TEXT NOT NULL DEFAULT 'Seasonal Offer',
  min_nights INTEGER NOT NULL DEFAULT 1,
  usage_limit INTEGER NOT NULL DEFAULT 100,
  used_count INTEGER NOT NULL DEFAULT 0,
  valid_from TEXT NOT NULL DEFAULT '',
  valid_to TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS stay_packages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT NOT NULL,
  name TEXT NOT NULL,
  package_type TEXT NOT NULL DEFAULT 'Family Package',
  room_category TEXT NOT NULL DEFAULT 'Deluxe Room',
  nights INTEGER NOT NULL DEFAULT 2,
  price REAL NOT NULL DEFAULT 0,
  inclusions TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS guest_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT NOT NULL,
  guest_name TEXT NOT NULL,
  room_number TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Room & Stay',
  rating INTEGER NOT NULL DEFAULT 5,
  comment TEXT NOT NULL,
  owner_reply TEXT NOT NULL DEFAULT '',
  is_complaint INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Open' CHECK(status IN ('Open', 'Replied', 'Resolved')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS marketing_campaigns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT NOT NULL,
  title TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'Email',
  audience TEXT NOT NULL DEFAULT 'All Guests',
  subject TEXT NOT NULL DEFAULT '',
  message_body TEXT NOT NULL,
  scheduled_at TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Draft' CHECK(status IN ('Draft', 'Scheduled', 'Sent')),
  sent_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS property_website_settings (
  hotel_id TEXT PRIMARY KEY,
  public_slug TEXT NOT NULL DEFAULT '',
  hero_title TEXT NOT NULL DEFAULT '',
  hero_subtitle TEXT NOT NULL DEFAULT '',
  custom_domain TEXT NOT NULL DEFAULT '',
  seo_title TEXT NOT NULL DEFAULT '',
  seo_description TEXT NOT NULL DEFAULT '',
  booking_enabled INTEGER NOT NULL DEFAULT 1,
  gallery_json TEXT NOT NULL DEFAULT '[]',
  whatsapp_number TEXT NOT NULL DEFAULT '',
  google_maps_url TEXT NOT NULL DEFAULT '',
  policies_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS owner_support_tickets (
  id TEXT PRIMARY KEY,
  hotel_id TEXT NOT NULL,
  owner_email TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Technical Support',
  priority TEXT NOT NULL DEFAULT 'Normal',
  subject TEXT NOT NULL,
  description TEXT NOT NULL,
  attachment_url TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Open' CHECK(status IN ('Open', 'In Progress', 'Resolved')),
  replies_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS owner_backups (
  id TEXT PRIMARY KEY,
  hotel_id TEXT NOT NULL,
  owner_email TEXT NOT NULL,
  backup_type TEXT NOT NULL DEFAULT 'Full JSON Snapshot',
  record_count INTEGER NOT NULL DEFAULT 0,
  file_size_kb REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Completed',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

-- === SUPER ADMIN & ADMIN GRANULAR PERMISSIONS ===
CREATE TABLE IF NOT EXISTS platform_user_permissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  section_key TEXT NOT NULL,
  custom_role_name TEXT NOT NULL DEFAULT '',
  can_view INTEGER NOT NULL DEFAULT 1,
  can_create INTEGER NOT NULL DEFAULT 0,
  can_edit INTEGER NOT NULL DEFAULT 0,
  can_delete INTEGER NOT NULL DEFAULT 0,
  can_approve INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, section_key),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS saas_roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  permissions_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- === SUPER ADMIN MASTER & EXTRA MODULES ===
CREATE TABLE IF NOT EXISTS saas_subscription_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  tier TEXT NOT NULL DEFAULT 'Standard',
  monthly_price REAL NOT NULL DEFAULT 0,
  yearly_price REAL NOT NULL DEFAULT 0,
  max_properties INTEGER NOT NULL DEFAULT 1,
  max_rooms INTEGER NOT NULL DEFAULT 50,
  max_staff INTEGER NOT NULL DEFAULT 25,
  trial_days INTEGER NOT NULL DEFAULT 14,
  grace_days INTEGER NOT NULL DEFAULT 7,
  features_json TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS saas_invoices (
  id TEXT PRIMARY KEY,
  hotel_id TEXT,
  hotel_name TEXT NOT NULL DEFAULT '',
  owner_email TEXT NOT NULL,
  plan_name TEXT NOT NULL DEFAULT 'Enterprise SaaS',
  amount REAL NOT NULL DEFAULT 0,
  tax_amount REAL NOT NULL DEFAULT 0,
  total_amount REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Unpaid' CHECK(status IN ('Paid', 'Unpaid', 'Overdue', 'Cancelled', 'Refunded')),
  due_date TEXT NOT NULL DEFAULT '',
  paid_at TEXT,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS saas_payments (
  id TEXT PRIMARY KEY,
  invoice_id TEXT,
  hotel_id TEXT,
  owner_email TEXT NOT NULL,
  amount REAL NOT NULL DEFAULT 0,
  method TEXT NOT NULL DEFAULT 'UPI',
  gateway_ref TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Success' CHECK(status IN ('Success', 'Pending', 'Failed', 'Refunded')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS saas_announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Platform Update',
  audience TEXT NOT NULL DEFAULT 'All Owners',
  message TEXT NOT NULL,
  scheduled_at TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Published' CHECK(status IN ('Draft', 'Scheduled', 'Published')),
  created_by TEXT NOT NULL DEFAULT 'Super Admin',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS saas_cms_pages (
  slug TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Legal & Policy',
  content TEXT NOT NULL DEFAULT '',
  seo_title TEXT NOT NULL DEFAULT '',
  seo_desc TEXT NOT NULL DEFAULT '',
  published INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS saas_global_settings (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  platform_name TEXT NOT NULL DEFAULT 'Hospitality Cloud PMS',
  tagline TEXT NOT NULL DEFAULT 'Enterprise Multi-Tenant Hotel SaaS',
  logo_url TEXT NOT NULL DEFAULT '',
  favicon_url TEXT NOT NULL DEFAULT '',
  default_language TEXT NOT NULL DEFAULT 'English',
  default_currency TEXT NOT NULL DEFAULT 'INR (₹)',
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  country TEXT NOT NULL DEFAULT 'India',
  maintenance_mode INTEGER NOT NULL DEFAULT 0,
  maintenance_message TEXT NOT NULL DEFAULT '',
  registration_enabled INTEGER NOT NULL DEFAULT 1,
  booking_enabled INTEGER NOT NULL DEFAULT 1,
  two_factor_required INTEGER NOT NULL DEFAULT 0,
  password_min_length INTEGER NOT NULL DEFAULT 6,
  max_login_attempts INTEGER NOT NULL DEFAULT 5,
  ip_allowlist TEXT NOT NULL DEFAULT '',
  gst_rate REAL NOT NULL DEFAULT 18,
  retention_days INTEGER NOT NULL DEFAULT 365,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS saas_leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contact_name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  property_name TEXT NOT NULL DEFAULT '',
  stage TEXT NOT NULL DEFAULT 'New Lead' CHECK(stage IN ('New Lead', 'Demo Scheduled', 'Trial Active', 'Converted', 'Closed Lost')),
  assigned_to TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS saas_referrals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  affiliate_name TEXT NOT NULL,
  affiliate_email TEXT NOT NULL DEFAULT '',
  commission_pct REAL NOT NULL DEFAULT 10,
  signups_count INTEGER NOT NULL DEFAULT 0,
  earnings REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Approved' CHECK(status IN ('Pending', 'Approved', 'Suspended')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS saas_incidents (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'Medium' CHECK(severity IN ('Low', 'Medium', 'High', 'Critical')),
  service_name TEXT NOT NULL DEFAULT 'Platform Core',
  scope TEXT NOT NULL DEFAULT 'Platform',
  status TEXT NOT NULL DEFAULT 'Open' CHECK(status IN ('Open', 'Investigating', 'Mitigated', 'Resolved')),
  summary TEXT NOT NULL DEFAULT '',
  rca_notes TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT 'System',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT
);

CREATE TABLE IF NOT EXISTS saas_feature_flags (
  flag_key TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  module_scope TEXT NOT NULL DEFAULT 'Global',
  enabled INTEGER NOT NULL DEFAULT 1,
  rollout_pct INTEGER NOT NULL DEFAULT 100,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS saas_domains (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT,
  domain_name TEXT NOT NULL,
  dns_status TEXT NOT NULL DEFAULT 'Pending',
  ssl_status TEXT NOT NULL DEFAULT 'Pending',
  expiry_date TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS saas_roadmap_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Feature Request',
  priority TEXT NOT NULL DEFAULT 'Medium',
  votes INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'Planned' CHECK(status IN ('Under Review', 'Planned', 'In Progress', 'Shipped')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS saas_risk_cases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_email TEXT NOT NULL,
  risk_type TEXT NOT NULL DEFAULT 'Suspicious Activity',
  severity TEXT NOT NULL DEFAULT 'Medium',
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Open' CHECK(status IN ('Open', 'Under Review', 'Restricted', 'Cleared')),
  action_taken TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS saas_property_chains (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chain_name TEXT NOT NULL,
  headquarters TEXT NOT NULL DEFAULT '',
  owner_email TEXT NOT NULL DEFAULT '',
  property_ids_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- === DEVELOPER ENGINEERING CONSOLE TABLES ===
CREATE TABLE IF NOT EXISTS dev_deployments (
  id TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  environment TEXT NOT NULL DEFAULT 'Production',
  strategy TEXT NOT NULL DEFAULT 'Rolling',
  branch TEXT NOT NULL DEFAULT 'main',
  commit_sha TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Healthy' CHECK(status IN ('Building', 'Healthy', 'Rolled Back', 'Failed')),
  notes TEXT NOT NULL DEFAULT '',
  deployed_by TEXT NOT NULL DEFAULT 'Developer',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS dev_error_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  layer TEXT NOT NULL DEFAULT 'Backend',
  severity TEXT NOT NULL DEFAULT 'Error',
  source TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL,
  stack_trace TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Open' CHECK(status IN ('Open', 'Acknowledged', 'Resolved')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS dev_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Engineering',
  priority TEXT NOT NULL DEFAULT 'High',
  assigned_to TEXT NOT NULL DEFAULT '',
  sprint TEXT NOT NULL DEFAULT 'Current Sprint',
  status TEXT NOT NULL DEFAULT 'Todo' CHECK(status IN ('Todo', 'In Progress', 'Review', 'Done')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS dev_runbooks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Deployment Runbook',
  content TEXT NOT NULL,
  version TEXT NOT NULL DEFAULT 'v1.0',
  updated_by TEXT NOT NULL DEFAULT 'Developer',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS dev_benchmarks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  endpoint TEXT NOT NULL,
  concurrency INTEGER NOT NULL DEFAULT 10,
  avg_ms REAL NOT NULL DEFAULT 0,
  p95_ms REAL NOT NULL DEFAULT 0,
  status_ok INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS dev_sandboxes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  branch TEXT NOT NULL DEFAULT 'feature',
  env_profile TEXT NOT NULL DEFAULT 'Staging',
  status TEXT NOT NULL DEFAULT 'Active' CHECK(status IN ('Active', 'Stopped', 'Expired')),
  expires_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- === EXTENDED SUPER ADMIN & DEVELOPER ENTERPRISE TABLES ===
CREATE TABLE IF NOT EXISTS saas_credit_notes (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL,
  owner_email TEXT NOT NULL,
  amount REAL NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Issued' CHECK(status IN ('Issued', 'Applied', 'Void')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS saas_global_offers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  discount_type TEXT NOT NULL DEFAULT 'Percentage' CHECK(discount_type IN ('Percentage', 'Fixed')),
  discount_value REAL NOT NULL DEFAULT 0,
  applicable_plan TEXT NOT NULL DEFAULT 'All Plans',
  usage_limit INTEGER NOT NULL DEFAULT 100,
  used_count INTEGER NOT NULL DEFAULT 0,
  valid_from TEXT NOT NULL DEFAULT '',
  valid_to TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS saas_tenant_quotas (
  hotel_id TEXT PRIMARY KEY,
  max_users INTEGER NOT NULL DEFAULT 25,
  max_rooms INTEGER NOT NULL DEFAULT 100,
  max_api_requests_mo INTEGER NOT NULL DEFAULT 50000,
  max_storage_mb INTEGER NOT NULL DEFAULT 1024,
  api_requests_used INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS saas_privacy_requests (
  id TEXT PRIMARY KEY,
  hotel_id TEXT,
  user_email TEXT NOT NULL,
  request_type TEXT NOT NULL DEFAULT 'Data Export' CHECK(request_type IN ('Data Export', 'Data Deletion', 'Access Request')),
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending', 'Approved', 'Completed', 'Rejected')),
  reviewed_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS saas_maintenance_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  maintenance_mode INTEGER NOT NULL DEFAULT 0,
  message TEXT NOT NULL DEFAULT '',
  scheduled_window TEXT NOT NULL DEFAULT '',
  changed_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS dev_gateway_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rule_type TEXT NOT NULL CHECK(rule_type IN ('IP_BLOCK', 'IP_ALLOW', 'RATE_LIMIT')),
  pattern TEXT NOT NULL,
  limit_rpm INTEGER NOT NULL DEFAULT 120,
  enabled INTEGER NOT NULL DEFAULT 1,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS dev_secret_metadata (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  secret_name TEXT UNIQUE NOT NULL,
  provider TEXT NOT NULL,
  rotation_days INTEGER NOT NULL DEFAULT 90,
  last_rotated_at TEXT NOT NULL DEFAULT (datetime('now')),
  status TEXT NOT NULL DEFAULT 'Healthy' CHECK(status IN ('Healthy', 'Rotation Due', 'Pending')),
  updated_by TEXT NOT NULL DEFAULT 'Developer'
);

CREATE TABLE IF NOT EXISTS dev_recovery_drills (
  id TEXT PRIMARY KEY,
  drill_type TEXT NOT NULL DEFAULT 'SQLite Integrity + Checksum',
  integrity_status TEXT NOT NULL DEFAULT 'ok',
  sha256_prefix TEXT NOT NULL DEFAULT '',
  rto_seconds REAL NOT NULL DEFAULT 0,
  rpo_minutes INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  run_by TEXT NOT NULL DEFAULT 'Developer',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS dev_qa_runs (
  id TEXT PRIMARY KEY,
  suite_name TEXT NOT NULL DEFAULT 'Full API & Security Smoke Suite',
  passed_checks INTEGER NOT NULL DEFAULT 0,
  failed_checks INTEGER NOT NULL DEFAULT 0,
  duration_ms REAL NOT NULL DEFAULT 0,
  details_json TEXT NOT NULL DEFAULT '[]',
  triggered_by TEXT NOT NULL DEFAULT 'Developer',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS dev_cost_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service_name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Compute',
  monthly_estimate_inr REAL NOT NULL DEFAULT 0,
  usage_metric TEXT NOT NULL DEFAULT '',
  optimization_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS saas_subscription_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT NOT NULL,
  action TEXT NOT NULL,
  days_added INTEGER NOT NULL DEFAULT 0,
  previous_expiry TEXT NOT NULL DEFAULT '',
  new_expiry TEXT NOT NULL DEFAULT '',
  performed_by TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (hotel_id) REFERENCES hotels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS pending_email_changes (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  new_email TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS kyc_verifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hotel_id TEXT,
  provider TEXT NOT NULL,
  env TEXT NOT NULL DEFAULT 'sandbox',
  id_type TEXT NOT NULL,
  masked_id_number TEXT NOT NULL,
  mode TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('verified', 'rejected', 'age_revoked', 'error')),
  billable INTEGER NOT NULL DEFAULT 0,
  age_checked INTEGER,
  verified_name TEXT NOT NULL DEFAULT '',
  performed_by TEXT NOT NULL DEFAULT '',
  error_reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS digilocker_sessions (
  state TEXT PRIMARY KEY,
  hotel_id TEXT,
  user_id INTEGER NOT NULL,
  entered_name TEXT NOT NULL DEFAULT '',
  code_verifier TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'completed', 'failed', 'age_revoked')),
  result_json TEXT NOT NULL DEFAULT '{}',
  error_message TEXT NOT NULL DEFAULT '',
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;
