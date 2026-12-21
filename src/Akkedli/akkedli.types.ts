export type AkkedliStatus = 'not_submitted' | 'submitted' | 'failed';

export type AkkedliConfirmationStatus = 'pending' | 'confirmed' | 'cancelled';

export type AkkedliCurrency =
  | 'EGP'
  | 'SAR'
  | 'AED'
  | 'USD'
  | 'MAD'
  | 'KWD'
  | 'QAR'
  | 'BHD'
  | 'OMR'
  | 'JOD';

export type AkkedliPaymentMethod =
  | 'cod'
  | 'card'
  | 'bank'
  | 'wallet'
  | 'instapay'
  | 'online';

export interface AkkedliOrderItemPayload {
  name: string;
  quantity: number;
  sku?: string;
  amount?: string;
}

export interface AkkedliOrderPayload {
  external_order_id: string;
  customer: {
    name: string;
    phone: string;
  };
  items: AkkedliOrderItemPayload[];
  total_amount: string;
  currency: AkkedliCurrency;
  shipping_cost?: string;
  payment_method?: AkkedliPaymentMethod;
  shipping_address?: {
    city?: string;
    address_line?: string;
  };
  notes?: string;
}

export interface AkkedliSubmission {
  status: AkkedliStatus;
  submittedAt?: Date;
  externalOrderId?: string;
  akkedliOrderId?: string;
  confirmationStatus?: AkkedliConfirmationStatus;
  confirmedAt?: Date;
  cancelledAt?: Date;
  lastError?: string;
  lastErrorCode?: string;
  attempts: number;
  lastWebhookEventId?: string;
  lastSyncedAt?: Date;
}

export interface AkkedliWebhookData {
  akkedli_order_id: string;
  external_order_id: string;
  status: 'confirmed' | 'cancelled' | string;
}

export interface AkkedliWebhookPayload {
  event: 'order.confirmed' | 'order.cancelled' | 'webhook.test' | string;
  event_id: string;
  occurred_at?: string;
  data?: AkkedliWebhookData;
}
