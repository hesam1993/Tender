import { Controller, Get } from '@nestjs/common';
@Controller('health/live')
export class HealthController {
  @Get() getLiveness() {
    return { status: 'ok', service: 'api' };
  }
}
