import {
  BadRequestException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import * as crypto from 'crypto';
import * as http from 'http';
import * as https from 'https';
import { Model, Types } from 'mongoose';
import * as url from 'url';
import { Order, typeOrder } from 'src/DB/models/Order/order.model';
import { Product, productType } from 'src/DB/models/Product/product.model';
import {
  SocialOrder,
  TypeSocialOrder,
} from 'src/SocialOrder/social-order.model';
import { OrderStatus, PaymentWay } from 'src/User/Order/order.interface';
import {
  AkkedliWebhookEvent,
  TypeAkkedliWebhookEvent,
} from './akkedli-webhook-event.model';
import {
  AkkedliOrderItemPayload,
  AkkedliOrderPayload,
  AkkedliPaymentMethod,
  AkkedliWebhookPayload,
} from './akkedli.types';

const DEFAULT_AKKEDLI_ORDERS_URL =
  'https://api.akkedli.com/webhook/custom-store/orders';
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_RETRY_ATTEMPTS = 3;
const BASE_RETRY_DELAY_MS = 1_000;
const WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS = 300;

export class AkkedliApiError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string | undefined,
    message: string,
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'AkkedliApiError';
  }
}

@Injectable()
export class AkkedliService {
  private readonly logger = new Logger(AkkedliService.name);

  constructor(
    @InjectModel(Order.name) private readonly orderModel: Model<typeOrder>,
    @InjectModel(SocialOrder.name)
    private readonly socialOrderModel: Model<TypeSocialOrder>,
    @InjectModel(Product.name)
    private readonly productModel: Model<productType>,
    @InjectModel(AkkedliWebhookEvent.name)
    private readonly webhookEventModel: Model<TypeAkkedliWebhookEvent>,
  ) {}

  // ─── Formatting & Validation Helpers ─────────────────────────────────────

  private toMoneyString(value: number): string {
    const rounded = Math.round((Number(value) + Number.EPSILON) * 100) / 100;
    return rounded.toFixed(2);
  }

  private normalizePhone(raw: string): string {
    let cleaned = String(raw || '')
      .trim()
      .replace(/[\s\-().]/g, '');

    if (cleaned.startsWith('00')) {
      cleaned = `+${cleaned.slice(2)}`;
    }

    if (cleaned.startsWith('+')) {
      cleaned = `+${cleaned.slice(1).replace(/\D/g, '')}`;
    } else {
      cleaned = cleaned.replace(/\D/g, '');
    }

    if (!/^\+?\d{8,15}$/.test(cleaned)) {
      throw new Error(
        `Invalid customer phone number for Akkedli ("${raw}"). Expected 8-15 digits with optional leading +.`,
      );
    }
    return cleaned;
  }

