import { MongooseModule, Prop, raw, Schema, SchemaFactory } from "@nestjs/mongoose";
import { Document, SchemaTypes, Types } from "mongoose";
import { ICartProduct } from "src/User/Cart/cart.interface";
import { IDepositConfirmation, IOrder, IorderProduct, IWhatsAppConfirmation, OrderStatus, PaymentWay } from "src/User/Order/order.interface";
import { AkkedliSubmission } from "src/Akkedli/akkedli.types";
import { FlextockSubmission } from "src/Flextock/flextock.service";



@Schema({ timestamps: true })
export class Order {

    @Prop({ type: String, required: false })
    firstName?: string;

    @Prop({ type: String, required: false })
    lastName?: string;


    @Prop({ type: String, required: true })
    address: string;

    @Prop({ type: String, required: false })
    email: string;

    @Prop({ type: String, required: true })
    phone: string;

    @Prop({ type: String, required: false })
    note?: string;


    @Prop({ type: String, required: false })
    rejectedReason: string;

    @Prop({ type: Date, required: false })
    paidAt?: Date;

    @Prop({ type: Types.ObjectId, ref: "User", required: false })
    createdBy?: Types.ObjectId;

    @Prop({ type: Types.ObjectId, ref: "User", required: false })
    updatedBy?: Types.ObjectId;

    @Prop({ type: Number, required: false })
    discountAmount?: number;


    @Prop({ type: Number, required: true })
    subTotal: number;


    @Prop({type: String, enum:OrderStatus, default: OrderStatus.pending})
    status:OrderStatus

    @Prop({type: String, enum:PaymentWay, default: PaymentWay.cash})
    paymentWay: PaymentWay;

    @Prop(raw([{
        name:{type:String,  required: true},
        productId:{type: Types.ObjectId, ref:"Product", required: true},
        unitPrice:{type: Number, required: true},
        quantity:{type: Number, required: true},
        variantId:{type: Types.ObjectId, required: true},
        sizeId:{type: Types.ObjectId, required: true},
        variant:{ color: { type: String, required: false }, size: { type: String, required: false } },
        finalPrice:{type: Number, default: function (this: IorderProduct) {
            return this.quantity * this.unitPrice;
        }, }

    }]))
    products: IorderProduct[];

    @Prop({type: Number, required: true})
    finalPrice:number

    @Prop({type: String, required: false})
    intentId?: string;

    @Prop({type: Types.ObjectId, ref:"Shipping", required: false})
    shippingId?: Types.ObjectId;

    @Prop({ type: Number, required: false, default: 0 })
    deposit?: number;

    @Prop(raw({
        secure_url: { type: String, required: false },
        public_id: { type: String, required: false }
    }))
    depositReceipt?: { secure_url: string; public_id: string };

    // ─── WhatsApp Confirmation ───────────────────────────────────────────────────
    @Prop(raw({
        confirmedVia: { type: String, default: 'whatsapp' },
        confirmedAt: { type: Date },
        whatsappPhone: { type: String },
        whatsappMessageId: { type: String },
    }))
    whatsappConfirmation?: IWhatsAppConfirmation;

    // ─── Deposit Confirmation via WhatsApp ───────────────────────────────────────
    @Prop(raw({
        depositConfirmed: { type: Boolean, default: false },
        confirmedVia: { type: String, default: 'whatsapp' },
        confirmedAt: { type: Date },
        whatsappMessageId: { type: String },
    }))
    depositConfirmation?: IDepositConfirmation;

    // ─── Akkedli Integration ───────────────────────────────────────────────────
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

    // ─── Flextock Integration ──────────────────────────────────────────────────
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

const orderSchema = SchemaFactory.createForClass(Order)

export const OrderModel = MongooseModule.forFeature([
    { name: Order.name, schema: orderSchema }
])
export type typeOrder = Order & Document;