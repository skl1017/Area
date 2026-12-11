-- Reconnecting a service updates the existing connection instead of creating
-- a new one: keep only the most recent row of each (user, service) pair.
DELETE FROM oauth_connections a
USING oauth_connections b
WHERE a.user_id = b.user_id
  AND a.service_id = b.service_id
  AND (a.updated_at, a.id) < (b.updated_at, b.id);

DROP INDEX oauth_connections_user_service_idx;
CREATE UNIQUE INDEX oauth_connections_user_service_key ON oauth_connections (user_id, service_id);
