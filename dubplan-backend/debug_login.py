import os
import django
import logging

logging.basicConfig(level=logging.INFO)

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "dubplan.settings")
django.setup()

from django.conf import settings
# Let's force security settings like prod
settings.SESSION_COOKIE_SECURE = True
settings.SESSION_COOKIE_SAMESITE = "None"
settings.CSRF_COOKIE_SECURE = True
settings.CSRF_COOKIE_SAMESITE = "None"

from django.test import Client
client = Client()
print("\nSimulating POST request with Prod Settings...")
response = client.post("/api/v1/account/login/", {"email": "admin@dubplan.local"}, SECURE=True)

print("\n--- Response Status ---")
print(response.status_code)

print("\n--- Response Headers ---")
for k, v in response.items():
    print(f"{k}: {v}")

print("\n--- Response Cookies ---")
print(response.cookies)
