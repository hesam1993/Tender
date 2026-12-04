import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database.module.js';
import { CityCatalogController } from './city-catalog.controller.js';
import { CityCatalogService } from './city-catalog.service.js';
import { NeighborhoodCatalogController } from './neighborhood-catalog.controller.js';
import { NeighborhoodCatalogService } from './neighborhood-catalog.service.js';

@Module({
  imports: [DatabaseModule],
  controllers: [CityCatalogController, NeighborhoodCatalogController],
  providers: [CityCatalogService, NeighborhoodCatalogService],
  exports: [CityCatalogService, NeighborhoodCatalogService],
})
export class CatalogModule {}
