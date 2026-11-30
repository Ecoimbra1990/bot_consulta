import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AuthGuard } from './components/AuthGuard';
import { Layout } from './components/Layout';

const CatalogPage = lazy(() => import('./pages/CatalogPage').then(({ CatalogPage: Page }) => ({ default: Page })));
const DashboardPage = lazy(() => import('./pages/DashboardPage').then(({ DashboardPage: Page }) => ({ default: Page })));
const DsrPage = lazy(() => import('./pages/DsrPage').then(({ DsrPage: Page }) => ({ default: Page })));
const LoginPage = lazy(() => import('./pages/LoginPage').then(({ LoginPage: Page }) => ({ default: Page })));
const PaymentsPage = lazy(() => import('./pages/PaymentsPage').then(({ PaymentsPage: Page }) => ({ default: Page })));
const QueriesPage = lazy(() => import('./pages/QueriesPage').then(({ QueriesPage: Page }) => ({ default: Page })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then(({ SettingsPage: Page }) => ({ default: Page })));
const SubscriptionsPage = lazy(() => import('./pages/SubscriptionsPage').then(({ SubscriptionsPage: Page }) => ({ default: Page })));
const UsersPage = lazy(() => import('./pages/UsersPage').then(({ UsersPage: Page }) => ({ default: Page })));

export default function App() {
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-300">Carregando...</div>}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/" element={<Navigate to="/admin" replace />} />
        <Route path="/admin" element={<AuthGuard><Layout /></AuthGuard>}>
          <Route index element={<DashboardPage />} />
          <Route path="users" element={<UsersPage />} />
          <Route path="catalog" element={<CatalogPage />} />
          <Route path="subscriptions" element={<SubscriptionsPage />} />
          <Route path="payments" element={<PaymentsPage />} />
          <Route path="queries" element={<QueriesPage />} />
          <Route path="dsr" element={<DsrPage />} />
          <Route path="settings" element={<SettingsPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Routes>
    </Suspense>
  );
}
