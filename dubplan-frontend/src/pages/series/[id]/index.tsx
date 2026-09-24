import React, { useState, useMemo, useEffect } from 'react';
import { useRouter } from 'next/router';
import { useQuery, useMutation, useQueryClient } from 'react-query';
import {
  Alert, Skeleton, Card, Typography, Button, Badge, Modal, Form,
  Input, InputNumber, Select, Checkbox, Space, Popconfirm, Row, Col, Breadcrumb, List, Tag, Empty, message
} from 'antd';
import {
  PlusOutlined, DeleteOutlined, EditOutlined, RightOutlined, GlobalOutlined,
  PlaySquareOutlined, ArrowRightOutlined, FolderOpenOutlined, DesktopOutlined,
  AppstoreAddOutlined, ExclamationCircleOutlined, SortAscendingOutlined,
  ContactsOutlined, UserAddOutlined
} from '@ant-design/icons';
import Link from 'next/link';
import { apiInstance } from '@utils';
import dayjs from 'dayjs';
import type { Series, Season, Episode, SeriesDubLanguage } from '../../../types/series';
import type { Language, JobEpisodeMap } from '../../../types/dubbing';
import { useAuth } from '../../../contexts/AuthContext';

const { Title, Text, Paragraph } = Typography;
const { Option } = Select;

const TYPE_LABELS: Record<string, string> = {
  series: 'TV Series',
  movie: 'Movie',
  collection: 'Movie Collection',
};

const SKILL_LABELS: Record<string, string> = {
  dialogue_translation: 'Dialogue Writing',
  subtitle_translation: 'Subtitle Writing',
  localization: 'Script Adaptation',
  proofreading: 'Proofreading',
  qc: 'QC',
};

