import { useApp, useHostStyles } from "@modelcontextprotocol/ext-apps/react";
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { WIDGET_CSS } from "./theme";

interface TaskPayload {
  taskId?: string;
  status?: "working" | "input_required" | "completed" | "failed" | "cancelled";
  statusMessage?: string;
  progress?: number;
  currentStep?: string;
  year?: number;
  startDate?: string | null;
  endDate?: string | null;
  error?: string | null;
  summary?: {
    year: number;
    orderCount: number;
    totalRevenue: number;
    byMonth: Array<{ month: string; revenue: number; orderCount: number }>;
    byProduct: Array<{
      productId: string;
      productName: string;
      quantity: number;
      revenue: number;
    }>;
    byCustomer: Array<{
      customerId: string;
      customerName: string;
      orderCount: number;
      revenue: number;
    }>;
  } | null;
}

function parseTaskResult(result: {
  structuredContent?: unknown;
  content?: Array<{ type?: string; text?: string }>;
}): TaskPayload | null {
  const normalize = (p: TaskPayload | null | undefined): TaskPayload | null => {
    if (!p?.taskId) return null;
    let summary = p.summary;
    if (typeof summary === "string") {
      try {
        summary = JSON.parse(summary) as TaskPayload["summary"];
      } catch {
        summary = null;
      }
    }
    return { ...p, summary };
  };

  const sc = normalize(result.structuredContent as TaskPayload | undefined);
  if (sc) return sc;
  const text = result.content?.find((c) => c.type === "text")?.text;
  if (text) {
    try {
      return normalize(JSON.parse(text) as TaskPayload);
    } catch {
      return null;
    }
  }
  return null;
}

function TaskStatusApp() {
  const [payload, setPayload] = useState<TaskPayload>({});
  const [busy, setBusy] = useState(false);

  const { app, error } = useApp({
    appInfo: { name: "Stockroom Task Status", version: "1.0.0" },
    capabilities: {},
    onAppCreated: (createdApp) => {
      createdApp.ontoolresult = (result) => {
        const parsed = parseTaskResult(result);
        if (parsed) {
          setPayload(parsed);
        }
      };
    },
  });

  useHostStyles(app, app?.getHostContext());

  const runAction = async (name: string, args: Record<string, unknown>) => {
    if (!app || busy) return;
    setBusy(true);
    try {
      const res = await app.callServerTool({ name, arguments: args });
      const parsed = parseTaskResult(res);
      if (parsed) {
        setPayload(parsed);
      }
    } finally {
      setBusy(false);
    }
  };

  const progress = Math.max(0, Math.min(100, payload.progress ?? 0));
  const status = payload.status ?? "working";
  const badgeClass =
    status === "completed"
      ? "badge badge-paid"
      : status === "failed" || status === "cancelled"
        ? "badge badge-refunded"
        : "badge badge-pending";

  return (
    <>
      <style>{WIDGET_CSS}</style>
      <div className="card">
        <div className="header">
          <div>
            <h2 className="title">
              Sales Report Task {payload.taskId ? `· ${payload.taskId}` : ""}
            </h2>
            <p className="sub">
              {payload.statusMessage ?? "Loading task status..."}
            </p>
          </div>
          <span className={badgeClass}>{status}</span>
        </div>

        <div className="form-body">
          <div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                fontSize: "12px",
                marginBottom: "6px",
              }}
            >
              <span>Step: {payload.currentStep ?? "—"}</span>
              <span>{progress}%</span>
            </div>
            <div className="bar-track">
              <div
                className="bar-fill"
                style={{
                  width: `${progress}%`,
                  background:
                    status === "failed" || status === "cancelled"
                      ? "#ef4444"
                      : status === "completed"
                        ? "#10b981"
                        : "#3b82f6",
                }}
              />
            </div>
          </div>

          {payload.taskId && (
            <div className="toolbar">
              <button
                className="btn btn-primary"
                disabled={busy}
                onClick={() =>
                  runAction("get_task_status", { taskId: payload.taskId })
                }
              >
                {busy ? "Refreshing..." : "Refresh Status"}
              </button>
              {(status === "working" || status === "input_required") && (
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() =>
                    runAction("cancel_task", { taskId: payload.taskId })
                  }
                >
                  Cancel Task
                </button>
              )}
              {status === "input_required" && (
                <>
                  <button
                    className="btn btn-primary"
                    disabled={busy}
                    onClick={() =>
                      runAction("confirm_task", {
                        taskId: payload.taskId,
                        confirm: true,
                      })
                    }
                  >
                    Confirm &amp; Run
                  </button>
                  <button
                    className="btn"
                    disabled={busy}
                    onClick={() =>
                      runAction("confirm_task", {
                        taskId: payload.taskId,
                        confirm: false,
                      })
                    }
                  >
                    Decline
                  </button>
                </>
              )}
            </div>
          )}

          {payload.error && <div className="alert-err">{payload.error}</div>}
          {error && <div className="alert-err">{String(error)}</div>}
        </div>

        {payload.summary && (
          <>
            <div className="kpis">
              <div className="kpi">
                <div className="kpi-label">Year</div>
                <div className="kpi-val">{payload.summary.year}</div>
              </div>
              <div className="kpi">
                <div className="kpi-label">Total Orders</div>
                <div className="kpi-val">{payload.summary.orderCount}</div>
              </div>
              <div className="kpi">
                <div className="kpi-label">Total Revenue</div>
                <div className="kpi-val">
                  {Number(payload.summary.totalRevenue ?? 0).toFixed(2)}
                </div>
              </div>
            </div>

            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Month</th>
                    <th className="num">Orders</th>
                    <th className="num">Revenue</th>
                  </tr>
                </thead>
                <tbody>
                  {(payload.summary.byMonth ?? []).map((m) => (
                    <tr key={m.month}>
                      <td>{m.month}</td>
                      <td className="num">{m.orderCount}</td>
                      <td className="num">{Number(m.revenue ?? 0).toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        <div className="footer">
          <span>
            Range:{" "}
            {payload.startDate && payload.endDate
              ? `${payload.startDate} to ${payload.endDate}`
              : "—"}
          </span>
          <span>MCP Tasks + Cloudflare Workflows</span>
        </div>
      </div>
    </>
  );
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(<TaskStatusApp />);
}
