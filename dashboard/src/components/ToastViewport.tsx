import React, { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import "../toast.css";

export type ToastKind = "success" | "error" | "info";
export function notifyToast(message: string, kind: ToastKind = "info"): void {
  window.dispatchEvent(new CustomEvent("myytstudio:toast", { detail: { message, kind } }));
}
type Toast = { id: number; message: string; kind: ToastKind };
export const ToastViewport: React.FC = () => {
  const [items, setItems] = useState<Toast[]>([]);
  useEffect(() => {
    const onToast = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string; kind?: ToastKind }>).detail;
      if (!detail?.message) return;
      const id = Date.now() + Math.random();
      setItems((current) => [...current.slice(-3), { id, message: detail.message!, kind: detail.kind || "info" }]);
      window.setTimeout(() => setItems((current) => current.filter((item) => item.id !== id)), 6000);
    };
    window.addEventListener("myytstudio:toast", onToast);
    return () => window.removeEventListener("myytstudio:toast", onToast);
  }, []);
  return <div className="vms-toast-viewport" aria-live="polite" aria-relevant="additions text">{items.map((item) => {
    const Icon = item.kind === "error" ? AlertCircle : item.kind === "success" ? CheckCircle2 : Info;
    return <div key={item.id} className={`vms-toast ${item.kind}`} role={item.kind === "error" ? "alert" : "status"}><Icon size={18}/><span>{item.message}</span><button aria-label="Dismiss notification" onClick={() => setItems((current) => current.filter((toast) => toast.id !== item.id))}><X size={16}/></button></div>;
  })}</div>;
};
