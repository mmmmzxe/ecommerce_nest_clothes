import { MongooseModule, Prop, raw, Schema, SchemaFactory } from '@nestjs/mongoose';
import { AkkedliSubmission } from 'src/Akkedli/akkedli.types';
import { FlextockSubmission } from 'src/Flextock/flextock.service';
import { Document, Types } from 'mongoose';

export type SellerName = 'Fatma' | 'Mariam' | 'Zeinab' | 'Sara';

export interface EditHistoryEntry {
  editedBy: string;
  editedByUserId?: Types.ObjectId;
  editedAt: Date;
  summary: string;
  previousState?: Record<string, any>;
}

// ─── Akkedli & Flextock Integration Tracking ────────────────────────────────
export type { AkkedliSubmission, FlextockSubmission };

export interface SocialVariant {
  color?: string;
  size?: string;
  quantity: number;
}

export interface SocialProduct {
  productName: string;
  productImage?: { secure_url: string; public_id: string };
  price: number;
  productNotes?: string;
  variants: SocialVariant[];
}

@Schema({ timestamps: true })
export class SocialOrder {
  // ─── Seller Info ────────────────────────────────────────────────────────────
  @Prop({ type: String, enum: ['Fatma', 'Mariam', 'Zeinab', 'Sara'], required: true })
  createdBy: SellerName;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  createdByUserId: Types.ObjectId;

  // ─── Status ──────────────────────────────────────────────────────────────────
  @Prop({ type: String, enum: ['pending', 'confirmed', 'cancelled'], default: 'pending' })
  status: 'pending' | 'confirmed' | 'cancelled';

  // ─── Edit History Audit Log ──────────────────────────────────────────────────
  @Prop({
    type: [
      raw({
        editedBy: { type: String, required: true },
        editedByUserId: { type: Types.ObjectId, ref: 'User' },
        editedAt: { type: Date, default: Date.now },
        summary: { type: String, required: true },
        previousState: { type: Object },
      }),
    ],
    default: [],
  })
  editHistory: EditHistoryEntry[];

  // ─── Products Array (Multi-product / variant schema) ─────────────────────────
  @Prop({
    type: [
      raw({
        productName: { type: String, required: true },
        productImage: {
          secure_url: { type: String, required: true },
          public_id: { type: String, required: true },
        },
        price: { type: Number, required: true },
        productNotes: { type: String },
        variants: [
          raw({
            color: { type: String },
            size: { type: String },
            quantity: { type: Number, required: true, min: 1 },
          }),
        ],
      }),
    ],
    default: [],
  })
  products?: SocialProduct[];

  // ─── Legacy Flat Fields (Backward Compatibility) ─────────────────────────────
  @Prop({ type: String, required: false })
  productName?: string;

  @Prop(
    raw({
      secure_url: { type: String, required: false },
      public_id: { type: String, required: false },
    }),
  )
  productImage?: { secure_url: string; public_id: string };

  @Prop({ type: Number, required: false })
  price?: number;

  @Prop({ type: Number, required: false, default: 0 })
  deposit?: number;

  @Prop(
    raw({
      secure_url: { type: String, required: false },
      public_id: { type: String, required: false },
    }),
  )
  depositImage?: { secure_url: string; public_id: string };

  @Prop({ type: String, required: false })
  color?: string;

  @Prop({ type: String, required: false })
  size?: string;

  @Prop({ type: Number, required: false })
  quantity?: number;

  @Prop({ type: String, required: false })
  productNotes?: string;

  // ─── Customer / Delivery Info ────────────────────────────────────────────────
  @Prop({ type: String, required: true })
  customerName: string;

  @Prop({ type: String, required: true })
  customerPhone: string;

  @Prop({ type: String, required: true })
  customerAddress: string;

  @Prop({ type: String, required: true })
  city: string;

  @Prop({ type: String, required: false })
  deliveryNotes?: string;

  // ─── Akkedli Integration ─────────────────────────────────────────────────────
  @Prop(
    raw({
      status: { type: String, enum: ['not_submitted', 'submitted', 'failed'], default: 'not_submitted' },
      submittedAt: { type: Date },
      externalOrderId: { type: String },
      akkedliOrderId: { type: String },
      confirmationStatus: { type: String, enum: ['pending', 'confirmed', 'cancelled'], default: 'pending' },
      confirmedAt: { type: Date },
      cancelledAt: { type: Date },
      lastError: { type: String },
      lastErrorCode: { type: String },
      attempts: { type: Number, default: 0 },
      lastWebhookEventId: { type: String },
      lastSyncedAt: { type: Date },
    }),
  )
  akkedliSubmission?: AkkedliSubmission;

  // ─── Flextock Integration ────────────────────────────────────────────────────
  @Prop(
    raw({
      status: { type: String, enum: ['not_submitted', 'submitted', 'failed'], default: 'not_submitted' },
      submittedAt: { type: Date },
      flextockOrderCode: { type: String },
      lastError: { type: String },
      attempts: { type: Number, default: 0 },
      lastStatusNote: { type: String },
      lastSyncedAt: { type: Date },
    }),
  )
  flextockSubmission?: FlextockSubmission;
}

const socialOrderSchema = SchemaFactory.createForClass(SocialOrder);

export const SocialOrderModel = MongooseModule.forFeature([
  { name: SocialOrder.name, schema: socialOrderSchema },
]);

export type TypeSocialOrder = SocialOrder & Document;
