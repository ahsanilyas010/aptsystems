// Sample page on a preview branch only. Never merge: it uses made-up products and saves nothing.
import { useCallback, useState } from "react";
import { ProductsTab } from "./APT_CRM_v3.1.jsx";
const START = [
  { id: "S-1", name: "Sample Biscuits 150g", category: "Biscuits", trade_price: 2300, current_stock: 4, min_stock: 0, active: true, image_url: null },
  { id: "S-2", name: "Sample Coffee 100g", category: "Beverages", trade_price: 2400, current_stock: 9, min_stock: 2, active: true, image_url: "/products/HVS-001.jpg" },
  { id: "S-3", name: "Sample Honey 340g", category: "Honey", trade_price: 3300, current_stock: 1, min_stock: 2, active: true, image_url: null },
  { id: "S-4", name: "Sample Hidden Item", category: "Other", trade_price: 100, current_stock: 0, min_stock: 0, active: false, image_url: null },
];
let store = START;
export function Component() {
  const [products, setProducts] = useState(store);
  const [msg, setMsg] = useState("");
  const [log, setLog] = useState([]);
  const [fail, setFail] = useState(false);
  const post = async (action, p) => {
    if (fail) throw new Error("Sample failure: nothing was saved.");
    if (action === "insert_product") store = [...store, { ...p.product, id: "S-" + (store.length + 1) }];
    else { const { id, ...f } = p; store = store.map(x => (x.id === id ? { ...x, ...f } : x)); }
  };
  const upload = async (d) => { setLog(l => [...l, `picture prepared: ${d.slice(5, 15)}, ${Math.round((d.length - 23) * 0.75 / 1024)} KB`]); return d; };
  const reload = useCallback(async () => setProducts(store), []);
  const notify = m => { setMsg(m); setTimeout(() => setMsg(""), 3500); };
  return (
    <div style={{ padding: 14, fontFamily: "system-ui", background: "#F4FAF4", minHeight: "100vh" }}>
      <p style={{ fontSize: 13 }}><b>Sample page.</b> Made-up products. Nothing here is saved or sent.</p>
      <label style={{ fontSize: 11 }}><input type="checkbox" checked={fail} onChange={e => setFail(e.target.checked)} /> Make saving fail</label>
      <div role="status" style={{ fontSize: 12, minHeight: 18 }}>{msg}</div>
      <ProductsTab products={products} loading={false} notify={notify} reload={reload} exportCsv={() => {}} post={post} upload={upload} />
      <pre data-testid="log" style={{ fontSize: 11 }}>{log.join("\n")}</pre>
    </div>
  );
}
