-- Introduce weekly PLC identifiers without changing legacy people, weights, rates or payroll.
ALTER TABLE estate_policy ADD COLUMN weekly_plucker_start TEXT;
-- If a legacy plucking week is already in progress, finish it with its original records.
-- Otherwise the new register is immediately available on the current working week.
WITH local_clock AS (
  SELECT date('now', '+3 hours', '-6 days', 'weekday 1') AS monday,
    strftime('%w', 'now', '+3 hours') AS weekday
), relevant AS (
  SELECT json_extract(data_json,'$.date') AS work_date FROM estate_records WHERE collection='weighings'
  UNION ALL SELECT json_extract(data_json,'$.date') FROM estate_records WHERE collection='attendance' AND json_extract(data_json,'$.team')='tea_pluckers'
    AND EXISTS (SELECT 1 FROM estate_records p WHERE p.collection='people' AND p.record_id=json_extract(estate_records.data_json,'$.personId') AND json_extract(p.data_json,'$.kind')='casual')
  UNION ALL SELECT json_extract(data_json,'$.weekStart') FROM estate_records WHERE collection='weeks' AND json_type(data_json,'$.final')='object'
), boundary AS (
  SELECT CASE WHEN weekday='0' THEN date(monday,'+7 days') ELSE monday END AS first_monday,
    (SELECT max(date(work_date,'-6 days','weekday 1','+7 days')) FROM relevant WHERE work_date >= monday) AS after_history
  FROM local_clock
)
UPDATE estate_policy SET weekly_plucker_start=(SELECT max(first_monday,coalesce(after_history,first_monday)) FROM boundary) WHERE id='horte';
