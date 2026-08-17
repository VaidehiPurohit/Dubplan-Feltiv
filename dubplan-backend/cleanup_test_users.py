import os
import django

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "dubplan.settings")
django.setup()

from django.contrib.auth import get_user_model

emails_to_delete = [
    "debug_test_1@dubplan.local",
    "test_unique_user_2@dubplan.local",
    "test_unique_user_3@dubplan.local",
    "new_unique_test_user@dubplan.local",
]

User = get_user_model()

print("--- BEFORE CLEANUP ---")
for u in User.objects.all():
    print(f"User: {u.email} (ID: {u.id})")

print("\nStarting cleanup...")
for email in emails_to_delete:
    try:
        user = User.objects.get(email__iexact=email)
        print(f"Found user to delete: {user.email}")
        user.delete()
        print(f"Successfully deleted {email}")
    except User.DoesNotExist:
        print(f"User {email} does not exist (already cleaned or never created).")

print("\n--- AFTER CLEANUP ---")
for u in User.objects.all():
    print(f"User: {u.email} (ID: {u.id})")
