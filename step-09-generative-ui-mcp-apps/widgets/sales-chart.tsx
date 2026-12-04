import { useApp, useHostStyles } from "@modelcontextprotocol/ext-apps/react";
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { WIDGET_CSS } from "./theme";

type GroupBy = "month" | "product" | "customer";

interface SummaryPayload {
  company?: string;
  groupBy?: GroupBy;
  rows?: Array<Record<string, unknown>>;
}

function SalesChartApp() {
  const [payload, setPayload] = useState<SummaryPayload>({});
  const [loadingTab, setLoadingTab] = useState<GroupBy | null>(null);

  const { app } = useApp({
    appInfo: { name: "Stockroom Sales Chart", version: "1.0.0" },
    capabilities: {},
    onAppCreated: (createdApp) => {
      createdApp.ontoolresult = (result) => {
        const sc = result.structuredContent as SummaryPayload | undefined;
        if (sc?.rows) setPayload(sc);
      };
    },
  });

  useHostStyles(app, app?.getHostContext());

  const groupBy = payload.groupBy ?? "product";
  const rows = payload.rows ?? [];

  const normalized = rows.map((r) => {
    const label =
      groupBy === "month"
        ? String(r.month ?? "")
        : groupBy === "product"
          ? String(r.product_name ?? "")
          : String(r.customer_name ?? "");
    const value = Number(r.revenue ?? r.total_spend ?? 0);
    return { label, value };
  });

  const maxVal = Math.max(...normalized.map((x) => x.value), 1);
  const totalVal = normalized.reduce((acc, x) => acc + x.value, 0);
  const topItem = normalized[0];

  async function switchGroup(nextGroup: GroupBy) {
    if (!app || loadingTab) return;
    setLoadingTab(nextGroup);
    try {
      const res = await app.callServerTool({
        name: "get_sales_summary",
        arguments: { groupBy: nextGroup },
      });
      const sc = res.structuredContent as SummaryPayload | undefined;
      if (sc?.rows) setPayload(sc);
    } finally {
      setLoadingTab(null);
    }
  }

  return (
    <>
      <style>{WIDGET_CSS}</style>
      <div className="card">
        <div className="header">
          <div>
            <h2 className="title">Sales Analytics — {payload.company || "Workspace"}</h2>
            <p className="sub">Paid revenue grouped by {groupBy}</p>
          </div>
          <div className="tabs">
            {(["product", "customer", "month"] as const).map((g) => (
              <button
                key={g}
                type="button"
                className={`tab ${groupBy === g ? "active" : ""}`}
                disabled={loadingTab !== null}
                onClick={() => switchGroup(g)}
              >
                {loadingTab === g ? "..." : `By ${g[0]!.toUpperCase() + g.slice(1)}`}
              </button>
            ))}
          </div>
        </div>

        <div className="kpis">
          <div className="kpi">
            <div className="kpi-label">Total Revenue</div>
            <div className="kpi-val">${totalVal.toFixed(2)}</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">Segments</div>
            <div className="kpi-val">{normalized.length}</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">Top {groupBy}</div>
            <div className="kpi-val" style={{ fontSize: "13px", marginTop: "5px" }}>
              {topItem ? `${topItem.label} ($${topItem.value.toFixed(0)})` : "—"}
            </div>
          </div>
        </div>

        <div className="chart-area">
          {normalized.map((item, idx) => {
            const pct = Math.max(4, Math.round((item.value / maxVal) * 100));
            return (
              <div className="bar-row" key={`${item.label}-${idx}`}>
                <span className="bar-label" title={item.label}>{item.label}</span>
                <div className="bar-track">
                  <div className="bar-fill" style={{ width: `${pct}%` }} />
                </div>
                <span className="bar-val">${item.value.toFixed(2)}</span>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<SalesChartApp />);

