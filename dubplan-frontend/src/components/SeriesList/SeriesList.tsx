import { useMemo, useState, useEffect } from 'react';
import { useRouter } from 'next/router';
import {
  Card,
  Empty,
  Skeleton,
  Tag,
  Typography,
  Alert,
  Input,
  Radio,
  Button,
  Modal,
  Form,
  Select,
  Popconfirm,
  Upload,
  message,
  Space,
  Badge,
  Tooltip,
} from 'antd';
import {
  PlusOutlined,
  SearchOutlined,
  PlaySquareOutlined,
  VideoCameraOutlined,
  FolderOutlined,
  StarOutlined,
  StarFilled,
  DeleteOutlined,
  EditOutlined,
  ProjectOutlined,
  GlobalOutlined,
  DollarOutlined,
  LoadingOutlined,
  UploadOutlined,
  ExclamationCircleOutlined,
} from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from 'react-query';
import { apiInstance } from '@utils';
import Link from 'next/link';
import type { Series } from '../../types/series';
import type { JobEpisodeMap } from '../../types/dubbing';
import { useFavorites } from '../../hooks/useFavorites';
import { useAuth } from '@contexts/AuthContext';
import { EmptyStateCard } from '../Common/EmptyStateCard';

const { Title, Text, Paragraph } = Typography;
const { Option } = Select;

// Extract base protocol + domain + port of Django backend
const getBackendHost = () => {
  if (typeof window === 'undefined') return 'http://localhost:8000';
  // Try using next config or environment, default to standard development backend
  const url = process.env.NEXT_PUBLIC_SERVER_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return 'http://localhost:8000';
  }
};

const getPosterUrl = (posterPath?: string | null) => {
  if (!posterPath) return null;
  if (posterPath.startsWith('http://') || posterPath.startsWith('https://')) {
    return posterPath;
  }
  return `${getBackendHost()}${posterPath}`;
};

const TYPE_FILTERS: { label: string; value: 'all' | Series['type'] }[] = [
  { label: 'All', value: 'all' },
  { label: 'Series', value: 'series' },
  { label: 'Movie', value: 'movie' },
];

const CURRENCY_OPTIONS = [
  { label: 'USD ($)', value: 'USD' },
  { label: 'EUR (€)', value: 'EUR' },
  { label: 'GBP (£)', value: 'GBP' },
  { label: 'INR (₹)', value: 'INR' },
  { label: 'JPY (¥)', value: 'JPY' },
  { label: 'AUD ($)', value: 'AUD' },
  { label: 'CAD ($)', value: 'CAD' },
  { label: 'CHF (CHF)', value: 'CHF' },
  { label: 'CNY (¥)', value: 'CNY' },
];

function normalizeSeriesList(payload: unknown): Series[] {
  if (Array.isArray(payload)) return payload as Series[];
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    if (Array.isArray(obj.results)) return obj.results as Series[];
    if (Array.isArray(obj.data)) return obj.data as Series[];
  }
  return [];
}

interface Language {
  id: string;
  language: string;
  lang_code: string;
}

function normalizeLanguages(payload: unknown): Language[] {
  if (Array.isArray(payload)) return payload as Language[];
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    if (Array.isArray(obj.results)) return obj.results as Language[];
    if (Array.isArray(obj.data)) return obj.data as Language[];
  }
  return [];
}

