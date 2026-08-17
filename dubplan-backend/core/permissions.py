from rest_framework import permissions
from rest_framework.exceptions import PermissionDenied


class HasProjectPermission(permissions.BasePermission):
    """
    Rigorously enforces:
    - Admin: Full CRUD across all entities (scoped by tenant isolation).
    - Manager: Full CRUD for Projects, Script, Characters, Casting, Schedule, Studios, Actors, Review.
      No User or Role management.
    - User: Can only read assigned Projects/Jobs, and can edit/record dialogues. Cannot delete anything.
    """

    def has_permission(self, request, view):
        user = request.user
        if not user.is_authenticated:
            return False

        # Superuser always allowed
        if user.is_superuser:
            return True

        # Fetch current user's role mapping
        try:
            role_code = user.role_map.role_type.code
        except AttributeError:
            role_code = None

        if not role_code:
            return False

        # If user is a standard User role:
        if role_code == "user":
            # Users can only perform Read (GET, HEAD, OPTIONS)
            # OR write actions for Dialogue editing/recording
            if request.method in permissions.SAFE_METHODS:
                return True

            # DialogueViewSet has specific actions that standard users are allowed to do (e.g. edit/record)
            if view.__class__.__name__ == "DialogueViewSet":
                if request.method in ["POST", "PATCH", "PUT"]:
                    return True

            return False

        # Admin and Manager have full CRUD
        return role_code in ["admin", "manager"]

    def has_object_permission(self, request, view, obj):
        user = request.user
        if not user.is_authenticated:
            return False

        if user.is_superuser:
            return True

        # Resolve entity / tenant isolation
        # Ensure the object belongs to the user's entity (unless global operating admin)
        is_global_admin = user.entity and user.entity.code == "FELTIV"
        if not is_global_admin:
            # Check if obj has an entity field and it matches
            obj_entity = getattr(obj, "entity", None)
            if obj_entity and obj_entity != user.entity:
                return False

        # Fetch role
        try:
            role_code = user.role_map.role_type.code
        except AttributeError:
            role_code = None

        if role_code == "user":
            # For standard user role, they can only view objects if assigned to the related Project!
            class_name = obj.__class__.__name__
            from core.models import ProjectAssignment
            if class_name == "ProjectHeader":
                return ProjectAssignment.objects.filter(user=user, project=obj).exists()
            elif class_name == "JobHeader":
                return ProjectAssignment.objects.filter(user=user, project=obj.project).exists()
            elif class_name == "JobDetail":
                return ProjectAssignment.objects.filter(user=user, project=obj.project).exists()
            elif class_name == "JobAsset":
                return ProjectAssignment.objects.filter(user=user, project=obj.project).exists()
            elif class_name == "JobEpisodeMap":
                return ProjectAssignment.objects.filter(user=user, project=obj.job.project).exists()
            elif class_name == "Series":
                return ProjectAssignment.objects.filter(user=user, project=obj.project).exists()
            elif class_name == "SeriesDubLanguage":
                return ProjectAssignment.objects.filter(user=user, project=obj.series.project).exists()
            elif class_name == "Season":
                return ProjectAssignment.objects.filter(user=user, project=obj.series.project).exists()
            elif class_name == "Episode":
                return ProjectAssignment.objects.filter(user=user, project=obj.series.project).exists()
            elif class_name == "Character":
                return ProjectAssignment.objects.filter(user=user, project=obj.job_asset.project).exists()
            elif class_name == "LanguageMasterCharacter":
                return ProjectAssignment.objects.filter(user=user, project=obj.series_dub_language.series.project).exists()
            elif class_name == "SeriesMasterCharacter":
                return ProjectAssignment.objects.filter(user=user, project=obj.series.project).exists()
            elif class_name == "SeriesMasterCharacterLink":
                return ProjectAssignment.objects.filter(user=user, project=obj.series_master_character.series.project).exists()
            elif class_name == "Dialogue":
                # Users cannot DELETE dialogue lines
                if request.method == "DELETE":
                    return False
                return ProjectAssignment.objects.filter(user=user, project=obj.character.job_asset.project).exists()
            elif class_name == "RecordingSession":
                return ProjectAssignment.objects.filter(user=user, project=obj.job.project).exists()
            elif class_name == "SessionParticipant":
                return ProjectAssignment.objects.filter(user=user, project=obj.session.job.project).exists()
            elif class_name == "SessionFeedback":
                return ProjectAssignment.objects.filter(user=user, project=obj.session.job.project).exists()
            elif class_name == "EstimationLog":
                return ProjectAssignment.objects.filter(user=user, project=obj.job.project).exists()
            elif class_name == "StudioBooking":
                return ProjectAssignment.objects.filter(user=user, project=obj.job.project).exists()
            elif class_name in ["Actor", "Studio", "StudioRoom", "RoomAvailability"]:
                # Shared resources are read-only for standard users
                return request.method in permissions.SAFE_METHODS

            # Safe methods default fallback
            return request.method in permissions.SAFE_METHODS

        return True
