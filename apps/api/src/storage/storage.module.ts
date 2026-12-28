import { Global, Module } from '@nestjs/common';
import { CloudinaryStorageAdapter } from './cloudinary-storage.adapter';
import { STORAGE_PROVIDER } from './storage-provider.interface';
import { UploadsController } from './uploads.controller';

@Global()
@Module({
  controllers: [UploadsController],
  providers: [
    {
      provide: STORAGE_PROVIDER,
      useClass: CloudinaryStorageAdapter,
    },
  ],
  exports: [STORAGE_PROVIDER],
})
export class StorageModule {}
