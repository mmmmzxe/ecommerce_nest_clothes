import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, FilterQuery } from 'mongoose';
import { DBService } from 'src/DB/db.service';
import { SocialOrder, TypeSocialOrder } from './social-order.model';

@Injectable()
export class SocialOrderRepository extends DBService<TypeSocialOrder> {
  constructor(
    @InjectModel(SocialOrder.name)
    private readonly socialOrderModel: Model<TypeSocialOrder>,
  ) {
    super(socialOrderModel);
  }

  async findPage(page: number, limit: number, userId?: Types.ObjectId, sellerName?: string, search = '') {
    const filter: FilterQuery<TypeSocialOrder> = {};
    if (userId) {
      filter.$or = [{ createdByUserId: userId }, ...(sellerName ? [{ createdBy: sellerName }] : [])];
    }
    if (search.trim()) {
      const escaped = search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const match = { $regex: escaped, $options: 'i' };
      filter.$and = [{ $or: ['customerName', 'customerPhone', 'createdBy', 'productName', 'products.productName'].map((field) => ({ [field]: match })) }];
    }
    const [data, total] = await Promise.all([
      this.socialOrderModel.find(filter).sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit).limit(limit)
        .populate({ path: 'createdByUserId', select: 'name email' }).exec(),
      this.socialOrderModel.countDocuments(filter).exec(),
    ]);
    return { data, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }

  async findByUserId(userId: Types.ObjectId, sellerName?: string): Promise<TypeSocialOrder[]> {
    const filter: any = sellerName
      ? { $or: [{ createdByUserId: userId }, { createdBy: sellerName }] }
      : { createdByUserId: userId };

    return this.socialOrderModel
      .find(filter)
      .sort({ createdAt: -1 })
      .populate({ path: 'createdByUserId', select: 'name email' })
      .exec();
  }

  async countBySeller(): Promise<
    {
      _id: string;
      count: number;
      confirmedCount: number;
      pendingCount: number;
      cancelledCount: number;
    }[]
  > {
    return this.socialOrderModel.aggregate([
      {
        $group: {
          _id: '$createdBy',
          count: { $sum: 1 },
          confirmedCount: {
            $sum: { $cond: [{ $eq: ['$status', 'confirmed'] }, 1, 0] },
          },
          cancelledCount: {
            $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 1, 0] },
          },
          pendingCount: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $ne: ['$status', 'confirmed'] },
                    { $ne: ['$status', 'cancelled'] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
      { $sort: { _id: 1 } },
    ]);
  }

}
