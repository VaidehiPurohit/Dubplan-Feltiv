from unittest.mock import patch
from django.test import TestCase
from rest_framework.test import APIClient
from core.models import ProductGroup, ProjectHeader, JobHeader, JobAsset, JobFlowStatus, ProjectAssignment
from internal.models import JobFlowHeader
from dubbing.models import Character, Dialogue


class ScriptParseTestCase(TestCase):
    def setUp(self):
        self.client = APIClient()

        # Create and force authenticate an admin user to bypass IsAuthenticated checks
        from django.contrib.auth import get_user_model
        from account.models import UserRoleMap, EntityMaster
        from internal.models import RoleType
        User = get_user_model()
        admin_role, _ = RoleType.objects.get_or_create(code="admin", defaults={"name": "Admin", "status": 1})
        feltiv, _ = EntityMaster.objects.get_or_create(code="FELTIV", defaults={"name": "Feltiv", "status": "active"})
        self.admin_user = User.objects.create_user(
            email="admin_test@dubplan.local",
            password="password123",
            entity=feltiv,
            status="active"
        )
        UserRoleMap.objects.create(user=self.admin_user, entity=feltiv, role_type=admin_role)
        self.client.force_authenticate(user=self.admin_user)

        # Setup standard lookup models
        self.pg = ProductGroup.objects.create(code="DB_PARSE", name="Dubbing Parse", status=1)
        self.ph = ProjectHeader.objects.create(name="Parse Test Proj", code="P_PARSE", product_group=self.pg, entity=feltiv)
        self.job = JobHeader.objects.create(name="Parse Test Job", code="J_PARSE", project=self.ph, entity=feltiv)
        self.asset = JobAsset.objects.create(project=self.ph, job=self.job, entity=feltiv)

        # Create flow header so advance_stage works
        self.flow_c001, _ = JobFlowHeader.objects.get_or_create(
            stage_code="C001",
            defaults={"stage_description": "AI Parsing Init", "order_in_flow": 1, "product_group": self.pg, "flow_type": "script"}
        )
        self.flow_c002, _ = JobFlowHeader.objects.get_or_create(
            stage_code="C002",
            defaults={"stage_description": "AI Parsing Done", "order_in_flow": 2, "product_group": self.pg, "flow_type": "script"}
        )

    @patch("core.views.parse_script")
    def test_paste_text_parse_flow(self, mock_parse_script):
        # Setup mock parser result
        mock_parse_script.return_value = {
            "characters": [{"name": "Hero", "gender": "male", "age_range": "adult", "importance": "main"}],
            "dialogues": [{"character_name": "Hero", "text": "This is a pasted script text!"}]
        }

        # Payload representing the exact frontend "Paste Text" request
        payload = {
            "ai_provider": "gemini",
            "pasted_text": "Hero: This is a pasted script text!"
        }

        url = f"/api/v1/core/job_asset/{self.asset.id}/parse/"
        response = self.client.post(url, payload, format="json")

        self.assertEqual(response.status_code, 200, response.data)

        # Verify Paste Text was persisted to the JobAsset before parsing
        self.asset.refresh_from_db()
        self.assertIsNotNone(self.asset.source_scripts_asset_id)
        self.assertTrue(self.asset.source_scripts_asset_id.endswith(".txt"))
        self.assertEqual(self.asset.source_scripts_file, "Pasted script.txt")
        self.assertEqual(self.asset.source_scripts_status, "U")

        # Verify that parse_script was called with the materialized path
        mock_parse_script.assert_called_once()
        call_kwargs = mock_parse_script.call_args[1]
        self.assertIn("file_path", call_kwargs)
        self.assertTrue(call_kwargs["file_path"].endswith(".txt"))
        self.assertEqual(call_kwargs["provider"], "gemini")

        # Verify that Character and Dialogue models were materialized in the database
        char_count = Character.objects.filter(job_asset=self.asset).count()
        self.assertEqual(char_count, 1)
        character = Character.objects.get(job_asset=self.asset, name="Hero")
        self.assertEqual(character.dialogue_count, 1)

        dialogue_count = Dialogue.objects.filter(character=character).count()
        self.assertEqual(dialogue_count, 1)
        dialogue = Dialogue.objects.get(character=character)
        self.assertEqual(dialogue.content, "This is a pasted script text!")

    @patch("core.views.parse_script")
    def test_existing_file_parse_flow(self, mock_parse_script):
        # Setup mock parser result
        mock_parse_script.return_value = {
            "characters": [{"name": "Hero", "gender": "male", "age_range": "adult", "importance": "main"}],
            "dialogues": [{"character_name": "Hero", "text": "Existing file script content"}]
        }

        # Setup asset with an existing file (e.g., uploaded Excel file flow)
        from django.core.files.storage import default_storage
        from django.core.files.base import ContentFile
        default_storage.save("uploads/scripts/existing.xlsx", ContentFile(b"dummy_content"))

        self.asset.source_scripts_asset_id = "uploads/scripts/existing.xlsx"
        self.asset.source_scripts_file = "existing.xlsx"
        self.asset.source_scripts_status = "U"
        self.asset.save()

        # Payload representing the exact frontend "Upload" parse request (no pasted_text)
        payload = {
            "ai_provider": "gemini"
        }

        url = f"/api/v1/core/job_asset/{self.asset.id}/parse/"
        response = self.client.post(url, payload, format="json")

        self.assertEqual(response.status_code, 200, response.data)

        # Verify that the existing source_scripts_asset_id was preserved
        self.asset.refresh_from_db()
        self.assertEqual(self.asset.source_scripts_asset_id, "uploads/scripts/existing.xlsx")
        self.assertEqual(self.asset.source_scripts_file, "existing.xlsx")

        # Verify that parse_script was called with the resolved existing file path
        mock_parse_script.assert_called_once()
        call_kwargs = mock_parse_script.call_args[1]
        self.assertTrue(call_kwargs["file_path"].endswith(".xlsx"))
        self.assertEqual(call_kwargs["provider"], "gemini")

    def test_parse_raises_error_when_no_script_available(self):
        # No script file uploaded, and no pasted_text in body
        payload = {
            "ai_provider": "gemini"
        }

        url = f"/api/v1/core/job_asset/{self.asset.id}/parse/"
        response = self.client.post(url, payload, format="json")

        self.assertEqual(response.status_code, 400)
        self.assertIn("file", response.data)
        self.assertEqual(response.data["file"], "No script uploaded or pasted for this asset yet.")


