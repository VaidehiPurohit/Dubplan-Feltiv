import os
import unittest
from unittest.mock import patch, MagicMock
from django.test import TestCase
from django.conf import settings
from core.models import ProjectHeader, JobHeader, JobAsset
from dubbing.models import Character, Dialogue
from dubbing.services.video_profiling import (
    get_video_duration,
    download_video_if_needed,
    extract_video_clip,
    run_video_profiling,
    start_profiling_job,
    CharacterAnalysis,
    CharacterAnalysisList
)

class VideoProfilingTestCase(TestCase):
    def setUp(self):
        # Create minimal model hierarchy
        from account.models import EntityMaster
        from core.models import ProductGroup
        self.entity, _ = EntityMaster.objects.get_or_create(code="FELTIV", defaults={"name": "Feltiv", "status": "active"})
        
        self.pg = ProductGroup.objects.create(code="DB_PROFILE", name="Dubbing Profiling", status=1)
        
        self.project = ProjectHeader.objects.create(
            name="Test Proj",
            code="T_PROJ",
            product_group=self.pg,
            entity=self.entity
        )
        self.job = JobHeader.objects.create(
            name="Test Job",
            code="T_JOB",
            project=self.project,
            entity=self.entity
        )
        self.asset = JobAsset.objects.create(
            project=self.project,
            job=self.job,
            entity=self.entity,
            source_media_asset_id="uploads/test_media.mp4"
        )
        
        self.character1 = Character.objects.create(
            job_asset=self.asset,
            name="ADAM",
            gender="male",
            age_range="adult"
        )
        self.character2 = Character.objects.create(
            job_asset=self.asset,
            name="VERN",
            gender="male",
            age_range="adult"
        )
        
        # Create some dialogues with timestamps
        self.dialogue1 = Dialogue.objects.create(
            character=self.character1,
            line_number=1,
            content="Hello world",
            start_time=1.5,
            end_time=4.5
        )

    @patch("subprocess.run")
    def test_get_video_duration_success(self, mock_run):
        mock_run.return_value = MagicMock(stdout="123.45\n", returncode=0)
        duration = get_video_duration("dummy_path.mp4")
        self.assertEqual(duration, 123.45)
        mock_run.assert_called_once()

    @patch("subprocess.run")
    def test_get_video_duration_fallback(self, mock_run):
        mock_run.side_effect = Exception("ffprobe error")
        duration = get_video_duration("dummy_path.mp4")
        self.assertEqual(duration, 600.0)

    @patch("requests.get")
    def test_download_video_if_needed_url(self, mock_get):
        # Mock requests.get response
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.headers = {"content-length": "10"}
        mock_resp.iter_content.return_value = [b"dummybytes"]
        mock_get.return_value = mock_resp
        
        url = "https://example.com/movie.mp4"
        local_path = download_video_if_needed(url)
        self.assertTrue(local_path.endswith(".mp4"))
        self.assertTrue(os.path.exists(local_path))
        mock_get.assert_called_once()
        
        # Clean up
        try:
            os.remove(local_path)
        except OSError:
            pass

    def test_download_video_if_needed_local(self):
        local_file = "uploads/movie.mp4"
        path = download_video_if_needed(local_file)
        self.assertEqual(path, local_file)

    @patch("subprocess.run")
    @patch("os.path.exists")
    @patch("os.path.getsize")
    def test_extract_video_clip_success(self, mock_getsize, mock_exists, mock_run):
        mock_exists.return_value = True
        mock_getsize.return_value = 1024
        mock_run.return_value = MagicMock(returncode=0)
        
        success = extract_video_clip("dummy.mp4", 10.0, 3.0, "output.mp4")
        self.assertTrue(success)
        mock_run.assert_called_once()

    @patch("dubbing.services.video_profiling.genai.Client")
    @patch("dubbing.services.video_profiling.extract_video_clip")
    @patch("dubbing.services.video_profiling.download_video_if_needed")
    @patch("django.core.files.storage.default_storage.path")
    @patch("os.environ.get")
    def test_run_video_profiling_success(self, mock_env_get, mock_storage_path, mock_download, mock_extract, mock_client_class):
        mock_env_get.side_effect = lambda key, default=None: "dummy_key" if key == "GEMINI_API_KEY" else default
        mock_storage_path.return_value = "/local/path/test_media.mp4"
        mock_download.return_value = "/local/path/test_media.mp4"
        
        def mock_extract_impl(video_path, start_time, duration, output_path):
            with open(output_path, "wb") as dummy_f:
                dummy_f.write(b"dummy_video_bytes")
            return True
        mock_extract.side_effect = mock_extract_impl
        
        # Set up mock Gemini response
        mock_client = MagicMock()
        mock_client_class.return_value = mock_client
        
        mock_response = MagicMock()
        mock_response.text = '{"characters": [{"name": "ADAM", "gender": "Male", "age_range": "30-40", "appearance": "Tall blonde man", "clothing": "Casual blue t-shirt", "personality": "Outgoing and energetic", "voice_characteristics": "Deep melodic voice", "confidence": 0.95}]}'
        mock_client.models.generate_content.return_value = mock_response
        
        # Run profiling
        run_video_profiling(self.asset.id)
        
        # Verify Character1 (ADAM) was enriched
        char1 = Character.objects.get(id=self.character1.id)
        self.assertEqual(char1.gender, "Male")
        self.assertEqual(char1.age_range, "30-40")
        self.assertEqual(char1.appearance, "Tall blonde man")
        self.assertEqual(char1.clothing, "Casual blue t-shirt")
        self.assertEqual(char1.personality, "Outgoing and energetic")
        self.assertEqual(char1.video_confidence, 0.95)
        self.assertTrue(char1.visible_in_video)
        
        # Verify Character2 (VERN) visible status
        char2 = Character.objects.get(id=self.character2.id)
        self.assertFalse(char2.visible_in_video)
        
        # Verify Asset status in process_data
        self.asset.refresh_from_db()
        self.assertEqual(self.asset.process_data.get("profiling_status"), "done")

    @patch("threading.Thread")
    def test_start_profiling_job(self, mock_thread):
        start_profiling_job(self.asset)
        mock_thread.assert_called_once()
