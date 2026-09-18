import { useState, useMemo } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  Empty,
  Row,
  Segmented,
  Skeleton,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
  Input,
  Select,
  Spin,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  CustomerServiceOutlined,
  EyeOutlined,
  MergeCellsOutlined,
  AppstoreOutlined,
  UnorderedListOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { useRouter } from 'next/router';
import Link from 'next/link';
import { useQuery, useQueryClient } from 'react-query';
import { apiInstance } from '@utils';
import { useProjectId } from '@hooks/useProjectId';
import { useJobContext } from '@hooks/useJobContext';
import { useAuth } from '../../contexts/AuthContext';
import { ProjectShell } from '@components/ProjectShell';
import CharacterDetailDialog from './CharacterDetailDialog';
import MergeCharacterDialog from './MergeCharacterDialog';
import type { Character, JobCasting, Actor } from '../../types/dubbing';

const { Title, Text } = Typography;
const { Option } = Select;

type ViewMode = 'table' | 'grid';

const ROLE_TAG_COLOR: Record<string, string> = {
  lead: 'gold',
  supporting: 'blue',
  minor: 'default',
};

// `master_match_method` values come straight from the DRF serializer (see
// dubplan-backend's character matching pipeline) — not an enum type in
// dubbing.ts, so this maps the two known string values plus the `null`
// (not-yet-matched) case to a small visual vocabulary.
const MASTER_MATCH_TAG: Record<string, { label: string; color: string }> = {
  new_registry_entry: { label: 'New', color: 'blue' },
  exact_normalized_name: { label: 'Matched', color: 'green' },
  fuzzy_match: { label: 'Fuzzy', color: 'orange' },
};

