import React from "react";
import ReactDOM from "react-dom/client";
import "../../styles/themes.css";
import "./card.css";
import { CardApp } from "./CardApp";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <CardApp />
  </React.StrictMode>
);
