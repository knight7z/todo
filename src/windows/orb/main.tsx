import React from "react";
import ReactDOM from "react-dom/client";
import "../../styles/themes.css";
import "./orb.css";
import { OrbApp } from "./OrbApp";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <OrbApp />
  </React.StrictMode>
);
