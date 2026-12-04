import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database.module.js';
import { CityCatalogController } from './city-catalog.controller.js';
import { CityCatalogService } from './city-catalog.service.js';

@Module({
  imports: [DatabaseModule],
  controllers: [CityCatalogController],
  providers: [CityCatalogService],
  exports: [CityCatalogService],
})
export class CatalogModule {}
