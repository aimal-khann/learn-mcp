import { useApp, useHostStyles } from "@modelcontextprotocol/ext-apps/react";
import React, { useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { WIDGET_CSS } from "./theme";

interface OrderRow {
  order_id: string;
  order_date: string;
  status: "paid" | "pending" | "refunded";
  customer_id: string;
  customer_name: string;
  city: string;
  item_count: number;
  total_amount: number;
}

interface OrdersPayload {
  company?: string;
  orders?: OrderRow[];
  hasMore?: boolean;
  nextCursor?: string | null;
}

function OrdersTableApp() {
  const [payload, setPayload] = useState<OrdersPayload>({});
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [query, setQuery] = useState<string>("");
  const [loadingMore, setLoadingMore] = useState(false);

  const { app, error } = useApp({
    appInfo: { name: "Stockroom Orders Table", version: "1.0.0" },
    capabilities: {},
    onAppCreated: (createdApp) => {
      createdApp.ontoolresult = (result) => {
        const sc = result.structuredContent as OrdersPayload | undefined;
        if (sc?.orders) {
          setPayload(sc);
        }
      };
    },
  });

  useHostStyles(app, app?.getHostContext());

  const orders = payload.orders ?? [];
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return orders.filter((o) => {
      if (statusFilter !== "all" && o.status !== statusFilter) return false;
      if (
        q &&
        !o.order_id.toLowerCase().includes(q) &&
        !o.customer_name.toLowerCase().includes(q) &&
        !o.city.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [orders, statusFilter, query]);

  const totalShown = filtered.reduce((acc, o) => acc + Number(o.total_amount || 0), 0);

  async function loadNextPage() {
    if (!app || !payload.nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await app.callServerTool({
        name: "list_orders",
        arguments: { cursor: payload.nextCursor, limit: 5 },
      });
      const next = res.structuredContent as OrdersPayload | undefined;
      if (next?.orders) {
        setPayload((prev) => ({
          company: next.company ?? prev.company,
          orders: [...(prev.orders ?? []), ...next.orders!],
          hasMore: next.hasMore,
          nextCursor: next.nextCursor,
        }));
      }
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <>
      <style>{WIDGET_CSS}</style>
      <div className="card">
        <div className="header">
          <div>
            <h2 className="title">Orders — {payload.company || "Workspace"}</h2>
            <p className="sub">Showing {filtered.length} of {orders.length} loaded orders</p>
          </div>
          <div className="toolbar">
            <input
              className="input"
              placeholder="Filter order, customer, city..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className="tabs">
              {["all", "paid", "pending"].map((st) => (
                <button
                  key={st}
                  type="button"
                  className={`tab ${statusFilter === st ? "active" : ""}`}
                  onClick={() => setStatusFilter(st)}
                >
                  {st[0]!.toUpperCase() + st.slice(1)}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Order</th>
                <th>Date</th>
                <th>Customer</th>
                <th>City</th>
                <th>Status</th>
                <th className="num">Items</th>
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: "center", padding: "20px" }}>
                    {error ? `Error: ${error.message}` : "No orders match your filter."}
                  </td>
                </tr>
              ) : (
                filtered.map((o) => (
                  <tr key={o.order_id}>
                    <td><strong>{o.order_id}</strong></td>
                    <td>{o.order_date}</td>
                    <td>{o.customer_name}</td>
                    <td>{o.city}</td>
                    <td>
                      <span className={`badge badge-${o.status}`}>{o.status}</span>
                    </td>
                    <td className="num">{o.item_count}</td>
                    <td className="num"><strong>${Number(o.total_amount).toFixed(2)}</strong></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="footer">
          <span>Visible total: <strong>${totalShown.toFixed(2)}</strong></span>
          {payload.hasMore && payload.nextCursor ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={loadingMore}
              onClick={loadNextPage}
            >
              {loadingMore ? "Loading..." : "Load Next Page"}
            </button>
          ) : (
            <span>All loaded</span>
          )}
        </div>
      </div>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<OrdersTableApp />);

