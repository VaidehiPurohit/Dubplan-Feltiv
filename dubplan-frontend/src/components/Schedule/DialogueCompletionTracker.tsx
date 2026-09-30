import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Collapse,
  Empty,
  Modal,
  Popconfirm,
  Segmented,
  Skeleton,
  Space,
  Tag,
  Typography,
  message,
} from 'antd';
import dayjs from 'dayjs';
import { useMutation, useQueries, useQuery, useQueryClient } from 'react-query';
import { apiInstance } from '@utils';
import type { Character, Dialogue, RecordingSession } from '../../types/dubbing';

const { Text } = Typography;

const formatHm = (value: string | null | undefined) => (value ? value.slice(0, 5) : '—');

type StatusFilter = 'all' | 'pending' | 'recorded';

interface BulkRecordPayload {
  dialogue_ids: string[];
  recorded: boolean;
  session?: string;
}

interface DialogueCompletionTrackerProps {
  open: boolean;
  onClose: () => void;
  assetId: string | undefined;
  session: RecordingSession | null;
  sessions: RecordingSession[];
}

const sessionLabel = (session: RecordingSession) =>
  session.scheduled_date
    ? `${dayjs(session.scheduled_date).format('MMM D, YYYY')} — ${formatHm(session.start_time)}–${formatHm(
        session.end_time
      )}`
    : `Session ${session.id}`;

