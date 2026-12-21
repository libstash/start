import type { RouteDefinition } from "@solidjs/router";
import { lazy } from "solid-js";
import App from "./App";

// The app's routes, rendered by <Router> in index.tsx. Each page is its own lazy module.
// Add a page: a component in src/pages/, and an entry here.
export const routes: RouteDefinition[] = [
  { path: "/", component: App },
  {
    // A layout route: Layout wraps the pages below it, which render where it puts props.children.
    path: "/",
    component: lazy(() => import("./pages/Layout")),
    children: [
      { path: "/about", component: lazy(() => import("./pages/About")) },
      // :id is a route param, read with useParams(); matchFilters lets only numbers match.
      { path: "/users/:id", component: lazy(() => import("./pages/User")), matchFilters: { id: /^\d+$/ } },
      { path: "*404", component: lazy(() => import("./pages/NotFound")) },
    ],
  },
];
