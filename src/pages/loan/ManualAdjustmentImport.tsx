import { useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Col,
  Input,
  Modal,
  Row,
  Segmented,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
  Upload,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  CheckCircleFilled,
  DownloadOutlined,
  EyeOutlined,
  FileExcelOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import { importManualAdjustments } from '../../services/loanApi';
import { parseRows, parseSheet, type ParsedSheet } from './manualAdjustmentSheet';
import { readXlsx } from './xlsxReader';

const { Text } = Typography;

type Status = 'new' | 'update' | 'unchanged' | 'skipped';

type PreviewRow = {
  branchCode: string;
  branchName: string | null;
  dataName: string;
  label: string;
  amount: number;
  currentAmount: number | null;
  status: Status;
  reason: string | null;
};

type Preview = {
  adjDate: string;
  ftbDate: string | null;
  summary: Record<Status, number>;
  totals: Array<{ dataName: string; label: string; branches: number; amount: number }>;
  ignoredGls: Array<{ mainCode: string; reason: string }>;
  rows: PreviewRow[];
};

type Source = { name: string; parsed: ParsedSheet } | null;

const STATUS: Record<Status, { label: string; color: string }> = {
  new: { label: 'New', color: 'green' },
  update: { label: 'Update', color: 'blue' },
  unchanged: { label: 'Unchanged', color: 'default' },
  skipped: { label: 'Skipped', color: 'orange' },
};

const TYPES = [
  { dataName: 'LLP_EXPENSE', label: 'Loan Loss Provision', color: 'volcano' },
  { dataName: 'DERECOG_AIR_INCOME', label: 'Derecognized AIR Income', color: 'green' },
];

const num = (v: number | null | undefined) =>
  v == null ? '-' : Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (v: number | null | undefined) => (v == null ? '-' : `Rs. ${num(v)}`);
const crore = (v: number) => `${(v / 1e7).toLocaleString('en-IN', { maximumFractionDigits: 2 })} Cr`;

const csvCell = (v: string | number) => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

type Props = {
  open: boolean;
  onClose: () => void;
  onImported: () => void;
};

export default function ManualAdjustmentImport({ open, onClose, onImported }: Props) {
  const [adjDate, setAdjDate] = useState('');
  const [remarks, setRemarks] = useState('');
  const [file, setFile] = useState<Source>(null);
  const [reading, setReading] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [view, setView] = useState<'sheet' | 'list'>('sheet');
  const [filter, setFilter] = useState<'all' | Status>('all');
  const [busy, setBusy] = useState<'preview' | 'import' | null>(null);

  const pasted = useMemo(() => (text.trim() ? parseSheet(text) : null), [text]);
  // The pasted text wins when there is some; otherwise the chosen file
  const source: Source = pasted ? { name: 'Pasted cells', parsed: pasted } : file;

  const reset = () => {
    setAdjDate('');
    setRemarks('');
    setFile(null);
    setText('');
    setPasteOpen(false);
    setPreview(null);
    setView('sheet');
    setFilter('all');
  };

  const close = () => {
    if (busy) return;
    reset();
    onClose();
  };

  const readFile = async (f: File) => {
    setPreview(null);
    setText('');
    if (/\.xls$/i.test(f.name)) {
      setFile({ name: f.name, parsed: { cells: [], gls: [], branchCount: 0, error: 'Old .xls format: open it in Excel and save as .xlsx (Excel Workbook).' } });
      return;
    }
    setReading(true);
    try {
      const buffer = await f.arrayBuffer();
      const head = new Uint8Array(buffer.slice(0, 4));
      if (head[0] === 0x50 && head[1] === 0x4b) {
        // .xlsx: use the first worksheet that has the GL × branch layout
        const sheets = await readXlsx(buffer);
        const results = sheets.map((s) => ({ s, parsed: parseRows(s.rows) }));
        const hit = results.find((r) => !r.parsed.error && r.parsed.cells.length) || results[0];
        setFile(
          hit
            ? { name: `${f.name} · ${hit.s.name}`, parsed: hit.parsed }
            : { name: f.name, parsed: { cells: [], gls: [], branchCount: 0, error: 'The workbook has no sheets.' } },
        );
      } else {
        // CSV / text; Excel's "Unicode Text" is UTF-16
        const utf16 = (head[0] === 0xff && head[1] === 0xfe) || head[1] === 0x00;
        const decoded = new TextDecoder(utf16 ? 'utf-16le' : 'utf-8').decode(buffer);
        setFile({ name: f.name, parsed: parseSheet(decoded) });
      }
    } catch {
      setFile({ name: f.name, parsed: { cells: [], gls: [], branchCount: 0, error: 'Could not read this file. Use the .xlsx from Excel, or a CSV.' } });
    } finally {
      setReading(false);
    }
  };

  const send = async (dryRun: boolean) => {
    if (!adjDate) {
      message.error('Choose the as-of date of the sheet');
      return;
    }
    if (!source) {
      message.error('Choose the Excel file (or paste the cells)');
      return;
    }
    if (source.parsed.error || !source.parsed.cells.length) {
      message.error(source.parsed.error || 'The sheet has no amounts');
      return;
    }
    setBusy(dryRun ? 'preview' : 'import');
    try {
      const result: Preview = await importManualAdjustments({
        adjDate,
        cells: source.parsed.cells,
        dryRun,
        remarks: remarks.trim() || undefined,
      });
      if (dryRun) {
        setPreview(result);
        setFilter('all');
      } else {
        message.success(`Imported: ${result.summary.new} new, ${result.summary.update} updated (as of ${result.adjDate})`);
        reset();
        onImported();
      }
    } catch (error: any) {
      const msg = error?.response?.data?.message;
      message.error(Array.isArray(msg) ? msg[0] : msg || 'Unable to read the sheet');
    } finally {
      setBusy(null);
    }
  };

  // ── Sheet view: same shape as the bank's Excel (type rows × branch columns) ──
  const branches = useMemo(() => {
    const m = new Map<string, string | null>();
    (preview?.rows || []).forEach((r) => {
      if (!m.has(r.branchCode) || (!m.get(r.branchCode) && r.branchName)) m.set(r.branchCode, r.branchName);
    });
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [preview]);

  const sheetRows = useMemo(
    () =>
      TYPES.map((t) => {
        const cells = new Map<string, PreviewRow>();
        (preview?.rows || []).filter((r) => r.dataName === t.dataName).forEach((r) => cells.set(r.branchCode, r));
        const total = [...cells.values()].filter((r) => r.status !== 'skipped').reduce((s, r) => s + r.amount, 0);
        return { ...t, cells, total };
      }),
    [preview],
  );

  const sheetCell = (r: PreviewRow | undefined) => {
    if (!r) return <Text type="secondary">-</Text>;
    if (r.status === 'skipped') {
      if (r.reason === 'Zero') return <Text type="secondary">-</Text>;
      return (
        <Tooltip title={`Not imported: ${r.reason}`}>
          <Text type="secondary" delete>
            {num(r.amount)}
          </Text>
        </Tooltip>
      );
    }
    if (r.status === 'update') {
      return (
        <Tooltip title={`Will update — saved now ${money(r.currentAmount)}`}>
          <Text style={{ color: '#1677ff', fontWeight: 600 }}>{num(r.amount)}</Text>
        </Tooltip>
      );
    }
    if (r.status === 'unchanged') return <Text type="secondary">{num(r.amount)}</Text>;
    return <Text>{num(r.amount)}</Text>;
  };

  const sheetColumns: ColumnsType<(typeof sheetRows)[number]> = [
    {
      title: 'Type',
      key: 'type',
      fixed: 'left',
      width: 200,
      render: (_v, r) => <Tag color={r.color}>{r.label}</Tag>,
    },
    {
      title: 'Total',
      key: 'total',
      fixed: 'left',
      width: 150,
      align: 'right',
      render: (_v, r) => <Text strong>{num(r.total)}</Text>,
    },
    ...branches.map(([code, name]) => ({
      title: (
        <Tooltip title={name || code}>
          <span>{code}</span>
        </Tooltip>
      ),
      key: code,
      width: 128,
      align: 'right' as const,
      render: (_v: unknown, r: (typeof sheetRows)[number]) => sheetCell(r.cells.get(code)),
    })),
  ];

  // ── List view ──
  const listRows = preview
    ? preview.rows
        .filter((r) => filter === 'all' || r.status === filter)
        .sort((x, y) => Number(x.reason === 'Zero') - Number(y.reason === 'Zero'))
    : [];

  const listColumns: ColumnsType<PreviewRow> = [
    {
      title: 'Branch',
      key: 'branch',
      width: 230,
      render: (_v, r) => (
        <span>
          <Text code>{r.branchCode}</Text> {r.branchName || ''}
        </span>
      ),
    },
    {
      title: 'Type',
      dataIndex: 'label',
      key: 'label',
      width: 190,
      render: (v: string, r) => <Tag color={r.dataName === 'LLP_EXPENSE' ? 'volcano' : 'green'}>{v}</Tag>,
    },
    {
      title: 'Amount (YTD)',
      dataIndex: 'amount',
      key: 'amount',
      width: 170,
      align: 'right',
      render: (v: number, r) =>
        r.status === 'skipped' ? <Text type="secondary">{money(v)}</Text> : <Text strong>{money(v)}</Text>,
    },
    {
      title: 'Saved now',
      dataIndex: 'currentAmount',
      key: 'currentAmount',
      width: 160,
      align: 'right',
      render: (v: number | null) => <Text type="secondary">{money(v)}</Text>,
    },
    {
      title: 'Status',
      key: 'status',
      width: 260,
      render: (_v, r) => (
        <Space size={4} wrap>
          <Tag color={STATUS[r.status].color}>{STATUS[r.status].label}</Tag>
          {r.reason ? (
            <Text type="secondary" style={{ fontSize: 12 }}>
              {r.reason}
            </Text>
          ) : null}
        </Space>
      ),
    },
  ];

  // Same layout as the bank's sheet, opens in Excel
  const downloadPreview = () => {
    if (!preview) return;
    const codes = branches.map(([c]) => c);
    const lines: Array<Array<string | number>> = [
      ['Type', 'Total', ...codes.map((c) => `="${c}"`)],
      ['Branch name', '', ...branches.map(([, n]) => n || '')],
    ];
    sheetRows.forEach((r) =>
      lines.push([
        `${r.label} (to save)`,
        Math.round(r.total * 100) / 100,
        ...codes.map((c) => {
          const cell = r.cells.get(c);
          return cell && cell.status !== 'skipped' ? cell.amount : '';
        }),
      ]),
    );
    sheetRows.forEach((r) =>
      lines.push([
        `${r.label} (status)`,
        '',
        ...codes.map((c) => {
          const cell = r.cells.get(c);
          if (!cell) return '';
          return cell.reason ? `${STATUS[cell.status].label}: ${cell.reason}` : STATUS[cell.status].label;
        }),
      ]),
    );
    const csv = '﻿' + lines.map((l) => l.map(csvCell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `Manual_Adjustment_Preview_${preview.adjDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const toSave = preview ? preview.summary.new + preview.summary.update : 0;
  const parsed = source?.parsed;

  return (
    <Modal
      title="Import manual adjustments from the bank's Excel"
      open={open}
      onCancel={close}
      width={1180}
      maskClosable={!busy}
      destroyOnClose
      footer={[
        <Button key="cancel" onClick={close} disabled={!!busy}>
          Cancel
        </Button>,
        <Button
          key="preview"
          icon={<EyeOutlined />}
          loading={busy === 'preview'}
          disabled={busy === 'import' || reading}
          onClick={() => void send(true)}
        >
          Preview
        </Button>,
        <Button
          key="import"
          type="primary"
          icon={<UploadOutlined />}
          loading={busy === 'import'}
          disabled={!preview || !toSave || busy === 'preview'}
          onClick={() => void send(false)}
        >
          {preview && toSave ? `Import ${toSave} entr${toSave === 1 ? 'y' : 'ies'}` : 'Import'}
        </Button>,
      ]}
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="Upload the Excel exactly as Finance sends it — nothing to map"
        description={
          <>
            The <b>Exp. Loan Loss Provision</b> row becomes Loan Loss Provision and the <b>Int Sus of Derecognized
            Loans</b> row becomes Derecognized AIR Income, one entry per branch. The other two rows (Provision for Loan
            Loss, AIR of Derecognized Loans) are the balance-sheet side and are left out. Branches whose figure is
            already in the trial balance (e.g. 999) are skipped.
          </>
        }
      />

      <Row gutter={16}>
        <Col xs={24} md={8}>
          <div style={{ marginBottom: 6 }}>
            <Text strong>1. As-of date of the sheet</Text>
          </div>
          <Input
            type="date"
            value={adjDate}
            onChange={(e) => {
              setAdjDate(e.target.value);
              setPreview(null);
            }}
          />
          <Text type="secondary" style={{ fontSize: 12 }}>
            Amounts are year-to-date as of this date.
          </Text>
        </Col>
        <Col xs={24} md={16}>
          <div style={{ marginBottom: 6 }}>
            <Text strong>Remarks</Text> <Text type="secondary">(optional)</Text>
          </div>
          <Input
            value={remarks}
            maxLength={500}
            placeholder="e.g. Q1 provision sheet from Finance"
            onChange={(e) => setRemarks(e.target.value)}
          />
        </Col>
      </Row>

      <div style={{ margin: '16px 0 6px' }}>
        <Text strong>2. Excel file</Text>
      </div>
      <Upload.Dragger
        accept=".xlsx,.xls,.csv,.tsv,.txt"
        showUploadList={false}
        multiple={false}
        beforeUpload={(f) => {
          void readFile(f);
          return false;
        }}
        style={{ padding: '4px 0' }}
      >
        <p className="ant-upload-drag-icon" style={{ marginBottom: 6 }}>
          <FileExcelOutlined style={{ color: '#16a34a', fontSize: 34 }} />
        </p>
        <p className="ant-upload-text" style={{ fontSize: 14 }}>
          {reading ? 'Reading…' : 'Click or drop the Excel file here (.xlsx — CSV also works)'}
        </p>
      </Upload.Dragger>

      <div style={{ marginTop: 8, minHeight: 22 }}>
        {source && parsed ? (
          parsed.error ? (
            <Alert type="error" showIcon message={`${source.name}: ${parsed.error}`} />
          ) : (
            <Text>
              <CheckCircleFilled style={{ color: '#16a34a', marginRight: 6 }} />
              <b>{source.name}</b> — {parsed.gls.length} GL rows × {parsed.branchCount} branches (
              {parsed.gls.map((g) => g.name || g.mainCode).join(', ')})
            </Text>
          )
        ) : null}
      </div>

      <Button type="link" size="small" style={{ padding: 0 }} onClick={() => setPasteOpen((v) => !v)}>
        {pasteOpen ? 'Hide paste box' : 'Or paste the cells copied from Excel'}
      </Button>
      {pasteOpen ? (
        <Input.TextArea
          value={text}
          rows={4}
          spellCheck={false}
          style={{ fontFamily: 'monospace', fontSize: 12, whiteSpace: 'pre', overflowX: 'auto', marginTop: 6 }}
          placeholder={'Select the whole table in Excel (with the MainCode / Name / 001 002 … header row), copy, and paste here'}
          onChange={(e) => {
            setText(e.target.value);
            setPreview(null);
          }}
        />
      ) : null}

      {preview ? (
        <div style={{ marginTop: 16 }}>
          <Space wrap style={{ marginBottom: 10 }}>
            {preview.totals.map((t) => (
              <Tag
                key={t.dataName}
                color={t.dataName === 'LLP_EXPENSE' ? 'volcano' : 'green'}
                style={{ padding: '4px 10px' }}
              >
                {t.label}: <b>{crore(t.amount)}</b> · {t.branches} branches
              </Tag>
            ))}
            <Text type="secondary" style={{ fontSize: 12 }}>
              {preview.summary.new} new · {preview.summary.update} update · {preview.summary.unchanged} unchanged ·{' '}
              {preview.summary.skipped} skipped
              {preview.ftbDate ? ` · checked against the trial balance of ${preview.ftbDate}` : ''}
            </Text>
          </Space>

          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 10 }}>
            <Space wrap>
              <Segmented
                value={view}
                onChange={(v) => setView(v as 'sheet' | 'list')}
                options={[
                  { value: 'sheet', label: 'Sheet view' },
                  { value: 'list', label: 'List view' },
                ]}
              />
              {view === 'list' ? (
                <Segmented
                  value={filter}
                  onChange={(v) => setFilter(v as typeof filter)}
                  options={[
                    { value: 'all', label: `All ${preview.rows.length}` },
                    { value: 'new', label: `New ${preview.summary.new}` },
                    { value: 'update', label: `Update ${preview.summary.update}` },
                    { value: 'unchanged', label: `Unchanged ${preview.summary.unchanged}` },
                    { value: 'skipped', label: `Skipped ${preview.summary.skipped}` },
                  ]}
                />
              ) : (
                <Text type="secondary" style={{ fontSize: 12 }}>
                  <Text delete type="secondary">
                    1,234.00
                  </Text>{' '}
                  = not imported (hover for why) · <span style={{ color: '#1677ff', fontWeight: 600 }}>blue</span> =
                  changes a saved entry
                </Text>
              )}
            </Space>
            <Button icon={<DownloadOutlined />} onClick={downloadPreview}>
              Download preview (Excel)
            </Button>
          </div>

          {view === 'sheet' ? (
            <Table
              size="small"
              className="pro-table"
              bordered
              columns={sheetColumns}
              dataSource={sheetRows}
              rowKey="dataName"
              pagination={false}
              scroll={{ x: 350 + branches.length * 128 }}
            />
          ) : (
            <Table
              size="small"
              className="pro-table"
              columns={listColumns}
              dataSource={listRows}
              rowKey={(r) => `${r.branchCode}|${r.dataName}`}
              pagination={{ pageSize: 10, showSizeChanger: false }}
              scroll={{ x: 1000 }}
            />
          )}
          {preview.ignoredGls.length ? (
            <div style={{ marginTop: 8 }}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                Left out: {preview.ignoredGls.map((g) => `${g.mainCode} (${g.reason})`).join('; ')}
              </Text>
            </div>
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
}
