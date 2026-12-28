-- Both ends are observed times in Unix nanoseconds, even for a Mac
-- still in this state when labd last wrote.
CREATE TABLE fleet_intervals (
  device_id TEXT NOT NULL,
  started INTEGER NOT NULL,
  ended INTEGER NOT NULL,
  state TEXT NOT NULL,
  PRIMARY KEY (device_id, started)
);

-- Cover the chart and the visibility check without reading job logs.
CREATE INDEX jobs_boot ON jobs (
  device, json_extract(data,'$.device_id'), created, id,
  json_extract(data,'$.result.boot_seconds'),
  json_type(data,'$.spec.compare'), json_extract(data,'$.result.compare.published')
) WHERE json_extract(data,'$.result.booted')=1 AND json_extract(data,'$.result.boot_seconds')>0;

-- Fleet also offers the latest unpublished Compare on each Mac.
CREATE INDEX jobs_unpublished ON jobs (device, json_extract(data,'$.device_id'), created)
 WHERE state='done' AND json_extract(data,'$.result.compare') IS NOT NULL
 AND json_extract(data,'$.result.compare.published') IS NULL;
