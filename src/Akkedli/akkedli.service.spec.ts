import * as crypto from 'crypto';
import { AkkedliService } from './akkedli.service';

describe('AkkedliService', () => {
  const originalEnv = process.env;

  const mockOrderModel = { findOne: jest.fn(), updateOne: jest.fn() };
  const mockSocialOrderModel = { findOne: jest.fn(), updateOne: jest.fn() };
  const mockProductModel = { updateOne: jest.fn() };
  const mockWebhookEventModel = { create: jest.fn() };

  let service: AkkedliService;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = {
      ...originalEnv,
      AKKEDLI_API_KEY: 'test-api-key',
      AKKEDLI_WEBHOOK_SECRET: 'test-webhook-secret',
    };
    service = new AkkedliService(
      mockOrderModel as any,
      mockSocialOrderModel as any,
      mockProductModel as any,
      mockWebhookEventModel as any,
    );
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('builds strict Akkedli order payload with decimal string amounts', () => {
    const orderDoc = {
      _id: '507f1f77bcf86cd799439011',
      firstName: 'Ahmed',
      lastName: 'Ali',
      phone: '01012345678',
      address: 'Main St 5, Apt 3',
      note: 'Call before delivery',
      paymentWay: 'cash',
      finalPrice: 1250,
      shippingId: { government: 'Cairo', price: 50 },
      products: [
        {
          name: 'Classic Jacket',
          productId: '507f1f77bcf86cd799439012',
          quantity: 1,
          unitPrice: 1200,
          finalPrice: 1200,
          variant: { color: 'Black', size: 'L' },
        },
      ],
    };

    const { externalOrderId, idempotencyKey, payload } =
      service.buildOrderPayload(orderDoc);

    expect(externalOrderId).toBe('EXC-507f1f77bcf86cd799439011');
    expect(idempotencyKey).toBe('akkedli-order-507f1f77bcf86cd799439011');
    expect(payload).toEqual({
      external_order_id: 'EXC-507f1f77bcf86cd799439011',
      customer: { name: 'Ahmed Ali', phone: '01012345678' },
      items: [
        {
          name: 'Classic Jacket (Black / L)',
          quantity: 1,
          sku: 'classic-jacket-black-l',
          amount: '1200.00',
        },
      ],
      total_amount: '1250.00',
      currency: 'EGP',
      payment_method: 'cod',
      shipping_cost: '50.00',
      shipping_address: {
        city: 'Cairo',
        address_line: 'Main St 5, Apt 3',
      },
      notes: 'Call before delivery',
    });
  });

  it('verifies valid Akkedli webhook HMAC-SHA256 signature and deduplicates event_id', async () => {
    const bodyObj = {
      event: 'order.confirmed',
      event_id: 'evt_123',
      occurred_at: '2026-12-21T12:00:00.000Z',
      data: {
        akkedli_order_id: 'akk_uuid_1',
        external_order_id: 'EXC-507f1f77bcf86cd799439011',
        status: 'confirmed',
      },
    };
    const rawBody = Buffer.from(JSON.stringify(bodyObj), 'utf8');
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signingInput = Buffer.concat([
      Buffer.from(`${timestamp}.`, 'ascii'),
      rawBody,
    ]);
    const sigHex = crypto
      .createHmac('sha256', Buffer.from('test-webhook-secret', 'utf8'))
      .update(signingInput)
      .digest('hex');

    mockWebhookEventModel.create.mockResolvedValueOnce({});
    mockOrderModel.findOne.mockResolvedValueOnce({
      _id: '507f1f77bcf86cd799439011',
      status: 'pending',
    });
    mockOrderModel.updateOne.mockResolvedValueOnce({ modifiedCount: 1 });

    const res = await service.handleWebhook(rawBody, {
      'x-akkedli-event-id': 'evt_123',
      'x-akkedli-timestamp': timestamp,
      'x-akkedli-signature': `v1=${sigHex}`,
    });

    expect(res).toEqual({ ok: true, event: 'order.confirmed' });
    expect(mockOrderModel.updateOne).toHaveBeenCalledTimes(1);

    // Duplicate delivery (MongoDB E11000)
    mockWebhookEventModel.create.mockRejectedValueOnce({ code: 11000 });
    const dupRes = await service.handleWebhook(rawBody, {
      'x-akkedli-event-id': 'evt_123',
      'x-akkedli-timestamp': timestamp,
      'x-akkedli-signature': `v1=${sigHex}`,
    });
    expect(dupRes).toEqual({
      ok: true,
      duplicate: true,
      event: 'order.confirmed',
    });
  });

  it('rejects invalid webhook signature', () => {
    const rawBody = Buffer.from('{"event":"webhook.test","event_id":"evt_1"}', 'utf8');
    const timestamp = String(Math.floor(Date.now() / 1000));

    expect(() =>
      service.verifyWebhookSignature(rawBody, {
        'x-akkedli-timestamp': timestamp,
        'x-akkedli-signature': `v1=${'0'.repeat(64)}`,
      }),
    ).toThrow('Invalid Akkedli webhook signature');
  });
});
