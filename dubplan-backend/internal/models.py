from django.db import models
from django_extensions.db.models import TimeStampedModel, ActivatorModel
from hashid_field import HashidAutoField


# --- Base classes -----------------------------------------------------------
# Reimplemented verbatim from Panther's internal/models.py:1-33 so that
# swapping this local app for the real Panther app at merge time requires no
# changes to any model that inherits from these.

class HashIDModel(models.Model):
    id = HashidAutoField(primary_key=True)

    class Meta:
        abstract = True

    @property
    def get_id(self):
        return str(self.id)


class CustomTimeStampedModel(HashIDModel, TimeStampedModel):
    created_by = models.ForeignKey(
        "account.User", on_delete=models.DO_NOTHING, null=True, blank=True, related_name="+"
    )
    modified_by = models.ForeignKey(
        "account.User", on_delete=models.DO_NOTHING, null=True, blank=True, related_name="+"
    )

    class Meta:
        abstract = True


class CustomTimeStampedActivatorModel(HashIDModel, TimeStampedModel, ActivatorModel):
    created_by = models.ForeignKey(
        "account.User", on_delete=models.DO_NOTHING, null=True, blank=True, related_name="+"
    )
    modified_by = models.ForeignKey(
        "account.User", on_delete=models.DO_NOTHING, null=True, blank=True, related_name="+"
    )

    class Meta:
        abstract = True


# --- Reference / master data --------------------------------------------------
# Field shapes mirror Panther's internal/models.py. New rows (not new fields)
# are added via fixtures for the "DB" (Dubbing) product group.

class Language(HashIDModel, ActivatorModel):
    LANG_TYPE_CHOICES = (
        ("ttt", "Text to Text"),
        ("stt", "Speech to Text"),
        ("tts", "Text to Speech"),
    )

    language = models.CharField(max_length=100)
    lang_code = models.CharField(max_length=10, unique=True)
    lang_type = models.CharField(max_length=10, choices=LANG_TYPE_CHOICES, null=True, blank=True)
    text = models.CharField(max_length=100, null=True, blank=True)

    class Meta:
        ordering = ["language"]

    def __str__(self):
        return f"{self.language} ({self.lang_code})"


class FileFormat(CustomTimeStampedActivatorModel):
    TYPE_CHOICES = (
        ("audio", "Audio"),
        ("image", "Image"),
        ("office", "Office"),
        ("text", "Text"),
        ("video", "Video"),
    )

    type = models.CharField(max_length=20, choices=TYPE_CHOICES)
    code = models.CharField(max_length=20, unique=True)
    name = models.CharField(max_length=100)
    extension = models.CharField(max_length=10)
    is_deliverable = models.BooleanField(default=False)

    def __str__(self):
        return f"{self.name} (.{self.extension})"


class ProductGroup(CustomTimeStampedActivatorModel):
    code = models.CharField(max_length=2, unique=True)
    name = models.CharField(max_length=100)
    description = models.TextField(null=True, blank=True)
    order_index = models.PositiveIntegerField(unique=True, null=True, blank=True)

    def __str__(self):
        return f"{self.code} - {self.name}"


class ProductMaster(CustomTimeStampedActivatorModel):
    PRODUCT_TYPE_CHOICES = (
        ("primary", "Primary"),
        ("qc", "QC"),
    )

    product_group = models.ForeignKey(ProductGroup, on_delete=models.CASCADE, related_name="products")
    name = models.CharField(max_length=150)
    remark = models.TextField(null=True, blank=True)
    product_type = models.CharField(max_length=20, choices=PRODUCT_TYPE_CHOICES, default="primary")
    productmaster_code = models.CharField(max_length=40, unique=True)
    product_sequence = models.PositiveIntegerField(null=True, blank=True)

    def __str__(self):
        return self.productmaster_code


class ModelMaster(CustomTimeStampedActivatorModel):
    name = models.CharField(max_length=100, unique=True)
    code = models.CharField(max_length=40, unique=True)
    provider = models.CharField(max_length=100, null=True, blank=True)
    product_groups = models.ManyToManyField(ProductGroup, blank=True, related_name="models")

    def __str__(self):
        return self.code


class AssetUploadType(CustomTimeStampedActivatorModel):
    type = models.CharField(max_length=100)
    slug = models.SlugField(max_length=100, unique=True)

    def __str__(self):
        return self.type


class EntityType(CustomTimeStampedActivatorModel):
    """
    Tenant/entity classification (mirrors Panther's internal.EntityType) —
    e.g. "OC" (Feltiv's own operating company, bypasses tenant scoping
    everywhere in Panther), "Client", "Vendor". Not enforced anywhere yet
    (no auth/tenancy this pass) — exists so account.EntityMaster.entity_type
    already has the right shape when auth lands.
    """

    code = models.CharField(max_length=10, unique=True)
    display_name = models.CharField(max_length=100)
    description = models.TextField(null=True, blank=True)

    def __str__(self):
        return f"{self.code} - {self.display_name}"


class RoleType(CustomTimeStampedActivatorModel):
    """
    System-wide role a user can hold within an entity (mirrors Panther's
    internal.RoleType — distinct from the per-project ProjectRoleType /
    JobUserMap role, which is deferred further, see plan doc Phase 6).
    """

    code = models.CharField(max_length=20, unique=True)
    name = models.CharField(max_length=100)
    description = models.TextField(null=True, blank=True)

    def __str__(self):
        return self.name


class JobFlowHeader(CustomTimeStampedActivatorModel):
    flow_type = models.CharField(max_length=50)
    asset_type = models.CharField(max_length=50, null=True, blank=True)
    stage_code = models.CharField(max_length=10, unique=True)
    stage_description = models.CharField(max_length=200)
    product_group = models.ForeignKey(
        ProductGroup, on_delete=models.CASCADE, related_name="flow_stages", null=True, blank=True
    )
    order_in_flow = models.PositiveIntegerField(default=0)
    is_blocking = models.BooleanField(default=False)

    class Meta:
        ordering = ["product_group", "order_in_flow"]

    def __str__(self):
        return f"{self.stage_code} - {self.stage_description}"
