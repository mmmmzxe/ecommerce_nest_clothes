import { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import * as crypto from 'crypto';
import * as http from 'http';
import * as request from 'supertest';
import { Order } from 'src/DB/models/Order/order.model';
import { Product } from 'src/DB/models/Product/product.model';
import { SocialOrder } from 'src/SocialOrder/social-order.model';
import { OrderStatus } from 'src/User/Order/order.interface';
import { AkkedliWebhookEvent } from './akkedli-webhook-event.model';
import { AkkedliController } from './akkedli.controller';
import { AkkedliService } from './akkedli.service';

describe('Akkedli Integration (HTTP + Webhook + Outbound)', () => {
  let app: INestApplication;
  let akkedliService: AkkedliService;
  const originalEnv = process.env;

  const mockOrderModel = {
    findOne: jest.fn(),
    updateOne: jest.fn(),
  };
  const mockSocialOrderModel = {
    findOne: jest.fn(),
    updateOne: jest.fn(),
  };
  const mockProductModel = {
    updateOne: jest.fn(),
  };
  const mockWebhookEventModel = {
    create: jest.fn(),
  };

  function signPayload(rawBody: string, secret: string, timestamp: string) {
    const signingInput = Buffer.concat([
      Buffer.from(`${timestamp}.`, 'ascii'),
      Buffer.from(rawBody, 'utf8'),
    ]);
    const hex = crypto
      .createHmac('sha256', Buffer.from(secret, 'utf8'))
      .update(signingInput)
      .digest('hex');
    return `v1=${hex}`;
  }

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AKKEDLI_API_KEY: 'akkedli_test_key_123',
      AKKEDLI_WEBHOOK_SECRET: 'akkedli_whsec_test_456',
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [AkkedliController],
      providers: [
        AkkedliService,
        { provide: getModelToken(Order.name), useValue: mockOrderModel },
        {
          provide: getModelToken(SocialOrder.name),
          useValue: mockSocialOrderModel,
        },
        { provide: getModelToken(Product.name), useValue: mockProductModel },
        {
          provide: getModelToken(AkkedliWebhookEvent.name),
          useValue: mockWebhookEventModel,
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication({ rawBody: true });
    app.setGlobalPrefix('api');
    await app.init();

    akkedliService = moduleRef.get(AkkedliService);
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterAll(async () => {
    process.env = originalEnv;
    await app.close();
  });

  it('POST /api/akkedli/webhook handles order.confirmed end-to-end', async () => {
    const payloadStr = JSON.stringify({
      event: 'order.confirmed',
      event_id: 'evt_int_001',
      occurred_at: '2026-12-21T12:00:00.000Z',
      data: {
        akkedli_order_id: 'akk-order-uuid-1',
        external_order_id: 'EXC-507f1f77bcf86cd799439011',
        status: 'confirmed',
      },
    });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const sig = signPayload(payloadStr, 'akkedli_whsec_test_456', timestamp);

    mockWebhookEventModel.create.mockResolvedValueOnce({});
    mockOrderModel.findOne.mockResolvedValueOnce({
      _id: '507f1f77bcf86cd799439011',
      status: OrderStatus.pending,
    });
    mockOrderModel.updateOne.mockResolvedValueOnce({ modifiedCount: 1 });

    const res = await request(app.getHttpServer())
      .post('/api/akkedli/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Akkedli-Event-Id', 'evt_int_001')
      .set('X-Akkedli-Timestamp', timestamp)
      .set('X-Akkedli-Signature', sig)
      .send(payloadStr);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, event: 'order.confirmed' });
    expect(mockOrderModel.updateOne).toHaveBeenCalledWith(
      { _id: '507f1f77bcf86cd799439011' },
      expect.objectContaining({
        $set: expect.objectContaining({
          status: OrderStatus.placed,
          'akkedliSubmission.confirmationStatus': 'confirmed',
          'akkedliSubmission.akkedliOrderId': 'akk-order-uuid-1',
        }),
      }),
    );
  });

  it('POST /api/akkedli/webhook handles order.cancelled and restores product stock', async () => {
    const payloadStr = JSON.stringify({
      event: 'order.cancelled',
      event_id: 'evt_int_002',
      occurred_at: '2026-12-21T12:05:00.000Z',
      data: {
        akkedli_order_id: 'akk-order-uuid-2',
        external_order_id: 'EXC-507f1f77bcf86cd799439022',
        status: 'cancelled',
      },
    });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const sig = signPayload(payloadStr, 'akkedli_whsec_test_456', timestamp);

    mockWebhookEventModel.create.mockResolvedValueOnce({});
    mockOrderModel.findOne.mockResolvedValueOnce({
      _id: '507f1f77bcf86cd799439022',
      status: OrderStatus.pending,
      products: [
        {
          productId: '507f1f77bcf86cd799439099',
          quantity: 2,
          variant: { color: 'Red', size: 'M' },
        },
      ],
    });
    mockOrderModel.updateOne.mockResolvedValueOnce({ modifiedCount: 1 });
    mockProductModel.updateOne.mockResolvedValueOnce({ modifiedCount: 1 });

    const res = await request(app.getHttpServer())
      .post('/api/akkedli/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Akkedli-Event-Id', 'evt_int_002')
      .set('X-Akkedli-Timestamp', timestamp)
      .set('X-Akkedli-Signature', sig)
      .send(payloadStr);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, event: 'order.cancelled' });
    expect(mockOrderModel.updateOne).toHaveBeenCalledWith(
      { _id: '507f1f77bcf86cd799439022' },
      expect.objectContaining({
        $set: expect.objectContaining({
          status: OrderStatus.cancelled,
          'akkedliSubmission.confirmationStatus': 'cancelled',
        }),
      }),
    );
    expect(mockProductModel.updateOne).toHaveBeenCalledWith(
      { _id: '507f1f77bcf86cd799439099' },
      {
        $inc: {
          'variants.$[v].size.$[s].stock': 2,
          sellCount: -2,
        },
      },
      {
        arrayFilters: [{ 'v.color': 'Red' }, { 's.size': 'M' }],
      },
    );
  });

  it('POST /api/akkedli/webhook handles webhook.test and rejects bad signatures with 401', async () => {
    const payloadStr = JSON.stringify({
      event: 'webhook.test',
      event_id: 'evt_test_001',
    });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const sig = signPayload(payloadStr, 'akkedli_whsec_test_456', timestamp);

    mockWebhookEventModel.create.mockResolvedValueOnce({});

    const okRes = await request(app.getHttpServer())
      .post('/api/akkedli/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Akkedli-Event-Id', 'evt_test_001')
      .set('X-Akkedli-Timestamp', timestamp)
      .set('X-Akkedli-Signature', sig)
      .send(payloadStr);

    expect(okRes.status).toBe(200);
    expect(okRes.body).toEqual({ ok: true, event: 'webhook.test' });

    const badRes = await request(app.getHttpServer())
      .post('/api/akkedli/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Akkedli-Event-Id', 'evt_test_001')
      .set('X-Akkedli-Timestamp', timestamp)
      .set('X-Akkedli-Signature', `v1=${'a'.repeat(64)}`)
      .send(payloadStr);

    expect(badRes.status).toBe(401);
  });

  it('submitOrder sends Authorization, stable Idempotency-Key, and retries 503 with identical key', async () => {
    let requestCount = 0;
    const seenHeaders: http.IncomingHttpHeaders[] = [];
    const seenBodies: string[] = [];

    const mockServer = http.createServer((req, res) => {
      requestCount++;
      seenHeaders.push(req.headers);
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        seenBodies.push(body);
        if (requestCount === 1) {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              code: 'CUSTOM_STORE_UNAVAILABLE',
              message: 'Service temporarily unavailable.',
            }),
          );
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'accepted' }));
      });
    });

    await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
    const addr = mockServer.address() as { port: number };
    process.env.AKKEDLI_ORDERS_URL = `http://127.0.0.1:${addr.port}/webhook/custom-store/orders`;

    try {
      const externalOrderId = await akkedliService.submitOrder({
        _id: '507f1f77bcf86cd799439033',
        customerName: 'Mona Hassan',
        customerPhone: '01098765432',
        customerAddress: '10 Nile St',
        city: 'Giza',
        products: [
          {
            productName: 'Silk Scarf',
            price: 350,
            variants: [{ color: 'Blue', size: 'OneSize', quantity: 2 }],
          },
        ],
      });

      expect(externalOrderId).toBe('EXC-507f1f77bcf86cd799439033');
      expect(requestCount).toBe(2);
      expect(seenHeaders[0].authorization).toBe('Bearer akkedli_test_key_123');
      expect(seenHeaders[0]['idempotency-key']).toBe(
        'akkedli-order-507f1f77bcf86cd799439033',
      );
      expect(seenHeaders[1]['idempotency-key']).toBe(
        seenHeaders[0]['idempotency-key'],
      );
      expect(seenBodies[1]).toBe(seenBodies[0]);
      expect(JSON.parse(seenBodies[0])).toEqual({
        external_order_id: 'EXC-507f1f77bcf86cd799439033',
        customer: { name: 'Mona Hassan', phone: '01098765432' },
        items: [
          {
            name: 'Silk Scarf (Blue / OneSize)',
            quantity: 2,
            sku: 'silk-scarf-blue-onesize',
            amount: '350.00',
          },
        ],
        total_amount: '700.00',
        currency: 'EGP',
        payment_method: 'cod',
        shipping_address: { city: 'Giza', address_line: '10 Nile St' },
      });
    } finally {
      await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    }
  });
});
