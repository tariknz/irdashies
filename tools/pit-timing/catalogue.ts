import { aggregateTiming } from '../../src/app/processors/pitStop/communityTiming';
import {
  MAX_CATALOGUE_BYTES,
  parseCatalogue,
} from '../../src/shared/pitTimingCatalogue';

const MAX_SOURCES = 10000;

// Ask for the latest complete snapshot per installation. Group and order
// inside PostHog so neither IDs nor unrelated event properties leave it.
export const summaryQuery = `SELECT argMax(tuple(
    JSONExtractRaw(properties, 'schema'),
    JSONExtractRaw(properties, 'timings'),
    JSONExtractRaw(properties, 'observations')
  ), tuple(timestamp, uuid)) AS summary
FROM events
WHERE event = 'pit_timing_summary'
GROUP BY distinct_id
ORDER BY distinct_id
LIMIT ${MAX_SOURCES + 1}`;

export function buildCatalogue(response: {
  results?: unknown;
  hasMore?: boolean;
  error?: unknown;
}) {
  const rows = response.results;
  if (
    response.error ||
    response.hasMore ||
    !Array.isArray(rows) ||
    rows.length > MAX_SOURCES
  )
    throw Error('Incomplete timing query');

  const events = rows.map((row, i) => {
    const tuple = Array.isArray(row) && row.length === 1 && row[0];
    if (
      !Array.isArray(tuple) ||
      tuple.length !== 3 ||
      !tuple.every((v) => typeof v === 'string')
    )
      throw Error('Unexpected timing row');
    const [schema, timings, observations] = tuple;
    return {
      // Preserve deterministic tie-breaking when observers saw the same race.
      distinct_id: String(i).padStart(5, '0'),
      properties: {
        schema: schema ? JSON.parse(schema) : undefined,
        timings: JSON.parse(timings || 'null'),
        observations: observations ? JSON.parse(observations) : undefined,
      },
    };
  });
  const timings = aggregateTiming(events);
  if (!Object.keys(timings).length) return null;
  const validated = parseCatalogue({ version: 1, timings });
  if (!validated) throw Error('Invalid aggregate timings');
  const output = JSON.stringify({ version: 1, timings: validated }) + '\n';
  if (Buffer.byteLength(output) > MAX_CATALOGUE_BYTES)
    throw Error('Timing catalogue too large');
  return output;
}
