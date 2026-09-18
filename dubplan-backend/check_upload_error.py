import os
import django
from django.core.files.uploadedfile import SimpleUploadedFile

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "dubplan.settings")
django.setup()

from rest_framework.test import APIClient
from django.contrib.auth import get_user_model
from core.models import JobAsset
from account.models import EntityMaster, UserRoleMap
from internal.models import RoleType

User = get_user_model()
client = APIClient()

# Get or create an admin user
user = User.objects.filter(email="admin_uploader@dubplan.local").first()
if not user:
    entity, _ = EntityMaster.objects.get_or_create(code="FELTIV", defaults={"name": "Feltiv", "status": "active"})
    role, _ = RoleType.objects.get_or_create(code="admin", defaults={"name": "Admin", "status": 1})
    user = User.objects.create_user(
        email="admin_uploader@dubplan.local",
        password="password123",
        entity=entity,
        status="active"
    )
    UserRoleMap.objects.create(user=user, entity=entity, role_type=role)

client.force_authenticate(user=user)

# Get some existing JobAsset
asset = JobAsset.objects.first()
if not asset:
    print("No JobAsset found in DB to test upload.")
else:
    print(f"Testing upload on JobAsset ID: {asset.id}")
    
    # Scenario 1: POST multipart without file_type
    print("\n--- SCENARIO 1: POST without file_type ---")
    fp = SimpleUploadedFile("test_file.mp4", b"dummy_data", content_type="video/mp4")
    response = client.post(f"/api/v1/core/job_asset/{asset.id}/upload/", {"file": fp}, format="multipart")
    print("Status code:", response.status_code)
    print("Response data:", response.data)
    
    # Scenario 2: POST multipart with file_type='media' and .mp4 file
    print("\n--- SCENARIO 2: POST with file_type='media' and .mp4 ---")
    fp = SimpleUploadedFile("test_file.mp4", b"dummy_data", content_type="video/mp4")
    response = client.post(f"/api/v1/core/job_asset/{asset.id}/upload/", {"file_type": "media", "file": fp}, format="multipart")
    print("Status code:", response.status_code)
    print("Response data:", response.data)

    # Scenario 3: POST multipart with file_type='script' and .pdf file
    print("\n--- SCENARIO 3: POST with file_type='script' and .pdf ---")
    fp = SimpleUploadedFile("test_file.pdf", b"dummy_data", content_type="application/pdf")
    response = client.post(f"/api/v1/core/job_asset/{asset.id}/upload/", {"file_type": "script", "file": fp}, format="multipart")
    print("Status code:", response.status_code)
    print("Response data:", response.data)

    # Scenario 4: POST with missing 'file' key
    print("\n--- SCENARIO 4: POST with missing 'file' ---")
    response = client.post(f"/api/v1/core/job_asset/{asset.id}/upload/", {"file_type": "media"}, format="multipart")
    print("Status code:", response.status_code)
    print("Response data:", response.data)
