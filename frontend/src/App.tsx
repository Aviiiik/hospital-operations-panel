// src/App.tsx
import { BrowserRouter as Router, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider, useAuth } from "./contexts/AuthContext";
import HospitalLogin from "./pages/auth/Login";
import HospitalLayout from "./components/layout/HospitalLayout";
import Dashboard from "./pages/dashboard/Dashboard";

import UsersList from "./pages/users/Users";
import AddUser from "./pages/users/AddUser";

import NewPatient        from "./pages/opd/NewPatient";
import RegisteredPatient from "./pages/opd/RegisteredPatient";
import BookingPage       from "./pages/opd/BookingPage";
import SearchDoctor      from "./pages/opd/SearchDoctor";
import EPrescription     from "./pages/opd/EPrescription";
import AddDoctor         from "./pages/opd/AddDoctor";
import OpdServices       from "./pages/opd/OpdServices";

import Accounts         from "./pages/accounts/Accounts";
import IpdList               from "./pages/ipd/IpdList";
import IpdNewPatient          from "./pages/ipd/IpdNewPatient";
import IpdSearchPatient       from "./pages/ipd/IpdSearchPatient";
import IpdEditPatient         from "./pages/ipd/IpdEditPatient";
import IpdInvestigation       from "./pages/ipd/IpdInvestigation";
import IpdDischarge           from "./pages/ipd/IpdDischarge";
import IpdBilling             from "./pages/ipd/IpdBilling";
import IpdServices            from "./pages/ipd/IpdServices";
import IpdBedAllotment        from "./pages/ipd/IpdBedAllotment";
import IpdReceipt             from "./pages/ipd/IpdReceipt";
import IpdPharmacy            from "./pages/ipd/IpdPharmacy";
import InvestigationVendors   from "./pages/ipd/InvestigationVendors";
import InvestigationItems     from "./pages/ipd/InvestigationItems";
import ServiceCatalogueManager from "./pages/ipd/ServiceCatalogueManager";
import DiagnosticsNewPatient    from "./pages/diagnostics/DiagnosticsNewPatient";
import DiagnosticsSearchPatient from "./pages/diagnostics/DiagnosticsSearchPatient";
import DiagnosticsEditPatient   from "./pages/diagnostics/DiagnosticsEditPatient";
import DiagnosticTests          from "./pages/diagnostics/DiagnosticTests";
import PharmacySaleBill      from "./pages/pharmacy/SaleBill";
import PharmacyPurchaseEntry from "./pages/pharmacy/PurchaseEntry";
import PharmacyBillList      from "./pages/pharmacy/BillList";
import PharmacyStock         from "./pages/pharmacy/Stock";
import PharmacyItems         from "./pages/pharmacy/Items";
import PharmacySuppliers     from "./pages/pharmacy/Suppliers";
import PharmacyReports       from "./pages/pharmacy/Reports";
import Operations       from "./pages/operations/Operations";

const ProtectedRoute = ({ children }: { children: React.ReactNode }) => {
  const { isAuthenticated, isLoading } = useAuth();
  if (isLoading) return null;
  return isAuthenticated ? <>{children}</> : <Navigate to="/login" replace />;
};

const RoleRoute = ({ children, allowed }: { children: React.ReactNode; allowed: string[] }) => {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  return allowed.includes(user.role.toLowerCase()) ? <>{children}</> : <Navigate to="/dashboard" replace />;
};

const OpdGuard = ({ children }: { children: React.ReactNode }) => (
  <RoleRoute allowed={["admin", "receptionist"]}>{children}</RoleRoute>
);

const DiagnosticsGuard = ({ children }: { children: React.ReactNode }) => (
  <RoleRoute allowed={["admin", "diagnostics"]}>{children}</RoleRoute>
);

const DoctorGuard = ({ children }: { children: React.ReactNode }) => (
  <RoleRoute allowed={["admin", "receptionist"]}>{children}</RoleRoute>
);