const Characters = () => {
  const { canManageProjects } = useAuth();
  const projectId = useProjectId();
  const router = useRouter();
  const {
    isLoading: isContextLoading,
    isError: isContextError,
    assetId,
    jobEpisodeMap,
  } = useJobContext(projectId);

  const queryClient = useQueryClient();

  const {
    data: characters,
    isLoading,
    isError,
    error,
  } = useQuery<Character[]>(
    ['characters', assetId],
    () => apiInstance.get('dubbing/character/', { params: { job_asset: assetId } }),
    { enabled: !!assetId }
  );

  const { data: asset } = useQuery<any>(
    ['job_asset', assetId],
    () => apiInstance.get(`core/job_asset/${assetId}/`),
    {
      enabled: !!assetId,
      refetchInterval: (data) => {
        const status = data?.process_data?.profiling_status;
        return status === 'in-progress' ? 3000 : false;
      },
      refetchIntervalInBackground: true,
      onSuccess: (data) => {
        const status = data?.process_data?.profiling_status;
        if (status === 'done') {
          queryClient.invalidateQueries('characters');
        }
      }
    }
  );

  const { data: castings = [] } = useQuery<JobCasting[]>(
    ['job-castings', jobEpisodeMap?.job],
    () => apiInstance.get<any, JobCasting[]>('dubbing/job-casting/', { params: { job: jobEpisodeMap?.job } }),
    { enabled: !!jobEpisodeMap?.job }
  );

  const { data: actors = [] } = useQuery<Actor[]>(
    ['actors'],
    () => apiInstance.get<any, Actor[]>('dubbing/actor/')
  );

  const characterList = useMemo(() => characters ?? [], [characters]);

  // Local View, Search, Filter States
  const [viewMode, setViewMode] = useState<ViewMode>('table');
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [genderFilter, setGenderFilter] = useState('all');
  const [sortKey, setSortKey] = useState('name');

  const [detailCharacter, setDetailCharacter] = useState<Character | null>(null);
  const [mergeCharacter, setMergeCharacter] = useState<Character | null>(null);

  const dubLanguageId = jobEpisodeMap?.dub_language;

  // Client-side search, filtering and sorting
  const filteredCharacters = useMemo(() => {
    let list = [...characterList];

    // 1. Search filter
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter((c) => c.name.toLowerCase().includes(q));
    }

    // 2. Role filter
    if (roleFilter !== 'all') {
      list = list.filter((c) => (c.role_type || '').toLowerCase() === roleFilter);
    }

    // 3. Gender filter
    if (genderFilter !== 'all') {
      list = list.filter((c) => (c.gender || '').toLowerCase() === genderFilter);
    }

    // 4. Sorting
    list.sort((a, b) => {
      if (sortKey === 'dialogue_count') {
        return b.dialogue_count - a.dialogue_count;
      }
      if (sortKey === 'word_count') {
        return b.word_count - a.word_count;
      }
      return a.name.localeCompare(b.name);
    });

    return list;
  }, [characterList, searchQuery, roleFilter, genderFilter, sortKey]);

  const columns: ColumnsType<Character> = useMemo(() => {
    const cols: ColumnsType<Character> = [
      {
        title: 'Name',
        dataIndex: 'name',
        key: 'name',
        render: (name: string, record) => (
          <span>
            <Text strong>{name}</Text>
            {record.is_narrator && (
              <Tag className="ml-2" color="cyan">
                Narrator
              </Tag>
            )}
            {record.has_songs && (
              <Tag className="ml-1" color="purple" icon={<CustomerServiceOutlined />}>
                Has songs
              </Tag>
            )}
          </span>
        ),
      },
      {
        title: 'Status',
        key: 'status',
        render: (_, record) => {
          const hasCasting = castings.some((c) => c.character === record.id);
          return (
            <Tag color={hasCasting ? 'green' : 'warning'} className="font-semibold text-xs px-2 py-0.5 !m-0">
              {hasCasting ? 'Assigned' : 'Unassigned'}
            </Tag>
          );
        },
      },
      {
        title: 'Assigned Actor',
        key: 'actor',
        render: (_, record) => {
          const casting = castings.find((c) => c.character === record.id);
          const assignedActor = casting ? actors.find((a: Actor) => a.id === casting.actor) : null;
          if (assignedActor) {
            return <span className="font-semibold text-gray-800">{assignedActor.name}</span>;
          }
          return canManageProjects ? (
            <Link href={`/project/${projectId}/casting`} onClick={(e: React.MouseEvent) => e.stopPropagation()}>
              <Button size="small" type="primary" className="text-xs h-7 font-bold bg-amber-500 hover:bg-amber-600 border-0">
                Cast Actor
              </Button>
            </Link>
          ) : (
            <Text type="secondary" className="text-xs italic">Unassigned</Text>
          );
        },
      },
    ];

    if (canManageProjects) {
      cols.push(
        {
          title: 'Base Rate',
          key: 'base_rate',
          align: 'right',
          render: (_, record) => {
            const casting = castings.find((c) => c.character === record.id);
            const assignedActor = casting ? actors.find((a: Actor) => a.id === casting.actor) : null;
            return assignedActor?.cost_per_hour != null ? `₹${assignedActor.cost_per_hour}/hr` : '—';
          },
        },
        {
          title: 'Est. Cost',
          key: 'est_cost',
          align: 'right',
          render: (_, record) => {
            return record.estimated_cost != null ? `₹${record.estimated_cost.toLocaleString()}` : '—';
          },
        }
      );
    }

    cols.push(
      {
        title: 'Role',
        dataIndex: 'role_type',
        key: 'role_type',
        render: (role: Character['role_type']) => (
          <Tag color={role ? ROLE_TAG_COLOR[role] ?? 'default' : 'default'} className="capitalize font-semibold">
            {role ?? 'Unassigned'}
          </Tag>
        ),
      },
      {
        title: 'Gender / Age',
        key: 'gender_age',
        render: (_, record) => `${record.gender ?? '—'} / ${record.age_range ?? '—'}`,
      },
      {
        title: 'Lines / Words',
        key: 'lines_words',
        align: 'right',
        render: (_, record) => `${record.dialogue_count || 0} lines / ${record.word_count || 0} words`,
      },
      {
        title: 'Actions',
        key: 'actions',
        render: (_, record) => (
          <Space onClick={(e) => e.stopPropagation()}>
            <Tooltip title="View details">
              <Button
                size="small"
                icon={<EyeOutlined />}
                onClick={() => setDetailCharacter(record)}
              />
            </Tooltip>
            {canManageProjects && (
              <Tooltip title={record.master_character ? 'Merge into another character' : 'Not linked to a registry entry yet'}>
                <Button
                  size="small"
                  icon={<MergeCellsOutlined />}
                  disabled={!record.master_character}
                  onClick={() => setMergeCharacter(record)}
                />
              </Tooltip>
            )}
          </Space>
        ),
      }
    );

    return cols;
  }, [canManageProjects, castings, actors, projectId]);

  return (
    <ProjectShell projectId={projectId} activeTab="characters">
      <Title level={4} className="!mt-0">
        Characters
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
          {isLoading && <Skeleton active paragraph={{ rows: 4 }} />}

          {isError && (
            <Alert
              type="warning"
              showIcon
              message="Couldn't load characters"
              description={
                error instanceof Error
                  ? error.message
                  : 'The backend may not be reachable right now.'
              }
            />
          )}

          {!isLoading && !isError && characterList.length === 0 && (
            <Empty description="No characters yet — parse a script from the Script tab first" />
          )}

          {!isLoading && !isError && characterList.length > 0 && (
            <>
              {/* HIGH DENSITY TOOLBAR LINE */}
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3.5 mb-3.5 bg-white p-3 rounded-xl border border-gray-100 shadow-xs">
                {/* Search, Filter & Counts */}
                <div className="flex flex-wrap items-center gap-2 flex-1 w-full sm:w-auto text-xs">
                  <Input
                    prefix={<SearchOutlined className="text-gray-400" />}
                    placeholder="Search characters..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    allowClear
                    size="small"
                    style={{ width: 170 }}
                  />
                  <Select
                    value={roleFilter}
                    onChange={setRoleFilter}
                    size="small"
                    style={{ width: 110 }}
                    placeholder="Role"
                  >
                    <Option value="all">All Roles</Option>
                    <Option value="lead">Lead</Option>
                    <Option value="supporting">Supporting</Option>
                    <Option value="minor">Minor</Option>
                  </Select>
                  <Select
                    value={genderFilter}
                    onChange={setGenderFilter}
                    size="small"
                    style={{ width: 110 }}
                    placeholder="Gender"
                  >
                    <Option value="all">All Genders</Option>
                    <Option value="male">Male</Option>
                    <Option value="female">Female</Option>
                  </Select>
                  <Select
                    value={sortKey}
                    onChange={setSortKey}
                    size="small"
                    style={{ width: 130 }}
                    placeholder="Sort By"
                  >
                    <Option value="name">Name (A-Z)</Option>
                    <Option value="dialogue_count">Lines Count</Option>
                    <Option value="word_count">Word Count</Option>
                  </Select>
                  <Tag color="blue" className="!m-0 text-xs font-semibold px-2 py-0.5 shrink-0">
                    {filteredCharacters.length} characters extracted
                  </Tag>
                  {asset?.process_data?.profiling_status === 'in-progress' && (
                    <Tag color="processing" className="!m-0 text-xs font-semibold px-2 py-0.5 shrink-0 flex items-center gap-1.5 animate-pulse">
                      <Spin size="small" /> AI Video Profiling in progress...
                    </Tag>
                  )}
                </div>

                {/* View Mode Toggle (Grid/Table with Icons) */}
                <Segmented
                  value={viewMode}
                  onChange={(value) => setViewMode(value as ViewMode)}
                  size="small"
                  options={[
                    {
                      label: (
                        <Tooltip title="Table list">
                          <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', height: '100%', verticalAlign: 'middle' }}>
                            <UnorderedListOutlined style={{ fontSize: 13 }} />
                          </span>
                        </Tooltip>
                      ),
                      value: 'table',
                    },
                    {
                      label: (
                        <Tooltip title="Grid cards">
                          <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', height: '100%', verticalAlign: 'middle' }}>
                            <AppstoreOutlined style={{ fontSize: 13 }} />
                          </span>
                        </Tooltip>
                      ),
                      value: 'grid',
                    },
                  ]}
                />
              </div>

              {/* LIST TABLE VIEW */}
              {viewMode === 'table' && (
                <Table
                  rowKey="id"
                  columns={columns}
                  dataSource={filteredCharacters}
                  pagination={false}
                  bordered
                  size="small"
                  scroll={{ x: 'max-content' }}
                  onRow={(record) => ({
                    onClick: () =>
                      router.push(`/project/${projectId}/dialogues?character=${record.id}`),
                    className: 'cursor-pointer',
                  })}
                />
              )}

              {/* HIGH DENSITY GRID CARDS VIEW */}
              {viewMode === 'grid' && (
                <Row gutter={[12, 12]}>
                  {filteredCharacters.map((character) => {
                    const matchTag = character.master_match_method
                      ? MASTER_MATCH_TAG[character.master_match_method]
                      : undefined;
                    const casting = castings.find((c) => c.character === character.id);
                    const assignedActor = casting ? actors.find((a: Actor) => a.id === casting.actor) : null;
                    return (
                      <Col key={character.id} xs={24} sm={12} md={8} lg={6}>
                        <Card
                          size="small"
                          className="shadow-xs border-gray-100 hover:border-amber-200 transition-all duration-150 h-full flex flex-col justify-between"
                          bodyStyle={{ padding: '12px' }}
                        >
                          <div className="space-y-2">
                            {/* Card Heading Header */}
                            <div className="flex justify-between items-start gap-2">
                              <Text strong className="text-sm block truncate" title={character.name}>
                                {character.name}
                              </Text>
                              {matchTag && (
                                <Tag color={matchTag.color} className="text-[9px] leading-none px-1 py-0.5 !m-0">
                                  {matchTag.label}
                                </Tag>
                              )}
                            </div>

                            {/* Logical grouped metadata line: Role • Gender • Age */}
                            <div className="text-[10px] text-gray-500 font-semibold truncate capitalize">
                              {character.role_type || 'unassigned'} · {character.gender ?? '—'} · {character.age_range ?? '—'}
                            </div>

                            {/* Dialogue metrics compactness line */}
                            <div className="text-xs text-gray-700 flex justify-between items-center flex-wrap gap-1 pb-1">
                              <span>
                                <strong>{character.dialogue_count}</strong> lines · <strong>{character.word_count}</strong> words
                              </span>
                              <Space size={2} className="flex-wrap">
                                {character.is_narrator && <Tag color="cyan" className="text-[9px] leading-none px-1.5 py-0.5 !m-0">Narrator</Tag>}
                                {character.has_songs && <Tag color="purple" icon={<CustomerServiceOutlined style={{ fontSize: 9 }} />} className="text-[9px] leading-none px-1.5 py-0.5 !m-0">Songs</Tag>}
                              </Space>
                            </div>

                            {/* ASSIGNED VS UNASSIGNED BRAND-CONSISTENT PROFILE */}
                            {casting ? (
                              <div className="bg-slate-50 p-2 rounded border border-gray-100/70 text-[11px] space-y-1">
                                <div className="flex justify-between items-center text-[10px]">
                                  <span className="text-gray-400">Assigned Actor:</span>
                                  <Tag color="green" className="!m-0 text-[9px] leading-none px-1.5 py-0.5 font-semibold">Assigned</Tag>
                                </div>
                                <div className="font-bold text-gray-800 truncate" title={assignedActor?.name || undefined}>
                                  {assignedActor?.name || 'Assigned'}
                                </div>
                                {canManageProjects && (
                                  <div className="text-[10px] text-gray-500 flex justify-between items-center pt-0.5">
                                    <span>Base Rate:</span>
                                    <span className="font-bold text-gray-700">₹{assignedActor?.cost_per_hour || '—'}/hr</span>
                                  </div>
                                )}
                              </div>
                            ) : (
                              <div className="bg-orange-50/20 p-2 rounded border border-orange-100/60 text-[11px] space-y-1">
                                <div className="flex justify-between items-center text-[10px]">
                                  <span className="text-gray-400">Assigned Actor:</span>
                                  <Tag color="warning" className="!m-0 text-[9px] leading-none px-1.5 py-0.5 font-bold">Unassigned</Tag>
                                </div>
                                {canManageProjects ? (
                                  <div className="flex justify-center pt-0.5">
                                    <Link href={`/project/${projectId}/casting`} onClick={(e: React.MouseEvent) => e.stopPropagation()}>
                                      <Button size="small" type="primary" className="text-[10px] h-6 font-bold bg-amber-500 hover:bg-amber-600 border-0 flex items-center justify-center px-3 rounded" style={{ width: 'fit-content' }}>
                                        Cast Actor
                                      </Button>
                                    </Link>
                                  </div>
                                ) : (
                                  <div className="flex justify-center pt-1 pb-0.5">
                                    <Text type="secondary" className="text-[10px] italic">No Assigned Actor</Text>
                                  </div>
                                )}
                              </div>
                            )}

                            {/* Estimated Cost compactly */}
                            {canManageProjects && character.estimated_cost != null && (
                              <div className="text-[11px] text-gray-500 pt-2 border-t border-t-gray-100/70 flex justify-between items-center">
                                <span>Est. Cost:</span>
                                <span className="font-bold text-green-700">₹{character.estimated_cost.toLocaleString()}</span>
                              </div>
                            )}
                          </div>

                          {/* Snug Action Buttons at bottom-right corner */}
                          <div className="flex justify-end gap-1.5 pt-2 border-t border-t-gray-100/50 mt-2">
                            <Tooltip title="View Details">
                              <Button
                                size="small"
                                icon={<EyeOutlined />}
                                onClick={() => setDetailCharacter(character)}
                                className="flex items-center justify-center bg-white hover:border-amber-400"
                              />
                            </Tooltip>
                            {canManageProjects && (
                              <Tooltip title={character.master_character ? 'Merge character' : 'Unmatched'}>
                                <Button
                                  size="small"
                                  icon={<MergeCellsOutlined />}
                                  disabled={!character.master_character}
                                  onClick={() => setMergeCharacter(character)}
                                  className="flex items-center justify-center bg-white"
                                />
                              </Tooltip>
                            )}
                          </div>
                        </Card>
                      </Col>
                    );
                  })}
                </Row>
              )}
            </>
          )}
        </>
      )}

      <CharacterDetailDialog
        open={!!detailCharacter}
        character={detailCharacter}
        onClose={() => setDetailCharacter(null)}
      />

      <MergeCharacterDialog
        open={!!mergeCharacter}
        character={mergeCharacter}
        dubLanguageId={dubLanguageId}
        onClose={() => setMergeCharacter(null)}
      />
    </ProjectShell>
  );
};

export default Characters;
