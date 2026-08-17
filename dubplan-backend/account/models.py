from django.contrib.auth.models import AbstractBaseUser, PermissionsMixin, BaseUserManager
from django.db import models

from internal.models import CustomTimeStampedModel, EntityType, RoleType


# --- account app -------------------------------------------------------------
# Mirrors the SHAPE of Panther's account.EntityMaster / User / AzureToken /
# UserRoleMap models — but with NO auth logic wired up: no Azure AD B2C
# integration, no login/session views, no permission enforcement. This is
# schema-only provisioning so that building the real auth layer later means
# writing the login/token/permission-check code against an already-correct
# model shape, not another migration. See the plan doc's "Explicit, tracked
# deviations from Panther" table and the memory note on this initiative.
#
# Deliberately omitted (out of scope for "auth provisioning" specifically —
# add only if/when actually needed):
#   - EntityMaster: composition, pan, company_sector, company_size, logo
#     (India-specific company-registration/compliance fields, not auth-related)
#   - User: department/qualification_tag/language_tag/expertise_tag FKs
#     (HR/staffing metadata FKs to Panther models — DepartmentMaster, Tag —
#     that this project doesn't otherwise need)
#   - The full RBAC apparatus (ProjectRoleType, AppModule, ModulePermission,
#     UserRolePermissionMap, ProjectRolePermissionMap) — RoleType/UserRoleMap
#     below cover system-wide role assignment; project-scoped roles are
#     JobUserMap's concern, deferred to plan doc Phase 6.

class EntityMaster(CustomTimeStampedModel):
    STATUS_CHOICES = (
        ("draft", "Draft"),
        ("invited", "Invited"),
        ("active", "Active"),
        ("inactive", "Inactive"),
        ("blocked", "Blocked"),
        ("deleted", "Deleted"),
    )

    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="draft")
    code = models.CharField(max_length=25, unique=True)
    group = models.CharField(max_length=100, null=True, blank=True)
    name = models.CharField(max_length=200)
    alias_name = models.CharField(max_length=200, null=True, blank=True)
    identification_num = models.CharField(max_length=100, null=True, blank=True)
    email = models.EmailField(null=True, blank=True)
    mobile_number = models.CharField(max_length=20, null=True, blank=True)
    contact_number = models.CharField(max_length=20, null=True, blank=True)
    company_type = models.CharField(max_length=50, null=True, blank=True)
    entity_type = models.ForeignKey(
        EntityType, on_delete=models.SET_NULL, null=True, blank=True, related_name="entities"
    )
    sub_entity_type = models.ForeignKey(
        EntityType, on_delete=models.SET_NULL, null=True, blank=True, related_name="sub_type_entities"
    )
    commencement_date = models.DateField(null=True, blank=True)
    admin = models.ForeignKey(
        "account.User", on_delete=models.SET_NULL, null=True, blank=True, related_name="administered_entities"
    )
    state = models.CharField(max_length=100, null=True, blank=True)
    city = models.CharField(max_length=100, null=True, blank=True)
    country = models.CharField(max_length=100, null=True, blank=True)
    archive_days = models.PositiveIntegerField(default=60)

    class Meta:
        verbose_name = "Entity"

    def __str__(self):
        return f"{self.code} - {self.name}"


class UserManager(BaseUserManager):
    use_in_migrations = True

    def _create_user(self, email, password, **extra_fields):
        if not email:
            raise ValueError("Users must have an email address")
        email = self.normalize_email(email)
        user = self.model(email=email, **extra_fields)
        user.set_password(password)
        user.save(using=self._db)
        return user

    def create_user(self, email, password=None, **extra_fields):
        extra_fields.setdefault("is_staff", False)
        extra_fields.setdefault("is_superuser", False)
        return self._create_user(email, password, **extra_fields)

    def create_superuser(self, email, password=None, **extra_fields):
        extra_fields.setdefault("is_staff", True)
        extra_fields.setdefault("is_superuser", True)
        extra_fields.setdefault("is_active", True)
        return self._create_user(email, password, **extra_fields)


class User(CustomTimeStampedModel, AbstractBaseUser, PermissionsMixin):
    STATUS_CHOICES = (
        ("applied", "Applied"),
        ("active", "Active"),
        ("suspended", "Suspended"),
    )
    GENDER_CHOICES = (
        ("male", "Male"),
        ("female", "Female"),
        ("other", "Other"),
    )

    email = models.EmailField(unique=True)
    first_name = models.CharField(max_length=100, null=True, blank=True)
    last_name = models.CharField(max_length=100, null=True, blank=True)
    profile_pic = models.URLField(null=True, blank=True)
    mobile_number = models.CharField(max_length=20, null=True, blank=True)
    nick_name = models.CharField(max_length=100, null=True, blank=True)
    dob = models.DateField(null=True, blank=True)
    gender = models.CharField(max_length=10, choices=GENDER_CHOICES, null=True, blank=True)
    identification_number = models.CharField(max_length=100, null=True, blank=True)
    entity = models.ForeignKey(
        EntityMaster, on_delete=models.CASCADE, related_name="users", null=True, blank=True
    )
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="applied")
    # Azure AD B2C object id — populated once the real auth backend looks up
    # tokens against Azure, per Panther's AzureADB2CBackend. Unused for now.
    oid = models.CharField(max_length=100, null=True, blank=True, unique=True)

    is_staff = models.BooleanField(default=False)
    is_admin = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)

    objects = UserManager()

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = []

    def __str__(self):
        return self.email


class AzureToken(CustomTimeStampedModel):
    """
    Opaque-token record Panther's AzureADB2CBackend looks up per-request
    (DB hit, not JWT-decoded) — schema-only for now, nothing issues or
    validates these tokens yet.
    """

    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name="azure_token")
    access_token = models.TextField(null=True, blank=True)
    refresh_token = models.TextField(null=True, blank=True)
    expire_at = models.DateTimeField(null=True, blank=True)
    is_blocked = models.BooleanField(default=False)

    def __str__(self):
        return f"AzureToken<{self.user_id}>"


class UserRoleMap(CustomTimeStampedModel):
    """
    A user's single system-wide role within an entity (mirrors Panther's
    account.UserRoleMap). Distinct from JobUserMap, which is per-project/job
    team membership — deferred to plan doc Phase 6.
    """

    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name="role_map")
    entity = models.ForeignKey(EntityMaster, on_delete=models.CASCADE, related_name="user_role_maps")
    entity_type = models.ForeignKey(
        EntityType, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    role_type = models.ForeignKey(
        RoleType, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )

    def __str__(self):
        return f"{self.user} -> {self.role_type}"