const DialogueCompletionTracker = ({
  open,
  onClose,
  assetId,
  session,
  sessions,
}: DialogueCompletionTrackerProps) => {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Reset selection whenever a different session's tracker is opened.
  useEffect(() => {
    setSelectedIds(new Set());
    setStatusFilter('all');
  }, [session?.id]);

  const { data: participants, isLoading: participantsLoading, isError: participantsError } = useQuery<any[]>(
    ['session-participants', session?.id],
    () => apiInstance.get<any, any[]>(`dubbing/session-participant/?session=${session?.id}`),
    { enabled: !!session?.id }
  );

  const {
    data: characters,
    isLoading: charactersLoading,
    isError: charactersError,
  } = useQuery<Character[]>(
    ['characters', assetId],
    () => apiInstance.get<any, Character[]>(`dubbing/character/?job_asset=${assetId}`),
    { enabled: !!assetId }
  );

  const sessionCharacters = useMemo(() => {
    const sessionCharacterIds = new Set(participants?.map((p) => p.character) ?? []);
    return (characters ?? []).filter((c) => sessionCharacterIds.has(c.id));
  }, [characters, participants]);

  const dialogueQueries = useQueries(
    sessionCharacters.map((character) => ({
      queryKey: ['dialogues', character.id],
      queryFn: () => apiInstance.get<any, Dialogue[]>(`dubbing/dialogue/?character=${character.id}`),
      enabled: !!assetId,
    }))
  );

  const dialoguesByCharacter = useMemo(() => {
    const map = new Map<string, Dialogue[]>();
    sessionCharacters.forEach((character, idx) => {
      map.set(character.id, (dialogueQueries[idx]?.data as Dialogue[] | undefined) ?? []);
    });
    return map;
  }, [sessionCharacters, dialogueQueries]);

  const isLoading = charactersLoading || participantsLoading || dialogueQueries.some((q) => q.isLoading);
  const isError = charactersError || participantsError || dialogueQueries.some((q) => q.isError);

  const filterDialogues = (list: Dialogue[]) => {
    if (statusFilter === 'pending') return list.filter((d) => !d.recorded);
    if (statusFilter === 'recorded') return list.filter((d) => d.recorded);
    return list;
  };

  const allVisibleDialogueIds = useMemo(() => {
    const ids: string[] = [];
    sessionCharacters.forEach((character) => {
      const all = dialoguesByCharacter.get(character.id) ?? [];
      const filtered = filterDialogues(all);
      filtered.forEach((d) => ids.push(d.id));
    });
    return ids;
  }, [sessionCharacters, dialoguesByCharacter, statusFilter]);

  const areAllVisibleSelected = useMemo(() => {
    if (allVisibleDialogueIds.length === 0) return false;
    return allVisibleDialogueIds.every((id) => selectedIds.has(id));
  }, [allVisibleDialogueIds, selectedIds]);

  const handleToggleSelectAll = () => {
    if (areAllVisibleSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        allVisibleDialogueIds.forEach((id) => next.delete(id));
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        allVisibleDialogueIds.forEach((id) => next.add(id));
        return next;
      });
    }
  };

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const [lastSelectedId, setLastSelectedId] = useState<string | null>(null);
  const [lastSelectedCharacterId, setLastSelectedCharacterId] = useState<string | null>(null);

  const handleDialogueClick = (e: React.MouseEvent, dialogue: Dialogue, characterId: string, visibleDialogues: Dialogue[]) => {
    e.preventDefault();
    const id = dialogue.id;

    if (e.shiftKey && lastSelectedId && lastSelectedCharacterId === characterId) {
      const lastIdx = visibleDialogues.findIndex((d) => d.id === lastSelectedId);
      const currentIdx = visibleDialogues.findIndex((d) => d.id === id);

      if (lastIdx !== -1 && currentIdx !== -1) {
        const start = Math.min(lastIdx, currentIdx);
        const end = Math.max(lastIdx, currentIdx);
        const rangeIds = visibleDialogues.slice(start, end + 1).map((d) => d.id);

        setSelectedIds((prev) => {
          const next = new Set(prev);
          rangeIds.forEach((rangeId) => next.add(rangeId));
          return next;
        });
      }
      setLastSelectedId(id);
    } else if (e.ctrlKey || e.metaKey) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      setLastSelectedId(id);
      setLastSelectedCharacterId(characterId);
    } else {
      setSelectedIds(new Set([id]));
      setLastSelectedId(id);
      setLastSelectedCharacterId(characterId);
    }
  };

  const invalidateDialogueQueries = () => {
    sessionCharacters.forEach((character) => {
      queryClient.invalidateQueries(['dialogues', character.id]);
    });
  };

  const bulkRecordMutation = useMutation<Dialogue[], Error, BulkRecordPayload>(
    (payload) => apiInstance.post('dubbing/dialogue/bulk-record/', payload),
    {
      onSuccess: (_, variables) => {
        message.success(
          variables.recorded
            ? `Marked ${variables.dialogue_ids.length} line(s) as recorded.`
            : `Marked ${variables.dialogue_ids.length} line(s) as pending.`
        );
        setSelectedIds(new Set());
        invalidateDialogueQueries();
      },
      onError: () => {
        message.error('Could not update dialogue status. Please try again.');
      },
    }
  );

  const handleMarkRecorded = () => {
    if (!session?.id) {
      message.warning('No recording session selected.');
      return;
    }
    bulkRecordMutation.mutate({
      dialogue_ids: Array.from(selectedIds),
      recorded: true,
      session: session.id,
    });
  };

  const handleMarkPending = () => {
    bulkRecordMutation.mutate({ dialogue_ids: Array.from(selectedIds), recorded: false });
  };

  const tabCounts = useMemo(() => {
    let allCount = 0;
    let recordedCount = 0;

    sessionCharacters.forEach((character) => {
      const list = dialoguesByCharacter.get(character.id) ?? [];
      allCount += list.length;
      recordedCount += list.filter((d) => d.recorded).length;
    });

    return {
      all: allCount,
      recorded: recordedCount,
      pending: allCount - recordedCount,
    };
  }, [sessionCharacters, dialoguesByCharacter]);

  return (
    <Modal
      title={session ? `Track dialogue completion — ${sessionLabel(session)}` : 'Track dialogue completion'}
      open={open}
      onCancel={onClose}
      footer={null}
      width={720}
      destroyOnClose
    >
      <div className="mb-3">
        <Segmented
          value={statusFilter}
          onChange={(value) => setStatusFilter(value as StatusFilter)}
          options={[
            { label: `All (${tabCounts.all})`, value: 'all' },
            { label: `Pending (${tabCounts.pending})`, value: 'pending' },
            { label: `Recorded (${tabCounts.recorded})`, value: 'recorded' },
          ]}
        />
      </div>

      {isLoading && <Skeleton active paragraph={{ rows: 4 }} />}

      {isError && (
        <Alert
          type="warning"
          showIcon
          message="Couldn't load dialogues"
          description="The backend may not be reachable."
        />
      )}

      {!isLoading && !isError && sessionCharacters.length === 0 && (
        <Empty description="No characters scheduled for this session" />
      )}

      {!isLoading && !isError && sessionCharacters.length > 0 && (
        <div style={{ maxHeight: 480, overflowY: 'auto', position: 'relative' }}>
          <Collapse defaultActiveKey={sessionCharacters.map((c) => c.id)}>
            {sessionCharacters.map((character) => {
              const all = dialoguesByCharacter.get(character.id) ?? [];
              const recordedCount = all.filter((d) => d.recorded).length;
              const pendingCount = all.length - recordedCount;
              const filtered = filterDialogues(all);

              let headerText = '';
              if (statusFilter === 'all') {
                headerText = `${all.length} total · ${recordedCount} recorded`;
              } else if (statusFilter === 'pending') {
                headerText = `${pendingCount} pending · ${all.length} total`;
              } else {
                headerText = `${recordedCount} recorded · ${all.length} total`;
              }

              return (
                <Collapse.Panel
                  key={character.id}
                  header={
                    <Space>
                      <Text strong>{character.name}</Text>
                      <Text type="secondary" style={{ fontSize: '11px', marginLeft: 4 }}>
                        — {headerText}
                      </Text>
                    </Space>
                  }
                >
                  {filtered.length === 0 ? (
                    <Empty
                      description="No dialogues match this filter"
                      image={Empty.PRESENTED_IMAGE_SIMPLE}
                    />
                  ) : (
                    filtered.map((dialogue) => (
                      <div
                        key={dialogue.id}
                        onClick={(e) => handleDialogueClick(e, dialogue, character.id, filtered)}
                        className="flex items-center gap-2"
                        style={{
                          padding: '6px 4px',
                          borderBottom: '1px solid #f0f0f0',
                          cursor: 'pointer',
                          background: selectedIds.has(dialogue.id) ? '#e6f4ff' : 'transparent',
                        }}
                      >
                        <span onClick={(e) => e.stopPropagation()}>
                          <Checkbox
                            checked={selectedIds.has(dialogue.id)}
                            onChange={() => {
                              toggleSelected(dialogue.id);
                              setLastSelectedId(dialogue.id);
                              setLastSelectedCharacterId(character.id);
                            }}
                          />
                        </span>
                        <Text type="secondary" style={{ width: 44, flexShrink: 0 }}>
                          #{dialogue.line_number}
                        </Text>
                        <Text
                          ellipsis
                          style={{ flex: 1, marginRight: 8 }}
                          title={dialogue.content}
                        >
                          {dialogue.content}
                        </Text>
                        <Tag color={dialogue.recorded ? 'green' : 'default'}>
                          {dialogue.recorded ? 'Recorded' : 'Pending'}
                        </Tag>
                      </div>
                    ))
                  )}
                </Collapse.Panel>
              );
            })}
          </Collapse>

          {sessionCharacters.length > 0 && (
            <div
              className="flex items-center gap-3 justify-between flex-wrap"
              style={{
                position: 'sticky',
                bottom: 0,
                background: '#fff',
                borderTop: '1px solid #f0f0f0',
                padding: '10px 12px',
                boxShadow: '0 -2px 8px rgba(0,0,0,0.06)',
                zIndex: 10,
              }}
            >
              <Text strong style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>
                {selectedIds.size} selected
              </Text>

              <Space wrap size="small">
                <Button size="small" onClick={handleToggleSelectAll}>
                  {areAllVisibleSelected ? 'Clear Selection' : 'Select All'}
                </Button>
                <Popconfirm
                  title={`Mark ${selectedIds.size} line(s) as recorded?`}
                  okText="Mark recorded"
                  disabled={selectedIds.size === 0 || !session?.id}
                  onConfirm={handleMarkRecorded}
                >
                  <Button
                    type="primary"
                    size="small"
                    disabled={selectedIds.size === 0 || !session?.id}
                    loading={bulkRecordMutation.isLoading}
                  >
                    Mark Recorded
                  </Button>
                </Popconfirm>
                <Popconfirm
                  title={`Mark ${selectedIds.size} line(s) as pending?`}
                  okText="Mark pending"
                  disabled={selectedIds.size === 0}
                  onConfirm={handleMarkPending}
                >
                  <Button
                    size="small"
                    disabled={selectedIds.size === 0}
                    loading={bulkRecordMutation.isLoading}
                  >
                    Mark Pending
                  </Button>
                </Popconfirm>
                {selectedIds.size > 0 && (
                  <Button size="small" type="text" onClick={() => setSelectedIds(new Set())}>
                    Clear selection
                  </Button>
                )}
              </Space>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
};

export default DialogueCompletionTracker;
