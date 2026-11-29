import { Controller, Get, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { isDateOnly } from '@erp/kernel';
import { Input, RequirePermission, ValidBody, ValidQuery } from '../platform/http/decorators.js';
import { ParametersService } from './parameters.service.js';

const date = z.string().refine(isDateOnly, 'Fecha inválida (AAAA-MM-DD)');
const name = z.string().regex(/^[a-z][a-z0-9_.-]*$/).max(100);
const EffectiveQuery = z.object({ namespace: name.optional(), at: date.optional() });
const HistoryQuery = z.object({ namespace: name, key: name });
const SetBody = z.object({ namespace: name, key: name, value: z.json(), validFrom: date });

@ApiTags('parameters')
@Controller('parameters')
export class ParametersController {
  constructor(private readonly parameters: ParametersService) {}

  @RequirePermission('core.parameter.read') @Get() @Input({ query: EffectiveQuery })
  effective(@ValidQuery() q: z.infer<typeof EffectiveQuery>) { return this.parameters.effective(q.namespace, q.at); }

  @RequirePermission('core.parameter.read') @Get('history') @Input({ query: HistoryQuery })
  history(@ValidQuery() q: z.infer<typeof HistoryQuery>) { return this.parameters.history(q.namespace, q.key); }

  @RequirePermission('core.parameter.write') @Post() @Input({ body: SetBody })
  set(@ValidBody() b: z.infer<typeof SetBody>) { return this.parameters.set(b); }
}
