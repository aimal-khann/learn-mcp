Live MCP URL: `https://learn-mcp-step-08.aimal-khan.workers.dev/mcp`

# Step 08: Search by Meaning with pgvector (Citations & Abstention)

## 1. pgvector & Schema
- Enabled `vector` extension on Neon Postgres (`008_pgvector_policies.sql`).
- Added `policy_documents(org_id, document_id, title)` and `policy_passages(org_id, document_id, line_number, content, embedding vector(1024))`, plus `products.description` and `products.embedding vector(1024)`.
- Forced Row-Level Security (`ENABLE` + `FORCE ROW LEVEL SECURITY`) with `USING` and `WITH CHECK` policies on `current_setting('app.tenant_id', true)`.
- Added HNSW cosine indexes (`idx_policy_passages_hnsw`, `idx_products_embedding_hnsw`) using `vector_cosine_ops`. At small table sizes (<1,000 rows), Postgres `EXPLAIN` may choose a sequential scan because it is faster than traversing HNSW; as passages grow into thousands per tenant, the HNSW index keeps nearest-neighbor queries sub-10ms.

## 2. Embeddings & Threshold
- **Model:** Cloudflare Workers AI `@cf/baai/bge-m3` (`1,024` dimensions), with a deterministic 1,024-dim fallback (`USE_TEST_EMBEDDER=1`) for offline unit tests and CI.
- **Threshold:** `0.42` cosine similarity (`1 - (embedding <=> query_vec)`) in production (`search_sales_policy`). Questions below the threshold return `abstained: true` and instruct the model to state the policies do not cover the topic.
- **Storage & Cost Estimate:** `1,000` passages × `1,024` float32s ≈ `4 MB` of vector data (+ ~`4–6 MB` HNSW index). Workers AI `bge-m3` fits comfortably inside Cloudflare's daily free neurons allowance for policy indexing and queries.

## 3. Retrieval Evaluation (`evals/retrieval.json`)
- **Question Set:** 12 questions (10 policy questions + 2 off-topic abstention checks).
- **CI Eval (`npm run eval:retrieval`):** `10/10` found in top 3, `2/2` correct abstentions.

