import { useApp, useHostStyles } from "@modelcontextprotocol/ext-apps/react";
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { WIDGET_CSS } from "./theme";

interface CustomerOption {
  customer_id: string;
  name: string;
  city: string;
}

interface ProductOption {
  product_id: string;
  name: string;
  catalog_price: number;
}

interface FormPayload {
  company?: string;
  customers?: CustomerOption[];
  products?: ProductOption[];
  created?: {
    orderId: string;
    orderDate: string;
    status: string;
    totalAmount: number;
  };
}

const DEFAULT_CUSTOMERS: CustomerOption[] = [
  { customer_id: "CUST-01", name: "Karachi Foods", city: "Karachi" },
  { customer_id: "CUST-02", name: "Lahore Traders", city: "Lahore" },
  { customer_id: "CUST-03", name: "Islamabad Fresh", city: "Islamabad" },
  { customer_id: "CUST-04", name: "Al-Noor Mart", city: "Islamabad" },
  { customer_id: "CUST-05", name: "Crescent Grocers", city: "Karachi" },
];

const DEFAULT_PRODUCTS: ProductOption[] = [
  { product_id: "PROD-01", name: "Basmati Rice 25kg", catalog_price: 48 },
  { product_id: "PROD-02", name: "Cooking Oil 5L", catalog_price: 14.5 },
  { product_id: "PROD-03", name: "Green Tea Box 100s", catalog_price: 12 },
  { product_id: "PROD-04", name: "Lentils Red 10kg", catalog_price: 18 },
  { product_id: "PROD-05", name: "Whole Wheat Flour 20kg", catalog_price: 22 },
  { product_id: "PROD-06", name: "Arabica Coffee 1kg", catalog_price: 26 },
];

function OrderFormApp() {
  const [payload, setPayload] = useState<FormPayload>({});
  const [customerId, setCustomerId] = useState("CUST-01");
  const [orderDate, setOrderDate] = useState(new Date().toISOString().slice(0, 10));
  const [status, setStatus] = useState<"paid" | "pending">("paid");
  const [lines, setLines] = useState<Array<{ productId: string; quantity: number }>>([
    { productId: "PROD-01", quantity: 2 },
  ]);
  const [submitting, setSubmitting] = useState(false);
  const [errMsg, setErrMsg] = useState("");
  const [receipt, setReceipt] = useState<FormPayload["created"] | null>(null);

  const { app } = useApp({
    appInfo: { name: "Stockroom Order Form", version: "1.0.0" },
    capabilities: {},
    onAppCreated: (createdApp) => {
      createdApp.ontoolresult = (result) => {
        const sc = result.structuredContent as FormPayload | undefined;
        if (sc) {
          setPayload((prev) => ({ ...prev, ...sc }));
          if (sc.created) setReceipt(sc.created);
        }
      };
    },
  });

  useHostStyles(app, app?.getHostContext());

  const customers = payload.customers ?? DEFAULT_CUSTOMERS;
  const products = payload.products ?? DEFAULT_PRODUCTS;

  const estimatedTotal = lines.reduce((sum, l) => {
    const p = products.find((x) => x.product_id === l.productId);
    return sum + (p?.catalog_price ?? 0) * Math.max(0, l.quantity);
  }, 0);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!app || submitting) return;
    setErrMsg("");
    setSubmitting(true);
    try {
      const res = await app.callServerTool({
        name: "create_order",
        arguments: { customerId, orderDate, status, items: lines },
      });
      if (res.isError) {
        const txt = (res.content?.[0] as { text?: string } | undefined)?.text;
        setErrMsg(txt || "Failed to create order.");
      } else {
        const sc = res.structuredContent as FormPayload | undefined;
        if (sc?.created) setReceipt(sc.created);
      }
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Failed to submit order.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <style>{WIDGET_CSS}</style>
      <div className="card">
        <div className="header">
          <div>
            <h2 className="title">New Sales Order — {payload.company || "Workspace"}</h2>
            <p className="sub">Creates an atomic order in Neon Postgres with unit_price locked at sale time</p>
          </div>
        </div>

        {receipt ? (
          <div className="form-body">
            <div className="alert-ok">
              Order <strong>{receipt.orderId}</strong> created ({receipt.status}, {receipt.orderDate}) — Total{" "}
              <strong>${Number(receipt.totalAmount).toFixed(2)}</strong>
            </div>
            <div>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setReceipt(null)}
              >
                Create Another Order
              </button>
            </div>
          </div>
        ) : (
          <form className="form-body" onSubmit={handleSubmit}>
            <div className="grid-3">
              <div className="field">
                <label>Customer</label>
                <select
                  className="select"
                  value={customerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                >
                  {customers.map((c) => (
                    <option key={c.customer_id} value={c.customer_id}>
                      {c.name} ({c.city})
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Order Date</label>
                <input
                  type="date"
                  className="input"
                  value={orderDate}
                  onChange={(e) => setOrderDate(e.target.value)}
                />
              </div>
              <div className="field">
                <label>Status</label>
                <select
                  className="select"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as "paid" | "pending")}
                >
                  <option value="paid">Paid</option>
                  <option value="pending">Pending</option>
                </select>
              </div>
            </div>

            <div className="field">
              <label>Line Items</label>
              <div style={{ display: "grid", gap: "8px" }}>
                {lines.map((line, idx) => (
                  <div className="line-row" key={idx}>
                    <select
                      className="select"
                      value={line.productId}
                      onChange={(e) => {
                        const next = [...lines];
                        next[idx] = { ...line, productId: e.target.value };
                        setLines(next);
                      }}
                    >
                      {products.map((p) => (
                        <option key={p.product_id} value={p.product_id}>
                          {p.name} — ${Number(p.catalog_price).toFixed(2)}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={1}
                      max={10000}
                      className="input"
                      value={line.quantity}
                      onChange={(e) => {
                        const next = [...lines];
                        next[idx] = { ...line, quantity: Math.max(1, Number(e.target.value) || 1) };
                        setLines(next);
                      }}
                    />
                    <button
                      type="button"
                      className="btn"
                      disabled={lines.length <= 1}
                      onClick={() => setLines(lines.filter((_, i) => i !== idx))}
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {errMsg ? <div className="alert-err">{errMsg}</div> : null}

            <div className="footer" style={{ margin: "4px -16px -14px" }}>
              <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setLines([...lines, { productId: products[0]!.product_id, quantity: 1 }])}
                >
                  + Add Line
                </button>
                <span>Estimated total: <strong>${estimatedTotal.toFixed(2)}</strong></span>
              </div>
              <button type="submit" className="btn btn-primary" disabled={submitting}>
                {submitting ? "Creating..." : "Create Order"}
              </button>
            </div>
          </form>
        )}
      </div>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<OrderFormApp />);

