-- Preserve all existing records. Adopt the weekly roster from the first eligible Monday.
CREATE TABLE estate_policy (id TEXT PRIMARY KEY, weekly_casual_start TEXT NOT NULL);
INSERT INTO estate_policy (id, weekly_casual_start)
WITH local_clock AS (
  SELECT date('now', '+3 hours', '-6 days', 'weekday 1') AS monday,
         strftime('%w', 'now', '+3 hours') AS weekday,
         strftime('%H:%M', 'now', '+3 hours') AS hhmm
)
SELECT 'horte', CASE WHEN (weekday = '1' OR (weekday = '2' AND hhmm < '18:00'))
  AND NOT EXISTS (SELECT 1 FROM estate_records WHERE collection = 'attendance'
    AND json_extract(data_json, '$.date') >= monday
    AND json_extract(data_json, '$.team') IN ('tea_casuals','coffee','hass'))
  AND NOT EXISTS (SELECT 1 FROM estate_records WHERE collection = 'weeks'
    AND json_extract(data_json, '$.weekStart') >= monday AND json_type(data_json, '$.final') = 'object')
  THEN monday ELSE date(monday, '+7 days') END FROM local_clock;
-- Starting rates are dated, so older wage calculations are not overwritten.
INSERT INTO estate_records (collection, record_id, data_json)
SELECT 'rates', 'weekly-casual-baseline-' || team,
  json_object('id','weekly-casual-baseline-' || team,'team',team,'amount',5000,
    'effectiveFrom',weekly_casual_start,'reason','HORTE weekly casual register: initial daily wage',
    'createdAt',strftime('%Y-%m-%dT%H:%M:%fZ','now'),'createdBy','HORTE setup')
FROM estate_policy CROSS JOIN (SELECT 'tea_casuals' AS team UNION ALL SELECT 'coffee' UNION ALL SELECT 'hass');
