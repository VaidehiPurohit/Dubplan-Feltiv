import { useQuery } from 'react-query';
import { apiInstance } from '@utils';
import type { JobEpisodeMap } from '../../types/dubbing';
import type { Series } from '../../types/series';

// Query keys intentionally match the keys already used by `SeriesList`
// (`['series']`) and `ProjectsList`/`useCastingBoard`'s series-detail page
// (`['job-episode-maps']`) so react-query dedupes the request instead of
// firing a second one just because the global search box also wants the
// same lists.
const SERIES_QUERY_KEY = ['series'];
const JOB_EPISODE_MAP_QUERY_KEY = ['job-episode-maps'];

export type SearchIndexType = 'series' | 'project';

export interface SearchIndexItem {
  id: string;
  type: SearchIndexType;
  name: string;
}

function projectLabel(project: JobEpisodeMap): string {
  const seasonStr = project.season_number != null ? `S${project.season_number} · ` : '';
  const parts = [
    project.series_name,
    project.episode_title ||
      (project.episode_number != null ? `${seasonStr}Ep. ${project.episode_number}` : null),
    project.language_name,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' — ') : project.job_name || 'Untitled Project';
}

export function itemHref(type: SearchIndexType, id: string): string {
  return type === 'series' ? `/series/${id}` : `/project/${id}`;
}

// Shared by `GlobalSearch` (for the search dropdown) and `AppShell` (to
// lazily resolve display names for Recently Viewed entries, which only
// store `{id, type}` — see `useRecentlyViewed.ts`). No single global-search
// backend endpoint exists, so both lists are fetched once via react-query
// and filtered/joined client-side.
export function useSearchIndex() {
  const seriesQuery = useQuery<Series[]>(SERIES_QUERY_KEY, () =>
    apiInstance.get<any, Series[]>('dubbing/series/')
  );
  const projectsQuery = useQuery<JobEpisodeMap[]>(JOB_EPISODE_MAP_QUERY_KEY, () =>
    apiInstance.get<any, JobEpisodeMap[]>('dubbing/job-episode-map/')
  );

  const seriesList = seriesQuery.data ?? [];
  const projectList = projectsQuery.data ?? [];

  const items: SearchIndexItem[] = [
    ...seriesList.map((series) => ({ id: series.id, type: 'series' as const, name: series.name })),
    ...projectList.map((project) => ({
      id: project.id,
      type: 'project' as const,
      name: projectLabel(project),
    })),
  ];

  return {
    items,
    isLoading: seriesQuery.isLoading || projectsQuery.isLoading,
  };
}
