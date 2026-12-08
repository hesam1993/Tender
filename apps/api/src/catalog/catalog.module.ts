import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database.module.js';
import { CityCatalogController } from './city-catalog.controller.js';
import { CityCatalogService } from './city-catalog.service.js';
import { NeighborhoodCatalogController } from './neighborhood-catalog.controller.js';
import { NeighborhoodCatalogService } from './neighborhood-catalog.service.js';
import { VenueCatalogController } from './venue-catalog.controller.js';
import { VenueCatalogService } from './venue-catalog.service.js';

@Module({
  imports: [DatabaseModule],
  controllers: [CityCatalogController, NeighborhoodCatalogController, VenueCatalogController],
  providers: [CityCatalogService, NeighborhoodCatalogService, VenueCatalogService],
  exports: [CityCatalogService, NeighborhoodCatalogService, VenueCatalogService],
})
export class CatalogModule {}
