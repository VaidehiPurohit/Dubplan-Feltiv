/**
 * AppShell — top-level layout component.
 *
 * Authorization contract:
 *  - Route guard logic lives HERE (and only here) for top-level routes.
 *  - All capability checks consume `useAuth()` — no local role logic.
 *  - When capabilities change (e.g. an admin changes the current user's
 *    role), the sidebar and route guard update in the same render cycle
 *    as the AuthContext update — no stale closures, no manual refresh.
 */
import {
  Layout as AntdLayout,
  Menu,
  Typography,
  Button,
  Spin,
  Tooltip,
} from 'antd';
import {
  ProjectOutlined,
  TeamOutlined,
  HomeOutlined,
  BankOutlined,
  PlaySquareOutlined,
  StarFilled,
  StarOutlined,
  ClockCircleOutlined,
  IdcardOutlined,
  MenuUnfoldOutlined,
  MenuFoldOutlined,
  SunOutlined,
  MoonOutlined,
} from '@ant-design/icons';
import { useRouter } from 'next/router';
import Link from 'next/link';
import { useTheme } from 'next-themes';
import { ReactNode, useState, useEffect, useMemo } from 'react';
import type { MenuInfo } from 'rc-menu/lib/interface';
import GlobalSearch from './GlobalSearch';
import { itemHref, useSearchIndex } from './useSearchIndex';
import { useFavorites } from '../../hooks/useFavorites';
import { useRecentlyViewed } from '../../hooks/useRecentlyViewed';
import type { FavoriteType } from '../../hooks/useFavorites';
import { useAuth } from '@contexts/AuthContext';

const { Sider, Content, Header } = AntdLayout;
const { Text } = Typography;

// ─── Static styles ────────────────────────────────────────────────────────────

const sectionLabelStyle = {
  color: 'rgba(255, 255, 255, 0.9)',
  fontSize: 11,
  textTransform: 'uppercase' as const,
  letterSpacing: '0.05em',
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  marginBottom: 8,
  fontWeight: 700,
};

const sectionListStyle = {
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'flex',
  flexDirection: 'column' as const,
  gap: 4,
};

const sectionLinkStyle = {
  color: 'rgba(255, 255, 255, 0.95)',
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  textDecoration: 'none',
  fontSize: 13,
  minWidth: 0,
  padding: '6px 8px',
  borderRadius: '6px',
  transition: 'all 0.2s ease',
};

const MAX_FAVORITES_SHOWN = 3;

// ─── Component ────────────────────────────────────────────────────────────────

interface AppShellProps {
  children: ReactNode;
}

