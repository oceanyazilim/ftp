import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";

// Tarayıcı varsayılan bağlam menüsü ve sürükle-bırak ile dosya açma kapalı
// (yerel dosyalar yalnızca backend dosya seçicisiyle alınır).
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => e.preventDefault());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
