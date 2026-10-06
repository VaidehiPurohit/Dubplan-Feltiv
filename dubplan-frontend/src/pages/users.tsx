/**
 * /users — System User Management page.
 *
 * Access: Admin only.
 * Route guard is enforced at TWO levels:
 *  1. AppShell redirects away from /users when canViewUsers is false.
 *  2. This page renders null while auth is loading and returns a no-access
 *     state if canViewUsers is false (defence-in-depth).
 *
 * Role-switching behaviour:
 *  After editing a user's role, `refreshProfile()` is called when the
 *  edited user is the currently logged-in admin. This propagates the
 *  new role to AuthContext immediately — no browser refresh required.
 */
import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Skeleton,
  Table,
  Typography,
  Button,
  Modal,
  Form,
  Input,
  Select,
  message,
  Popconfirm,
  Tag,
  Space,
  Row,
  Col,
} from 'antd';
import { PlusOutlined, UserOutlined, SearchOutlined } from '@ant-design/icons';
import apiInstance from '@utils/api';
import { useAuth } from '@contexts/AuthContext';

const { Title, Text } = Typography;

// ─── Types ────────────────────────────────────────────────────────────────────

interface Entity {
  id: string;
  code: string;
  name: string;
}

interface UserListItem {
  id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  entity: string | null;
  entity_name: string | null;
  role_map: {
    role_type: {
      code: string;
      name: string;
    };
  } | null;
  is_active: boolean;
  assigned_projects?: string[];
}

