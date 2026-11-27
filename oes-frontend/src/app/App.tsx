import { RouterProvider } from 'react-router';

import { router } from './routes/router';

/** Root component: renders the central router. Providers wrap it in main.tsx. */
export function App() {
  return <RouterProvider router={router} />;
}
