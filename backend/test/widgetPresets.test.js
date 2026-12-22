import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultWidgetRows, WIDGET_KEYS } from '../src/services/widgetPresets.js';

test('widget registry keys are unique and category presets cover every widget', () => {
  assert.equal(new Set(WIDGET_KEYS).size, WIDGET_KEYS.length);
  for (const category of ['student', 'developer', 'freelancer', 'business', 'event_manager', 'personal', 'general']) {
    const rows = defaultWidgetRows(category);
    assert.deepEqual(rows.map((row) => row.widget_key).sort(), [...WIDGET_KEYS].sort());
    assert.equal(rows.some((row) => row.widget_key === 'smart_planner' && row.visible), true);
  }
});
