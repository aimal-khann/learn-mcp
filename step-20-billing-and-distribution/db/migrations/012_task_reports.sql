-- 012: Extend reports table for MCP Tasks (progress, date range, input_required, cancelled)
ALTER TABLE reports
  ADD COLUMN IF NOT EXISTS start_date DATE,
  ADD COLUMN IF NOT EXISTS end_date DATE,
  ADD COLUMN IF NOT EXISTS progress INTEGER NOT NULL DEFAULT 0 CHECK (progress >= 0 AND progress <= 100),
  ADD COLUMN IF NOT EXISTS status_message TEXT,
  ADD COLUMN IF NOT EXISTS input_request_json JSONB,
  ADD COLUMN IF NOT EXISTS task_status TEXT NOT NULL DEFAULT 'working' CHECK (
    task_status IN ('working', 'input_required', 'completed', 'failed', 'cancelled')
  );

ALTER TABLE reports DROP CONSTRAINT IF EXISTS reports_status_check;
ALTER TABLE reports ADD CONSTRAINT reports_status_check CHECK (
  status IN ('running', 'awaiting_approval', 'published', 'refused', 'failed', 'cancelled')
);

