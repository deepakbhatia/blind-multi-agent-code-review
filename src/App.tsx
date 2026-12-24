import { Authenticator } from '@aws-amplify/ui-react';
import { BrowserRouter, Navigate, NavLink, Route, Routes } from 'react-router-dom';
import SubmissionPage from './pages/SubmissionPage';
import ReviewPage from './pages/ReviewPage';
import SessionListPage from './pages/SessionListPage';

function App() {
  return (
    <Authenticator>
      {({ signOut }) => (
        <BrowserRouter>
          <header
            style={{ display: 'flex', gap: '1rem', alignItems: 'center', padding: '0.75rem 1rem', borderBottom: '1px solid #ddd' }}
          >
            <strong>Blind Multi-Agent Code Review</strong>
            <nav style={{ display: 'flex', gap: '1rem', flex: 1 }}>
              <NavLink to="/submit">Submit</NavLink>
              <NavLink to="/sessions">Sessions</NavLink>
            </nav>
            <button type="button" onClick={signOut}>
              Sign out
            </button>
          </header>
          <main style={{ padding: '1rem' }}>
            <Routes>
              <Route path="/" element={<Navigate to="/sessions" replace />} />
              <Route path="/submit" element={<SubmissionPage />} />
              <Route path="/review/:id" element={<ReviewPage />} />
              <Route path="/sessions" element={<SessionListPage />} />
              <Route path="*" element={<Navigate to="/sessions" replace />} />
            </Routes>
          </main>
          <footer style={{ padding: '1rem', borderTop: '1px solid #ddd', textAlign: 'center', fontSize: '0.85rem' }}>
            Built with the AWS Amplify skill in the AWS Agent Toolkit (Kiro).
          </footer>
        </BrowserRouter>
      )}
    </Authenticator>
  );
}

export default App;
