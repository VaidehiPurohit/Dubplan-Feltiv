from django.db import models

from internal.models import (
    CustomTimeStampedModel,
    ProductGroup,
    ProductMaster,
    ModelMaster,
    Language,
    FileFormat,
    AssetUploadType,
    JobFlowHeader,
)


# --- core app -----------------------------------------------------------------
# Mirrors Panther's core/models.py Project -> Job -> JobAsset hierarchy
# field-for-field. The ONLY intentional deviation is that `entity` is nullable
# here (Panther has it required) since real multi-tenancy is deferred to the
# merge phase — see the plan doc's deviations table.

class ProjectAbstractModel(CustomTimeStampedModel):
    name = models.CharField(max_length=100)
    code = models.CharField(max_length=40, unique=True)
    description = models.TextField(null=True, blank=True)
    entity = models.ForeignKey(
        "account.EntityMaster", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    manager = models.OneToOneField(
        "account.User", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )

    class Meta:
        abstract = True


class ProjectHeader(ProjectAbstractModel):
    PROJECT_STATUS_CHOICES = (
        ("created", "Created"),
        ("drafted", "Drafted"),
        ("in-progress", "In Progress"),
        ("failed", "Failed"),
        ("canceled", "Canceled"),
        ("completed", "Completed"),
        ("invoiced", "Invoiced"),
        ("closed", "Closed"),
        ("archived", "Archived"),
    )
    ARCHIVE_CHOICES = (("A", "Archived"), ("B", "Blank"), ("R", "Restored"))

    product_group = models.ForeignKey(ProductGroup, on_delete=models.CASCADE, related_name="projects")
    product = models.ForeignKey(
        ProductMaster, on_delete=models.SET_NULL, null=True, blank=True, related_name="projects"
    )
    project_status = models.CharField(max_length=20, choices=PROJECT_STATUS_CHOICES, default="created")
    po_no = models.CharField(max_length=100, null=True, blank=True)
    po_date = models.DateField(null=True, blank=True)
    po_attach_link = models.URLField(null=True, blank=True)
    process_data = models.JSONField(null=True, blank=True)
    is_archived = models.CharField(max_length=1, choices=ARCHIVE_CHOICES, default="B")
    archived_by = models.ForeignKey(
        "account.User", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )

    class Meta:
        indexes = [
            models.Index(fields=["entity", "created_by"]),
            models.Index(fields=["entity", "project_status"]),
            models.Index(fields=["product_group", "project_status"]),
            models.Index(fields=["name"]),
            models.Index(fields=["-created"]),
        ]

    def __str__(self):
        return f"{self.code} - {self.name}"


class JobHeader(ProjectAbstractModel):
    JOB_STATUS_CHOICES = (
        (0, "Created"),
        (1, "In-progress"),
        (2, "Canceled"),
        (3, "Completed"),
    )

    project = models.ForeignKey(ProjectHeader, on_delete=models.CASCADE, related_name="jobs")
    product = models.ForeignKey(
        ProductMaster, on_delete=models.SET_NULL, null=True, blank=True, related_name="jobs"
    )
    job_flow_stage = models.CharField(max_length=100, null=True, blank=True)
    job_status = models.PositiveSmallIntegerField(choices=JOB_STATUS_CHOICES, default=0)
    model_master = models.ForeignKey(
        ModelMaster, on_delete=models.SET_NULL, null=True, blank=True, related_name="jobs"
    )

    class Meta:
        indexes = [
            models.Index(fields=["project"]),
            models.Index(fields=["project", "job_status"]),
            models.Index(fields=["product"]),
        ]

    def __str__(self):
        return f"{self.code} - {self.name}"


class JobDetail(CustomTimeStampedModel):
    entity = models.ForeignKey(
        "account.EntityMaster", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    project = models.ForeignKey(ProjectHeader, on_delete=models.CASCADE, related_name="job_details")
    job = models.OneToOneField(JobHeader, on_delete=models.CASCADE, related_name="detail")
    title = models.CharField(max_length=200, null=True, blank=True)
    source_language = models.ForeignKey(
        Language, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    target_language = models.ForeignKey(
        Language, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    word = models.PositiveIntegerField(null=True, blank=True)
    process_data = models.JSONField(null=True, blank=True)
    source_file_format = models.ForeignKey(
        FileFormat, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    delivery_file_format = models.ForeignKey(
        FileFormat, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    start_date = models.DateTimeField(null=True, blank=True)
    est_end_date = models.DateTimeField(null=True, blank=True)
    actual_delivery_date = models.DateTimeField(null=True, blank=True)
    job_manager = models.ForeignKey(
        "account.User", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    operation_manager = models.ForeignKey(
        "account.User", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    contact_user = models.ManyToManyField("account.User", blank=True, related_name="+")
    extra_sources = models.JSONField(null=True, blank=True)
    extra_params = models.JSONField(null=True, blank=True)

    def __str__(self):
        return self.title or str(self.job_id)


class JobAsset(CustomTimeStampedModel):
    SOURCE_STATUS_CHOICES = (
        ("U", "Uploaded"),
        ("NU", "Not Uploaded"),
        ("NA", "Not Applicable"),
        ("DT", "Deleted"),
    )
    DELIVERY_STATUS_CHOICES = (
        ("P", "Pending"),
        ("IN", "In-progress"),
        ("C", "Completed"),
        ("D", "Delivered"),
        ("NA", "Not Applicable"),
        ("E", "Error"),
        ("DT", "Deleted"),
    )
    FILE_SOURCE_CHOICES = (
        ("aws", "AWS"),
        ("onedrive", "OneDrive"),
        ("local", "Local"),
        ("azure", "Azure"),
    )
    ARCHIVE_CHOICES = (("A", "Archived"), ("B", "Blank"), ("R", "Restored"))

    entity = models.ForeignKey(
        "account.EntityMaster", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    project = models.ForeignKey(ProjectHeader, on_delete=models.CASCADE, related_name="assets")
    job = models.ForeignKey(JobHeader, on_delete=models.CASCADE, related_name="assets")
    upload_type = models.ForeignKey(
        AssetUploadType, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    source_file_format = models.ForeignKey(
        FileFormat, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    delivery_file_format = models.ForeignKey(
        FileFormat, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    source_file_size = models.BigIntegerField(null=True, blank=True)
    job_type = models.CharField(max_length=50, null=True, blank=True)
    source_language = models.ForeignKey(
        Language, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    target_language = models.ForeignKey(
        Language, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )

    # *_asset_id holds the on-disk path relative to MEDIA_ROOT (this pass's
    # storage backend) — the storage-specific identifier the field name
    # always meant, just local-disk-shaped instead of a cloud object key.
    # *_link is the public URL (for the frontend); *_asset_id is what the
    # backend resolves to an actual filesystem path for python_parser.
    source_scripts_status = models.CharField(max_length=2, choices=SOURCE_STATUS_CHOICES, default="NU")
    source_scripts_file = models.CharField(max_length=500, null=True, blank=True)
    source_scripts_link = models.URLField(max_length=1000, null=True, blank=True)
    source_scripts_asset_id = models.CharField(max_length=300, null=True, blank=True)

    # Reference media (audio/video) — separate from the script text file.
    # Used for media-only transcription and as the Review page's video source.
    source_media_file = models.CharField(max_length=500, null=True, blank=True)
    source_media_link = models.URLField(max_length=1000, null=True, blank=True)
    source_media_asset_id = models.CharField(max_length=300, null=True, blank=True)

    delivery_scripts_status = models.CharField(max_length=2, choices=DELIVERY_STATUS_CHOICES, default="P")
    delivery_scripts_file = models.CharField(max_length=500, null=True, blank=True)
    delivery_scripts_link = models.URLField(max_length=1000, null=True, blank=True)
    delivery_scripts_asset_id = models.CharField(max_length=100, null=True, blank=True)

    errors = models.JSONField(null=True, blank=True)
    qa_change_log = models.JSONField(null=True, blank=True)
    azure_data = models.JSONField(null=True, blank=True)
    process_data = models.JSONField(null=True, blank=True)
    error_log = models.JSONField(null=True, blank=True)
    retry_policy = models.JSONField(null=True, blank=True)
    
    # AI Video character profiling background status field
    profiling_status = models.CharField(
        max_length=20,
        default="Pending",
        choices=(
            ("Pending", "Pending"),
            ("Running", "Running"),
            ("Completed", "Completed"),
            ("Failed", "Failed"),
        )
    )

    progress = models.PositiveSmallIntegerField(default=0)
    billed_data = models.FloatField(null=True, blank=True)
    usage_unit = models.FloatField(null=True, blank=True)
    file_source = models.CharField(max_length=20, choices=FILE_SOURCE_CHOICES, default="local")
    script_type = models.CharField(max_length=20, default="source")

    retry_count = models.PositiveSmallIntegerField(default=0)
    max_retries = models.PositiveSmallIntegerField(default=3)
    last_retry_at = models.DateTimeField(null=True, blank=True)

    current_stage = models.ForeignKey(
        JobFlowHeader, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    is_archived = models.CharField(max_length=1, choices=ARCHIVE_CHOICES, default="B")
    root_source_asset = models.ForeignKey(
        "self", on_delete=models.SET_NULL, null=True, blank=True, related_name="pipeline_descendants"
    )

    class Meta:
        indexes = [
            models.Index(fields=["project"]),
            models.Index(fields=["project", "delivery_scripts_status"]),
            models.Index(fields=["project", "progress"]),
            models.Index(fields=["project", "source_language"]),
            models.Index(fields=["project", "target_language"]),
            models.Index(fields=["job"]),
            models.Index(fields=["-created"]),
        ]

    def __str__(self):
        return f"JobAsset<{self.id}> ({self.job_id})"

    # DB-specific stage order (see plan doc Section 4: JobFlowHeader stage
    # codes). Mirrors Panther's JobAsset.get_progress / STAGE_ORDER pattern.
    STAGE_ORDER_DB = [
        "U001", "U002",
        "F001", "F002",
        "C001", "C002", "C003",
        "P001", "P002",
        "Q001", "Q002",
        "P003",
    ]

    @property
    def get_progress(self):
        stage_order = self.STAGE_ORDER_DB
        completed = set(
            self.flow_statuses.filter(status="completed").values_list("flow__stage_code", flat=True)
        )
        if not stage_order:
            return 0
        done = sum(1 for code in stage_order if code in completed)
        return int(done / len(stage_order) * 100)


class JobFlowStatus(CustomTimeStampedModel):
    STATUS_CHOICES = (
        ("initiated", "Initiated"),
        ("in-progress", "In Progress"),
        ("completed", "Completed"),
        ("failed", "Failed"),
        ("skipped", "Skipped"),
    )

    entity = models.ForeignKey(
        "account.EntityMaster", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    project = models.ForeignKey(ProjectHeader, on_delete=models.CASCADE, related_name="flow_statuses")
    job = models.ForeignKey(JobHeader, on_delete=models.CASCADE, related_name="flow_statuses")
    flow = models.ForeignKey(JobFlowHeader, on_delete=models.CASCADE, related_name="statuses")
    asset = models.ForeignKey(JobAsset, on_delete=models.CASCADE, related_name="flow_statuses")
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="initiated")
    start_date = models.DateTimeField(null=True, blank=True)
    end_date = models.DateTimeField(null=True, blank=True)
    remarks = models.TextField(null=True, blank=True)
    performed_by = models.ForeignKey(
        "account.User", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    metadata = models.JSONField(null=True, blank=True)

    class Meta:
        verbose_name_plural = "Job flow statuses"
        indexes = [
            models.Index(fields=["project", "asset", "flow"]),
            models.Index(fields=["asset", "flow"]),
            models.Index(fields=["flow", "status"]),
        ]

    def __str__(self):
        return f"{self.job_id} / {self.flow.stage_code} / {self.status}"


class JobAssignment(CustomTimeStampedModel):
    user = models.ForeignKey("account.User", on_delete=models.CASCADE, related_name="job_assignments")
    job = models.ForeignKey(JobHeader, on_delete=models.CASCADE, related_name="user_assignments")

    class Meta:
        unique_together = ("user", "job")
        indexes = [
            models.Index(fields=["user", "job"]),
        ]

    def __str__(self):
        return f"{self.user} -> {self.job}"


class ProjectAssignment(CustomTimeStampedModel):
    user = models.ForeignKey("account.User", on_delete=models.CASCADE, related_name="project_assignments")
    project = models.ForeignKey(ProjectHeader, on_delete=models.CASCADE, related_name="user_assignments")

    class Meta:
        unique_together = ("user", "project")
        indexes = [
            models.Index(fields=["user", "project"]),
        ]

    def __str__(self):
        return f"{self.user} -> {self.project}"
