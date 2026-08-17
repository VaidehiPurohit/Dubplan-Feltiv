from django.core.management.base import BaseCommand

from internal.models import (
    ProductGroup,
    ProductMaster,
    Language,
    FileFormat,
    AssetUploadType,
    JobFlowHeader,
)

# JobFlowHeader stage codes for the dubbing pre-production pipeline.
# Follows Panther's U/F/C/P/Q letter scheme (Upload / Format-prep /
# Conversion / Processing / QC). See plan doc Section "JobFlowHeader stage
# codes" for rationale.
STAGE_CODES = [
    ("U001", "Upload", "script", "Script file uploaded", 1, True),
    ("U002", "Upload", "media", "Reference audio/video uploaded (optional)", 2, False),
    ("F001", "Format Prep", "script", "Script text extracted/normalized", 3, True),
    ("F002", "Format Prep", "script", "Script format validated (encoding, structure)", 4, True),
    ("C001", "Conversion", "script", "AI parse triggered (sent to python_parser)", 5, True),
    ("C002", "Conversion", "script", "AI parse completed (characters/dialogues extracted)", 6, True),
    ("C003", "Conversion", "script", "Character continuity matched against series master registry", 7, False),
    ("P001", "Processing", "casting", "Casting assignment completed for all characters", 8, True),
    ("P002", "Processing", "scheduling", "Studio/room scheduling completed", 9, True),
    ("Q001", "QC", "script", "Internal script/casting QC review", 10, False),
    ("Q002", "QC", "script", "Client/stakeholder sign-off", 11, False),
    ("P003", "Processing", "handoff", "Ready for recording handoff (VO product group)", 12, False),
]

LANGUAGES = [
    ("English", "en", "ttt"),
    ("Hindi", "hi", "ttt"),
    ("Tamil", "ta", "ttt"),
    ("Telugu", "te", "ttt"),
    ("Malayalam", "ml", "ttt"),
]

FILE_FORMATS = [
    ("text", "DOCX", "docx", False),
    ("text", "PDF", "pdf", False),
    ("text", "TXT", "txt", False),
    ("office", "XLSX", "xlsx", False),
    ("office", "CSV", "csv", False),
    ("audio", "MP3", "mp3", True),
    ("audio", "WAV", "wav", True),
    ("video", "MP4", "mp4", True),
]


class Command(BaseCommand):
    help = "Seed reference/master data for the DB (Dubbing) product group."

    def handle(self, *args, **options):
        product_group, created = ProductGroup.objects.get_or_create(
            code="DB", defaults={"name": "Dubbing", "description": "Pre-dubbing localisation workflow"}
        )
        self.stdout.write(self.style.SUCCESS(f"ProductGroup DB {'created' if created else 'already exists'}"))

        product, created = ProductMaster.objects.get_or_create(
            productmaster_code="DB-PP",
            defaults={
                "product_group": product_group,
                "name": "Dubbing Pre-Production",
                "product_type": "primary",
            },
        )
        self.stdout.write(self.style.SUCCESS(f"ProductMaster DB-PP {'created' if created else 'already exists'}"))

        for language, lang_code, lang_type in LANGUAGES:
            _, created = Language.objects.get_or_create(
                lang_code=lang_code, defaults={"language": language, "lang_type": lang_type}
            )
            if created:
                self.stdout.write(f"  Language {language} seeded")

        for file_type, name, extension, is_deliverable in FILE_FORMATS:
            _, created = FileFormat.objects.get_or_create(
                code=extension.upper(),
                defaults={
                    "type": file_type,
                    "name": name,
                    "extension": extension,
                    "is_deliverable": is_deliverable,
                },
            )
            if created:
                self.stdout.write(f"  FileFormat {name} seeded")

        for slug, label in (("script", "Script"), ("media", "Reference Media")):
            _, created = AssetUploadType.objects.get_or_create(slug=slug, defaults={"type": label})
            if created:
                self.stdout.write(f"  AssetUploadType {label} seeded")

        for stage_code, flow_type, asset_type, description, order, is_blocking in STAGE_CODES:
            _, created = JobFlowHeader.objects.get_or_create(
                stage_code=stage_code,
                defaults={
                    "flow_type": flow_type,
                    "asset_type": asset_type,
                    "stage_description": description,
                    "product_group": product_group,
                    "order_in_flow": order,
                    "is_blocking": is_blocking,
                },
            )
            if created:
                self.stdout.write(f"  JobFlowHeader {stage_code} seeded")

        self.stdout.write(self.style.SUCCESS("Seed complete."))