  private buildSkuCode(name: string, color?: string, size?: string): string {
    const slug = (input: string) =>
      (input || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');

    const parts = [slug(name) || 'item'];
    if (color) {
      const c = slug(color);
      if (c) parts.push(c);
    }
    if (size) {
      const s = slug(size);
      if (s) parts.push(s);
    }
    return parts.join('-').slice(0, 255);
  }

  private mapPaymentMethod(paymentWay?: string): AkkedliPaymentMethod {
    switch (paymentWay) {
      case PaymentWay.card:
      case 'card':
        return 'card';
      case PaymentWay.instapay:
      case 'instapay':
        return 'instapay';
      case PaymentWay.vodafone_cash:
      case 'wallet':
        return 'wallet';
      case 'bank':
        return 'bank';
      case 'online':
        return 'online';
      case PaymentWay.cash:
      case 'cod':
      default:
        return 'cod';
    }
  }

  // ─── Build Strict Akkedli Payload ────────────────────────────────────────

  buildOrderPayload(orderDoc: any): {
    externalOrderId: string;
    idempotencyKey: string;
    payload: AkkedliOrderPayload;
  } {
    const orderId = orderDoc._id.toString();
    const externalOrderId = `EXC-${orderId}`;
    const idempotencyKey = `akkedli-order-${orderId}`;

    const items: AkkedliOrderItemPayload[] = [];
    let customerName = 'Customer';
    let rawPhone = '';
    let city = '';
    let addressLine = '';
    let notes = '';
    let shippingCostNum = 0;
    let totalAmountNum = 0;
    let paymentMethod: AkkedliPaymentMethod = 'cod';

    const isRegularOrder = Boolean(
      orderDoc.phone ||
        orderDoc.address ||
        (Array.isArray(orderDoc.products) && orderDoc.products[0]?.productId),
    );

    if (
      isRegularOrder &&
      Array.isArray(orderDoc.products) &&
      orderDoc.products.length > 0 &&
      orderDoc.products[0]?.productId
    ) {
      if (orderDoc.firstName || orderDoc.lastName) {
        customerName = `${orderDoc.firstName || ''} ${orderDoc.lastName || ''}`
          .trim()
          .slice(0, 255);
      } else if (
        orderDoc.createdBy &&
        typeof orderDoc.createdBy === 'object' &&
        orderDoc.createdBy.name
      ) {
        customerName = String(orderDoc.createdBy.name).trim().slice(0, 255);
      }

      rawPhone = orderDoc.phone || '';
      addressLine = (orderDoc.address || '').trim();
      const rawNote = (orderDoc.note || '').trim();
      notes = rawNote && rawNote.toLowerCase() !== 'null' ? rawNote : '';

      if (
        orderDoc.shippingId &&
        typeof orderDoc.shippingId === 'object' &&
        orderDoc.shippingId.government
      ) {
        city = String(orderDoc.shippingId.government).trim();
        shippingCostNum = Math.max(0, Number(orderDoc.shippingId.price) || 0);
      } else if (orderDoc.city) {
        city = String(orderDoc.city).trim();
      }

      paymentMethod = this.mapPaymentMethod(orderDoc.paymentWay);

      let itemsSum = 0;
      for (const prod of orderDoc.products) {
        const qty = Math.min(9999, Math.max(1, Math.round(Number(prod.quantity) || 1)));
        const unitPrice = Number(prod.unitPrice) || 0;
        const linePrice = unitPrice > 0 ? unitPrice : Number(prod.finalPrice) / qty || 0;
        itemsSum += linePrice * qty;

        const variantParts: string[] = [];
        if (prod.variant?.color) variantParts.push(prod.variant.color);
        if (prod.variant?.size) variantParts.push(prod.variant.size);
        const itemName = (
          variantParts.length > 0
            ? `${prod.name || 'Item'} (${variantParts.join(' / ')})`
            : prod.name || 'Item'
        )
          .trim()
          .slice(0, 255);

        const sku = this.buildSkuCode(
          prod.name || 'item',
          prod.variant?.color,
          prod.variant?.size,
        );

        const itemObj: AkkedliOrderItemPayload = {
          name: itemName || 'Item',
          quantity: qty,
        };
        if (sku) itemObj.sku = sku;
        if (linePrice > 0) itemObj.amount = this.toMoneyString(linePrice);
        items.push(itemObj);
      }

      const finalPrice = Number(orderDoc.finalPrice) || 0;
      totalAmountNum = finalPrice > 0 ? finalPrice : itemsSum + shippingCostNum;
      if (shippingCostNum === 0 && finalPrice > itemsSum) {
        shippingCostNum = Math.max(0, finalPrice - itemsSum);
      }
    } else if (Array.isArray(orderDoc.products) && orderDoc.products.length > 0) {
      // SocialOrder multi-product schema
      customerName = String(orderDoc.customerName || 'Customer')
        .trim()
        .slice(0, 255);
      rawPhone = orderDoc.customerPhone || '';
      addressLine = String(orderDoc.customerAddress || '').trim();
      city = String(orderDoc.city || '').trim();
      notes = String(orderDoc.deliveryNotes || '').trim();
      paymentMethod = 'cod';

      let itemsSum = 0;
      for (const product of orderDoc.products) {
        const unitPrice = Number(product.price) || 0;
        const variants =
          Array.isArray(product.variants) && product.variants.length > 0
            ? product.variants
            : [
                {
                  color: product.color,
                  size: product.size,
                  quantity: Number(product.quantity) || 1,
                },
              ];

        for (const variant of variants) {
          const qty = Math.min(
            9999,
            Math.max(1, Math.round(Number(variant.quantity) || 0)),
          );
          if (qty < 1) continue;
          itemsSum += unitPrice * qty;

          const variantParts: string[] = [];
          if (variant.color) variantParts.push(variant.color);
          if (variant.size) variantParts.push(variant.size);
          const itemName = (
            variantParts.length > 0
              ? `${product.productName || 'Item'} (${variantParts.join(' / ')})`
              : product.productName || 'Item'
          )
            .trim()
            .slice(0, 255);

          const sku = this.buildSkuCode(
            product.productName || 'item',
            variant.color,
            variant.size,
          );

          const itemObj: AkkedliOrderItemPayload = {
            name: itemName || 'Item',
            quantity: qty,
          };
          if (sku) itemObj.sku = sku;
          if (unitPrice > 0) itemObj.amount = this.toMoneyString(unitPrice);
          items.push(itemObj);
        }
      }

      totalAmountNum = itemsSum;
    } else {
      // SocialOrder legacy flat fields
      customerName = String(orderDoc.customerName || 'Customer')
        .trim()
        .slice(0, 255);
      rawPhone = orderDoc.customerPhone || '';
      addressLine = String(orderDoc.customerAddress || '').trim();
      city = String(orderDoc.city || '').trim();
      notes = String(orderDoc.deliveryNotes || '').trim();
      paymentMethod = 'cod';

      const qty = Math.min(
        9999,
        Math.max(1, Math.round(Number(orderDoc.quantity) || 1)),
      );
      const unitPrice = Number(orderDoc.price) || 0;
      const itemName = String(orderDoc.productName || 'Item')
        .trim()
        .slice(0, 255);
      const sku = this.buildSkuCode(itemName, orderDoc.color, orderDoc.size);

      const itemObj: AkkedliOrderItemPayload = {
        name: itemName || 'Item',
        quantity: qty,
      };
      if (sku) itemObj.sku = sku;
      if (unitPrice > 0) itemObj.amount = this.toMoneyString(unitPrice);
      items.push(itemObj);

      totalAmountNum = unitPrice * qty;
    }

    if (items.length === 0) {
      throw new Error('Order has no valid line items to submit to Akkedli.');
    }
    if (items.length > 100) {
      throw new Error(
        `Akkedli supports at most 100 items per order (found ${items.length}).`,
      );
    }

    const roundedTotal =
      Math.round((totalAmountNum + Number.EPSILON) * 100) / 100;
    if (!(roundedTotal > 0 && roundedTotal <= 1_000_000)) {
      throw new Error(
        `Invalid Akkedli total_amount (${roundedTotal}). Must be > 0 and <= 1,000,000.`,
      );
    }

    const phone = this.normalizePhone(rawPhone);
    const safeName = customerName || 'Customer';

    const payload: AkkedliOrderPayload = {
      external_order_id: externalOrderId.slice(0, 255),
      customer: {
        name: safeName,
        phone,
      },
      items,
      total_amount: this.toMoneyString(roundedTotal),
      currency: 'EGP',
      payment_method: paymentMethod,
    };

    if (shippingCostNum >= 0 && isRegularOrder) {
      payload.shipping_cost = this.toMoneyString(shippingCostNum);
    }

    if (city || addressLine) {
      payload.shipping_address = {};
      if (city) payload.shipping_address.city = city;
      if (addressLine) payload.shipping_address.address_line = addressLine;
    }

    if (notes) {
      payload.notes = notes;
    }

    return { externalOrderId, idempotencyKey, payload };
  }

  // ─── Submit Order to Akkedli (with timeout + idempotent retry) ───────────

  async submitOrder(orderDoc: any): Promise<string> {
    const apiKey = (process.env.AKKEDLI_API_KEY || '').trim();
    if (!apiKey) {
      throw new Error(
        'Akkedli API key is not configured. Set AKKEDLI_API_KEY in the backend environment.',
      );
    }

    const targetUrl = (
      process.env.AKKEDLI_ORDERS_URL || DEFAULT_AKKEDLI_ORDERS_URL
    ).trim();

    const { externalOrderId, idempotencyKey, payload } =
      this.buildOrderPayload(orderDoc);
    const serializedBody = JSON.stringify(payload);

    this.logger.log(
      `Submitting order ${externalOrderId} to Akkedli (Idempotency-Key=${idempotencyKey})`,
    );

    let lastError: unknown;
    for (let attempt = 1; attempt <= MAX_RETRY_ATTEMPTS; attempt++) {
      try {
        const response = await this.httpPost<any>(
          targetUrl,
          serializedBody,
          {
            Authorization: `Bearer ${apiKey}`,
            'Idempotency-Key': idempotencyKey,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          REQUEST_TIMEOUT_MS,
        );

        this.logger.log(
          `Akkedli order accepted: external_order_id=${externalOrderId}, response=${JSON.stringify(response)}`,
        );
        return externalOrderId;
      } catch (err: any) {
        lastError = err;
        const shouldRetry = this.isRetryableError(err);

        if (!shouldRetry || attempt === MAX_RETRY_ATTEMPTS) {
          throw err;
        }

        const waitMs =
          err instanceof AkkedliApiError && err.retryAfterMs
            ? Math.min(err.retryAfterMs, 15_000)
            : BASE_RETRY_DELAY_MS * attempt;

        this.logger.warn(
          `Akkedli request for ${externalOrderId} failed (attempt ${attempt}/${MAX_RETRY_ATTEMPTS}): ${err?.message || err}. Retrying in ${waitMs}ms with the same Idempotency-Key.`,
        );
        await this.delay(waitMs);
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error('Akkedli submission failed.');
  }

  private isRetryableError(err: unknown): boolean {
    if (err instanceof AkkedliApiError) {
      if (err.statusCode === 429 || err.statusCode >= 500) {
        return true;
      }
      if (
        err.statusCode === 409 &&
        err.code === 'CUSTOM_STORE_REQUEST_IN_PROGRESS'
      ) {
        return true;
      }
      return false;
    }
    // Network / socket / timeout errors
    return true;
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // ─── Webhook Verification & Processing ───────────────────────────────────

  private getHeader(
    headers: Record<string, string | string[] | undefined>,
    name: string,
  ): string | undefined {
    const target = name.toLowerCase();
    for (const [key, value] of Object.entries(headers || {})) {
      if (key.toLowerCase() === target) {
        return Array.isArray(value) ? value[0] : value;
      }
    }
    return undefined;
  }

  verifyWebhookSignature(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): { eventIdHeader?: string; timestamp: number } {
    const secret = process.env.AKKEDLI_WEBHOOK_SECRET;
    if (!secret) {
      this.logger.error('AKKEDLI_WEBHOOK_SECRET is not configured');
      throw new UnauthorizedException('Webhook signing secret not configured');
    }

    const eventIdHeader = this.getHeader(headers, 'x-akkedli-event-id');
    const timestampHeader = this.getHeader(headers, 'x-akkedli-timestamp');
    const signatureHeader = this.getHeader(headers, 'x-akkedli-signature');

    if (!timestampHeader || !signatureHeader) {
      throw new UnauthorizedException('Missing Akkedli signature headers');
    }

    const timestamp = Number(timestampHeader);
    if (!Number.isInteger(timestamp) || timestamp <= 0) {
      throw new UnauthorizedException('Invalid Akkedli timestamp');
    }

    const nowSeconds = Math.floor(Date.now() / 1000);
    if (Math.abs(nowSeconds - timestamp) > WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS) {
      throw new UnauthorizedException('Stale Akkedli webhook timestamp');
    }

    // Expected format: v1=<64 lowercase hex chars>
    const match = signatureHeader.trim().match(/^v1=([a-f0-9]{64})$/i);
    if (!match) {
      throw new UnauthorizedException('Malformed Akkedli signature header');
    }
    const receivedHex = match[1].toLowerCase();

    // Signing input: ASCII(timestamp) + "." + exact raw HTTP request body bytes
    // Secret is used directly as UTF-8 HMAC key string (never base64-decoded).
    const signingInput = Buffer.concat([
      Buffer.from(`${timestampHeader.trim()}.`, 'ascii'),
      rawBody,
    ]);
    const expectedHex = crypto
      .createHmac('sha256', Buffer.from(secret, 'utf8'))
      .update(signingInput)
      .digest('hex');

    const receivedBuf = Buffer.from(receivedHex, 'hex');
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (
      receivedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(receivedBuf, expectedBuf)
    ) {
      throw new UnauthorizedException('Invalid Akkedli webhook signature');
    }

    return { eventIdHeader, timestamp };
  }

  async handleWebhook(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): Promise<{ ok: boolean; duplicate?: boolean; event?: string }> {
    const { eventIdHeader } = this.verifyWebhookSignature(rawBody, headers);

    let payload: AkkedliWebhookPayload;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new BadRequestException('Invalid JSON webhook payload');
    }

    const eventId = String(payload?.event_id || eventIdHeader || '').trim();
    if (!eventId) {
      throw new BadRequestException('Missing Akkedli event_id');
    }

    const eventName = String(payload?.event || '').trim();
    const externalOrderId = payload?.data?.external_order_id
      ? String(payload.data.external_order_id).trim()
      : undefined;
    const akkedliOrderId = payload?.data?.akkedli_order_id
      ? String(payload.data.akkedli_order_id).trim()
      : undefined;
    const occurredAt = payload?.occurred_at
      ? new Date(payload.occurred_at)
      : new Date();

    // Deduplicate by event_id (delivery is at-least-once)
    try {
      await this.webhookEventModel.create({
        eventId,
        event: eventName || 'unknown',
        externalOrderId,
        akkedliOrderId,
        occurredAt: Number.isNaN(occurredAt.getTime()) ? new Date() : occurredAt,
        processedAt: new Date(),
      });
    } catch (err: any) {
      if (err?.code === 11000) {
        this.logger.log(`Duplicate Akkedli webhook event ${eventId} ignored.`);
        return { ok: true, duplicate: true, event: eventName };
      }
      throw err;
    }

    if (eventName === 'webhook.test') {
      this.logger.log(`Received Akkedli webhook.test event (${eventId})`);
      return { ok: true, event: 'webhook.test' };
    }

    if (eventName !== 'order.confirmed' && eventName !== 'order.cancelled') {
      this.logger.warn(
        `Received unhandled Akkedli webhook event "${eventName}" (${eventId})`,
      );
      return { ok: true, event: eventName };
    }

    if (!externalOrderId) {
      this.logger.warn(
        `Akkedli webhook event ${eventId} (${eventName}) missing data.external_order_id`,
      );
      return { ok: true, event: eventName };
    }

    const validOccurredAt = Number.isNaN(occurredAt.getTime())
      ? new Date()
      : occurredAt;

    const updatedRegular = await this.applyWebhookToRegularOrder(
      eventName,
      eventId,
      externalOrderId,
      akkedliOrderId,
      validOccurredAt,
    );

    if (!updatedRegular) {
      const updatedSocial = await this.applyWebhookToSocialOrder(
        eventName,
        eventId,
        externalOrderId,
        akkedliOrderId,
        validOccurredAt,
      );

      if (!updatedSocial) {
        this.logger.warn(
          `Akkedli webhook ${eventName} (${eventId}): no matching Order or SocialOrder found for external_order_id="${externalOrderId}"`,
        );
      }
    }

    return { ok: true, event: eventName };
  }

  private extractMongoId(externalOrderId: string): Types.ObjectId | null {
    const raw = externalOrderId.startsWith('EXC-')
      ? externalOrderId.slice(4)
      : externalOrderId;
    return Types.ObjectId.isValid(raw) ? new Types.ObjectId(raw) : null;
  }

  private async applyWebhookToRegularOrder(
    eventName: 'order.confirmed' | 'order.cancelled',
    eventId: string,
    externalOrderId: string,
    akkedliOrderId: string | undefined,
    occurredAt: Date,
  ): Promise<boolean> {
    const mongoId = this.extractMongoId(externalOrderId);
    const filter = mongoId
      ? {
          $or: [
            { 'akkedliSubmission.externalOrderId': externalOrderId },
            { _id: mongoId },
          ],
        }
      : { 'akkedliSubmission.externalOrderId': externalOrderId };

    const order = await this.orderModel.findOne(filter);
    if (!order) return false;

    const now = new Date();
    const updateSet: Record<string, any> = {
      'akkedliSubmission.status': 'submitted',
      'akkedliSubmission.externalOrderId': externalOrderId,
      'akkedliSubmission.lastError': null,
      'akkedliSubmission.lastErrorCode': null,
      'akkedliSubmission.lastWebhookEventId': eventId,
      'akkedliSubmission.lastSyncedAt': now,
    };
    if (akkedliOrderId) {
      updateSet['akkedliSubmission.akkedliOrderId'] = akkedliOrderId;
    }

    if (eventName === 'order.confirmed') {
      updateSet['akkedliSubmission.confirmationStatus'] = 'confirmed';
      updateSet['akkedliSubmission.confirmedAt'] = occurredAt;

      if (
        order.status === OrderStatus.pending ||
        order.status === OrderStatus.pending_deposit
      ) {
        updateSet.status = OrderStatus.placed;
      }

      await this.orderModel.updateOne({ _id: order._id }, { $set: updateSet });
      this.logger.log(
        `Regular order ${order._id} marked confirmed via Akkedli webhook (${eventId})`,
      );
      return true;
    }

    // order.cancelled
    updateSet['akkedliSubmission.confirmationStatus'] = 'cancelled';
    updateSet['akkedliSubmission.cancelledAt'] = occurredAt;

    const shouldCancelOrder =
      order.status !== OrderStatus.cancelled &&
      order.status !== OrderStatus.delivered;

    if (shouldCancelOrder) {
      updateSet.status = OrderStatus.cancelled;
    }

    await this.orderModel.updateOne({ _id: order._id }, { $set: updateSet });

    if (shouldCancelOrder && Array.isArray(order.products)) {
      for (const product of order.products) {
        const color = product.variant?.color;
        const size = product.variant?.size;
        if (color && size) {
          await this.productModel.updateOne(
            { _id: product.productId },
            {
              $inc: {
                'variants.$[v].size.$[s].stock': product.quantity,
                sellCount: -product.quantity,
              },
            },
            {
              arrayFilters: [{ 'v.color': color }, { 's.size': size }],
            },
          );
        } else if (product.variantId && product.sizeId) {
          await this.productModel.updateOne(
            { _id: product.productId },
            {
              $inc: {
                'variants.$[v].size.$[s].stock': product.quantity,
                sellCount: -product.quantity,
              },
            },
            {
              arrayFilters: [
                { 'v._id': product.variantId },
                { 's._id': product.sizeId },
              ],
            },
          );
        }
      }
    }

    this.logger.log(
      `Regular order ${order._id} marked cancelled via Akkedli webhook (${eventId})`,
    );
    return true;
  }

  private async applyWebhookToSocialOrder(
    eventName: 'order.confirmed' | 'order.cancelled',
    eventId: string,
    externalOrderId: string,
    akkedliOrderId: string | undefined,
    occurredAt: Date,
  ): Promise<boolean> {
    const mongoId = this.extractMongoId(externalOrderId);
    const filter = mongoId
      ? {
          $or: [
            { 'akkedliSubmission.externalOrderId': externalOrderId },
            { _id: mongoId },
          ],
        }
      : { 'akkedliSubmission.externalOrderId': externalOrderId };

    const order = await this.socialOrderModel.findOne(filter);
    if (!order) return false;

    const now = new Date();
    const updateSet: Record<string, any> = {
      'akkedliSubmission.status': 'submitted',
      'akkedliSubmission.externalOrderId': externalOrderId,
      'akkedliSubmission.lastError': null,
      'akkedliSubmission.lastErrorCode': null,
      'akkedliSubmission.lastWebhookEventId': eventId,
      'akkedliSubmission.lastSyncedAt': now,
    };
    if (akkedliOrderId) {
      updateSet['akkedliSubmission.akkedliOrderId'] = akkedliOrderId;
    }

    if (eventName === 'order.confirmed') {
      updateSet['akkedliSubmission.confirmationStatus'] = 'confirmed';
      updateSet['akkedliSubmission.confirmedAt'] = occurredAt;
      if (order.status === 'pending') {
        updateSet.status = 'confirmed';
      }
    } else {
      updateSet['akkedliSubmission.confirmationStatus'] = 'cancelled';
      updateSet['akkedliSubmission.cancelledAt'] = occurredAt;
      if (order.status !== 'cancelled') {
        updateSet.status = 'cancelled';
      }
    }

    await this.socialOrderModel.updateOne(
      { _id: order._id },
      { $set: updateSet },
    );
    this.logger.log(
      `SocialOrder ${order._id} updated to ${eventName} via Akkedli webhook (${eventId})`,
    );
    return true;
  }

  // ─── HTTP POST helper ────────────────────────────────────────────────────

  private httpPost<T>(
    targetUrl: string,
    body: string,
    extraHeaders: Record<string, string>,
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const parsed = url.parse(targetUrl);
      const isHttps = parsed.protocol === 'https:';
      const transport = isHttps ? https : http;

      const headers: Record<string, string> = {
        ...extraHeaders,
        'Content-Length': Buffer.byteLength(body).toString(),
      };

      const options: https.RequestOptions = {
        hostname: parsed.hostname!,
        port: parsed.port ? parseInt(parsed.port, 10) : isHttps ? 443 : 80,
        path: parsed.path!,
        method: 'POST',
        headers,
      };

      const req = transport.request(options, (res) => {
        let raw = '';
        res.on('data', (chunk) => (raw += chunk));
        res.on('end', () => {
          const status = res.statusCode ?? 0;
          const retryAfterHeader = res.headers['retry-after'];
          let retryAfterMs: number | undefined;
          if (retryAfterHeader) {
            const rawRetry = Array.isArray(retryAfterHeader)
              ? retryAfterHeader[0]
              : retryAfterHeader;
            const seconds = Number(rawRetry);
            if (!Number.isNaN(seconds) && seconds > 0) {
              retryAfterMs = seconds * 1000;
            }
          }

          let parsedJson: any = undefined;
          try {
            parsedJson = raw ? JSON.parse(raw) : {};
          } catch {
            // non-JSON response
          }

          if (status >= 200 && status < 300) {
            resolve((parsedJson ?? raw) as T);
            return;
          }

          const code: string | undefined =
            parsedJson?.code || parsedJson?.error_code || undefined;
          const detailParts: string[] = [];
          if (code) detailParts.push(code);
          if (parsedJson?.message) {
            detailParts.push(
              typeof parsedJson.message === 'string'
                ? parsedJson.message
                : JSON.stringify(parsedJson.message),
            );
          } else if (parsedJson?.error) {
            detailParts.push(
              typeof parsedJson.error === 'string'
                ? parsedJson.error
                : JSON.stringify(parsedJson.error),
            );
          } else if (parsedJson?.detail) {
            detailParts.push(
              typeof parsedJson.detail === 'string'
                ? parsedJson.detail
                : JSON.stringify(parsedJson.detail),
            );
          } else if (parsedJson !== undefined) {
            detailParts.push(JSON.stringify(parsedJson));
          } else if (raw) {
            detailParts.push(raw);
          }

          const msg = detailParts.length > 0 ? detailParts.join(': ') : `HTTP ${status}`;
          reject(
            new AkkedliApiError(
              status,
              code,
              `Akkedli API error (${status}): ${msg}`,
              retryAfterMs,
            ),
          );
        });
      });

      req.setTimeout(timeoutMs, () => {
        req.destroy(
          new Error(`Akkedli request timed out after ${timeoutMs}ms`),
        );
      });

      req.on('error', (err) => reject(err));
      req.write(body);
      req.end();
    });
  }
}
