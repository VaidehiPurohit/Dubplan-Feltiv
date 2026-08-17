from django.db import migrations

def populate_master_languages(apps, schema_editor):
    Language = apps.get_model('internal', 'Language')
    languages_to_add = [
        # Major Indian Languages
        ("Hindi", "hi"),
        ("Bengali", "bn"),
        ("Marathi", "mr"),
        ("Telugu", "te"),
        ("Tamil", "ta"),
        ("Gujarati", "gu"),
        ("Urdu", "ur"),
        ("Kannada", "kn"),
        ("Odia", "or"),
        ("Malayalam", "ml"),
        ("Punjabi", "pa"),
        ("Assamese", "as"),
        ("Maithili", "mai"),
        ("Santali", "sat"),
        ("Kashmiri", "ks"),
        ("Nepali", "ne"),
        ("Konkani", "kok"),
        ("Sindhi", "sd"),
        ("Dogri", "doi"),
        ("Manipuri", "mni"),
        ("Bodo", "brx"),
        ("Sanskrit", "sa"),
        # Major International Languages
        ("English", "en"),
        ("Spanish", "es"),
        ("French", "fr"),
        ("German", "de"),
        ("Chinese", "zh"),
        ("Japanese", "ja"),
        ("Korean", "ko"),
        ("Portuguese", "pt"),
        ("Russian", "ru"),
        ("Arabic", "ar"),
        ("Italian", "it"),
        ("Turkish", "tr"),
        ("Dutch", "nl"),
        ("Polish", "pl"),
        ("Vietnamese", "vi"),
        ("Thai", "th"),
        ("Swedish", "sv"),
        ("Indonesian", "id"),
    ]

    for name, code in languages_to_add:
        Language.objects.get_or_create(
            lang_code=code,
            defaults={"language": name, "status": 1}
        )

class Migration(migrations.Migration):

    dependencies = [
        ('internal', '0002_roletype_entitytype'),
    ]

    operations = [
        migrations.RunPython(populate_master_languages),
    ]