class ProjectAssignmentTestCase(TestCase):
    def setUp(self):
        from django.contrib.auth import get_user_model
        from account.models import UserRoleMap, EntityMaster
        from internal.models import RoleType
        User = get_user_model()
        
        self.entity = EntityMaster.objects.create(code="TEST_ENTITY", name="Test Entity", status="active")
        
        self.user_role, _ = RoleType.objects.get_or_create(code="user", defaults={"name": "Standard User", "status": 1})
        self.manager_role, _ = RoleType.objects.get_or_create(code="manager", defaults={"name": "Manager", "status": 1})
        
        # Standard user
        self.std_user = User.objects.create_user(
            email="user_test@dubplan.local",
            password="password123",
            entity=self.entity,
            status="active"
        )
        UserRoleMap.objects.create(user=self.std_user, entity=self.entity, role_type=self.user_role)
        
        # Manager user
        self.manager_user = User.objects.create_user(
            email="manager_test@dubplan.local",
            password="password123",
            entity=self.entity,
            status="active"
        )
        UserRoleMap.objects.create(user=self.manager_user, entity=self.entity, role_type=self.manager_role)
        
        # Create two projects
        self.pg = ProductGroup.objects.create(code="DB_ASSIGN", name="Dubbing Assign", status=1)
        self.proj_assigned = ProjectHeader.objects.create(name="Assigned Project", code="PROJ_A", product_group=self.pg, entity=self.entity)
        self.proj_unassigned = ProjectHeader.objects.create(name="Unassigned Project", code="PROJ_B", product_group=self.pg, entity=self.entity)
        
        # Assign std_user to proj_assigned only
        from core.models import ProjectAssignment
        ProjectAssignment.objects.create(user=self.std_user, project=self.proj_assigned)
        
        self.client = APIClient()

    def test_standard_user_only_sees_assigned_projects_in_list(self):
        self.client.force_authenticate(user=self.std_user)
        
        response = self.client.get("/api/v1/core/project/")
        self.assertEqual(response.status_code, 200)
        
        # Standard user should only see 1 project (the assigned one)
        results = response.data if isinstance(response.data, list) else response.data.get("results", [])
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]["name"], "Assigned Project")

    def test_standard_user_cannot_access_unassigned_project_detail(self):
        self.client.force_authenticate(user=self.std_user)
        
        # Accessing assigned project should succeed (200)
        response_assigned = self.client.get(f"/api/v1/core/project/{self.proj_assigned.id}/")
        self.assertEqual(response_assigned.status_code, 200)
        
        # Accessing unassigned project should fail with 404 Not Found since it is excluded from queryset
        response_unassigned = self.client.get(f"/api/v1/core/project/{self.proj_unassigned.id}/")
        self.assertEqual(response_unassigned.status_code, 404)

    def test_manager_user_sees_all_projects_within_entity(self):
        self.client.force_authenticate(user=self.manager_user)
        
        response = self.client.get("/api/v1/core/project/")
        self.assertEqual(response.status_code, 200)
        
        # Manager should see both projects because they are in the same entity
        results = response.data if isinstance(response.data, list) else response.data.get("results", [])
        self.assertEqual(len(results), 2)

    def test_admin_can_assign_unassign_projects_via_user_api(self):
        # We need an admin user to use the account/user/ API
        from django.contrib.auth import get_user_model
        from account.models import UserRoleMap
        from internal.models import RoleType
        User = get_user_model()
        admin_role, _ = RoleType.objects.get_or_create(code="admin", defaults={"name": "Admin", "status": 1})
        admin_user = User.objects.create_user(
            email="admin_assign_test@dubplan.local",
            password="password123",
            entity=self.entity,
            status="active"
        )
        UserRoleMap.objects.create(user=admin_user, entity=self.entity, role_type=admin_role)
        self.client.force_authenticate(user=admin_user)
        
        # 1. Update standard user assignments to PROJ_A and PROJ_B
        from internal.serializers import CustomHashidSerializerCharField
        field = CustomHashidSerializerCharField(source_field="core.ProjectHeader.id")
        proj_a_hash = field.to_representation(self.proj_assigned.id)
        proj_b_hash = field.to_representation(self.proj_unassigned.id)
        
        payload = {
            "first_name": "Updated",
            "last_name": "Name",
            "role_code": "user",
            "project_ids": [proj_a_hash, proj_b_hash]
        }
        
        url = f"/api/v1/account/user/{self.std_user.id}/"
        response = self.client.patch(url, payload, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        
        # Verify assignments updated in database
        self.assertEqual(ProjectAssignment.objects.filter(user=self.std_user).count(), 2)
        self.assertTrue(ProjectAssignment.objects.filter(user=self.std_user, project=self.proj_assigned).exists())
        self.assertTrue(ProjectAssignment.objects.filter(user=self.std_user, project=self.proj_unassigned).exists())
        
        # Verify serialized representation returns both assigned projects
        self.assertIn("assigned_projects", response.data)
        self.assertCountEqual(response.data["assigned_projects"], [proj_a_hash, proj_b_hash])


class CloudAssetRegisterTestCase(TestCase):
    def setUp(self):
        self.client = APIClient()

        from django.contrib.auth import get_user_model
        from account.models import UserRoleMap, EntityMaster
        from internal.models import RoleType
        User = get_user_model()
        admin_role, _ = RoleType.objects.get_or_create(code="admin", defaults={"name": "Admin", "status": 1})
        feltiv, _ = EntityMaster.objects.get_or_create(code="FELTIV", defaults={"name": "Feltiv", "status": "active"})
        self.admin_user = User.objects.create_user(
            email="admin_cloud_test@dubplan.local",
            password="password123",
            entity=feltiv,
            status="active"
        )
        UserRoleMap.objects.create(user=self.admin_user, entity=feltiv, role_type=admin_role)
        self.client.force_authenticate(user=self.admin_user)

        self.pg = ProductGroup.objects.create(code="DB_CLOUD", name="Dubbing Cloud", status=1)
        self.ph = ProjectHeader.objects.create(name="Cloud Test Proj", code="P_CLOUD", product_group=self.pg, entity=feltiv)
        self.job = JobHeader.objects.create(name="Cloud Test Job", code="J_CLOUD", project=self.ph, entity=feltiv)
        self.asset = JobAsset.objects.create(project=self.ph, job=self.job, entity=feltiv)

    def test_register_gdrive_script_asset(self):
        payload = {
            "file_type": "script",
            "source": "gdrive",
            "metadata": {
                "fileId": "gdrive-file-12345",
                "name": "Megha_Barsenge_GDrive_Script.docx",
                "mimeType": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                "size": 150000
            }
        }

        url = f"/api/v1/core/job_asset/{self.asset.id}/register-asset/"
        response = self.client.post(url, payload, format="json")

        self.assertEqual(response.status_code, 201)
        self.asset.refresh_from_db()

        self.assertEqual(self.asset.source_scripts_file, "Megha_Barsenge_GDrive_Script.docx")
        self.assertEqual(self.asset.source_scripts_link, "https://drive.google.com/open?id=gdrive-file-12345")
        self.assertEqual(self.asset.source_scripts_asset_id, "cloud://gdrive/Megha_Barsenge_GDrive_Script.docx")
        self.assertEqual(self.asset.source_scripts_status, "U")

    def test_register_url_media_asset(self):
        payload = {
            "file_type": "media",
            "source": "url",
            "metadata": {
                "url": "https://www.youtube.com/watch?v=abcdefgh"
            }
        }

        url = f"/api/v1/core/job_asset/{self.asset.id}/register-asset/"
        response = self.client.post(url, payload, format="json")

        self.assertEqual(response.status_code, 201)
        self.asset.refresh_from_db()

        self.assertEqual(self.asset.source_media_file, "YouTube Video Reference")
        self.assertEqual(self.asset.source_media_link, "https://www.youtube.com/watch?v=abcdefgh")
        self.assertEqual(self.asset.source_media_asset_id, "cloud://url/YouTube Video Reference")

    def test_global_assets_register_endpoint(self):
        payload = {
            "source": "gdrive",
            "metadata": {
                "fileId": "123",
                "name": "test.mp4"
            }
        }

        # Test base global URL
        url = "/api/v1/assets/register/"
        response = self.client.post(url, payload, format="json")
        self.assertEqual(response.status_code, 201)
        self.assertTrue(response.data["success"])
        self.assertEqual(response.data["source"], "gdrive")

        # Test core prefix global URL
        url_core = "/api/v1/core/assets/register/"
        response_core = self.client.post(url_core, payload, format="json")
        self.assertEqual(response_core.status_code, 201)
        self.assertTrue(response_core.data["success"])
        self.assertEqual(response_core.data["source"], "gdrive")

