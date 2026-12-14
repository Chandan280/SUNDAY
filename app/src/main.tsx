import "./devshim";
import React from "react";
import ReactDOM from "react-dom/client";
import "./styles.css";
import { QuickBar } from "./QuickBar";
import { Panel } from "./Panel";
import { Dashboard } from "./Dashboard";

const view = window.location.hash.replace("#", "") || "dashboard";
const C = view === "quickbar" ? QuickBar : view === "panel" ? Panel : Dashboard;
ReactDOM.createRoot(document.getElementById("root")!).render(<React.StrictMode><C /></React.StrictMode>);
