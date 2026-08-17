from django.db import migrations

def populate_admin_manager_roles(apps, schema_editor):
    RoleType = apps.get_model('internal', 'RoleType')
    roles_to_add = [
        ("admin", "Admin", "System Admin with full privileges"),
        ("manager", "Manager", "Manager with local operations privileges"),
        ("user", "User", "Standard system user with basic privileges"),
    ]

    for code, name, description in roles_to_add:
        RoleType.objects.get_or_create(
            code=code,
            defaults={"name": name, "description": description, "status": 1}
        )

class Migration(migrations.Migration):

    dependencies = [
        ('internal', '0003_populate_master_languages'),
    ]

    operations = [
        migrations.RunPython(populate_admin_manager_roles),
    ]
