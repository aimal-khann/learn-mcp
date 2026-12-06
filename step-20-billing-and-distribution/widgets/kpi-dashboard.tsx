import { useApp, useHostStyles } from "@modelcontextprotocol/ext-apps/react";
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { WIDGET_CSS } from "./theme";

interface KpiPayload {
  company?: string;
  periodLabel?: string;
  currency?: string;
  totalRevenue?: number;
  orderCount?: number;
  avgOrderValue?: number;
  salesThreshold?: number;
  thresholdReached?: boolean;
  topProduct?: { name: string; revenue: number } | null;
  topCustomer?: { name: string; revenue: number } | null;
}

function SalesKpiDashboardApp() {
  const [data, setData] = useState<KpiPayload>({});
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const { app } = useApp({
    appInfo: { name: "Stockroom Sales KPI Dashboard", version: "1.0.0" },
    capabilities: {},
    onAppCreated: (createdApp) => {
      createdApp.ontoolresult = (result) => {
        const sc = result.structuredContent as KpiPayload | undefined;
        if (sc && typeof sc.orderCount === "number") {
          setData(sc);
        }
      };
    },
  });

  useHostStyles(app, app?.getHostContext());

  const currency = data.currency ?? "USD";
  const fmt = (n: number | undefined) =>
    `${currency} ${(n ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  async function triggerTool(name: string, args: Record<string, unknown>) {
    if (!app) return;
    setBusyAction(name);
    try {
      await app.callServerTool({ name, arguments: args });
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <>
      <style>{WIDGET_CSS}</style>
      <div className="card">
        <div className="header">
          <div>
            <h2>Sales Executive KPIs {data.company ? `— ${data.company}` : ""}</h2>
            <p className="subtitle">
              {data.periodLabel ?? "All-time paid sales"} · Live Neon Postgres
            </p>
          </div>
          <span className={`badge ${data.thresholdReached ? "badge-paid" : "badge-pending"}`}>
            {data.thresholdReached ? "Threshold Reached" : "Below Threshold"}
          </span>
        </div>

        <div className="kpi-grid">
          <div className="kpi">
            <div className="kpi-label">Total Revenue</div>
            <div className="kpi-val">{fmt(data.totalRevenue)}</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">Paid Orders</div>
            <div className="kpi-val">{data.orderCount ?? 0}</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">Avg Order Value</div>
            <div className="kpi-val">{fmt(data.avgOrderValue)}</div>
          </div>
        </div>

        <div className="kpi-grid" style={{ paddingTop: 0 }}>
          <div className="kpi">
            <div className="kpi-label">Top Product</div>
            <div className="kpi-val" style={{ fontSize: 13 }}>
              {data.topProduct ? `${data.topProduct.name} (${fmt(data.topProduct.revenue)})` : "—"}
            </div>
          </div>
          <div className="kpi">
            <div className="kpi-label">Top Customer</div>
            <div className="kpi-val" style={{ fontSize: 13 }}>
              {data.topCustomer ? `${data.topCustomer.name} (${fmt(data.topCustomer.revenue)})` : "—"}
            </div>
          </div>
          <div className="kpi">
            <div className="kpi-label">Monthly Threshold</div>
            <div className="kpi-val" style={{ fontSize: 13 }}>
              {fmt(data.salesThreshold)}
            </div>
          </div>
        </div>

        <div className="footer">
          <button
            className="btn"
            disabled={busyAction !== null}
            onClick={() => triggerTool("list_orders", { limit: 10 })}
          >
            {busyAction === "list_orders" ? "Loading..." : "View Orders"}
          </button>
          <button
            className="btn"
            disabled={busyAction !== null}
            onClick={() => triggerTool("get_sales_summary", { groupBy: "month" })}
          >
            {busyAction === "get_sales_summary" ? "Loading..." : "Monthly Chart"}
          </button>
          <button
            className="btn btn-primary"
            disabled={busyAction !== null}
            onClick={() => triggerTool("open_order_form", {})}
          >
            New Order
          </button>
        </div>
      </div>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<SalesKpiDashboardApp />);

