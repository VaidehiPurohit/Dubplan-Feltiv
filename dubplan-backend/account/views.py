from rest_framework import viewsets, status, permissions, filters
from rest_framework.pagination import PageNumberPagination
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.decorators import action
from django.contrib.auth import login, logout
from django.utils.crypto import get_random_string
from rest_framework.authentication import SessionAuthentication
from django.middleware.csrf import get_token
from django.conf import settings

def _set_csrf_cookie(response, request, token):
    response.set_cookie(
        settings.CSRF_COOKIE_NAME,
        token,
        max_age=settings.CSRF_COOKIE_AGE,
        domain=settings.CSRF_COOKIE_DOMAIN,
        path=settings.CSRF_COOKIE_PATH,
        secure=settings.CSRF_COOKIE_SECURE,
        httponly=settings.CSRF_COOKIE_HTTPONLY,
        samesite=settings.CSRF_COOKIE_SAMESITE,
    )

class CSRFExemptSessionAuthentication(SessionAuthentication):
    def enforce_csrf(self, request):
        return  # Bypass CSRF check on logout to ensure sessions can always be terminated safely.

from .models import EntityMaster, User, UserRoleMap
from internal.models import RoleType
from .serializers import (
    EntityMasterSerializer,
    UserProfileSerializer,
    UserCreateSerializer,
)
from .permissions import IsAdminUser, _is_global_admin


class EntityMasterViewSet(viewsets.ReadOnlyModelViewSet):
    """
    Read-only entity listing.  Used by the frontend to populate
    organisation/tenant dropdowns on the user-management page.
    """

    queryset = EntityMaster.objects.all()
    serializer_class = EntityMasterSerializer
    permission_classes = [permissions.IsAuthenticated]


