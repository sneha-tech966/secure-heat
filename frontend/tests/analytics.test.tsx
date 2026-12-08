import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/services/api';
import { asUser, mkUser, renderAt } from './helpers';

vi.mock('recharts', async () => ({ ...(await import('./recharts-stub')) }));
vi.mock('../src/services/api', async (orig) => {
  const real = await orig<typeof import('../src/services/api')>();
  return { ...real, api: Object.fromEntries((Object.keys(real.api) as (keyof typeof real.api)[]).map((n) => [n, vi.fn(() => new Promise(() => {}))])) };
});

describe('Analytics page (Phase 2 comparison)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    asUser(api as unknown as Record<string, unknown>, mkUser('ADMIN'));
  });

  it('renders model comparison, leave-one-out, drift card, and synthetic notice', async () => {
    vi.mocked(api.model).mockResolvedValue({
      metrics: {
        modelName: 'isolation_forest', trainedAt: '2026-01-01T00:00:00Z', datasetVersion: 'synthetic-v3-seed42',
        precision: 0.361, recall: 0.455, f1Score: 0.402, rocAuc: 0.897, averagePrecision: 0.45,
        datasetSize: { fit: 10800, calibration: 2000, test: 6480, testAnomalies: 288 },
        operatingPoints: null, byType: null, featureImportance: null,
        comparison: {
          test_front_rows: 180,
          variants: { isolation_forest: { precision: 0.361, recall: 0.455, f1: 0.402, front_rows_flagged: 133, normal_rows_flagged: 99 } },
          leave_one_type_out: { sensor_drift: { supervised: '1/5', isolation_forest: '4/5' } },
          drift: { chosen: { residual: 'plain', k: 3, h: 20, drift_events_detected: [4, 4], false_alarms_per_1000_normal_rows: 11.17 } },
        },
      },
      info: { algorithm: 'IF', features: ['temperature'], trainingData: 'SYNTHETIC', thresholds: { flag: 0.99, quarantine: 0.999, meaning: 'pct' }, featureImportanceMethod: 'perm', limitations: [] },
      distribution: { normal: [], anomalous: [], sampled: 0 }, history: [],
    });
    renderAt('/analytics');
    expect(await screen.findByText(/Model comparison \(synthetic test split\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Synthetic data notice:/i)).toBeInTheDocument();
    expect(screen.getByText(/CUSUM drift detector/i)).toBeInTheDocument();
    expect(screen.getByText(/sensor_drift/i)).toBeInTheDocument();
  });
});
