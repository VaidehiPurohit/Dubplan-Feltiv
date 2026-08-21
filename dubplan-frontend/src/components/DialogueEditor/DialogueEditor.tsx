import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/router';
import {
  Alert,
  Button,
  Empty,
  Input,
  message,
  Popconfirm,
  Segmented,
  Select,
  Skeleton,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import { CloseOutlined, DeleteOutlined, EditOutlined, SaveOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import { useMutation, useQueries, useQuery, useQueryClient } from 'react-query';
import type { UseQueryResult } from 'react-query';
import { apiInstance } from '@utils';
import { useProjectId } from '@hooks/useProjectId';
import { useJobContext } from '@hooks/useJobContext';
import { useAuth } from '../../contexts/AuthContext';
import { ProjectShell } from '@components/ProjectShell';
import type { Character, Dialogue, RecordingSession } from '../../types/dubbing';
import RecordDialogueButton from './RecordDialogueButton';
import { getCharacterColor } from './characterColors';

const { Title, Text } = Typography;

type ViewMode = 'single' | 'all';

interface DialogueEditDraft {
  character: string;
  content: string;
  emotional_tag: string;
  is_song: boolean;
}

// Confirmed against the live DRF OPTIONS response for
// `dubbing/dialogue/{id}/` (`is_deleted` is listed as
// `required: false, read_only: false`, i.e. writable via PATCH), without
// needing to actually soft-delete a real row just to find out. Kept as a
// named constant rather than a magic `true` so it's obvious this is a
// deliberate, verified choice and not an oversight if it ever needs
// revisiting.
const DELETE_SUPPORTED = true;

const DialogueEditor = () => {
  const projectId = useProjectId();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { canEditDialogue, canDeleteDialogue } = useAuth();

  const {
    isLoading: isContextLoading,
    isError: isContextError,
    assetId,
    jobId,
  } = useJobContext(projectId);

  const characterFromQuery =
    typeof router.query.character === 'string' ? router.query.character : '';
  const [selectedCharacterId, setSelectedCharacterId] = useState<string>(characterFromQuery);
  const [viewMode, setViewMode] = useState<ViewMode>('single');
  const [searchQuery, setSearchQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<DialogueEditDraft | null>(null);

  const {
    data: characters,
    isLoading: isCharactersLoading,
    isError: isCharactersError,
  } = useQuery<Character[]>(
    ['characters', assetId],
    () => apiInstance.get('dubbing/character/', { params: { job_asset: assetId } }),
    { enabled: !!assetId }
  );
  const characterList = characters ?? [];

  // The `?character=` query param wins whenever present (e.g. arriving from
  // the Characters page row click). Otherwise, once the character list
  // loads, default to the first character — but only if nothing has been
  // picked yet, so it doesn't stomp on a manual selection from the Select
  // below.
  useEffect(() => {
    if (characterFromQuery) {
      setSelectedCharacterId(characterFromQuery);
      return;
    }
    if (!selectedCharacterId && characterList.length > 0) {
      setSelectedCharacterId(characterList[0].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [characterFromQuery, characterList.length]);

  // Single-character view: exactly what the page did before this change.
  const {
    data: dialogues,
    isLoading: isSingleDialoguesLoading,
    isError: isSingleDialoguesError,
    error: singleDialoguesError,
  } = useQuery<Dialogue[]>(
    ['dialogues', selectedCharacterId],
    () => apiInstance.get('dubbing/dialogue/', { params: { character: selectedCharacterId } }),
    { enabled: viewMode === 'single' && !!selectedCharacterId }
  );
  const singleDialogueList = dialogues ?? [];

  // All-characters view: one query per character, sharing the exact same
  // `['dialogues', characterId]` cache key the single-character view (and
  // the mutations below) use, so switching views doesn't duplicate cache
  // entries and invalidation stays uniform across both modes.
  const allCharacterDialogueQueries = useQueries(
    characterList.map((character) => ({
      queryKey: ['dialogues', character.id],
      queryFn: (): Promise<Dialogue[]> =>
        apiInstance.get('dubbing/dialogue/', { params: { character: character.id } }),
      enabled: viewMode === 'all',
    }))
  ) as UseQueryResult<Dialogue[]>[];

  const isAllDialoguesLoading = allCharacterDialogueQueries.some((q) => q.isLoading);
  const isAllDialoguesError = allCharacterDialogueQueries.some((q) => q.isError);

  const allDialogueList = useMemo(() => {
    if (viewMode !== 'all') return [];
    const orderIndex = new Map(characterList.map((character, idx) => [character.id, idx]));
    const merged = allCharacterDialogueQueries.flatMap((q) => q.data ?? []);
    return [...merged].sort((a, b) => {
      const orderDiff = (orderIndex.get(a.character) ?? 0) - (orderIndex.get(b.character) ?? 0);
      if (orderDiff !== 0) return orderDiff;
      return a.line_number - b.line_number;
    });
    // allCharacterDialogueQueries is a fresh array every render; the actual
    // dependency is the underlying data, but re-deriving on every render of
    // this cheap merge/sort is harmless and avoids a stale-closure footgun.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewMode, characterList, JSON.stringify(allCharacterDialogueQueries.map((q) => q.dataUpdatedAt))]);

  const isDialoguesLoading = viewMode === 'all' ? isAllDialoguesLoading : isSingleDialoguesLoading;
  const isDialoguesError = viewMode === 'all' ? isAllDialoguesError : isSingleDialoguesError;
  const activeDialogueList = viewMode === 'all' ? allDialogueList : singleDialogueList;

  const filteredDialogueList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return activeDialogueList;
    return activeDialogueList.filter((dialogue) => dialogue.content.toLowerCase().includes(q));
  }, [activeDialogueList, searchQuery]);

  const { data: sessions } = useQuery<RecordingSession[]>(
    ['recording-session', jobId],
    () => apiInstance.get('dubbing/recording-session/', { params: { job: jobId } }),
    { enabled: !!jobId }
  );
  const sessionList = sessions ?? [];

  const recordMutation = useMutation(
    ({ dialogueId, sessionId }: { dialogueId: string; sessionId: string }) =>
      apiInstance.post(`dubbing/dialogue/${dialogueId}/record/`, { session: sessionId }),
    {
      onSuccess: () => {
        // Invalidate every `['dialogues', *]` cache entry (react-query v3
        // partial-matches array keys by default) rather than just the
        // currently selected character's, since in the "All Characters"
        // view the recorded line may belong to any character.
        queryClient.invalidateQueries(['dialogues']);
      },
    }
  );

  const updateDialogueMutation = useMutation(
    ({
      id,
      payload,
    }: {
      id: string;
      payload: Partial<Pick<Dialogue, 'character' | 'content' | 'is_song' | 'emotional_tag'>>;
    }) => apiInstance.patch(`dubbing/dialogue/${id}/`, payload),
    {
      onSuccess: () => {
        message.success('Dialogue line updated');
        queryClient.invalidateQueries(['dialogues']);
        setEditingId(null);
        setEditDraft(null);
      },
      onError: () => {
        message.error("Couldn't save changes — please try again");
      },
    }
  );

  const deleteDialogueMutation = useMutation(
    (id: string) => apiInstance.patch(`dubbing/dialogue/${id}/`, { is_deleted: true }),
    {
      onSuccess: () => {
        message.success('Dialogue line deleted');
        queryClient.invalidateQueries(['dialogues']);
      },
      onError: () => {
        message.error("Couldn't delete this line — please try again");
      },
    }
  );

  const handleCharacterChange = (value: string) => {
    setSelectedCharacterId(value);
    router.push(`/project/${projectId}/dialogues?character=${value}`, undefined, {
      shallow: true,
    });
  };

  const startEdit = (record: Dialogue) => {
    setEditingId(record.id);
    setEditDraft({
      character: record.character,
      content: record.content,
      emotional_tag: record.emotional_tag ?? '',
      is_song: record.is_song,
    });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditDraft(null);
  };

  const saveEdit = (id: string) => {
    if (!editDraft) return;
    const content = editDraft.content.trim();
    if (!content) {
      message.warning('Dialogue content cannot be empty');
      return;
    }
    updateDialogueMutation.mutate({
      id,
      payload: {
        character: editDraft.character,
        content,
        emotional_tag: editDraft.emotional_tag.trim() || null,
        is_song: editDraft.is_song,
      },
    });
  };

  const handleEditKeyDown = (id: string) => (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      saveEdit(id);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancelEdit();
    }
  };

  const columns: ColumnsType<Dialogue> = useMemo(() => {
    const cols: ColumnsType<Dialogue> = [
      {
        title: '#',
        dataIndex: 'line_number',
        key: 'line_number',
        width: 60,
      },
    ];

    if (viewMode === 'all') {
      cols.push({
        title: 'Character',
        dataIndex: 'character',
        key: 'character',
        width: 160,
        render: (characterId: string, record) => {
          if (editingId === record.id && editDraft) {
            return (
              <Select
                size="small"
                style={{ width: '100%' }}
                value={editDraft.character}
                onChange={(value) => setEditDraft({ ...editDraft, character: value })}
                options={characterList.map((character) => ({
                  value: character.id,
                  label: character.name,
                }))}
              />
            );
          }
          const character = characterList.find((c) => c.id === characterId);
          return (
            <Tag color={getCharacterColor(characterId, characterList)}>
              {character?.name ?? characterId}
            </Tag>
          );
        },
      });
    }

    cols.push(
      {
        title: 'Content',
        dataIndex: 'content',
        key: 'content',
        render: (content: string, record) => {
          if (editingId === record.id && editDraft) {
            return (
              <Input
                autoFocus
                value={editDraft.content}
                onChange={(e) => setEditDraft({ ...editDraft, content: e.target.value })}
                onKeyDown={handleEditKeyDown(record.id)}
              />
            );
          }
          return <span>{content}</span>;
        },
      },
      {
        title: 'Song',
        dataIndex: 'is_song',
        key: 'is_song',
        width: 100,
        render: (isSong: boolean, record) => {
          if (editingId === record.id && editDraft) {
            return (
              <Switch
                checked={editDraft.is_song}
                onChange={(checked) => setEditDraft({ ...editDraft, is_song: checked })}
                checkedChildren="Song"
                unCheckedChildren="Line"
              />
            );
          }
          return isSong ? <Tag color="purple">Song</Tag> : null;
        },
      },
      {
        title: 'Emotion',
        dataIndex: 'emotional_tag',
        key: 'emotional_tag',
        render: (tag: string | null, record) => {
          if (editingId === record.id && editDraft) {
            return (
              <Input
                placeholder="e.g. hopeful"
                value={editDraft.emotional_tag}
                onChange={(e) => setEditDraft({ ...editDraft, emotional_tag: e.target.value })}
                onKeyDown={handleEditKeyDown(record.id)}
              />
            );
          }
          return tag ? <Tag>{tag}</Tag> : <Text type="secondary">—</Text>;
        },
      },
      {
        title: 'Status',
        key: 'status',
        width: 110,
        render: (_, record) => (
          <Tag color={record.recorded ? 'green' : 'default'}>
            {record.recorded ? 'Recorded' : 'Pending'}
          </Tag>
        ),
      }
    );

    if (canEditDialogue || canDeleteDialogue) {
      cols.push({
        title: 'Edit',
        key: 'edit',
        width: 100,
        render: (_, record) => {
          if (editingId === record.id) {
            return (
              <div className="flex items-center gap-2">
                <Tooltip title="Save (Enter)">
                  <Button
                    size="small"
                    type="text"
                    icon={<SaveOutlined />}
                    loading={
                      updateDialogueMutation.isLoading &&
                      updateDialogueMutation.variables?.id === record.id
                    }
                    onClick={() => saveEdit(record.id)}
                  />
                </Tooltip>
                <Tooltip title="Cancel (Esc)">
                  <Button size="small" type="text" icon={<CloseOutlined />} onClick={cancelEdit} />
                </Tooltip>
              </div>
            );
          }
          return (
            <div className="flex items-center gap-2">
              {canEditDialogue && (
                <Tooltip title="Edit line">
                  <Button
                    size="small"
                    type="text"
                    icon={<EditOutlined />}
                    disabled={editingId !== null}
                    onClick={() => startEdit(record)}
                  />
                </Tooltip>
              )}
              {canDeleteDialogue && DELETE_SUPPORTED && (
                <Popconfirm
                  title={`Delete line ${record.line_number}?`}
                  okText="Delete"
                  okButtonProps={{ danger: true }}
                  onConfirm={() => deleteDialogueMutation.mutate(record.id)}
                >
                  <Tooltip title="Delete line">
                    <Button
                      size="small"
                      type="text"
                      danger
                      icon={<DeleteOutlined />}
                      disabled={editingId !== null}
                      loading={
                        deleteDialogueMutation.isLoading &&
                        deleteDialogueMutation.variables === record.id
                      }
                    />
                  </Tooltip>
                </Popconfirm>
              )}
            </div>
          );
        },
      });
    }

    cols.push({
        title: 'Action',
        key: 'action',
        render: (_, record) => (
          <RecordDialogueButton
            dialogue={record}
            sessions={sessionList}
            isRecording={
              recordMutation.isLoading && recordMutation.variables?.dialogueId === record.id
            }
            onRecord={(dialogueId, sessionId) => recordMutation.mutate({ dialogueId, sessionId })}
          />
        ),
      }
    );

    return cols;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewMode, editingId, editDraft, characterList, sessionList, canEditDialogue, canDeleteDialogue]);

  return (
    <ProjectShell projectId={projectId} activeTab="dialogues">
      <Title level={4} className="!mt-0">
        Dialogues
      </Title>

      {isContextLoading && <Skeleton active paragraph={{ rows: 4 }} />}

      {isContextError && (
        <Alert
          type="warning"
          showIcon
          message="Couldn't load this project"
          description="The backend may not be reachable, or this project id doesn't exist."
        />
      )}

      {!isContextLoading && !isContextError && (
        <>
          {isCharactersLoading && <Skeleton active paragraph={{ rows: 2 }} />}

          {isCharactersError && (
            <Alert
              type="warning"
              showIcon
              className="mb-4"
              message="Couldn't load characters"
              description="The backend may not be reachable right now."
            />
          )}

          {!isCharactersLoading && !isCharactersError && characterList.length === 0 && (
            <Empty description="No characters yet — parse a script from the Script tab first" />
          )}

          {!isCharactersLoading && !isCharactersError && characterList.length > 0 && (
            <>
              <div className="mb-4 flex flex-wrap items-center gap-4">
                <div className="flex items-center gap-2">
                  <Text strong>View:</Text>
                  <Segmented
                    value={viewMode}
                    onChange={(value) => setViewMode(value as ViewMode)}
                    options={[
                      { label: 'Single Character', value: 'single' },
                      { label: 'All Characters', value: 'all' },
                    ]}
                  />
                </div>

                {viewMode === 'single' && (
                  <div className="flex items-center gap-2">
                    <Text strong>Character:</Text>
                    <Select
                      style={{ minWidth: 240 }}
                      value={selectedCharacterId || undefined}
                      placeholder="Select a character"
                      onChange={handleCharacterChange}
                      options={characterList.map((character) => ({
                        value: character.id,
                        label: character.name,
                      }))}
                    />
                  </div>
                )}

                <Input.Search
                  allowClear
                  placeholder="Search dialogue content"
                  style={{ minWidth: 260, maxWidth: 360 }}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>

              {isDialoguesLoading && <Skeleton active paragraph={{ rows: 4 }} />}

              {isDialoguesError && (
                <Alert
                  type="warning"
                  showIcon
                  message="Couldn't load dialogues"
                  description={
                    singleDialoguesError instanceof Error
                      ? singleDialoguesError.message
                      : 'The backend may not be reachable right now.'
                  }
                />
              )}

              {!isDialoguesLoading && !isDialoguesError && activeDialogueList.length === 0 && (
                <Empty
                  description={
                    viewMode === 'all'
                      ? 'No dialogue lines for this job yet'
                      : 'No dialogue lines for this character yet'
                  }
                />
              )}

              {!isDialoguesLoading &&
                !isDialoguesError &&
                activeDialogueList.length > 0 &&
                filteredDialogueList.length === 0 && (
                  <Empty description="No dialogue lines match your search" />
                )}

              {!isDialoguesLoading && !isDialoguesError && filteredDialogueList.length > 0 && (
                <Table
                  rowKey="id"
                  columns={columns}
                  dataSource={filteredDialogueList}
                  pagination={{ pageSize: 20 }}
                  scroll={{ x: 'max-content' }}
                />
              )}
            </>
          )}
        </>
      )}
    </ProjectShell>
  );
};

export default DialogueEditor;
