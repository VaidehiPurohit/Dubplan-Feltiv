from rest_framework import permissions
from rest_framework.exceptions import PermissionDenied
from account.permissions import _get_role_code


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

        role_code = _get_role_code(user)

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
            if not obj_entity:
                # Walk the relationships to resolve entity dynamically
                class_name = obj.__class__.__name__
                try:
                    if class_name == "ProjectHeader":
                        obj_entity = obj.entity
                    elif class_name == "JobHeader":
                        obj_entity = obj.project.entity
                    elif class_name == "JobDetail":
                        obj_entity = obj.project.entity
                    elif class_name == "JobAsset":
                        obj_entity = obj.project.entity
                    elif class_name == "ProjectAssignment":
                        obj_entity = obj.project.entity
                    elif class_name == "Series":
                        obj_entity = obj.project.entity if obj.project else None
                    elif class_name == "SeriesDubLanguage":
                        obj_entity = obj.series.project.entity if (obj.series and obj.series.project) else None
                    elif class_name == "Season":
                        obj_entity = obj.series.project.entity if (obj.series and obj.series.project) else None
                    elif class_name == "Episode":
                        obj_entity = obj.series.project.entity if (obj.series and obj.series.project) else None
                    elif class_name == "JobEpisodeMap":
                        obj_entity = obj.job.project.entity if (obj.job and obj.job.project) else None
                    elif class_name == "LanguageMasterCharacter":
                        obj_entity = obj.series_dub_language.series.project.entity if (obj.series_dub_language and obj.series_dub_language.series and obj.series_dub_language.series.project) else None
                    elif class_name == "SeriesMasterCharacter":
                        obj_entity = obj.series.project.entity if (obj.series and obj.series.project) else None
                    elif class_name == "SeriesMasterCharacterLink":
                        obj_entity = obj.series_master_character.series.project.entity if (obj.series_master_character and obj.series_master_character.series and obj.series_master_character.series.project) else None
                    elif class_name == "Character":
                        obj_entity = obj.job_asset.project.entity if (obj.job_asset and obj.job_asset.project) else None
                    elif class_name == "Dialogue":
                        obj_entity = obj.character.job_asset.project.entity if (obj.character and obj.character.job_asset and obj.character.job_asset.project) else None
                    elif class_name == "DialogueTranslationVersion":
                        obj_entity = obj.dialogue.character.job_asset.project.entity if (obj.dialogue and obj.dialogue.character and obj.dialogue.character.job_asset and obj.dialogue.character.job_asset.project) else None
                    elif class_name == "LanguageCharacterActorHistory":
                        obj_entity = obj.actor.entity if obj.actor else None
                    elif class_name == "ActorPreviousWork":
                        obj_entity = obj.actor.entity if obj.actor else None
                    elif class_name == "JobCasting":
                        obj_entity = obj.job.project.entity if (obj.job and obj.job.project) else None
                    elif class_name == "StudioRoom":
                        obj_entity = obj.studio.entity if obj.studio else None
                    elif class_name == "RoomAvailability":
                        obj_entity = obj.room.studio.entity if (obj.room and obj.room.studio) else None
                    elif class_name == "StudioBooking":
                        obj_entity = obj.job.project.entity if (obj.job and obj.job.project) else None
                    elif class_name == "RecordingSession":
                        obj_entity = obj.job.project.entity if (obj.job and obj.job.project) else None
                    elif class_name == "SessionParticipant":
                        obj_entity = obj.session.job.project.entity if (obj.session and obj.session.job and obj.session.job.project) else None
                    elif class_name == "SessionFeedback":
                        obj_entity = obj.session.job.project.entity if (obj.session and obj.session.job and obj.session.job.project) else None
                    elif class_name == "EstimationLog":
                        obj_entity = obj.job.project.entity if (obj.job and obj.job.project) else None
                except AttributeError:
                    obj_entity = None

            if not obj_entity or obj_entity != user.entity:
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
