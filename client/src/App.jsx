import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from './lib/auth.jsx';
import Layout from './components/Layout.jsx';
import { Loading } from './components/ui.jsx';

import Login from './pages/Login.jsx';
import Overview from './pages/Overview.jsx';
import LiveVision from './pages/LiveVision.jsx';
import Employees from './pages/Employees.jsx';
import Registration from './pages/Registration.jsx';
import Pair from './pages/Pair.jsx';
import FaceEnrolment from './pages/FaceEnrolment.jsx';
import ActivityMonitoring from './pages/ActivityMonitoring.jsx';
import MovementPredictions from './pages/MovementPredictions.jsx';
import RecognitionHistory from './pages/RecognitionHistory.jsx';
import Cameras from './pages/Cameras.jsx';
import Reports from './pages/Reports.jsx';
import SettingsPage from './pages/Settings.jsx';

function Protected({ children }) {
  const { user, booting } = useAuth();
  const location = useLocation();
  if (booting) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loading label="Restoring session…" />
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;
  return <Layout>{children}</Layout>;
}

export default function App() {
  const { user, booting } = useAuth();
  if (booting) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loading label="Starting RADA…" />
      </div>
    );
  }

  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <Login />} />
      {/* Phone camera — reached by scanning the laptop's QR code, no sign-in. */}
      <Route path="/pair" element={<Pair />} />
      <Route path="/" element={<Protected><Overview /></Protected>} />
      <Route path="/live" element={<Protected><LiveVision /></Protected>} />
      <Route path="/employees" element={<Protected><Employees /></Protected>} />
      <Route path="/register" element={<Protected><Registration /></Protected>} />
      <Route path="/enrolment" element={<Protected><FaceEnrolment /></Protected>} />
      <Route path="/activity" element={<Protected><ActivityMonitoring /></Protected>} />
      <Route path="/predictions" element={<Protected><MovementPredictions /></Protected>} />
      <Route path="/history" element={<Protected><RecognitionHistory /></Protected>} />
      <Route path="/cameras" element={<Protected><Cameras /></Protected>} />
      <Route path="/reports" element={<Protected><Reports /></Protected>} />
      <Route path="/settings" element={<Protected><SettingsPage /></Protected>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
