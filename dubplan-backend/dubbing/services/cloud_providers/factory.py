import logging
from .base import CloudStorageProvider
from .gdrive import GoogleDriveProvider
from .onedrive import OneDriveProvider
from .s3 import S3Provider
from .azure_blob import AzureBlobProvider
from .url import UrlProvider

logger = logging.getLogger(__name__)

def get_cloud_provider(source: str, metadata: dict) -> CloudStorageProvider:
    """
    Factory method to instantiate the correct CloudStorageProvider.
    """
    providers = {
        "gdrive": GoogleDriveProvider,
        "onedrive": OneDriveProvider,
        "s3": S3Provider,
        "azure_blob": AzureBlobProvider,
        "url": UrlProvider,
    }
    
    provider_class = providers.get(source)
    if not provider_class:
        raise ValueError(f"Unknown cloud storage source: {source}")
        
    provider = provider_class(metadata)
    # Automatically connect for convenience
    provider.connect()
    return provider