const AppShell = ({ children }: AppShellProps) => {
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const { theme, setTheme, resolvedTheme } = useTheme();
  const { favorites, isFavorite, toggleFavorite } = useFavorites();
  const recentlyViewed = useRecentlyViewed();
  const { items: searchItems } = useSearchIndex();

  const {
    user,
    isLoading: authLoading,
    logout,
    canViewUsers,
    canManageActors,
    canManageStudios,
    canViewCasting,
    canViewAnalytics,
  } = useAuth();

  // ─── Centralized route guard ─────────────────────────────────────────────
  // Computed every render — no stale closures.
  // When a user loses a permission while viewing a protected page they are
  // redirected to / on the very next render after AuthContext updates.
  const isAuthorized = useMemo(() => {
    if (authLoading) return true; // defer until session is resolved
    if (router.pathname.startsWith('/users')   && !canViewUsers)     return false;
    if (router.pathname.startsWith('/talent')  && !canManageActors)  return false;
    if (router.pathname.startsWith('/studios') && !canManageStudios) return false;
    if (router.pathname.includes('/casting')   && !canViewCasting)   return false;
    if (router.pathname.includes('/analytics') && !canViewAnalytics) return false;
    return true;
  }, [authLoading, router.pathname, canViewUsers, canManageActors, canManageStudios, canViewCasting, canViewAnalytics]);

  useEffect(() => {
    if (!isAuthorized) {
      router.replace('/');
    }
  }, [isAuthorized, router]);

  // ─── Sidebar navigation items — filtered by capabilities ─────────────────
  const activeNavItems = useMemo(() => [
    { key: '/', label: 'Titles', icon: <HomeOutlined /> },
    ...(canManageActors  ? [{ key: '/talent',  label: 'Talent',  icon: <IdcardOutlined /> }]  : []),
    ...(canManageStudios ? [{ key: '/studios', label: 'Studios', icon: <BankOutlined /> }] : []),
    ...(canViewUsers     ? [{ key: '/users',   label: 'Users',   icon: <TeamOutlined /> }]  : []),
  ], [canManageActors, canManageStudios, canViewUsers]);

  const selectedKey =
    activeNavItems.find((item) => item.key !== '/' && router.pathname.startsWith(item.key))?.key ??
    '/';

  // ─── Local UI state ───────────────────────────────────────────────────────
  const [showAllFavorites, setShowAllFavorites] = useState(false);

  const handleSelectMenu = ({ key }: MenuInfo) => {
    router.push(key);
  };

  // ─── Favorites Filtering — only shows assigned items ──────────────────────
  const favoritesToShowFiltered = useMemo(() => {
    return favorites.filter((fav) =>
      searchItems.some((item) => item.id === fav.id && item.type === fav.type)
    );
  }, [favorites, searchItems]);

  const favoritesToShow = showAllFavorites
    ? favoritesToShowFiltered
    : favoritesToShowFiltered.slice(0, MAX_FAVORITES_SHOWN);

  // ─── Recently viewed enrichment ───────────────────────────────────────────
  const recentlyViewedToShow = useMemo(() => {
    return recentlyViewed
      .map((entry) => {
        const match = searchItems.find((item) => item.id === entry.id && item.type === entry.type);
        if (!match) return null;
        return { id: entry.id, type: entry.type, name: match.name };
      })
      .filter((entry): entry is { id: string; type: FavoriteType; name: string } => entry !== null);
  }, [recentlyViewed, searchItems]);

  // ─── Helpers ──────────────────────────────────────────────────────────────
  const typeIcon = (type: FavoriteType) =>
    type === 'series' ? <PlaySquareOutlined /> : <ProjectOutlined />;

  const formatSidebarName = (name: string) => {
    const delimiter = name.includes('—') ? '—' : name.includes('-') ? '-' : '';
    if (!delimiter) return <span className="truncate flex-1 text-slate-100 hover:text-white transition-colors">{name}</span>;
    const parts = name.split(delimiter);
    const title = parts[0].trim();
    const meta = parts.slice(1).join(delimiter).trim();
    return (
      <div className="flex flex-col min-w-0 flex-1 leading-snug text-left">
        <span className="truncate text-xs font-semibold text-slate-100 hover:text-white transition-colors">{title}</span>
        <span className="truncate text-[10px] text-slate-400 font-medium">{meta}</span>
      </div>
    );
  };

  // ─── Main content — show spinner while auth is resolving or redirecting ───
  const mainContent = useMemo(() => {
    if (authLoading || !isAuthorized) {
      return (
        <div style={{ padding: '24px', display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '50vh' }}>
          <Spin size="large" tip="Loading..." />
        </div>
      );
    }
    return children;
  }, [authLoading, isAuthorized, children]);

  // ─── Render ───────────────────────────────────────────────────────────────
  return (
    <AntdLayout className="main-layout" style={{ minHeight: '100vh' }}>
      <Sider
        width={240}
        theme="dark"
        className="bg-sidebar"
        breakpoint="lg"
        collapsedWidth={0}
        collapsible
        collapsed={collapsed}
        onCollapse={(value) => setCollapsed(value)}
        trigger={null}
        style={{
          height: '100vh',
          position: 'fixed',
          left: 0,
          top: 0,
          bottom: 0,
          zIndex: 1000,
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {/* Brand */}
        <div className="pt-6 pb-4 px-4 flex items-center justify-between flex-shrink-0">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-[#F0C530] flex items-center justify-center text-slate-950 font-extrabold text-sm shadow-sm transition-transform hover:scale-105">
              DP
            </div>
            <span className="text-white font-extrabold text-[17px] tracking-tight flex items-center gap-1">
              DubPlan <span className="w-1.5 h-1.5 rounded-full bg-[#F0C530] inline-block animate-pulse" />
            </span>
          </div>

          <Tooltip title={resolvedTheme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme'} placement="right">
            <Button
              type="text"
              size="small"
              onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
              style={{ color: 'rgba(255,255,255,0.7)' }}
              className="hover:!text-white hover:bg-white/5 rounded-full flex items-center justify-center w-8 h-8 transition-all p-0 border-none"
              icon={resolvedTheme === 'dark' ? <SunOutlined className="text-yellow-500 text-[16px]" /> : <MoonOutlined className="text-amber-400 text-[16px]" />}
            />
          </Tooltip>
        </div>

        {/* Scrollable Content Container */}
        <div className="flex-1 overflow-y-auto space-y-6 pt-5 pb-6 min-h-0">
          {/* Search */}
          <div className="px-4">
            <GlobalSearch />
          </div>

          {/* Navigation — only shows items the user is allowed to see */}
          <Menu theme="dark" mode="inline" selectedKeys={[selectedKey]} onClick={handleSelectMenu}>
            {activeNavItems.map((item) => (
              <Menu.Item key={item.key} icon={item.icon}>
                {item.label}
              </Menu.Item>
            ))}
          </Menu>

          {/* Favorites */}
          {favoritesToShowFiltered.length > 0 && (
            <div className="px-4">
              <Text style={sectionLabelStyle}>Favorites</Text>
              <ul style={sectionListStyle}>
                {favoritesToShow.map((favorite) => (
                  <li key={`${favorite.type}-${favorite.id}`}>
                    <Link href={itemHref(favorite.type, favorite.id)} style={sectionLinkStyle} className="group">
                      {typeIcon(favorite.type)}
                      {formatSidebarName(favorite.name)}
                    </Link>
                  </li>
                ))}
              </ul>
              {favoritesToShowFiltered.length > MAX_FAVORITES_SHOWN && (
                <div className="pt-1.5 flex justify-end">
                  <Button
                    type="link"
                    size="small"
                    className="text-[10px] text-amber-500 hover:text-amber-400 font-bold p-0 h-auto"
                    onClick={() => setShowAllFavorites(!showAllFavorites)}
                  >
                    {showAllFavorites ? 'Show Less' : `Show all (${favoritesToShowFiltered.length})`}
                  </Button>
                </div>
              )}
            </div>
          )}

          {/* Recently Viewed */}
          {recentlyViewedToShow.length > 0 && (
            <div className="px-4">
              <Text style={sectionLabelStyle}>
                <ClockCircleOutlined />
                Recently Viewed
              </Text>
              <ul style={sectionListStyle}>
                {recentlyViewedToShow.map((entry) => (
                  <li
                    key={`${entry.type}-${entry.id}`}
                    className="flex items-center justify-between gap-1 group rounded hover:bg-white/5 transition-all"
                  >
                    <Link
                      href={itemHref(entry.type, entry.id)}
                      style={{ ...sectionLinkStyle, flex: 1, paddingRight: 0 }}
                      className="truncate"
                    >
                      {typeIcon(entry.type)}
                      {formatSidebarName(entry.name)}
                    </Link>
                    <span
                      role="button"
                      tabIndex={0}
                      aria-label={isFavorite(entry.id) ? 'Remove from favorites' : 'Add to favorites'}
                      onClick={() => toggleFavorite({ id: entry.id, type: entry.type, name: entry.name })}
                      style={{
                        color: isFavorite(entry.id) ? '#fadb14' : 'rgba(255,255,255,0.6)',
                        cursor: 'pointer',
                        padding: '0 8px',
                        flexShrink: 0,
                      }}
                      className="hover:scale-110 transition-transform"
                    >
                      {isFavorite(entry.id) ? <StarFilled /> : <StarOutlined className="hover:text-yellow-500" />}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* User profile & logout */}
        {user && (
          <div style={{
            padding: '16px',
            background: 'rgba(255,255,255,0.03)',
            borderTop: '1px solid rgba(255,255,255,0.08)',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }} className="flex-shrink-0">
            <div className="flex flex-col min-w-0 leading-snug">
              <span className="truncate text-xs font-semibold text-gray-100">
                {user.first_name || user.email} {user.last_name || ''}
              </span>
              <span className="truncate text-[10px] text-gray-400 font-medium">
                {user.role_map?.role_type?.name ?? 'Localizer'} • {user.entity_name ?? 'Organisation'}
              </span>
            </div>

            <Button
              type="primary"
              ghost
              size="small"
              onClick={logout}
              style={{ borderColor: 'rgba(255,255,255,0.2)', color: 'rgba(255,255,255,0.85)' }}
              className="hover:!text-white hover:!border-white"
            >
              Sign Out
            </Button>
          </div>
        )}
      </Sider>

      <AntdLayout style={{ marginLeft: collapsed ? 0 : 240, minHeight: '100vh', transition: 'margin-left 0.2s' }}>
        <Header style={{ background: 'transparent', padding: '16px 24px', height: 'auto', display: 'flex', alignItems: 'center' }} className="lg:hidden">
          <Button
            type="text"
            icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
            onClick={() => setCollapsed(!collapsed)}
            className="dark:text-white"
            style={{ fontSize: '16px' }}
          />
        </Header>
        <Content className="main-content-wrapper">
          <div className="main-content">{mainContent}</div>
        </Content>
      </AntdLayout>
    </AntdLayout>
  );
};

export default AppShell;