/**
 * AuthContext — the single, canonical source of truth for authentication
 * and capabilities in DubPlan.
 *
 * Design contract:
 *  - ONE capabilities object derived from user.role_map.role_type.code
 *  - No component may calculate permissions independently — every check
 *    must consume `useAuth()`.
 *  - Role changes (including changes to the currently-logged-in user) are
 *    reflected immediately via `refreshProfile()`, which re-fetches /me/
 *    from the backend and updates state — no browser refresh required.
 *  - `isLoading` is only `true` during the initial session check (app
 *    mount) and during login/logout. `refreshProfile` uses a separate
 *    `isRefreshing` flag so the UI does not flash a full spinner during
 *    role updates.
 */
import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  ReactNode,
} from 'react';
import apiInstance, { fetchCSRFToken, clearCsrfToken } from '@utils/api';
import { message } from 'antd';
import { useQueryClient } from 'react-query';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface RoleType {
  id: string;
  code: string;
  name: string;
  description: string | null;
}

export interface UserRoleMap {
  id: string;
  entity: string;
  role_type: RoleType;
}

export interface UserProfile {
  id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  profile_pic: string | null;
  mobile_number: string | null;
  nick_name: string | null;
  entity: string | null;
  entity_name: string | null;
  entity_code: string | null;
  status: string;
  is_active: boolean;
  role_map: UserRoleMap | null;
  is_superuser: boolean;
  csrf_token?: string;
}

/**
 * Centralised capability flags.  Every piece of UI that needs a permission
 * check must consume one of these — never compute role logic inline.
 */
export interface Capabilities {
  // User management — Admin only
  canViewUsers: boolean;
  canManageUsers: boolean;
  canManageRoles: boolean;
  // Production management — Admin + Manager
  canManageProjects: boolean;
  canEditProjects: boolean;
  canDeleteProjects: boolean;
  canManageCasting: boolean;
  canManageSchedule: boolean;
  canManageStudios: boolean;
  canManageActors: boolean;
  // General access — all roles
  canUseReview: boolean;
  canEditDialogue: boolean;
  canDeleteDialogue: boolean;
  canViewAnalytics: boolean;
  // Standard User read-only access
  canViewDashboard: boolean;
  canViewScript: boolean;
  canViewCharacters: boolean;
  canViewCasting: boolean;
  canViewSchedule: boolean;
  canViewFinancial: boolean;
}

interface AuthContextType extends Capabilities {
  user: UserProfile | null;
  /** True only during the initial session check and login/logout transitions. */
  isLoading: boolean;
  /** True while a background profile refresh is in progress (role change, etc.). */
  isRefreshing: boolean;
  isAdmin: boolean;
  isManager: boolean;
  isUser: boolean;
  login: (email: string) => Promise<void>;
  logout: () => Promise<void>;
  /**
   * Re-fetches /account/me/ and updates AuthContext state.
   * Call this after an admin changes a user's role to propagate the change
   * immediately without a browser refresh.
   */
  refreshProfile: () => Promise<void>;
}

// ─── Context ──────────────────────────────────────────────────────────────────

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// ─── Capability calculator — pure function, easy to test ──────────────────────

function computeCapabilities(
  isAdmin: boolean,
  isManager: boolean,
  isUser: boolean,
): Capabilities {
  return {
    // Admin-only
    canViewUsers: isAdmin,
    canManageUsers: isAdmin,
    canManageRoles: isAdmin,
    // Admin + Manager
    canManageProjects: isAdmin || isManager,
    canEditProjects: isAdmin || isManager,
    canDeleteProjects: isAdmin || isManager,
    canManageCasting: isAdmin || isManager,
    canManageSchedule: isAdmin || isManager,
    canManageStudios: isAdmin || isManager,
    canManageActors: isAdmin || isManager,
    // All roles can view and use Review
    canUseReview: isAdmin || isManager || isUser,
    // Only Admin + Manager can edit/delete dialogues
    canEditDialogue: isAdmin || isManager,
    canDeleteDialogue: isAdmin || isManager,
    canViewAnalytics: isAdmin || isManager || isUser,
    // Standard User read-only operational access
    canViewDashboard: isAdmin || isManager || isUser,
    canViewScript: isAdmin || isManager || isUser,
    canViewCharacters: isAdmin || isManager || isUser,
    canViewCasting: isAdmin || isManager || isUser,
    canViewSchedule: isAdmin || isManager || isUser,
    // Only Admins and Managers can see financial information
    canViewFinancial: isAdmin || isManager,
  };
}

