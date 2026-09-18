export enum AssetSource {
  UPLOAD = 'upload',
  GDRIVE = 'gdrive',
  ONEDRIVE = 'onedrive',
  S3 = 's3',
  URL = 'url',
}

export interface AssetProviderMetadata {
  source: AssetSource;
  fileId?: string;
  itemId?: string;
  name?: string;
  mimeType?: string;
  size?: number;
  bucket?: string;
  key?: string;
  region?: string;
  storageAccount?: string;
  container?: string;
  blobPath?: string;
  url?: string;
  [key: string]: any;
}

export interface AssetProvider {
  connect(): Promise<boolean>;
  pick(): Promise<AssetProviderMetadata | null>;
  getMetadata(): Promise<AssetProviderMetadata | null>;
}
