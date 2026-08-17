import { useMemo, useState } from 'react';
import { Alert, Button, Empty, List, message, Modal, Select, Skeleton, Space, Tag, Typography } from 'antd';
import { MergeCellsOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from 'react-query';
import { apiInstance } from '@utils';
import type { Character, DuplicateCandidate, LanguageMasterCharacter } from '../../types/dubbing';

const { Text } = Typography;

interface MergeCharacterDialogProps {
  open: boolean;
  character: Character | null;
  dubLanguageId?: string;
  onClose: () => void;
}

interface MergePayload {
  keep: string;
  discard: string;
}

// Folds this Character's current `master_character` registry entry into a
// different, more-canonical `LanguageMasterCharacter` — either one of the
// backend's auto-detected duplicate candidates, or any entry picked manually
// via search. This operates on the language-master REGISTRY (shared across
// the whole series/dub-language), not on the per-project Character row
// itself — see dubbing/language-master-character/merge/ on the backend.
const MergeCharacterDialog = ({ open, character, dubLanguageId, onClose }: MergeCharacterDialogProps) => {
  const queryClient = useQueryClient();
  const [selectedTargetId, setSelectedTargetId] = useState<string | undefined>(undefined);

  const masterCharacterId = character?.master_character ?? undefined;

  const {
    data: duplicates,
    isLoading: isLoadingDuplicates,
    isError: isErrorDuplicates,
  } = useQuery<DuplicateCandidate[]>(
    ['language-master-character-duplicates', dubLanguageId],
    () =>
      apiInstance.get('dubbing/language-master-character/duplicates/', {
        params: { series_dub_language: dubLanguageId },
      }),
    { enabled: open && !!dubLanguageId && !!masterCharacterId }
  );

  const {
    data: allMasters,
    isLoading: isLoadingMasters,
    isError: isErrorMasters,
  } = useQuery<LanguageMasterCharacter[]>(
    ['language-master-character-list', dubLanguageId],
    () =>
      apiInstance.get('dubbing/language-master-character/', {
        params: { series_dub_language: dubLanguageId },
      }),
    { enabled: open && !!dubLanguageId }
  );

  const masterList = allMasters ?? [];
  const currentMaster = masterList.find((m) => m.id === masterCharacterId);

  // A `DuplicateCandidate` pairs two registry entries with a similarity
  // score, symmetrically — this character's master entry could show up as
  // either side of the pair, so both are checked and the "other" one is
  // what's actually offered as a merge target.
  const suggestions = useMemo(() => {
    const list = duplicates ?? [];
    return list
      .filter((d) => d.character.id === masterCharacterId || d.candidate.id === masterCharacterId)
      .map((d) => ({
        target: d.character.id === masterCharacterId ? d.candidate : d.character,
        score: d.score,
      }));
  }, [duplicates, masterCharacterId]);

  const manualOptions = masterList
    .filter((m) => m.id !== masterCharacterId)
    .map((m) => ({ value: m.id, label: m.canonical_name }));

  const mergeMutation = useMutation<LanguageMasterCharacter, unknown, MergePayload>(
    (payload) => apiInstance.post('dubbing/language-master-character/merge/', payload),
    {
      onSuccess: () => {
        message.success('Characters merged');
        queryClient.invalidateQueries(['characters']);
        queryClient.invalidateQueries(['language-master-character-duplicates', dubLanguageId]);
        queryClient.invalidateQueries(['language-master-character-list', dubLanguageId]);
        setSelectedTargetId(undefined);
        onClose();
      },
      onError: () => {
        message.error("Couldn't merge these characters — please try again");
      },
    }
  );

  const handleMerge = (targetId: string) => {
    if (!masterCharacterId) return;
    mergeMutation.mutate({ keep: targetId, discard: masterCharacterId });
  };

  const handleClose = () => {
    setSelectedTargetId(undefined);
    onClose();
  };

  const isLoading = isLoadingDuplicates || isLoadingMasters;
  const isError = isErrorDuplicates || isErrorMasters;

  return (
    <Modal
      open={open}
      onCancel={handleClose}
      title={`Merge "${character?.name ?? ''}"`}
      footer={null}
      width={560}
    >
      {!masterCharacterId && (
        <Alert
          type="info"
          showIcon
          message="Nothing to merge yet"
          description="This character isn't linked to a language-master registry entry yet, so there's nothing to fold into another entry."
        />
      )}

      {masterCharacterId && (
        <>
          <Text type="secondary">
            Current registry entry: <Text strong>{currentMaster?.canonical_name ?? character?.name}</Text>
          </Text>

          {isLoading && <Skeleton active paragraph={{ rows: 3 }} className="mt-3" />}

          {isError && (
            <Alert
              type="warning"
              showIcon
              className="mt-3"
              message="Couldn't load merge candidates"
              description="The backend may not be reachable right now."
            />
          )}

          {!isLoading && !isError && (
            <>
              <div className="mt-3 mb-1">
                <Text strong>Suggested duplicates</Text>
              </div>

              {suggestions.length === 0 && (
                <Empty description="No automatic duplicate candidates found" />
              )}

              {suggestions.length > 0 && (
                <List
                  size="small"
                  dataSource={suggestions}
                  renderItem={(item) => (
                    <List.Item
                      key={item.target.id}
                      actions={[
                        <Button
                          key="merge"
                          size="small"
                          icon={<MergeCellsOutlined />}
                          loading={mergeMutation.isLoading && mergeMutation.variables?.keep === item.target.id}
                          onClick={() => handleMerge(item.target.id)}
                        >
                          Merge into this
                        </Button>,
                      ]}
                    >
                      <Space>
                        <Text>{item.target.canonical_name}</Text>
                        <Tag color="blue">{Math.round(item.score * 100)}% match</Tag>
                      </Space>
                    </List.Item>
                  )}
                />
              )}

              <div className="mt-4 mb-1">
                <Text strong>Or pick manually</Text>
              </div>
              <Space.Compact style={{ width: '100%' }}>
                <Select
                  showSearch
                  placeholder="Search registry entries"
                  style={{ width: '100%' }}
                  value={selectedTargetId}
                  onChange={setSelectedTargetId}
                  optionFilterProp="label"
                  options={manualOptions}
                />
                <Button
                  type="primary"
                  disabled={!selectedTargetId}
                  loading={mergeMutation.isLoading && mergeMutation.variables?.keep === selectedTargetId}
                  onClick={() => selectedTargetId && handleMerge(selectedTargetId)}
                >
                  Merge
                </Button>
              </Space.Compact>
            </>
          )}
        </>
      )}
    </Modal>
  );
};

export default MergeCharacterDialog;
