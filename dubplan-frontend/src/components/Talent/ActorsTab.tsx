import React, { useState, useMemo, useEffect } from 'react';
import {
  Alert,
  Skeleton,
  Typography,
  Button,
  Card,
  Row,
  Col,
  Input,
  Select,
  Tag,
  Modal,
  Form,
  InputNumber,
  message,
  Popconfirm,
  List,
  Space
} from 'antd';
import {
  PlusOutlined,
  EditOutlined,
  DeleteOutlined,
  SearchOutlined,
  GlobalOutlined,
  MailOutlined,
  PhoneOutlined,
  DollarOutlined,
  BarChartOutlined,
  FileTextOutlined,
  RightOutlined,
  DownOutlined
} from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from 'react-query';
import { apiInstance } from '@utils';
import type { Actor, ActorPreviousWork, Language } from '../../types/dubbing';
import { CURRENCIES, formatCost, getCurrencySymbol } from '../../utils/currency';
import { useAuth } from '../../contexts/AuthContext';

const { Title, Text, Paragraph } = Typography;
const { Option } = Select;
const { TextArea } = Input;

const STATUS_COLORS: Record<Actor['status'], string> = {
  active: 'green',
  unavailable: 'orange',
  contract_ended: 'default',
  retired: 'red',
  deceased: 'red',
};

const ROLE_TYPES = ['Lead', 'Supporting', 'Additional Voices', 'Narrator'] as const;
const WORK_STATUSES = ['Completed', 'Ongoing'] as const;

function computeWorkStats(entries: ActorPreviousWork[]) {
  const languages = new Set(entries.map((entry) => entry.language).filter(Boolean));
  let totalEpisodes = 0;
  for (const entry of entries) {
    if (entry.episode_count) {
      totalEpisodes += entry.episode_count;
    }
  }
  return {
    totalProjects: entries.length,
    totalEpisodes,
    totalLeadRoles: entries.filter((entry) => entry.role_type === 'Lead').length,
    totalSupportingRoles: entries.filter((entry) => entry.role_type === 'Supporting').length,
    totalLanguages: languages.size,
  };
}

