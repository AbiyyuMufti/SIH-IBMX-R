// Shared by the builder and the test of the tab Tuzla live: its three tables
// and the text that replaces __COLUMNS__ in scripts/vfc/t5-route-tables.js.
import { LIVE_TABLES } from './lib-chartres-live.js';

export const TUZLA_TABLES = {
  Plan_OPT_EU: LIVE_TABLES.Plan_OPT_EU,
  Time_Utilisation_EU: LIVE_TABLES.Time_Utilisation_EU,
  Daily_Losses_EU: LIVE_TABLES.Daily_Losses_EU,
};

export function tuzlaColumns() {
  const tables = Object.entries(TUZLA_TABLES).map(([table, schema]) => {
    const names = schema.map(([name]) => `    '${name}'`).join(',\n');
    return `  ${table}: [\n${names}\n  ]`;
  });
  return `var COLUMNS = {\n${tables.join(',\n')}\n};`;
}
