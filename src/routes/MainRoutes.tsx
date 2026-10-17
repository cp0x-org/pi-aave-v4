import MainLayout from 'layout/MainLayout';
import { Navigate } from 'react-router';
import ErrorBoundary from './ErrorBoundary';
import DashboardPage from 'features/dashboard/DashboardPage';
import SupplyPage from 'features/supply/SupplyPage';
import BorrowPage from 'features/borrow/BorrowPage';
import ReservePage from 'features/reserve/ReservePage';
import HubPage from 'features/hub/HubPage';

// ==============================|| MAIN ROUTING ||============================== //

const MainRoutes = {
  path: '/',
  element: <MainLayout />,
  errorElement: <ErrorBoundary />,
  children: [
    { index: true, element: <Navigate to="dashboard" replace /> },
    { path: '/dashboard', element: <DashboardPage /> },
    { path: '/supply', element: <SupplyPage /> },
    { path: '/borrow', element: <BorrowPage /> },
    { path: '/market/:chainId/:spoke/:reserveId', element: <ReservePage /> },
    { path: '/hub/:chainId/:address', element: <HubPage /> },
    { path: '*', element: <Navigate to="dashboard" replace /> }
  ]
};

export default MainRoutes;