const SeriesList = () => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { isFavorite, toggleFavorite } = useFavorites();
  const { canManageProjects } = useAuth();

  // Local State
  const [selectedSeriesId, setSelectedSeriesId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | Series['type']>('all');

  // Modals Local State
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingSeries, setEditingSeries] = useState<Series | null>(null);

  // Form reference for poster upload/file fields
  const [createForm] = Form.useForm();
  const [editForm] = Form.useForm();
  const [createPosterFile, setCreatePosterFile] = useState<any>(null);
  const [editPosterFile, setEditPosterFile] = useState<any>(null);

  // Multi-select dub-language chip builder state
  const [selectedDubLangIds, setSelectedDubLangIds] = useState<string[]>([]);

  // Project Filter insideselected title workspace
  const [projectSearchQuery, setProjectSearchQuery] = useState('');
  const [projectStatusFilter, setProjectStatusFilter] = useState<'all' | 'casting' | 'recording' | 'completed'>('all');

  // Queries
  const { data, isLoading, isError, error } = useQuery(['series'], () =>
    apiInstance.get('dubbing/series/')
  );

  const { data: languagesData } = useQuery(['languages'], () =>
    apiInstance.get('internal/language/')
  );

  const { data: jobEpisodeMapsData } = useQuery<JobEpisodeMap[]>(['job-episode-maps'], () =>
    apiInstance.get<any, JobEpisodeMap[]>('dubbing/job-episode-map/')
  );

  const seriesList = useMemo(() => normalizeSeriesList(data), [data]);
  const languages = useMemo(() => normalizeLanguages(languagesData), [languagesData]);
  const jobEpisodeMaps = useMemo(() => jobEpisodeMapsData || [], [jobEpisodeMapsData]);

  const languageMap = useMemo(() => new Map(languages.map((l) => [l.id, l])), [languages]);

  // Watch source_language fields from create and edit forms
  const createSourceLangId = Form.useWatch('source_language', createForm);
  const editSourceLangId = Form.useWatch('source_language', editForm);

  // Filter out the source language from the available dub languages
  const createDubLangOptions = useMemo(() => {
    return languages.filter((l) => l.id !== createSourceLangId);
  }, [languages, createSourceLangId]);

  const editDubLangOptions = useMemo(() => {
    return languages.filter((l) => l.id !== editSourceLangId);
  }, [languages, editSourceLangId]);

  // Clean up selected target dub languages if they match the selected source language
  useEffect(() => {
    if (createSourceLangId) {
      setSelectedDubLangIds((prev) => prev.filter((id) => id !== createSourceLangId));
    }
  }, [createSourceLangId]);

  useEffect(() => {
    if (editSourceLangId) {
      setSelectedDubLangIds((prev) => prev.filter((id) => id !== editSourceLangId));
    }
  }, [editSourceLangId]);

  // Filter and Search Titles
  const filteredSeriesList = useMemo(() => {
    return seriesList.filter((item) => {
      const matchesSearch = item.name.toLowerCase().includes(searchQuery.trim().toLowerCase());
      const matchesType = typeFilter === 'all' || item.type === typeFilter;
      return matchesSearch && matchesType;
    });
  }, [seriesList, searchQuery, typeFilter]);

  // Set the first series as selected if none is selected and list exists
  useEffect(() => {
    if (filteredSeriesList.length > 0 && !selectedSeriesId) {
      setSelectedSeriesId(filteredSeriesList[0].id);
    }
  }, [filteredSeriesList, selectedSeriesId]);

  const selectedSeries = useMemo(() => {
    return seriesList.find((s) => s.id === selectedSeriesId) || null;
  }, [seriesList, selectedSeriesId]);

  // Filter projects for selected series
  const filteredProjects = useMemo(() => {
    if (!selectedSeriesId) return [];
    // Get projects matching selected series
    const seriesProjects = jobEpisodeMaps.filter((jem) => jem.series_id === selectedSeriesId);
    
    // Apply search and status filter
    return seriesProjects.filter((project) => {
      const seasonPrefix = project.season_number != null ? `s${project.season_number} ` : '';
      const nameMatch =
        (project.episode_title || '').toLowerCase().includes(projectSearchQuery.trim().toLowerCase()) ||
        `ep. ${project.episode_number || ''}`.toLowerCase().includes(projectSearchQuery.trim().toLowerCase()) ||
        `${seasonPrefix}ep. ${project.episode_number || ''}`.toLowerCase().includes(projectSearchQuery.trim().toLowerCase()) ||
        (project.language_name || '').toLowerCase().includes(projectSearchQuery.trim().toLowerCase());

      if (projectStatusFilter === 'casting') {
        return nameMatch && !project.casting_initialized;
      }
      if (projectStatusFilter === 'recording') {
        return nameMatch && project.casting_initialized;
      }
      // Completed is currently mock/none, so show empty for completed to avoid incorrect logic
      if (projectStatusFilter === 'completed') {
        return false;
      }
      return nameMatch;
    });
  }, [jobEpisodeMaps, selectedSeriesId, projectSearchQuery, projectStatusFilter]);

  // Mutations
  const createSeriesMutation = useMutation(
    (formData: FormData) =>
      apiInstance.post('dubbing/series/', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      }),
    {
      onSuccess: () => {
        message.success('Title created successfully!');
        queryClient.invalidateQueries(['series']);
        setIsCreateModalOpen(false);
        createForm.resetFields();
        setCreatePosterFile(null);
        setSelectedDubLangIds([]);
      },
      onError: (err: any) => {
        message.error(`Failed to create Title: ${err.message || 'Unknown error'}`);
      },
    }
  );

  const editSeriesMutation = useMutation(
    ({ id, formData }: { id: string; formData: FormData }) =>
      apiInstance.patch(`dubbing/series/${id}/`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      }),
    {
      onSuccess: () => {
        message.success('Title updated successfully!');
        queryClient.invalidateQueries(['series']);
        setIsEditModalOpen(false);
        editForm.resetFields();
        setEditPosterFile(null);
        setSelectedDubLangIds([]);
        setEditingSeries(null);
      },
      onError: (err: any) => {
        message.error(`Failed to update Title: ${err.message || 'Unknown error'}`);
      },
    }
  );

  const deleteSeriesMutation = useMutation(
    (id: string) => apiInstance.delete(`dubbing/series/${id}/`),
    {
      onSuccess: (_, deletedId) => {
        message.success('Title and all associated assets deleted successfully!');
        queryClient.invalidateQueries(['series']);
        
        // Dynamic cleanup of Favorites & Recently Viewed entries
        try {
          const rawFavs = localStorage.getItem('pinned_dubplan');
          if (rawFavs) {
            const favs = JSON.parse(rawFavs);
            const next = favs.filter((f: any) => f.id !== deletedId);
            localStorage.setItem('pinned_dubplan', JSON.stringify(next));
          }
          const rawViewed = localStorage.getItem('viewed_dubplan');
          if (rawViewed) {
            const viewed = JSON.parse(rawViewed);
            const next = viewed.filter((v: any) => v.id !== deletedId);
            localStorage.setItem('viewed_dubplan', JSON.stringify(next));
          }
          window.dispatchEvent(new Event('storage'));
        } catch (e) {
          console.error('Error cleaning up local storage keys:', e);
        }

        if (selectedSeriesId === deletedId) {
          setSelectedSeriesId(null);
        }
      },
      onError: (err: any) => {
        message.error(`Failed to delete Title: ${err.message || 'Unknown error'}`);
      },
    }
  );

  const confirmDeleteSeries = (item: Series) => {
    Modal.confirm({
      title: `Delete Title "${item.name}"?`,
      icon: <ExclamationCircleOutlined className="text-red-500" />,
      content: (
        <div className="space-y-2 text-xs text-gray-700 leading-relaxed">
          <Paragraph type="danger" className="font-bold !m-0">
            This action cannot be undone.
          </Paragraph>
          <p>This will permanently remove:</p>
          <ul className="pl-4 list-disc font-medium space-y-0.5">
            <li>Title & Series Metadata</li>
            <li>All associated Projects</li>
            <li>Scripts & Parser Chunks</li>
            <li>Characters & Cast Placements</li>
            <li>Recording Sessions & Booth Bookings</li>
            <li>Dialogues Recording Progress</li>
            <li>Analytics Logs</li>
            <li>Favorites & Recently Viewed bookmarks</li>
          </ul>
        </div>
      ),
      okText: 'Delete',
      okType: 'danger',
      cancelText: 'Cancel',
      okButtonProps: { className: 'bg-red-600 hover:bg-red-700 font-bold border-0 rounded text-white' },
      cancelButtonProps: { className: 'rounded font-bold' },
      onOk: () => {
        deleteSeriesMutation.mutate(item.id);
      },
    });
  };

  // Form Submissions
  const handleCreateSubmit = (values: any) => {
    if (selectedDubLangIds.length === 0) {
      message.error('Please select at least one dub language.');
      return;
    }
    const formData = new FormData();
    formData.append('name', values.name);
    if (values.description) formData.append('description', values.description);
    formData.append('type', values.type);
    if (values.source_language) formData.append('source_language', values.source_language);
    if (values.genre) formData.append('genre', values.genre);
    if (values.base_currency) formData.append('base_currency', values.base_currency);
    if (createPosterFile) formData.append('poster', createPosterFile);
    selectedDubLangIds.forEach((langId) => {
      formData.append('dub_language_ids', langId);
    });

    createSeriesMutation.mutate(formData);
  };

  const handleEditSubmit = (values: any) => {
    if (!editingSeries) return;
    if (selectedDubLangIds.length === 0) {
      message.error('Please select at least one dub language.');
      return;
    }
    const formData = new FormData();
    formData.append('name', values.name);
    formData.append('description', values.description || '');
    formData.append('type', values.type);
    formData.append('source_language', values.source_language || '');
    formData.append('genre', values.genre || '');
    formData.append('base_currency', values.base_currency || '');
    if (editPosterFile) {
      formData.append('poster', editPosterFile);
    }
    selectedDubLangIds.forEach((langId) => {
      formData.append('dub_language_ids', langId);
    });

    editSeriesMutation.mutate({ id: editingSeries.id, formData });
  };

  const openEditModal = (series: Series) => {
    setEditingSeries(series);
    setIsEditModalOpen(true);
    // Pre-populate fields
    editForm.setFieldsValue({
      name: series.name,
      description: series.description,
      type: series.type,
      source_language: series.source_language,
      genre: series.genre,
      base_currency: series.base_currency,
    });
    // Pre-populate dub languages
    const preselectedLangs = series.dub_languages?.map((dl) => dl.language) || [];
    setSelectedDubLangIds(preselectedLangs);
  };

  const renderMaxTagPlaceholder = (omittedValues: any[]) => {
    const omittedNames = omittedValues.map((val) => {
      const lang = languageMap.get(val.value);
      return lang ? `${lang.language} (${lang.lang_code})` : val.label;
    });
    return (
      <Tooltip title={omittedNames.join(', ')}>
        <span className="cursor-pointer text-blue-600 font-medium">+{omittedValues.length} more</span>
      </Tooltip>
    );
  };

  const renderDubLangOptions = (options: Language[], selectedIds: string[]) => {
    const selected = options.filter((l) => selectedIds.includes(l.id));
    const unselected = options.filter((l) => !selectedIds.includes(l.id));

    const nodes: React.ReactNode[] = [];
    if (selected.length > 0) {
      selected.forEach((l) => {
        nodes.push(
          <Option key={l.id} value={l.id}>
            {l.language} ({l.lang_code})
          </Option>
        );
      });
      nodes.push(
        <Option key="divider-selected" disabled style={{ color: '#999', fontSize: '11px', textAlign: 'center', cursor: 'default' }}>
          ────────────────────
        </Option>
      );
    }
    unselected.forEach((l) => {
      nodes.push(
        <Option key={l.id} value={l.id}>
          {l.language} ({l.lang_code})
        </Option>
      );
    });
    return nodes;
  };

  const getTypeIcon = (type: Series['type']) => {
    switch (type) {
      case 'movie':
        return <VideoCameraOutlined className="text-xl text-blue-500" />;
      default:
        return <PlaySquareOutlined className="text-xl text-purple-500" />;
    }
  };

  return (
    <div className="flex flex-col lg:flex-row gap-6 min-h-[calc(100vh-120px)]">
      {/* LEFT PANE: SEARCHABLE SERIES LIST */}
      <div className="w-full lg:w-[360px] shrink-0 bg-white dark:bg-zinc-900 p-4 rounded-xl border border-gray-100 dark:border-zinc-800 flex flex-col h-full shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <Title level={4} style={{ margin: 0 }} className="dark:text-zinc-100">
            Titles
          </Title>
          {canManageProjects && (
            <Button
              type="primary"
              icon={<PlusOutlined />}
              size="small"
              onClick={() => {
                setIsCreateModalOpen(true);
                createForm.resetFields();
                setSelectedDubLangIds([]);
                setCreatePosterFile(null);
              }}
            >
              Add Title
            </Button>
          )}
        </div>

        {/* Search & Filter */}
        <div className="space-y-3 mb-4">
          <Input
            prefix={<SearchOutlined className="text-gray-400" />}
            placeholder="Search titles..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            allowClear
            size="small"
          />
          <Radio.Group
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            optionType="button"
            buttonStyle="solid"
            size="small"
            className="w-full flex justify-between overflow-hidden rounded-md"
          >
            {TYPE_FILTERS.map((f, idx) => (
              <Radio.Button
                key={f.value}
                value={f.value}
                className={`flex-1 flex items-center justify-center text-xs px-1 !h-[28px] !leading-none ${
                  idx === 0
                    ? '!rounded-l-md !rounded-r-none'
                    : idx === TYPE_FILTERS.length - 1
                    ? '!rounded-r-md !rounded-l-none'
                    : '!rounded-none'
                }`}
              >
                {f.label}
              </Radio.Button>
            ))}
          </Radio.Group>
        </div>

        {/* List Content */}
        <div className="overflow-y-auto space-y-2 max-h-[550px] pr-1 flex-1">
          {isLoading && <Skeleton active paragraph={{ rows: 6 }} />}

          {isError && (
            <Alert
              type="warning"
              showIcon
              message="Failed to load titles"
              description={error instanceof Error ? error.message : 'Unknown backend error.'}
            />
          )}

          {!isLoading && !isError && seriesList.length === 0 && (
            <Empty description="No titles created yet." />
          )}

          {!isLoading && !isError && seriesList.length > 0 && filteredSeriesList.length === 0 && (
            <Empty description="No matching titles." />
          )}

          {!isLoading &&
            !isError &&
            filteredSeriesList.map((item) => {
              const isSelected = item.id === selectedSeriesId;
              const hasStar = isFavorite(item.id);
              return (
                <div
                  key={item.id}
                  onClick={() => setSelectedSeriesId(item.id)}
                  className={`group relative p-3 rounded-lg border cursor-pointer transition-all duration-200 flex items-start gap-3 ${
                    isSelected
                      ? 'bg-amber-50/60 border-amber-200 dark:bg-zinc-800 dark:border-amber-500/80 dark:text-zinc-100'
                      : 'bg-white hover:bg-gray-50 border-gray-100 hover:border-gray-200 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:border-zinc-800 dark:hover:border-zinc-700 dark:text-zinc-200'
                  }`}
                >
                  <div className="mt-0.5">{getTypeIcon(item.type)}</div>
                  <div className="flex-1 min-w-0 pr-12">
                    <Text strong className="block truncate text-sm text-gray-950 dark:text-zinc-100">
                      {item.name}
                    </Text>
                    <Text type="secondary" className="block text-xs truncate text-gray-500 dark:text-zinc-400">
                      {item.genre || 'No genre'} · {item.project_count || 0} projects
                    </Text>
                  </div>

                  {/* Actions: Hover Revealed */}
                  <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1.5 opacity-0 group-hover:opacity-100 transition-opacity duration-150">
                    <Button
                      type="text"
                      size="small"
                      style={{ padding: '0 4px' }}
                      icon={
                        hasStar ? (
                          <StarFilled style={{ color: '#fadb14' }} />
                        ) : (
                          <StarOutlined className="text-gray-400 dark:text-zinc-400 hover:text-yellow-500 dark:hover:text-yellow-400" />
                        )
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleFavorite({ id: item.id, type: 'series', name: item.name });
                      }}
                    />
                    {canManageProjects && (
                      <Button
                        type="text"
                        danger
                        size="small"
                        style={{ padding: '0 4px' }}
                        icon={<DeleteOutlined className="text-red-500 dark:text-red-400" />}
                        onClick={(e) => {
                          e.stopPropagation();
                          confirmDeleteSeries(item);
                        }}
                      />
                    )}
                  </div>

                  {/* Static Star if already favorite but not hovered */}
                  {hasStar && (
                    <div className="absolute right-3 top-1/2 -translate-y-1/2 group-hover:hidden transition-all">
                      <StarFilled style={{ color: '#fadb14', fontSize: 13 }} />
                    </div>
                  )}
                </div>
              );
            })}
        </div>
      </div>

      {/* RIGHT PANE: SELECTED SERIES PROJECTS WORKSPACE */}
      <div className="flex-1 bg-white p-6 rounded-xl border border-gray-100 flex flex-col shadow-sm min-w-0">
        {!selectedSeries ? (
          <div className="flex flex-col items-center justify-center py-20 flex-1">
            <Empty description="Select a title from the list to view its workspace." />
          </div>
        ) : (
          <div className="space-y-6">
            {/* Selected Series Header with Poster */}
            <div className="flex flex-col md:flex-row gap-5 items-start bg-transparent p-4 rounded-xl border border-gray-100 dark:border-zinc-800">
              {/* Poster Image */}
              <div className="w-[100px] h-[135px] shrink-0 bg-gray-200 rounded-lg overflow-hidden border border-gray-200 flex items-center justify-center shadow-sm">
                {selectedSeries.poster ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={getPosterUrl(selectedSeries.poster) || ''}
                    alt={`${selectedSeries.name} Poster`}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center text-gray-400 text-xs">
                    {getTypeIcon(selectedSeries.type)}
                    <span className="mt-1">No Poster</span>
                  </div>
                )}
              </div>

              {/* Title Meta Data */}
              <div className="flex-1 min-w-0 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-xl font-extrabold tracking-tight text-gray-950 dark:text-zinc-50 m-0 truncate">
                    {selectedSeries.name}
                  </h2>
                  <Tag color="purple" className="capitalize text-xs">
                    {selectedSeries.type}
                  </Tag>
                  <Tag color={selectedSeries.status === 1 ? 'green' : 'default'} className="text-xs">
                    {selectedSeries.status === 1 ? 'active' : 'inactive'}
                  </Tag>
                </div>

                {selectedSeries.description && (
                  <Paragraph className="text-sm text-gray-800 dark:text-zinc-200 line-clamp-2 !m-0 font-medium">
                    {selectedSeries.description}
                  </Paragraph>
                )}

                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-750 dark:text-zinc-300 pt-1 font-bold">
                  <span>
                    <strong>Genre:</strong> {selectedSeries.genre || '—'}
                  </span>
                  <span>
                    <strong>Source Language:</strong>{' '}
                    {selectedSeries.source_language_name || '—'}{' '}
                    {selectedSeries.source_language_code && `(${selectedSeries.source_language_code})`}
                  </span>
                  <span>
                    <strong>Currency:</strong> {selectedSeries.base_currency || '—'}
                  </span>
                </div>

                {/* Dub Languages */}
                <div className="flex flex-wrap gap-1 pt-1.5 items-center">
                  <span className="text-xs text-gray-750 dark:text-zinc-300 font-bold mr-1.5">Target Dub Languages:</span>
                  {selectedSeries.dub_languages && selectedSeries.dub_languages.length > 0 ? (
                    selectedSeries.dub_languages.map((dl) => (
                      <Tag key={dl.id} color="blue" className="text-xs">
                        {dl.language_name} ({dl.lang_code})
                      </Tag>
                    ))
                  ) : (
                    <Text type="secondary" className="text-xs">
                      No dub languages configured.
                    </Text>
                  )}
                </div>
              </div>

              {/* Header Actions */}
              <div className="flex flex-row md:flex-col gap-2 shrink-0 w-full md:w-auto">
                {canManageProjects && (
                  <Button
                    icon={<EditOutlined />}
                    size="small"
                    className="flex-1 md:flex-initial"
                    onClick={() => openEditModal(selectedSeries)}
                  >
                    Edit Title
                  </Button>
                )}
                <Link href={`/series/${selectedSeries.id}/master-characters`}>
                  <Button icon={<ProjectOutlined />} size="small" className="w-full flex-1 md:flex-initial">
                    Master Characters
                  </Button>
                </Link>
                <Link href={`/series/${selectedSeries.id}`}>
                  <Button type="primary" size="small" className="w-full flex-1 md:flex-initial">
                    Manage Content
                  </Button>
                </Link>
              </div>
            </div>

            {/* PROJECTS WORKSPACE SECTION */}
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                <Title level={5} style={{ margin: 0 }}>
                  {selectedSeries.type === 'movie' ? `Dubbing Projects for ${selectedSeries.name}` : `Episodes for ${selectedSeries.name}`} ({filteredProjects.length})
                </Title>

                {/* Projects Filter and Search */}
                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                  <Input
                    prefix={<SearchOutlined className="text-gray-400" />}
                    placeholder={selectedSeries.type === 'movie' ? "Search language..." : "Search episode or language..."}
                    value={projectSearchQuery}
                    onChange={(e) => setProjectSearchQuery(e.target.value)}
                    allowClear
                    size="small"
                    style={{ width: 180 }}
                  />
                  <Radio.Group
                    value={projectStatusFilter}
                    onChange={(e) => setProjectStatusFilter(e.target.value)}
                    size="small"
                    buttonStyle="solid"
                    className="overflow-hidden rounded-md"
                  >
                    <Radio.Button value="all" className="!rounded-l-md !rounded-r-none">All</Radio.Button>
                    <Radio.Button value="casting" className="!rounded-none">Casting</Radio.Button>
                    <Radio.Button value="recording" className="!rounded-none">Recording</Radio.Button>
                    <Radio.Button value="completed" className="!rounded-r-md !rounded-l-none">Completed</Radio.Button>
                  </Radio.Group>
                </div>
              </div>

              {/* Grid of Project Cards */}
              {(selectedSeries?.project_count || 0) === 0 ? (
                <EmptyStateCard
                  icon={<ProjectOutlined />}
                  title={selectedSeries.type === 'movie' ? "No dub projects yet" : "No episodes yet"}
                  description={selectedSeries.type === 'movie' ? "Create your first dubbing project for this title." : "Add seasons and episodes to start building your dubbing workflow."}
                  actionText="+ Set Up Content"
                  onAction={() => router.push(`/series/${selectedSeries.id}`)}
                />
              ) : filteredProjects.length === 0 ? (
                <Empty description={selectedSeries.type === 'movie' ? "No projects match the search or filter criteria." : "No episodes match the search or filter criteria. Create an episode and backfill languages to spin up projects!"} />
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
                  {filteredProjects.map((project) => {
                    const isProjFav = isFavorite(project.id);
                    return (
                      <Card
                        key={project.id}
                        hoverable
                        size="small"
                        title={
                          <div className="truncate pr-4 text-sm font-extrabold text-gray-950 dark:text-zinc-50">
                            {selectedSeries.type === 'movie' 
                              ? `${project.language_name} Dub` 
                              : `${project.season_number != null ? `S${project.season_number} · ` : ''}Ep ${project.episode_number ?? '—'}: ${project.episode_title || 'Untitled'}`}
                          </div>
                        }
                        extra={
                          <span
                            role="button"
                            tabIndex={0}
                            style={{ cursor: 'pointer', zIndex: 10 }}
                            onClick={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                              toggleFavorite({
                                id: project.id,
                                type: 'project',
                                name: selectedSeries.type === 'movie'
                                  ? `${project.series_name} — ${project.language_name} Dub`
                                  : `${project.series_name} — ${project.season_number != null ? `S${project.season_number} · ` : ''}Ep. ${project.episode_number} — ${project.language_name}`,
                              });
                            }}
                          >
                            {isProjFav ? (
                              <StarFilled style={{ color: '#fadb14' }} />
                            ) : (
                              <StarOutlined className="text-gray-400 dark:text-zinc-500 hover:text-yellow-500" />
                            )}
                          </span>
                        }
                        className="transition-all duration-200 border-gray-100 hover:border-amber-200"
                        bodyStyle={{ padding: '12px' }}
                      >
                        <div className="space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs text-gray-700 dark:text-zinc-300 font-bold">Target Language:</span>
                            <span className="text-xs font-extrabold text-gray-950 dark:text-zinc-100">
                              {project.language_name} ({project.language_code})
                            </span>
                          </div>

                          <div className="flex items-center justify-between">
                            <span className="text-xs text-gray-700 dark:text-zinc-300 font-bold">Casting:</span>
                            <Tag
                              color={project.casting_initialized ? 'green' : 'default'}
                              className="!m-0 text-[10px] leading-relaxed px-1.5"
                            >
                              {project.casting_initialized ? 'Initialized' : 'Not started'}
                            </Tag>
                          </div>

                          {/* Action Button */}
                          <div className="pt-1.5">
                            <Link href={`/project/${project.id}`}>
                              <Button type="primary" block size="small" icon={<ProjectOutlined />}>
                                Open Project
                              </Button>
                            </Link>
                          </div>
                        </div>
                      </Card>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* CREATE TITLE MODAL */}
      <Modal
        title="Add New Title"
        open={isCreateModalOpen}
        onCancel={() => setIsCreateModalOpen(false)}
        onOk={() => createForm.submit()}
        confirmLoading={createSeriesMutation.isLoading}
        destroyOnClose
        width={780}
        bodyStyle={{ maxHeight: 'calc(80vh - 110px)', overflowY: 'auto', overflowX: 'hidden' }}
        cancelText="Cancel"
        okText="Create"
      >
        <Form form={createForm} layout="vertical" onFinish={handleCreateSubmit} requiredMark>
          {/* Row 1: Title Name (full width) */}
          <Form.Item name="name" label="Title Name" rules={[{ required: true, message: 'Please input the title name' }]}>
            <Input placeholder="e.g. Stranger Things" />
          </Form.Item>

          {/* Row 2: Description (full width) */}
          <Form.Item name="description" label="Description">
            <Input.TextArea rows={2} placeholder="Summarize the title, plot, or series premise..." />
          </Form.Item>

          {/* Row 3: Type | Genre */}
          <div className="grid grid-cols-2 gap-4">
            <Form.Item
              name="type"
              label="Type"
              initialValue="series"
              rules={[{ required: true, message: 'Please select a type' }]}
            >
              <Select>
                <Option value="series">Series</Option>
                <Option value="movie">Movie</Option>
              </Select>
            </Form.Item>

            <Form.Item name="genre" label="Genre">
              <Input placeholder="e.g. Sci-Fi, Drama" />
            </Form.Item>
          </div>

          {/* Row 4: Source Language | Target Dub Languages */}
          <div className="grid grid-cols-2 gap-4">
            <Form.Item
              name="source_language"
              label="Source Language"
              rules={[{ required: true, message: 'Please select the source language' }]}
            >
              <Select placeholder="Select source" showSearch optionFilterProp="children">
                {languages.map((l) => (
                  <Option key={l.id} value={l.id}>
                    {l.language} ({l.lang_code})
                  </Option>
                ))}
              </Select>
            </Form.Item>

            <Form.Item label="Target Dub Languages" required tooltip="Select the dubbing languages">
              <Select
                mode="multiple"
                placeholder="Select dub languages"
                value={selectedDubLangIds}
                onChange={setSelectedDubLangIds}
                showSearch
                optionFilterProp="children"
                maxTagCount={2}
                maxTagPlaceholder={renderMaxTagPlaceholder}
                style={{ width: '100%' }}
              >
                {renderDubLangOptions(createDubLangOptions, selectedDubLangIds)}
              </Select>
            </Form.Item>
          </div>

          {/* Row 5: Base Currency | Poster / Image */}
          <div className="grid grid-cols-2 gap-4">
            <Form.Item name="base_currency" label="Base Currency">
              <Select placeholder="Select currency">
                {CURRENCY_OPTIONS.map((c) => (
                  <Option key={c.value} value={c.value}>
                    {c.label}
                  </Option>
                ))}
              </Select>
            </Form.Item>

            <Form.Item label="Poster / Image">
              <Upload
                beforeUpload={(file) => {
                  setCreatePosterFile(file);
                  return false; // prevent automatic upload
                }}
                maxCount={1}
                fileList={createPosterFile ? [createPosterFile] : []}
                onRemove={() => setCreatePosterFile(null)}
              >
                <Button icon={<UploadOutlined />}>Select Poster Image File</Button>
              </Upload>
            </Form.Item>
          </div>
        </Form>
      </Modal>

      {/* EDIT TITLE MODAL */}
      <Modal
        title="Edit Title Details"
        open={isEditModalOpen}
        onCancel={() => setIsEditModalOpen(false)}
        onOk={() => editForm.submit()}
        confirmLoading={editSeriesMutation.isLoading}
        destroyOnClose
        width={780}
        bodyStyle={{ maxHeight: 'calc(80vh - 110px)', overflowY: 'auto', overflowX: 'hidden' }}
        cancelText="Cancel"
        okText="Save"
      >
        <Form form={editForm} layout="vertical" onFinish={handleEditSubmit} requiredMark>
          {/* Row 1: Title Name (full width) */}
          <Form.Item name="name" label="Title Name" rules={[{ required: true, message: 'Please input the title name' }]}>
            <Input placeholder="e.g. Stranger Things" />
          </Form.Item>

          {/* Row 2: Description (full width) */}
          <Form.Item name="description" label="Description">
            <Input.TextArea rows={2} placeholder="Summarize the title, plot, or series premise..." />
          </Form.Item>

          {/* Row 3: Type | Genre */}
          <div className="grid grid-cols-2 gap-4">
            <Form.Item
              name="type"
              label="Type"
              rules={[{ required: true, message: 'Please select a type' }]}
            >
              <Select>
                <Option value="series">Series</Option>
                <Option value="movie">Movie</Option>
              </Select>
            </Form.Item>

            <Form.Item name="genre" label="Genre">
              <Input placeholder="e.g. Sci-Fi, Drama" />
            </Form.Item>
          </div>

          {/* Row 4: Source Language | Target Dub Languages */}
          <div className="grid grid-cols-2 gap-4">
            <Form.Item
              name="source_language"
              label="Source Language"
              rules={[{ required: true, message: 'Please select the source language' }]}
            >
              <Select placeholder="Select source" showSearch optionFilterProp="children">
                {languages.map((l) => (
                  <Option key={l.id} value={l.id}>
                    {l.language} ({l.lang_code})
                  </Option>
                ))}
              </Select>
            </Form.Item>

            <Form.Item label="Target Dub Languages" required tooltip="Select the dubbing languages assigned to this title">
              <Select
                mode="multiple"
                placeholder="Select dub languages"
                value={selectedDubLangIds}
                onChange={setSelectedDubLangIds}
                showSearch
                optionFilterProp="children"
                maxTagCount={2}
                maxTagPlaceholder={renderMaxTagPlaceholder}
                style={{ width: '100%' }}
              >
                {renderDubLangOptions(editDubLangOptions, selectedDubLangIds)}
              </Select>
            </Form.Item>
          </div>

          {/* Row 5: Base Currency | Poster / Image */}
          <div className="grid grid-cols-2 gap-4">
            <Form.Item name="base_currency" label="Base Currency">
              <Select placeholder="Select currency">
                {CURRENCY_OPTIONS.map((c) => (
                  <Option key={c.value} value={c.value}>
                    {c.label}
                  </Option>
                ))}
              </Select>
            </Form.Item>

            <Form.Item label="Poster / Image" tooltip="Upload a new poster image file to override current one">
              <Upload
                beforeUpload={(file) => {
                  setEditPosterFile(file);
                  return false; // prevent automatic upload
                }}
                maxCount={1}
                fileList={editPosterFile ? [editPosterFile] : []}
                onRemove={() => setEditPosterFile(null)}
              >
                <Button icon={<UploadOutlined />}>Upload New Poster Image File</Button>
              </Upload>
            </Form.Item>
          </div>
        </Form>
      </Modal>
    </div>
  );
};

export default SeriesList;
