import { Module } from '@nestjs/common';
import { OrderModel } from 'src/DB/models/Order/order.model';
import { ProductModel } from 'src/DB/models/Product/product.model';
import { SocialOrderModel } from 'src/SocialOrder/social-order.model';
import { AkkedliWebhookEventModel } from './akkedli-webhook-event.model';
import { AkkedliController } from './akkedli.controller';
import { AkkedliService } from './akkedli.service';

@Module({
  imports: [
    OrderModel,
    SocialOrderModel,
    ProductModel,
    AkkedliWebhookEventModel,
  ],
  controllers: [AkkedliController],
  providers: [AkkedliService],
  exports: [AkkedliService],
})
export class AkkedliModule {}
