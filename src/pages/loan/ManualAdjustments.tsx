import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { FileExcelOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import {
  createManualAdjustment,
  deleteManualAdjustment,
  getManualAdjustments,
  updateManualAdjustment,
} from '../../services/loanApi';
import { getBranches } from '../../services/hierarchyApi';
import ManualAdjustmentImport from './ManualAdjustmentImport';

const { Text } = Typography;

const TYPE_OPTIONS = [
  { value: 'LLP_EXPENSE', label: 'Loan Loss Provision', color: 'volcano' },
  { value: 'DERECOG_AIR_INCOME', label: 'Derecognized AIR Income', color: 'green' },
];
const typeLabel = (v: string) => TYPE_OPTIONS.find((t) => t.value === v)?.label ?? v;
const typeColor = (v: string) => TYPE_OPTIONS.find((t) => t.value === v)?.color ?? 'default';

const formatAmount = (v: number | null | undefined) =>
  v == null ? '-' : `Rs. ${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

// Lakh / crore digit grouping for the amount box (12,50,00,000), same as the table
const groupDigits = (raw: string | number | undefined) => {
  if (raw == null || raw === '') return '';
  const [intPart, dec] = String(raw).split('.');
  const sign = intPart.startsWith('-') ? '-' : '';
  const digits = intPart.replace('-', '');
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${sign}${rest ? `${rest},` : ''}${last3}${dec != null ? `.${dec}` : ''}`;
};

type AdjustmentRow = {
  id: number;
  adjDate: string;
  branchCode: string;
  branchName: string | null;
  dataName: string;
  amount: number;
  remarks: string | null;
  createdBy: string | null;
  createdOn: string | null;
  updatedBy: string | null;
  updatedOn: string | null;
};

type BranchOption = { branchCode: string; branchName: string };

