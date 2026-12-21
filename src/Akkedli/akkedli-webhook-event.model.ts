import { MongooseModule, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

@Schema({ timestamps: true })
export class AkkedliWebhookEvent {
  @Prop({ type: String, required: true, unique: true, index: true })
  eventId: string;

  @Prop({ type: String, required: true })
  event: string;

  @Prop({ type: String, required: false })
  externalOrderId?: string;

  @Prop({ type: String, required: false })
  akkedliOrderId?: string;

  @Prop({ type: Date, required: false })
  occurredAt?: Date;

  @Prop({ type: Date, default: Date.now })
  processedAt: Date;
}

export const akkedliWebhookEventSchema =
  SchemaFactory.createForClass(AkkedliWebhookEvent);

export const AkkedliWebhookEventModel = MongooseModule.forFeature([
  { name: AkkedliWebhookEvent.name, schema: akkedliWebhookEventSchema },
]);

export type TypeAkkedliWebhookEvent = AkkedliWebhookEvent & Document;
