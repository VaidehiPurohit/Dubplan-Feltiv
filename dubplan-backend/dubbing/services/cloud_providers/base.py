import os
import abc
import logging

logger = logging.getLogger(__name__)

class CloudStorageProvider(abc.ABC):
    """
    Common interface for all cloud storage providers.
    Provides uniform methods for the download pipeline:
    Provider -> Validate -> Download -> Parse -> Cleanup
    """

    def __init__(self, metadata: dict):
        self.metadata = metadata
        self.temp_file_path = None

    @abc.abstractmethod
    def connect(self) -> bool:
        """Initialize credentials/connections."""
        pass

    @abc.abstractmethod
    def validate(self) -> bool:
        """Validate input parameters (e.g. file exists, permissions ok)."""
        pass

    @abc.abstractmethod
    def list_files(self) -> list:
        """List files (if applicable)."""
        pass

    @abc.abstractmethod
    def get_metadata(self) -> dict:
        """Retrieve metadata of the remote file."""
        pass

    @abc.abstractmethod
    def download(self, target_dir: str) -> str:
        """
        Download or stream the remote file to target_dir.
        Returns the absolute local path of the downloaded file.
        """
        pass

    def cleanup(self):
        """Cleanup temporary files after parsing."""
        if self.temp_file_path and os.path.exists(self.temp_file_path):
            try:
                os.remove(self.temp_file_path)
                logger.info(f"Cleaned up temporary file: {self.temp_file_path}")
            except Exception as e:
                logger.error(f"Failed to clean up temporary file {self.temp_file_path}: {e}")
            self.temp_file_path = None
