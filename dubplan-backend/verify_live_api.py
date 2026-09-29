import os
import django

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "dubplan.settings")
django.setup()

from account.models import User
from core.models import JobHeader, JobAsset
from dubbing.models import JobEpisodeMap
from rest_framework.test import APIClient

user = User.objects.filter(entity__code='FELTIV').first()
jem = JobEpisodeMap.objects.filter(job__project__entity__code='FELTIV').first()
job = jem.job
asset = JobAsset.objects.filter(job=job).first()

client = APIClient()
client.force_authenticate(user=user)

urls = [
    f"/api/v1/core/dubbing_project/{jem.id}/dashboard/",
    f"/api/v1/dubbing/character/?job_asset={asset.id}",
    f"/api/v1/dubbing/job-casting/?job={job.id}",
    f"/api/v1/dubbing/job-casting/auto-suggest/?job={job.id}",
    f"/api/v1/dubbing/job-casting/reuse-status/?job={job.id}",
    f"/api/v1/core/job/{job.id}/cost-summary/",
]

print(f"Testing with User: {user.email}, Job: {job.id}, Asset: {asset.id}, JobEpisodeMap: {jem.id}")

for url in urls:
    response = client.get(url)
    print(f"GET {url} -> Status: {response.status_code}")
    if response.status_code >= 400:
        print(f"   Response Content: {response.content}")
