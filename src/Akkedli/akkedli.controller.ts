import {
  BadRequestException,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  RawBodyRequest,
  Req,
} from '@nestjs/common';
import { Request } from 'express';
import { Public } from 'src/common/Decorator/public.decorator';
import { AkkedliService } from './akkedli.service';

@Controller('akkedli')
export class AkkedliController {
  private readonly logger = new Logger(AkkedliController.name);

  constructor(private readonly akkedliService: AkkedliService) {}

  /**
   * POST /api/akkedli/webhook
   *
   * Receives Akkedli outbound webhook events:
   * - order.confirmed
   * - order.cancelled
   * - webhook.test
   */
  @Public('public')
  @Post('webhook')
  @HttpCode(HttpStatus.OK)
  async receiveWebhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers() headers: Record<string, string | string[] | undefined>,
  ): Promise<{ ok: boolean; duplicate?: boolean; event?: string }> {
    let rawBody: Buffer | undefined = req.rawBody;

    if (!rawBody) {
      if (Buffer.isBuffer(req.body)) {
        rawBody = req.body;
      } else if (typeof req.body === 'string') {
        rawBody = Buffer.from(req.body, 'utf8');
      } else if (req.body && typeof req.body === 'object') {
        this.logger.warn(
          'req.rawBody was unavailable; falling back to JSON.stringify(req.body). Ensure rawBody: true is enabled in NestFactory.',
        );
        rawBody = Buffer.from(JSON.stringify(req.body), 'utf8');
      }
    }

    if (!rawBody || rawBody.length === 0) {
      throw new BadRequestException('Empty webhook body');
    }

    return await this.akkedliService.handleWebhook(rawBody, headers);
  }
}
