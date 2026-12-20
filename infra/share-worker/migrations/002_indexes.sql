-- migrations/002_indexes.sql
-- Eliminate hourly full-table scan on rate_limits(window) and speed up by-session deletes.
CREATE INDEX IF NOT EXISTS idx_rate_limits_window ON rate_limits(window);
CREATE INDEX IF NOT EXISTS idx_shares_user_session ON shares(user_id, session_id, status);
