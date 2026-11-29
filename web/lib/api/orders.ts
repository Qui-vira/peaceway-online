import { apiFetch } from "@/lib/api";

export interface OrderItem {
  product_id: string;
  product_name: string;
  quantity: number;
  unit_price: string;
  line_total: string;
}

export interface Order {
  id: string;
  code: string;
  status: string;
  fulfilment?: "DELIVERY" | "PICKUP";
  payment_method?: string | null;
  /** Only on responses to the browser that placed / owns the order. */
  access_token?: string | null;
  /** Pay online link (bigquivdigitals.com Flutterwave flow), while unpaid. */
  pay_url?: string | null;
  fulfillment_status?: string | null;
  customer_facing_status?: string | null;
  delivery_status: string;
  subtotal: string;
  delivery_fee: string;
  total: string;
  items: OrderItem[];
  created_at: string;
}

export interface CartItem {
  product_id: string;
  product_name: string;
  selling_price: string;
  quantity: number;
}

export async function createOrder(body: {
  items: { product_id: string; quantity: number }[];
  delivery_address?: string;
  delivery_area?: string;
  delivery_note?: string;
  payment_method?: string;
  fulfilment?: "DELIVERY" | "PICKUP";
  full_name?: string;
  phone?: string;
  email?: string;
  heard_about?: string;
  attribution?: Record<string, string>;
}): Promise<Order> {
  return apiFetch<Order>("/orders", { method: "POST", body: JSON.stringify(body) });
}

export type BankAccount = { bank: string; name: string; number: string };

export async function getPaymentOptions(): Promise<{ bank_accounts: BankAccount[]; online_available: boolean }> {
  return apiFetch("/payment-options");
}

export async function getOrderByCode(code: string, token?: string): Promise<Order> {
  const qs = token ? `?t=${encodeURIComponent(token)}` : "";
  return apiFetch<Order>(`/orders/code/${encodeURIComponent(code)}${qs}`);
}

export async function uploadPaymentProof(
  code: string,
  body: { t?: string; file_b64: string; content_type: string; filename: string }
): Promise<Order> {
  return apiFetch<Order>(`/orders/code/${encodeURIComponent(code)}/proof`, { method: "POST", body: JSON.stringify(body) });
}

export async function checkOnlinePayment(code: string, token?: string): Promise<Order> {
  return apiFetch<Order>(`/orders/code/${encodeURIComponent(code)}/check-payment`, {
    method: "POST",
    body: JSON.stringify({ t: token }),
  });
}

export async function listOrders(): Promise<Order[]> {
  return apiFetch<Order[]>("/orders");
}

export async function getOrder(id: string): Promise<Order> {
  return apiFetch<Order>(`/orders/${id}`);
}

export async function trackOrder(code: string, phone: string): Promise<{
  code: string;
  status: string;
  fulfillment_status?: string | null;
  customer_facing_status?: string | null;
  pickup_code?: string | null;
  delivery_status: string;
  items: { product_name: string; quantity: number; unit_price: string; line_total: string }[];
  history: { field: string; to_value: string; note: string | null; created_at: string }[];
  created_at: string;
}> {
  const params = new URLSearchParams({ code, phone });
  return apiFetch(`/track?${params}`);
}

export async function submitPrescription(body: {
  description: string;
  file_b64?: string;
  file_type?: string;
}): Promise<{ id: string; review_status: string; created_at: string }> {
  return apiFetch("/prescriptions", { method: "POST", body: JSON.stringify(body) });
}