// ─── Provider ─────────────────────────────────────────────────────────────────

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const applyProfile = useCallback((profile: UserProfile) => {
    setUser(profile);
  }, []);

  // Initial session check — runs once on mount.
  useEffect(() => {
    let cancelled = false;

    const checkSession = async () => {
      console.log('[AuthContext Debug] Starting checkSession initialization...', new Date().toISOString());
      try {
        console.log('[AuthContext Debug] Step 1: Awaiting fetchCSRFToken()...');
        const csrfToken = await fetchCSRFToken();
        console.log('[AuthContext Debug] Step 1 Complete: fetchCSRFToken() returned:', csrfToken);

        console.log('[AuthContext Debug] Step 2: Awaiting GET account/me/ profile request...');
        const profile = await apiInstance.get<any, UserProfile>('account/me/');
        console.log('[AuthContext Debug] Step 2 Complete: GET account/me/ resolved with profile:', profile);
        
        if (!cancelled) {
          applyProfile(profile);
          console.log('[AuthContext Debug] Session check complete. Profile applied.');
        }
      } catch (err) {
        console.error('[AuthContext Debug] Session check failed with error:', err);
        if (!cancelled) setUser(null);
      } finally {
        if (!cancelled) {
          setIsLoading(false);
          console.log('[AuthContext Debug] setIsLoading(false) called. Transitioning to app render.');
        }
      }
    };

    checkSession();
    return () => { cancelled = true; };
  }, [applyProfile]);

  // ─── Actions ──────────────────────────────────────────────────────────────

  const login = useCallback(async (email: string) => {
    setIsLoading(true);
    try {
      const profile = await apiInstance.post<any, UserProfile>('account/login/', { email });
      queryClient.clear();
      applyProfile(profile);
      message.success('Signed in successfully.');
    } catch (err: any) {
      const errorMsg =
        err?.response?.data?.detail ?? err?.message ?? 'Sign in failed. Please try again.';
      message.error(errorMsg);
      throw err;
    } finally {
      setIsLoading(false);
    }
  }, [queryClient, applyProfile]);

  const logout = useCallback(async () => {
    setIsLoading(true);
    try {
      await apiInstance.post('account/logout/');
    } catch {
      // Swallow — we log out client-side regardless.
    } finally {
      clearCsrfToken();
      queryClient.clear();
      setUser(null);
      setIsLoading(false);
      message.success('Signed out successfully.');
    }
  }, [queryClient]);

  /**
   * Refresh the current user's profile from the server.
   *
   * Uses `isRefreshing` (not `isLoading`) so the entire AppShell does not
   * unmount while the fetch is in-flight — only components that explicitly
   * check `isRefreshing` will show a loader.
   *
   * After this resolves, React will re-render every component that consumes
   * `useAuth()` with the new capabilities — no manual refresh needed.
   */
  const refreshProfile = useCallback(async () => {
    setIsRefreshing(true);
    try {
      const profile = await apiInstance.get<any, UserProfile>('account/me/');
      // Clear React Query cache so any role-gated queries re-run with fresh
      // permissions after the role switch.
      queryClient.clear();
      applyProfile(profile);
    } catch {
      // If the session expired during the refresh, sign out gracefully.
      setUser(null);
    } finally {
      setIsRefreshing(false);
    }
  }, [queryClient, applyProfile]);

  // ─── Derived state (never stale — recomputed on every user change) ────────

  const roleCode = user?.role_map?.role_type?.code?.toLowerCase() ?? null;
  const isAdmin   = roleCode === 'admin';
  const isManager = roleCode === 'manager';
  const isUser    = roleCode === 'user';

  // useMemo ensures capabilities object reference changes only when role changes,
  // preventing unnecessary child re-renders.
  const capabilities = useMemo(
    () => computeCapabilities(isAdmin, isManager, isUser),
    [isAdmin, isManager, isUser],
  );

  const contextValue = useMemo<AuthContextType>(
    () => ({
      user,
      isLoading,
      isRefreshing,
      isAdmin,
      isManager,
      isUser,
      login,
      logout,
      refreshProfile,
      ...capabilities,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [user, isLoading, isRefreshing, isAdmin, isManager, isUser, login, logout, refreshProfile, capabilities],
  );

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
};

// ─── Hook ─────────────────────────────────────────────────────────────────────

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
