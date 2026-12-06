import { useApp, useHostStyles } from "@modelcontextprotocol/ext-apps/react";
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { WIDGET_CSS } from "./theme";

interface StockItem {
  sku: string;
  name: string;
  category: string;
  supplier_name: string;
  unit_cost: number;
  on_hand: number;
  reorder_point: number;
  needs_reorder: boolean;
}

interface StockPayload {
  company?: string;
  items?: StockItem[];
}

function StockTableApp() {
  const [data, setData] = useState<StockPayload>({});
  const [lowOnly, setLowOnly] = useState(false);

  const { app } = useApp({
    appInfo: { name: "Stockroom Inventory Table", version: "1.0.0" },
    capabilities: {},
    onAppCreated: (createdApp) => {
      createdApp.ontoolresult = (result) => {
        const sc = result.structuredContent as StockPayload | undefined;
        if (sc?.items) setData(sc);
      };
    },
  });

  useHostStyles(app, app?.getHostContext());

  const items = (data.items ?? []).filter((i) => !lowOnly || i.needs_reorder);

  return (
    <>
      <style>{WIDGET_CSS}</style>
      <div className="card">
        <div className="header">
          <div>
            <h2>Stockroom Inventory {data.company ? `— ${data.company}` : ""}</h2>
            <p className="subtitle">{items.length} SKUs shown · Live Neon Postgres</p>
          </div>
          <div className="controls">
            <button
              className={`btn ${!lowOnly ? "btn-primary" : ""}`}
              onClick={() => setLowOnly(false)}
            >
              All SKUs
            </button>
            <button
              className={`btn ${lowOnly ? "btn-primary" : ""}`}
              onClick={() => setLowOnly(true)}
            >
              Low Stock Only
            </button>
          </div>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>SKU</th>
                <th>Product</th>
                <th>Supplier</th>
                <th className="num">On Hand</th>
                <th className="num">Reorder At</th>
                <th className="num">Unit Cost</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.sku}>
                  <td><strong>{item.sku}</strong></td>
                  <td>{item.name}</td>
                  <td>{item.supplier_name}</td>
                  <td className="num">{item.on_hand}</td>
                  <td className="num">{item.reorder_point}</td>
                  <td className="num">${Number(item.unit_cost).toFixed(2)}</td>
                  <td>
                    <span className={`badge ${item.needs_reorder ? "badge-pending" : "badge-paid"}`}>
                      {item.needs_reorder ? "Low Stock" : "Healthy"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<StockTableApp />);

