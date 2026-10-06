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
  Space,
  Upload
} from 'antd';
import {
  PlusOutlined,
  EditOutlined,
  DeleteOutlined,
  SearchOutlined,
  GlobalOutlined,
  MailOutlined,
  PhoneOutlined,
  LinkOutlined,
  FileTextOutlined,
  UploadOutlined,
  CheckOutlined,
  CloseOutlined,
  RightOutlined,
  DownOutlined
} from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from 'react-query';
import { apiInstance } from '@utils';
import type { Writer, Language } from '../../types/dubbing';
import { useAuth } from '../../contexts/AuthContext';

const { Title, Text, Paragraph } = Typography;
const { Option } = Select;
const { TextArea } = Input;

const SKILL_LABELS: Record<string, string> = {
  dialogue_translation: 'Dialogue Writing',
  subtitle_translation: 'Subtitle Writing',
  localization: 'Script Adaptation',
  proofreading: 'Proofreading',
  qc: 'QC',
};

const SKILL_COLORS: Record<string, string> = {
  dialogue_translation: 'cyan',
  subtitle_translation: 'blue',
  localization: 'purple',
  proofreading: 'magenta',
  qc: 'orange',
};

interface WriterPreviousWork {
  id: string;
  writer: string;
  content_type: 'series' | 'movie';
  project_title: string;
  role_type: 'Script Writer' | 'Dialogue Writer' | 'Adaptation Writer';
  language: string;
  year: number;
  episode_count: number;
  cost_per_episode: number;
  notes?: string;
}

const WRITER_ROLES = ['Script Writer', 'Dialogue Writer', 'Adaptation Writer'] as const;

function computeWriterStats(credits: WriterPreviousWork[]) {
  const languages = new Set(credits.map(c => c.language).filter(Boolean));
  let totalEpisodes = 0;
  let totalCost = 0;
  for (const c of credits) {
    if (c.episode_count) {
      totalEpisodes += c.episode_count;
    }
    if (c.cost_per_episode) {
      totalCost += c.cost_per_episode;
    }
  }
  const avgRate = credits.length > 0 ? Math.round(totalCost / credits.length) : 0;
  return {
    totalProjects: credits.length,
    totalEpisodes,
    languages: languages.size,
    avgRate
  };
}

