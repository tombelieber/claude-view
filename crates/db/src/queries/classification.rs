// crates/db/src/queries/classification.rs
// Classification job and index run CRUD operations (Theme 4).

use super::action_log::insert_action_log_tx;
use super::row_types::{ClassificationJobRow, IndexRunRow};
use super::IndexRunIntegrityCounters;
use crate::{Database, DbResult};

impl Database {
    /// Create a new classification job. Returns the new job ID.
    pub async fn create_classification_job(
        &self,
        total_sessions: i64,
        provider: &str,
        model: &str,
    ) -> DbResult<i64> {
        let started_at = claude_view_types::timestamp::format_utc(jiff::Timestamp::now());
        let row: (i64,) = sqlx::query_as(
            r#"
            INSERT INTO classification_jobs (started_at, total_sessions, provider, model)
            VALUES (?1, ?2, ?3, ?4)
            RETURNING id
            "#,
        )
        .bind(&started_at)
        .bind(total_sessions)
        .bind(provider)
        .bind(model)
        .fetch_one(self.pool())
        .await?;
        Ok(row.0)
    }

    /// Get the currently running classification job, if any.
    pub async fn get_active_classification_job(
        &self,
    ) -> DbResult<Option<claude_view_core::ClassificationJob>> {
        let row: Option<ClassificationJobRow> = sqlx::query_as(
            "SELECT * FROM classification_jobs WHERE status = 'running' ORDER BY started_at DESC LIMIT 1",
        )
        .fetch_optional(self.pool())
        .await?;
        Ok(row.map(|r| r.into_classification_job()))
    }

    /// Update classification job progress counters.
    pub async fn update_classification_job_progress(
        &self,
        job_id: i64,
        classified_count: i64,
        skipped_count: i64,
        failed_count: i64,
        tokens_used: Option<i64>,
    ) -> DbResult<()> {
        sqlx::query(
            r#"
            UPDATE classification_jobs SET
                classified_count = ?2,
                skipped_count = ?3,
                failed_count = ?4,
                tokens_used = ?5
            WHERE id = ?1
            "#,
        )
        .bind(job_id)
        .bind(classified_count)
        .bind(skipped_count)
        .bind(failed_count)
        .bind(tokens_used)
        .execute(self.pool())
        .await?;
        Ok(())
    }

    /// Mark a classification job as completed.
    pub async fn complete_classification_job(
        &self,
        job_id: i64,
        actual_cost_cents: Option<i64>,
    ) -> DbResult<()> {
        let completed_at = claude_view_types::timestamp::format_utc(jiff::Timestamp::now());
        sqlx::query(
            r#"
            UPDATE classification_jobs SET
                status = 'completed',
                completed_at = ?2,
                actual_cost_cents = ?3
            WHERE id = ?1
            "#,
        )
        .bind(job_id)
        .bind(&completed_at)
        .bind(actual_cost_cents)
        .execute(self.pool())
        .await?;
        Ok(())
    }

    /// Cancel a running classification job.
    pub async fn cancel_classification_job(&self, job_id: i64) -> DbResult<()> {
        let completed_at = claude_view_types::timestamp::format_utc(jiff::Timestamp::now());
        sqlx::query(
            r#"
            UPDATE classification_jobs SET
                status = 'cancelled',
                completed_at = ?2
            WHERE id = ?1
            "#,
        )
        .bind(job_id)
        .bind(&completed_at)
        .execute(self.pool())
        .await?;
        Ok(())
    }

    /// Fail a classification job with an error message.
    pub async fn fail_classification_job(&self, job_id: i64, error: &str) -> DbResult<()> {
        let completed_at = claude_view_types::timestamp::format_utc(jiff::Timestamp::now());
        sqlx::query(
            r#"
            UPDATE classification_jobs SET
                status = 'failed',
                completed_at = ?2,
                error_message = ?3
            WHERE id = ?1
            "#,
        )
        .bind(job_id)
        .bind(&completed_at)
        .bind(error)
        .execute(self.pool())
        .await?;
        Ok(())
    }