export function ActorsTab() {
  const { canManageActors, isLoading: authLoading } = useAuth();
  const queryClient = useQueryClient();
  const [selectedActorId, setSelectedActorId] = useState<string | null>(null);

  // Search & Filters state
  const [searchQuery, setSearchQuery] = useState('');
  const [filterGender, setFilterGender] = useState('all');
  const [filterAgeRange, setFilterAgeRange] = useState('all');

  // Modals state
  const [isActorModalOpen, setIsActorModalOpen] = useState(false);
  const [editingActor, setEditingActor] = useState<Actor | null>(null);
  const [actorForm] = Form.useForm();

  const [isWorkModalOpen, setIsWorkModalOpen] = useState(false);
  const [editingWork, setEditingWork] = useState<ActorPreviousWork | null>(null);
  const [workForm] = Form.useForm();

  // Previous work filters state
  const [filterLanguage, setFilterLanguage] = useState('all');
  const [filterYear, setFilterYear] = useState('all');
  const [filterRoleType, setFilterRoleType] = useState('all');
  const [expandedWorkId, setExpandedWorkId] = useState<string | null>(null);
  const [isWorkSectionExpanded, setIsWorkSectionExpanded] = useState(true);

  // Data fetching
  const { data: actors = [], isLoading: actorsLoading, isError: actorsError, error: actorsFetchError } = useQuery<Actor[]>(
    ['actors'],
    () => apiInstance.get<any, Actor[]>('dubbing/actor/'),
    { enabled: !authLoading && canManageActors }
  );

  const { data: languages = [] } = useQuery<Language[]>(
    ['languages'],
    () => apiInstance.get<any, Language[]>('internal/language/'),
    { enabled: !authLoading && canManageActors }
  );

  const { data: previousWork = [], isLoading: previousWorkLoading } = useQuery<ActorPreviousWork[]>(
    ['actor-previous-work', selectedActorId],
    () => apiInstance.get<any, ActorPreviousWork[]>('dubbing/actor-previous-work/', { params: { actor: selectedActorId } }),
    { enabled: selectedActorId !== null && !authLoading && canManageActors }
  );

  // Default selection
  useEffect(() => {
    if (actors.length > 0 && !selectedActorId) {
      setSelectedActorId(actors[0].id);
    }
  }, [actors, selectedActorId]);

  // Clear work filters on actor change
  useEffect(() => {
    setFilterLanguage('all');
    setFilterYear('all');
    setFilterRoleType('all');
    setExpandedWorkId(null);
  }, [selectedActorId]);

  const selectedActor = useMemo(
    () => actors.find((actor) => actor.id === selectedActorId) ?? null,
    [actors, selectedActorId]
  );

  const workStats = useMemo(() => computeWorkStats(previousWork), [previousWork]);

  // Derive available filter options from work entries
  const workFilterOptions = useMemo(() => {
    const langs = Array.from(new Set(previousWork.map((entry) => entry.language).filter(Boolean))) as string[];
    const yrs = Array.from(new Set(previousWork.map((entry) => entry.year).filter((y): y is number => y != null))).sort(
      (a, b) => b - a
    );
    return { languages: langs, years: yrs };
  }, [previousWork]);

  // Client-side actor search and filters
  const filteredActors = useMemo(() => {
    return actors.filter((actor) => {
      const matchesSearch =
        actor.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (actor.accent && actor.accent.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (actor.voice_tone && actor.voice_tone.toLowerCase().includes(searchQuery.toLowerCase()));

      const matchesGender = filterGender === 'all' || actor.gender === filterGender;
      const matchesAgeRange = filterAgeRange === 'all' || actor.age_range === filterAgeRange;

      return matchesSearch && matchesGender && matchesAgeRange;
    });
  }, [actors, searchQuery, filterGender, filterAgeRange]);

  // Client-side previous work filters
  const filteredPreviousWork = useMemo(() => {
    return previousWork.filter((entry) => {
      if (filterLanguage !== 'all' && entry.language !== filterLanguage) return false;
      if (filterYear !== 'all' && String(entry.year) !== filterYear) return false;
      if (filterRoleType !== "all" && entry.role_type !== filterRoleType) return false;
      return true;
    });
  }, [previousWork, filterLanguage, filterYear, filterRoleType]);

  // Mutations: Actor
  const saveActor = useMutation(
    (values: any) => {
      const payload = {
        ...values,
        cost_per_hour: values.cost_per_hour ? Number(values.cost_per_hour) : null,
        performance_rating: values.performance_rating ? Number(values.performance_rating) : null,
      };
      if (editingActor) {
        return apiInstance.patch(`dubbing/actor/${editingActor.id}/`, payload);
      }
      return apiInstance.post('dubbing/actor/', payload);
    },
    {
      onSuccess: (data: any) => {
        message.success(`Actor profile ${editingActor ? 'updated' : 'added'}`);
        queryClient.invalidateQueries(['actors']);
        setIsActorModalOpen(false);
        if (data && data.id) setSelectedActorId(data.id);
      }
    }
  );

  const updateStatus = useMutation(
    (status: Actor['status']) => {
      if (!selectedActorId) return Promise.reject();
      return apiInstance.patch(`dubbing/actor/${selectedActorId}/`, { status });
    },
    {
      onSuccess: () => {
        message.success('Actor status updated');
        queryClient.invalidateQueries(['actors']);
      }
    }
  );

  const deleteActor = useMutation(
    (id: string) => apiInstance.delete(`dubbing/actor/${id}/`),
    {
      onSuccess: (_, id) => {
        message.success('Actor deleted');
        queryClient.invalidateQueries(['actors']);
        if (selectedActorId === id) setSelectedActorId(null);
      }
    }
  );

  // Mutations: Previous Work
  const saveWork = useMutation(
    (values: any) => {
      const payload = {
        ...values,
        actor: selectedActorId,
        year: values.year ? Number(values.year) : null,
        episode_count: values.episode_count ? Number(values.episode_count) : null,
        cost_per_hour: values.cost_per_hour ? Number(values.cost_per_hour) : (selectedActor?.cost_per_hour ?? 0),
      };
      if (editingWork) {
        return apiInstance.patch(`dubbing/actor-previous-work/${editingWork.id}/`, payload);
      }
      return apiInstance.post('dubbing/actor-previous-work/', payload);
    },
    {
      onSuccess: () => {
        message.success(`Previous work entry ${editingWork ? 'updated' : 'added'}`);
        queryClient.invalidateQueries(['actor-previous-work', selectedActorId]);
        setIsWorkModalOpen(false);
      }
    }
  );

  const deleteWork = useMutation(
    (id: string) => apiInstance.delete(`dubbing/actor-previous-work/${id}/`),
    {
      onSuccess: () => {
        message.success('Previous work entry deleted');
        queryClient.invalidateQueries(['actor-previous-work', selectedActorId]);
      }
    }
  );

  // Form helpers
  const openActorModal = (actor?: Actor) => {
    setEditingActor(actor || null);
    if (actor) {
      actorForm.setFieldsValue(actor);
    } else {
      actorForm.resetFields();
      actorForm.setFieldsValue({ status: 'active', currency: 'USD', cost_per_hour: 100 });
    }
    setIsActorModalOpen(true);
  };

  const openWorkModal = (work?: ActorPreviousWork) => {
    setEditingWork(work || null);
    if (work) {
      workForm.setFieldsValue(work);
    } else {
      workForm.resetFields();
      workForm.setFieldsValue({
        role_type: 'Supporting',
        year: new Date().getFullYear(),
        work_status: 'Completed',
        cost_per_hour: selectedActor?.cost_per_hour ?? 0
      });
    }
    setIsWorkModalOpen(true);
  };

  const languageMap = useMemo(() => new Map(languages.map(l => [l.id, l.language])), [languages]);

  if (authLoading) {
    return (
      <div style={{ padding: '24px' }}>
        <Skeleton active paragraph={{ rows: 10 }} />
      </div>
    );
  }

  if (!canManageActors) {
    return null;
  }

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center mb-4">
        <div>
          <Title level={3} className="!m-0">Voice Actors Directory</Title>
          <Text type="secondary">Manage talent profiles, work history, rates, and dubbing assignments</Text>
        </div>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => openActorModal()}>
          Add Voice Actor
        </Button>
      </div>

      {actorsError && (
        <Alert
          type="error"
          showIcon
          message="Failed to load voice actors directory"
          description={actorsFetchError instanceof Error ? actorsFetchError.message : 'The backend may not be reachable.'}
        />
      )}

      {actorsLoading ? (
        <Skeleton active paragraph={{ rows: 8 }} />
      ) : (
        <Row gutter={16}>
          {/* Actors Directory List on Left */}
          <Col xs={24} lg={8} className="mb-6 lg:mb-0">
            <Card bodyStyle={{ padding: 12 }} title="Talent Directory">
              <Space direction="vertical" className="w-full" size={12}>
                <Input
                  prefix={<SearchOutlined className="text-gray-400" />}
                  placeholder="Search name, accent, tone..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  allowClear
                />
                <Row gutter={8}>
                  <Col span={12}>
                    <Select value={filterGender} onChange={setFilterGender} className="w-full">
                      <Option value="all">All Genders</Option>
                      <Option value="male">Male</Option>
                      <Option value="female">Female</Option>
                      <Option value="non-binary">Non-binary</Option>
                    </Select>
                  </Col>
                  <Col span={12}>
                    <Select value={filterAgeRange} onChange={setFilterAgeRange} className="w-full">
                      <Option value="all">All Ages</Option>
                      <Option value="child">Child</Option>
                      <Option value="teen">Teen</Option>
                      <Option value="young_adult">Young Adult</Option>
                      <Option value="adult">Adult</Option>
                      <Option value="elderly">Elderly</Option>
                    </Select>
                  </Col>
                </Row>
              </Space>

              <List
                className="mt-4 max-h-[500px] overflow-auto border-t"
                dataSource={filteredActors}
                renderItem={(actor) => (
                  <List.Item
                    key={actor.id}
                    className={`cursor-pointer p-3 border-b hover:bg-gray-50 flex justify-between items-center transition-all ${selectedActorId === actor.id ? 'bg-amber-50/60 border-l-4 border-l-amber-500' : ''}`}
                    onClick={() => setSelectedActorId(actor.id)}
                  >
                    <div className="truncate pr-2">
                      <Text strong className="block truncate text-foreground">{actor.name}</Text>
                      <div className="flex gap-2 mt-1">
                        <Tag color={STATUS_COLORS[actor.status] || 'default'}>{actor.status.toUpperCase()}</Tag>
                        {actor.gender && <span className="text-xs text-gray-400 capitalize">{actor.gender}</span>}
                      </div>
                    </div>
                    <Popconfirm
                      title="Are you sure you want to delete this actor? This will also remove their previous work entries."
                      onConfirm={(e) => { e?.stopPropagation(); deleteActor.mutate(actor.id); }}
                      onCancel={(e) => e?.stopPropagation()}
                      okText="Yes"
                      cancelText="No"
                    >
                      <Button
                        type="text"
                        danger
                        icon={<DeleteOutlined />}
                        onClick={(e) => e.stopPropagation()}
                      />
                    </Popconfirm>
                  </List.Item>
                )}
                locale={{ emptyText: <Text type="secondary" className="block text-center py-6">No actors found matching filters.</Text> }}
              />
            </Card>
          </Col>

          {/* Actor Profile & History on Right */}
          <Col span={16}>
            {selectedActor ? (
              <Space direction="vertical" className="w-full" size={16}>
                {/* Details Card */}
                <Card
                  title={
                    <div className="flex justify-between items-center w-full">
                      <div>
                        <span className="text-lg font-bold">{selectedActor.name}</span>
                        <div className="flex gap-1.5 mt-1.5">
                          <Tag color={STATUS_COLORS[selectedActor.status]}>{selectedActor.status.toUpperCase()}</Tag>
                          {selectedActor.gender && <Tag>{selectedActor.gender.toUpperCase()}</Tag>}
                          {selectedActor.age_range && <Tag>{selectedActor.age_range.toUpperCase().replace('_', ' ')}</Tag>}
                        </div>
                      </div>
                      <Space>
                        <Select
                          value={selectedActor.status}
                          onChange={(status) => updateStatus.mutate(status)}
                          style={{ width: 140 }}
                        >
                          <Option value="active">Active</Option>
                          <Option value="unavailable">Unavailable</Option>
                          <Option value="contract_ended">Contract Ended</Option>
                          <Option value="retired">Retired</Option>
                          <Option value="deceased">Deceased</Option>
                        </Select>
                        <Button icon={<EditOutlined />} onClick={() => openActorModal(selectedActor)}>
                          Edit Profile
                        </Button>
                      </Space>
                    </div>
                  }
                >
                  <Row gutter={[16, 16]}>
                    <Col span={8}>
                      <Space direction="vertical" size={2}>
                        <Text type="secondary" className="text-xs">Tone / Accent</Text>
                        <Text strong>{selectedActor.voice_tone || '—'} / {selectedActor.accent || '—'}</Text>
                      </Space>
                    </Col>
                    <Col span={8}>
                      <Space direction="vertical" size={2}>
                        <Text type="secondary" className="text-xs">Hourly Rate</Text>
                        <Text strong className="text-green-600">
                          <DollarOutlined /> {formatCost(selectedActor.cost_per_hour, selectedActor.currency)}/hr
                        </Text>
                      </Space>
                    </Col>
                    <Col span={8}>
                      <Space direction="vertical" size={2}>
                        <Text type="secondary" className="text-xs">Rating</Text>
                        <Text strong>{selectedActor.performance_rating ? `★ ${selectedActor.performance_rating.toFixed(1)}` : '—'}</Text>
                      </Space>
                    </Col>
                    <Col span={12} className="border-t pt-3">
                      <Space direction="vertical" size={2}>
                        <Text type="secondary" className="text-xs">Languages</Text>
                        <div className="flex flex-wrap gap-1">
                          {selectedActor.languages && selectedActor.languages.length > 0 ? (
                            selectedActor.languages.map((langId) => (
                              <Tag key={langId} color="blue">{languageMap.get(langId) || 'Unknown Language'}</Tag>
                            ))
                          ) : (
                            <Text type="secondary">No languages specified</Text>
                          )}
                        </div>
                      </Space>
                    </Col>
                    <Col span={12} className="border-t pt-3">
                      <Space direction="vertical" size={2}>
                        <Text type="secondary" className="text-xs">Contact</Text>
                        <div>
                          {selectedActor.email && <div className="text-xs text-gray-500"><MailOutlined className="mr-1" /> {selectedActor.email}</div>}
                          {selectedActor.phone && <div className="text-xs text-gray-500 mt-1"><PhoneOutlined className="mr-1" /> {selectedActor.phone}</div>}
                          {!selectedActor.email && !selectedActor.phone && <Text type="secondary">—</Text>}
                        </div>
                      </Space>
                    </Col>
                    {selectedActor.notes && (
                      <Col span={24} className="border-t pt-3">
                        <Space direction="vertical" size={2} className="w-full">
                          <Text type="secondary" className="text-xs">Biography / Notes</Text>
                          <Paragraph className="text-xs text-gray-500 bg-gray-50 p-2 rounded">{selectedActor.notes}</Paragraph>
                        </Space>
                      </Col>
                    )}
                  </Row>
                </Card>

                {/* Previous Work Stats Grid */}
                <Row gutter={8}>
                  <Col span={5}>
                    <Card size="small" bodyStyle={{ padding: 12 }} className="text-center bg-gray-50/50">
                      <Text type="secondary" className="text-[10px] block uppercase font-medium">Total Credits</Text>
                      <span className="text-lg font-bold block mt-1">{workStats.totalProjects}</span>
                    </Card>
                  </Col>
                  <Col span={5}>
                    <Card size="small" bodyStyle={{ padding: 12 }} className="text-center bg-gray-50/50">
                      <Text type="secondary" className="text-[10px] block uppercase font-medium">Total Episodes</Text>
                      <span className="text-lg font-bold block mt-1">{workStats.totalEpisodes}</span>
                    </Card>
                  </Col>
                  <Col span={5}>
                    <Card size="small" bodyStyle={{ padding: 12 }} className="text-center bg-gray-50/50">
                      <Text type="secondary" className="text-[10px] block uppercase font-medium">Lead Roles</Text>
                      <span className="text-lg font-bold block mt-1 text-blue-600">{workStats.totalLeadRoles}</span>
                    </Card>
                  </Col>
                  <Col span={5}>
                    <Card size="small" bodyStyle={{ padding: 12 }} className="text-center bg-gray-50/50">
                      <Text type="secondary" className="text-[10px] block uppercase font-medium">Supporting</Text>
                      <span className="text-lg font-bold block mt-1">{workStats.totalSupportingRoles}</span>
                    </Card>
                  </Col>
                  <Col span={4}>
                    <Card size="small" bodyStyle={{ padding: 12 }} className="text-center bg-gray-50/50">
                      <Text type="secondary" className="text-[10px] block uppercase font-medium">Languages</Text>
                      <span className="text-lg font-bold block mt-1"><GlobalOutlined /> {workStats.totalLanguages}</span>
                    </Card>
                  </Col>
                </Row>

                {/* Previous Work Entries */}
                <Card
                  title={
                    <div 
                      className="flex items-center justify-between w-full cursor-pointer select-none"
                      onClick={() => setIsWorkSectionExpanded(!isWorkSectionExpanded)}
                    >
                      <div className="flex items-center gap-2">
                        {isWorkSectionExpanded ? <DownOutlined className="text-gray-500" /> : <RightOutlined className="text-gray-500" />}
                        <span className="text-sm font-bold text-gray-800">
                          Previous Work / Credits {filteredPreviousWork.length > 0 && `(${filteredPreviousWork.length})`}
                        </span>
                      </div>
                      <div onClick={(e) => e.stopPropagation()}>
                        <Button
                          type="primary"
                          size="small"
                          icon={<PlusOutlined />}
                          onClick={() => openWorkModal()}
                        >
                          Add History Entry
                        </Button>
                      </div>
                    </div>
                  }
                  bodyStyle={{ padding: isWorkSectionExpanded ? 16 : 0, display: isWorkSectionExpanded ? 'block' : 'none' }}
                  className="overflow-hidden border border-gray-100 shadow-sm"
                >
                  {isWorkSectionExpanded && (
                    <Space direction="vertical" size={16} className="w-full">
                      {/* Filters Row */}
                      <Row gutter={8}>
                        <Col span={8}>
                          <Select value={filterLanguage} onChange={setFilterLanguage} className="w-full">
                            <Option value="all">All Languages</Option>
                            {workFilterOptions.languages.map(lang => <Option key={lang} value={lang}>{lang}</Option>)}
                          </Select>
                        </Col>
                        <Col span={8}>
                          <Select value={filterYear} onChange={setFilterYear} className="w-full">
                            <Option value="all">All Years</Option>
                            {workFilterOptions.years.map(year => <Option key={year} value={String(year)}>{year}</Option>)}
                          </Select>
                        </Col>
                        <Col span={8}>
                          <Select value={filterRoleType} onChange={setFilterRoleType} className="w-full">
                            <Option value="all">All Roles</Option>
                            {ROLE_TYPES.map(role => <Option key={role} value={role}>{role}</Option>)}
                          </Select>
                        </Col>
                      </Row>

                      {/* Entries List */}
                      {previousWorkLoading ? (
                        <Skeleton active paragraph={{ rows: 3 }} />
                      ) : filteredPreviousWork.length > 0 ? (
                        <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
                          {filteredPreviousWork.map((entry) => {
                            const isExpanded = expandedWorkId === entry.id;
                            return (
                              <div
                                key={entry.id}
                                className="rounded-lg border border-gray-100 shadow-sm hover:shadow transition-all duration-150 bg-white overflow-hidden"
                              >
                                {/* Header summary section */}
                                <div
                                  className="p-3.5 flex items-center justify-between cursor-pointer hover:bg-gray-50/40 select-none"
                                  onClick={() => setExpandedWorkId(isExpanded ? null : entry.id)}
                                >
                                  <div className="flex-1 min-w-0 pr-2">
                                    <div className="flex items-center gap-2 flex-wrap mb-1">
                                      <Text strong className="text-sm text-gray-900 block truncate">{entry.project_title}</Text>
                                      {entry.language && (
                                        <Tag color="blue" className="text-[10px] uppercase font-bold px-1.5 py-0.5 m-0 border-0 bg-blue-50 text-blue-600">
                                          {entry.language}
                                        </Tag>
                                      )}
                                      {entry.role_type && (
                                        <Tag color={entry.role_type === 'Lead' ? 'gold' : 'purple'} className="text-[10px] uppercase font-bold px-1.5 py-0.5 m-0 border-0">
                                          {entry.role_type}
                                        </Tag>
                                      )}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500 font-medium">
                                      {entry.character_name && (
                                        <span>
                                          Character: <span className="text-gray-800 font-semibold">{entry.character_name}</span>
                                        </span>
                                      )}
                                      {entry.episode_count != null && (
                                        <span>
                                          Episodes: <span className="text-gray-800 font-semibold">{entry.episode_count}</span>
                                        </span>
                                      )}
                                      {entry.year && (
                                        <span>
                                          Year: <span className="text-gray-800 font-semibold">{entry.year}</span>
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-3">
                                    <Space onClick={(e) => e.stopPropagation()}>
                                      <Button size="small" type="text" icon={<EditOutlined className="text-gray-400 hover:text-blue-500" />} onClick={() => openWorkModal(entry)} />
                                      <Popconfirm title="Delete previous work credit?" onConfirm={() => deleteWork.mutate(entry.id)}>
                                        <Button size="small" type="text" danger icon={<DeleteOutlined className="text-gray-400 hover:text-red-500" />} />
                                      </Popconfirm>
                                    </Space>
                                    <div className="text-gray-400 text-xs pl-1">
                                      {isExpanded ? <DownOutlined /> : <RightOutlined />}
                                    </div>
                                  </div>
                                </div>

                                {/* Expanded panel section */}
                                {isExpanded && (
                                  <div className="px-4 pb-4 pt-3 border-t border-gray-50 bg-gray-50/50 space-y-3">
                                    <div className="grid grid-cols-2 gap-3 text-xs">
                                      <div>
                                        <span className="text-gray-400 block font-medium mb-0.5">Charged Rate</span>
                                        <span className="text-green-600 font-bold flex items-center gap-1">
                                          <DollarOutlined /> {formatCost(entry.cost_per_hour, selectedActor.currency)}/hr
                                        </span>
                                      </div>
                                      {(entry.studio || entry.director) && (
                                        <div>
                                          <span className="text-gray-400 block font-medium mb-0.5">Production</span>
                                          <span className="text-gray-700 font-semibold italic">
                                            {[entry.studio, entry.director].filter(Boolean).join(" • ")}
                                          </span>
                                        </div>
                                      )}
                                      {entry.work_status && (
                                        <div>
                                          <span className="text-gray-400 block font-medium mb-0.5">Project Status</span>
                                          <Tag className="m-0 text-[10px] font-bold uppercase">{entry.work_status}</Tag>
                                        </div>
                                      )}
                                    </div>
                                    {entry.notes && (
                                      <div className="border-t border-gray-100 pt-2.5">
                                        <span className="text-gray-400 block font-medium mb-1">Credit Notes</span>
                                        <p className="text-gray-600 bg-white p-2 rounded border border-gray-100 m-0 whitespace-pre-wrap leading-relaxed">
                                          {entry.notes}
                                        </p>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="text-center py-10 border border-dashed rounded-lg bg-gray-50/50">
                          <FileTextOutlined className="text-3xl text-gray-300 block mb-2" />
                          <Text type="secondary">No previous work entries found for this actor.</Text>
                        </div>
                      )}
                    </Space>
                  )}
                </Card>
              </Space>
            ) : (
              <div className="flex items-center justify-center h-96 text-gray-400 border rounded-lg bg-gray-50/50">
                Select an actor from the talent directory to view profile
              </div>
            )}
          </Col>
        </Row>
      )}

      {/* Actor Modal */}
      <Modal
        title={editingActor ? "Edit Voice Actor Profile" : "Add Voice Actor"}
        open={isActorModalOpen}
        onCancel={() => setIsActorModalOpen(false)}
        onOk={() => actorForm.submit()}
        confirmLoading={saveActor.isLoading}
        width={780}
        bodyStyle={{ maxHeight: 'calc(80vh - 110px)', overflowY: 'auto', overflowX: 'hidden' }}
        cancelText="Cancel"
        okText={editingActor ? "Save" : "Create"}
      >
        <Form form={actorForm} layout="vertical" onFinish={(v) => saveActor.mutate(v)}>
          <Form.Item name="name" label="Actor Name" rules={[{ required: true }]}><Input placeholder="Full Name" /></Form.Item>
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="gender" label="Gender">
                <Select placeholder="Select">
                  <Option value="male">Male</Option>
                  <Option value="female">Female</Option>
                  <Option value="non-binary">Non-binary</Option>
                </Select>
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="age_range" label="Age Range">
                <Select placeholder="Select">
                  <Option value="child">Child</Option>
                  <Option value="teen">Teen</Option>
                  <Option value="young_adult">Young Adult</Option>
                  <Option value="adult">Adult</Option>
                  <Option value="elderly">Elderly</Option>
                </Select>
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="status" label="Status" rules={[{ required: true }]}>
                <Select placeholder="Select">
                  <Option value="active">Active</Option>
                  <Option value="unavailable">Unavailable</Option>
                  <Option value="contract_ended">Contract Ended</Option>
                  <Option value="retired">Retired</Option>
                  <Option value="deceased">Deceased</Option>
                </Select>
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="performance_rating" label="Performance Rating (0.0 to 5.0)">
                <InputNumber className="w-full" min={0} max={5} step={0.1} />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="currency" label="Default Currency">
                <Select>
                  {CURRENCIES.map(c => <Option key={c.code} value={c.code}>{c.symbol} {c.code} — {c.name}</Option>)}
                </Select>
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="cost_per_hour" label="Default Hourly Rate">
                <InputNumber className="w-full" min={0} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="languages" label="Languages multi-select">
            <Select mode="multiple" showSearch placeholder="Select Languages">
              {languages.map(l => <Option key={l.id} value={l.id}>{l.language} ({l.lang_code})</Option>)}
            </Select>
          </Form.Item>
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="voice_tone" label="Voice Tone"><Input placeholder="e.g. warm, deep" /></Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="accent" label="Accent"><Input placeholder="e.g. British RP, Hindi Accent" /></Form.Item>
            </Col>
          </Row>
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="email" label="Email" rules={[{ type: 'email' }]}><Input placeholder="email@example.com" /></Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="phone" label="Phone"><Input placeholder="+1-xxx-xxx" /></Form.Item>
            </Col>
          </Row>
          <Form.Item name="notes" label="Biography / Notes"><TextArea rows={3} /></Form.Item>
        </Form>
      </Modal>

      {/* Previous Work Modal */}
      <Modal
        title={editingWork ? "Edit Previous Work Entry" : "Add Previous Work Credit"}
        open={isWorkModalOpen}
        onCancel={() => setIsWorkModalOpen(false)}
        onOk={() => workForm.submit()}
        confirmLoading={saveWork.isLoading}
        width={780}
        bodyStyle={{ maxHeight: 'calc(80vh - 110px)', overflowY: 'auto', overflowX: 'hidden' }}
        cancelText="Cancel"
        okText={editingWork ? "Save" : "Create"}
      >
        <Form form={workForm} layout="vertical" onFinish={(v) => saveWork.mutate(v)}>
          <Form.Item name="project_title" label="Project / Movie Title" rules={[{ required: true }]}><Input placeholder="e.g. Ramayan Dubbing" /></Form.Item>
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="character_name" label="Character Name"><Input placeholder="Character played" /></Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="role_type" label="Role Type" rules={[{ required: true }]}>
                <Select>
                  {ROLE_TYPES.map(role => <Option key={role} value={role}>{role}</Option>)}
                </Select>
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="language" label="Dub Language"><Input placeholder="e.g. Hindi" /></Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="year" label="Release / Dub Year"><InputNumber className="w-full" min={1900} max={2100} /></Form.Item>
            </Col>
          </Row>
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="episode_count" label="Episode Count / Scope"><InputNumber className="w-full" min={1} placeholder="Movie, 12, etc." /></Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="cost_per_hour" label={`Hourly Rate Charged (${selectedActor ? getCurrencySymbol(selectedActor.currency) : '₹'}/hr)`}>
                <InputNumber className="w-full" min={0} />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="studio" label="Production Studio"><Input placeholder="e.g. Sound Studio" /></Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="director" label="Voice Director"><Input placeholder="e.g. Director name" /></Form.Item>
            </Col>
          </Row>
          <Form.Item name="work_status" label="Project Status" rules={[{ required: true }]}>
            <Select>
              {WORK_STATUSES.map(status => <Option key={status} value={status}>{status}</Option>)}
            </Select>
          </Form.Item>
          <Form.Item name="notes" label="Additional Credits / Notes"><TextArea rows={2} /></Form.Item>
        </Form>
      </Modal>

    </div>
  );
}
