import React, { useState } from 'react';
import {
  Alert,
  Card,
  Col,
  Descriptions,
  Empty,
  List,
  Progress,
  Row,
  Skeleton,
  Space,
  Statistic,
  Tag,
  Typography,
  Button,
} from 'antd';
import { CheckCircleFilled, ClockCircleOutlined, CustomerServiceOutlined } from '@ant-design/icons';
import Link from 'next/link';
import { useProjectId } from '@hooks/useProjectId';
import { useJobContext } from '@hooks/useJobContext';
import { useAuth } from '../../contexts/AuthContext';
import { useQueries, useQuery } from 'react-query';
import { apiInstance } from '@utils';
import { ProjectShell } from '@components/ProjectShell';
import type {
  AssetProgress,
  Character,
  Dialogue,
  JobCasting,
  JobCostSummary,
  JobHeader,
  RecordingSession,
} from '../../types/dubbing';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

const { Title, Text } = Typography;

// Same "why" as DialogueEditor/Schedule: there is no single "all dialogues
// for a job" endpoint, only per-character. Wrapped in a named function (not
// inlined in the useQueries map) purely so the return type is annotated as
// `Dialogue[]` — apiInstance.get() itself types as `any` (see utils/api.ts),
// so without an explicit annotation here `useQueries` would infer `any` for
// every row instead of `Dialogue[]`.
async function fetchDialoguesForCharacter(characterId: string): Promise<Dialogue[]> {
  return apiInstance.get(`dubbing/dialogue/`, { params: { character: characterId } });
}

const SESSION_STATUS_COLOR: Record<RecordingSession['status'], string> = {
  scheduled: '#1677ff',
  'in-progress': '#faad14',
  completed: '#52c41a',
  cancelled: '#ff4d4f',
};

const formatMinutes = (minutes: number) => {
  const rounded = Math.round(minutes);
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
};

interface OnboardingStep {
  key: string;
  label: string;
  href: string;
  done: boolean;
}

