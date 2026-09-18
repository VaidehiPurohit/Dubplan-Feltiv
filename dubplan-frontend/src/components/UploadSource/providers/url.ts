import { AssetProvider, AssetProviderMetadata, AssetSource } from '../types';

export class PublicUrlProvider implements AssetProvider {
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

  setUrl(url: string): AssetProviderMetadata {
    this.metadata = {
      source: AssetSource.URL,
      url,
    };
    return this.metadata;
  }
}
