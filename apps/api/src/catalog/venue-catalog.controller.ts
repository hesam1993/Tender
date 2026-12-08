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
import {
  catalogCityIdSchema,
  catalogVenueIdSchema,
  venueCatalogQuerySchema,
} from '@tender/contracts';
import { messages } from '../locales/fa-IR.js';
import { VenueCatalogService } from './venue-catalog.service.js';

@Controller('catalog')
export class VenueCatalogController {
  private readonly logger = new Logger(VenueCatalogController.name);

  constructor(@Inject(VenueCatalogService) private readonly venues: VenueCatalogService) {}

  @Get('cities/:cityId/venues')
  @Header('Cache-Control', 'no-store')
  async list(@Param('cityId') cityId: string, @Query() input: unknown) {
    const city = catalogCityIdSchema.safeParse(cityId);
    const query = venueCatalogQuerySchema.safeParse(input);
    if (!city.success || !query.success) throw new BadRequestException(messages.invalidInput);
    const result = await this.fetchCatalog(() => this.venues.list(city.data, query.data));
    if (result.status === 'unknown-city') throw new NotFoundException(messages.catalogCityNotFound);
    if (result.status === 'invalid-neighborhood')
      throw new BadRequestException(messages.catalogLocationInvalid);
    return result.page;
  }

  @Get('venues/:venueId')
  @Header('Cache-Control', 'no-store')
  async read(@Param('venueId') venueId: string) {
    const id = catalogVenueIdSchema.safeParse(venueId);
    if (!id.success) throw new BadRequestException(messages.invalidInput);
    const venue = await this.fetchCatalog(() => this.venues.read(id.data));
    if (!venue) throw new NotFoundException(messages.catalogVenueNotFound);
    return venue;
  }

  private async fetchCatalog<T>(read: () => Promise<T>) {
    try {
      return await read();
    } catch {
      this.logger.error({ event: 'catalog.venue_lookup_failed' });
      throw new ServiceUnavailableException(messages.connectionFailed);
    }
  }
}
