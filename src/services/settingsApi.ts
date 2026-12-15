import { fetch, update } from '../utils/httpUtil';
import { SETTINGS_PATH } from '../constants';
import type { BankConfig } from '../stores/bankConfigStore';

export type NplProjectionReference = 'QUARTER_END' | 'FIXED_DAYS';

export interface AnalyticsSettings {
  /** false until server/sql/app-settings/01_create_MIS_App_Setting.sql has been run */
  available: boolean;
  setupScript: string;
  nplProjection: { reference: NplProjectionReference; days: number };
  defaults: { nplProjection: { reference: NplProjectionReference; days: number } };
}

export const settingsApi = {
  get: async (): Promise<BankConfig | null> => {
    const res = await fetch(SETTINGS_PATH);
    return res?.data?.data ?? res?.data ?? null;
  },

  save: async (data: Partial<BankConfig> & { bankName: string; shortName: string }): Promise<BankConfig> => {
    const res = await update(SETTINGS_PATH, data);
    return res?.data?.data ?? res?.data;
  },

  getAnalytics: async (): Promise<AnalyticsSettings | null> => {
    const res = await fetch(`${SETTINGS_PATH}/analytics`);
    return res?.data?.data ?? res?.data ?? null;
  },

  saveAnalytics: async (data: {
    nplProjectionReference: NplProjectionReference;
    nplProjectionDays?: number;
  }): Promise<AnalyticsSettings> => {
    const res = await update(`${SETTINGS_PATH}/analytics`, data);
    return res?.data?.data ?? res?.data;
  },
};
