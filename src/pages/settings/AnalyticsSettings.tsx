import { Alert, Button, Card, Col, Form, InputNumber, Radio, Row, Space, Typography, message } from 'antd';
import { LineChartOutlined, SaveOutlined } from '@ant-design/icons';
import { useEffect, useState } from 'react';
import { settingsApi } from '../../services/settingsApi';
import type { AnalyticsSettings, NplProjectionReference } from '../../services/settingsApi';

const { Text } = Typography;

type FormValues = { nplProjectionReference: NplProjectionReference; nplProjectionDays?: number };

// Admin → Settings → Analytics: reference date of the Executive Dashboard
// "NPL by region — now vs next quarter" projection.
export default function AnalyticsSettingsCard() {
  const [form] = Form.useForm<FormValues>();
  const [settings, setSettings] = useState<AnalyticsSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const reference = Form.useWatch('nplProjectionReference', form);

  const apply = (s: AnalyticsSettings | null) => {
    setSettings(s);
    const p = s?.nplProjection ?? { reference: 'QUARTER_END' as const, days: 90 };
    form.setFieldsValue({ nplProjectionReference: p.reference, nplProjectionDays: p.days });
  };

  useEffect(() => {
    settingsApi
      .getAnalytics()
      .then(apply)
      .catch(() => apply(null))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSave = async () => {
    try {
      const values = await form.validateFields();
      setSaving(true);
      const saved = await settingsApi.saveAnalytics({
        nplProjectionReference: values.nplProjectionReference,
        nplProjectionDays: values.nplProjectionDays ?? settings?.nplProjection.days ?? 90,
      });
      apply(saved);
      message.success('Analytics settings saved');
    } catch (error: any) {
      if (error?.errorFields) return; // validation message is shown on the field
      message.error(error?.response?.data?.message || 'Unable to save analytics settings');
    } finally {
      setSaving(false);
    }
  };

  const unavailable = settings !== null && !settings.available;

  return (
    <Card className="pro-card-gradient" loading={loading} title={<Space size={8}><LineChartOutlined />Analytics</Space>}>
      {unavailable && (
        <Alert
          type="warning"
          showIcon
          className="!mb-4"
          message="Analytics settings are not set up yet"
          description={
            <>
              The dashboards use the default (quarter end). To change it, run{' '}
              <Text code>{settings?.setupScript}</Text> on the application database, then reload this page.
            </>
          }
        />
      )}
      <Form form={form} layout="vertical" requiredMark="optional" disabled={unavailable}>
        <Row gutter={[16, 12]}>
          <Col xs={24} md={14}>
            <Form.Item
              name="nplProjectionReference"
              label="NPL projection reference date"
              tooltip="Executive Dashboard → Asset quality → “NPL by region — now vs next quarter”. Loans already NPL, or whose overdue days plus the days to the reference date exceed 90, are counted as projected NPL."
              rules={[{ required: true, message: 'Required' }]}
            >
              <Radio.Group>
                <Space direction="vertical" size={6}>
                  <Radio value="QUARTER_END">
                    Quarter end <Text type="secondary">(default — the next quarter-end date after the data date)</Text>
                  </Radio>
                  <Radio value="FIXED_DAYS">Fixed number of days after the data date</Radio>
                </Space>
              </Radio.Group>
            </Form.Item>
          </Col>
          <Col xs={24} md={10}>
            <Form.Item
              name="nplProjectionDays"
              label="Days ahead"
              extra="Used only with “Fixed number of days”."
              rules={[
                { required: reference === 'FIXED_DAYS', message: 'Enter the number of days' },
                { type: 'number', min: 1, max: 365, message: 'Between 1 and 365 days' },
              ]}
            >
              <InputNumber min={1} max={365} precision={0} addonAfter="days" style={{ width: 180 }} disabled={unavailable || reference !== 'FIXED_DAYS'} />
            </Form.Item>
          </Col>
        </Row>
        <Space>
          <Button type="primary" icon={<SaveOutlined />} onClick={handleSave} loading={saving} disabled={unavailable}>
            Save Analytics
          </Button>
          <Button onClick={() => apply(settings)} disabled={unavailable}>Reset</Button>
        </Space>
      </Form>
    </Card>
  );
}