export function WritersTab() {
  const { canManageActors, isLoading: authLoading } = useAuth();
  const queryClient = useQueryClient();
  const [selectedWriterId, setSelectedWriterId] = useState<string | null>(null);

  // Search & Filters state
  const [searchQuery, setSearchQuery] = useState('');
  const [filterActive, setFilterActive] = useState('all');

  // Previous Work / Credits state
  const [filterLanguage, setFilterLanguage] = useState('all');
  const [filterYear, setFilterYear] = useState('all');
  const [filterRoleType, setFilterRoleType] = useState('all');
  const [expandedWorkId, setExpandedWorkId] = useState<string | null>(null);
  const [isWorkSectionExpanded, setIsWorkSectionExpanded] = useState(true);

  // Writer Previous Work Modal state
  const [isWorkModalOpen, setIsWorkModalOpen] = useState(false);
  const [editingWork, setEditingWork] = useState<WriterPreviousWork | null>(null);
  const [workForm] = Form.useForm();
  const workContentType = Form.useWatch('content_type', workForm);

  // Modals state
  const [isWriterModalOpen, setIsWriterModalOpen] = useState(false);
  const [editingWriter, setEditingWriter] = useState<Writer | null>(null);
  const [resumeFile, setResumeFile] = useState<any>(null);
  const [writerForm] = Form.useForm();

  // Data fetching
  const { data: writers = [], isLoading: writersLoading, isError: writersError, error: writersFetchError } = useQuery<Writer[]>(
    ['writers'],
    () => apiInstance.get<any, Writer[]>('dubbing/writer/'),
    { enabled: !authLoading && canManageActors }
  );

  const { data: languages = [] } = useQuery<Language[]>(
    ['languages'],
    () => apiInstance.get<any, Language[]>('internal/language/'),
    { enabled: !authLoading && canManageActors }
  );

  const { data: writerCredits = [], isLoading: previousWorkLoading } = useQuery<WriterPreviousWork[]>(
    ['writer-history', selectedWriterId],
    () => apiInstance.get<any, WriterPreviousWork[]>('dubbing/writer-history/', { params: { writer: selectedWriterId } }),
    { enabled: selectedWriterId !== null && !authLoading && canManageActors }
  );

  const { data: writerAssignments = [] } = useQuery<any[]>(
    ['writer-assignments', selectedWriterId],
    () => apiInstance.get<any, any[]>('dubbing/title-writer-assignment/', { params: { writer: selectedWriterId } }),
    { enabled: selectedWriterId !== null && !authLoading && canManageActors }
  );

  // Default selection
  useEffect(() => {
    if (writers.length > 0 && !selectedWriterId) {
      setSelectedWriterId(writers[0].id);
    }
  }, [writers, selectedWriterId]);

  const selectedWriter = useMemo(
    () => writers.find((writer) => writer.id === selectedWriterId) ?? null,
    [writers, selectedWriterId]
  );

  // Reset previous work filters on writer selection
  useEffect(() => {
    if (selectedWriterId) {
      setFilterLanguage('all');
      setFilterYear('all');
      setFilterRoleType('all');
      setExpandedWorkId(null);
    }
  }, [selectedWriterId]);

  const previousWork = useMemo(() => {
    return writerCredits;
  }, [writerCredits]);

  const workStats = useMemo(() => {
    const historyStats = computeWriterStats(previousWork);
    const activeAssignments = writerAssignments.filter(a => !a.status || a.status === 'active').length;
    return {
      ...historyStats,
      activeAssignments
    };
  }, [previousWork, writerAssignments]);

  const workFilterOptions = useMemo(() => {
    const langs = Array.from(new Set(previousWork.map((entry) => entry.language).filter(Boolean))) as string[];
    const yrs = Array.from(new Set(previousWork.map((entry) => entry.year).filter((y): y is number => y != null))).sort(
      (a, b) => b - a
    );
    return { languages: langs, years: yrs };
  }, [previousWork]);

  const filteredPreviousWork = useMemo(() => {
    return previousWork.filter((entry) => {
      if (filterLanguage !== 'all' && entry.language !== filterLanguage) return false;
      if (filterYear !== 'all' && String(entry.year) !== filterYear) return false;
      if (filterRoleType !== 'all' && entry.role_type !== filterRoleType) return false;
      return true;
    });
  }, [previousWork, filterLanguage, filterYear, filterRoleType]);

  const saveWorkCredit = useMutation(
    (values: any) => {
      const contentType = values.content_type || 'series';
      const payload = {
        ...values,
        writer: selectedWriterId,
        content_type: contentType,
        year: values.year ? Number(values.year) : null,
        episode_count: contentType === 'movie' ? 1 : (values.episode_count ? Number(values.episode_count) : 1),
        cost_per_episode: values.cost_per_episode != null ? Number(values.cost_per_episode) : (selectedWriter?.rate_per_episode ?? 0),
      };
      if (editingWork) {
        return apiInstance.patch(`dubbing/writer-history/${editingWork.id}/`, payload);
      }
      return apiInstance.post('dubbing/writer-history/', payload);
    },
    {
      onSuccess: () => {
        message.success(`Writer credit ${editingWork ? 'updated' : 'added'}`);
        queryClient.invalidateQueries(['writer-history', selectedWriterId]);
        setIsWorkModalOpen(false);
      }
    }
  );

  const deleteWorkCredit = useMutation(
    (id: string) => apiInstance.delete(`dubbing/writer-history/${id}/`),
    {
      onSuccess: () => {
        message.success('Writer credit deleted');
        queryClient.invalidateQueries(['writer-history', selectedWriterId]);
      }
    }
  );

  const openWorkModal = (work?: WriterPreviousWork) => {
    setEditingWork(work || null);
    if (work) {
      workForm.setFieldsValue({
        ...work,
        content_type: work.content_type || 'series'
      });
    } else {
      workForm.resetFields();
      workForm.setFieldsValue({
        content_type: 'series',
        role_type: 'Dialogue Writer',
        year: new Date().getFullYear(),
        cost_per_episode: 500
      });
    }
    setIsWorkModalOpen(true);
  };

  // Client-side writers search and filters
  const filteredWriters = useMemo(() => {
    return writers.filter((writer) => {
      const matchesSearch =
        writer.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (writer.email && writer.email.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (writer.notes && writer.notes.toLowerCase().includes(searchQuery.toLowerCase()));

      const matchesActive =
        filterActive === 'all' ||
        (filterActive === 'active' && writer.is_active) ||
        (filterActive === 'inactive' && !writer.is_active);

      return matchesSearch && matchesActive;
    });
  }, [writers, searchQuery, filterActive]);

  // Mutations: Writer CRUD
  const saveWriter = useMutation(
    (values: any) => {
      // Use FormData to support optional resume file upload
      const formData = new FormData();
      formData.append('name', values.name);
      if (values.email) formData.append('email', values.email);
      if (values.phone) formData.append('phone', values.phone);
      if (values.translation_pairs) formData.append('translation_pairs', values.translation_pairs);
      if (values.years_of_experience != null) formData.append('years_of_experience', String(values.years_of_experience));
      if (values.notes) formData.append('notes', values.notes);
      formData.append('is_active', String(values.is_active ?? true));
      if (values.portfolio_url) formData.append('portfolio_url', values.portfolio_url);
      if (values.rate_per_episode != null) formData.append('rate_per_episode', String(values.rate_per_episode));
      
      // Append languages array
      if (values.languages && values.languages.length > 0) {
        values.languages.forEach((langId: string) => {
          formData.append('languages', langId);
        });
      }

      // Append skills array
      if (values.skills && values.skills.length > 0) {
        values.skills.forEach((skill: string) => {
          formData.append('skills', skill);
        });
      }

      if (resumeFile) {
        formData.append('resume', resumeFile);
      }

      const headers = { 'Content-Type': 'multipart/form-data' };

      if (editingWriter) {
        return apiInstance.patch(`dubbing/writer/${editingWriter.id}/`, formData, { headers });
      }
      return apiInstance.post('dubbing/writer/', formData, { headers });
    },
    {
      onSuccess: (data: any) => {
        message.success(`Writer profile ${editingWriter ? 'updated' : 'added'}`);
        queryClient.invalidateQueries(['writers']);
        setIsWriterModalOpen(false);
        setResumeFile(null);
        if (data && data.id) setSelectedWriterId(data.id);
      }
    }
  );

  const toggleActiveStatus = useMutation(
    () => {
      if (!selectedWriterId || !selectedWriter) return Promise.reject();
      const action = selectedWriter.is_active ? 'deactivate' : 'reactivate';
      return apiInstance.post(`dubbing/writer/${selectedWriterId}/${action}/`);
    },
    {
      onSuccess: (data: any) => {
        message.success(`Writer ${data.is_active ? 'activated' : 'deactivated'}`);
        queryClient.invalidateQueries(['writers']);
      }
    }
  );

  const deleteWriter = useMutation(
    (id: string) => apiInstance.delete(`dubbing/writer/${id}/`),
    {
      onSuccess: (_, id) => {
        message.success('Writer profile deleted');
        queryClient.invalidateQueries(['writers']);
        if (selectedWriterId === id) setSelectedWriterId(null);
      }
    }
  );

  // Form helpers
  const openWriterModal = (writer?: Writer) => {
    setEditingWriter(writer || null);
    setResumeFile(null);
    if (writer) {
      writerForm.setFieldsValue(writer);
    } else {
      writerForm.resetFields();
      writerForm.setFieldsValue({ is_active: true });
    }
    setIsWriterModalOpen(true);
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
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
        <div>
          <Title level={3} className="!m-0">Writers</Title>
          <Text type="secondary">Manage script writers, dialogue writers, and adaptation writers.</Text>
        </div>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => openWriterModal()}>
          Add Writer
        </Button>
      </div>

      {writersError && (
        <Alert
          type="error"
          showIcon
          message="Failed to load writers directory"
          description={writersFetchError instanceof Error ? writersFetchError.message : 'The backend may not be reachable.'}
        />
      )}

      {writersLoading ? (
        <Skeleton active paragraph={{ rows: 8 }} />
      ) : (
        <Row gutter={16}>
          {/* Writers Directory List on Left */}
          <Col xs={24} lg={8} className="mb-6 lg:mb-0">
            <Card bodyStyle={{ padding: 12 }} title="Writers Directory">
              <Space direction="vertical" className="w-full" size={12}>
                <Input
                  prefix={<SearchOutlined className="text-gray-400" />}
                  placeholder="Search writers..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  allowClear
                />
                <Select value={filterActive} onChange={setFilterActive} className="w-full">
                  <Option value="all">All Statuses</Option>
                  <Option value="active">Active Only</Option>
                  <Option value="inactive">Inactive Only</Option>
                </Select>
              </Space>

              <List
                className="mt-4 max-h-[500px] overflow-auto border-t"
                dataSource={filteredWriters}
                renderItem={(writer) => (
                  <List.Item
                    key={writer.id}
                    className={`cursor-pointer p-3 border-b hover:bg-gray-50 flex justify-between items-center transition-all ${selectedWriterId === writer.id ? 'bg-amber-50/60 border-l-4 border-l-amber-500' : ''}`}
                    onClick={() => setSelectedWriterId(writer.id)}
                  >
                    <div className="truncate pr-2">
                      <Text strong className="block truncate text-foreground">{writer.name}</Text>
                      <div className="flex gap-2 mt-1">
                        <Tag color={writer.is_active ? 'green' : 'default'}>
                          {writer.is_active ? 'ACTIVE' : 'INACTIVE'}
                        </Tag>
                        {writer.years_of_experience != null && (
                          <span className="text-xs text-gray-400 font-medium">
                            {writer.years_of_experience} yrs exp
                          </span>
                        )}
                      </div>
                    </div>
                    <Popconfirm
                      title="Are you sure you want to delete this writer's profile?"
                      onConfirm={(e) => { e?.stopPropagation(); deleteWriter.mutate(writer.id); }}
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
                locale={{ emptyText: <Text type="secondary" className="block text-center py-6">No writers found matching filters.</Text> }}
              />
            </Card>
          </Col>

          {/* Writer Profile on Right */}
          <Col span={16}>
            {selectedWriter ? (
              <Space direction="vertical" className="w-full" size={16}>
                {/* Details Card */}
                <Card
                  title={
                    <div className="flex justify-between items-center w-full">
                      <div>
                        <span className="text-lg font-bold">{selectedWriter.name}</span>
                        <div className="flex gap-1.5 mt-1.5">
                          <Tag color={selectedWriter.is_active ? 'green' : 'default'}>
                            {selectedWriter.is_active ? 'ACTIVE' : 'INACTIVE'}
                          </Tag>
                          {selectedWriter.years_of_experience != null && (
                            <Tag color="cyan">{selectedWriter.years_of_experience} Years Experience</Tag>
                          )}
                        </div>
                      </div>
                      <Space>
                        <Button
                          icon={selectedWriter.is_active ? <CloseOutlined /> : <CheckOutlined />}
                          onClick={() => toggleActiveStatus.mutate()}
                        >
                          {selectedWriter.is_active ? 'Deactivate' : 'Activate'}
                        </Button>
                        <Button icon={<EditOutlined />} onClick={() => openWriterModal(selectedWriter)}>
                          Edit Profile
                        </Button>
                      </Space>
                    </div>
                  }
                >
                  <Row gutter={[16, 16]}>
                    <Col span={12}>
                      <Space direction="vertical" size={2}>
                        <Text type="secondary" className="text-xs">Portfolio URL</Text>
                        <div>
                          {selectedWriter.portfolio_url ? (
                            <a href={selectedWriter.portfolio_url} target="_blank" rel="noopener noreferrer" className="text-blue-600 font-bold hover:underline">
                              <LinkOutlined className="mr-1" /> View Portfolio
                            </a>
                          ) : (
                            <Text strong type="secondary">—</Text>
                          )}
                        </div>
                      </Space>
                    </Col>
                    <Col span={12}>
                      <Space direction="vertical" size={2}>
                        <Text type="secondary" className="text-xs">Rate per Episode</Text>
                        <div>
                          {selectedWriter.rate_per_episode != null ? (
                            <Text strong className="text-green-600">₹{selectedWriter.rate_per_episode}</Text>
                          ) : (
                            <Text type="secondary">Not specified</Text>
                          )}
                        </div>
                      </Space>
                    </Col>
                    <Col span={24} className="border-t pt-3">
                      <Space direction="vertical" size={2}>
                        <Text type="secondary" className="text-xs">Professional Skills</Text>
                        <div className="flex flex-wrap gap-1.5 mt-1">
                          {selectedWriter.skills && selectedWriter.skills.length > 0 ? (
                            selectedWriter.skills.map((skillKey) => (
                              <Tag key={skillKey} color={SKILL_COLORS[skillKey] || 'blue'}>
                                {SKILL_LABELS[skillKey] || skillKey}
                              </Tag>
                            ))
                          ) : (
                            <Text type="secondary">No specific skills specified</Text>
                          )}
                        </div>
                      </Space>
                    </Col>
                    <Col span={12} className="border-t pt-3">
                      <Space direction="vertical" size={2}>
                        <Text type="secondary" className="text-xs">Languages</Text>
                        <div className="flex flex-wrap gap-1">
                          {selectedWriter.languages && selectedWriter.languages.length > 0 ? (
                            selectedWriter.languages.map((langId) => (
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
                          {selectedWriter.email && <div className="text-xs text-gray-500"><MailOutlined className="mr-1" /> {selectedWriter.email}</div>}
                          {selectedWriter.phone && <div className="text-xs text-gray-500 mt-1"><PhoneOutlined className="mr-1" /> {selectedWriter.phone}</div>}
                          {!selectedWriter.email && !selectedWriter.phone && <Text type="secondary">—</Text>}
                        </div>
                      </Space>
                    </Col>
                    <Col span={24} className="border-t pt-3">
                      <Space direction="vertical" size={2}>
                        <Text type="secondary" className="text-xs">Resume Attachment</Text>
                        <div>
                          {selectedWriter.resume ? (
                            <Button
                              type="link"
                              icon={<FileTextOutlined />}
                              style={{ padding: 0 }}
                              onClick={() => {
                                // Django FileField provides a full or relative URL
                                window.open(selectedWriter.resume!, '_blank');
                              }}
                            >
                              Open Resume Upload
                            </Button>
                          ) : (
                            <Text type="secondary">No resume attached</Text>
                          )}
                        </div>
                      </Space>
                    </Col>
                    {selectedWriter.notes && (
                      <Col span={24} className="border-t pt-3">
                        <Space direction="vertical" size={2} className="w-full">
                          <Text type="secondary" className="text-xs">Writer Notes / Bio</Text>
                          <Paragraph className="text-xs text-gray-500 bg-gray-50 p-2 rounded">{selectedWriter.notes}</Paragraph>
                        </Space>
                      </Col>
                    )}
                  </Row>
                </Card>

                {/* Previous Work Stats Grid */}
                <Row gutter={8}>
                  <Col span={5}>
                    <Card size="small" bodyStyle={{ padding: 12 }} className="text-center bg-gray-50/50">
                      <Text type="secondary" className="text-[10px] block uppercase font-medium">Total Projects</Text>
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
                      <Text type="secondary" className="text-[10px] block uppercase font-medium">Active Assignments</Text>
                      <span className="text-lg font-bold block mt-1 text-blue-600">{workStats.activeAssignments}</span>
                    </Card>
                  </Col>
                  <Col span={5}>
                    <Card size="small" bodyStyle={{ padding: 12 }} className="text-center bg-gray-50/50">
                      <Text type="secondary" className="text-[10px] block uppercase font-medium">Languages</Text>
                      <span className="text-lg font-bold block mt-1"><GlobalOutlined /> {workStats.languages}</span>
                    </Card>
                  </Col>
                  <Col span={4}>
                    <Card size="small" bodyStyle={{ padding: 12 }} className="text-center bg-gray-50/50">
                      <Text type="secondary" className="text-[10px] block uppercase font-medium">Rate / Ep</Text>
                      <span className="text-lg font-bold block mt-1 text-green-600">
                        {selectedWriter.rate_per_episode != null ? `₹${selectedWriter.rate_per_episode}` : '—'}
                      </span>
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
                            {WRITER_ROLES.map(role => <Option key={role} value={role}>{role}</Option>)}
                          </Select>
                        </Col>
                      </Row>

                      {/* Entries List */}
                      {filteredPreviousWork.length > 0 ? (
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
                                      <Tag color={entry.content_type === 'movie' ? 'purple' : 'blue'} className="text-[10px] uppercase font-bold px-1.5 py-0.5 m-0 border-0">
                                        {entry.content_type === 'movie' ? 'Movie' : 'Series'}
                                      </Tag>
                                      {entry.language && (
                                        <Tag color="cyan" className="text-[10px] uppercase font-bold px-1.5 py-0.5 m-0 border-0">
                                          {entry.language}
                                        </Tag>
                                      )}
                                      {entry.role_type && (
                                        <Tag color={entry.role_type === 'Script Writer' ? 'gold' : 'geekblue'} className="text-[10px] uppercase font-bold px-1.5 py-0.5 m-0 border-0">
                                          {entry.role_type}
                                        </Tag>
                                      )}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500 font-medium">
                                      {entry.content_type !== 'movie' && entry.episode_count != null && (
                                        <span>
                                          Episodes: <span className="text-gray-800 font-semibold">{entry.episode_count}</span>
                                        </span>
                                      )}
                                      {entry.content_type === 'movie' && (
                                        <span>
                                          Episodes: <span className="text-gray-800 font-semibold">—</span>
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
                                      <Popconfirm title="Delete previous work credit?" onConfirm={() => deleteWorkCredit.mutate(entry.id)}>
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
                                          ₹{entry.cost_per_episode}/ep
                                        </span>
                                      </div>
                                      {entry.year && (
                                        <div>
                                          <span className="text-gray-400 block font-medium mb-0.5">Year</span>
                                          <span className="text-gray-700 font-semibold">{entry.year}</span>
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
                          <Text type="secondary">No previous work entries found for this writer.</Text>
                        </div>
                      )}
                    </Space>
                  )}
                </Card>
              </Space>
            ) : (
              <div className="flex items-center justify-center h-96 text-gray-400 border rounded-lg bg-gray-50/50">
                Select a writer to view profile.
              </div>
            )}
          </Col>
        </Row>
      )}

      {/* Writer Modal */}
      <Modal
        title={editingWriter ? "Edit Writer Profile" : "Add Writer"}
        open={isWriterModalOpen}
        onCancel={() => setIsWriterModalOpen(false)}
        onOk={() => writerForm.submit()}
        confirmLoading={saveWriter.isLoading}
        width={1000}
        bodyStyle={{ maxHeight: 'calc(80vh - 110px)', overflowY: 'auto', overflowX: 'hidden' }}
        cancelText="Cancel"
        okText={editingWriter ? "Save" : "Create"}
      >
        <Form form={writerForm} layout="vertical" onFinish={(v) => saveWriter.mutate(v)}>
          <Form.Item name="name" label="Writer Name" rules={[{ required: true }]}><Input placeholder="Full Name" /></Form.Item>
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="is_active" label="Status" rules={[{ required: true }]}>
                <Select placeholder="Select">
                  <Option value={true}>Active</Option>
                  <Option value={false}>Inactive</Option>
                </Select>
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="years_of_experience" label="Years of Experience">
                <InputNumber className="w-full" min={0} placeholder="e.g. 5" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="skills" label="Professional Skills Multi-select">
            <Select mode="multiple" placeholder="Select professional skills">
              {Object.entries(SKILL_LABELS).map(([key, label]) => (
                <Option key={key} value={key}>{label}</Option>
              ))}
            </Select>
          </Form.Item>
          <Form.Item name="languages" label="Languages multi-select">
            <Select mode="multiple" showSearch placeholder="Select Languages">
              {languages.map(l => <Option key={l.id} value={l.id}>{l.language} ({l.lang_code})</Option>)}
            </Select>
          </Form.Item>
          <Form.Item name="portfolio_url" label="Portfolio URL" rules={[{ type: 'url', message: 'Please enter a valid URL' }]}><Input placeholder="https://portfolio.example.com" /></Form.Item>
          <Form.Item label="Upload Resume (Optional)">
            <Upload
              beforeUpload={(file) => {
                setResumeFile(file);
                return false; // prevent automatic upload to server
              }}
              maxCount={1}
              fileList={resumeFile ? [resumeFile] : []}
              onRemove={() => setResumeFile(null)}
            >
              <Button icon={<UploadOutlined />}>Select PDF/Doc Resume</Button>
            </Upload>
          </Form.Item>
          <Form.Item name="rate_per_episode" label="Rate per Episode (₹)">
            <InputNumber
              className="w-full"
              min={0}
              precision={2}
              placeholder="e.g. 1500.00"
            />
          </Form.Item>
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="email" label="Email" rules={[{ type: 'email' }]}><Input placeholder="writer@example.com" /></Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="phone" label="Phone"><Input placeholder="+1-xxx-xxx" /></Form.Item>
            </Col>
          </Row>
          <Form.Item name="notes" label="Notes / Biography"><TextArea rows={3} /></Form.Item>
        </Form>
      </Modal>

      {/* Writer Previous Work Modal */}
      <Modal
        title={editingWork ? "Edit Previous Work Entry" : "Add Previous Work Credit"}
        open={isWorkModalOpen}
        onCancel={() => setIsWorkModalOpen(false)}
        onOk={() => workForm.submit()}
        confirmLoading={saveWorkCredit.isLoading}
        cancelText="Cancel"
        okText={editingWork ? "Save" : "Create"}
        width={780}
        bodyStyle={{ maxHeight: 'calc(80vh - 110px)', overflowY: 'auto', overflowX: 'hidden' }}
      >
        <Form form={workForm} layout="vertical" onFinish={(values) => saveWorkCredit.mutate(values)}>
          <Form.Item name="content_type" label="Type" initialValue="series" rules={[{ required: true }]}>
            <Select>
              <Option value="series">Series</Option>
              <Option value="movie">Movie</Option>
            </Select>
          </Form.Item>
          <Form.Item name="project_title" label="Project / Series Title" rules={[{ required: true }]}>
            <Input placeholder="e.g. Ramayan Translation" />
          </Form.Item>
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="role_type" label="Writer Role" rules={[{ required: true }]}>
                <Select>
                  {WRITER_ROLES.map(role => <Option key={role} value={role}>{role}</Option>)}
                </Select>
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="language" label="Dub Language" rules={[{ required: true }]}>
                <Input placeholder="e.g. Hindi" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="year" label="Year" rules={[{ required: true }]}>
                <InputNumber className="w-full" min={1900} max={2100} />
              </Form.Item>
            </Col>
            {workContentType !== 'movie' && (
              <Col span={12}>
                <Form.Item name="episode_count" label="Episodes worked" rules={[{ required: true }]}>
                  <InputNumber className="w-full" min={1} />
                </Form.Item>
              </Col>
            )}
          </Row>
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="cost_per_episode" label="Charged rate per episode">
                <InputNumber className="w-full" min={0} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="notes" label="Notes"><TextArea rows={2} /></Form.Item>
        </Form>
      </Modal>

    </div>
  );
}