export default function ManualAdjustments() {
  const [rows, setRows] = useState<AdjustmentRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<string | undefined>(undefined);
  const [branchFilter, setBranchFilter] = useState<string | undefined>(undefined);
  const [pagination, setPagination] = useState({ current: 1, pageSize: 20, total: 0 });
  const [branches, setBranches] = useState<BranchOption[]>([]);
  const [branchLoading, setBranchLoading] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AdjustmentRow | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [form] = Form.useForm();

  const fetchRows = async (
    params: { page?: number; pageSize?: number; dataName?: string | null; branchCode?: string | null } = {},
  ) => {
    setLoading(true);
    try {
      const dataName = params.dataName === undefined ? typeFilter : params.dataName || undefined;
      const branchCode = params.branchCode === undefined ? branchFilter : params.branchCode || undefined;
      const response = await getManualAdjustments({
        page: params.page || pagination.current,
        pageSize: params.pageSize || pagination.pageSize,
        dataName,
        branchCode,
      });
      setSetupError(null);
      setRows(Array.isArray(response?.items) ? response.items : []);
      setPagination({
        current: response?.pagination?.page || params.page || 1,
        pageSize: response?.pagination?.pageSize || params.pageSize || 20,
        total: response?.pagination?.total || 0,
      });
    } catch (error: any) {
      const text = error?.response?.data?.message;
      if (error?.response?.status === 503) setSetupError(text || 'Manual adjustments are not set up yet.');
      else message.error(text || 'Failed to load manual adjustments');
    } finally {
      setLoading(false);
    }
  };

  const fetchBranches = async () => {
    setBranchLoading(true);
    try {
      const data = await getBranches({});
      setBranches(
        (Array.isArray(data) ? data : [])
          .map((b: any) => ({
            branchCode: String(b?.branchCode || '').trim(),
            branchName: String(b?.branchName || '').trim(),
          }))
          .filter((b: BranchOption) => b.branchCode)
          .sort((a: BranchOption, b: BranchOption) => a.branchCode.localeCompare(b.branchCode)),
      );
    } catch {
      message.error('Failed to load branches');
    } finally {
      setBranchLoading(false);
    }
  };

  useEffect(() => {
    void fetchRows({ page: 1 });
    void fetchBranches();
  }, []);

  const branchOptions = useMemo(
    () =>
      branches.map((b) => ({
        value: b.branchCode,
        label: b.branchName ? `${b.branchCode} - ${b.branchName}` : b.branchCode,
      })),
    [branches],
  );

  const openCreate = () => {
    setEditing(null);
    form.resetFields();
    form.setFieldsValue({ dataName: typeFilter, branchCode: branchFilter });
    setModalOpen(true);
  };

  const openEdit = (row: AdjustmentRow) => {
    setEditing(row);
    form.setFieldsValue({
      dataName: row.dataName,
      branchCode: row.branchCode,
      adjDate: row.adjDate,
      amount: row.amount,
      remarks: row.remarks || undefined,
    });
    setModalOpen(true);
  };

  const closeModal = () => {
    setModalOpen(false);
    setEditing(null);
    form.resetFields();
  };

  const handleSave = async () => {
    try {
      const values = await form.validateFields();
      setSaving(true);
      const payload = {
        dataName: values.dataName,
        branchCode: values.branchCode,
        adjDate: values.adjDate,
        amount: Number(values.amount),
        remarks: values.remarks?.trim() || undefined,
      };
      if (editing) {
        await updateManualAdjustment(editing.id, payload);
        message.success('Manual adjustment updated');
      } else {
        await createManualAdjustment(payload);
        message.success('Manual adjustment saved');
      }
      closeModal();
      await fetchRows({ page: editing ? pagination.current : 1 });
    } catch (error: any) {
      if (error?.errorFields) return;
      message.error(error?.response?.data?.message || 'Unable to save manual adjustment');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (row: AdjustmentRow) => {
    try {
      await deleteManualAdjustment(row.id);
      message.success('Manual adjustment deleted');
      await fetchRows({ page: pagination.current });
    } catch (error: any) {
      message.error(error?.response?.data?.message || 'Failed to delete manual adjustment');
    }
  };

  const columns: ColumnsType<AdjustmentRow> = [
    { title: 'As-of Date', dataIndex: 'adjDate', key: 'adjDate', width: 130 },
    {
      title: 'Branch',
      key: 'branch',
      width: 240,
      render: (_v, row) => (
        <span>
          <Text code>{row.branchCode}</Text> {row.branchName || ''}
        </span>
      ),
    },
    {
      title: 'Type',
      dataIndex: 'dataName',
      key: 'dataName',
      width: 210,
      render: (v: string) => <Tag color={typeColor(v)}>{typeLabel(v)}</Tag>,
    },
    {
      title: 'Amount (YTD)',
      dataIndex: 'amount',
      key: 'amount',
      width: 190,
      align: 'right',
      render: (v: number) => <Text strong>{formatAmount(v)}</Text>,
    },
    {
      title: 'Remarks',
      dataIndex: 'remarks',
      key: 'remarks',
      width: 240,
      render: (v: string | null) => <Text type="secondary">{v || '-'}</Text>,
    },
    {
      title: 'Entered By',
      key: 'by',
      width: 220,
      render: (_v, row) => {
        const by = row.updatedBy || row.createdBy;
        const on = row.updatedOn || row.createdOn;
        return (
          <Text type="secondary">
            {by || '-'}
            {on ? ` · ${new Date(on).toLocaleDateString()}` : ''}
          </Text>
        );
      },
    },
    {
      title: 'Actions',
      key: 'actions',
      width: 160,
      render: (_v, row) => (
        <Space>
          <Button size="small" onClick={() => openEdit(row)}>Edit</Button>
          <Popconfirm title="Delete this manual adjustment?" onConfirm={() => void handleDelete(row)}>
            <Button size="small" danger>Delete</Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="Used by Financial Analysis when the trial balance (FTB mapping) has no figure"
        description={
          <>
            Enter the <b>year-to-date</b> amount as of the date. Each column of the statements uses the latest
            entry on or before its date in the same fiscal year. Loan Loss Provision is used only where the FTB has
            none for that date; its balance-sheet side (Provision for Loan Loss) is added automatically as the same
            amount under Less: Impairment Allowances in Loans and Advances to Customers, so the balance sheet still
            balances. Derecognized AIR Income replaces the branch&apos;s trial-balance figure only when the
            entry is not zero; a zero entry keeps the trial-balance value, so nothing is counted twice. It is deducted
            from interest income (Less: Derecognized AIR Income), with the same amount under Less: Interest Suspense of
            Derecognized Loans in Loans and Advances to Customers. Both show as &quot;(manual entry)&quot; rows.
          </>
        }
      />

      {setupError ? <Alert type="warning" showIcon style={{ marginBottom: 16 }} message={setupError} /> : null}

      <Space style={{ marginBottom: 16 }} wrap>
        <Select
          allowClear
          placeholder="Filter by type"
          style={{ width: 220 }}
          value={typeFilter}
          options={TYPE_OPTIONS.map(({ value, label }) => ({ value, label }))}
          onChange={(value) => {
            setTypeFilter(value);
            void fetchRows({ page: 1, dataName: value ?? null });
          }}
        />
        <Select
          allowClear
          showSearch
          loading={branchLoading}
          placeholder="Filter by branch"
          style={{ width: 260 }}
          value={branchFilter}
          options={branchOptions}
          optionFilterProp="label"
          onChange={(value) => {
            setBranchFilter(value);
            void fetchRows({ page: 1, branchCode: value ?? null });
          }}
        />
        <Button type="primary" icon={<PlusOutlined />} onClick={openCreate} disabled={!!setupError}>
          Add Manual Entry
        </Button>
        <Button icon={<FileExcelOutlined />} onClick={() => setImportOpen(true)} disabled={!!setupError}>
          Import Sheet
        </Button>
        <Button icon={<ReloadOutlined />} onClick={() => void fetchRows({ page: 1 })}>
          Refresh
        </Button>
      </Space>

      <Table
        className="pro-table"
        columns={columns}
        dataSource={rows}
        rowKey="id"
        loading={loading}
        pagination={{
          current: pagination.current,
          pageSize: pagination.pageSize,
          total: pagination.total,
          showSizeChanger: true,
          pageSizeOptions: ['20', '50', '100'],
        }}
        onChange={(next) =>
          void fetchRows({ page: next.current || 1, pageSize: next.pageSize || pagination.pageSize })
        }
        scroll={{ x: 1300 }}
      />

      <ManualAdjustmentImport
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => {
          setImportOpen(false);
          void fetchRows({ page: 1 });
        }}
      />

      <Modal
        title={editing ? 'Edit Manual Adjustment' : 'Add Manual Adjustment'}
        open={modalOpen}
        onCancel={closeModal}
        onOk={() => void handleSave()}
        okText={editing ? 'Update' : 'Save'}
        confirmLoading={saving}
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Form.Item name="dataName" label="Type" rules={[{ required: true, message: 'Please select a type' }]}>
            <Select options={TYPE_OPTIONS.map(({ value, label }) => ({ value, label }))} placeholder="Select type" />
          </Form.Item>
          <Form.Item name="branchCode" label="Branch" rules={[{ required: true, message: 'Please select a branch' }]}>
            <Select
              showSearch
              loading={branchLoading}
              options={branchOptions}
              optionFilterProp="label"
              placeholder="Select branch"
            />
          </Form.Item>
          <Form.Item
            name="adjDate"
            label="As-of Date"
            rules={[{ required: true, message: 'Please choose the date' }]}
          >
            <Input type="date" />
          </Form.Item>
          <Form.Item
            name="amount"
            label="Year-to-date Amount (Rs.)"
            extra="Cumulative since the start of the fiscal year. Use a negative amount for a net provision write-back."
            rules={[{ required: true, message: 'Please enter the amount' }]}
          >
            <InputNumber
              style={{ width: '100%' }}
              precision={2}
              formatter={(v) => groupDigits(v)}
              parser={(v) => (v ? v.replace(/,/g, '') : '') as unknown as number}
              placeholder="e.g. 12,50,00,000"
            />
          </Form.Item>
          <Form.Item name="remarks" label="Remarks">
            <Input.TextArea rows={2} maxLength={500} showCount placeholder="Source / reference (optional)" />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
