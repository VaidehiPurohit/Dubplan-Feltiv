import { useState, useMemo, useEffect, useRef } from 'react';
import { Alert, Button, Card, InputNumber, Popover, Select, Space, Spin, Tag, Typography, Popconfirm, message } from 'antd';
import { CheckCircleFilled, SyncOutlined, DeleteOutlined, CustomerServiceOutlined, EditOutlined, CheckOutlined, CloseOutlined, CalendarOutlined } from '@ant-design/icons';
import type { Actor, ActorWarning } from '../../types/dubbing';
import type { CastingBoardRow } from '@hooks/useCastingBoard';
import { useActorHistory } from '@hooks/useCastingBoard';
import { useAuth } from '../../contexts/AuthContext';

const { Text } = Typography;

function formatReason(reason: string): string {
  if (reason === 'no_master_character_match' || reason === 'no_prior_casting') return '';
  if (reason.startsWith('reused_from_')) return `reused from ${reason.replace('reused_from_', '')}`;
  if (reason === 'reused') return 'reused from a prior episode';
  return reason;
}

// Maps the actor statuses that count as a continuity warning to the
// prominent, unmissable label shown next to that actor's name — mirrors the
// old DubPlan app's warning badges.
const WARNING_LABELS: Record<string, string> = {
  unavailable: 'Unavailable',
  contract_ended: 'Contract Ended',
  retired: 'Retired',
  deceased: 'Deceased',
};

function ActorWarningTag({ warning }: { warning: ActorWarning | null | undefined }) {
  if (!warning?.is_warning) return null;
  return (
    <Tag color="error">{WARNING_LABELS[warning.status] ?? warning.status}</Tag>
  );
}

// Popover content for the "History (N)" affordance — fetches lazily (only
// while the popover is open) since most rows will never have it opened.
function ActorHistoryContent({ characterId, open }: { characterId: string; open: boolean }) {
  const { data, isLoading, isError } = useActorHistory(characterId, open);

  if (isLoading) return <Spin size="small" />;
  if (isError) return <Text type="danger">Couldn&apos;t load history</Text>;

  const entries = data ?? [];
  if (entries.length === 0) return <Text type="secondary">No history found</Text>;

  return (
    <Space direction="vertical" size={4}>
      {entries.map((entry, index) => (
        <div key={`${entry.actor_id}-${entry.start_episode ?? index}`}>
          {entry.is_current ? <Text strong>{entry.actor_name}</Text> : <Text>{entry.actor_name}</Text>}{' '}
          <Text type="secondary">
            ({entry.start_episode ?? '?'} – {entry.end_episode ?? 'present'})
          </Text>
          {entry.is_current && (
            <Tag color="blue" style={{ marginLeft: 4 }}>
              current
            </Tag>
          )}
        </div>
      ))}
    </Space>
  );
}

// Resolves the display name for whoever is currently cast on this character.
// `actors` is filtered to active actors for the assignment dropdown, so a
// currently-cast actor who has since gone inactive/on-hold may not appear in
// it — fall back to the continuity actor's name from reuse-status when the
// ids line up, since that's the one other place a name is available.
function resolveCastActorName(row: CastingBoardRow, actors: Actor[]): string {
  const castActorId = row.reuseStatus?.cast_actor_id;
  if (!castActorId) return '';
  const found = actors.find((actor) => actor.id === castActorId);
  if (found) return found.name;
  if (row.reuseStatus?.continuity_actor_id === castActorId && row.reuseStatus.continuity_actor_name) {
    return row.reuseStatus.continuity_actor_name;
  }
  return 'Cast actor';
}

interface CastingCharacterRowProps {
  row: CastingBoardRow;
  actors: Actor[];
  jobId: string;
  isAssigning: boolean;
  isUnassigning: boolean;
  hasAssignError: boolean;
  onAssign: (payload: { job: string; character: string; actor: string; cost_per_line?: number }) => void;
  onUnassign: (payload: { castingId: string; characterId: string }) => void;
  onSchedule?: (castingId: string) => void;
}