interface ProjectHeader {
  id: string;
  name: string;
  code: string;
  project_status?: string;
  is_archived?: string;
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function UsersPage() {
  const {
    user: currentUser,
    isLoading: authLoading,
    canViewUsers,
    canManageUsers,
    refreshProfile,
  } = useAuth();

  const [users, setUsers] = useState<UserListItem[]>([]);
  const [entities, setEntities] = useState<Entity[]>([]);
  const [projects, setProjects] = useState<ProjectHeader[]>([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserListItem | null>(null);
  const [form] = Form.useForm();
  const [submitLoading, setSubmitLoading] = useState(false);
  const selectedRoleCode = Form.useWatch('role_code', form);

  // Pagination & Search States
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [totalUsers, setTotalUsers] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  // Debounce the search query
  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
      setCurrentPage(1); // Reset to page 1 only when search query changes
    }, 500);
    return () => clearTimeout(handler);
  }, [searchQuery]);

  // Filter and sort projects for the Assigned Projects dropdown:
  // 1. Filter out archived and inactive projects.
  // 2. Sort alphabetically by project name.
  const sortedActiveProjects = useMemo(() => {
    return projects
      .filter((proj) => {
        if (proj.is_archived === 'A') return false;
        if (proj.project_status && ['archived', 'closed', 'canceled', 'failed'].includes(proj.project_status)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [projects]);

  // Count active Admins in the system to prevent deactivating the last Admin
  const activeAdminsCount = useMemo(() => {
    return users.filter((u) => u.is_active && u.role_map?.role_type?.code === 'admin').length;
  }, [users]);

  // ─── Data fetching ──────────────────────────────────────────────────────

  const fetchDependencies = useCallback(async () => {
    if (!canViewUsers) return;
    try {
      const [entitiesList, projectsList] = await Promise.all([
        apiInstance.get<any, Entity[]>('account/entity/'),
        apiInstance.get<any, ProjectHeader[]>('core/project/'),
      ]);
      setEntities(entitiesList);
      setProjects(projectsList);
    } catch {
      // Handled by apiInstance interceptor
    }
  }, [canViewUsers]);

  const fetchUsers = useCallback(async () => {
    if (!canViewUsers) return;
    setLoading(true);
    try {
      const usersRes = await apiInstance.get<any, { count: number; results: UserListItem[] }>(
        `account/user/?page=${currentPage}&page_size=${pageSize}&search=${encodeURIComponent(debouncedSearch)}`
      );
      setUsers(usersRes.results);
      setTotalUsers(usersRes.count);
    } catch {
      // Errors handled by apiInstance interceptor
    } finally {
      setLoading(false);
    }
  }, [canViewUsers, currentPage, pageSize, debouncedSearch]);

  useEffect(() => {
    fetchDependencies();
  }, [fetchDependencies]);

  useEffect(() => {
    fetchUsers();
  }, [fetchUsers]);

  // ─── Auth guard ─────────────────────────────────────────────────────────

  if (authLoading) {
    return (
      <div style={{ padding: '24px' }}>
        <Skeleton active paragraph={{ rows: 10 }} />
      </div>
    );
  }

  if (!canViewUsers) {
    // AppShell will have already redirected; this is a safety net.
    return null;
  }

  // ─── CRUD handlers ───────────────────────────────────────────────────────

  const closeModal = () => {
    setIsModalOpen(false);
    setEditingUser(null);
    form.resetFields();
  };

  const handleSaveUser = async (values: any) => {
    setSubmitLoading(true);
    try {
      if (editingUser) {
        // PATCH — update profile and/or role and project assignments
        await apiInstance.patch(`account/user/${editingUser.id}/`, {
          first_name: values.first_name,
          last_name: values.last_name,
          role_code: values.role_code,
          project_ids: values.project_ids ?? [],
        });
        message.success('User updated successfully.');

        // If the edited user is the currently logged-in user, refresh
        // AuthContext so their new capabilities take effect immediately.
        if (editingUser.id === currentUser?.id) {
          await refreshProfile();
        }
      } else {
        // POST — invite / create new user with role and initial project assignments
        await apiInstance.post('account/user/', {
          email: values.email,
          first_name: values.first_name,
          last_name: values.last_name,
          entity_id: values.entity_id,
          role_code: values.role_code,
          project_ids: values.project_ids ?? [],
        });
        message.success('User invited successfully.');
      }

      closeModal();
      fetchUsers();
    } catch (err: any) {
      const errorMsg =
        err?.response?.data?.detail ??
        (err?.response?.data && JSON.stringify(err.response.data)) ??
        err?.message ??
        'Failed to save user.';
      message.error(errorMsg);
    } finally {
      setSubmitLoading(false);
    }
  };

  const handleDeactivate = async (userId: string) => {
    try {
      await apiInstance.delete(`account/user/${userId}/`);
      message.success('User deactivated.');
      fetchUsers();
    } catch (err: any) {
      message.error(err?.response?.data?.detail ?? 'Failed to deactivate user.');
    }
  };

  const handleReactivate = async (userId: string) => {
    try {
      await apiInstance.post(`account/user/${userId}/reactivate/`);
      message.success('User reactivated.');
      fetchUsers();
    } catch (err: any) {
      message.error(err?.response?.data?.detail ?? 'Failed to reactivate user.');
    }
  };

  const openEditModal = (record: UserListItem) => {
    setEditingUser(record);
    form.setFieldsValue({
      email: record.email,
      first_name: record.first_name ?? '',
      last_name: record.last_name ?? '',
      entity_id: record.entity ?? currentUser?.entity,
      role_code: record.role_map?.role_type?.code ?? 'user',
      project_ids: record.assigned_projects ?? [],
    });
    setIsModalOpen(true);
  };

  // ─── Whether current user is a global admin (can pick any entity) ────────
  const isGlobalAdmin =
    currentUser?.is_superuser || currentUser?.entity_code === 'FELTIV';

  // ─── Table columns ───────────────────────────────────────────────────────

  const columns = [
    {
      title: 'Email',
      dataIndex: 'email',
      key: 'email',
      render: (text: string) => (
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-full bg-amber-50 dark:bg-amber-950/30 border border-amber-200/50 dark:border-amber-900/30 flex items-center justify-center text-[#F0C530]">
            <UserOutlined className="text-xs" />
          </div>
          <span className="font-semibold text-gray-900 dark:text-zinc-100">{text}</span>
        </div>
      ),
    },
    {
      title: 'Name',
      key: 'name',
      render: (_: any, record: UserListItem) => (
        <span className="text-gray-800 dark:text-zinc-200">
          {record.first_name || record.last_name
            ? `${record.first_name ?? ''} ${record.last_name ?? ''}`.trim()
            : 'Not provided'}
        </span>
      ),
    },
    {
      title: 'Organisation',
      dataIndex: 'entity_name',
      key: 'entity_name',
      render: (text: string | null) => (
        <span className="text-gray-700 dark:text-zinc-350 font-medium">
          {text ?? 'Internal'}
        </span>
      ),
    },
    {
      title: 'System Role',
      key: 'role',
      render: (_: any, record: UserListItem) => {
        const role = record.role_map?.role_type;
        if (!role) {
          return (
            <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-gray-100 text-gray-600 border border-gray-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700">
              No Role
            </span>
          );
        }
        if (role.code === 'admin') {
          return (
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-red-50 text-red-600 border border-red-200 dark:bg-red-950/30 dark:text-red-400 dark:border-red-900/40">
              {role.name}
            </span>
          );
        }
        if (role.code === 'manager') {
          return (
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-50 text-indigo-600 border border-indigo-200 dark:bg-indigo-950/30 dark:text-indigo-400 dark:border-indigo-900/40">
              {role.name}
            </span>
          );
        }
        return (
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-gray-100 text-gray-600 border border-gray-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700">
            {role.name}
          </span>
        );
      },
    },
    {
      title: 'Status',
      key: 'status',
      render: (_: any, record: UserListItem) => {
        if (record.is_active) {
          return (
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-600 border border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-400 dark:border-emerald-900/40">
              Active
            </span>
          );
        }
        return (
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-50 text-rose-600 border border-rose-200 dark:bg-rose-950/30 dark:text-rose-400 dark:border-rose-900/40">
            Deactivated
          </span>
        );
      },
    },
    {
      title: 'Actions',
      key: 'actions',
      render: (_: any, record: UserListItem) => (
        <Space size="middle" style={{ whiteSpace: 'nowrap' }}>
          {canManageUsers && (
            <Button 
              type="link" 
              style={{ padding: 0 }} 
              onClick={() => openEditModal(record)}
              className="text-amber-500 dark:text-amber-400 hover:text-amber-600 dark:hover:text-amber-300 font-bold text-xs"
            >
              Edit
            </Button>
          )}
          {canManageUsers && record.id !== currentUser?.id && (() => {
            const isLastAdmin = record.role_map?.role_type?.code === 'admin' && activeAdminsCount <= 1;
            return record.is_active ? (
              <Popconfirm
                disabled={isLastAdmin}
                title="Deactivate this user?"
                description="They will immediately lose access. Historical data is preserved."
                onConfirm={() => handleDeactivate(record.id)}
                okText="Deactivate"
                okButtonProps={{ danger: true }}
              >
                <Button 
                  type="link" 
                  danger 
                  style={{ padding: 0 }} 
                  disabled={isLastAdmin}
                  className="text-red-500 dark:text-red-400 hover:text-red-600 dark:hover:text-red-300 font-bold text-xs"
                >
                  Deactivate
                </Button>
              </Popconfirm>
            ) : (
              <Popconfirm
                title="Reactivate this user?"
                description="This will restore their access to the system."
                onConfirm={() => handleReactivate(record.id)}
                okText="Reactivate"
              >
                <Button 
                  type="link" 
                  style={{ padding: 0, color: '#10b981' }}
                  className="text-emerald-500 dark:text-emerald-400 hover:text-emerald-600 dark:hover:text-emerald-300 font-bold text-xs"
                >
                  Reactivate
                </Button>
              </Popconfirm>
            );
          })()}
        </Space>
      ),
    },
  ];

  // ─── Render ───────────────────────────────────────────────────────────────

  return (
    <div className="p-4 sm:p-6 md:p-8 max-w-[1200px] mx-auto space-y-6">
      <style>{`
        /* Target table rows hover background colors and borders */
        .custom-table-premium .ant-table {
          background: transparent !important;
        }
        .custom-table-premium .ant-table-thead > tr > th {
          background: #f8fafc !important;
          color: #475569 !important;
          font-weight: 700 !important;
          border-bottom: 1px solid #f1f5f9 !important;
        }
        html.dark .custom-table-premium .ant-table-thead > tr > th {
          background: #18181b !important;
          color: #a1a1aa !important;
          border-bottom: 1px solid #27272a !important;
        }
        .custom-table-premium .ant-table-tbody > tr > td {
          border-bottom: 1px solid #f1f5f9 !important;
          padding: 14px 16px !important;
        }
        html.dark .custom-table-premium .ant-table-tbody > tr > td {
          border-bottom: 1px solid #27272a !important;
          background: #1f1f1f !important;
          color: #e4e4e7 !important;
        }
        .custom-table-premium .ant-table-tbody > tr:hover > td {
          background: #f8fafc !important;
        }
        html.dark .custom-table-premium .ant-table-tbody > tr:hover > td {
          background: #27272a !important;
        }
        
        /* Pagination customizations */
        .custom-table-premium .ant-pagination-item-active {
          border-color: #F0C530 !important;
          background: #F0C530 !important;
        }
        .custom-table-premium .ant-pagination-item-active a {
          color: #000000 !important;
        }
        .custom-table-premium .ant-pagination-item:hover,
        .custom-table-premium .ant-pagination-item:focus {
          border-color: #F0C530 !important;
        }
        .custom-table-premium .ant-pagination-item:hover a {
          color: #F0C530 !important;
        }
        html.dark .custom-table-premium .ant-pagination-item {
          background: #141414 !important;
          border-color: #27272a !important;
        }
        html.dark .custom-table-premium .ant-pagination-item a {
          color: #d4d4d8 !important;
        }
        html.dark .custom-table-premium .ant-pagination-prev .ant-pagination-item-link,
        html.dark .custom-table-premium .ant-pagination-next .ant-pagination-item-link {
          background: #141414 !important;
          border-color: #27272a !important;
          color: #d4d4d8 !important;
        }
        
        /* Custom Input Search styling */
        .search-input-yellow .ant-input-affix-wrapper:focus,
        .search-input-yellow .ant-input-affix-wrapper-focused,
        .search-input-yellow .ant-input-affix-wrapper:hover {
          border-color: #F0C530 !important;
          box-shadow: 0 0 0 2px rgba(240, 197, 48, 0.1) !important;
        }
      `}</style>
      
      {/* HEADER & CONTROL ROW */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-white dark:bg-zinc-900 p-5 rounded-xl border border-gray-100 dark:border-zinc-850 shadow-xs transition-all">
        <div className="space-y-1">
          <Title level={3} className="!m-0 text-gray-900 dark:text-white font-extrabold tracking-tight">System Users</Title>
          <Text type="secondary" className="text-gray-500 dark:text-zinc-400 text-xs font-medium">Manage administrator and manager access to DubPlan</Text>
        </div>
        
        <div className="flex flex-row items-center gap-3 w-full md:w-auto">
          <Input
            placeholder="Search by name or email..."
            allowClear
            size="large"
            prefix={<SearchOutlined className="text-gray-400 mr-1.5" />}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full sm:w-[320px] search-input-yellow"
          />
          {canManageUsers && (
            <Button
              type="primary"
              size="large"
              icon={<PlusOutlined />}
              onClick={() => {
                setEditingUser(null);
                form.resetFields();
                form.setFieldsValue({
                  entity_id: currentUser?.entity,
                  role_code: 'manager',
                });
                setIsModalOpen(true);
              }}
              className="font-semibold bg-[#F0C530] border-[#F0C530] text-black hover:bg-amber-400 dark:hover:bg-amber-400 shrink-0"
            >
              Invite User
            </Button>
          )}
        </div>
      </div>

      <div className="bg-white dark:bg-zinc-900 border border-gray-100 dark:border-zinc-850 rounded-xl shadow-xs overflow-hidden transition-all">
        <Table
          dataSource={users}
          columns={columns}
          rowKey="id"
          loading={loading}
          scroll={{ x: 'max-content' }}
          className="custom-table-premium"
          pagination={{
            current: currentPage,
            pageSize: pageSize,
            total: totalUsers,
            showSizeChanger: true,
            pageSizeOptions: ['10', '25', '50'],
            showTotal: (total, range) => `Showing ${range[0]}–${range[1]} of ${total} users`,
            onChange: (page, size) => {
              setCurrentPage(page);
              setPageSize(size);
            },
            style: {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'flex-end',
              flexWrap: 'wrap',
              gap: '12px 24px',
              margin: '16px 24px',
            },
          }}
          locale={{
            emptyText: debouncedSearch ? 'No users match your search.' : 'No users found.',
          }}
        />
      </div>

      <Modal
        title={editingUser ? 'Edit User' : 'Invite / Create User'}
        open={isModalOpen}
        onCancel={closeModal}
        onOk={() => form.submit()}
        confirmLoading={submitLoading}
        destroyOnClose
        width={780}
        bodyStyle={{ maxHeight: 'calc(80vh - 110px)', overflowY: 'auto', overflowX: 'hidden' }}
        cancelText="Cancel"
        okText={editingUser ? 'Save' : 'Invite'}
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={handleSaveUser}
          requiredMark={false}
          style={{ marginTop: '16px' }}
        >
          {/* Row 1: Email Address (full width) */}
          <Form.Item
            name="email"
            label="Email Address"
            rules={[
              { required: true, message: 'Email is required' },
              { type: 'email', message: 'Enter a valid email address' },
            ]}
          >
            <Input placeholder="email@example.com" disabled={editingUser !== null} />
          </Form.Item>

          {/* Row 2: First Name | Last Name */}
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item
                name="first_name"
                label="First Name"
                rules={[{ required: true, message: 'First name is required' }]}
              >
                <Input placeholder="First Name" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item
                name="last_name"
                label="Last Name"
                rules={[{ required: true, message: 'Last name is required' }]}
              >
                <Input placeholder="Last Name" />
              </Form.Item>
            </Col>
          </Row>

          {/* Row 3: Organisation / Tenant | System Role */}
          <Row gutter={16}>
            <Col span={12}>
              {/* Entity picker: locked and read-only to clearly communicate organisation assignment */}
              <Form.Item
                name="entity_id"
                label="Organisation / Tenant"
                rules={[{ required: true }]}
                initialValue={currentUser?.entity}
              >
                <Select disabled value={currentUser?.entity} className="w-full">
                  {currentUser?.entity && (
                    <Select.Option key={currentUser.entity} value={currentUser.entity}>
                      {currentUser.entity_name || 'Organisation'} 🔒
                    </Select.Option>
                  )}
                </Select>
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item
                name="role_code"
                label="System Role"
                rules={[{ required: true, message: 'Role is required' }]}
              >
                <Select disabled={editingUser?.role_map?.role_type?.code === 'admin'} className="w-full">
                  <Select.Option value="admin">Admin — Full Control</Select.Option>
                  <Select.Option value="manager">Manager — Production Access</Select.Option>
                  <Select.Option value="user">User — Standard Access</Select.Option>
                </Select>
              </Form.Item>
            </Col>
          </Row>

          {/* Row 4: Assigned Projects (full width) */}
          {selectedRoleCode !== 'admin' && (
            <Form.Item
              name="project_ids"
              label="Assigned Projects"
              extra="Only standard users are restricted to assigned projects. Managers and Admins can see all projects in their entity."
            >
              <Select
                mode="multiple"
                placeholder="Select assigned projects"
                style={{ width: '100%' }}
                allowClear
                optionFilterProp="children"
              >
                {sortedActiveProjects.map((proj) => (
                  <Select.Option key={proj.id} value={proj.id}>
                    {proj.name}
                  </Select.Option>
                ))}
              </Select>
            </Form.Item>
          )}
        </Form>
      </Modal>
    </div>
  );
}
