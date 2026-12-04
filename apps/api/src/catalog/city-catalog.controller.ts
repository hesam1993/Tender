import {
  BadRequestException,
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
import { catalogCityIdSchema, cityCatalogQuerySchema } from '@tender/contracts';
import { messages } from '../locales/fa-IR.js';
import { CityCatalogService } from './city-catalog.service.js';

@Controller('catalog/cities')
export class CityCatalogController {
  private readonly logger = new Logger(CityCatalogController.name);

  constructor(@Inject(CityCatalogService) private readonly cities: CityCatalogService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Query() input: unknown) {
    const query = cityCatalogQuerySchema.safeParse(input);
    if (!query.success) throw new BadRequestException(messages.invalidInput);
    return this.fetchCatalog(() => this.cities.list(query.data));
  }

  @Get(':cityId')
  @Header('Cache-Control', 'no-store')
  async read(@Param('cityId') cityId: unknown) {
    const id = catalogCityIdSchema.safeParse(cityId);
    if (!id.success) throw new BadRequestException(messages.invalidInput);
    const city = await this.fetchCatalog(() => this.cities.read(id.data));
    if (!city) throw new NotFoundException(messages.catalogCityNotFound);
    return city;
  }

  private async fetchCatalog<T>(read: () => Promise<T>) {
    try {
      return await read();
    } catch {
      this.logger.error({ event: 'catalog.city_lookup_failed' });
      throw new ServiceUnavailableException(messages.connectionFailed);
    }
  }
}
