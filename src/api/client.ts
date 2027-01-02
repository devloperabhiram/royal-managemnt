export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const ACTIVE_HOTEL_KEY = 'gr_active_hotel_id';

export function getActiveHotelId(): string {
  try {
    return localStorage.getItem(ACTIVE_HOTEL_KEY) || '';
  } catch {
    return '';
  }
}

export function setActiveHotelId(hotelId: string) {
  try {
    if (hotelId) localStorage.setItem(ACTIVE_HOTEL_KEY, hotelId);
    else localStorage.removeItem(ACTIVE_HOTEL_KEY);
  } catch { /* ignore */ }
}

export async function api<T>(url: string, options: RequestInit = {}): Promise<T> {
  const activeHotel = getActiveHotelId();
  const res = await fetch(url, {
    cache: 'no-store',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(activeHotel ? { 'x-hotel-id': activeHotel } : {}),
      ...(options.headers || {}),
    },
    ...options,
  });

  if (res.status === 204) return {} as T;
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();

  if (!res.ok) {
    const msg = typeof data === 'object' && data && 'error' in data ? String(data.error) : `Request failed (${res.status})`;
    throw new ApiError(res.status, msg);
  }
  return data as T;
}

export function formatINR(amount: number | string | undefined | null): string {
  const num = Number(amount || 0);
  return `₹${Math.round(num).toLocaleString('en-IN')}`;
}
