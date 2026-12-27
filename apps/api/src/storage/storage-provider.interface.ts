export const STORAGE_PROVIDER = Symbol('STORAGE_PROVIDER');

export type UploadFolder = 'products' | 'categories' | 'avatars' | 'reviews' | 'returns';

export interface CreateUploadSignatureInput {
  folder: UploadFolder;
  mimeType: string;
  fileSizeBytes: number;
  productId?: string;
}

export interface SignedUploadParams {
  provider: 'cloudinary' | 'mock';
  upload_url: string;
  cloud_name: string;
  api_key: string;
  timestamp: number;
  signature: string;
  folder: string;
  public_id: string;
  allowed_formats: string[];
  max_file_size_bytes: number;
}

export interface StorageProvider {
  createUploadSignature(input: CreateUploadSignatureInput): SignedUploadParams;
  validatePersistedMedia(params: {
    objectKey: string;
    imageUrl: string;
    mimeType?: string;
    fileSizeBytes?: number;
    folder?: UploadFolder;
  }): void;
}