const CastingCharacterRow = ({
  row,
  actors,
  jobId,
  isAssigning,
  isUnassigning,
  hasAssignError,
  onAssign,
  onUnassign,
  onSchedule,
}: CastingCharacterRowProps) => {
  const { canManageProjects } = useAuth();
  const { character, suggestion, reuseStatus } = row;
  const isCast = !!reuseStatus?.already_cast;
  const castActorName = resolveCastActorName(row, actors);
  const historyCount = reuseStatus?.history_count ?? suggestion?.history_count ?? 0;

  const [selectedActorId, setSelectedActorId] = useState<string | undefined>(
    reuseStatus?.cast_actor_id ?? suggestion?.suggested_actor_id ?? undefined
  );
  const [costPerLine, setCostPerLine] = useState<number | null>(
    reuseStatus?.project_rate ?? suggestion?.cost_per_line ?? null
  );
  const [historyOpen, setHistoryOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(false);

  // Synchronize state when query data changes (survives page refresh / mutations)
  useEffect(() => {
    setSelectedActorId(reuseStatus?.cast_actor_id ?? suggestion?.suggested_actor_id ?? undefined);
  }, [reuseStatus?.cast_actor_id, suggestion?.suggested_actor_id]);

  useEffect(() => {
    if (reuseStatus?.already_cast) {
      setCostPerLine(reuseStatus.project_rate ?? null);
    } else {
      setCostPerLine(suggestion?.cost_per_line ?? null);
    }
  }, [reuseStatus?.already_cast, reuseStatus?.project_rate, suggestion?.cost_per_line]);

  // Safely monitor mutation state to exit inline edit mode only on successful save
  const prevIsAssigningRef = useRef(isAssigning);
  useEffect(() => {
    if (prevIsAssigningRef.current && !isAssigning && !hasAssignError) {
      setIsEditing(false);
    }
    prevIsAssigningRef.current = isAssigning;
  }, [isAssigning, hasAssignError]);

  // Fetch actor history on mount to construct a compact inline preview
  const historyQuery = useActorHistory(character.id, true);
  const historyEntries = useMemo(() => historyQuery.data ?? [], [historyQuery.data]);

  const historyPreview = useMemo(() => {
    if (historyEntries.length === 0) return null;
    const first = historyEntries[0];
    const restCount = historyEntries.length - 1;
    const details = first.start_episode ? `Ep. ${first.start_episode}` : '';
    const part1 = first.actor_name;
    const part2 = details ? ` · ${details}` : '';
    const part3 = restCount > 0 ? ` · +${restCount} more` : '';
    return `${part1}${part2}${part3}`;
  }, [historyEntries]);

  // A suggestion is only worth surfacing as a hint when it actually differs
  // from what's already cast (or nothing is cast yet) and it has an actor to
  // apply — the two "no suggestion available" reasons always come back with
  // `suggested_actor_id: null`, so this doubles as the guard for those.
  const showSuggestionHint =
    !!suggestion?.suggested_actor_id &&
    (!isCast || suggestion.suggested_actor_id !== reuseStatus?.cast_actor_id);

  const handleAssign = () => {
    if (!selectedActorId) return;
    onAssign({
      job: jobId,
      character: character.id,
      actor: selectedActorId,
      cost_per_line: costPerLine ?? undefined,
    });
  };

  const handleApplySuggestion = () => {
    if (!suggestion?.suggested_actor_id) return;
    setSelectedActorId(suggestion.suggested_actor_id);
    setCostPerLine(suggestion.cost_per_line ?? null);
    message.success(`Selected suggestion: ${suggestion.suggested_actor_name}. Click Assign/Save to commit!`, 3);
  };

  return (
    <Card size="small" className="mb-2 shadow-xs border-gray-100 hover:border-amber-200 transition-all duration-150">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
        <Space wrap size={6}>
          <Text strong className="text-sm">{character.name}</Text>
          {character.is_narrator && <Tag color="cyan" className="text-[9px] px-1.5 py-0.5 leading-none">Narrator</Tag>}
          {character.has_songs && <Tag color="purple" icon={<CustomerServiceOutlined style={{ fontSize: 9 }} />} className="text-[9px] px-1.5 py-0.5 leading-none">Songs</Tag>}
          {historyPreview && (
            <Popover
              open={historyOpen}
              onOpenChange={setHistoryOpen}
              title="Actor History"
              content={<ActorHistoryContent characterId={character.id} open={historyOpen} />}
            >
              <span 
                style={{ cursor: 'pointer' }} 
                className="text-[9px] text-amber-600 bg-amber-50 hover:bg-amber-100/70 border border-amber-100/60 rounded px-1.5 py-0.5 transition-colors font-semibold"
              >
                {historyPreview}
              </span>
            </Popover>
          )}
        </Space>

        {isCast ? (
          <Space size={4}>
            {!isEditing && (() => {
              const rateSuffix = (canManageProjects && reuseStatus?.project_rate != null) ? ` • ₹${reuseStatus.project_rate}/hr` : '';
              const prefixText = reuseStatus?.is_reused ? 'Reused' : 'New cast';
              return (
                <Tag
                  color={reuseStatus?.is_reused ? 'green' : 'blue'}
                  icon={reuseStatus?.is_reused ? <SyncOutlined /> : <CheckCircleFilled />}
                  className="text-[10px] leading-none px-2 py-1 font-semibold"
                >
                  {prefixText} • {castActorName || 'Assigned'}{rateSuffix}
                </Tag>
              );
            })()}
            <ActorWarningTag warning={reuseStatus?.actor_warning} />
            
            {/* Inline edit and delete buttons */}
            {canManageProjects && reuseStatus?.casting_id && !isEditing && onSchedule && (
              <Button
                type="text"
                size="small"
                icon={<CalendarOutlined className="text-xs text-amber-600 hover:text-amber-700" />}
                onClick={() => onSchedule(reuseStatus.casting_id!)}
                className="!h-auto !py-0 !px-1"
                title="Schedule session for this casting"
              />
            )}

            {canManageProjects && !isEditing && (
              <Button
                type="text"
                size="small"
                icon={<EditOutlined className="text-xs" />}
                onClick={() => {
                  setSelectedActorId(reuseStatus?.cast_actor_id ?? undefined);
                  setCostPerLine(reuseStatus?.project_rate ?? null);
                  setIsEditing(true);
                }}
                className="!h-auto !py-0 !px-1"
              />
            )}

            {canManageProjects && reuseStatus?.casting_id && !isEditing && (
              <Popconfirm
                title="Are you sure you want to unassign this actor?"
                onConfirm={() => onUnassign({ castingId: reuseStatus.casting_id!, characterId: character.id })}
                okText="Yes"
                cancelText="No"
                placement="left"
                autoAdjustOverflow={false}
              >
                <Button
                  type="text"
                  danger
                  size="small"
                  icon={<DeleteOutlined />}
                  loading={isUnassigning}
                  className="!h-auto !py-0 !px-1"
                />
              </Popconfirm>
            )}
          </Space>
        ) : (
          <Tag color="warning" className="text-[10px] leading-none px-2 py-1 !m-0 font-bold">Not Cast</Tag>
        )}
      </div>

      {/* Grouped Metadata Line: Role • Gender • Age • Lines • Words */}
      <div className="text-[10px] text-gray-500 font-semibold truncate capitalize mb-2">
        {character.role_type || 'unassigned'} · {character.gender ?? '—'} · {character.age_range ?? '—'} · {character.dialogue_count} lines · {character.word_count} words
      </div>

      {/* COMPACT INLINE SUGGESTION CARD (pre-fills form input on click) */}
      {canManageProjects && showSuggestionHint && (
        <div className="bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/40 rounded p-2.5 text-xs flex justify-between items-center gap-3.5 mb-2.5 shadow-xs">
          <div className="min-w-0 flex-1">
            <span className="text-[10px] text-amber-700 dark:text-amber-400 font-extrabold uppercase block tracking-wider mb-0.5">Suggestion Available</span>
            <span className="text-gray-800 dark:text-gray-300 font-medium">
              Actor: <span className="text-gray-950 dark:text-gray-100 text-xs font-bold">{suggestion?.suggested_actor_name ?? 'Unknown actor'}</span>
              {formatReason(suggestion?.reason ?? '') && ` — ${formatReason(suggestion!.reason)}`}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <ActorWarningTag warning={suggestion?.suggested_actor_warning} />
            <Button size="small" type="dashed" className="text-xs bg-white dark:bg-zinc-800 text-gray-800 dark:text-gray-200 border border-gray-300 dark:border-zinc-700 hover:border-amber-400 dark:hover:border-amber-500 !h-7 px-2" onClick={handleApplySuggestion}>
              Apply Suggestion
            </Button>
          </div>
        </div>
      )}

      {/* INLINE FORM INPUTS (ONLY SHOWS IF NOT CAST OR IN EDIT MODE) */}
      {canManageProjects && (!isCast || isEditing) && (() => {
        const selectedActor = actors.find((a) => a.id === selectedActorId);
        const baseRateText = selectedActor?.cost_per_hour != null ? `₹${selectedActor.cost_per_hour}/hr` : '—';
        return (
          <Space wrap size={8} className="animate-fade-in mt-1 flex items-center">
            <Select
              showSearch
              placeholder="Select actor"
              style={{ width: 220 }}
              value={selectedActorId}
              onChange={setSelectedActorId}
              optionFilterProp="label"
              options={actors.map((actor) => ({ value: actor.id, label: actor.name }))}
              size="small"
            />
            <InputNumber
              placeholder="Cost / hr"
              min={0}
              value={costPerLine ?? undefined}
              onChange={(value) => setCostPerLine(typeof value === 'number' ? value : null)}
              size="small"
              prefix="₹"
              addonAfter="/hr"
              style={{ width: 145 }}
            />
            {selectedActorId && (
              <span className="text-[11px] text-gray-500 font-semibold bg-gray-50 px-2 py-1 rounded border border-gray-100">
                Base: {baseRateText}
              </span>
            )}
            <Space size={6}>
              <Button 
                type="primary" 
                size="small" 
                onClick={handleAssign} 
                disabled={!selectedActorId} 
                loading={isAssigning}
                icon={<CheckOutlined />}
                className="text-xs font-bold"
              >
                {isEditing ? 'Save Changes' : 'Assign'}
              </Button>
              {isEditing && (
                <Button 
                  size="small" 
                  type="dashed"
                  danger
                  onClick={() => {
                    setSelectedActorId(reuseStatus?.cast_actor_id ?? undefined);
                    setCostPerLine(reuseStatus?.project_rate ?? null);
                    setIsEditing(false);
                  }}
                  icon={<CloseOutlined />}
                  className="text-xs font-semibold"
                >
                  Cancel
                </Button>
              )}
            </Space>
          </Space>
        );
      })()}

      {hasAssignError && (
        <Alert type="error" showIcon className="mt-2 text-xs" message="Couldn't save this assignment" />
      )}
    </Card>
  );
};

export default CastingCharacterRow;
