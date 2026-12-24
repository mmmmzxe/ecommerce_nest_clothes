import {
  Body,
  Controller,
  Get,
  InternalServerErrorException,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { AnyFilesInterceptor } from '@nestjs/platform-express';
import { Request } from 'express';
import { Role } from 'src/common/Decorator/role.decorator';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { RoleGuard } from 'src/common/Guards/role.guard';
import { multerOptions } from 'src/common/Utility/multer';
import { CreateSocialOrderDto } from './dto/create-social-order.dto';
import { SocialOrderService } from './social-order.service';

@Controller('social-orders')
@UseGuards(AuthGuard, RoleGuard)
export class SocialOrderController {
  constructor(private readonly socialOrderService: SocialOrderService) { }

  /**
   * POST /social-orders
   * Both admin sellers and superAdmin can create orders.
   * Accepts any uploaded files (productImage_0, productImage_1, depositImage, etc.)
   */
  @Post()
  @Role(['admin', 'superAdmin'])
  @UseInterceptors(AnyFilesInterceptor(multerOptions()))
  async create(
    @Body() dto: CreateSocialOrderDto,
    @Req() req: Request,
    @UploadedFiles() files: Express.Multer.File[],
  ) {
    const order = await this.socialOrderService.create(
      dto,
      req['user'],
      files || [],
    );

    return { message: 'Done', data: order };
  }

  /**
   * GET /social-orders
   * SuperAdmin only — returns ALL orders from all sellers.
   */
  @Get()
  @Role(['superAdmin'])
  async findAll(@Query('page') page?: string, @Query('limit') limit?: string, @Query('search') search?: string) {
    try {
      if (page !== undefined || limit !== undefined || search !== undefined) {
        return { message: 'Done', ...(await this.socialOrderService.getPage(page, limit, search)) };
      }
      const orders = await this.socialOrderService.findAll();
      return { message: 'Done', data: orders };
    } catch (error) {
      throw new InternalServerErrorException(error);
    }
  }

  /**
   * GET /social-orders/stats
   * SuperAdmin only — returns per-seller order counts.
   */
  @Get('stats')
  @Role(['superAdmin'])
  async getStats() {
    try {
      const stats = await this.socialOrderService.getSellerStats();
      return { message: 'Done', data: stats };
    } catch (error) {
      throw new InternalServerErrorException(error);
    }
  }

  /**
   * GET /social-orders/my-orders
   * Admin sellers only — returns only their own orders.
   */
  @Get('my-orders')
  @Role(['admin'])
  async findMyOrders(@Req() req: Request, @Query('page') page?: string, @Query('limit') limit?: string, @Query('search') search?: string) {
    try {
      if (page !== undefined || limit !== undefined || search !== undefined) {
        return { message: 'Done', ...(await this.socialOrderService.getPage(page, limit, search, req['user'])) };
      }
      const orders = await this.socialOrderService.findMyOrders(req['user']);
      return { message: 'Done', data: orders };
    } catch (error) {
      throw new InternalServerErrorException(error);
    }
  }

  /**
   * POST /social-orders/bulk-submit-akkedli
   * SuperAdmin: bulk submit selected social orders to Akkedli
   */
  @Post('bulk-submit-akkedli')
  @Role(['superAdmin'])
  async bulkSubmitAkkedli(@Body('orderIds') orderIds: string[]) {
    try {
      if (!Array.isArray(orderIds) || orderIds.length === 0) {
        throw new InternalServerErrorException('orderIds must be a non-empty array of strings');
      }
      const results = await this.socialOrderService.bulkSubmitAkkedli(orderIds);
      return { message: 'Bulk submission completed', data: results };
    } catch (error) {
      if (error instanceof InternalServerErrorException) throw error;
      throw new InternalServerErrorException(error);
    }
  }

  /**
   * POST /social-orders/bulk-submit-flextock
   * SuperAdmin: bulk submit selected social orders to Flextock
   */
  @Post('bulk-submit-flextock')
  @Role(['superAdmin'])
  async bulkSubmitFlextock(@Body('orderIds') orderIds: string[]) {
    try {
      if (!Array.isArray(orderIds) || orderIds.length === 0) {
        throw new InternalServerErrorException('orderIds must be a non-empty array of strings');
      }
      const results = await this.socialOrderService.bulkSubmitFlextock(orderIds);
      return { message: 'Bulk submission completed', data: results };
    } catch (error) {
      if (error instanceof InternalServerErrorException) throw error;
      throw new InternalServerErrorException(error);
    }
  }

  /**
   * GET /social-orders/:id
   * Both roles can view a specific order.
   */
  @Get(':id')
  @Role(['admin', 'superAdmin'])
  async findOne(@Param('id') id: string, @Req() req: Request) {
    try {
      const order = await this.socialOrderService.findById(id);
      if (!order) throw new NotFoundException('Order not found');

      // Admin can only view their own orders
      if (req['user'].role === 'admin') {
        const userIdStr = req['user']._id ? req['user']._id.toString() : '';
        const creatorIdStr = (order.createdByUserId as any)?._id
          ? (order.createdByUserId as any)._id.toString()
          : order.createdByUserId
            ? order.createdByUserId.toString()
            : '';
        const sellerNameMatch =
          order.createdBy &&
          req['user'].name &&
          order.createdBy.toLowerCase() === req['user'].name.toLowerCase();

        if (creatorIdStr !== userIdStr && !sellerNameMatch) {
          throw new NotFoundException('Order not found');
        }
      }

      return { message: 'Done', data: order };
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      throw new InternalServerErrorException(error);
    }
  }

  /**
   * PATCH /social-orders/:id/status
   * SuperAdmin only — confirm or cancel a social media order.
   */
  @Patch(':id/status')
  @Role(['superAdmin'])
  async updateStatus(
    @Param('id') id: string,
    @Body('status') status: 'confirmed' | 'cancelled',
  ) {
    try {
      if (!['confirmed', 'cancelled'].includes(status)) {
        throw new InternalServerErrorException('Status must be "confirmed" or "cancelled"');
      }
      const order = await this.socialOrderService.updateStatus(id, status);
      return { message: 'Done', data: order };
    } catch (error) {
      throw new InternalServerErrorException(error);
    }
  }

  /**
   * POST /social-orders/:id/retry-akkedli
   * SuperAdmin only — submit or retry sending a social order to Akkedli.
   */
  @Post(':id/retry-akkedli')
  @Role(['superAdmin'])
  async retryAkkedli(@Param('id') id: string) {
    try {
      const order = await this.socialOrderService.retryAkkedli(id);
      return { message: 'Akkedli submission attempted', data: order };
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof InternalServerErrorException
      ) throw error;
      throw new InternalServerErrorException(error);
    }
  }

  /**
   * POST /social-orders/:id/retry-flextock
   * SuperAdmin only — retry a failed or never-submitted Flextock submission.
   */
  @Post(':id/retry-flextock')
  @Role(['superAdmin'])
  async retryFlextock(@Param('id') id: string) {
    try {
      const order = await this.socialOrderService.retryFlextock(id);
      return { message: 'Flextock submission attempted', data: order };
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof InternalServerErrorException
      ) throw error;
      throw new InternalServerErrorException(error);
    }
  }

  /**
   * POST /social-orders/:id/sync-flextock
   * SuperAdmin only — fetch the latest status for an order from Flextock.
   */
  @Post(':id/sync-flextock')
  @Role(['superAdmin'])
  async syncFlextockStatus(@Param('id') id: string) {
    try {
      const order = await this.socialOrderService.syncFlextockStatus(id);
      return { message: 'Flextock status synced', data: order };
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof InternalServerErrorException
      ) throw error;
      throw new InternalServerErrorException(error);
    }
  }

  /**
   * PATCH /social-orders/:id
   * Edit an existing social media order.
   * Allowed for the seller who created the order (admin) and superAdmin.
   */
  @Patch(':id')
  @Role(['admin', 'superAdmin'])
  @UseInterceptors(AnyFilesInterceptor(multerOptions()))
  async updateOrder(
    @Param('id') id: string,
    @Body() dto: Partial<CreateSocialOrderDto>,
    @Req() req: Request,
    @UploadedFiles() files: Express.Multer.File[],
  ) {
    const order = await this.socialOrderService.updateOrder(
      id,
      dto,
      req['user'],
      files || [],
    );
    return { message: 'Done', data: order };
  }
}

