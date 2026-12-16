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

type Status = 'new' | 'update' | 'unchanged' | 'skipped' | 'removed';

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
  replacing: { fiscalYearAfter: string; fiscalYearUntil: string; entries: number; dates: string[] };
  saved: number;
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
  removed: { label: 'Removed', color: 'red' },
};

const TYPES = [
  { dataName: 'LLP_EXPENSE', label: 'Loan Loss Provision', color: 'volcano' },
  { dataName: 'DERECOG_AIR_INCOME', label: 'Derecognized AIR Income', color: 'green' },
];
const TYPE_OF = Object.fromEntries(TYPES.map((t) => [t.dataName, t]));

// The sheet's GLs (same mapping as the server): P&L legs are saved, balance-sheet legs only shown
// `auto`: not stored, but Financial Analysis posts the same amount itself from the saved entry
const GL_ROLE: Record<string, { dataName: string; saved: boolean; auto?: boolean }> = {
  '9483012000001': { dataName: 'LLP_EXPENSE', saved: true }, // EXP. LOAN LOSS PROVISION
  '9375010600001': { dataName: 'LLP_EXPENSE', saved: true }, // loan loss provision write-back
  '9268010100001': { dataName: 'LLP_EXPENSE', saved: false, auto: true }, // PROVISION FOR LOAN LOSS
  '9269011000500': { dataName: 'DERECOG_AIR_INCOME', saved: true }, // INT SUS OF DERECOGNIZED LOANS
  '9160011000500': { dataName: 'DERECOG_AIR_INCOME', saved: false, auto: true }, // AIR OF DERECOGNIZED LOANS
};

