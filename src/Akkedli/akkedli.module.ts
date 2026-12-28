import { Module } from '@nestjs/common';
import { OrderModel } from 'src/DB/models/Order/order.model';
import { ProductModel } from 'src/DB/models/Product/product.model';
import { AkkedliWebhookEventModel } from './akkedli-webhook-event.model';
import { AkkedliController } from './akkedli.controller';
import { AkkedliService } from './akkedli.service';

@Module({
  imports: [
    OrderModel,
    ProductModel,
    AkkedliWebhookEventModel,
  ],
  controllers: [AkkedliController],
  providers: [AkkedliService],
  exports: [AkkedliService],
})
export class AkkedliModule {}
