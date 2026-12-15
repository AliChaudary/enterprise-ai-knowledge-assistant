import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';
import { INGESTION_QUEUE } from './documents.types';
import { IngestionProcessor } from './ingestion.processor';

@Module({
  imports: [BullModule.registerQueue({ name: INGESTION_QUEUE })],
  controllers: [DocumentsController],
  providers: [DocumentsService, IngestionProcessor],
  exports: [DocumentsService],
})
export class DocumentsModule {}