function App() {
  return (
    <AuthProvider>
      <Router>
        <Routes>
          <Route path="/login" element={<HospitalLogin />} />

          <Route path="/" element={<ProtectedRoute><HospitalLayout /></ProtectedRoute>}>
            <Route index element={<Navigate to="/dashboard" replace />} />
            <Route path="dashboard" element={<Dashboard />} />

            {/* OPD */}
            <Route path="opd" element={<Navigate to="/opd/new-patient" replace />} />
            <Route path="opd/new-patient"     element={<OpdGuard><NewPatient /></OpdGuard>} />
            <Route path="opd/registered"      element={<OpdGuard><RegisteredPatient /></OpdGuard>} />
            <Route path="opd/book/:patientId" element={<OpdGuard><BookingPage /></OpdGuard>} />
            <Route path="opd/e-prescription"  element={<OpdGuard><EPrescription /></OpdGuard>} />
            <Route path="opd/services"        element={<OpdGuard><OpdServices /></OpdGuard>} />

            {/* Doctors — shared between OPD and IPD */}
            <Route path="doctors"     element={<DoctorGuard><SearchDoctor /></DoctorGuard>} />
            <Route path="doctors/add" element={<DoctorGuard><AddDoctor /></DoctorGuard>} />
            {/* Legacy OPD doctor paths — redirect to canonical */}
            <Route path="opd/search-doctor" element={<Navigate to="/doctors" replace />} />
            <Route path="opd/add-doctor"    element={<Navigate to="/doctors/add" replace />} />

            {/* IPD */}
            <Route path="ipd" element={<RoleRoute allowed={["admin","receptionist"]}><IpdList /></RoleRoute>} />
            <Route path="ipd/new-patient"       element={<RoleRoute allowed={["admin","receptionist"]}><IpdNewPatient /></RoleRoute>} />
            <Route path="ipd/search"            element={<RoleRoute allowed={["admin","receptionist"]}><IpdSearchPatient /></RoleRoute>} />
            <Route path="ipd/edit/:id"          element={<RoleRoute allowed={["admin","receptionist"]}><IpdEditPatient /></RoleRoute>} />
            <Route path="ipd/investigation/:id" element={<RoleRoute allowed={["admin","receptionist"]}><IpdInvestigation /></RoleRoute>} />
            <Route path="ipd/discharge/:id"     element={<RoleRoute allowed={["admin"]}><IpdDischarge /></RoleRoute>} />
            <Route path="ipd/services/:id"      element={<RoleRoute allowed={["admin","receptionist"]}><IpdServices /></RoleRoute>} />
            <Route path="ipd/billing/:id"       element={<RoleRoute allowed={["admin","receptionist"]}><IpdBilling /></RoleRoute>} />
            <Route path="ipd/bed-allotment/:id" element={<RoleRoute allowed={["admin","receptionist"]}><IpdBedAllotment /></RoleRoute>} />
            <Route path="ipd/receipt/:id"       element={<RoleRoute allowed={["admin","receptionist"]}><IpdReceipt /></RoleRoute>} />
            <Route path="ipd/pharmacy/:id"      element={<RoleRoute allowed={["admin","receptionist"]}><IpdPharmacy /></RoleRoute>} />
            <Route path="ipd/vendors"           element={<RoleRoute allowed={["admin"]}><InvestigationVendors /></RoleRoute>} />
            <Route path="ipd/investigation-items" element={<RoleRoute allowed={["admin"]}><InvestigationItems /></RoleRoute>} />
            <Route path="ipd/service-catalogue" element={<RoleRoute allowed={["admin"]}><ServiceCatalogueManager /></RoleRoute>} />

            {/* Diagnostics */}
            <Route path="diagnostics" element={<Navigate to="/diagnostics/new-patient" replace />} />
            <Route path="diagnostics/new-patient"     element={<DiagnosticsGuard><DiagnosticsNewPatient /></DiagnosticsGuard>} />
            <Route path="diagnostics/search"          element={<DiagnosticsGuard><DiagnosticsSearchPatient /></DiagnosticsGuard>} />
            <Route path="diagnostics/edit/:id"        element={<DiagnosticsGuard><DiagnosticsEditPatient /></DiagnosticsGuard>} />
            <Route path="diagnostics/tests"           element={<DiagnosticsGuard><DiagnosticTests /></DiagnosticsGuard>} />

            {/* Pharmacy */}
            <Route path="pharmacy"           element={<Navigate to="/pharmacy/sale" replace />} />
            <Route path="pharmacy/sale"      element={<RoleRoute allowed={["admin","pharmacist"]}><PharmacySaleBill /></RoleRoute>} />
            <Route path="pharmacy/purchase"  element={<RoleRoute allowed={["admin","pharmacist"]}><PharmacyPurchaseEntry /></RoleRoute>} />
            <Route path="pharmacy/bills"     element={<RoleRoute allowed={["admin","pharmacist"]}><PharmacyBillList /></RoleRoute>} />
            <Route path="pharmacy/stock"     element={<RoleRoute allowed={["admin","pharmacist"]}><PharmacyStock /></RoleRoute>} />
            <Route path="pharmacy/items"     element={<RoleRoute allowed={["admin","pharmacist"]}><PharmacyItems /></RoleRoute>} />
            <Route path="pharmacy/suppliers" element={<RoleRoute allowed={["admin","pharmacist"]}><PharmacySuppliers /></RoleRoute>} />
            <Route path="pharmacy/reports"   element={<RoleRoute allowed={["admin","pharmacist"]}><PharmacyReports /></RoleRoute>} />

            {/* Accounts */}
            <Route path="accounts" element={<RoleRoute allowed={["admin","accountant","labtech"]}><Accounts /></RoleRoute>} />

            {/* Operations */}
            <Route path="operations" element={<RoleRoute allowed={["admin","labtech"]}><Operations /></RoleRoute>} />

            {/* Users */}
            <Route path="users"     element={<RoleRoute allowed={["admin"]}><UsersList /></RoleRoute>} />
            <Route path="users/add" element={<RoleRoute allowed={["admin"]}><AddUser /></RoleRoute>} />
          </Route>

          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </Router>
    </AuthProvider>
  );
}

export default App;