type GlRow = {
  mainCode: string;
  name: string;
  role: { dataName: string; saved: boolean } | null;
  values: Map<string, number>;
  total: number;
};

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
  // The sheet the preview was made from (the GL rows shown in the sheet view)
  const [previewSheet, setPreviewSheet] = useState<ParsedSheet | null>(null);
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
        setPreviewSheet(source.parsed);
        setFilter('all');
      } else {
        message.success(
          `Imported ${result.saved} entries as of ${result.adjDate}` +
            (result.replacing.entries ? ` — replaced the ${result.replacing.entries} saved before` : ''),
        );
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

  // ── Sheet view: the sheet's own GL rows (exact names and signs) × branch columns ──
  const glRows = useMemo<GlRow[]>(() => {
    if (!previewSheet) return [];
    return previewSheet.gls.map((g) => {
      const values = new Map<string, number>();
      previewSheet.cells
        .filter((c) => c.mainCode === g.mainCode)
        .forEach((c) => values.set(c.branchCode, (values.get(c.branchCode) ?? 0) + c.value));
      const total = [...values.values()].reduce((sum, v) => sum + v, 0);
      return { mainCode: g.mainCode, name: g.name, role: GL_ROLE[g.mainCode] ?? null, values, total };
    });
  }, [previewSheet]);

  // Preview rows by branch and type (what is saved)
  const savedCells = useMemo(() => {
    const m = new Map<string, PreviewRow>();
    (preview?.rows || []).forEach((r) => m.set(`${r.branchCode}|${r.dataName}`, r));
    return m;
  }, [preview]);

  // Branch columns in the sheet's order, then any saved branch the sheet no longer has
  const branches = useMemo(() => {
    const names = new Map<string, string | null>();
    (preview?.rows || []).forEach((r) => {
      if (!names.get(r.branchCode)) names.set(r.branchCode, r.branchName);
    });
    const codes: string[] = [];
    const seen = new Set<string>();
    (previewSheet?.cells || []).forEach((c) => {
      if (!seen.has(c.branchCode)) {
        seen.add(c.branchCode);
        codes.push(c.branchCode);
      }
    });
    [...names.keys()].sort().forEach((c) => {
      if (!seen.has(c)) {
        seen.add(c);
        codes.push(c);
      }
    });
    return codes.map((c) => [c, names.get(c) ?? null] as [string, string | null]);
  }, [preview, previewSheet]);

  const sheetCell = (g: GlRow, code: string) => {
    const value = g.values.get(code);
    const r = g.role ? savedCells.get(`${code}|${g.role.dataName}`) : undefined;
    // Balance-sheet leg / unknown GL: shown as in the sheet, not saved
    if (!g.role || !g.role.saved) {
      if (value === undefined) return <Text type="secondary">-</Text>;
      return (
        <Tooltip
          title={
            g.role?.auto
              ? g.role.dataName === 'LLP_EXPENSE'
                ? 'Balance-sheet side of the same journal: not stored separately. The balance sheet shows this same amount automatically, from the saved Loan Loss Provision, under Less: Impairment Allowances.'
                : 'Balance-sheet side of the same journal: not stored and not shown separately. Financial Analysis deducts the saved Derecognized AIR Income from interest income and shows the balance-sheet side only as Less: Interest Suspense of Derecognized Loans, for the same amount, under Loans and Advances to Customers.'
              : 'Balance-sheet side of the same journal: shown for reference, not saved'
          }
        >
          <Text type="secondary">{num(value)}</Text>
        </Tooltip>
      );
    }
    if (value === undefined) {
      if (r?.status === 'removed') {
        return (
          <Tooltip title={`Removed: not in the new sheet (saved now ${money(r.currentAmount)})`}>
            <Text type="danger" delete>
              {num(r.currentAmount)}
            </Text>
          </Tooltip>
        );
      }
      return <Text type="secondary">-</Text>;
    }
    const label = TYPE_OF[g.role.dataName]?.label ?? g.role.dataName;
    if (!r || r.status === 'skipped') {
      return (
        <Tooltip title={`Not imported: ${r?.reason || 'branch not in the preview'}`}>
          <Text type="secondary" delete>
            {num(value)}
          </Text>
        </Tooltip>
      );
    }
    if (r.status === 'update') {
      return (
        <Tooltip title={`Saved as ${label} ${money(r.amount)} — saved now ${money(r.currentAmount)}`}>
          <Text style={{ color: '#1677ff', fontWeight: 600 }}>{num(value)}</Text>
        </Tooltip>
      );
    }
    return (
      <Tooltip title={`Saved as ${label} ${money(r.amount)}${r.status === 'unchanged' ? ' (unchanged)' : ''}`}>
        <Text type={r.status === 'unchanged' ? 'secondary' : undefined}>{num(value)}</Text>
      </Tooltip>
    );
  };

  const sheetColumns: ColumnsType<GlRow> = [
    {
      title: 'GL (as in the sheet)',
      key: 'gl',
      fixed: 'left',
      width: 270,
      render: (_v, g) => (
        <div style={{ lineHeight: 1.3 }}>
          <Text strong>{g.name || g.mainCode}</Text>
          <br />
          <Text type="secondary" style={{ fontSize: 12 }}>
            {g.mainCode}
          </Text>
        </div>
      ),
    },
    {
      title: 'Imported as',
      key: 'role',
      fixed: 'left',
      width: 190,
      render: (_v, g) =>
        g.role?.saved ? (
          <Tag color={TYPE_OF[g.role.dataName]?.color}>{TYPE_OF[g.role.dataName]?.label}</Tag>
        ) : (
          <Text type="secondary" style={{ fontSize: 12 }}>
            {g.role?.auto
              ? 'Balance-sheet side — added automatically'
              : g.role
                ? 'Balance-sheet side — not saved'
                : 'Not used'}
          </Text>
        ),
    },
    {
      title: 'Total',
      key: 'total',
      fixed: 'left',
      width: 150,
      align: 'right',
      render: (_v, g) => <Text strong={!!g.role?.saved}>{num(g.total)}</Text>,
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
      render: (_v: unknown, g: GlRow) => sheetCell(g, code),
    })),
  ];

  // ── List view ──
  const listRows = preview
    ? preview.rows.filter((r) => filter === 'all' || r.status === filter)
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
        r.status === 'skipped' || r.status === 'removed' ? (
          <Text type="secondary">{money(v)}</Text>
        ) : (
          <Text strong>{money(v)}</Text>
        ),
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
      ['MainCode', 'Name', 'Imported as', 'Total', ...codes.map((c) => `="${c}"`)],
      ['', 'Branch name', '', '', ...branches.map(([, n]) => n || '')],
    ];
    // The sheet's GL rows, as uploaded
    glRows.forEach((g) =>
      lines.push([
        `="${g.mainCode}"`,
        g.name,
        g.role?.saved
          ? TYPE_OF[g.role.dataName]?.label ?? ''
          : g.role?.auto
            ? 'Balance-sheet side (added automatically)'
            : g.role
              ? 'Balance-sheet side (not saved)'
              : 'Not used',
        Math.round(g.total * 100) / 100,
        ...codes.map((c) => g.values.get(c) ?? ''),
      ]),
    );
    // What is saved per type, and each branch's status
    TYPES.forEach((t) =>
      lines.push([
        '',
        `${t.label} (to save)`,
        '',
        preview.totals.find((x) => x.dataName === t.dataName)?.amount ?? '',
        ...codes.map((c) => {
          const cell = savedCells.get(`${c}|${t.dataName}`);
          return cell && cell.status !== 'skipped' && cell.status !== 'removed' ? cell.amount : '';
        }),
      ]),
    );
    TYPES.forEach((t) =>
      lines.push([
        '',
        `${t.label} (status)`,
        '',
        '',
        ...codes.map((c) => {
          const cell = savedCells.get(`${c}|${t.dataName}`);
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

  const toSave = preview ? preview.saved : 0;
  // Something to write: new / changed amounts, entries to remove, or entries of other dates to replace
  const changes = preview
    ? preview.summary.new +
      preview.summary.update +
      preview.summary.removed +
      preview.replacing.dates.filter((d) => d !== preview.adjDate).length
    : 0;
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
          disabled={!preview || !changes || busy === 'preview'}
          onClick={() => void send(false)}
        >
          {preview && changes
            ? preview.replacing.entries
              ? `Replace with ${toSave} entr${toSave === 1 ? 'y' : 'ies'}`
              : `Import ${toSave} entr${toSave === 1 ? 'y' : 'ies'}`
            : 'Import'}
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
            Loss, AIR of Derecognized Loans) are the balance-sheet side: the preview shows all four rows as in the
            sheet, but only the first two are saved. Financial Analysis books the Provision for Loan Loss side itself:
            each Loan Loss Provision it uses is also deducted, for the same amount, under Less: Impairment Allowances
            in Loans and Advances to Customers. Zero (-) figures are imported too. Loan Loss Provision figures
            already in the trial balance are skipped. Derecognized AIR is taken from the sheet in place of the
            trial balance for every branch, 999 included, where the sheet figure is not zero; where it is zero the
            branch keeps its trial-balance value. Financial Analysis deducts it from interest income (Less: Derecognized
            AIR Income) and deducts the same amount under Less: Interest Suspense of Derecognized Loans in Loans and
            Advances to Customers. Importing <b>replaces</b> every entry already saved
            for that fiscal year: only the newest sheet is kept.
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
          {preview.replacing.entries ? (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 10 }}
              message={
                <>
                  Importing deletes the <b>{preview.replacing.entries}</b> entries saved for this fiscal year (as of{' '}
                  {preview.replacing.dates.join(', ')}) and saves this sheet as of <b>{preview.adjDate}</b> instead.
                  {preview.summary.removed
                    ? ` ${preview.summary.removed} branch entr${preview.summary.removed === 1 ? 'y is' : 'ies are'} not in the new sheet and will be removed.`
                    : ''}
                </>
              }
            />
          ) : null}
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
              {preview.summary.removed ? ` · ${preview.summary.removed} removed` : ''}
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
                    ...(preview.summary.removed
                      ? [{ value: 'removed', label: `Removed ${preview.summary.removed}` }]
                      : []),
                  ]}
                />
              ) : (
                <Text type="secondary" style={{ fontSize: 12 }}>
                  <Text delete type="secondary">
                    1,234.00
                  </Text>{' '}
                  = not imported (hover for why) · <span style={{ color: '#1677ff', fontWeight: 600 }}>blue</span> =
                  changes a saved entry
                  {preview.summary.removed ? (
                    <>
                      {' '}
                      · <Text type="danger">red</Text> = saved entry removed
                    </>
                  ) : null}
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
              dataSource={glRows}
              rowKey="mainCode"
              pagination={false}
              scroll={{ x: 610 + branches.length * 128 }}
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