class LoginView(APIView):
    """Passwordless (email-only) login — development flow."""

    permission_classes = [permissions.AllowAny]

    def post(self, request):
        import logging
        logger = logging.getLogger(__name__)

        email = request.data.get("email")
        logger.info(f"[LoginView Debug] POST called with email: {email}")
        if not email:
            return Response(
                {"detail": "Email address is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            user = User.objects.select_related(
                "entity",
                "role_map__role_type",
            ).get(email=email)
            logger.info(f"[LoginView Debug] Found user in database: {user.email} (ID: {user.id}, PK: {user.pk})")
        except User.DoesNotExist:
            logger.warning(f"[LoginView Debug] User with email {email} does not exist in database.")
            return Response(
                {"detail": "User with this email address does not exist."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if not user.is_active:
            logger.warning(f"[LoginView Debug] User {email} is inactive.")
            return Response(
                {"detail": "This account is inactive."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Before Login state
        logger.info(f"[LoginView Debug] Before login: request.user = {request.user}")
        logger.info(f"[LoginView Debug] Before login: request.user.is_authenticated = {request.user.is_authenticated if hasattr(request, 'user') else 'N/A'}")
        logger.info(f"[LoginView Debug] Before login: request.session.session_key = {request.session.session_key if hasattr(request, 'session') else 'N/A'}")

        user.backend = "django.contrib.auth.backends.ModelBackend"
        
        logger.info("[LoginView Debug] Calling django.contrib.auth.login(request, user)...")
        login(request, user)
        logger.info("[LoginView Debug] django.contrib.auth.login(request, user) completed.")

        # After Login state
        logger.info(f"[LoginView Debug] After login: request.user = {request.user}")
        logger.info(f"[LoginView Debug] After login: request.user.is_authenticated = {request.user.is_authenticated if hasattr(request, 'user') else 'N/A'}")
        logger.info(f"[LoginView Debug] After login: request.session.session_key = {request.session.session_key if hasattr(request, 'session') else 'N/A'}")
        logger.info(f"[LoginView Debug] After login: request.session.modified = {request.session.modified if hasattr(request, 'session') else 'N/A'}")
        logger.info(f"[LoginView Debug] After login: request.session.is_empty() = {request.session.is_empty() if hasattr(request, 'session') else 'N/A'}")

        # Let's save explicitly to check for DB errors and force Session ID generation
        try:
            logger.info("[LoginView Debug] Saving session explicitly...")
            request.session.save()
            logger.info(f"[LoginView Debug] Explicit session save completed. Key: {request.session.session_key}")
        except Exception as e:
            logger.error(f"[LoginView Debug] ERROR explicitly saving session: {str(e)}", exc_info=True)

        serializer = UserProfileSerializer(user, context={"request": request})
        data = serializer.data
        token = get_token(request)
        data["csrf_token"] = token
        response = Response(data)
        _set_csrf_cookie(response, request, token)

        # Print all cookies set on the response object itself
        logger.info(f"[LoginView Debug] Response cookies on response object: {list(response.cookies.keys())}")
        for cookie_name, cookie in response.cookies.items():
            logger.info(f"[LoginView Debug] Cookie {cookie_name}: value={cookie.value[:10]}... domain={cookie.get('domain')} secure={cookie.get('secure')} samesite={cookie.get('samesite')} httponly={cookie.get('httponly')}")

        return response


class LogoutView(APIView):
    """Session logout — clears the Django session."""

    authentication_classes = [CSRFExemptSessionAuthentication]
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        logout(request)
        return Response({"success": True})


class MeView(APIView):
    """
    Return the currently authenticated user's profile.
    Called by the frontend on every page load and after any role change to
    keep AuthContext fresh.  Always returns fresh data from the database
    (no caching) so that role changes made by an admin are immediately
    visible to the affected user on their next poll.
    """

    permission_classes = [permissions.AllowAny]

    def get(self, request):
        print("\n[MeView Debug] ME STEP 1: Request received inside MeView.get()", flush=True)
        if not request.user.is_authenticated:
            print("[MeView Debug] ME STEP 1a: User not authenticated", flush=True)
            return Response(
                {"detail": "Not authenticated."},
                status=status.HTTP_401_UNAUTHORIZED,
            )

        print("[MeView Debug] ME STEP 2: Re-fetching User from DB...", flush=True)
        # Re-fetch from DB with all relations to guarantee freshness.
        user = User.objects.select_related(
            "entity",
            "role_map__role_type",
        ).get(pk=request.user.pk)
        print(f"[MeView Debug] ME STEP 3: Re-fetch complete. User ID: {user.id}", flush=True)

        print("[MeView Debug] ME STEP 4: Serializing User Profile...", flush=True)
        serializer = UserProfileSerializer(user, context={"request": request})
        data = serializer.data
        print(f"[MeView Debug] ME STEP 5: Serialization complete. Data fields: {list(data.keys())}", flush=True)
        
        token = get_token(request)
        data["csrf_token"] = token
        response = Response(data)
        _set_csrf_cookie(response, request, token)
        print("[MeView Debug] ME STEP 6: Returning response from MeView.get()\n", flush=True)
        return response


class CSRFTokenView(APIView):
    """
    Generate and expose a CSRF token to the frontend.
    This endpoint is public (AllowAny) so the frontend can call it before login.
    """
    permission_classes = [permissions.AllowAny]

    def get(self, request):
        token = get_token(request)
        response = Response({"csrfToken": token})
        _set_csrf_cookie(response, request, token)
        return response


class StandardResultsSetPagination(PageNumberPagination):
    page_size = 10
    page_size_query_param = "page_size"
    max_page_size = 100


class UserManagementViewSet(viewsets.ModelViewSet):
    """
    CRUD + custom actions for system user management.
    All mutating operations are restricted to Admin users via IsAdminUser.
    List/retrieve are also Admin-only (Managers must not see the user list).
    """

    serializer_class = UserProfileSerializer
    permission_classes = [permissions.IsAuthenticated, IsAdminUser]
    pagination_class = StandardResultsSetPagination
    filter_backends = [filters.SearchFilter]
    search_fields = ["email", "first_name", "last_name"]

    def get_queryset(self):
        user = self.request.user
        # Multi-tenancy: every user list/search endpoint is strictly scoped to request.user.entity.
        if user.is_authenticated and user.entity:
            qs = User.objects.select_related(
                "entity", "role_map__role_type"
            ).prefetch_related("project_assignments").filter(entity=user.entity)
        else:
            qs = User.objects.none()

        role_code = self.request.query_params.get("role_code")
        if role_code:
            qs = qs.filter(role_map__role_type__code=role_code)

        is_active = self.request.query_params.get("is_active")
        if is_active:
            is_active_bool = is_active.lower() == "true"
            qs = qs.filter(is_active=is_active_bool)

        return qs.order_by("-created")

    def create(self, request, *args, **kwargs):
        """Invite / create a new user with an initial role assignment."""
        from django.db import transaction
        
        serializer = UserCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        try:
            entity = EntityMaster.objects.get(pk=data["entity_id"])
        except EntityMaster.DoesNotExist:
            raise ValidationError({"entity_id": "Entity not found."})

        # Entity-scoped admins can only invite into their own entity.
        if request.user.entity != entity:
            raise PermissionDenied(
                "You can only manage users within your own organisation."
            )

        try:
            role_type = RoleType.objects.get(code=data["role_code"])
        except RoleType.DoesNotExist:
            raise ValidationError({"role_code": "RoleType not found."})

        with transaction.atomic():
            new_user = User.objects.create_user(
                email=data["email"],
                password=get_random_string(length=16),
                first_name=data.get("first_name", ""),
                last_name=data.get("last_name", ""),
                entity=entity,
                status="active",
            )

            UserRoleMap.objects.create(
                user=new_user,
                entity=entity,
                entity_type=entity.entity_type,
                role_type=role_type,
            )

            project_ids = request.data.get("project_ids", [])
            if project_ids:
                from core.models import ProjectHeader, ProjectAssignment
                projects = ProjectHeader.objects.filter(pk__in=project_ids)
                assignments = [
                    ProjectAssignment(user=new_user, project=p)
                    for p in projects
                ]
                ProjectAssignment.objects.bulk_create(assignments)

        new_user.refresh_from_db()
        response_serializer = UserProfileSerializer(
            User.objects.select_related("entity", "role_map__role_type").get(pk=new_user.pk)
        )
        return Response(response_serializer.data, status=status.HTTP_201_CREATED)

    def update(self, request, *args, **kwargs):
        """
        Update a user's profile fields and/or their system role and project assignments.

        If `role_code` is present in the request body it is handled first
        (upserts the UserRoleMap) then the regular profile serializer runs
        for any other changed fields.  The response always returns the fully
        refreshed profile so the frontend can update AuthContext immediately.
        """
        from django.db import transaction
        partial = kwargs.pop("partial", False)
        instance = self.get_object()

        with transaction.atomic():
            new_role_code = request.data.get("role_code")
            if new_role_code:
                try:
                    role_type = RoleType.objects.get(code=new_role_code)
                except RoleType.DoesNotExist:
                    raise ValidationError({"role_code": "RoleType not found."})

                current_role_code = None
                if hasattr(instance, "role_map") and instance.role_map and instance.role_map.role_type:
                    current_role_code = instance.role_map.role_type.code

                if current_role_code == "admin" and new_role_code != "admin":
                    active_admins_count = User.objects.filter(is_active=True, role_map__role_type__code="admin").count()
                    if active_admins_count <= 1:
                        raise ValidationError({"role_code": "You cannot demote the last remaining Admin in the system."})

                if instance == request.user and current_role_code == "admin" and new_role_code != "admin":
                    raise ValidationError({"role_code": "You cannot demote or remove your own Admin role."})

                role_map, _ = UserRoleMap.objects.get_or_create(
                    user=instance,
                    defaults={
                        "entity": instance.entity,
                        "entity_type": (
                            instance.entity.entity_type
                            if instance.entity and hasattr(instance.entity, "entity_type")
                            else None
                        ),
                    },
                )
                role_map.role_type = role_type
                role_map.save(update_fields=["role_type", "modified"])

            if "project_ids" in request.data:
                from core.models import ProjectHeader, ProjectAssignment
                project_ids = request.data.get("project_ids", [])
                projects = ProjectHeader.objects.filter(pk__in=project_ids)
                
                # Delete old assignments
                ProjectAssignment.objects.filter(user=instance).delete()
                
                # Bulk create new ones
                assignments = [
                    ProjectAssignment(user=instance, project=p)
                    for p in projects
                ]
                ProjectAssignment.objects.bulk_create(assignments)

            serializer = self.get_serializer(instance, data=request.data, partial=partial)
            serializer.is_valid(raise_exception=True)
            self.perform_update(serializer)

        # Re-fetch with all relations so serializer returns fresh data.
        refreshed = User.objects.select_related(
            "entity", "role_map__role_type"
        ).get(pk=instance.pk)
        return Response(
            UserProfileSerializer(refreshed).data, status=status.HTTP_200_OK
        )

    def destroy(self, request, *args, **kwargs):
        """Soft-deactivate a user (sets is_active=False, preserves all data)."""
        user_to_deactivate = self.get_object()

        if user_to_deactivate == request.user:
            raise ValidationError({"detail": "You cannot deactivate your own account."})

        if request.user.entity != user_to_deactivate.entity:
            raise PermissionDenied(
                "You can only deactivate users within your own organisation."
            )

        role_code = None
        if hasattr(user_to_deactivate, "role_map") and user_to_deactivate.role_map and user_to_deactivate.role_map.role_type:
            role_code = user_to_deactivate.role_map.role_type.code

        if role_code == "admin":
            active_admins_count = User.objects.filter(is_active=True, role_map__role_type__code="admin").count()
            if active_admins_count <= 1:
                raise ValidationError({"detail": "You cannot deactivate the last remaining Admin in the system."})

        user_to_deactivate.is_active = False
        user_to_deactivate.save(update_fields=["is_active", "modified"])
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=["post"])
    def reactivate(self, request, pk=None):
        """Restore a previously deactivated user's access."""
        user_to_reactivate = self.get_object()

        if request.user.entity != user_to_reactivate.entity:
            raise PermissionDenied(
                "You can only reactivate users within your own organisation."
            )

        user_to_reactivate.is_active = True
        user_to_reactivate.save(update_fields=["is_active", "modified"])

        refreshed = User.objects.select_related(
            "entity", "role_map__role_type"
        ).get(pk=user_to_reactivate.pk)
        return Response(
            UserProfileSerializer(refreshed, context={"request": request}).data,
            status=status.HTTP_200_OK,
        )
