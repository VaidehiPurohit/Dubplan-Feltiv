import os
import django
import requests

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "dubplan.settings")
django.setup()

from django.contrib.auth import get_user_model
from account.models import UserRoleMap

User = get_user_model()
admin_user = User.objects.get(email="admin@dubplan.local")

# We will use requests to hit the running server on http://localhost:8000
session = requests.Session()

# 1. Login as admin@dubplan.local
print("--- 1. LOGIN REQUEST ---")
login_resp = session.post("http://localhost:8000/api/v1/account/login/", json={"email": "admin@dubplan.local"})
print("Login status:", login_resp.status_code)
print("Login response:", login_resp.json())

# Fetch CSRF token from login response or cookies
csrf_token = session.cookies.get("csrftoken")
headers = {
    "X-CSRFToken": csrf_token,
    "Referer": "http://localhost:8000"
}

# 2. PATCH role to manager
print("\n--- 2. PATCH ROLE TO MANAGER REQUEST ---")
patch_resp = session.patch(
    f"http://localhost:8000/api/v1/account/user/{admin_user.id}/",
    json={
        "email": "admin@dubplan.local",
        "first_name": "Feltiv",
        "last_name": "Admin",
        "entity_id": str(admin_user.entity.id) if admin_user.entity else "",
        "role_code": "manager"
    },
    headers=headers
)
print("PATCH status:", patch_resp.status_code)
print("PATCH response:", patch_resp.json() if patch_resp.status_code == 200 else patch_resp.text)

# 3. GET /account/me
print("\n--- 3. GET /me/ REQUEST ---")
me_resp = session.get("http://localhost:8000/api/v1/account/me/")
print("GET /me/ status:", me_resp.status_code)
print("GET /me/ response:", me_resp.json())

# 4. Cleanup: PATCH role back to admin so database is clean
print("\n--- 4. CLEANUP: PATCH ROLE BACK TO ADMIN ---")
# Since we are currently 'manager' on the session, we need to bypass view permissions to restore the role.
# We can do this directly in Django ORM to avoid 403 Forbidden!
from internal.models import RoleType
admin_role = RoleType.objects.get(code="admin")
role_map = UserRoleMap.objects.get(user=admin_user)
role_map.role_type = admin_role
role_map.save()
print("ORM Cleanup: Role restored to admin in DB.")

# Verify role restored in GET /me/
me_cleanup_resp = session.get("http://localhost:8000/api/v1/account/me/")
print("GET /me/ after ORM restoration:", me_cleanup_resp.json()["role_map"]["role_type"]["code"])
