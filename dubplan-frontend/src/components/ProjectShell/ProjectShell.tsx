import { Breadcrumb, Tabs } from 'antd';
import { useRouter } from 'next/router';
import { ReactNode, useMemo } from 'react';
import Link from 'next/link';
import { useAuth } from '@contexts/AuthContext';
import { useJobContext } from '@hooks/useJobContext';

// Next 13 Pages Router has no nested-layout primitive (App Router only), so
// every one of the 8 project sub-pages explicitly imports and wraps itself
// in this component — see plan doc's "Route mapping" section. Only the
// Dashboard tab (`src/pages/project/[id]/index.tsx`) has real content in
// Phase 0; the rest render a placeholder so all 8 tabs are clickable and
// don't 404.
export type ProjectTabKey =
  | 'dashboard'
  | 'script'
  | 'characters'
  | 'dialogues'
  | 'review'
  | 'casting'
  | 'schedule'
  | 'analytics';

const TAB_ITEMS: { key: ProjectTabKey; label: string; path: string }[] = [
  { key: 'dashboard', label: 'Dashboard', path: '' },
  { key: 'script', label: 'Script', path: '/script' },
  { key: 'characters', label: 'Characters', path: '/characters' },
  { key: 'casting', label: 'Casting', path: '/casting' },
  { key: 'review', label: 'Review', path: '/review' },
  { key: 'schedule', label: 'Schedule', path: '/schedule' },
  { key: 'analytics', label: 'Analytics', path: '/analytics' },
];

interface ProjectShellProps {
  projectId: string;
  activeTab: ProjectTabKey;
  children: ReactNode;
}

const ProjectShell = ({ projectId, activeTab, children }: ProjectShellProps) => {
  const router = useRouter();
  const { canViewCasting, canViewAnalytics } = useAuth();
  const { jobEpisodeMap } = useJobContext(projectId);

  const allowedTabs = useMemo(() => {
    return TAB_ITEMS.filter((tab) => {
      if (tab.key === 'casting') return canViewCasting;
      if (tab.key === 'analytics') return canViewAnalytics;
      return true;
    });
  }, [canViewCasting, canViewAnalytics]);

  const handleTabChange = (key: string) => {
    const tab = allowedTabs.find((item) => item.key === key);
    if (!tab) return;
    router.push(`/project/${projectId}${tab.path}`);
  };

  const isMovie = jobEpisodeMap?.series_type === 'movie';

  return (
    <div>
      {/* antd is pinned to 5.2.2 (matching FeltivFront) here, which predates
          Breadcrumb's `items` prop (added in 5.3.0) — use the
          `Breadcrumb.Item` children pattern instead, matching FeltivFront's
          own usage (e.g. src/components/Profile/Profile.tsx). */}
      <Breadcrumb className="mb-4">
        <Breadcrumb.Item>
          <Link href="/">Titles</Link>
        </Breadcrumb.Item>
        {jobEpisodeMap ? (
          <>
            <Breadcrumb.Item>
              <Link href={`/series/${jobEpisodeMap.series_id}`}>{jobEpisodeMap.series_name}</Link>
            </Breadcrumb.Item>
            {!isMovie && (
              <Breadcrumb.Item>
                Episode {jobEpisodeMap.episode_number} ({jobEpisodeMap.language_name})
              </Breadcrumb.Item>
            )}
            {isMovie && (
              <Breadcrumb.Item>
                {jobEpisodeMap.language_name} Dub
              </Breadcrumb.Item>
            )}
          </>
        ) : (
          <Breadcrumb.Item>Project {projectId}</Breadcrumb.Item>
        )}
      </Breadcrumb>

      <Tabs
        type="line"
        activeKey={activeTab}
        onChange={handleTabChange}
        items={allowedTabs.map((tab) => ({ key: tab.key, label: tab.label }))}
      />

      <div className="mt-4">{children}</div>
    </div>
  );
};

export default ProjectShell;
