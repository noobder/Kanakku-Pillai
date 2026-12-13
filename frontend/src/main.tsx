import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import PortalApp from "./portal/PortalApp";
import "@fontsource/noto-sans-tamil/tamil-400.css";
import "@fontsource/noto-sans-tamil/tamil-600.css";
import "@fontsource/noto-sans-tamil/tamil-700.css";
import "@fontsource/noto-sans-devanagari/devanagari-400.css";
import "@fontsource/noto-sans-devanagari/devanagari-600.css";
import "@fontsource/noto-sans-devanagari/devanagari-700.css";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {/* /order is the customers' page, opened from the shop's QR code; everything else is the shop's own app */}
    {location.pathname.startsWith("/order") ? <PortalApp /> : <App />}
  </StrictMode>,
);
