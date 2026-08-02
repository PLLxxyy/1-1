import { useEffect, useMemo, useState } from 'react';
import {
  Button,
  Descriptions,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Radio,
  Select,
  Space,
  Table,
  Tag,
  Timeline,
  Typography,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { hazardApi } from '../api/hazard';
import { EmptyState } from '../components/common/EmptyState';
import { RiskLevelTag } from '../components/common/RiskLevelTag';
import { StatusBadge } from '../components/common/StatusBadge';
import { severityLabels } from '../constants/severityColors';
import { usePagination } from '../hooks/usePagination';
import { useAuthStore } from '../stores/authStore';
import { useHazardStore } from '../stores/hazardStore';
import { HazardStatus, SeverityLevel } from '../types/enums';
import type { SafetyHazard } from '../types';
import { hazardStatusLabels } from '../types/hazard';
import { canOperateHazard, canReviewHazard } from '../types/roles';

const assigneeOptions = [
  { value: 1, label: '赵工' },
  { value: 2, label: '李安全' },
  { value: 3, label: '王巡检' },
  { value: 4, label: '陈班组' },
];

type ActionKind = 'assign' | 'rectify' | 'review';

export function HazardManage() {
  const { hazards, total, loading, loadHazards } = useHazardStore();
  const pagination = usePagination(8);
  const user = useAuthStore((state) => state.user);
  const [filterForm] = Form.useForm();
  const [actionForm] = Form.useForm();
  const [filters, setFilters] = useState<{ status?: HazardStatus; level?: SeverityLevel }>({});
  const [detail, setDetail] = useState<SafetyHazard>();
  const [action, setAction] = useState<{ kind: ActionKind; hazard: SafetyHazard }>();
  const [escalateTick, setEscalateTick] = useState(0);

  useEffect(() => {
    hazardApi
      .escalateOverdue()
      .then((result) => {
        if (result.escalated > 0) message.info(`已升级 ${result.escalated} 项超期隐患为安全事件`);
      })
      .finally(() => setEscalateTick((tick) => tick + 1));
  }, []);

  useEffect(() => {
    if (escalateTick === 0) return;
    loadHazards({ ...filters, page: pagination.page, pageSize: pagination.pageSize });
  }, [loadHazards, filters, pagination.page, pagination.pageSize, escalateTick]);

  function reload() {
    return loadHazards({ ...filters, page: pagination.page, pageSize: pagination.pageSize });
  }

  async function submitAction(values: Record<string, unknown>) {
    if (!action) return;
    const { kind, hazard } = action;
    if (kind === 'assign') {
      await hazardApi.assign(hazard.id, {
        assigneeId: values.assigneeId as number,
        level: values.level as SeverityLevel | undefined,
        deadlineDays: values.deadlineDays as number | undefined,
      });
      message.success('隐患已指派');
    } else if (kind === 'rectify') {
      await hazardApi.rectify(hazard.id, values.note as string);
      message.success('整改说明已提交');
    } else {
      const approved = values.approved as boolean;
      await hazardApi.review(hazard.id, approved, values.reason as string | undefined);
      message.success(approved ? '复核通过，隐患已关闭' : '已退回整改');
    }
    setAction(undefined);
    actionForm.resetFields();
    reload();
  }

  const columns: ColumnsType<SafetyHazard> = useMemo(
    () => [
      {
        title: '检查项',
        dataIndex: 'itemName',
        render: (text, record) => <Button type="link" onClick={() => setDetail(record)}>{text}</Button>,
      },
      { title: '来源检查', dataIndex: 'inspectionName' },
      { title: '等级', dataIndex: 'level', render: (level) => <RiskLevelTag level={level} /> },
      {
        title: '状态',
        dataIndex: 'status',
        render: (status, record) => (
          <Space size={4} wrap>
            <StatusBadge status={status} />
            {record.overdue && <Tag color="red">已超期</Tag>}
            {record.escalatedIncidentId && <Tag color="purple">已升级 · 事件 #{record.escalatedIncidentId}</Tag>}
          </Space>
        ),
      },
      {
        title: '整改人',
        dataIndex: 'assigneeId',
        render: (value) => (value ? assigneeOptions.find((item) => item.value === value)?.label ?? `人员 #${value}` : '未指派'),
      },
      { title: '整改期限', dataIndex: 'deadline', render: (value, record) => `${value}（${record.deadlineDays} 个自然日）` },
      {
        title: '操作',
        render: (_, record) => (
          <Space>
            {record.status === HazardStatus.PendingAssign && canOperateHazard(user.role) && (
              <Button size="small" type="primary" onClick={() => setAction({ kind: 'assign', hazard: record })}>
                指派
              </Button>
            )}
            {record.status === HazardStatus.Rectifying && canOperateHazard(user.role) && (
              <Button size="small" type="primary" onClick={() => setAction({ kind: 'rectify', hazard: record })}>
                提交整改
              </Button>
            )}
            {record.status === HazardStatus.PendingReview && canReviewHazard(user.role) && (
              <Button size="small" type="primary" onClick={() => setAction({ kind: 'review', hazard: record })}>
                复核
              </Button>
            )}
            <Button size="small" onClick={() => setDetail(record)}>详情</Button>
          </Space>
        ),
      },
    ],
    [user.role],
  );

  const actionTitle = action
    ? { assign: '指派整改人', rectify: '提交整改说明', review: '隐患复核' }[action.kind]
    : '';

  return (
    <Space direction="vertical" size={16} className="page">
      <div className="page-header">
        <div>
          <Typography.Title level={2}>隐患管理</Typography.Title>
          <Typography.Text type="secondary">检查未通过项自动生成隐患，待指派 → 整改中 → 待复核 → 已关闭闭环管理</Typography.Text>
        </div>
      </div>

      <Form
        form={filterForm}
        layout="inline"
        className="filter-bar"
        onFinish={(values) => {
          setFilters(values);
          pagination.setPage(1);
        }}
      >
        <Form.Item name="status" label="状态">
          <Select
            allowClear
            style={{ width: 140 }}
            options={Object.values(HazardStatus).map((value) => ({ value, label: hazardStatusLabels[value] }))}
          />
        </Form.Item>
        <Form.Item name="level" label="等级">
          <Select
            allowClear
            style={{ width: 140 }}
            options={Object.values(SeverityLevel).map((value) => ({ value, label: severityLabels[value] }))}
          />
        </Form.Item>
        <Button htmlType="submit">筛选</Button>
      </Form>

      <Table
        rowKey="id"
        loading={loading}
        columns={columns}
        dataSource={hazards}
        pagination={{ ...pagination.tablePagination, total }}
        locale={{ emptyText: <EmptyState description="暂无隐患" /> }}
      />

      <Modal
        title={actionTitle}
        open={Boolean(action)}
        onCancel={() => setAction(undefined)}
        onOk={() => actionForm.submit()}
        destroyOnClose
      >
        {action && (
          <Form
            form={actionForm}
            layout="vertical"
            onFinish={submitAction}
            initialValues={
              action.kind === 'assign'
                ? { assigneeId: action.hazard.assigneeId ?? 4, level: action.hazard.level, deadlineDays: action.hazard.deadlineDays }
                : action.kind === 'review'
                  ? { approved: true }
                  : {}
            }
          >
            <Typography.Paragraph type="secondary">
              {action.hazard.inspectionName} / {action.hazard.itemName}
            </Typography.Paragraph>
            {action.kind === 'assign' && (
              <>
                <Form.Item name="assigneeId" label="整改人" rules={[{ required: true, message: '请选择整改人' }]}>
                  <Select options={assigneeOptions} />
                </Form.Item>
                <Form.Item name="level" label="隐患等级" rules={[{ required: true }]}>
                  <Select options={Object.values(SeverityLevel).map((value) => ({ value, label: severityLabels[value] }))} />
                </Form.Item>
                <Form.Item name="deadlineDays" label="整改期限（自然日）" rules={[{ required: true, message: '请输入整改期限' }]}>
                  <InputNumber min={1} max={90} className="full" />
                </Form.Item>
              </>
            )}
            {action.kind === 'rectify' && (
              <Form.Item name="note" label="整改说明" rules={[{ required: true, message: '请填写整改说明' }]}>
                <Input.TextArea rows={4} />
              </Form.Item>
            )}
            {action.kind === 'review' && (
              <>
                <Form.Item name="approved" label="复核结论" rules={[{ required: true }]}>
                  <Radio.Group>
                    <Radio value={true}>通过（关闭隐患）</Radio>
                    <Radio value={false}>退回（继续整改）</Radio>
                  </Radio.Group>
                </Form.Item>
                <Form.Item
                  noStyle
                  shouldUpdate={(prev, next) => prev.approved !== next.approved}
                >
                  {({ getFieldValue }) => (
                    <Form.Item
                      name="reason"
                      label={getFieldValue('approved') ? '复核意见（可选）' : '退回原因'}
                      rules={getFieldValue('approved') ? [] : [{ required: true, message: '退回必须填写原因' }]}
                    >
                      <Input.TextArea rows={3} />
                    </Form.Item>
                  )}
                </Form.Item>
              </>
            )}
          </Form>
        )}
      </Modal>

      <Drawer title="隐患详情" width={560} open={Boolean(detail)} onClose={() => setDetail(undefined)}>
        {detail && (
          <Space direction="vertical" size={16} className="full">
            <Space>
              <RiskLevelTag level={detail.level} />
              <StatusBadge status={detail.status} />
              {detail.overdue && <Tag color="red">已超期</Tag>}
              {detail.escalatedIncidentId && <Tag color="purple">已升级 · 事件 #{detail.escalatedIncidentId}</Tag>}
            </Space>
            <Descriptions column={1} bordered size="small">
              <Descriptions.Item label="检查项">{detail.itemName}</Descriptions.Item>
              <Descriptions.Item label="来源检查">{detail.inspectionName}</Descriptions.Item>
              <Descriptions.Item label="整改人">
                {detail.assigneeId ? assigneeOptions.find((item) => item.value === detail.assigneeId)?.label ?? `人员 #${detail.assigneeId}` : '未指派'}
              </Descriptions.Item>
              <Descriptions.Item label="整改期限">{detail.deadline}（{detail.deadlineDays} 个自然日）</Descriptions.Item>
              {detail.rectifyNote && <Descriptions.Item label="整改说明">{detail.rectifyNote}</Descriptions.Item>}
              {detail.reviewNote && <Descriptions.Item label="复核/退回原因">{detail.reviewNote}</Descriptions.Item>}
              {detail.escalatedIncidentId && (
                <Descriptions.Item label="升级事件">安全事件 #{detail.escalatedIncidentId}</Descriptions.Item>
              )}
            </Descriptions>
            <Typography.Title level={5}>时间线</Typography.Title>
            <Timeline
              items={(detail.timeline ?? []).map((item) => ({
                children: `${dayjs(item.at).format('MM-DD HH:mm')} ${item.label}${item.note ? `：${item.note}` : ''}`,
              }))}
            />
          </Space>
        )}
      </Drawer>
    </Space>
  );
}
