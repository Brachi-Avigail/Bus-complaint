import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/assistant/400.css';
import '@fontsource/assistant/600.css';
import '@fontsource/assistant/700.css';
import '../styles/theme.css';
import './form.css';
import { ComplaintForm } from './ComplaintForm.jsx';

// Public page: no AuthProvider and no dashboard code
createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ComplaintForm />
  </StrictMode>
);
