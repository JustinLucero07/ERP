import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Database } from '../platform/db/database.js';
import { Public } from '../platform/http/decorators.js';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly database: Database) {}

  @Public() @Get()
  live() { return { status: 'ok' }; }

  @Public() @Get('ready')
  async ready() {
    try {
      await this.database.pool.query('select 1');
      return { status: 'ok', database: 'ok' };
    } catch {
      throw new ServiceUnavailableException('database unavailable');
    }
  }
}
