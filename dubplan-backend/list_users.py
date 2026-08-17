import os
import django

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "dubplan.settings")
django.setup()

from django.contrib.auth import get_user_model
from account.models import UserRoleMap

User = get_user_model()
for u in User.objects.all():
    role_code = u.role_map.role_type.code if hasattr(u, "role_map") and u.role_map and u.role_map.role_type else "None"
    print(f"ID: {u.id} | Email: {u.email} | Active: {u.is_active} | Role: {role_code}")
