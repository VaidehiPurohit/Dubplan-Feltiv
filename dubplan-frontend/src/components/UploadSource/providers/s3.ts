import { AssetProvider, AssetProviderMetadata, AssetSource } from '../types';

export class AmazonS3Provider implements AssetProvider {
  private metadata: AssetProviderMetadata | null = null;

  async connect(): Promise<boolean> {
    return true;
  }

  async pick(): Promise<AssetProviderMetadata | null> {
    return this.metadata;
  }

  async getMetadata(): Promise<AssetProviderMetadata | null> {
    return this.metadata;
  }

  setInputs(bucket: string, region: string, key: string): AssetProviderMetadata {
    this.metadata = {
      source: AssetSource.S3,
      bucket,
      region,
      key,
    };
    return this.metadata;
  }
}