export default function SeriesDetailPage() {
  const { canManageProjects } = useAuth();
  const router = useRouter();
  const { id } = router.query;
  const seriesId = id as string;
  const queryClient = useQueryClient();

  const [seasonForm] = Form.useForm();
  const [isSeasonModalOpen, setIsSeasonModalOpen] = useState(false);

  const [episodeForm] = Form.useForm();
  const [isEpisodeModalOpen, setIsEpisodeModalOpen] = useState(false);
  const [editingEpisode, setEditingEpisode] = useState<Episode | null>(null);
  const [addEpisodeSeasonId, setAddEpisodeSeasonId] = useState<string | null>(null);
  const [episodeDubLangSelection, setEpisodeDubLangSelection] = useState<string[]>([]);

  const [dubLangForm] = Form.useForm();
  const [isDubLangModalOpen, setIsDubLangModalOpen] = useState(false);
  const [dubLangEpisodeSelection, setDubLangEpisodeSelection] = useState<string[]>([]);
  const [selectedLangFilter, setSelectedLangFilter] = useState<string>('all');

  // 9. Sorting state hook
  const [episodeSortKey, setEpisodeSortKey] = useState<'number' | 'title' | 'created' | 'updated'>('number');

  // Bulk-creation progress state
  const [episodeCreationProgress, setEpisodeCreationProgress] = useState<{ current: number; total: number } | null>(null);
  const [dubLangCreationProgress, setDubLangCreationProgress] = useState<{ current: number; total: number } | null>(null);

  const [isAssignWriterModalOpen, setIsAssignWriterModalOpen] = useState(false);
  const [assignWriterForm] = Form.useForm();

  const [isAssignUserModalOpen, setIsAssignUserModalOpen] = useState(false);
  const [assignUserForm] = Form.useForm();

  // Fetch writer assignments for this series
  const { data: writerAssignments = [] } = useQuery<any[]>(
    ['title-writer-assignments', seriesId],
    () => apiInstance.get('dubbing/title-writer-assignment/', { params: { series: seriesId } }),
    { enabled: !!seriesId }
  );

  // Fetch active writers list
  const { data: activeWriters = [] } = useQuery<any[]>(
    ['active-writers'],
    () => apiInstance.get('dubbing/writer/', { params: { is_active: 'true' } }),
    { enabled: isAssignWriterModalOpen }
  );

  // Mutation to save writer assignments
  const assignWritersMutation = useMutation(
    async (writerIds: string[]) => {
      const currentIds = writerAssignments.map(wa => wa.writer);
      const toAdd = writerIds.filter(id => !currentIds.includes(id));
      const toRemove = writerAssignments.filter(wa => !writerIds.includes(wa.writer));

      const addPromises = toAdd.map(writerId => 
        apiInstance.post('dubbing/title-writer-assignment/', { series: seriesId, writer: writerId })
      );
      const removePromises = toRemove.map(wa => 
        apiInstance.delete(`dubbing/title-writer-assignment/${wa.id}/`)
      );

      await Promise.all([...addPromises, ...removePromises]);
    },
    {
      onSuccess: () => {
        message.success('Writers updated successfully.');
        queryClient.invalidateQueries(['title-writer-assignments', seriesId]);
        setIsAssignWriterModalOpen(false);
      },
      onError: () => {
        message.error('Failed to update writer assignments.');
      }
    }
  );

  // Queries
  const { data: seriesData, isLoading: seriesLoading } = useQuery<Series>(
    ['series', seriesId],
    () => apiInstance.get(`dubbing/series/${seriesId}/`),
    { enabled: !!seriesId }
  );

  // Fetch project assignments for this title's underlying project
  const { data: projectAssignments = [] } = useQuery<any[]>(
    ['project-assignments', seriesData?.project],
    () => apiInstance.get('core/project_assignment/', { params: { project: seriesData?.project } }),
    { enabled: !!seriesData?.project }
  );

  // Fetch all active system users (we will filter selectable options to 'user' role on the client-side)
  const { data: systemUsers = [] } = useQuery<any[]>(
    ['system-users'],
    () => apiInstance.get<any, { results: any[] }>('account/user/?page_size=1000&is_active=true').then(res => res.results || []),
    { enabled: !!seriesId }
  );

  // Mutation to save project user assignments
  const assignUsersMutation = useMutation(
    async (userIds: string[]) => {
      if (!seriesData?.project) return;
      const currentIds = projectAssignments.map(pa => pa.user);
      const toAdd = userIds.filter(id => !currentIds.includes(id));
      const toRemove = projectAssignments.filter(pa => !userIds.includes(pa.user));

      const addPromises = toAdd.map(userId => 
        apiInstance.post('core/project_assignment/', { project: seriesData.project, user: userId })
      );
      const removePromises = toRemove.map(pa => 
        apiInstance.delete(`core/project_assignment/${pa.id}/`)
      );

      await Promise.all([...addPromises, ...removePromises]);
    },
    {
      onSuccess: () => {
        message.success('User project assignments updated successfully.');
        queryClient.invalidateQueries(['project-assignments', seriesData?.project]);
        setIsAssignUserModalOpen(false);
      },
      onError: () => {
        message.error('Failed to update user project assignments.');
      }
    }
  );

  // Mutation to unassign writer
  const unassignWriterMutation = useMutation(
    (assignmentId: string) => apiInstance.delete(`dubbing/title-writer-assignment/${assignmentId}/`),
    {
      onSuccess: () => {
        queryClient.invalidateQueries(['title-writer-assignments', seriesId]);
      },
      onError: () => {
        message.error('Could not remove writer assignment.');
      }
    }
  );

  const assignedUsersDetails = useMemo(() => {
    const userMap = new Map(systemUsers.map(u => [u.id, u]));
    return projectAssignments
      .map(pa => {
        const userObj = userMap.get(pa.user);
        if (!userObj || userObj.role_code !== 'user') return null;
        return {
          assignmentId: pa.id,
          userId: pa.user,
          name: `${userObj.first_name || ''} ${userObj.last_name || ''}`.trim() || 'No Name',
          email: userObj.email,
          role: userObj.role_name || 'Standard User'
        };
      })
      .filter((u): u is NonNullable<typeof u> => u !== null);
  }, [projectAssignments, systemUsers]);

  const selectOptions = useMemo(() => {
    return systemUsers
      .filter((u: any) => u.role_code === 'user')
      .map((u: any) => {
        const fullName = `${u.first_name || ''} ${u.last_name || ''}`.trim();
        const displayLabel = fullName ? `${fullName} (${u.email})` : u.email;
        return {
          value: u.id,
          label: displayLabel
        };
      });
  }, [systemUsers]);

  // Pre-fill writers select when open
  useEffect(() => {
    if (isAssignWriterModalOpen) {
      assignWriterForm.setFieldsValue({
        writer_ids: writerAssignments.map(wa => wa.writer)
      });
    }
  }, [isAssignWriterModalOpen, writerAssignments, assignWriterForm]);

  // Pre-fill users select when open (only pre-fill valid standard user assignments)
  useEffect(() => {
    if (isAssignUserModalOpen) {
      assignUserForm.setFieldsValue({
        user_ids: assignedUsersDetails.map(aud => aud.userId)
      });
    }
  }, [isAssignUserModalOpen, assignedUsersDetails, assignUserForm]);

  const { data: seasons = [] } = useQuery<Season[]>(
    ['seasons', seriesId],
    () => apiInstance.get('dubbing/season/', { params: { series: seriesId } }),
    { enabled: !!seriesId }
  );

  const { data: episodes = [] } = useQuery<Episode[]>(
    ['episodes', seriesId],
    () => apiInstance.get('dubbing/episode/', { params: { series: seriesId } }),
    { enabled: !!seriesId }
  );

  const { data: dubLanguages = [] } = useQuery<SeriesDubLanguage[]>(
    ['dub-languages', seriesId],
    () => apiInstance.get('dubbing/series-dub-language/', { params: { series: seriesId } }),
    { enabled: !!seriesId }
  );

  const { data: allLanguages = [] } = useQuery<Language[]>(
    ['languages'],
    () => apiInstance.get<any, Language[]>('internal/language/')
  );

  const { data: jobEpisodeMaps = [] } = useQuery<JobEpisodeMap[]>(
    ['job-episode-maps'],
    () => apiInstance.get<any, JobEpisodeMap[]>('dubbing/job-episode-map/')
  );

  const seriesJobEpisodeMaps = useMemo(() => {
    return jobEpisodeMaps.filter((jem: JobEpisodeMap) => jem.series_id === seriesId);
  }, [jobEpisodeMaps, seriesId]);

  // Derived state
  const languageMap = useMemo(() => new Map(allLanguages.map((l: Language) => [l.id, l.language])), [allLanguages]);

  const dubLanguagesWithNames = useMemo(() => {
    return dubLanguages.map(dl => ({
      ...dl,
      language_name: languageMap.get(dl.language) || 'Unknown'
    }));
  }, [dubLanguages, languageMap]);

  const filteredDubLanguages = useMemo(() => {
    return dubLanguagesWithNames.filter(dl => 
      selectedLangFilter === 'all' || dl.language === selectedLangFilter
    );
  }, [dubLanguagesWithNames, selectedLangFilter]);

  const availableDubLangs = useMemo(() => {
    return allLanguages.filter((l: Language) => 
      l.id !== seriesData?.source_language && 
      !dubLanguages.some(dl => dl.language === l.id)
    );
  }, [allLanguages, seriesData, dubLanguages]);

  // 1 & 7 & 9. DETERMINISTIC EPISODE SORTING BY SEASONS
  const episodesBySeason = useMemo(() => {
    const map = new Map<string | null, Episode[]>();
    
    // Sort episodes before grouping into the season buckets!
    const sortedEps = [...episodes];
    if (episodeSortKey === 'number') {
      sortedEps.sort((a, b) => a.episode_number - b.episode_number);
    } else if (episodeSortKey === 'title') {
      sortedEps.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
    } else if (episodeSortKey === 'created') {
      sortedEps.sort((a, b) => dayjs(b.created || 0).diff(dayjs(a.created || 0)));
    } else if (episodeSortKey === 'updated') {
      sortedEps.sort((a, b) => dayjs(b.modified || 0).diff(dayjs(a.modified || 0)));
    }

    sortedEps.forEach(ep => {
      const key = ep.season;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(ep);
    });
    return map;
  }, [episodes, episodeSortKey]);

  const getProject = (episodeId: string | null, dubLangId: string) => {
    return seriesJobEpisodeMaps.find((p: JobEpisodeMap) => {
      if (seriesData?.type === 'movie') {
        return p.dub_language === dubLangId;
      }
      return (episodeId ? p.episode === episodeId : !p.episode) && 
        p.dub_language === dubLangId;
    });
  };

  // Mutations
  const createSeason = useMutation(
    (values: any) => apiInstance.post('dubbing/season/', { ...values, series: seriesId, status: 1 }),
    {
      onSuccess: () => {
        queryClient.invalidateQueries(['seasons', seriesId]);
        setIsSeasonModalOpen(false);
        seasonForm.resetFields();
      }
    }
  );

  const deleteSeason = useMutation(
    (id: string) => apiInstance.delete(`dubbing/season/${id}/`),
    {
      onSuccess: () => {
        queryClient.invalidateQueries(['seasons', seriesId]);
        queryClient.invalidateQueries(['episodes', seriesId]);
      }
    }
  );

  const createEpisode = useMutation(
    async (values: any) => {
      if (values.dubLanguages && values.dubLanguages.length > 0) {
        const total = values.dubLanguages.length;
        for (let i = 0; i < total; i++) {
          setEpisodeCreationProgress({ current: i + 1, total });
          await apiInstance.post('core/dubbing_project/', {
            series_id: seriesId,
            season_number: values.season_number,
            episode_number: values.episode_number,
            episode_title: values.title,
            target_language_id: values.dubLanguages[i],
          });
        }
      } else {
        await apiInstance.post('dubbing/episode/', {
          series: seriesId,
          season: values.season_id,
          episode_number: values.episode_number,
          title: values.title,
          status: 1
        });
      }
    },
    {
      onSuccess: () => {
        message.success('Episode added successfully.');
        queryClient.invalidateQueries(['episodes', seriesId]);
        queryClient.invalidateQueries(['job-episode-maps']);
        queryClient.invalidateQueries(['series', seriesId]);
        queryClient.invalidateQueries(['series']);
        setIsEpisodeModalOpen(false);
        episodeForm.resetFields();
        setAddEpisodeSeasonId(null);
        setEpisodeDubLangSelection([]);
        setEpisodeCreationProgress(null);
      },
      onError: () => setEpisodeCreationProgress(null),
    }
  );

  // 4 & 5. CASCADE CLEANUP / DELETE EPISODE
  const deleteEpisode = useMutation(
    (id: string) => apiInstance.delete(`dubbing/episode/${id}/`),
    {
      onSuccess: () => {
        message.success('Episode and all cascading project assets deleted successfully.');
        queryClient.invalidateQueries(['episodes', seriesId]);
        queryClient.invalidateQueries(['job-episode-maps']);
        queryClient.invalidateQueries(['series', seriesId]);
        queryClient.invalidateQueries(['series']);
      },
      onError: () => {
        message.error('Could not delete episode. Please check connections.');
      }
    }
  );

  const addDubLanguage = useMutation(
    async (values: any) => {
      await apiInstance.post('dubbing/series-dub-language/', {
        series: seriesId,
        language: values.language,
        status: 1
      }).catch(() => {});

      if (seriesData?.type === 'movie') {
        setDubLangCreationProgress({ current: 1, total: 1 });
        await apiInstance.post('core/dubbing_project/', {
          series_id: seriesId,
          episode_number: 1,
          episode_title: seriesData.name,
          target_language_id: values.language,
        });
      } else if (values.episodeIds && values.episodeIds.length > 0) {
        const selectedEps = episodes.filter(ep => values.episodeIds.includes(ep.id));
        const total = selectedEps.length;
        for (let i = 0; i < total; i++) {
          const ep = selectedEps[i];
          setDubLangCreationProgress({ current: i + 1, total });
          const ssn = seasons.find(s => s.id === ep.season);
          await apiInstance.post('core/dubbing_project/', {
            series_id: seriesId,
            season_number: ssn ? ssn.season_number : undefined,
            episode_number: ep.episode_number,
            episode_title: ep.title,
            target_language_id: values.language,
          });
        }
      }
    },
    {
      onSuccess: () => {
        queryClient.invalidateQueries(['dub-languages', seriesId]);
        queryClient.invalidateQueries(['job-episode-maps']);
        queryClient.invalidateQueries(['series', seriesId]);
        queryClient.invalidateQueries(['series']);
        setIsDubLangModalOpen(false);
        dubLangForm.resetFields();
        setDubLangEpisodeSelection([]);
        setDubLangCreationProgress(null);
      },
      onError: () => setDubLangCreationProgress(null),
    }
  );

  const removeDubLang = useMutation(
    (id: string) => apiInstance.delete(`dubbing/series-dub-language/${id}/`),
    {
      onSuccess: () => {
        queryClient.invalidateQueries(['dub-languages', seriesId]);
        queryClient.invalidateQueries(['job-episode-maps']);
        queryClient.invalidateQueries(['series', seriesId]);
        queryClient.invalidateQueries(['series']);
      }
    }
  );

  const createMovieProject = useMutation(
    async (langId: string) => {
      const res = await apiInstance.post('core/dubbing_project/', {
        series_id: seriesId,
        episode_number: 1,
        episode_title: seriesData?.name,
        target_language_id: langId,
      });
      return res;
    },
    {
      onSuccess: (data: any) => {
        queryClient.invalidateQueries(['job-episode-maps']);
        queryClient.invalidateQueries(['series', seriesId]);
        queryClient.invalidateQueries(['series']);
        const newProjId = data?.job_episode_map?.id;
        if (newProjId) {
          router.push(`/project/${newProjId}`);
        } else {
          message.error('Failed to resolve new project ID.');
        }
      },
      onError: (err: any) => {
        message.error(`Failed to create Movie project: ${err.message || 'Unknown error'}`);
      }
    }
  );

  // 4 & 5. DELETE EPISODE CONFIRMATION MODAL WITH DETAILED SUMMARY
  const confirmDeleteEpisode = (ep: Episode) => {
    Modal.confirm({
      title: `Delete Episode "${episodeLabel} ${ep.episode_number}${ep.title ? ` — ${ep.title}` : ''}"?`,
      icon: <ExclamationCircleOutlined className="text-red-500" />,
      content: (
        <div className="space-y-2 text-xs text-gray-700 leading-relaxed">
          <Paragraph type="danger" className="font-bold !m-0">
            This action cannot be undone.
          </Paragraph>
          <p>This will permanently remove:</p>
          <ul className="pl-4 list-disc font-medium space-y-0.5">
            <li>Episode metadata & reference maps</li>
            <li>Associated target language Projects</li>
            <li>Scheduled Recording Sessions</li>
            <li>Actor Casting Placements</li>
            <li>Recorded Dialogue Progress</li>
            <li>Analytics Metrics</li>
          </ul>
        </div>
      ),
      okText: 'Delete',
      okType: 'danger',
      cancelText: 'Cancel',
      okButtonProps: { className: 'bg-red-600 hover:bg-red-700 font-bold border-0 rounded text-white' },
      cancelButtonProps: { className: 'rounded font-bold' },
      onOk: () => {
        deleteEpisode.mutate(ep.id);
      },
    });
  };

  const handleEditEpisodeOpen = (ep: Episode) => {
    setEditingEpisode(ep);
    episodeForm.setFieldsValue({
      episode_number: ep.episode_number,
      title: ep.title,
      season_id: ep.season,
    });
    setIsEpisodeModalOpen(true);
  };

  const deleteProject = useMutation(
    (id: string) => apiInstance.delete(`core/dubbing_project/${id}/`),
    {
      onSuccess: () => {
        message.success('Project deleted successfully.');
        queryClient.invalidateQueries(['job-episode-maps']);
        queryClient.invalidateQueries(['series', seriesId]);
        queryClient.invalidateQueries(['series']);
      },
      onError: () => {
        message.error('Could not delete project.');
      }
    }
  );

  const updateEpisode = useMutation(
    (values: any) => apiInstance.put(`dubbing/episode/${values.id}/`, values),
    {
      onSuccess: () => {
        message.success('Episode updated successfully.');
        queryClient.invalidateQueries(['episodes', seriesId]);
        queryClient.invalidateQueries(['job-episode-maps']);
        queryClient.invalidateQueries(['series', seriesId]);
        queryClient.invalidateQueries(['series']);
        setIsEpisodeModalOpen(false);
        episodeForm.resetFields();
      },
      onError: () => {
        message.error('Could not update episode.');
      }
    }
  );

  const handleFormFinish = (values: any) => {
    if (editingEpisode) {
      updateEpisode.mutate(values);
    } else {
      createEpisode.mutate({ ...values, dubLanguages: episodeDubLangSelection });
    }
  };

  if (seriesLoading || !seriesData) {
    return <Skeleton active paragraph={{ rows: 10 }} />;
  }

  const showSeasons = seriesData.type === 'series';
  const showEpisodes = seriesData.type !== 'movie';
  const episodeLabel = seriesData.type === 'collection' ? 'Movie' : 'Episode';
  const episodeLabelPlural = seriesData.type === 'collection' ? 'Movies' : 'Episodes';

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <Breadcrumb>
        <Breadcrumb.Item><Link href="/">Titles</Link></Breadcrumb.Item>
        <Breadcrumb.Item>{seriesData.name}</Breadcrumb.Item>
      </Breadcrumb>

      <div className="flex items-start justify-between flex-wrap gap-4">
        <div>
          <Title level={2} className="!m-0">{seriesData.name}</Title>
          <Space className="mt-2">
            <Badge color="blue" text={TYPE_LABELS[seriesData.type] || seriesData.type} />
            <Badge color="purple" text={languageMap.get(seriesData.source_language || '') || 'Unknown Source'} />
            {seriesData.genre && <Text type="secondary">{seriesData.genre}</Text>}
          </Space>
        </div>
        {canManageProjects && (
          <Space>
            <Button icon={<ContactsOutlined />} onClick={() => setIsAssignWriterModalOpen(true)}>
              Assign Writers
            </Button>
            <Button icon={<UserAddOutlined />} onClick={() => setIsAssignUserModalOpen(true)}>
              Assign Users
            </Button>
          </Space>
        )}
      </div>

      <Row gutter={[24, 24]}>
        <Col xs={24} lg={16} className="space-y-6">
          {/* TOOLBAR FOR SEARCH FILTER & EPISODES SORTING */}
          <div className="flex flex-wrap items-center justify-between gap-4 bg-gray-50 p-2.5 rounded-lg border border-gray-100">
            {dubLanguages.length > 1 ? (
              <div className="flex items-center gap-2">
                <GlobalOutlined className="text-gray-400" />
                <Select 
                  value={selectedLangFilter} 
                  onChange={setSelectedLangFilter} 
                  style={{ width: 170 }}
                  size="small"
                >
                  <Option value="all">All Languages</Option>
                  {dubLanguagesWithNames.map(dl => (
                    <Option key={dl.id} value={dl.language}>{dl.language_name}</Option>
                  ))}
                </Select>
              </div>
            ) : <div />}

            {/* 9. SORTING DROPDOWN SELECT */}
            {showEpisodes && episodes.length > 0 && (
              <div className="flex items-center gap-2">
                <SortAscendingOutlined className="text-gray-400" />
                <Select
                  value={episodeSortKey}
                  onChange={setEpisodeSortKey}
                  size="small"
                  style={{ width: 155 }}
                  options={[
                    { value: 'number', label: 'Ep Number' },
                    { value: 'title', label: 'Ep Title' },
                    { value: 'created', label: 'Recently Created' },
                    { value: 'updated', label: 'Recently Updated' },
                  ]}
                />
              </div>
            )}
          </div>

          {showSeasons && (
            <div className="space-y-4">
              <div className="flex justify-between items-center">
                <Text strong type="secondary" className="uppercase tracking-wider">Seasons</Text>
                {canManageProjects && (
                  <Button size="small" icon={<PlusOutlined />} onClick={() => {
                    seasonForm.setFieldsValue({ season_number: seasons.length + 1 });
                    setIsSeasonModalOpen(true);
                  }}>
                    Add Season
                  </Button>
                )}
              </div>

              {seasons.length > 0 ? (
                seasons.map(season => {
                  const seasonEps = episodesBySeason.get(season.id) || [];

                  return (
                    <Card 
                      key={season.id} 
                      size="small" 
                      title={`Season ${season.season_number}${season.title ? ` — ${season.title}` : ''}`}
                      extra={canManageProjects && (
                        <Space>
                          <Button size="small" type="text" icon={<PlusOutlined />} onClick={() => {
                            setEditingEpisode(null);
                            setAddEpisodeSeasonId(season.id);
                            
                            // 3. AUTO NUMBERING SUGGESTION FOR CURRENT SEASON
                            const maxNum = seasonEps.length > 0 ? Math.max(...seasonEps.map(e => e.episode_number)) + 1 : 1;
                            episodeForm.setFieldsValue({ 
                              season_id: season.id, 
                              season_number: season.season_number,
                              episode_number: maxNum,
                              title: undefined,
                            });
                            setEpisodeDubLangSelection(dubLanguages.map(dl => dl.language));
                            setIsEpisodeModalOpen(true);
                          }}>
                            Add Episode
                          </Button>
                          <Popconfirm title="Delete season?" onConfirm={() => deleteSeason.mutate(season.id)}>
                            <Button size="small" type="text" danger icon={<DeleteOutlined />} />
                          </Popconfirm>
                        </Space>
                      )}
                    >
                      {seasonEps.length > 0 ? (
                        <div className="space-y-2">
                          {seasonEps.map(ep => (
                            <EpisodeRow 
                              key={ep.id} 
                              episode={ep} 
                              label={episodeLabel}
                              dubLanguages={filteredDubLanguages} 
                              getProject={getProject}
                              onEdit={() => handleEditEpisodeOpen(ep)}
                              onDelete={() => confirmDeleteEpisode(ep)}
                              onDeleteProject={(id) => deleteProject.mutate(id)}
                              seasonNum={season.season_number}
                            />
                          ))}
                        </div>
                      ) : (
                        // 6. EMPTY STATE ALIGNMENT
                        <div className="py-6 flex flex-col items-center border border-dashed border-gray-200 rounded-lg">
                          <Empty 
                            description={
                              <div className="space-y-1">
                                <span className="font-semibold block text-gray-700">No episodes yet.</span>
                                <span className="text-[11px] text-gray-400 block">Create your first episode to begin production.</span>
                              </div>
                            } 
                          />
                        </div>
                      )}
                    </Card>
                  );
                })
              ) : (
                <Card className="text-center py-6 bg-gray-50 border-dashed border-gray-200">
                  <Text type="secondary">No seasons yet. Add a season to organize episodes.</Text>
                </Card>
              )}
            </div>
          )}

          {showEpisodes && !showSeasons && (
            <div className="space-y-4">
              <div className="flex justify-between items-center">
                <Text strong type="secondary" className="uppercase tracking-wider">{episodeLabelPlural}</Text>
                {canManageProjects && (
                  <Button size="small" icon={<PlusOutlined />} onClick={() => {
                    setEditingEpisode(null);
                    setAddEpisodeSeasonId(null);
                    
                    // 3. AUTO NUMBERING SUGGESTION FOR CURRENT SERIES
                    const maxNum = episodes.length > 0 ? Math.max(...episodes.map(e => e.episode_number)) + 1 : 1;
                    episodeForm.setFieldsValue({ 
                      episode_number: maxNum,
                      title: undefined,
                    });
                    setEpisodeDubLangSelection(dubLanguages.map(dl => dl.language));
                    setIsEpisodeModalOpen(true);
                  }}>
                    Add {episodeLabel}
                  </Button>
                )}
              </div>

              {episodes.length > 0 ? (
                <div className="space-y-2">
                  {episodes.map(ep => (
                    <EpisodeRow 
                      key={ep.id} 
                      episode={ep} 
                      label={episodeLabel}
                      dubLanguages={filteredDubLanguages} 
                      getProject={getProject}
                      onEdit={() => handleEditEpisodeOpen(ep)}
                      onDelete={() => confirmDeleteEpisode(ep)}
                      onDeleteProject={(id) => deleteProject.mutate(id)}
                    />
                  ))}
                </div>
              ) : (
                // 6. EMPTY STATE ALIGNMENT
                <Card className="text-center py-10 bg-gray-50/40 border-dashed border-gray-200 rounded-lg">
                  <Empty 
                    description={
                      <div className="space-y-1">
                        <span className="font-semibold block text-gray-700">No {episodeLabelPlural.toLowerCase()} yet.</span>
                        <span className="text-[11px] text-gray-400 block">Create your first episode to begin production.</span>
                      </div>
                    } 
                  />
                </Card>
              )}
            </div>
          )}

          {seriesData.type === 'movie' && filteredDubLanguages.length > 0 && (
            <div className="space-y-4">
              <Text strong type="secondary" className="uppercase tracking-wider">Dub Projects</Text>
              <div className="space-y-2">
                {filteredDubLanguages.map(dl => {
                  const proj = getProject(null, dl.id);
                  return (
                    <Card 
                      key={dl.id} 
                      size="small" 
                      className="hover:border-blue-300 transition-colors cursor-pointer" 
                      onClick={() => {
                        if (proj) {
                          router.push(`/project/${proj.id}`);
                        } else {
                          createMovieProject.mutate(dl.language);
                        }
                      }}
                    >
                      <div className="flex justify-between items-center">
                        <Space>
                          <Text strong>{dl.language_name} Dub</Text>
                          {!proj && <Tag color="orange" style={{ fontSize: '10px' }}>Setup Needed</Tag>}
                        </Space>
                        {createMovieProject.isLoading ? (
                          <Skeleton.Button active size="small" shape="round" />
                        ) : (
                          <ArrowRightOutlined className="text-gray-400" />
                        )}
                      </div>
                    </Card>
                  );
                })}
              </div>
            </div>
          )}
        </Col>

        <Col xs={24} lg={8} className="space-y-4">
          <Card 
            title={<><GlobalOutlined className="mr-2" />Dub Languages</>}
            size="small"
            extra={canManageProjects && <Button size="small" type="text" icon={<PlusOutlined />} onClick={() => setIsDubLangModalOpen(true)} />}
          >
            {dubLanguagesWithNames.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {dubLanguagesWithNames.map(dl => (
                  <Tag 
                    key={dl.id}
                    color="blue" 
                    className="group cursor-pointer m-0 py-0.5 px-2 flex items-center gap-1 transition-all rounded"
                  >
                    <span>{dl.language_name}</span>
                    {canManageProjects && (
                      <Popconfirm 
                        title="Remove dub language?" 
                        onConfirm={(e) => { e?.stopPropagation(); removeDubLang.mutate(dl.id); }}
                        okText="Yes"
                        cancelText="No"
                      >
                        <span 
                          onClick={(e) => e.stopPropagation()} 
                          className="opacity-0 group-hover:opacity-100 transition-opacity duration-150 flex items-center text-[10px] text-gray-400 hover:text-red-500 font-bold"
                        >
                          ×
                        </span>
                      </Popconfirm>
                    )}
                  </Tag>
                ))}
              </div>
            ) : (
              <Text type="secondary" className="text-xs">No dub languages yet.</Text>
            )}
          </Card>

          <Card 
            title={<><ContactsOutlined className="mr-2" />Assigned Writers</>}
            size="small"
            extra={canManageProjects && <Button size="small" type="text" icon={<PlusOutlined />} onClick={() => setIsAssignWriterModalOpen(true)} />}
          >
            {writerAssignments.length > 0 ? (
              <div className="space-y-1.5 text-xs">
                {writerAssignments.map((assignment: any) => {
                  const writer = assignment.writer_details;
                  if (!writer) return null;
                  return (
                    <div key={assignment.id} className="flex justify-between items-center py-1 border-b border-b-gray-100 last:border-b-0">
                      <Text>{writer.name}</Text>
                      {canManageProjects && (
                        <Popconfirm 
                          title="Remove writer assignment?" 
                          onConfirm={() => unassignWriterMutation.mutate(assignment.id)}
                          okText="Yes"
                          cancelText="No"
                        >
                          <Button size="small" type="link" danger className="p-0 text-[10px]">Remove</Button>
                        </Popconfirm>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <Text type="secondary" className="text-xs">No writers assigned yet.</Text>
            )}
          </Card>

          <Card 
            title={<><UserAddOutlined className="mr-2" />Assigned Users</>}
            size="small"
            extra={canManageProjects && <Button size="small" type="text" icon={<PlusOutlined />} onClick={() => setIsAssignUserModalOpen(true)} />}
          >
            {assignedUsersDetails.length > 0 ? (
              <div className="space-y-2 text-xs">
                {assignedUsersDetails.map((user: any) => (
                  <div key={user.assignmentId} className="flex justify-between items-start py-1 border-b border-b-gray-100 last:border-b-0">
                    <div>
                      <Text strong className="block text-xs">{user.name}</Text>
                      <Text type="secondary" style={{ fontSize: '10px' }} className="block">{user.email}</Text>
                    </div>
                    {canManageProjects && (
                      <Popconfirm 
                        title="Remove user project assignment?" 
                        onConfirm={() => assignUsersMutation.mutate(projectAssignments.filter(pa => pa.user !== user.userId).map(pa => pa.user))}
                        okText="Yes"
                        cancelText="No"
                      >
                        <Button size="small" type="link" danger className="p-0 text-[10px] mt-1">Remove</Button>
                      </Popconfirm>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <Text type="secondary" className="text-xs">No users assigned yet.</Text>
            )}
          </Card>

          <Card title="Summary" size="small">
            <div className="space-y-2 text-sm">
              <div className="flex justify-between"><Text type="secondary">Type</Text> <Text strong>{TYPE_LABELS[seriesData.type]}</Text></div>
              <div className="flex justify-between"><Text type="secondary">Source</Text> <Text strong>{languageMap.get(seriesData.source_language || '')}</Text></div>
              <div className="flex justify-between"><Text type="secondary">Dub Languages</Text> <Text strong>{dubLanguages.length}</Text></div>
              {showSeasons && <div className="flex justify-between"><Text type="secondary">Seasons</Text> <Text strong>{seasons.length}</Text></div>}
              {showEpisodes && <div className="flex justify-between"><Text type="secondary">{episodeLabelPlural}</Text> <Text strong>{episodes.length}</Text></div>}
              <div className="flex justify-between"><Text type="secondary">Total Projects</Text> <Text strong>{seriesJobEpisodeMaps.length}</Text></div>
            </div>
          </Card>
        </Col>
      </Row>

      {/* Season Modal */}
      <Modal
        title="Add Season"
        open={isSeasonModalOpen}
        onCancel={() => setIsSeasonModalOpen(false)}
        onOk={() => seasonForm.submit()}
        confirmLoading={createSeason.isLoading}
        width={680}
        bodyStyle={{ maxHeight: 'calc(80vh - 110px)', overflowY: 'auto', overflowX: 'hidden' }}
        cancelText="Cancel"
        okText="Create"
      >
        <Form form={seasonForm} layout="vertical" onFinish={(v) => createSeason.mutate(v)}>
          <Form.Item name="season_number" label="Season Number" rules={[{ required: true }]}><InputNumber className="w-full" min={1} /></Form.Item>
          <Form.Item name="title" label="Title (optional)"><Input placeholder="e.g. The Beginning" /></Form.Item>
        </Form>
      </Modal>

      {/* Episode Modal */}
      <Modal
        title={editingEpisode ? `Edit ${episodeLabel}` : `Add ${episodeLabel}`}
        open={isEpisodeModalOpen}
        onCancel={() => {
          setIsEpisodeModalOpen(false);
          setEditingEpisode(null);
          episodeForm.resetFields();
        }}
        onOk={() => episodeForm.submit()}
        confirmLoading={createEpisode.isLoading || updateEpisode.isLoading}
        cancelButtonProps={{ disabled: createEpisode.isLoading || updateEpisode.isLoading }}
        closable={!createEpisode.isLoading && !updateEpisode.isLoading}
        maskClosable={!createEpisode.isLoading && !updateEpisode.isLoading}
        width={780}
        bodyStyle={{ maxHeight: 'calc(80vh - 110px)', overflowY: 'auto', overflowX: 'hidden' }}
        cancelText="Cancel"
        okText={editingEpisode ? "Save" : "Create"}
      >
        {episodeCreationProgress && (
          <Alert
            className="mb-4"
            type="info"
            showIcon
            message={`Creating project ${episodeCreationProgress.current} of ${episodeCreationProgress.total}…`}
          />
        )}
        <Form form={episodeForm} layout="vertical" onFinish={handleFormFinish}>
          <Form.Item name="season_id" hidden><Input /></Form.Item>
          <Form.Item name="season_number" hidden><InputNumber /></Form.Item>
          <Row gutter={16}>
            <Col span={12}><Form.Item name="episode_number" label={`${episodeLabel} Number`} rules={[{ required: true }]}><InputNumber className="w-full" min={1} /></Form.Item></Col>
            <Col span={12}><Form.Item name="title" label="Title (optional)"><Input placeholder="Title" /></Form.Item></Col>
          </Row>
          
          {/* Render target language mappings only on Create mode */}
          {!editingEpisode && dubLanguages.length > 0 && (
            <div className="mb-4">
              <div className="flex justify-between mb-1">
                <Text strong className="text-xs">Create dub projects for</Text>
                <a className="text-[10px]" onClick={() => {
                  if (episodeDubLangSelection.length === dubLanguages.length) setEpisodeDubLangSelection([]);
                  else setEpisodeDubLangSelection(dubLanguages.map(dl => dl.language));
                }}>Toggle All</a>
              </div>
              <div className="border rounded p-2 max-h-32 overflow-auto bg-gray-50 space-y-1">
                {dubLanguagesWithNames.map(dl => (
                  <div key={dl.id}>
                    <Checkbox 
                      checked={episodeDubLangSelection.includes(dl.language)}
                      onChange={(e) => setEpisodeDubLangSelection(prev => e.target.checked ? [...prev, dl.language] : prev.filter(l => l !== dl.language))}
                    >
                      {dl.language_name}
                    </Checkbox>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Form>
      </Modal>

      {/* Dub Language Modal */}
      <Modal
        title="Add Dub Language"
        open={isDubLangModalOpen}
        onCancel={() => setIsDubLangModalOpen(false)}
        onOk={() => dubLangForm.submit()}
        confirmLoading={addDubLanguage.isLoading}
        cancelButtonProps={{ disabled: addDubLanguage.isLoading }}
        closable={!addDubLanguage.isLoading}
        maskClosable={!addDubLanguage.isLoading}
        width={680}
        bodyStyle={{ maxHeight: 'calc(80vh - 110px)', overflowY: 'auto', overflowX: 'hidden' }}
        cancelText="Cancel"
        okText="Add"
      >
        {dubLangCreationProgress && (
          <Alert
            className="mb-4"
            type="info"
            showIcon
            message={`Creating project ${dubLangCreationProgress.current} of ${dubLangCreationProgress.total}…`}
          />
        )}
        <Form form={dubLangForm} layout="vertical" onFinish={(v) => addDubLanguage.mutate({ ...v, episodeIds: dubLangEpisodeSelection })}>
          <Form.Item name="language" label="Target Language" rules={[{ required: true }]}>
            <Select showSearch placeholder="Select language">
              {availableDubLangs.map(l => (
                <Option key={l.id} value={l.id}>{l.language} ({l.lang_code})</Option>
              ))}
            </Select>
          </Form.Item>

          {showEpisodes && episodes.length > 0 && (
            <div className="mb-4">
              <div className="flex justify-between mb-1">
                <Text strong className="text-xs">Create projects for {episodeLabelPlural.toLowerCase()}</Text>
                <a className="text-[10px]" onClick={() => {
                  if (dubLangEpisodeSelection.length === episodes.length) setDubLangEpisodeSelection([]);
                  else setDubLangEpisodeSelection(episodes.map(ep => ep.id));
                }}>Toggle All</a>
              </div>
              <div className="border rounded p-2 max-h-32 overflow-auto bg-gray-50 space-y-1">
                {episodes.map(ep => {
                  const ssn = seasons.find(s => s.id === ep.season);
                  return (
                    <div key={ep.id}>
                      <Checkbox 
                        checked={dubLangEpisodeSelection.includes(ep.id)}
                        onChange={(e) => setDubLangEpisodeSelection(prev => e.target.checked ? [...prev, ep.id] : prev.filter(id => id !== ep.id))}
                      >
                        <Text className="text-xs">
                          {ssn ? `S${ssn.season_number} ` : ''}{episodeLabel} {ep.episode_number}{ep.title ? ` — ${ep.title}` : ''}
                        </Text>
                      </Checkbox>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </Form>
      </Modal>

      {/* Assign Writers Modal */}
      <Modal
        title="Assign Writers"
        open={isAssignWriterModalOpen}
        onCancel={() => {
          setIsAssignWriterModalOpen(false);
          assignWriterForm.resetFields();
        }}
        onOk={() => assignWriterForm.submit()}
        confirmLoading={assignWritersMutation.isLoading}
        width={680}
        bodyStyle={{ maxHeight: 'calc(80vh - 110px)', overflowY: 'auto', overflowX: 'hidden' }}
        cancelText="Cancel"
        okText="Save"
      >
        <Form form={assignWriterForm} layout="vertical" onFinish={(v) => assignWritersMutation.mutate(v.writer_ids || [])}>
          <Form.Item name="writer_ids" label="Select Writers (Multi-select)" rules={[{ required: true, message: 'Please select at least one writer' }]}>
            <Select mode="multiple" showSearch placeholder="Select writers" optionFilterProp="children">
              {activeWriters.map((w: any) => (
                <Option key={w.id} value={w.id}>
                  {w.name}
                </Option>
              ))}
            </Select>
          </Form.Item>
        </Form>
      </Modal>

      {/* Assign Users Modal */}
      <Modal
        title="Assign Users"
        open={isAssignUserModalOpen}
        onCancel={() => {
          setIsAssignUserModalOpen(false);
          assignUserForm.resetFields();
        }}
        onOk={() => assignUserForm.submit()}
        confirmLoading={assignUsersMutation.isLoading}
        width={680}
        bodyStyle={{ maxHeight: 'calc(80vh - 110px)', overflowY: 'auto', overflowX: 'hidden' }}
        cancelText="Cancel"
        okText="Save"
      >
        <Form form={assignUserForm} layout="vertical" onFinish={(v) => assignUsersMutation.mutate(v.user_ids || [])}>
          <Form.Item name="user_ids" label="Select System Users (Multi-select)" rules={[{ required: true, message: 'Please select at least one user' }]}>
            <Select 
              mode="multiple" 
              showSearch 
              placeholder="Select users" 
              optionFilterProp="label"
              options={selectOptions}
            />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}

// Sub-component for rendering the episode row (8. Standardized Naming Codes)
function EpisodeRow({
  episode,
  label,
  dubLanguages,
  getProject,
  onEdit,
  onDelete,
  onDeleteProject,
  seasonNum,
}: {
  episode: Episode;
  label: string;
  dubLanguages: any[];
  getProject: (episodeId: string | null, dubLangId: string) => JobEpisodeMap | undefined;
  onEdit: () => void;
  onDelete: () => void;
  onDeleteProject: (id: string) => void;
  seasonNum?: number;
}) {
  const { canManageProjects } = useAuth();
  // Compute S01E01 style codes if season number is defined, otherwise fallback to Ep 3
  const formattedCode = seasonNum != null
    ? `S${seasonNum.toString().padStart(2, '0')}E${episode.episode_number.toString().padStart(2, '0')}`
    : `Ep ${episode.episode_number}`;

  return (
    <div className="flex items-center justify-between p-2 rounded border bg-white hover:border-amber-200 hover:shadow-xs transition-all group">
      <div className="flex items-center gap-3">
        <Text strong className="text-xs text-gray-800 w-16 select-all font-mono">{formattedCode}</Text>
        {episode.title && (
          <Text type="secondary" className="text-xs text-gray-500 font-medium">
            — &nbsp;{episode.title}
          </Text>
        )}
      </div>
      <div className="flex items-center gap-2">
        {dubLanguages.map(dl => {
          const proj = getProject(episode.id, dl.id);
          if (!proj) return null;
          return (
            <Tag 
              key={proj.id}
              color="blue" 
              className="group cursor-pointer m-0 py-0.5 px-2 flex items-center gap-1 transition-all rounded"
            >
              <Link href={`/project/${proj.id}`}>
                <span className="font-semibold text-[11px] text-blue-600 hover:text-blue-800 flex items-center gap-1">
                  {dl.language_name} <RightOutlined className="text-[8px]" />
                </span>
              </Link>
              {canManageProjects && (
                <Popconfirm 
                  title="Delete project?" 
                  onConfirm={(e) => { e?.stopPropagation(); onDeleteProject(proj.id); }}
                  okText="Yes"
                  cancelText="No"
                >
                  <span 
                    onClick={(e) => e.stopPropagation()} 
                    className="opacity-0 group-hover:opacity-100 transition-opacity duration-150 flex items-center text-[10px] text-gray-400 hover:text-red-500 font-bold"
                  >
                    ×
                  </span>
                </Popconfirm>
              )}
            </Tag>
          );
        })}
        {canManageProjects && (
          <Space size={4} className="opacity-0 group-hover:opacity-100 transition-opacity">
            {/* Edit Button */}
            <Button 
              size="small" 
              type="text" 
              icon={<EditOutlined className="text-gray-400 hover:text-amber-500" />} 
              onClick={(e) => { e.stopPropagation(); onEdit(); }} 
            />
            {/* Delete Button */}
            <Button 
              size="small" 
              type="text" 
              danger 
              icon={<DeleteOutlined />} 
              onClick={(e) => { e.stopPropagation(); onDelete(); }} 
            />
          </Space>
        )}
      </div>
    </div>
  );
}
