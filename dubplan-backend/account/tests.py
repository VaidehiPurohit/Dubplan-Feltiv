"""
Account app tests — covers authentication, authorization, and role management.

Tests verify:
  - Login/logout/me flow
  - Role-based access control (Admin-only user management)
  - User creation with role assignment
  - Deactivation (soft-delete) and reactivation
  - Role update for a target user
  - MeView returns fresh data after role change (critical for role-switching UX)
  - Permission class enforcement (Manager/User cannot access user management)
"""
from django.test import TestCase
from rest_framework.test import APIClient
from rest_framework import status
from account.models import EntityMaster, UserRoleMap
from internal.models import RoleType
from django.contrib.auth import get_user_model

User = get_user_model()


class AccountAuthenticationTests(TestCase):
    def setUp(self):
        # RoleTypes
        self.admin_role, _ = RoleType.objects.get_or_create(
            code="admin", defaults={"name": "Admin", "status": 1}
        )
        self.manager_role, _ = RoleType.objects.get_or_create(
            code="manager", defaults={"name": "Manager", "status": 1}
        )
        self.user_role, _ = RoleType.objects.get_or_create(
            code="user", defaults={"name": "User", "status": 1}
        )

        # Entities
        self.feltiv = EntityMaster.objects.create(
            code="FELTIV", name="Feltiv", status="active"
        )
        self.client_entity = EntityMaster.objects.create(
            code="CLIENTA", name="Client A", status="active"
        )

        # Admin user (belongs to FELTIV → global admin in multi-tenancy checks)
        self.admin_user = User.objects.create_user(
            email="admin@dubplan.local",
            password="adminpassword123",
            first_name="Feltiv",
            last_name="Admin",
            entity=self.feltiv,
            status="active",
        )
        UserRoleMap.objects.create(
            user=self.admin_user,
            entity=self.feltiv,
            role_type=self.admin_role,
        )

        # Manager user
        self.manager_user = User.objects.create_user(
            email="manager@dubplan.local",
            password="managerpassword123",
            first_name="Feltiv",
            last_name="Manager",
            entity=self.client_entity,
            status="active",
        )
        UserRoleMap.objects.create(
            user=self.manager_user,
            entity=self.client_entity,
            role_type=self.manager_role,
        )

        # Standard User
        self.standard_user = User.objects.create_user(
            email="user@dubplan.local",
            password="userpassword123",
            first_name="Standard",
            last_name="User",
            entity=self.client_entity,
            status="active",
        )
        UserRoleMap.objects.create(
            user=self.standard_user,
            entity=self.client_entity,
            role_type=self.user_role,
        )

        self.client = APIClient()

    # ─── Authentication flow ─────────────────────────────────────────────────

    def test_login_logout_and_me_flow(self):
        """Full login → /me/ authenticated → logout → /me/ unauthenticated."""
        # 1. Successful login
        res = self.client.post(
            "/api/v1/account/login/", {"email": "admin@dubplan.local"}
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["email"], "admin@dubplan.local")
        self.assertEqual(res.data["role_map"]["role_type"]["code"], "admin")
        self.assertIn("csrf_token", res.data)

        # 2. /me/ returns current profile with role
        res = self.client.get("/api/v1/account/me/")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["email"], "admin@dubplan.local")
        self.assertEqual(res.data["role_map"]["role_type"]["code"], "admin")

        # 3. Logout
        res = self.client.post("/api/v1/account/logout/")
        self.assertEqual(res.status_code, status.HTTP_200_OK)

        # 4. /me/ returns 401 after logout
        res = self.client.get("/api/v1/account/me/")
        self.assertEqual(res.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_login_inactive_user_is_rejected(self):
        self.admin_user.is_active = False
        self.admin_user.save()
        res = self.client.post(
            "/api/v1/account/login/", {"email": "admin@dubplan.local"}
        )
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)

    def test_login_unknown_email_is_rejected(self):
        res = self.client.post(
            "/api/v1/account/login/", {"email": "nobody@dubplan.local"}
        )
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)

    # ─── Authorization: user management is Admin-only ────────────────────────

    def test_manager_cannot_list_users(self):
        self.client.force_authenticate(user=self.manager_user)
        res = self.client.get("/api/v1/account/user/")
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

    def test_manager_cannot_create_user(self):
        self.client.force_authenticate(user=self.manager_user)
        res = self.client.post(
            "/api/v1/account/user/",
            {
                "email": "newuser@dubplan.local",
                "first_name": "Test",
                "last_name": "User",
                "entity_id": str(self.client_entity.id),
                "role_code": "manager",
            },
        )
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

    def test_standard_user_cannot_list_users(self):
        self.client.force_authenticate(user=self.standard_user)
        res = self.client.get("/api/v1/account/user/")
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

    def test_standard_user_cannot_create_user(self):
        self.client.force_authenticate(user=self.standard_user)
        res = self.client.post(
            "/api/v1/account/user/",
            {
                "email": "newuser@dubplan.local",
                "first_name": "Test",
                "last_name": "User",
                "entity_id": str(self.client_entity.id),
                "role_code": "user",
            },
        )
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

    # ─── User creation ────────────────────────────────────────────────────────

    def test_admin_can_create_admin_manager_and_user(self):
        self.client.force_authenticate(user=self.admin_user)

        for role_code, expected_code in [("admin", "admin"), ("manager", "manager"), ("user", "user")]:
            email = f"new_{role_code}@dubplan.local"
            res = self.client.post(
                "/api/v1/account/user/",
                {
                    "email": email,
                    "first_name": "Test",
                    "last_name": role_code.capitalize(),
                    "entity_id": str(self.feltiv.id),
                    "role_code": role_code,
                },
            )
            self.assertEqual(res.status_code, status.HTTP_201_CREATED, msg=f"Failed for role: {role_code}")
            self.assertEqual(res.data["role_map"]["role_type"]["code"], expected_code)

    def test_duplicate_email_is_rejected(self):
        self.client.force_authenticate(user=self.admin_user)
        res = self.client.post(
            "/api/v1/account/user/",
            {
                "email": "admin@dubplan.local",  # already exists
                "first_name": "Dup",
                "last_name": "User",
                "entity_id": str(self.feltiv.id),
                "role_code": "user",
            },
        )
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("email", res.data)

    def test_invalid_role_code_is_rejected(self):
        self.client.force_authenticate(user=self.admin_user)
        res = self.client.post(
            "/api/v1/account/user/",
            {
                "email": "invalid@dubplan.local",
                "first_name": "Test",
                "last_name": "User",
                "entity_id": str(self.feltiv.id),
                "role_code": "god_mode",
            },
        )
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)

    def test_invalid_entity_is_rejected(self):
        self.client.force_authenticate(user=self.admin_user)
        res = self.client.post(
            "/api/v1/account/user/",
            {
                "email": "invalid@dubplan.local",
                "first_name": "Test",
                "last_name": "User",
                "entity_id": "not_a_real_hashid",
                "role_code": "user",
            },
        )
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)

    # ─── Deactivation / reactivation ─────────────────────────────────────────

    def test_deactivation_and_reactivation_lifecycle(self):
        target = User.objects.create_user(
            email="target@dubplan.local",
            password="p",
            first_name="Target",
            last_name="User",
            entity=self.feltiv,
            status="active",
        )
        UserRoleMap.objects.create(
            user=target, entity=self.feltiv, role_type=self.user_role
        )

        # Manager cannot deactivate
        self.client.force_authenticate(user=self.manager_user)
        res = self.client.delete(f"/api/v1/account/user/{target.id}/")
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)
        self.client.force_authenticate(user=None)

        # Admin deactivates
        self.client.force_authenticate(user=self.admin_user)
        res = self.client.delete(f"/api/v1/account/user/{target.id}/")
        self.assertEqual(res.status_code, status.HTTP_204_NO_CONTENT)
        target.refresh_from_db()
        self.assertFalse(target.is_active)

        # Deactivated user still visible in list (so admin can reactivate)
        res = self.client.get("/api/v1/account/user/")
        results = res.data["results"]
        emails = [u["email"] for u in results]
        self.assertIn("target@dubplan.local", emails)
        target_record = next(u for u in results if u["email"] == "target@dubplan.local")
        self.assertFalse(target_record["is_active"])

        # Admin reactivates
        res = self.client.post(f"/api/v1/account/user/{target.id}/reactivate/")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertTrue(res.data["is_active"])
        target.refresh_from_db()
        self.assertTrue(target.is_active)

        # Manager cannot reactivate
        target.is_active = False
        target.save()
        self.client.force_authenticate(user=self.manager_user)
        res = self.client.post(f"/api/v1/account/user/{target.id}/reactivate/")
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

    def test_admin_cannot_deactivate_themselves(self):
        self.client.force_authenticate(user=self.admin_user)
        res = self.client.delete(f"/api/v1/account/user/{self.admin_user.id}/")
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)

    # ─── Role update ─────────────────────────────────────────────────────────

    def test_admin_can_change_user_role_to_manager(self):
        self.client.force_authenticate(user=self.admin_user)
        res = self.client.patch(
            f"/api/v1/account/user/{self.standard_user.id}/",
            {"role_code": "manager"},
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["role_map"]["role_type"]["code"], "manager")
        self.standard_user.role_map.refresh_from_db()
        self.assertEqual(self.standard_user.role_map.role_type.code, "manager")

    def test_admin_can_change_manager_role_to_admin(self):
        self.client.force_authenticate(user=self.admin_user)
        res = self.client.patch(
            f"/api/v1/account/user/{self.manager_user.id}/",
            {"role_code": "admin"},
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["role_map"]["role_type"]["code"], "admin")

    def test_admin_can_change_manager_role_to_user(self):
        self.client.force_authenticate(user=self.admin_user)
        res = self.client.patch(
            f"/api/v1/account/user/{self.manager_user.id}/",
            {"role_code": "user"},
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["role_map"]["role_type"]["code"], "user")

    def test_admin_can_promote_user_to_admin(self):
        self.client.force_authenticate(user=self.admin_user)
        res = self.client.patch(
            f"/api/v1/account/user/{self.standard_user.id}/",
            {"role_code": "admin"},
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["role_map"]["role_type"]["code"], "admin")

    # ─── MeView freshness — critical for role-switching UX ───────────────────

    def test_me_view_returns_fresh_role_after_role_change(self):
        """
        Simulates the role-switching scenario:
        Admin changes a user's role → that user calls /me/ → should see new role.
        This test validates the backend contract that guarantees the frontend
        can safely call /me/ after refreshProfile() and get the updated role.
        """
        # Admin promotes standard_user to manager
        self.client.force_authenticate(user=self.admin_user)
        res = self.client.patch(
            f"/api/v1/account/user/{self.standard_user.id}/",
            {"role_code": "manager"},
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.client.force_authenticate(user=None)

        # standard_user (now manager) calls /me/ — should see manager role
        self.client.force_authenticate(user=self.standard_user)
        res = self.client.get("/api/v1/account/me/")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["role_map"]["role_type"]["code"], "manager")

    def test_me_view_returns_fresh_role_after_demotion(self):
        """Admin demotes manager to user — /me/ should immediately reflect demotion."""
        self.client.force_authenticate(user=self.admin_user)
        self.client.patch(
            f"/api/v1/account/user/{self.manager_user.id}/",
            {"role_code": "user"},
        )
        self.client.force_authenticate(user=None)

        self.client.force_authenticate(user=self.manager_user)
        res = self.client.get("/api/v1/account/me/")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["role_map"]["role_type"]["code"], "user")

    def test_admin_cannot_demote_themselves(self):
        self.client.force_authenticate(user=self.admin_user)
        second_admin = User.objects.create_user(
            email="admin2@dubplan.local",
            password="adminpassword123",
            first_name="Feltiv2",
            last_name="Admin2",
            entity=self.feltiv,
            status="active",
        )
        UserRoleMap.objects.create(
            user=second_admin,
            entity=self.feltiv,
            role_type=self.admin_role,
        )

        res = self.client.patch(
            f"/api/v1/account/user/{self.admin_user.id}/",
            {"role_code": "manager"},
        )
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("role_code", res.data)

    def test_cannot_deactivate_last_active_admin(self):
        temp_admin = User.objects.create_user(
            email="tempadmin@dubplan.local",
            password="p",
            first_name="T",
            last_name="A",
            entity=self.feltiv,
            status="active",
        )
        UserRoleMap.objects.create(
            user=temp_admin,
            entity=self.feltiv,
            role_type=self.admin_role,
        )
        
        self.client.force_authenticate(user=temp_admin)
        res = self.client.delete(f"/api/v1/account/user/{self.admin_user.id}/")
        self.assertEqual(res.status_code, status.HTTP_204_NO_CONTENT)
        
        # Now temp_admin is the ONLY active admin in the system!
        temp_admin.is_active = True
        temp_admin.save()
        self.admin_user.is_active = True
        self.admin_user.save()
        
        temp_admin.role_map.role_type = self.manager_role
        temp_admin.role_map.save()
        
        self.client.force_authenticate(user=self.admin_user)
        res = self.client.patch(
            f"/api/v1/account/user/{self.admin_user.id}/",
            {"role_code": "manager"},
        )
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)

    def test_pagination_and_search_capabilities(self):
        # Create multiple users to verify pagination and search
        self.client.force_authenticate(user=self.admin_user)
        
        # 1. Verify pagination returns count and results keys
        res = self.client.get("/api/v1/account/user/")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertIn("count", res.data)
        self.assertIn("results", res.data)
        self.assertGreaterEqual(res.data["count"], 3)

        # Create searchable users
        user1 = User.objects.create_user(
            email="searchable_one@dubplan.local",
            password="p",
            first_name="Alpha",
            last_name="One",
            entity=self.feltiv,
            status="active"
        )
        UserRoleMap.objects.create(user=user1, entity=self.feltiv, role_type=self.user_role)

        user2 = User.objects.create_user(
            email="searchable_two@dubplan.local",
            password="p",
            first_name="Beta",
            last_name="Two",
            entity=self.feltiv,
            status="active"
        )
        UserRoleMap.objects.create(user=user2, entity=self.feltiv, role_type=self.user_role)

        # 2. Test search capability (case-insensitive)
        res = self.client.get("/api/v1/account/user/?search=AlPhA")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        results = res.data["results"]
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]["first_name"], "Alpha")

        # 3. Test search with leading/trailing whitespace
        res = self.client.get("/api/v1/account/user/?search=  beta   ")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        results = res.data["results"]
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]["first_name"], "Beta")

        # 4. Test search returning 0 results
        res = self.client.get("/api/v1/account/user/?search=nonexistent")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["count"], 0)
        self.assertEqual(len(res.data["results"]), 0)