const ProjectDashboard = () => {
  const id = useProjectId();
  const [showDetailedPipeline, setShowDetailedPipeline] = useState(false);
  const { canManageProjects } = useAuth();
  const { isLoading, isError, jobId, assetId, assets, castingInitialized, jobEpisodeMap } = useJobContext(id);

  const { data: job } = useQuery<JobHeader>(
    ['job', jobId],
    () => apiInstance.get(`core/job/${jobId}/`),
    { enabled: !!jobId }
  );
  const { data: progress } = useQuery<AssetProgress>(
    ['asset-progress', assetId],
    () => apiInstance.get(`core/job_asset/${assetId}/progress/`),
    { enabled: !!assetId }
  );

  const {
    data: characters,
    isLoading: charactersLoading,
    isError: charactersError,
  } = useQuery<Character[]>(
    ['dashboard-characters', assetId],
    () => apiInstance.get('dubbing/character/', { params: { job_asset: assetId } }),
    { enabled: !!assetId }
  );
  const characterList = characters ?? [];

  const {
    data: jobCasting,
    isLoading: jobCastingLoading,
    isError: jobCastingError,
  } = useQuery<JobCasting[]>(
    ['dashboard-job-casting', jobId],
    () => apiInstance.get('dubbing/job-casting/', { params: { job: jobId } }),
    { enabled: !!jobId }
  );
  const jobCastingList = jobCasting ?? [];

  const {
    data: sessions,
    isLoading: sessionsLoading,
    isError: sessionsError,
  } = useQuery<RecordingSession[]>(
    ['dashboard-recording-session', jobId],
    () => apiInstance.get('dubbing/recording-session/', { params: { job: jobId } }),
    { enabled: !!jobId }
  );
  const sessionsList = sessions ?? [];

  const { data: costSummary } = useQuery<JobCostSummary>(
    ['dashboard-cost-summary', jobId],
    () => apiInstance.get(`core/job/${jobId}/cost-summary/`),
    { enabled: !!jobId && canManageProjects }
  );

  // No single "recorded dialogue count for this job" endpoint exists, so
  // recorded/total is derived client-side: total comes straight off each
  // Character's own `dialogue_count` (authoritative, no extra fetch needed),
  // while "recorded" requires pulling every character's dialogues and
  // counting `recorded === true`. useQueries (not a loop of useQuery, which
  // would break the rules of hooks as characterList's length changes) fans
  // that out.
  const dialogueQueries = useQueries(
    characterList.map((character) => ({
      queryKey: ['dashboard-dialogues', character.id],
      queryFn: () => fetchDialoguesForCharacter(character.id),
      enabled: !!character.id,
    }))
  );
  const recordedDialogueCount = dialogueQueries.reduce(
    (sum, q) => sum + (q.data ?? []).filter((d) => d.recorded).length,
    0
  );

  const totalDialogueCount = characterList.reduce((sum, c) => sum + (c.dialogue_count ?? 0), 0);
  const totalWordCount = characterList.reduce((sum, c) => sum + (c.word_count ?? 0), 0);
  const dialoguePercent =
    totalDialogueCount > 0 ? Math.round((recordedDialogueCount / totalDialogueCount) * 100) : 0;

  const hasUploadedSource = assets.some(
    (a) => a.source_scripts_status !== 'NU' || !!a.source_media_file || !!a.source_media_link
  );

  const onboardingSteps: OnboardingStep[] = [
    {
      key: 'script',
      label: 'Upload Script or Media',
      href: `/project/${id}/script`,
      done: progress
        ? (progress.stages.find((s) => s.code === 'U001')?.is_completed ?? false)
        : hasUploadedSource,
    },
    {
      key: 'characters',
      label: 'Review Characters',
      href: `/project/${id}/characters`,
      done: progress
        ? (progress.stages.find((s) => s.code === 'C002')?.is_completed ?? false)
        : characterList.length > 0,
    },
    {
      key: 'casting',
      label: 'Assign Actors',
      href: `/project/${id}/casting`,
      done: progress
        ? (progress.stages.find((s) => s.code === 'P001')?.is_completed ?? false)
        : (characterList.length > 0 && jobCastingList.length === characterList.length),
    },
    {
      key: 'dialogues',
      label: 'Review Dialogues',
      href: `/project/${id}/dialogues`,
      done: progress
        ? (progress.stages.find((s) => s.code === 'Q001')?.is_completed ?? false)
        : (totalDialogueCount > 0 && recordedDialogueCount === totalDialogueCount),
    },
    {
      key: 'schedule',
      label: 'Schedule Sessions',
      href: `/project/${id}/schedule`,
      done: progress
        ? (progress.stages.find((s) => s.code === 'P002')?.is_completed ?? false)
        : sessionsList.length > 0,
    },
  ];
  const completedStepCount = onboardingSteps.filter((s) => s.done).length;
  const nextStepIndex = onboardingSteps.findIndex((s) => !s.done);
  const allStepsDone = completedStepCount === onboardingSteps.length;

  const extraDataLoading = charactersLoading || jobCastingLoading || sessionsLoading;
  const extraDataError = charactersError || jobCastingError || sessionsError;

  const perCharacterCost = costSummary?.per_character ?? [];
  const timeTracking = costSummary?.time_tracking;
  
  const fallbackEstimatedCost = characterList.reduce(
    (sum, c) => sum + (c.estimated_cost !== null && c.estimated_cost !== undefined ? Number(c.estimated_cost) : 0),
    0
  );
  const estRecordingIsDuration = canManageProjects ? (!!timeTracking && timeTracking.total_estimated_minutes > 0) : true;
  const estRecordingTitle = estRecordingIsDuration ? 'Est. Recording Time' : 'Est. Recording Cost';
  
  const rawTotalEstimatedCost = canManageProjects ? (costSummary?.total_estimated_cost ?? fallbackEstimatedCost) : 0;
  const totalEstimatedCost = typeof rawTotalEstimatedCost === 'number' ? rawTotalEstimatedCost : Number(rawTotalEstimatedCost || 0);

  const estRecordingValue = estRecordingIsDuration
    ? (timeTracking ? formatMinutes(timeTracking.total_estimated_minutes) : '—')
    : isNaN(totalEstimatedCost) || totalEstimatedCost === 0
    ? 'Not enough data to estimate'
    : `₹${totalEstimatedCost.toFixed(2)}`;

  const completedSessionCount = sessionsList.filter((s) => s.status === 'completed').length;
  const scheduledSessionCount = sessionsList.filter((s) => s.status === 'scheduled').length;

  const sessionStatusData = (
    ['scheduled', 'in-progress', 'completed', 'cancelled'] as RecordingSession['status'][]
  )
    .map((status) => ({ status, count: sessionsList.filter((s) => s.status === status).length }))
    .filter((row) => row.count > 0);

  const uploadDone = progress
    ? (progress.stages.find((s) => s.code === 'U001')?.is_completed ?? false)
    : hasUploadedSource;
  const parseDone = progress
    ? (progress.stages.find((s) => s.code === 'C002')?.is_completed ?? false)
    : characterList.length > 0;
  const castDone = progress
    ? (progress.stages.find((s) => s.code === 'P001')?.is_completed ?? false)
    : jobCastingList.length > 0;
  const scheduleDone = progress
    ? (progress.stages.find((s) => s.code === 'P002')?.is_completed ?? false)
    : sessionsList.length > 0;
  const reviewDone = progress
    ? (progress.stages.find((s) => s.code === 'Q001')?.is_completed ?? false)
    : (totalDialogueCount > 0 && recordedDialogueCount === totalDialogueCount);
  const deliverDone = job?.job_status === 3 || progress?.perc === 100;

  const userFacingStages = [
    { label: 'Upload', is_completed: uploadDone },
    { label: 'Parse', is_completed: parseDone },
    { label: 'Cast', is_completed: castDone },
    { label: 'Schedule', is_completed: scheduleDone },
    { label: 'Review', is_completed: reviewDone },
    { label: 'Deliver', is_completed: deliverDone },
  ];

  const currentStageName = userFacingStages.find(s => !s.is_completed)?.label || 'Completed/Delivered';

  let castingStatusLabel = 'Not Started';
  let castingStatusColor = 'orange';

  if (characterList.length > 0) {
    if (jobCastingList.length === characterList.length) {
      castingStatusLabel = 'Complete';
      castingStatusColor = 'green';
    } else if (jobCastingList.length > 0) {
      castingStatusLabel = 'In Progress';
      castingStatusColor = 'blue';
    }
  }

  return (
    <ProjectShell projectId={id} activeTab="dashboard">
      {isLoading && <Skeleton active />}
      {isError && (
        <Alert
          type="warning"
          showIcon
          message="Couldn't load this project"
          description="The backend may not be reachable, or this project id doesn't exist."
        />
      )}
      {!isLoading && !isError && (
        <div className="space-y-3.5">
          {/* 1. COMPACT PRODUCTION-ORIENTED METADATA HEADER */}
          <div className="bg-white p-4 rounded-xl border border-gray-100 flex flex-col md:flex-row justify-between items-start md:items-center gap-3.5 shadow-sm">
            <div className="space-y-0.5">
              <h2 className="text-xl font-bold tracking-tight text-gray-900 !m-0">
                {jobEpisodeMap?.series_name || job?.name || 'Untitled Title'}
              </h2>
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-gray-500">
                <span className="font-semibold text-gray-700 text-sm">
                  {jobEpisodeMap?.series_type === 'movie' ? '' : `Episode ${jobEpisodeMap?.episode_number ?? '—'} • `}{jobEpisodeMap?.language_name ?? '—'}
                </span>
                <span className="text-gray-300">|</span>
                <span>Code: <code className="bg-amber-50 dark:bg-amber-950/30 px-1.5 py-0.5 rounded text-xs font-extrabold text-amber-800 dark:text-amber-400 border border-amber-200/60 dark:border-amber-900/40">{job?.code}</code></span>
                <span className="text-gray-300">|</span>
                <span>Assets: {assets.length}</span>
              </div>
            </div>

            {/* STATUS BADGES GROUPED TOGETHER */}
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <Tag color={job?.job_status === 3 ? 'green' : job?.job_status === 2 ? 'red' : 'blue'} className="!m-0 text-xs font-semibold px-2.5 py-0.5">
                {['Created', 'In-progress', 'Canceled', 'Completed'][job?.job_status ?? 0]}
              </Tag>
              <Tag color={castingStatusColor} className="!m-0 text-xs font-semibold px-2.5 py-0.5">
                Casting: {castingStatusLabel}
              </Tag>
            </div>
          </div>

          {extraDataLoading && <Skeleton active paragraph={{ rows: 3 }} className="py-2" />}

          {extraDataError && (
            <Alert
              type="warning"
              showIcon
              message="Some dashboard data couldn't be loaded"
              description="Character, casting, or session data may be temporarily unavailable."
            />
          )}

          {!extraDataLoading && !extraDataError && (
            <>
              {/* 2. IMPORTANT KPIs HIGHEST ON THE PAGE */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div className="h-full">
                  <Card size="small" className="h-full shadow-xs border-gray-100 flex flex-col justify-between">
                    <Statistic title={<span className="text-xs text-gray-500 uppercase font-semibold">Characters</span>} value={characterList.length} />
                    <div className="mt-1">
                      <Text type="secondary" className="text-xs">
                        {jobCastingList.length} Cast • {characterList.length - jobCastingList.length} Remaining
                      </Text>
                    </div>
                  </Card>
                </div>

                <div className="h-full">
                  <Card size="small" className="h-full shadow-xs border-gray-100 flex flex-col justify-between">
                    <Statistic
                      title={<span className="text-xs text-gray-500 uppercase font-semibold">Dialogues Recorded</span>}
                      value={`${recordedDialogueCount}/${totalDialogueCount}`}
                    />
                    <div className="mt-1">
                      <Progress percent={dialoguePercent} size="small" className="!mb-1" strokeColor="#1677ff" />
                      <Text type="secondary" className="text-[10px] block">{totalWordCount.toLocaleString()} words total</Text>
                    </div>
                  </Card>
                </div>

                <div className="h-full">
                  <Card size="small" className="h-full shadow-xs border-gray-100 flex flex-col justify-between">
                    <Statistic title={<span className="text-xs text-gray-500 uppercase font-semibold">ESTIMATED RECORDING COST</span>} value={undefined} />
                    <div className="mt-2 text-xs">
                      <div className="flex justify-between items-center mb-1">
                        <span className="font-bold">Total</span>
                        <span>{costSummary?.total_estimated_cost ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: job?.currency || 'INR' }).format(costSummary.total_estimated_cost) : '—'}</span>
                      </div>
                      <div className="flex justify-between text-gray-500">
                        <span>Actor</span>
                        <span>{costSummary?.actor_cost ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: job?.currency || 'INR' }).format(costSummary.actor_cost) : '—'}</span>
                      </div>
                      <div className="flex justify-between text-gray-500">
                        <span>Writer</span>
                        <span>{costSummary?.writer_cost ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: job?.currency || 'INR' }).format(costSummary.writer_cost) : '—'}</span>
                      </div>
                      <div className="flex justify-between text-gray-500">
                        <span>Studio</span>
                        <span>{costSummary?.studio_cost ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: job?.currency || 'INR' }).format(costSummary.studio_cost) : '—'}</span>
                      </div>
                    </div>
                  </Card>
                </div>

                <div className="h-full">
                  <Card size="small" className="h-full shadow-xs border-gray-100 flex flex-col justify-between">
                    <Statistic
                      title={<span className="text-xs text-gray-500 uppercase font-semibold">Recording Sessions</span>}
                      value={`${completedSessionCount}/${sessionsList.length}`}
                    />
                    <div className="mt-1">
                      <Text type="secondary" className="text-xs">{scheduledSessionCount} sessions scheduled</Text>
                    </div>
                  </Card>
                </div>
              </div>

              {/* 3. CONSOLIDATED PRODUCTION PROGRESS CARD */}
              <Card 
                size="small" 
                title={<span className="text-sm font-bold text-gray-800">Production Progress</span>} 
                extra={
                  <Space size="middle">
                    <span className="text-xs font-semibold text-gray-500">
                      Current Stage: <Tag color="blue" className="!m-0 px-2 py-0.5">{currentStageName}</Tag>
                    </span>
                    <Button type="link" size="small" onClick={() => setShowDetailedPipeline(!showDetailedPipeline)} style={{ padding: 0 }}>
                      {showDetailedPipeline ? 'Hide Technical Details' : 'Show Technical Details'}
                    </Button>
                  </Space>
                }
                className="shadow-xs border-gray-100"
              >
                <Row gutter={[24, 16]}>
                  {/* LEFT PANELS: PROGRESS STATE */}
                  <Col xs={24} md={11} className="space-y-3">
                    <div>
                      <Text type="secondary" className="text-xs block mb-1">Production Completion Rate</Text>
                      <Progress percent={progress?.perc ?? 0} strokeColor="#52c41a" />
                    </div>

                    {showDetailedPipeline && progress && (
                      <div className="bg-slate-50 p-3 rounded-lg border border-gray-100 animate-fade-in">
                        <Text strong className="text-xs block mb-2 text-gray-700">Detailed Workflow Path</Text>
                        <div className="flex flex-wrap gap-1.5">
                          {progress.stages.map((stage) => (
                            <Tag key={stage.code} color={stage.is_completed ? 'green' : 'default'} className="text-[10px] leading-relaxed px-1.5 py-0.5 !m-0">
                              {stage.is_completed ? '✓ ' : ''}
                              {stage.code} — {stage.name}
                            </Tag>
                          ))}
                        </div>
                      </div>
                    )}
                  </Col>

                  {/* RIGHT PANELS: ACTIONABLE CHECKLIST STEPS */}
                  <Col xs={24} md={13} className="border-t md:border-t-0 md:border-l border-gray-100 pt-3 md:pt-0 md:pl-6">
                    <Text strong className="text-xs block mb-2.5 text-gray-600">Actionable Checklist Summary</Text>
                    <List
                      dataSource={onboardingSteps}
                      size="small"
                      renderItem={(step, index) => {
                        const isStepActive = index === nextStepIndex;
                        return (
                          <List.Item className="!py-1 border-0">
                            <Link
                              href={step.href}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 8,
                                width: '100%',
                                textDecoration: 'none',
                              }}
                            >
                              {step.done ? (
                                <CheckCircleFilled style={{ color: '#52c41a', fontSize: 14 }} />
                              ) : (
                                <ClockCircleOutlined
                                  style={{ color: isStepActive ? '#1677ff' : '#bfbfbf', fontSize: 14 }}
                                />
                              )}
                              <Text style={{ flex: 1 }} className="text-xs">{step.label}</Text>
                              {step.done ? (
                                <Tag color="green" className="text-[9px] leading-none px-1.5 py-0.5">Done</Tag>
                              ) : isStepActive ? (
                                <Tag color="blue" className="text-[9px] leading-none px-1.5 py-0.5">Active</Tag>
                              ) : (
                                <Tag color="default" className="text-[9px] leading-none px-1.5 py-0.5">Pending</Tag>
                              )}
                            </Link>
                          </List.Item>
                        );
                      }}
                    />
                  </Col>
                </Row>
              </Card>

              {/* 4. CHARTS ROW 1 */}
              <div className={canManageProjects ? "grid grid-cols-1 lg:grid-cols-2 gap-3.5" : "grid grid-cols-1 gap-3.5"}>
                <Card size="small" title={<span className="text-sm font-bold text-gray-800">Dialogue Distribution</span>} className="shadow-xs border-gray-100">
                  {characterList.length === 0 ? (
                    <Empty description="No characters yet" />
                  ) : (
                    <div style={{ width: '100%', height: 280 }}>
                      <ResponsiveContainer>
                        <BarChart data={characterList} margin={{ top: 10, right: 10, left: -20, bottom: 5 }}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f0f0f0" />
                          <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                          <YAxis tick={{ fontSize: 10 }} />
                          <Tooltip />
                          <Bar dataKey="dialogue_count" fill="#722ed1" name="Dialogues" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </Card>

                {canManageProjects && (
                  <Card size="small" title={<span className="text-sm font-bold text-gray-800">Estimated Cost per Character</span>} className="shadow-xs border-gray-100">
                    {perCharacterCost.length === 0 ? (
                      <Empty description="No casting cost data yet — assign actors in the Casting tab first" />
                    ) : (
                      <div style={{ width: '100%', height: 280 }}>
                        <ResponsiveContainer>
                          <BarChart data={perCharacterCost} margin={{ top: 10, right: 10, left: -20, bottom: 5 }}>
                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f0f0f0" />
                            <XAxis dataKey="character_name" tick={{ fontSize: 10 }} />
                            <YAxis tick={{ fontSize: 10 }} />
                            <Tooltip />
                            <Bar dataKey="estimated_cost" fill="#1677ff" name="Estimated Cost" radius={[4, 4, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    )}
                  </Card>
                )}
              </div>

              {/* 5. CHARTS ROW 2 */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                <Card size="small" title={<span className="text-sm font-bold text-gray-800">Session Status Summary</span>} className="shadow-xs border-gray-100">
                  {sessionStatusData.length === 0 ? (
                    <Empty description="No sessions scheduled yet" />
                  ) : (
                    <div style={{ width: '100%', height: 280 }}>
                      <ResponsiveContainer>
                        <PieChart>
                          <Pie
                            data={sessionStatusData}
                            dataKey="count"
                            nameKey="status"
                            cx="50%"
                            cy="50%"
                            innerRadius={45}
                            outerRadius={80}
                            label
                          >
                            {sessionStatusData.map((row) => (
                              <Cell key={row.status} fill={SESSION_STATUS_COLOR[row.status]} />
                            ))}
                          </Pie>
                          <Legend wrapperStyle={{ fontSize: 11 }} />
                          <Tooltip />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </Card>

                <Card size="small" title={<span className="text-sm font-bold text-gray-800">Character Summary Details</span>} className="shadow-xs border-gray-100">
                  {characterList.length === 0 ? (
                    <Empty description="No characters yet" />
                  ) : (
                    <List
                      style={{ maxHeight: 280, overflowY: 'auto' }}
                      dataSource={characterList}
                      size="small"
                      renderItem={(character) => (
                        <List.Item className="!py-1.5">
                          <List.Item.Meta
                            title={
                              <span className="text-xs font-semibold text-gray-800">
                                {character.name}
                                {character.is_narrator && (
                                  <Tag className="ml-2 !mr-0 text-[10px] leading-relaxed" color="cyan">
                                    Narrator
                                  </Tag>
                                )}
                                {character.has_songs && (
                                  <Tag className="ml-1 !mr-0 text-[10px] leading-relaxed" color="purple" icon={<CustomerServiceOutlined style={{ fontSize: 9 }} />}>
                                    Songs
                                  </Tag>
                                )}
                              </span>
                            }
                            description={<span className="text-[10px] text-gray-500">{character.dialogue_count} lines · {character.word_count} words</span>}
                          />
                        </List.Item>
                      )}
                    />
                  )}
                </Card>
              </div>
            </>
          )}
        </div>
      )}
    </ProjectShell>
  );
};

export default ProjectDashboard;
