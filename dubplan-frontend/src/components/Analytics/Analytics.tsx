import { CheckCircleOutlined, WarningOutlined } from '@ant-design/icons';
import { Alert, Card, Col, Empty, Progress, Row, Skeleton, Statistic, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useMemo } from 'react';
import { useQueries, useQuery } from 'react-query';
import type { UseQueryResult } from 'react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiInstance } from '@utils';
import { useProjectId } from '@hooks/useProjectId';
import { useJobContext } from '@hooks/useJobContext';
import { useAuth } from '../../contexts/AuthContext';
import { ProjectShell } from '@components/ProjectShell';
import type {
  Character,
  CostSummaryRow,
  Dialogue,
  EstimationLog,
  JobCostSummary,
  RecordingSession,
} from '../../types/dubbing';

const { Title } = Typography;

const columns: ColumnsType<CostSummaryRow> = [
  { title: 'Character', dataIndex: 'character_name', key: 'character_name' },
  { title: 'Actor', dataIndex: 'actor_name', key: 'actor_name' },
  { title: 'Dialogue Count', dataIndex: 'dialogue_count', key: 'dialogue_count', align: 'right' },
  {
    title: 'Rate / Line',
    dataIndex: 'rate_per_line',
    key: 'rate_per_line',
    align: 'right',
    render: (value: number) => value.toFixed(2),
  },
  {
    title: 'Estimated Cost',
    dataIndex: 'estimated_cost',
    key: 'estimated_cost',
    align: 'right',
    render: (value: number) => value.toFixed(2),
  },
];

// Renders a completion percentage's "on track" vs "needs attention" icon,
// matching the old app's ≥50%-is-fine convention (product's call, not a
// hard SLA — just a quick visual cue on the stat card).
const CompletionIcon = ({ percent }: { percent: number }) =>
  percent >= 50 ? (
    <CheckCircleOutlined style={{ color: '#3f8600' }} />
  ) : (
    <WarningOutlined style={{ color: '#faad14' }} />
  );

