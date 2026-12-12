import assert from 'node:assert/strict';
import test from 'node:test';
import { formatMoney } from './accounting';
import {
  DEFAULT_UI_PREFERENCES,
  formatDigitsForUi,
  formatUiDate,
  normalizeUiPreferences,
  setActiveUiFormatting,
} from './uiPreferences';

test('normalizeUiPreferences falls back safely and merges partial dashboard widgets', () => {
  const prefs = normalizeUiPreferences({
    accentColor: 'royal',
    themeMode: 'dark',
    tableDensity: 'compact',
    dashboardWidgets: {
      cashFlow: false,
    },
    invalidField: 'ignored',
  });

  assert.equal(prefs.accentColor, 'royal');
  assert.equal(prefs.themeMode, 'dark');
  assert.equal(prefs.tableDensity, 'compact');
  assert.equal(prefs.fontScale, DEFAULT_UI_PREFERENCES.fontScale);
  assert.equal(prefs.dashboardWidgets.cashFlow, false);
  assert.equal(prefs.dashboardWidgets.alerts, true);
});

test('formatUiDate and formatMoney respect dateFormat and numeralSystem cleanly', () => {
  setActiveUiFormatting('DD/MM/YYYY', 'arab');
  try {
    assert.equal(formatUiDate('2026-11-30'), '٣٠/١١/٢٠٢٦');
    assert.equal(formatDigitsForUi('BK-0001'), 'BK-٠٠٠١');
    assert.equal(formatMoney(125050, 'USD'), '١,٢٥٠.٥٠ USD');
  } finally {
    setActiveUiFormatting('YYYY-MM-DD', 'latn');
  }
  assert.equal(formatUiDate('2026-11-30'), '2026-11-30');
  assert.equal(formatMoney(125050, 'USD'), '1,250.50 USD');
});
