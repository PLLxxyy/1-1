import { useEffect, useMemo, useState } from 'react';
import {
  Button,
  DatePicker,
  Descriptions,
  Drawer,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Timeline,
  Typography,
  message,
} from 'antd';
import { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { hazardApi } from '../api/hazard';
import { RiskLevelTag } from '../components/common/RiskLevelTag';
import { StatusBadge } from '../components/common/StatusBadge';
import { UserAvatar } from '../components/common/UserAvatar';
import { useHazardStore } from '../stores/hazardStore';
import { useAuthStore } from '../stores/authStore';
import { HazardStatus, SeverityLevel } from '../types/enums';
import type { SafetyHazard } from '../types';
import { canAssignHazard, canRectifyHazard, canReviewHazard } from '../types/roles';
import { usePagination } from '../hooks/usePagination';
import { useNavigate } from 'react-router-dom';

const workerOptions = [
  { value: 1, label: '赵工' },
  { value: 2, label: '李安全' },
  { value: 3, label: '王巡检' },
  { value: 4, label: '陈班组' },
];

export function HazardManage() {
  const [filterForm] = Form.useForm();
  const [assignForm] = Form.useForm();
  const [rectifyForm] = Form.useForm();
  const [detail, setDetail] = useState<SafetyHazard>();
  const [assignModal, setAssignModal] = useState<SafetyHazard>();
  const [rectifyModal, setRectifyModal] = useState<SafetyHazard>();
  const [returnModal, setReturnModal] = useState<SafetyHazard>();
  const [returnReason, setReturnReason] = useState('');
  const navigate = useNavigate();

  const { hazards, loading, total, loadHazards, selectHazard } = useHazardStore();
  const pagination = usePagination(10);
  const user = useAuthStore((state) => state.user);

  useEffect(() => {
    hazardApi
      .escalate()
      .then((result) => {
        if (result.escalated > 0) {
          message.warning(`检测到 ${result.escalated} 条超期隐患已自动升级为安全事件`);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        loadHazards({ page: pagination.page, pageSize: pagination.pageSize });
      });
  }, [loadHazards, pagination.page, pagination.pageSize]);

  const refresh = () => {
    loadHazards({
      ...filterForm.getFieldsValue(),
      page: pagination.page,
      pageSize: pagination.pageSize,
    });
  };

  async function openDetail(record: SafetyHazard) {
    const full = await selectHazard(record.id);
    setDetail(full);
  }

  function openAssign(record: SafetyHazard) {
    assignForm.setFieldsValue({
      assigneeId: record.assigneeId ?? undefined,
      deadline: record.deadline ? dayjs(record.deadline) : undefined,
      level: record.level,
    });
    setAssignModal(record);
  }

  async function submitAssign() {
    if (!assignModal) return;
    const values = await assignForm.validateFields();
    await hazardApi.assign(
      assignModal.id,
      values.assigneeId,
      dayjs(values.deadline).format('YYYY-MM-DD'),
      values.level,
    );
    message.success('隐患已指派整改人');
    setAssignModal(undefined);
    assignForm.resetFields();
    refresh();
  }

  function openRectify(record: SafetyHazard) {
    rectifyForm.setFieldsValue({ rectificationNote: record.rectificationNote ?? '' });
    setRectifyModal(record);
  }

  async function submitRectify() {
    if (!rectifyModal) return;
    const values = await rectifyForm.validateFields();
    await hazardApi.rectify(rectifyModal.id, values.rectificationNote);
    message.success('整改说明已提交，等待复核');
    setRectifyModal(undefined);
    rectifyForm.resetFields();
    refresh();
  }

  async function approveHazard(record: SafetyHazard) {
    await hazardApi.review(record.id, true, '复核通过，准予关闭');
    message.success('隐患已关闭');
    refresh();
    if (detail?.id === record.id) setDetail(await hazardApi.detail(record.id));
  }

  function openReturn(record: SafetyHazard) {
    setReturnReason('');
    setReturnModal(record);
  }

  async function submitReturn() {
    if (!returnModal) return;
    if (!returnReason.trim()) {
      message.warning('请填写退回原因');
      return;
    }
    await hazardApi.review(returnModal.id, false, returnReason);
    message.success('隐患已退回整改');
    setReturnModal(undefined);
    refresh();
    if (detail?.id === returnModal.id) setDetail(await hazardApi.detail(returnModal.id));
  }

  const columns: ColumnsType<SafetyHazard> = useMemo(
    () => [
      {
        title: '隐患标题',
        dataIndex: 'title',
        render: (text, record) => (
          <Button type="link" onClick={() => openDetail(record)}>
            {text}
            {record.reopenCount > 0 && (
              <Tag color="orange" style={{ marginLeft: 8 }}>重开 {record.reopenCount} 次</Tag>
            )}
            {record.escalatedIncidentId && (
              <Tag color="red" style={{ marginLeft: 8 }}>已升级</Tag>
            )}
          </Button>
        ),
      },
      { title: '区域', dataIndex: 'area', width: 140 },
      { title: '等级', dataIndex: 'level', width: 90, render: (level) => <RiskLevelTag level={level} /> },
      {
        title: '状态',
        dataIndex: 'status',
        width: 110,
        render: (status, record) => (
          <Space direction="vertical" size={2}>
            <StatusBadge status={status} />
            {record.isOverdue && <Tag color="red">已超期</Tag>}
          </Space>
        ),
      },
      {
        title: '责任人',
        dataIndex: 'assigneeId',
        width: 120,
        render: (id) => (id ? <UserAvatar userId={id} /> : <Typography.Text type="secondary">未指派</Typography.Text>),
      },
      {
        title: '整改期限',
        dataIndex: 'deadline',
        width: 120,
        render: (value) =>
          value ? (
            <Typography.Text type={dayjs(value).isBefore(dayjs(), 'day') ? 'danger' : undefined}>
              {value}
            </Typography.Text>
          ) : (
            <Typography.Text type="secondary">-</Typography.Text>
          ),
      },
      {
        title: '操作',
        width: 260,
        render: (_, record) => (
          <Space wrap>
            {record.status === HazardStatus.PendingAssign && canAssignHazard(user.role) && (
              <Button size="small" type="primary" onClick={() => openAssign(record)}>
                指派整改
              </Button>
            )}
            {record.status === HazardStatus.Rectifying && canRectifyHazard(user.role) && (
              <Button size="small" type="primary" onClick={() => openRectify(record)}>
                提交整改
              </Button>
            )}
            {record.status === HazardStatus.Rectifying && canAssignHazard(user.role) && (
              <Button size="small" onClick={() => openAssign(record)}>
                调整指派
              </Button>
            )}
            {record.status === HazardStatus.PendingReview && canReviewHazard(user.role) && (
              <>
                <Button size="small" type="primary" onClick={() => approveHazard(record)}>
                  复核通过
                </Button>
                <Button size="small" danger onClick={() => openReturn(record)}>
                  退回
                </Button>
              </>
            )}
          </Space>
        ),
      },
    ],
    [user.role],
  );

  return (
    <Space direction="vertical" size={16} className="page">
      <div className="page-header">
        <div>
          <Typography.Title level={2}>隐患整改管理</Typography.Title>
          <Typography.Text type="secondary">
            检查未通过项自动生成隐患，全流程闭环跟踪：指派 → 整改 → 复核 → 关闭
          </Typography.Text>
        </div>
      </div>

      <Form
        form={filterForm}
        layout="inline"
        className="filter-bar"
        onFinish={(values) => {
          pagination.setPage(1);
          loadHazards({ ...values, page: 1, pageSize: pagination.pageSize });
        }}
      >
        <Form.Item name="status" label="状态">
          <Select
            allowClear
            style={{ width: 150 }}
            placeholder="全部状态"
            options={[
              { value: HazardStatus.PendingAssign, label: '待指派' },
              { value: HazardStatus.Rectifying, label: '整改中' },
              { value: HazardStatus.PendingReview, label: '待复核' },
              { value: HazardStatus.Closed, label: '已关闭' },
            ]}
          />
        </Form.Item>
        <Form.Item name="level" label="等级">
          <Select
            allowClear
            style={{ width: 140 }}
            placeholder="全部等级"
            options={Object.values(SeverityLevel).map((value) => ({ value, label: value }))}
          />
        </Form.Item>
        <Button htmlType="submit">筛选</Button>
        <Button
          onClick={() => {
            filterForm.resetFields();
            pagination.setPage(1);
            loadHazards({ page: 1, pageSize: pagination.pageSize });
          }}
        >
          重置
        </Button>
      </Form>

      <Table
        rowKey="id"
        loading={loading}
        columns={columns}
        dataSource={hazards}
        pagination={{ ...pagination.tablePagination, total }}
      />

      <Drawer
        title="隐患详情"
        width={580}
        open={Boolean(detail)}
        onClose={() => setDetail(undefined)}
      >
        {detail && (
          <Space direction="vertical" size={20} className="full">
            <div>
              <Typography.Title level={4} style={{ marginBottom: 8 }}>{detail.title}</Typography.Title>
              <Space wrap>
                <RiskLevelTag level={detail.level} />
                <StatusBadge status={detail.status} />
                {detail.isOverdue && <Tag color="red">已超期</Tag>}
                {detail.reopenCount > 0 && <Tag color="orange">复查重开 {detail.reopenCount} 次</Tag>}
                {detail.escalatedIncidentId && <Tag color="red">已升级为事件 #{detail.escalatedIncidentId}</Tag>}
              </Space>
            </div>

            {detail.description && (
              <Typography.Paragraph type="secondary">{detail.description}</Typography.Paragraph>
            )}

            <Descriptions column={2} size="small" bordered>
              <Descriptions.Item label="来源检查">
                <Button type="link" style={{ padding: 0 }}>检查 #{detail.sourceInspectionId}</Button>
              </Descriptions.Item>
              <Descriptions.Item label="检查项">{detail.sourceItemName}</Descriptions.Item>
              <Descriptions.Item label="区域">{detail.area}</Descriptions.Item>
              <Descriptions.Item label="检查人"><UserAvatar userId={detail.inspectorId} /></Descriptions.Item>
              <Descriptions.Item label="整改责任人">
                {detail.assigneeId ? <UserAvatar userId={detail.assigneeId} /> : <Typography.Text type="secondary">未指派</Typography.Text>}
              </Descriptions.Item>
              <Descriptions.Item label="整改期限">
                {detail.deadline ? (
                  <Typography.Text type={detail.isOverdue ? 'danger' : undefined}>
                    {detail.deadline}
                  </Typography.Text>
                ) : (
                  <Typography.Text type="secondary">-</Typography.Text>
                )}
              </Descriptions.Item>
            </Descriptions>

            {detail.escalatedIncidentId && (
              <div>
                <Typography.Title level={5}>升级关联</Typography.Title>
                <Space>
                  <Tag color="red">已升级</Tag>
                  <Typography.Text>
                    超期未关闭，已自动生成安全事件
                  </Typography.Text>
                  <Button
                    type="link"
                    size="small"
                    onClick={() => navigate('/incidents')}
                  >
                    查看事件 #{detail.escalatedIncidentId}
                  </Button>
                </Space>
                {detail.escalatedAt && (
                  <Typography.Text type="secondary" style={{ display: 'block', marginTop: 4 }}>
                    升级时间：{dayjs(detail.escalatedAt).format('YYYY-MM-DD HH:mm')}
                  </Typography.Text>
                )}
              </div>
            )}

            {detail.rectificationNote && (
              <div>
                <Typography.Title level={5}>整改说明</Typography.Title>
                <Typography.Paragraph>{detail.rectificationNote}</Typography.Paragraph>
              </div>
            )}

            {detail.reviewNote && (
              <div>
                <Typography.Title level={5}>复核意见</Typography.Title>
                <Typography.Paragraph type={detail.status === HazardStatus.Closed ? 'success' : 'warning'}>
                  {detail.reviewNote}
                </Typography.Paragraph>
              </div>
            )}

            <div>
              <Typography.Title level={5}>处理时间线</Typography.Title>
              <Timeline
                items={(detail.timeline ?? []).map((item) => ({
                  children: (
                    <div>
                      <Typography.Text strong>
                        {dayjs(item.at).format('YYYY-MM-DD HH:mm')}
                      </Typography.Text>
                      {'  '}
                      {item.label}
                      {item.note && (
                        <Typography.Paragraph type="secondary" style={{ marginBottom: 0, marginTop: 4 }}>
                          {item.note}
                        </Typography.Paragraph>
                      )}
                    </div>
                  ),
                }))}
              />
            </div>

            <Space wrap>
              {detail.status === HazardStatus.PendingAssign && canAssignHazard(user.role) && (
                <Button type="primary" onClick={() => { setDetail(undefined); openAssign(detail); }}>
                  指派整改
                </Button>
              )}
              {detail.status === HazardStatus.Rectifying && canRectifyHazard(user.role) && (
                <Button type="primary" onClick={() => { setDetail(undefined); openRectify(detail); }}>
                  提交整改
                </Button>
              )}
              {detail.status === HazardStatus.PendingReview && canReviewHazard(user.role) && (
                <>
                  <Button type="primary" onClick={() => approveHazard(detail)}>复核通过</Button>
                  <Button danger onClick={() => { setDetail(undefined); openReturn(detail); }}>退回整改</Button>
                </>
              )}
            </Space>
          </Space>
        )}
      </Drawer>

      <Modal
        title="指派整改"
        open={Boolean(assignModal)}
        onOk={submitAssign}
        onCancel={() => setAssignModal(undefined)}
        okText="确认指派"
        cancelText="取消"
      >
        <Form form={assignForm} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item name="assigneeId" label="整改责任人" rules={[{ required: true, message: '请选择整改责任人' }]}>
            <Select options={workerOptions} placeholder="选择整改责任人" />
          </Form.Item>
          <Form.Item name="deadline" label="整改期限（自然日）" rules={[{ required: true, message: '请选择整改期限' }]}>
            <DatePicker style={{ width: '100%' }} disabledDate={(d) => d && d.isBefore(dayjs(), 'day')} />
          </Form.Item>
          <Form.Item name="level" label="隐患等级" rules={[{ required: true, message: '请选择隐患等级' }]}>
            <Select options={Object.values(SeverityLevel).map((value) => ({ value, label: value }))} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="提交整改说明"
        open={Boolean(rectifyModal)}
        onOk={submitRectify}
        onCancel={() => setRectifyModal(undefined)}
        okText="提交复核"
        cancelText="取消"
      >
        <Form form={rectifyForm} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item
            name="rectificationNote"
            label="整改说明"
            rules={[{ required: true, message: '请填写整改说明' }]}
          >
            <Input.TextArea rows={5} placeholder="请详细描述整改措施、完成情况" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="退回整改"
        open={Boolean(returnModal)}
        onOk={submitReturn}
        onCancel={() => setReturnModal(undefined)}
        okText="确认退回"
        okButtonProps={{ danger: true }}
        cancelText="取消"
      >
        <Typography.Paragraph type="secondary" style={{ marginTop: 16 }}>
          退回后隐患状态将变为"整改中"，整改人需重新提交整改说明。
        </Typography.Paragraph>
        <Input.TextArea
          rows={4}
          placeholder="请填写退回原因（必填）"
          value={returnReason}
          onChange={(e) => setReturnReason(e.target.value)}
        />
      </Modal>
    </Space>
  );
}
