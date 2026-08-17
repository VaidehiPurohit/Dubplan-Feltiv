import { useQuery } from 'react-query';
import { apiInstance } from '@utils';
import type { ProjectDashboard } from '../types/dubbing';

// The `[id]` in `/project/[id]/*` is a JobEpisodeMap id (the unit that
// replaced DubPlan's old per-episode-per-dub-language `projects` row — see
// the plan doc's "JobEpisodeMap" model). Every project sub-page needs the
// resolved `job` id (for casting/scheduling/cost endpoints, which are
// job-scoped) and `asset` id (for script/parse/progress endpoints, which are
// asset-scoped) — this hook fetches the orchestration dashboard endpoint
// once and derives both, so pages don't each re-implement this resolution.
export function useJobContext(projectId: string) {
  const query = useQuery<ProjectDashboard>(
    ['project-dashboard', projectId],
    () => apiInstance.get(`core/dubbing_project/${projectId}/dashboard/`),
    { enabled: !!projectId }
  );

  const jobEpisodeMap = query.data?.job_episode_map;
  const assets = query.data?.assets ?? [];
  const primaryAsset = assets[0];

  return {
    ...query,
    jobEpisodeMap,
    jobId: jobEpisodeMap?.job,
    assets,
    assetId: primaryAsset?.id,
    castingInitialized: query.data?.casting_initialized ?? false,
  };
}
