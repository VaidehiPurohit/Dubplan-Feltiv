import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from 'react-query';
import { message } from 'antd';
import { apiInstance } from '@utils';
import type {
  Actor,
  ActorHistoryEntry,
  AutoInheritResult,
  Character,
  CastingSuggestion,
  JobCasting,
  ReuseStatusRow,
} from '../types/dubbing';

// Query keys are centralized here (rather than inlined at each call site) so
// the `assign` mutation's `invalidateQueries` calls below can't drift out of
// sync with the keys the board's own `useQuery` calls use.
const charactersKey = (assetId?: string) => ['casting-characters', assetId];
const actorsKey = () => ['casting-actors'];
const autoSuggestKey = (jobId?: string) => ['casting-auto-suggest', jobId];
const reuseStatusKey = (jobId?: string) => ['casting-reuse-status', jobId];
const actorHistoryKey = (characterId?: string) => ['casting-actor-history', characterId];

export interface CastingBoardRow {
  character: Character;
  suggestion?: CastingSuggestion;
  reuseStatus?: ReuseStatusRow;
}

export interface AssignCastingPayload {
  job: string;
  character: string;
  actor: string;
  negotiated_rate?: number;
}

// This is a plain "casting board" data hook, not a job-context resolver (see
// `useJobContext.ts` for that) — it assumes `jobId`/`assetId` are already
// resolved and simply fans out the 4 board-relevant requests, merging the
// per-character auto-suggest and reuse-status rows onto each `Character` by
// `character_id`. Kept in `src/hooks` (rather than inside
// `src/components/Casting`) in case a future page (e.g. a global casting
// overview) wants the same board shape.
export function useCastingBoard(jobId?: string, assetId?: string) {
  const queryClient = useQueryClient();

  const charactersQuery = useQuery<Character[]>(
    charactersKey(assetId),
    () => apiInstance.get(`dubbing/character/?job_asset=${assetId}`),
    { enabled: !!assetId }
  );

  const actorsQuery = useQuery<Actor[]>(
    actorsKey(),
    () => apiInstance.get('dubbing/actor/?status=active'),
    {}
  );

  const suggestionsQuery = useQuery<CastingSuggestion[]>(
    autoSuggestKey(jobId),
    () => apiInstance.get(`dubbing/job-casting/auto-suggest/?job=${jobId}`),
    { enabled: !!jobId }
  );

  const reuseStatusQuery = useQuery<ReuseStatusRow[]>(
    reuseStatusKey(jobId),
    () => apiInstance.get(`dubbing/job-casting/reuse-status/?job=${jobId}`),
    { enabled: !!jobId }
  );

  const characters = charactersQuery.data ?? [];
  const actors = actorsQuery.data ?? [];
  const suggestions = suggestionsQuery.data ?? [];
  const reuseRows = reuseStatusQuery.data ?? [];

  const rows: CastingBoardRow[] = characters.map((character) => ({
    character,
    suggestion: suggestions.find((s) => s.character_id === character.id),
    reuseStatus: reuseRows.find((r) => r.character_id === character.id),
  }));

  const castCount = rows.filter((row) => row.reuseStatus?.already_cast).length;
  const autoCastedCount = rows.filter(
    (row) => row.reuseStatus?.already_cast && row.reuseStatus?.is_reused
  ).length;
  const leftCount = rows.length - castCount;
  // Whether any character on this board has continuity history at all — used
  // to decide whether the "Auto Casted / Left" pills are meaningful, or
  // whether to fall back to a plain "no previous castings" state instead.
  const hasContinuityHistory = rows.some(
    (row) => (row.reuseStatus?.history_count ?? row.suggestion?.history_count ?? 0) > 0
  );

  // Fires once per `jobId` (not on every re-render) to silently inherit
  // continuity casting for this job — mirrors the old DubPlan app's behavior
  // of auto-casting from prior episodes the first time a job's Casting tab is
  // opened, and being a safe no-op every time after that.
  const autoInheritFiredForJobRef = useRef<string | undefined>(undefined);

  const autoInheritMutation = useMutation<AutoInheritResult, unknown, { job: string }>(
    (payload) => apiInstance.post('dubbing/job-casting/auto-inherit/', payload),
    {
      onSuccess: (data) => {
        if (data.auto_cast_count > 0) {
          message.success(
            `${data.auto_cast_count} character${data.auto_cast_count === 1 ? '' : 's'} automatically cast from previous episodes.`
          );
          queryClient.invalidateQueries(reuseStatusKey(jobId));
          queryClient.invalidateQueries(autoSuggestKey(jobId));
        } else if (!data.already_initialized) {
          message.info('No previous castings found for this job.');
        }
      },
    }
  );

  useEffect(() => {
    if (!jobId) return;
    if (autoInheritFiredForJobRef.current === jobId) return;
    autoInheritFiredForJobRef.current = jobId;
    autoInheritMutation.mutate({ job: jobId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId]);

  const assignMutation = useMutation<JobCasting, unknown, AssignCastingPayload>(
    (payload) => apiInstance.post('dubbing/job-casting/assign/', payload),
    {
      onSuccess: () => {
        queryClient.invalidateQueries(reuseStatusKey(jobId));
        queryClient.invalidateQueries(autoSuggestKey(jobId));
      },
    }
  );

  const unassignMutation = useMutation<void, unknown, { castingId: string; characterId: string }>(
    ({ castingId }) => apiInstance.delete(`dubbing/job-casting/${castingId}/`),
    {
      onSuccess: () => {
        message.success('Casting removed');
        queryClient.invalidateQueries(reuseStatusKey(jobId));
        queryClient.invalidateQueries(autoSuggestKey(jobId));
      },
      onError: () => {
        message.error("Couldn't remove this assignment");
      }
    }
  );

  // `assignMutation` is one shared mutation instance for the whole board, so
  // its `isLoading`/`isError` flags aren't naturally scoped to a single row.
  // `variables` holds whichever payload was last passed to `mutate`, so
  // pairing it with the loading/error flag lets each row check "was I the
  // one mid-flight / the one that failed" instead of every row lighting up.
  const assigningCharacterId = assignMutation.isLoading
    ? assignMutation.variables?.character
    : undefined;
  const assignErrorCharacterId = assignMutation.isError
    ? assignMutation.variables?.character
    : undefined;

  const unassigningCharacterId = unassignMutation.isLoading
    ? unassignMutation.variables?.characterId
    : undefined;

  return {
    rows,
    actors,
    castCount,
    totalCount: rows.length,
    autoCastedCount,
    leftCount,
    hasContinuityHistory,
    isLoading:
      charactersQuery.isLoading ||
      actorsQuery.isLoading ||
      suggestionsQuery.isLoading ||
      reuseStatusQuery.isLoading,
    isError:
      charactersQuery.isError ||
      actorsQuery.isError ||
      suggestionsQuery.isError ||
      reuseStatusQuery.isError,
    assign: assignMutation.mutate,
    unassign: unassignMutation.mutate,
    assigningCharacterId,
    assignErrorCharacterId,
    unassigningCharacterId,
  };
}

// Fetches the full continuity history for one character's master_character
// (across all episodes/jobs it has appeared in) — kept separate from the
// main board query since it's only needed lazily, when a row's "History (N)"
// affordance is actually opened, rather than upfront for every character.
export function useActorHistory(characterId?: string, enabled = true) {
  return useQuery<ActorHistoryEntry[]>(
    actorHistoryKey(characterId),
    () => apiInstance.get(`dubbing/job-casting/actor-history/?character=${characterId}`),
    { enabled: !!characterId && enabled }
  );
}
