import React from 'react';
import { Alert, Descriptions, Empty, List, Modal, Skeleton, Space, Statistic, Tag, Typography, Row, Col, Card } from 'antd';
import { CustomerServiceOutlined } from '@ant-design/icons';
import { useQuery } from 'react-query';
import { apiInstance } from '@utils';
import { useAuth } from '../../contexts/AuthContext';
import type { Character, Dialogue } from '../../types/dubbing';

const { Text } = Typography;

interface CharacterDetailDialogProps {
  open: boolean;
  character: Character | null;
  onClose: () => void;
}

const ROLE_TAG_COLOR: Record<string, string> = {
  lead: 'gold',
  supporting: 'blue',
  minor: 'default',
};

const CharacterDetailDialog = ({ open, character, onClose }: CharacterDetailDialogProps) => {
  const { canManageProjects } = useAuth();
  const {
    data: dialogues,
    isLoading,
    isError,
    error,
  } = useQuery<Dialogue[]>(
    ['character-dialogues', character?.id],
    () => apiInstance.get('dubbing/dialogue/', { params: { character: character?.id } }),
    { enabled: open && !!character?.id }
  );

  const dialogueList = dialogues ?? [];

  return (
    <Modal 
      open={open} 
      onCancel={onClose} 
      onOk={onClose} 
      okText="Close" 
      cancelButtonProps={{ style: { display: 'none' } }} 
      title={<span className="text-base font-bold text-gray-800">Character Profile: {character?.name}</span>} 
      width={650}
      destroyOnClose
    >
      {character && (
        <div className="space-y-3.5 pt-1">
          {/* SECTION 1: PROFILE DETAILS GROUP */}
          <Card size="small" title={<span className="text-xs font-bold text-gray-500 uppercase">Profile Details</span>} className="shadow-xs border-gray-100">
            <Row gutter={[16, 12]} className="text-xs">
              <Col span={8}>
                <span className="text-gray-400 block mb-0.5">Role Type</span>
                <Tag color={character.role_type ? ROLE_TAG_COLOR[character.role_type] ?? 'default' : 'default'} className="!m-0 capitalize font-semibold px-2 py-0.5">
                  {character.role_type ?? 'Unassigned'}
                </Tag>
              </Col>
              <Col span={8}>
                <span className="text-gray-400 block mb-0.5">Gender</span>
                <span className="font-semibold text-gray-800">{character.gender ?? '—'}</span>
              </Col>
              <Col span={8}>
                <span className="text-gray-400 block mb-0.5">Age Range</span>
                <span className="font-semibold text-gray-800">{character.age_range ?? '—'}</span>
              </Col>
              <Col span={8}>
                <span className="text-gray-400 block mb-0.5">Voice Tone</span>
                <span className="font-semibold text-gray-800">{character.tone ?? '—'}</span>
              </Col>
              <Col span={16}>
                <span className="text-gray-400 block mb-0.5">Personality Description</span>
                <span className="font-semibold text-gray-800 block truncate" title={character.personality || undefined}>
                  {character.personality ?? 'No personality details provided.'}
                </span>
              </Col>
            </Row>
          </Card>

          {/* SECTION 1b: AI VIDEO PROFILING (ENRICHED) */}
          {(character.appearance || character.clothing || character.video_confidence != null || character.visible_in_video !== undefined) && (
            <Card 
              size="small" 
              title={<span className="text-xs font-bold text-indigo-600 uppercase flex items-center gap-1.5">AI Video Profiling (Enriched)</span>} 
              className="shadow-xs border-indigo-100 bg-indigo-50/10"
            >
              <Row gutter={[16, 12]} className="text-xs">
                {character.visible_in_video === false ? (
                  <Col span={24}>
                    <Tag color="red" className="font-semibold text-xs px-2 py-0.5">Not visible in uploaded video clips</Tag>
                  </Col>
                ) : (
                  <>
                    {character.appearance && (
                      <Col span={12}>
                        <span className="text-indigo-400 block mb-0.5 font-medium">Appearance</span>
                        <span className="font-semibold text-gray-800 block truncate" title={character.appearance}>{character.appearance}</span>
                      </Col>
                    )}
                    {character.clothing && (
                      <Col span={12}>
                        <span className="text-indigo-400 block mb-0.5 font-medium">Clothing</span>
                        <span className="font-semibold text-gray-800 block truncate" title={character.clothing}>{character.clothing}</span>
                      </Col>
                    )}
                    {character.video_confidence != null && (
                      <Col span={12}>
                        <span className="text-indigo-400 block mb-0.5 font-medium">Profiling Confidence</span>
                        <Tag color="indigo" className="font-bold text-xs px-1.5 py-0.5 !m-0">
                          {(character.video_confidence * 100).toFixed(0)}% Match
                        </Tag>
                      </Col>
                    )}
                    {character.visible_in_video && (
                      <Col span={12}>
                        <span className="text-indigo-400 block mb-0.5 font-medium">Video Presence</span>
                        <Tag color="success" className="font-semibold text-xs px-1.5 py-0.5 !m-0">Visible in Clips</Tag>
                      </Col>
                    )}
                  </>
                )}
              </Row>
            </Card>
          )}

          {/* SECTION 2: METRIC STATISTICS GROUP */}
          <div className={canManageProjects ? "grid grid-cols-3 gap-3" : "grid grid-cols-2 gap-3"}>
            <Card size="small" className="shadow-xs border-gray-100" bodyStyle={{ padding: '10px 12px' }}>
              <Statistic title={<span className="text-[10px] text-gray-400 font-bold uppercase block">Lines count</span>} value={character.dialogue_count} />
            </Card>
            <Card size="small" className="shadow-xs border-gray-100" bodyStyle={{ padding: '10px 12px' }}>
              <Statistic title={<span className="text-[10px] text-gray-400 font-bold uppercase block">Word Count</span>} value={character.word_count} />
            </Card>
            {canManageProjects && (
              <Card size="small" className="shadow-xs border-gray-100" bodyStyle={{ padding: '10px 12px' }}>
                <Statistic 
                  title={<span className="text-[10px] text-gray-400 font-bold uppercase block">Est. Cost</span>} 
                  value={character.estimated_cost ?? '—'} 
                  precision={character.estimated_cost != null ? 2 : undefined} 
                  prefix={character.estimated_cost != null ? '₹' : ''}
                />
              </Card>
            )}
          </div>

          {/* SECTION 3: DIALOGUE LINES GROUP */}
          <Card size="small" title={<span className="text-xs font-bold text-gray-500 uppercase">Dialogue Lines List ({dialogueList.length})</span>} className="shadow-xs border-gray-100">
            <div style={{ maxHeight: 240, overflowY: 'auto' }} className="pr-1 space-y-2">
              {isLoading && <Skeleton active paragraph={{ rows: 3 }} />}

              {isError && (
                <Alert
                  type="warning"
                  showIcon
                  message="Couldn't load dialogue lines"
                  description={
                    error instanceof Error ? error.message : 'The backend may not be reachable right now.'
                  }
                />
              )}

              {!isLoading && !isError && dialogueList.length === 0 && (
                <Empty description="No dialogue lines found for this character." />
              )}

              {!isLoading && !isError && dialogueList.length > 0 && (
                <List
                  size="small"
                  dataSource={dialogueList}
                  renderItem={(line) => (
                    <div className="py-2 border-b border-b-gray-50 last:border-0 text-xs">
                      <div className="flex justify-between items-center mb-1.5 flex-wrap gap-2">
                        <Space size={6} className="flex-wrap">
                          <span className="font-semibold text-gray-500 bg-gray-50 px-1.5 py-0.5 rounded text-[10px]">
                            Line #{line.line_number}
                          </span>
                          <span className="text-gray-400 text-[10px]">{line.word_count} words</span>
                          {line.is_song && (
                            <Tag color="purple" icon={<CustomerServiceOutlined style={{ fontSize: 9 }} />} className="text-[10px] leading-none px-1.5 py-0.5">
                              Song
                            </Tag>
                          )}
                          {line.emotional_tag && (
                            <Tag color="geekblue" className="text-[10px] leading-none px-1.5 py-0.5 capitalize">
                              {line.emotional_tag}
                            </Tag>
                          )}
                        </Space>
                        <Tag color={line.recorded ? 'green' : 'default'} className="!m-0 text-[10px] leading-none px-1.5 py-0.5">
                          {line.recorded ? 'Recorded' : 'Not recorded'}
                        </Tag>
                      </div>
                      <div className="text-gray-700 italic pl-1 leading-relaxed">&ldquo;{line.content}&rdquo;</div>
                    </div>
                  )}
                />
              )}
            </div>
          </Card>
        </div>
      )}
    </Modal>
  );
};

export default CharacterDetailDialog;
