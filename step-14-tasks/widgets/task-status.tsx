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
  inputRequests?: Array<{
    requestId: string;
    message: string;
  }>;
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

function TaskStatusApp() {
  const [payload, setPayload] = useState<TaskPayload>({});
  const [busy, setBusy] = useState(false);

  const { app, error } = useApp({
    appInfo: { name: "Stockroom Task Status", version: "1.0.0" },
    capabilities: {},
    onAppCreated: (createdApp) => {
      createdApp.ontoolresult = (result) => {
        const sc = result.structuredContent as TaskPayload | undefined;
        if (sc?.taskId) {
          setPayload(sc);
        }
      };
    },
  });

  useHostStyles(app, app?.getHostContext());

  const runAction = async (
    name: string,
    args: Record<string, unknown>,
  ) => {
    if (!app || busy) return;
    setBusy(true);
    try {
      const res = await app.callServerTool({ name, arguments: args });
      const sc = res.structuredContent as TaskPayload | undefined;
      if (sc?.taskId) {
        setPayload(sc);
      }
    } finally {
      setBusy(false);
    }
  };

  const progress = Math.max(0, Math.min(100, payload.progress ?? 0));
  const status = payload.status ?? "working";

  return (
    <>
      <style>{WIDGET_CSS}</style>
      <div className="sr-wrap">
        <div className="sr-card">
          <div className="sr-head">
            <div>
              <h2 className="sr-title">
                Sales Report Task {payload.taskId ? `· ${payload.taskId}` : ""}
              </h2>
              <p className="sr-sub">
                {payload.statusMessage ?? "Waiting for task status..."}
              </p>
            </div>
            <span className={`sr-pill sr-pill-${status}`}>
              {status.toUpperCase()}
            </span>
          </div>

          <div
            style={{
              height: "8px",
              borderRadius: "999px",
              background: "rgba(128,128,128,0.2)",
              overflow: "hidden",
              margin: "10px 0 14px",
            }}
          >
            <div
              style={{
                width: `${progress}%`,
                height: "100%",
                background:
                  status === "failed" || status === "cancelled"
                    ? "#ef4444"
                    : status === "completed"
                      ? "#10b981"
                      : "#3b82f6",
                transition: "width 0.25s ease",
              }}
            />
          </div>

          <div
            style={{
              display: "flex",
              gap: "8px",
              flexWrap: "wrap",
              alignItems: "center",
              marginBottom: "12px",
              fontSize: "12px",
              opacity: 0.85,
            }}
          >
            <span>Step: {payload.currentStep ?? "—"}</span>
            <span>·</span>
            <span>Progress: {progress}%</span>
            {payload.startDate && payload.endDate && (
              <>
                <span>·</span>
                <span>
                  Range: {payload.startDate} to {payload.endDate}
                </span>
              </>
            )}
          </div>

          {payload.taskId && (
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "12px" }}>
              <button
                className="sr-btn"
                disabled={busy}
                onClick={() => runAction("get_task_status", { taskId: payload.taskId })}
              >
                {busy ? "Refreshing..." : "Refresh Status"}
              </button>
              {(status === "working" || status === "input_required") && (
                <button
                  className="sr-btn"
                  disabled={busy}
                  onClick={() => runAction("cancel_task", { taskId: payload.taskId })}
                >
                  Cancel Task
                </button>
              )}
              {status === "input_required" && (
                <>
                  <button
                    className="sr-btn"
                    disabled={busy}
                    onClick={() =>
                      runAction("confirm_task", { taskId: payload.taskId, confirm: true })
                    }
                  >
                    Confirm &amp; Run
                  </button>
                  <button
                    className="sr-btn"
                    disabled={busy}
                    onClick={() =>
                      runAction("confirm_task", { taskId: payload.taskId, confirm: false })
                    }
                  >
                    Decline
                  </button>
                </>
              )}
            </div>
          )}

          {payload.error && (
            <p style={{ color: "#ef4444", fontSize: "13px" }}>{payload.error}</p>
          )}

          {payload.summary && (
            <div style={{ marginTop: "12px" }}>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))",
                  gap: "10px",
                  marginBottom: "12px",
                }}
              >
                <div className="sr-card" style={{ padding: "10px" }}>
                  <div style={{ fontSize: "11px", opacity: 0.7 }}>Total Orders</div>
                  <div style={{ fontSize: "20px", fontWeight: 700 }}>
                    {payload.summary.orderCount}
                  </div>
                </div>
                <div className="sr-card" style={{ padding: "10px" }}>
                  <div style={{ fontSize: "11px", opacity: 0.7 }}>Total Revenue</div>
                  <div style={{ fontSize: "20px", fontWeight: 700 }}>
                    {payload.summary.totalRevenue.toFixed(2)}
                  </div>
                </div>
              </div>

              <table className="sr-table">
                <thead>
                  <tr>
                    <th>Month</th>
                    <th>Orders</th>
                    <th>Revenue</th>
                  </tr>
                </thead>
                <tbody>
                  {payload.summary.byMonth.map((m) => (
                    <tr key={m.month}>
                      <td>{m.month}</td>
                      <td>{m.orderCount}</td>
                      <td>{m.revenue.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {error && <p style={{ color: "#ef4444" }}>{String(error)}</p>}
        </div>
      </div>
    </>
  );
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(<TaskStatusApp />);
}

