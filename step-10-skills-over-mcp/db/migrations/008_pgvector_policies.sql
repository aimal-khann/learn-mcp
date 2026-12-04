-- 008: pgvector extension, policy_documents, policy_passages, product embeddings, HNSW indexes, and Forced RLS
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS policy_documents (
  org_id TEXT NOT NULL CHECK (length(trim(org_id)) > 0),
  document_id TEXT NOT NULL CHECK (length(trim(document_id)) > 0),
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, document_id)
);

CREATE TABLE IF NOT EXISTS policy_passages (
  org_id TEXT NOT NULL CHECK (length(trim(org_id)) > 0),
  document_id TEXT NOT NULL,
  line_number INTEGER NOT NULL CHECK (line_number > 0),
  content TEXT NOT NULL CHECK (length(trim(content)) > 0),
  embedding vector(1024) NOT NULL,
  PRIMARY KEY (org_id, document_id, line_number),
  FOREIGN KEY (org_id, document_id) REFERENCES policy_documents (org_id, document_id) ON DELETE CASCADE
);

ALTER TABLE products ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS embedding vector(1024);

CREATE INDEX IF NOT EXISTS idx_policy_passages_hnsw
  ON policy_passages USING hnsw (embedding vector_cosine_ops);

CREATE INDEX IF NOT EXISTS idx_products_embedding_hnsw
  ON products USING hnsw (embedding vector_cosine_ops);

GRANT SELECT, INSERT, UPDATE, DELETE ON policy_documents, policy_passages TO stockroom_app;
REVOKE TRUNCATE ON policy_documents, policy_passages FROM stockroom_app, PUBLIC;

ALTER TABLE policy_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE policy_documents FORCE ROW LEVEL SECURITY;

ALTER TABLE policy_passages ENABLE ROW LEVEL SECURITY;
ALTER TABLE policy_passages FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_policy_documents ON policy_documents;
CREATE POLICY tenant_isolation_policy_documents ON policy_documents
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation_policy_passages ON policy_passages;
CREATE POLICY tenant_isolation_policy_passages ON policy_passages
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