// Analytics tab: cost-summary stat cards, completion-percentage stat cards,
// a per-character cost bar chart plus an estimated-vs-actual-duration and a
// word-count-vs-cost comparison chart (Recharts), the underlying cost
// table, an estimation-log list, and time-tracking stats. Follows the same
// isContextLoading/isContextError-first guard as Characters.tsx /
// DialogueEditor.tsx.
const Analytics = () => {
  const projectId = useProjectId();
  const { canManageProjects } = useAuth();
  const {
    isLoading: isContextLoading,
    isError: isContextError,
    jobId,
    assetId,
  } = useJobContext(projectId);

  const {
    data: costSummary,
    isLoading,
    isError,
    error,
  } = useQuery<JobCostSummary>(
    ['cost-summary', jobId],
    () => apiInstance.get(`core/job/${jobId}/cost-summary/`),
    { enabled: !!jobId && canManageProjects }
  );

  const perCharacter = costSummary?.per_character ?? [];
  const variance = costSummary
    ? Number(costSummary.total_actual_cost) - Number(costSummary.total_estimated_cost)
    : 0;
  const timeTracking = costSummary?.time_tracking;
  const timePercent =
    timeTracking && timeTracking.total_estimated_minutes > 0
      ? Math.round((timeTracking.total_actual_minutes / timeTracking.total_estimated_minutes) * 100)
      : 0;

  // --- Completion percentages -------------------------------------------
  // Session Completion % = completed recording sessions / total sessions
  // for this job.
  const {
    data: sessions,
    isLoading: isSessionsLoading,
    isError: isSessionsError,
  } = useQuery<RecordingSession[]>(
    ['recording-session', jobId],
    () => apiInstance.get('dubbing/recording-session/', { params: { job: jobId } }),
    { enabled: !!jobId }
  );
  const sessionList = sessions ?? [];
  const totalSessions = sessionList.length;
  const completedSessions = sessionList.filter((session) => session.status === 'completed').length;
  const sessionCompletionPercent =
    totalSessions > 0 ? Math.round((completedSessions / totalSessions) * 100) : 0;

  // Script/Dialogue Completion % = recorded dialogue lines / total dialogue
  // lines across every character in the job asset. `dubbing/dialogue/`
  // only filters by `character` (and `recorded`), so the total comes from
  // each Character's own `dialogue_count`, and the recorded count is
  // fetched per-character (in parallel) using `?recorded=true` to keep
  // each response small.
  const {
    data: characters,
    isLoading: isCharactersLoading,
    isError: isCharactersError,
  } = useQuery<Character[]>(
    ['characters', assetId],
    () => apiInstance.get('dubbing/character/', { params: { job_asset: assetId } }),
    { enabled: !!assetId }
  );
  const characterList = useMemo(() => characters ?? [], [characters]);

  const recordedDialogueQueries = useQueries(
    characterList.map((character) => ({
      queryKey: ['dialogue-recorded-count', character.id],
      queryFn: () =>
        apiInstance.get<any, Dialogue[]>('dubbing/dialogue/', {
          params: { character: character.id, recorded: true },
        }),
      enabled: !!character.id,
    }))
  ) as UseQueryResult<Dialogue[]>[];

  const isDialogueCompletionLoading = recordedDialogueQueries.some((query) => query.isLoading);
  const isDialogueCompletionError = recordedDialogueQueries.some((query) => query.isError);

  const totalDialogues = characterList.reduce((sum, character) => sum + character.dialogue_count, 0);
  const recordedDialogues = recordedDialogueQueries.reduce(
    (sum, query) => sum + (query.data?.length ?? 0),
    0
  );
  const dialogueCompletionPercent =
    totalDialogues > 0 ? Math.round((recordedDialogues / totalDialogues) * 100) : 0;

  const isCompletionLoading = isSessionsLoading || isCharactersLoading || isDialogueCompletionLoading;
  const isCompletionError = isSessionsError || isCharactersError || isDialogueCompletionError;

  // --- Estimation log ------------------------------------------------
  // Nothing writes to this table automatically yet (see plan doc), so it
  // may well be empty — every render path below handles that gracefully.
  const {
    data: estimationLogs,
    isLoading: isEstimationLoading,
    isError: isEstimationError,
    error: estimationError,
  } = useQuery<EstimationLog[]>(
    ['estimation-log', jobId],
    () => apiInstance.get('dubbing/estimation-log/', { params: { job: jobId } }),
    { enabled: !!jobId }
  );
  const estimationLogList = estimationLogs ?? [];

  const characterNameMap = useMemo(
    () => new Map(characterList.map((character) => [character.id, character.name])),
    [characterList]
  );
  const characterWordCountMap = useMemo(
    () => new Map(characterList.map((character) => [character.id, character.word_count])),
    [characterList]
  );

  const estimationChartData = estimationLogList.map((log) => ({
    name: (log.character && characterNameMap.get(log.character)) || log.character || 'Unknown',
    estimated: log.estimated_minutes ?? 0,
    actual: log.actual_minutes ?? 0,
  }));

  // `CostSummaryRow` doesn't carry `word_count`, so it's merged in from the
  // characters list (fetched above for the dialogue-completion stat) by
  // `character_id`. This chart is gated on `perCharacter.length > 0` (same
  // condition as the existing cost chart below), so — unlike the
  // estimation-log chart — it's guaranteed to render real data whenever
  // casting cost data exists, regardless of whether EstimationLog rows do.
  const wordCountVsCostData = perCharacter.map((row) => ({
    name: row.character_name,
    word_count: characterWordCountMap.get(row.character_id) ?? 0,
    estimated_cost: row.estimated_cost,
  }));

  const estimationColumns: ColumnsType<EstimationLog> = [
    {
      title: 'Character',
      dataIndex: 'character',
      key: 'character',
      render: (id: string | null) => (id && characterNameMap.get(id)) || id || '—',
    },
    {
      title: 'Language',
      dataIndex: 'language',
      key: 'language',
      render: (value: string | null) => value || '—',
    },
    {
      title: 'Genre',
      dataIndex: 'genre',
      key: 'genre',
      render: (value: string | null) => value || '—',
    },
    {
      title: 'Estimated (min)',
      dataIndex: 'estimated_minutes',
      key: 'estimated_minutes',
      align: 'right',
      render: (value: number | null) => value ?? '—',
    },
    {
      title: 'Actual (min)',
      dataIndex: 'actual_minutes',
      key: 'actual_minutes',
      align: 'right',
      render: (value: number | null) => value ?? '—',
    },
    {
      title: 'Deviation',
      dataIndex: 'deviation',
      key: 'deviation',
      align: 'right',
      render: (deviation: number | null) => {
        if (deviation === null || deviation === undefined) return <Tag>—</Tag>;
        const isLarge = Math.abs(deviation) >= 5;
        return <Tag color={isLarge ? 'error' : 'success'}>{deviation.toFixed(1)}</Tag>;
      },
    },
  ];

  return (
    <ProjectShell projectId={projectId} activeTab="analytics">
      <Title level={4} className="!mt-0">
        Analytics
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
          {/* FINANCIAL STATS (Only visible to managers/admins) */}
          {canManageProjects && (
            <>
              {isLoading && <Skeleton active paragraph={{ rows: 2 }} className="mb-4" />}
              {isError && (
                <Alert
                  type="warning"
                  showIcon
                  className="mb-4"
                  message="Couldn't load cost summary"
                  description={
                    error instanceof Error
                      ? error.message
                      : 'The backend may not be reachable right now.'
                  }
                />
              )}
              {!isLoading && !isError && costSummary && (
                <Row gutter={16} className="mb-4">
                  <Col span={6}>
                    <Card>
                      <Statistic
                        title="Total Estimated Cost"
                        value={costSummary.total_estimated_cost}
                        precision={2}
                        prefix="$"
                      />
                    </Card>
                  </Col>
                  <Col span={6}>
                    <Card>
                      <Statistic
                        title="Total Actual Cost"
                        value={costSummary.total_actual_cost}
                        precision={2}
                        prefix="$"
                      />
                    </Card>
                  </Col>
                  <Col span={6}>
                    <Card>
                      <Statistic title="Characters Cast" value={costSummary.total_characters_cast} />
                    </Card>
                  </Col>
                  <Col span={6}>
                    <Card>
                      <Statistic
                        title="Variance (Actual − Estimated)"
                        value={variance}
                        precision={2}
                        prefix="$"
                        valueStyle={{ color: variance > 0 ? '#cf1322' : '#3f8600' }}
                      />
                    </Card>
                  </Col>
                </Row>
              )}
            </>
          )}

          {/* OPERATIONAL STATS: COMPLETION PERCENTAGES */}
          {isCompletionLoading && <Skeleton active paragraph={{ rows: 1 }} className="mb-4" />}

          {!isCompletionLoading && isCompletionError && (
            <Alert
              type="warning"
              showIcon
              className="mb-4"
              message="Couldn't load completion stats"
              description="The backend may not be reachable right now."
            />
          )}

          {!isCompletionLoading && !isCompletionError && (
            <Row gutter={16} className="mb-4">
              <Col span={12}>
                <Card>
                  <Statistic
                    title="Session Completion %"
                    value={sessionCompletionPercent}
                    suffix="%"
                    valueStyle={{ color: sessionCompletionPercent >= 50 ? '#3f8600' : '#faad14' }}
                    prefix={<CompletionIcon percent={sessionCompletionPercent} />}
                  />
                </Card>
              </Col>
              <Col span={12}>
                <Card>
                  <Statistic
                    title="Script/Dialogue Completion %"
                    value={dialogueCompletionPercent}
                    suffix="%"
                    valueStyle={{ color: dialogueCompletionPercent >= 50 ? '#3f8600' : '#faad14' }}
                    prefix={<CompletionIcon percent={dialogueCompletionPercent} />}
                  />
                </Card>
              </Col>
            </Row>
          )}

          {/* FINANCIAL CHARTS AND TABLES (Only visible to managers/admins) */}
          {canManageProjects && !isLoading && !isError && perCharacter.length > 0 && (
            <>
              <Card className="mb-4" title="Estimated Cost per Character">
                <div style={{ width: '100%', height: 320 }}>
                  <ResponsiveContainer>
                    <BarChart data={perCharacter}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="character_name" />
                      <YAxis />
                      <Tooltip />
                      <Bar dataKey="estimated_cost" fill="#1677ff" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card className="mb-4" title="Word Count vs Estimated Cost per Character">
                <div style={{ width: '100%', height: 320 }}>
                  <ResponsiveContainer>
                    <BarChart data={wordCountVsCostData}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="name" />
                      <YAxis yAxisId="left" orientation="left" />
                      <YAxis yAxisId="right" orientation="right" />
                      <Tooltip />
                      <Legend />
                      <Bar yAxisId="left" dataKey="word_count" name="Word Count" fill="#722ed1" />
                      <Bar
                        yAxisId="right"
                        dataKey="estimated_cost"
                        name="Estimated Cost ($)"
                        fill="#13c2c2"
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card className="mb-4" title="Per-character cost breakdown">
                <Table
                  rowKey="character_id"
                  columns={columns}
                  dataSource={perCharacter}
                  pagination={false}
                  scroll={{ x: 'max-content' }}
                />
              </Card>
            </>
          )}

          {/* OPERATIONAL CHARTS: ESTIMATION LOGS */}
          {isEstimationLoading && <Skeleton active paragraph={{ rows: 4 }} className="mb-4" />}

          {!isEstimationLoading && isEstimationError && (
            <Alert
              type="warning"
              showIcon
              className="mb-4"
              message="Couldn't load estimation log"
              description={
                estimationError instanceof Error
                  ? estimationError.message
                  : 'The backend may not be reachable right now.'
              }
            />
          )}

          {!isEstimationLoading && !isEstimationError && estimationLogList.length === 0 && (
            <Card className="mb-4" title="Estimated vs Actual Duration per Character">
              <Empty description="No estimation data logged yet" />
            </Card>
          )}

          {!isEstimationLoading && !isEstimationError && estimationLogList.length > 0 && (
            <>
              <Card className="mb-4" title="Estimated vs Actual Duration per Character">
                <div style={{ width: '100%', height: 320 }}>
                  <ResponsiveContainer>
                    <BarChart data={estimationChartData}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="name" />
                      <YAxis />
                      <Tooltip />
                      <Legend />
                      <Bar dataKey="estimated" name="Estimated (min)" fill="#1677ff" />
                      <Bar dataKey="actual" name="Actual (min)" fill="#fa8c16" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card className="mb-4" title="Estimation Log">
                <Table
                  rowKey="id"
                  columns={estimationColumns}
                  dataSource={estimationLogList}
                  pagination={false}
                  scroll={{ x: 'max-content' }}
                />
              </Card>
            </>
          )}

          {/* TIME TRACKING CARD (OPERATIONAL) */}
          {timeTracking && (
            <Card title="Time tracking">
              <Row gutter={16} className="mb-4">
                <Col span={12}>
                  <Statistic
                    title="Total Estimated Minutes"
                    value={timeTracking.total_estimated_minutes}
                  />
                </Col>
                <Col span={12}>
                  <Statistic
                    title="Total Actual Minutes"
                    value={timeTracking.total_actual_minutes}
                  />
                </Col>
              </Row>
              <Progress
                percent={Math.min(timePercent, 100)}
                status={timePercent > 100 ? 'exception' : 'active'}
                format={() => `${timePercent}% of estimate used`}
              />
            </Card>
          )}
        </>
      )}
    </ProjectShell>
  );
};

export default Analytics;
