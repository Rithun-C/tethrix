import { Route, Routes } from "react-router";

import { Layout } from "./components/Layout";
import { RequireAuth } from "./components/RequireAuth";
import { CallbackPage } from "./pages/CallbackPage";
import { DashboardPage } from "./pages/DashboardPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { HabitsPage } from "./pages/HabitsPage";
import { TodosPage } from "./pages/TodosPage";

/** Which page is shown for which address. */
export function App() {
  return (
    <Routes>
      {/* Open: the sign-in server sends the browser back here. */}
      <Route path="auth/callback" element={<CallbackPage />} />
      {/* Everything else needs a sign-in (B4). */}
      <Route element={<RequireAuth />}>
        <Route element={<Layout />}>
          <Route index element={<DashboardPage />} />
          <Route path="todos" element={<TodosPage />} />
          <Route path="habits" element={<HabitsPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Route>
    </Routes>
  );
}