    /// Get recent classification jobs (last 10).
    pub async fn get_recent_classification_jobs(
        &self,
    ) -> DbResult<Vec<claude_view_core::ClassificationJob>> {
        let rows: Vec<ClassificationJobRow> =
            sqlx::query_as("SELECT * FROM classification_jobs ORDER BY started_at DESC LIMIT 10")
                .fetch_all(self.pool())
                .await?;
        Ok(rows
            .into_iter()
            .map(|r| r.into_classification_job())
            .collect())
    }

    /// Create a new index run. Returns the new run ID.
    pub async fn create_index_run(
        &self,
        run_type: &str,
        sessions_before: Option<i64>,
        integrity_counters: Option<&IndexRunIntegrityCounters>,
    ) -> DbResult<i64> {
        let started_at = claude_view_types::timestamp::format_utc(jiff::Timestamp::now());
        let counters = integrity_counters.copied().unwrap_or_default();
        let row: (i64,) = sqlx::query_as(
            r#"
            INSERT INTO index_runs (
                started_at,
                type,
                sessions_before,
                unknown_top_level_type_count,
                unknown_required_path_count,
                imaginary_path_access_count,
                legacy_fallback_path_count,
                dropped_line_invalid_json_count,
                schema_mismatch_count,
                unknown_source_role_count,
                derived_source_message_doc_count,
                source_message_non_source_provenance_count
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
            RETURNING id
            "#,
        )
        .bind(&started_at)
        .bind(run_type)
        .bind(sessions_before)
        .bind(counters.unknown_top_level_type_count)
        .bind(counters.unknown_required_path_count)
        .bind(counters.imaginary_path_access_count)
        .bind(counters.legacy_fallback_path_count)
        .bind(counters.dropped_line_invalid_json_count)
        .bind(counters.schema_mismatch_count)
        .bind(counters.unknown_source_role_count)
        .bind(counters.derived_source_message_doc_count)
        .bind(counters.source_message_non_source_provenance_count)
        .fetch_one(self.pool())
        .await?;
        Ok(row.0)
    }

    /// Mark an index run as completed.
    pub async fn complete_index_run(
        &self,
        run_id: i64,
        sessions_after: Option<i64>,
        duration_ms: i64,
        throughput_mb_per_sec: Option<f64>,
        integrity_counters: Option<&IndexRunIntegrityCounters>,
    ) -> DbResult<()> {
        let completed_at = claude_view_types::timestamp::format_utc(jiff::Timestamp::now());
        if let Some(counters) = integrity_counters {
            sqlx::query(
                r#"
                UPDATE index_runs SET
                    status = 'completed',
                    completed_at = ?2,
                    sessions_after = ?3,
                    duration_ms = ?4,
                    throughput_mb_per_sec = ?5,
                    unknown_top_level_type_count = ?6,
                    unknown_required_path_count = ?7,
                    imaginary_path_access_count = ?8,
                    legacy_fallback_path_count = ?9,
                    dropped_line_invalid_json_count = ?10,
                    schema_mismatch_count = ?11,
                    unknown_source_role_count = ?12,
                    derived_source_message_doc_count = ?13,
                    source_message_non_source_provenance_count = ?14
                WHERE id = ?1
                "#,
            )
            .bind(run_id)
            .bind(&completed_at)
            .bind(sessions_after)
            .bind(duration_ms)
            .bind(throughput_mb_per_sec)
            .bind(counters.unknown_top_level_type_count)
            .bind(counters.unknown_required_path_count)
            .bind(counters.imaginary_path_access_count)
            .bind(counters.legacy_fallback_path_count)
            .bind(counters.dropped_line_invalid_json_count)
            .bind(counters.schema_mismatch_count)
            .bind(counters.unknown_source_role_count)
            .bind(counters.derived_source_message_doc_count)
            .bind(counters.source_message_non_source_provenance_count)
            .execute(self.pool())
            .await?;
        } else {
            sqlx::query(
                r#"
                UPDATE index_runs SET
                    status = 'completed',
                    completed_at = ?2,
                    sessions_after = ?3,
                    duration_ms = ?4,
                    throughput_mb_per_sec = ?5
                WHERE id = ?1
                "#,
            )
            .bind(run_id)
            .bind(&completed_at)
            .bind(sessions_after)
            .bind(duration_ms)
            .bind(throughput_mb_per_sec)
            .execute(self.pool())
            .await?;
        }
        Ok(())
    }

    /// Fail an index run with an error message.
    pub async fn fail_index_run(&self, run_id: i64, error: &str) -> DbResult<()> {
        let completed_at = claude_view_types::timestamp::format_utc(jiff::Timestamp::now());
        sqlx::query(
            r#"
            UPDATE index_runs SET
                status = 'failed',
                completed_at = ?2,
                error_message = ?3
            WHERE id = ?1
            "#,
        )
        .bind(run_id)
        .bind(&completed_at)
        .bind(error)
        .execute(self.pool())
        .await?;
        Ok(())
    }

    /// Get recent index runs (last 20).
    pub async fn get_recent_index_runs(&self) -> DbResult<Vec<claude_view_core::IndexRun>> {
        let rows: Vec<IndexRunRow> =
            sqlx::query_as("SELECT * FROM index_runs ORDER BY started_at DESC LIMIT 20")
                .fetch_all(self.pool())
                .await?;
        Ok(rows.into_iter().map(|r| r.into_index_run()).collect())
    }

    /// Get unclassified sessions (id + preview + skills_used) for classification.
    /// Returns sessions where category_l1 IS NULL, limited to `limit` rows.
    pub async fn get_unclassified_sessions(
        &self,
        limit: i64,
    ) -> DbResult<Vec<(String, String, String)>> {
        let rows: Vec<(String, String, String)> = sqlx::query_as(
            r#"
            SELECT id, preview, skills_used
            FROM valid_sessions
            WHERE category_l1 IS NULL
            ORDER BY last_message_at DESC
            LIMIT ?1
            "#,
        )
        .bind(limit)
        .fetch_all(self.pool())
        .await?;
        Ok(rows)
    }

    /// Get ALL sessions (id + preview + skills_used) for reclassification.
    /// Returns all sessions, limited to `limit` rows.
    pub async fn get_all_sessions_for_classification(
        &self,
        limit: i64,
    ) -> DbResult<Vec<(String, String, String)>> {
        let rows: Vec<(String, String, String)> = sqlx::query_as(
            r#"
            SELECT id, preview, skills_used
            FROM valid_sessions
            ORDER BY last_message_at DESC
            LIMIT ?1
            "#,
        )
        .bind(limit)
        .fetch_all(self.pool())
        .await?;
        Ok(rows)
    }

    /// Get a single session's data for classification.
    /// Returns (id, preview, skills_used) or None if not found.
    pub async fn get_session_for_classification(
        &self,
        session_id: &str,
    ) -> DbResult<Option<(String, String, String)>> {
        let row: Option<(String, String, String)> = sqlx::query_as(
            "SELECT session_id, preview, skills_used FROM session_stats WHERE session_id = ?1",
        )
        .bind(session_id)
        .fetch_optional(self.pool())
        .await?;
        Ok(row)
    }

    /// Check if a session is already classified. Returns (l1, l2, l3, confidence) if so.
    ///
    /// CQRS Phase 5.5b — reads classification from `session_flags`, the
    /// authoritative shadow. NULL columns coerce to empty strings to
    /// preserve the existing `(String, String, String, f64)` signature.
    pub async fn get_session_classification(
        &self,
        session_id: &str,
    ) -> DbResult<Option<(String, String, String, f64)>> {
        let row: Option<(Option<String>, Option<String>, Option<String>, Option<f64>)> =
            sqlx::query_as(
                r#"
            SELECT category_l1, category_l2, category_l3, category_confidence
            FROM session_flags
            WHERE session_id = ?1 AND category_l1 IS NOT NULL
            "#,
            )
            .bind(session_id)
            .fetch_optional(self.pool())
            .await?;
        Ok(row.and_then(|(l1, l2, l3, conf)| {
            l1.map(|l1| {
                (
                    l1,
                    l2.unwrap_or_default(),
                    l3.unwrap_or_default(),
                    conf.unwrap_or(0.0),
                )
            })
        }))
    }

    /// Count unclassified sessions.
    ///
    /// CQRS Phase 5.5b/5.6a — counts the valid_sessions rows that either
    /// have no shadow row or whose shadow `category_l1` is NULL.
    pub async fn count_unclassified_sessions(&self) -> DbResult<i64> {
        let row: (i64,) = sqlx::query_as(
            r#"
            SELECT COUNT(*)
            FROM valid_sessions s
            LEFT JOIN session_flags sf ON sf.session_id = s.id
            WHERE sf.category_l1 IS NULL
            "#,
        )
        .fetch_one(self.pool())
        .await?;
        Ok(row.0)
    }

    /// Count all sessions (using valid_sessions view for consistent counts).
    pub async fn count_all_sessions(&self) -> DbResult<i64> {
        let row: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM valid_sessions")
            .fetch_one(self.pool())
            .await?;
        Ok(row.0)
    }

    /// Count classified sessions.
    ///
    /// CQRS Phase 5.5b/5.6a — counts the rows in `session_flags` that
    /// (a) still reference a valid (non-sidechain, non-archived) session
    /// and (b) have a non-NULL `category_l1`. Switched from the legacy
    /// `valid_sessions.category_l1` column because Phase D.3 drops that
    /// column from `sessions`.
    pub async fn count_classified_sessions(&self) -> DbResult<i64> {
        let row: (i64,) = sqlx::query_as(
            r#"
            SELECT COUNT(*)
            FROM valid_sessions s
            INNER JOIN session_flags sf ON sf.session_id = s.id
            WHERE sf.category_l1 IS NOT NULL
            "#,
        )
        .fetch_one(self.pool())
        .await?;
        Ok(row.0)
    }

    /// Batch update session classifications (within a single transaction).
    ///
    /// CQRS Phase 5 PR 5.6a (D.2): the action log is now the SOLE writer
    /// for classifications. The Phase 5.3 fold worker consumes each
    /// `action='classify'` row and UPSERTs `session_flags.category_*`
    /// under LWW semantics keyed on `classified_at`. The legacy
    /// `sessions.category_l1 | l2 | l3 | confidence | source |
    /// classified_at` columns are dropped by migration 85.
    pub async fn batch_update_session_classifications(
        &self,
        updates: &[(String, String, String, String, f64, String)],
    ) -> DbResult<()> {
        let classified_at_ms = jiff::Timestamp::now().as_millisecond();
        let mut tx = self.pool().begin().await?;
        for (session_id, l1, l2, l3, confidence, source) in updates {
            let payload = serde_json::json!({
                "l1": l1,
                "l2": l2,
                "l3": l3,
                "confidence": confidence,
                "source": source,
            })
            .to_string();
            let actor = format!("classifier:{source}");
            insert_action_log_tx(
                &mut *tx,
                session_id,
                "classify",
                &payload,
                &actor,
                classified_at_ms,
            )
            .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    /// Get a classification job by ID.
    pub async fn get_classification_job(
        &self,
        job_id: i64,
    ) -> DbResult<Option<claude_view_core::ClassificationJob>> {
        let row: Option<ClassificationJobRow> =
            sqlx::query_as("SELECT * FROM classification_jobs WHERE id = ?1")
                .bind(job_id)
                .fetch_optional(self.pool())
                .await?;
        Ok(row.map(|r| r.into_classification_job()))
    }

    /// Get the most recent completed/cancelled/failed classification job.
    pub async fn get_last_completed_classification_job(
        &self,
    ) -> DbResult<Option<claude_view_core::ClassificationJob>> {
        let row: Option<ClassificationJobRow> = sqlx::query_as(
            "SELECT * FROM classification_jobs WHERE status IN ('completed', 'cancelled', 'failed') ORDER BY completed_at DESC LIMIT 1",
        )
        .fetch_optional(self.pool())
        .await?;
        Ok(row.map(|r| r.into_classification_job()))
    }

    /// Mark stale running classification jobs as failed (for server restart recovery).
    pub async fn recover_stale_classification_jobs(&self) -> DbResult<u64> {
        let result = sqlx::query(
            r#"
            UPDATE classification_jobs
            SET status = 'failed',
                error_message = 'Server restart interrupted job',
                completed_at = datetime('now')
            WHERE status = 'running'
            "#,
        )
        .execute(self.pool())
        .await?;
        Ok(result.rows_affected())
    }
}
