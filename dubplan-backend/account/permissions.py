"""
Centralized DRF permission classes for the DubPlan account app.

Previously, every ViewSet method duplicated the same
    try: role_code = user.role_map.role_type.code
    except AttributeError: role_code = None
    if role_code != "admin" and not user.is_superuser: raise PermissionDenied(...)
pattern. This module is the single source of truth for role checks on the backend.

Usage:
    from account.permissions import IsAdminUser, IsManagerOrAdmin

    class MyViewSet(viewsets.ModelViewSet):
        permission_classes = [IsAdminUser]
"""

from rest_framework.permissions import BasePermission


def _get_role_code(user) -> str | None:
    """Return the user's system-wide role code, or None if none is set."""
    try:
        code = user.role_map.role_type.code
    except AttributeError:
        return None
    return code.strip().lower() if code else None


def _is_global_admin(user) -> bool:
    """True for Django superusers or users belonging to the FELTIV operating company entity."""
    return bool(
        user.is_superuser
        or (user.entity and user.entity.code == "FELTIV")
    )


class IsAdminUser(BasePermission):
    """
    Grants access only to users whose system role is 'admin', plus Django superusers.
    Used for all user-management endpoints (create, update, deactivate, reactivate).
    """

    message = "Only Admin users can perform this action."

    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False
        return _get_role_code(request.user) == "admin" or request.user.is_superuser


class IsManagerOrAdmin(BasePermission):
    """
    Grants access to users with role 'admin' or 'manager', plus Django superusers.
    Used for production management endpoints.
    """

    message = "Only Admin or Manager users can perform this action."

    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False
        code = _get_role_code(request.user)
        return code in ("admin", "manager") or request.user.is_superuser


class IsAuthenticatedUser(BasePermission):
    """
    Grants access to any authenticated user regardless of role.
    Used for review, dialogue editing, and other general-access endpoints.
    """

    message = "You must be logged in to perform this action."

    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated)
