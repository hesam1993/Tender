import {
  BadRequestException,
  ConflictException,
  Controller,
  Get,
  Header,
  Inject,
  Logger,
  NotFoundException,
  Param,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  catalogCityIdSchema,
  catalogLocationQuerySchema,
  neighborhoodCatalogQuerySchema,
} from '@tender/contracts';
import { messages } from '../locales/fa-IR.js';
import { NeighborhoodCatalogService } from './neighborhood-catalog.service.js';

@Controller('catalog/cities/:cityId')
export class NeighborhoodCatalogController {
  private readonly logger = new Logger(NeighborhoodCatalogController.name);

  constructor(
    @Inject(NeighborhoodCatalogService) private readonly neighborhoods: NeighborhoodCatalogService,
  ) {}

  @Get('neighborhoods')
  @Header('Cache-Control', 'no-store')
  async list(@Param('cityId') cityId: string, @Query() input: unknown) {
    const id = catalogCityIdSchema.safeParse(cityId);
    const query = neighborhoodCatalogQuerySchema.safeParse(input);
    if (!id.success || !query.success) throw new BadRequestException(messages.invalidInput);
    const result = await this.fetchCatalog(() => this.neighborhoods.list(id.data, query.data));
    if (!result) throw new NotFoundException(messages.catalogCityNotFound);
    return result;
  }

  @Get('neighborhoods/:neighborhoodId')
  @Header('Cache-Control', 'no-store')
  async read(@Param('cityId') cityId: string, @Param('neighborhoodId') neighborhoodId: string) {
    const parent = catalogCityIdSchema.safeParse(cityId);
    const area = catalogCityIdSchema.safeParse(neighborhoodId);
    if (!parent.success || !area.success) throw new BadRequestException(messages.invalidInput);
    const result = await this.fetchCatalog(() => this.neighborhoods.read(parent.data, area.data));
    if (!result) throw new NotFoundException(messages.catalogNeighborhoodNotFound);
    return result;
  }

  @Get('location')
  @Header('Cache-Control', 'no-store')
  async validate(@Param('cityId') cityId: string, @Query() input: unknown) {
    const id = catalogCityIdSchema.safeParse(cityId);
    const query = catalogLocationQuerySchema.safeParse(input);
    if (!id.success || !query.success) throw new BadRequestException(messages.invalidInput);
    const result = await this.fetchCatalog(() =>
      this.neighborhoods.validateSelection(id.data, query.data.neighborhoodId ?? null),
    );
    if (result.status === 'valid') return result.location;
    if (result.status === 'unknown-city') throw new NotFoundException(messages.catalogCityNotFound);
    if (result.status === 'pending-review')
      throw new ConflictException(messages.catalogNeighborhoodPending);
    throw new BadRequestException(messages.catalogLocationInvalid);
  }

  private async fetchCatalog<T>(read: () => Promise<T>) {
    try {
      return await read();
    } catch {
      this.logger.error({ event: 'catalog.neighborhood_lookup_failed' });
      throw new ServiceUnavailableException(messages.connectionFailed);
    }
  }
}
